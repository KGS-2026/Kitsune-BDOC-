// ============================================================
// _lib/wx.js — what the droplet weather worker may store, and how it is read back (p221)
// ============================================================
// tools/wx/wx_worker.py builds, from NOAA's open buckets on AWS (US government work,
// public domain, 17 USC 105):
//   frame     one PNG of HRRR future radar or GOES-East/West infrared, with its bounds
//   manifest  the list of frames that make up a loop, newest run only
//   lightning GOES GLM flashes from the last 15 minutes
//   wind      the GFS 10 m wind field on a 1° grid, for the particle layer
// and posts each one as a JSON envelope {v:1, kind, meta, png?} to wx-ingest.js.
// clean() is the only door into Blobs store 'wx-live'. Anything it does not recognise is
// refused, so a stolen ingest key cannot turn the store into free file hosting.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
'use strict';

const STORE = 'wx-live';
// Netlify refuses a function request body over 6 MB. The worker keeps one envelope under
// this (tools/wx/wxlib.py MAX_INGEST_BYTES); base64 makes a PNG 4/3 bigger.
const MAX_BODY = 5500000;
const MAX_PNG = 4000000;
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// layer -> which paywall layer it sits behind, how many frames a loop may hold, and the
// box the frames must fall inside (west, south, east, north). No prototype, so a query like
// layer=__proto__ or layer=constructor finds nothing (and never reaches guard.js as "no layer").
const LAYERS = Object.assign(Object.create(null), {
  future: { guard: 'weather', keep: 30, box: [-135, 20, -60, 54], label: 'HRRR future radar' },
  'goes19-conus': { guard: 'clouds', keep: 16, box: [-153, 14, -49, 57], label: 'GOES-East infrared, US every 5 min' },
  'goes18-conus': { guard: 'clouds', keep: 16, box: [-180, 14, -89, 57], label: 'GOES-West infrared, US every 5 min' },
  'goes19-meso1': { guard: 'clouds', keep: 40, box: [-180, -90, 180, 90], label: 'GOES-East 1-minute storm sector 1' },
  'goes19-meso2': { guard: 'clouds', keep: 40, box: [-180, -90, 180, 90], label: 'GOES-East 1-minute storm sector 2' }
});
Object.freeze(LAYERS);
const ID_RE = /^([a-z0-9]+(?:-[a-z0-9]+)*)-(\d{8}T\d{4}Z)$/;
const LIGHTNING_MAX = 25000;
const LIGHTNING_WINDOW_S = 15 * 60;
const KEYS = { lightning: 'lightning', wind: 'wind' };

const num = (v) => typeof v === 'number' && Number.isFinite(v);
// The worker sends times as epoch seconds and model runs as 'YYYYMMDDHH'; an ISO string
// is taken too. -> ISO string, or null when it is not a time between 2020 and 2100.
function toIso(v) {
  let ms = NaN;
  if (num(v)) ms = v > 1e12 ? v : v * 1000;
  else if (typeof v === 'string' && /^\d{10}$/.test(v)) ms = Date.UTC(+v.slice(0, 4), +v.slice(4, 6) - 1, +v.slice(6, 8), +v.slice(8, 10));
  else if (typeof v === 'string' && v.length <= 30) ms = Date.parse(v);
  if (!Number.isFinite(ms) || ms < 1577836800000 || ms > 4102444800000) return null;
  return new Date(ms).toISOString();
}
const isoOk = (v) => toIso(v) !== null;
function bad(msg) { const e = new Error(msg); e.bad = true; throw e; }

function cleanBounds(b, box) {
  if (!Array.isArray(b) || b.length !== 4 || !b.every(num)) bad('bounds must be [w,s,e,n]');
  const [w, s, e, n] = b;
  if (!(w < e && s < n)) bad('bounds out of order');
  if (w < box[0] - 0.5 || s < box[1] - 0.5 || e > box[2] + 0.5 || n > box[3] + 0.5) bad('bounds outside the layer box');
  return [w, s, e, n].map(v => Math.round(v * 1e4) / 1e4);
}

function frameKey(layer, id) { return 'f/' + layer + '/' + id; }
function manifestKey(layer) { return 'm/' + layer; }

