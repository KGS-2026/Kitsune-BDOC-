// ============================================================
// AIS BEHAVIOUR ANALYTICS — p219 (runs inside the wire daemon, next to AisRelay)
// Turns the position stream into three kinds of event an analyst cares about:
//   dark  — a ship that was reporting regularly stops, while other ships in the same
//           0.5° cell are still heard (so it is not just a coverage hole). When it comes
//           back, the event records how long it was gone and how far it moved.
//   sts   — two slow ships (one a tanker) within 500 m of each other for 45+ minutes,
//           outside a crowded port cell: a possible ship-to-ship transfer.
//   jump  — consecutive positions that imply more than 60 kt over 5+ km: a spoofed or
//           shared MMSI, or a bad GPS fix.
// Every event is an inference, labelled as one all the way to the screen.
// Bounded memory: 60,000 tracks, 20,000 coverage cells x 16 recent ships, 500 events.
// O(1) per message; the pair search runs once per snapshot over slow ships only.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
'use strict';

const MAX_TRACKS = 60000;
const TRACK_KEEP_MS = 24 * 3600e3;
const CELL_DEG = 0.5;
const MAX_CELLS = 20000;
const CELL_RECENT = 16;
const EVENT_KEEP_MS = 6 * 3600e3;
const MAX_EVENTS = 500;

const DARK_MIN_REPORTS = 6;
const DARK_MAX_IV_MS = 5 * 60e3;       // only ships that were reporting at least every 5 min
const DARK_MIN_GAP_MS = 30 * 60e3;     // and then silent for 30+ min (or 10x their usual interval)
const DARK_COVER_OTHERS = 3;           // while 3+ other ships were heard in the same cell
const DARK_MAX_GAP_MS = 12 * 3600e3;   // after 12 h silent it is just gone, not "went dark" news

const STS_MAX_KM = 0.5;
const STS_MAX_KN = 3;
const STS_MIN_MS = 45 * 60e3;
const STS_FRESH_MS = 15 * 60e3;
const STS_DROP_MS = 30 * 60e3;
const STS_CROWD = 8;                   // 8+ slow ships within ~2 km (5x5 block of 0.01° cells around the ship) = port/anchorage, skip

const JUMP_MIN_KM = 5;
const JUMP_MIN_KN = 60;
const JUMP_MAX_DT_MS = 6 * 3600e3;
const JUMP_COOLDOWN_MS = 30 * 60e3;

function km(lat1, lon1, lat2, lon2) {
  const R = 6371.0088, r = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * r / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lon2 - lon1) * r / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}
const cellKey = (lat, lon, deg) => Math.floor(lat / deg) + ':' + Math.floor(lon / deg);
const isTanker = t => t >= 80 && t <= 89;
// pilot, SAR, tug, port tender, anti-pollution, law, medical, towing, fishing: they sit alongside ships for a living
const isService = t => (t >= 50 && t <= 59) || t === 31 || t === 32 || t === 30;
const round = (v, d) => { const f = 10 ** d; return Math.round(v * f) / f; };

class AisBehaviour {
  constructor(opts) {
    const o = opts || {};
    this.now = o.now || Date.now;
    this.tracks = new Map();   // mmsi -> track, Map order = last heard
    this.cells = new Map();    // cellKey -> Map(mmsi -> t), Map order = last heard
    this.pairs = new Map();    // 'a-b' -> { first, last, lat, lon, ev }
    this.events = [];          // newest first
    this.c = { observed: 0, dark: 0, back: 0, sts: 0, jump: 0 };
  }

