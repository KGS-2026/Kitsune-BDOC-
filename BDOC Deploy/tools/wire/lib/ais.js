// ============================================================
// wire/ais — AISStream relay (p214)
// ============================================================
// WHY THIS EXISTS
// Until p214 every browser that turned on the vessels layer opened its own WebSocket to
// stream.aisstream.io and sent the AISStream key in the page source. The repo is public
// and the site publishes the page, so the key was public too. Now one connection runs
// here, on the droplet, with the key read from AISSTREAM_API_KEY in /etc/bdoc-wire/env.
// Every 60 s the newest positions are posted to /.netlify/functions/ais-ingest (the
// same x-wire-key as the wire snapshot), and the page reads them from proxy-ais, which
// is behind the paywall like every other paid layer.
//
// DESIGN NOTES
// - The key is sent once per connection inside the subscription message and is never
//   logged. An error text from AISStream has the key scrubbed before it is kept.
// - No key, no relay: wire.js does not start it and the health list has no row for it.
//   The rest of the daemon does not depend on it.
// - The vessel map keeps insertion order equal to "last heard" order (delete then set on
//   every update), so evicting the oldest and taking the newest are both cheap.
// - Bounded everywhere: 60,000 vessels kept for 30 minutes, 10,000 in a snapshot,
//   3,000 messages a second parsed. A global subscription is a few hundred a second.
// - p219: every accepted message also feeds AisBehaviour (lib/ais-behavior.js), and the
//   snapshot carries its events (went dark, possible ship-to-ship, impossible jump).
// - Reconnect with backoff, and a watchdog: a global stream that is silent for 90 s is
//   dead, whatever the socket says.

'use strict';

const { log } = require('./util');
const { AisBehaviour } = require('./ais-behavior'); // p219: dark / ship-to-ship / impossible-jump events

const AIS_URL = 'wss://stream.aisstream.io/v0/stream';
const POST_MS = 60000;
const FIRST_POST_MS = 20000;
const POST_TIMEOUT_MS = 20000;
const KEEP_MS = 30 * 60000;
const MAX_VESSELS = 60000;
const SNAP_MAX = 10000;
const MAX_PER_SEC = 3000;
const STALL_MS = 90000;
const WATCHDOG_MS = 15000;
const RECONNECT_BASE_MS = 5000;
const RECONNECT_MAX_MS = 600000;
const HEALTHY_MS = 60000;

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const round = (v, dp) => { const f = 10 ** dp; return Math.round(v * f) / f; };

