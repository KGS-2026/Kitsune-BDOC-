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
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
'use strict';

const STORE = 'ais-live';
const KEY = 'latest';
const MAX_ROWS = 12000;
const MAX_BODY = 4 * 1024 * 1024;
const STALE_MS = 10 * 60 * 1000;
const RELAY_SKEW_MS = 5 * 60 * 1000;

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
  return { v: 1, ts: now, relayTs, total: isNum(body.total) ? Math.min(Math.round(body.total), 1e6) : rows.length, rows };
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
    total: snap.total || snap.rows.length, n: rows.length, rows
  };
}

module.exports = { STORE, KEY, MAX_ROWS, MAX_BODY, STALE_MS, clean, cleanRow, view, parseBbox, inBox };