  // Called by AisRelay.ingest for every accepted message. isPos: a PositionReport (its
  // position is fresh); static-data messages only refresh name and type.
  observe(v, t, isPos) {
    if (!v || !v.mmsi) return;
    t = t == null ? this.now() : t;
    let tr = this.tracks.get(v.mmsi);
    if (tr) this.tracks.delete(v.mmsi);
    if (!tr) tr = { mmsi: v.mmsi, n: 0, iv: 0, t: 0, lat: 0, lon: 0, sog: 0, nav: 0, type: 0, name: '', darkEv: null, jumpAt: 0 };
    if (v.name) tr.name = v.name;
    if (v.type) tr.type = v.type;
    if (isPos) {
      this.c.observed++;
      if (tr.n > 0 && tr.t) {
        const dt = t - tr.t;
        if (dt > 0) {
          // came back from a "dark" silence: close the event with how long and how far
          if (tr.darkEv) {
            tr.darkEv.backTs = t;
            tr.darkEv.gapMin = Math.round(dt / 6e4);
            tr.darkEv.movedKm = round(km(tr.lat, tr.lon, v.lat, v.lon), 1);
            tr.darkEv = null;
            this.c.back++;
          } else if (dt < 30 * 60e3) {
            tr.iv = tr.iv ? tr.iv * 0.8 + dt * 0.2 : dt; // only steady reporting shapes the usual interval
          }
          const d = km(tr.lat, tr.lon, v.lat, v.lon);
          const kn = d / (dt / 3600e3) / 1.852;
          if (d >= JUMP_MIN_KM && kn >= JUMP_MIN_KN && dt <= JUMP_MAX_DT_MS && t - tr.jumpAt > JUMP_COOLDOWN_MS) {
            tr.jumpAt = t;
            this._emit({ id: 'jump:' + v.mmsi + ':' + t, kind: 'jump', mmsi: v.mmsi, name: tr.name, shipType: tr.type, lat: v.lat, lon: v.lon, ts: t, fromLat: round(tr.lat, 4), fromLon: round(tr.lon, 4), km: round(d, 1), kn: Math.round(kn) });
          }
        }
      }
      tr.n++; tr.t = t; tr.lat = v.lat; tr.lon = v.lon; tr.sog = +v.sog || 0; tr.nav = +v.nav || 0;
      this._heard(v.mmsi, v.lat, v.lon, t);
    }
    this.tracks.set(v.mmsi, tr);
    if (this.tracks.size > MAX_TRACKS) this.tracks.delete(this.tracks.keys().next().value);
  }

  _heard(mmsi, lat, lon, t) {
    const k = cellKey(lat, lon, CELL_DEG);
    let c = this.cells.get(k);
    if (c) this.cells.delete(k); else c = new Map();
    c.delete(mmsi); c.set(mmsi, t);
    if (c.size > CELL_RECENT) c.delete(c.keys().next().value);
    this.cells.set(k, c);
    if (this.cells.size > MAX_CELLS) this.cells.delete(this.cells.keys().next().value);
  }

  _othersSince(tr, since) {
    const c = this.cells.get(cellKey(tr.lat, tr.lon, CELL_DEG));
    if (!c) return 0;
    let n = 0;
    for (const [m, t] of c) if (m !== tr.mmsi && t > since) n++;
    return n;
  }

  _emit(ev) {
    this.c[ev.kind] = (this.c[ev.kind] || 0) + 1;
    this.events.unshift(ev);
    if (this.events.length > MAX_EVENTS) this.events.length = MAX_EVENTS;
    return ev;
  }