// -> {key, value} for frame, {key, value, keepIds} for manifest, {key, value} otherwise.
function clean(env, now) {
  if (!env || typeof env !== 'object' || env.v !== 1) bad('not a v1 envelope');
  const meta = env.meta;
  if (!meta || typeof meta !== 'object') bad('no meta');
  const kind = env.kind;

  if (kind === 'frame') {
    const L = LAYERS[meta.layer];
    if (!L) bad('unknown layer');
    const m = ID_RE.exec(String(meta.id || ''));
    if (!m || m[1] !== meta.layer) bad('bad frame id');
    if (!isoOk(meta.valid)) bad('bad valid time');
    if (typeof env.png !== 'string' || env.png.length > Math.ceil(MAX_PNG * 4 / 3) + 4) bad('png missing or too large');
    const png = Buffer.from(env.png, 'base64');
    if (png.length < 67 || png.length > MAX_PNG || !png.subarray(0, 8).equals(PNG_SIG)) bad('not a PNG');
    const value = {
      layer: meta.layer, id: meta.id, valid: toIso(meta.valid),
      bounds: cleanBounds(meta.bounds, L.box), png: png.toString('base64')
    };
    if (meta.run != null) { if (!isoOk(meta.run)) bad('bad run time'); value.run = toIso(meta.run); }
    if (meta.fcstMin != null) { if (!Number.isInteger(meta.fcstMin) || meta.fcstMin < 0 || meta.fcstMin > 2880) bad('bad fcstMin'); value.fcstMin = meta.fcstMin; }
    return { key: frameKey(meta.layer, meta.id), value };
  }

  if (kind === 'manifest') {
    const L = LAYERS[meta.layer];
    if (!L) bad('unknown layer');
    if (!Array.isArray(meta.frames) || meta.frames.length === 0 || meta.frames.length > L.keep) bad('frames: 1 to ' + L.keep);
    const frames = meta.frames.map(f => {
      const m = ID_RE.exec(String((f && f.id) || ''));
      if (!m || m[1] !== meta.layer) bad('bad frame id in manifest');
      if (!isoOk(f.valid)) bad('bad frame time in manifest');
      const o = { id: f.id, valid: toIso(f.valid) };
      if (Number.isInteger(f.fcstMin) && f.fcstMin >= 0 && f.fcstMin <= 2880) o.fcstMin = f.fcstMin;
      if (f.bounds != null) o.bounds = cleanBounds(f.bounds, L.box);   // a 1-minute storm sector moves
      return o;
    }).sort((a, b) => a.valid < b.valid ? -1 : a.valid > b.valid ? 1 : 0);
    const value = {
      layer: meta.layer, updated: toIso(meta.updated) || new Date(now).toISOString(),
      frames, label: L.label,
      source: 'NOAA (public domain) via BDOC weather worker'
    };
    if (meta.bounds != null) value.bounds = cleanBounds(meta.bounds, L.box);
    else if (!frames.every(f => f.bounds)) bad('bounds missing');
    if (meta.run != null) { if (!isoOk(meta.run)) bad('bad run time'); value.run = toIso(meta.run); }
    if (meta.palette) {
      const p = meta.palette;
      if (!Array.isArray(p.bins) || !Array.isArray(p.colors) || p.bins.length > 32 || p.colors.length !== p.bins.length ||
        !p.bins.every(num) || !p.colors.every(c => Array.isArray(c) && c.length === 4 && c.every(v => Number.isInteger(v) && v >= 0 && v <= 255))) bad('bad palette');
      value.palette = { bins: p.bins.slice(), colors: p.colors.map(c => c.slice()) };
    }
    if (meta.band != null) { if (!Number.isInteger(meta.band) || meta.band < 1 || meta.band > 16) bad('bad band'); value.band = meta.band; }
    return { key: manifestKey(meta.layer), value, keepIds: new Set(frames.map(f => f.id)) };
  }

  if (kind === 'lightning') {
    if (!isoOk(meta.updated)) bad('bad updated');
    if (!Array.isArray(meta.flashes) || meta.flashes.length > LIGHTNING_MAX) bad('flashes: up to ' + LIGHTNING_MAX);
    const flashes = [];
    for (const f of meta.flashes) {
      if (!Array.isArray(f) || f.length !== 5 || !f.every(num)) bad('flash must be [lat,lon,ageS,fJ,sat]');
      const [lat, lon, age, fj, sat] = f;
      if (lat < -90 || lat > 90 || lon < -180 || lon > 180 || age < 0 || age > LIGHTNING_WINDOW_S + 60 || fj < 0 || ![16, 17, 18, 19].includes(sat)) bad('flash out of range');
      flashes.push([Math.round(lat * 1e3) / 1e3, Math.round(lon * 1e3) / 1e3, Math.round(age), Math.round(fj * 10) / 10, sat]);
    }
    flashes.sort((a, b) => a[2] - b[2]);   // newest first: readers cap the list from the front
    return {
      key: KEYS.lightning,
      value: { updated: toIso(meta.updated), windowMin: 15, flashes, source: 'NOAA GOES GLM (public domain)' }
    };
  }

  if (kind === 'wind') {
    const { nx, ny, la1, lo1, dx, dy, u, v } = meta;
    if (!Number.isInteger(nx) || !Number.isInteger(ny) || nx < 2 || ny < 2 || nx * ny > 70000) bad('bad grid size');
    if (![la1, lo1, dx, dy].every(num) || dx <= 0 || dy <= 0) bad('bad grid origin');
    if (!Array.isArray(u) || !Array.isArray(v) || u.length !== nx * ny || v.length !== nx * ny) bad('u, v must be nx*ny');
    if (!u.every(x => Number.isInteger(x) && Math.abs(x) <= 2000) || !v.every(x => Number.isInteger(x) && Math.abs(x) <= 2000)) bad('u, v must be ints (m/s x10)');
    if (!isoOk(meta.run)) bad('bad run time');
    return {
      key: KEYS.wind,
      value: { run: toIso(meta.run), updated: toIso(meta.updated) || new Date(now).toISOString(), nx, ny, la1, lo1, dx, dy, scale: 0.1, u, v, source: 'NOAA GFS 0.25° analysis, 10 m wind, thinned to 1° (public domain)' }
    };
  }
  bad('unknown kind');
}