// AIS text fields are 6-bit ASCII padded with spaces or '@'.
function aisText(s, max) {
  if (typeof s !== 'string') return '';
  return s.replace(/[\u0000-\u001f\u007f<>@]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function toText(data) {
  if (typeof data === 'string') return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('utf8');
  return null;
}

class AisRelay {
  constructor(opts) {
    const o = opts || {};
    this.key = o.key || '';
    this.url = o.site ? String(o.site).replace(/\/+$/, '') + '/.netlify/functions/ais-ingest' : '';
    this.ingestKey = o.ingestKey || '';
    this.dry = !!o.dry;
    this.wsImpl = o.wsImpl || null;
    this.fetchImpl = o.fetchImpl || ((u, i) => globalThis.fetch(u, i));
    this.now = o.now || Date.now;
    this.random = o.random || Math.random;
    this.postMs = o.postMs || POST_MS;
    this.firstPostMs = o.firstPostMs === undefined ? FIRST_POST_MS : o.firstPostMs;
    this.reconnectBaseMs = o.reconnectBaseMs != null ? o.reconnectBaseMs : RECONNECT_BASE_MS;

    this.running = false;
    this.ws = null;
    this.openedAt = 0;
    this.attempt = 0;
    this.lastEvent = null;
    this.lastActivity = 0;
    this.err = null;
    this.vessels = new Map();
    this.sec = { t: 0, n: 0 };
    this.c = { msgs: 0, dropped: 0, bad: 0 };
    this.min = { t: 0, n: 0, last: 0 };
    this.post = { ok: 0, failed: 0, lastOk: null, lastErr: null, bytes: 0, running: false };
    this.behaviour = o.behaviour === false ? null : new AisBehaviour({ now: this.now });
  }

  enabled() { return !!this.key; }

  start() {
    if (this.running || !this.enabled()) return false;
    this.running = true;
    this._watchdogTimer = setInterval(() => this._watchdog(), WATCHDOG_MS);
    this._firstTimer = setTimeout(() => { this.postOnce(); }, this.firstPostMs);
    this._postTimer = setInterval(() => { this.postOnce(); }, this.postMs);
    for (const t of [this._watchdogTimer, this._firstTimer, this._postTimer]) if (t.unref) t.unref();
    this._connect();
    return true;
  }

  stop() {
    this.running = false;
    clearInterval(this._watchdogTimer);
    clearInterval(this._postTimer);
    clearTimeout(this._firstTimer);
    clearTimeout(this._retryTimer);
    const ws = this.ws;
    this.ws = null;
    if (ws) { try { ws.close(); } catch (_) { /* already closed */ } }
  }

  status() {
    const seen = this.lastEvent != null && this.now() - this.lastEvent < STALL_MS;
    return {
      ok: !!this.ws && this.openedAt > 0 && seen && !this.err,
      lastEvent: this.lastEvent,
      vessels: this.vessels.size,
      perMin: this.min.last,
      err: this.err,
      post: { ok: this.post.ok, failed: this.post.failed, lastOk: this.post.lastOk, lastErr: this.post.lastErr, bytes: this.post.bytes },
      behaviour: this.behaviour ? this.behaviour.status() : null
    };
  }

  _scrub(s) {
    let t = String(s == null ? '' : s).slice(0, 200);
    if (this.key) t = t.split(this.key).join('[key]');
    return t;
  }

  _connect() {
    if (!this.running) return;
    const WS = this.wsImpl || globalThis.WebSocket;
    this.lastActivity = this.now();
    this.openedAt = 0;
    let ws;
    try {
      if (!WS) throw new Error('no WebSocket in this runtime');
      ws = new WS(AIS_URL);
      try { ws.binaryType = 'arraybuffer'; } catch (_) { /* not every impl has it */ }
    } catch (e) {
      log('warn', 'ais connect failed', { err: this._scrub(e && e.message) });
      this._down(null);
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      if (ws !== this.ws) return;
      this.openedAt = this.now();
      this.lastActivity = this.openedAt;
      // AISStream closes a connection that has not subscribed within 3 s.
      try {
        ws.send(JSON.stringify({
          APIKey: this.key,
          BoundingBoxes: [[[-90, -180], [90, 180]]],
          FilterMessageTypes: ['PositionReport', 'ShipStaticData']
        }));
      } catch (e) {
        log('warn', 'ais subscribe failed', { err: this._scrub(e && e.message) });
        this._down(ws);
        return;
      }
      log('info', 'ais connected');
    };
    ws.onmessage = (ev) => { if (ws === this.ws) this._message(ev && ev.data); };
    ws.onerror = () => this._down(ws);
    ws.onclose = () => this._down(ws);
  }

  _down(ws) {
    if (ws && ws !== this.ws) return;
    const lived = this.openedAt ? this.now() - this.openedAt : 0;
    this.ws = null;
    this.openedAt = 0;
    if (ws) { try { ws.close(); } catch (_) { /* already closed */ } }
    if (!this.running) return;
    this.attempt = lived >= HEALTHY_MS ? 0 : this.attempt + 1;
    const delay = Math.min(RECONNECT_MAX_MS, this.reconnectBaseMs * 2 ** Math.min(this.attempt, 10));
    clearTimeout(this._retryTimer);
    this._retryTimer = setTimeout(() => this._connect(), delay * (0.5 + this.random() * 0.5));
    if (this._retryTimer.unref) this._retryTimer.unref();
  }

  _watchdog() {
    if (!this.running || !this.ws) return;
    if (this.now() - this.lastActivity > STALL_MS) {
      log('warn', 'ais stalled, reconnecting', { silentS: Math.round((this.now() - this.lastActivity) / 1000) });
      this._down(this.ws);
    }
    this.prune();
  }

  _message(data) {
    const now = this.now();
    this.lastActivity = now;
    const s = Math.floor(now / 1000);
    if (this.sec.t !== s) { this.sec.t = s; this.sec.n = 0; }
    if (++this.sec.n > MAX_PER_SEC) { this.c.dropped++; return; }
    const m = Math.floor(now / 60000);
    if (this.min.t !== m) { this.min.last = this.min.n; this.min.t = m; this.min.n = 0; }
    this.min.n++;
    const text = toText(data);
    if (text == null) { this.c.bad++; return; }
    let msg;
    try { msg = JSON.parse(text); } catch (_) { this.c.bad++; return; }
    if (msg && typeof msg.error === 'string') {
      this.err = this._scrub(msg.error);
      log('warn', 'ais error from server', { err: this.err });
      return;
    }
    if (this.ingest(msg, now)) {
      this.err = null;
      this.lastEvent = now;
      this.c.msgs++;
    }
  }

  // One AISStream message → the vessel map. Returns true when it was used.
  ingest(msg, now) {
    const meta = msg && msg.MetaData;
    if (!meta) return false;
    const mmsi = num(meta.MMSI);
    const lat = num(meta.latitude);
    const lon = num(meta.longitude);
    if (!mmsi || mmsi < 100000000 || mmsi > 999999999) return false;
    if (lat == null || lon == null || lat < -90 || lat > 90 || lon < -180 || lon > 180 || (lat === 0 && lon === 0)) return false;
    const t = now == null ? this.now() : now;
    let v = this.vessels.get(mmsi);
    if (v) this.vessels.delete(mmsi); // re-insert at the end: Map order is "last heard"
    else v = { mmsi, name: '', hdg: 0, sog: 0, cog: 0, type: 0, dest: '', call: '', imo: 0, nav: 0 };
    v.lat = lat;
    v.lon = lon;
    v.t = t;
    const name = aisText(meta.ShipName, 40);
    if (name) v.name = name;
    const body = msg.Message || {};
    const pr = msg.MessageType === 'PositionReport' && body.PositionReport;
    if (pr) {
      const cog = num(pr.Cog);
      const th = num(pr.TrueHeading);
      v.cog = cog != null && cog >= 0 && cog < 360 ? cog : 0;
      v.hdg = th != null && th >= 0 && th < 360 ? th : v.cog; // 511 = not available
      const sog = num(pr.Sog);
      v.sog = sog != null && sog >= 0 && sog < 102.3 ? sog : 0;
      const nav = num(pr.NavigationalStatus);
      v.nav = nav != null && nav >= 0 && nav <= 15 ? nav : 0;
    }
    const sd = msg.MessageType === 'ShipStaticData' && body.ShipStaticData;
    if (sd) {
      const type = num(sd.Type);
      if (type != null && type >= 0 && type <= 99) v.type = type;
      v.dest = aisText(sd.Destination, 40);
      v.call = aisText(sd.CallSign, 12);
      const imo = num(sd.ImoNumber);
      v.imo = imo != null && imo > 0 && imo < 10000000 ? imo : 0;
      const n2 = aisText(sd.Name, 40);
      if (n2 && !v.name) v.name = n2;
    }
    this.vessels.set(mmsi, v);
    if (this.behaviour) this.behaviour.observe(v, t, !!pr);
    if (this.vessels.size > MAX_VESSELS) this.vessels.delete(this.vessels.keys().next().value);
    return true;
  }

  prune(now) {
    const cut = (now == null ? this.now() : now) - KEEP_MS;
    for (const [k, v] of this.vessels) {
      if (v.t >= cut) break; // oldest first, so the first fresh one ends it
      this.vessels.delete(k);
    }
  }

  // Newest first. Row: [mmsi, lat, lon, hdg, sog, cog, type, name, dest, call, imo, nav, ageS]
  snapshot(now) {
    const t = now == null ? this.now() : now;
    this.prune(t);
    const all = Array.from(this.vessels.values());
    const rows = [];
    for (let i = all.length - 1; i >= 0 && rows.length < SNAP_MAX; i--) {
      const v = all[i];
      rows.push([v.mmsi, round(v.lat, 5), round(v.lon, 5), Math.round(v.hdg) % 360, round(v.sog, 1), Math.round(v.cog) % 360,
        v.type, v.name, v.dest, v.call, v.imo, v.nav, Math.max(0, Math.round((t - v.t) / 1000))]);
    }
    const snap = { v: 1, ts: t, total: this.vessels.size, rows };
    if (this.behaviour) { this.behaviour.sweep(t); snap.events = this.behaviour.list(t); }
    return snap;
  }

  // Resolves true or false. Never rejects.
  async postOnce() {
    if (this.post.running) return false;
    this.post.running = true;
    try {
      const snap = this.snapshot();
      const body = JSON.stringify(snap);
      this.post.bytes = Buffer.byteLength(body);
      if (this.dry) {
        log('info', 'DRY ais snapshot', { bytes: this.post.bytes, vessels: snap.rows.length });
        this.post.ok++;
        this.post.lastOk = this.now();
        return true;
      }
      if (!this.url || !this.ingestKey) throw new Error('ais ingest path not configured');
      if (!snap.rows.length) return false; // nothing heard yet: do not overwrite a good snapshot with nothing
      const res = await this.fetchImpl(this.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-wire-key': this.ingestKey },
        body,
        signal: AbortSignal.timeout(POST_TIMEOUT_MS)
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      this.post.ok++;
      this.post.lastOk = this.now();
      this.post.lastErr = null;
      return true;
    } catch (e) {
      this.post.failed++;
      this.post.lastErr = this._scrub(e && e.message);
      log('warn', 'ais snapshot post failed', { err: this.post.lastErr });
      return false;
    } finally {
      this.post.running = false;
    }
  }
}

module.exports = { AisRelay, aisText, AIS_URL, SNAP_MAX, MAX_VESSELS, KEEP_MS };