  // Once per snapshot: dark checks, ship-to-ship pairs, expiry.
  sweep(now) {
    now = now == null ? this.now() : now;
    // tracks: oldest first, so stop at the first one heard inside the window
    for (const [m, tr] of this.tracks) {
      if (now - tr.t <= TRACK_KEEP_MS) break;
      this.tracks.delete(m);
    }
    for (const tr of this.tracks.values()) {
      const gap = now - tr.t;
      if (gap < DARK_MIN_GAP_MS) break; // newer tracks follow: none of them is silent long enough
      if (tr.darkEv || tr.n < DARK_MIN_REPORTS || !tr.iv || tr.iv > DARK_MAX_IV_MS) continue;
      if (gap > DARK_MAX_GAP_MS || gap < Math.max(DARK_MIN_GAP_MS, 10 * tr.iv)) continue;
      if (tr.nav === 1 || tr.nav === 5) continue; // at anchor or moored: going quiet there is routine
      const others = this._othersSince(tr, tr.t + 5 * 60e3);
      if (others < DARK_COVER_OTHERS) continue;
      tr.darkEv = this._emit({ id: 'dark:' + tr.mmsi + ':' + tr.t, kind: 'dark', mmsi: tr.mmsi, name: tr.name, shipType: tr.type, lat: tr.lat, lon: tr.lon, ts: tr.t, gapMin: Math.round(gap / 6e4), coverage: others, lastKn: round(tr.sog, 1) });
    }
    // still-dark events keep their silence current
    for (const ev of this.events) if (ev.kind === 'dark' && !ev.backTs) ev.gapMin = Math.round((now - ev.ts) / 6e4);

    // ship-to-ship: slow, recently heard, not service craft, not moored
    const grid = new Map();
    for (const tr of this.tracks.values()) {
      if (now - tr.t > STS_FRESH_MS || tr.sog > STS_MAX_KN || tr.nav === 5 || isService(tr.type)) continue;
      const g = cellKey(tr.lat, tr.lon, 0.01);
      if (!grid.has(g)) grid.set(g, []);
      grid.get(g).push(tr);
    }
    // Crowding is counted around each cell, not in fixed big cells, so an anchorage that
    // straddles a cell boundary still counts as one crowd.
    const crowdMemo = new Map();
    const crowdAround = (gy, gx) => {
      const k = gy + ':' + gx;
      if (crowdMemo.has(k)) return crowdMemo.get(k);
      let n = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const c = grid.get((gy + dy) + ':' + (gx + dx)); if (c) n += c.length; }
      crowdMemo.set(k, n);
      return n;
    };
    const together = new Set();
    for (const [g, list] of grid) {
      const [gy, gx] = g.split(':').map(Number);
      if (crowdAround(gy, gx) >= STS_CROWD) continue;
      for (const a of list) {
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nb = grid.get((gy + dy) + ':' + (gx + dx));
          if (!nb) continue;
          for (const b of nb) {
            if (b.mmsi <= a.mmsi) continue;
            if (!isTanker(a.type) && !isTanker(b.type)) continue;
            if (km(a.lat, a.lon, b.lat, b.lon) > STS_MAX_KM) continue;
            const key = a.mmsi + '-' + b.mmsi;
            together.add(key);
            let p = this.pairs.get(key);
            if (!p) { p = { first: Math.max(a.t, b.t), last: now, ev: null }; this.pairs.set(key, p); }
            p.last = now; p.lat = (a.lat + b.lat) / 2; p.lon = (a.lon + b.lon) / 2;
            const dur = p.last - p.first;
            if (!p.ev && dur >= STS_MIN_MS) {
              const tk = isTanker(a.type) ? a : b, other = tk === a ? b : a;
              p.ev = this._emit({ id: 'sts:' + key + ':' + p.first, kind: 'sts', mmsi: tk.mmsi, name: tk.name, shipType: tk.type, other: other.mmsi, otherName: other.name, otherType: other.type, lat: round(p.lat, 5), lon: round(p.lon, 5), ts: p.first, durMin: Math.round(dur / 6e4) });
            } else if (p.ev) { p.ev.durMin = Math.round(dur / 6e4); p.ev.lat = round(p.lat, 5); p.ev.lon = round(p.lon, 5); }
          }
        }
      }
    }
    for (const [key, p] of this.pairs) if (!together.has(key) && now - p.last > STS_DROP_MS) { if (p.ev) p.ev.endTs = p.last; this.pairs.delete(key); }
    if (this.pairs.size > 20000) for (const k of Array.from(this.pairs.keys()).slice(0, this.pairs.size - 20000)) this.pairs.delete(k);

    // events: keep 6 h (an open dark event or ongoing transfer stays while it lasts)
    this.events = this.events.filter(ev => now - (ev.backTs || ev.endTs || (ev.kind === 'jump' ? ev.ts : now)) <= EVENT_KEEP_MS && now - ev.ts <= 24 * 3600e3);
    return this.events;
  }

  // Compact copies for the snapshot (the relay posts them; _lib/ais.js cleans them again).
  list(now) {
    now = now == null ? this.now() : now;
    return this.events.slice(0, MAX_EVENTS).map(ev => Object.assign({}, ev, { lat: round(ev.lat, 5), lon: round(ev.lon, 5) }));
  }

  status() {
    return { tracks: this.tracks.size, cells: this.cells.size, pairs: this.pairs.size, events: this.events.length, counts: Object.assign({}, this.c) };
  }
}

module.exports = { AisBehaviour, km, MAX_EVENTS, DARK_MIN_GAP_MS, STS_MIN_MS, JUMP_MIN_KN };