// ── reading back ───────────────────────────────────────────────────────────
function parseBbox(s) {
  if (typeof s !== 'string') return null;
  const p = s.split(',').map(Number);
  if (p.length !== 4 || !p.every(Number.isFinite)) return null;
  const [w, so, e, n] = p;
  if (so < -90 || n > 90 || so >= n || w < -180 || e > 180) return null;
  return [w, so, e, n];
}

// Flashes inside bbox (west may be > east across the antimeridian), newest first, capped.
function viewLightning(snap, q, now) {
  if (!snap || !Array.isArray(snap.flashes)) return { ok: false, _stale: true, flashes: [], n: 0, total: 0, source: 'NOAA GOES GLM' };
  const box = parseBbox(q && q.bbox);
  const cap = Math.max(1, Math.min(10000, parseInt((q && q.limit) || '5000', 10) || 5000));
  const ageS = Math.max(0, Math.round((now - Date.parse(snap.updated)) / 1000));
  const inside = (lat, lon) => {
    if (!box) return true;
    if (lat < box[1] || lat > box[3]) return false;
    return box[0] <= box[2] ? (lon >= box[0] && lon <= box[2]) : (lon >= box[0] || lon <= box[2]);
  };
  const rows = [];
  for (const f of snap.flashes) {
    if (!inside(f[0], f[1])) continue;
    rows.push(f);
    if (rows.length >= cap) break;
  }
  return {
    ok: true, _stale: ageS > 300, updated: snap.updated, ageS, windowMin: snap.windowMin || 15,
    total: snap.flashes.length, n: rows.length, flashes: rows, source: snap.source
  };
}

module.exports = {
  toIso, STORE, MAX_BODY, MAX_PNG, LAYERS, KEYS, ID_RE, LIGHTNING_MAX,
  clean, frameKey, manifestKey, parseBbox, viewLightning
};
