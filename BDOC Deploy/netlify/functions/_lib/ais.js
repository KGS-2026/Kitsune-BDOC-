// ============================================================
// _lib/ais.js — the ship snapshot the droplet relay posts (p214)
// ============================================================
// The AISStream key used to sit in index.html, so every visitor had it. Now the wire
// daemon on the droplet holds the only connection (key in /etc/bdoc-wire/env as
// AISSTREAM_API_KEY, tools/wire/lib/ais.js) and posts the newest 10,000 positions here
// every 60 s:
//   ais-ingest.js  POST, x-wire-key: checks the snapshot and saves it to Blobs
//   proxy-ais.js   GET, paywalled like proxy-maritime (layer 'vessels'): serves it
// Nothing in this file knows the AISStream key or could leak it. Only positions, names,
// types and destinations come through, the same fields the page showed before.
//
// Row: [mmsi, lat, lon, hdg, sog, cog, type, name, dest, call, imo, nav, ageS]
// p219: the snapshot may also carry `events` from the relay's behaviour analytics
// (tools/wire/lib/ais-behavior.js): went dark, possible ship-to-ship, impossible jump.
// They are inferences and are cleaned here field by field like the rows.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
'use strict';

const STORE = 'ais-live';
const KEY = 'latest';
const MAX_ROWS = 12000;
const MAX_BODY = 4 * 1024 * 1024;
const STALE_MS = 10 * 60 * 1000;
const RELAY_SKEW_MS = 5 * 60 * 1000;
const MAX_EVENTS = 500;
const EVENT_KINDS = new Set(['dark', 'sts', 'jump']);
const EVENT_MAX_AGE_MS = 24 * 3600 * 1000;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const text = (s, max) => (typeof s === 'string'
  ? s.replace(/[\u0000-\u001f\u007f<>`\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');

function cleanRow(r) {
  if (!Array.isArray(r) || r.length < 13) return null;
  const [mmsi, lat, lon, hdg, sog, cog, type, name, dest, call, imo, nav, age] = r;
  if (!Number.isInteger(mmsi) || mmsi < 100000000 || mmsi > 999999999) return null;
  if (!isNum(lat) || !isNum(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  const inRange = (v, lo, hi) => (isNum(v) && v >= lo && v <= hi ? v : 0);
  return [mmsi, lat, lon, inRange(hdg, 0, 359), inRange(sog, 0, 102.2), inRange(cog, 0, 359),
    Number.isInteger(type) ? inRange(type, 0, 99) : 0, text(name, 40), text(dest, 40), text(call, 12),
    Number.isInteger(imo) ? inRange(imo, 0, 9999999) : 0, Number.isInteger(nav) ? inRange(nav, 0, 15) : 0,
    isNum(age) && age >= 0 ? Math.min(Math.round(age), 86400) : 0];
}

function cleanEvent(e, now) {
  if (!e || typeof e !== 'object' || !EVENT_KINDS.has(e.kind)) return null;
  const mmsi = e.mmsi;
  if (!Number.isInteger(mmsi) || mmsi < 100000000 || mmsi > 999999999) return null;
  const { lat, lon, ts } = e;
  if (!isNum(lat) || !isNum(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  if (!isNum(ts) || ts > now + RELAY_SKEW_MS || now - ts > EVENT_MAX_AGE_MS) return null;
  const n = (v, lo, hi) => (isNum(v) && v >= lo && v <= hi ? Math.round(v * 10) / 10 : undefined);
  const t = (v) => (isNum(v) && v <= now + RELAY_SKEW_MS && now - v <= EVENT_MAX_AGE_MS ? v : undefined);
  const other = Number.isInteger(e.other) && e.other >= 100000000 && e.other <= 999999999 ? e.other : undefined;
  const out = {
    id: e.kind + ':' + mmsi + (other ? '-' + other : '') + ':' + Math.round(ts),
    kind: e.kind, mmsi, name: text(e.name, 40), shipType: Number.isInteger(e.shipType) && e.shipType >= 0 && e.shipType <= 99 ? e.shipType : 0,
    lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5, ts: Math.round(ts),
    gapMin: n(e.gapMin, 0, 1440 * 7), durMin: n(e.durMin, 0, 1440 * 7), coverage: n(e.coverage, 0, 1000),
    km: n(e.km, 0, 40000), kn: n(e.kn, 0, 1e6), movedKm: n(e.movedKm, 0, 40000), lastKn: n(e.lastKn, 0, 102.2),
    fromLat: n(e.fromLat, -90, 90), fromLon: n(e.fromLon, -180, 180),
    other, otherName: other ? text(e.otherName, 40) : undefined,
    otherType: other && Number.isInteger(e.otherType) && e.otherType >= 0 && e.otherType <= 99 ? e.otherType : undefined,
    backTs: t(e.backTs), endTs: t(e.endTs)
  };
  for (const k of Object.keys(out)) if (out[k] === undefined || out[k] === '') delete out[k];
  return out;
}

function cleanEvents(list, now) {
  if (!Array.isArray(list)) return [];
  const out = [], seen = new Set();
  for (const e of list) {
    if (out.length >= MAX_EVENTS) break;
    const c = cleanEvent(e, now);
    if (!c || seen.has(c.id)) continue;
    seen.add(c.id); out.push(c);
  }
  return out;
}

// What the relay sent → what is stored. Throws on anything that is not a snapshot.
function clean(body, now = Date.now()) {
  if (!body || typeof body !== 'object' || body.v !== 1 || !Array.isArray(body.rows)) throw new Error('not a snapshot');
  const seen = new Set();
  const rows = [];
  for (const r of body.rows) {
    if (rows.length >= MAX_ROWS) break;
    const c = cleanRow(r);
    if (!c || seen.has(c[0])) continue;
    seen.add(c[0]);
    rows.push(c);
  }
  if (!rows.length) throw new Error('no usable rows');
  // The relay's clock is only trusted to within a few minutes of ours.
  const relayTs = isNum(body.ts) && Math.abs(body.ts - now) < RELAY_SKEW_MS ? body.ts : now;
  const snap = { v: 1, ts: now, relayTs, total: isNum(body.total) ? Math.min(Math.round(body.total), 1e6) : rows.length, rows };
  if (body.events !== undefined) snap.events = cleanEvents(body.events, now);
  return snap;
}

// "w,s,e,n" in degrees. w > e means the box crosses the antimeridian.
function parseBbox(s) {
  if (typeof s !== 'string' || !s) return null;
  const p = s.split(',').map(Number);
  if (p.length !== 4 || !p.every(Number.isFinite)) return null;
  const [w, so, e, n] = p;
  if (so < -90 || n > 90 || so > n || w < -180 || w > 180 || e < -180 || e > 180) return null;
  return { w, s: so, e, n };
}

function inBox(b, lat, lon) {
  if (lat < b.s || lat > b.n) return false;
  return b.w <= b.e ? lon >= b.w && lon <= b.e : lon >= b.w || lon <= b.e;
}

// Stored snapshot → the answer proxy-ais gives. `_stale` leads the object so the feed
// health check (feed-health.js judge) sees it in the first bytes.
function view(snap, q = {}, now = Date.now()) {
  if (!snap || !Array.isArray(snap.rows)) {
    return { _stale: true, ok: false, reason: 'no ship data from the relay yet', updated: null, ageS: null, total: 0, n: 0, rows: [] };
  }
  const age = Math.max(0, now - (snap.ts || 0));
  const stale = age > STALE_MS;
  const limit = Math.max(1, Math.min(parseInt(q.limit, 10) || MAX_ROWS, MAX_ROWS));
  const box = parseBbox(q.bbox);
  const rows = [];
  for (const r of snap.rows) {
    if (rows.length >= limit) break;
    if (box && !inBox(box, r[1], r[2])) continue;
    rows.push(r);
  }
  return {
    _stale: stale, ok: !stale, source: 'AISStream via the BDOC relay',
    updated: new Date(snap.ts).toISOString(), ageS: Math.round(age / 1000),
    total: snap.total || snap.rows.length, n: rows.length, rows,
    // p219: behaviour events (inferred), same box filter; ?events=0 leaves them out
    events: q.events === '0' || !Array.isArray(snap.events) ? [] : snap.events.filter(e => !box || inBox(box, e.lat, e.lon))
  };
}

module.exports = { STORE, KEY, MAX_ROWS, MAX_BODY, STALE_MS, MAX_EVENTS, clean, cleanRow, cleanEvent, cleanEvents, view, parseBbox, inBox };
