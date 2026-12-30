// ============================================================
// _lib/feed-health.js — when did each source last answer with data?
//
// p213. "Flying blind" means a feed died and nothing said so. Every function that pulls
// a source calls record(); the answer is kept per source in Netlify Blobs (store
// 'feed-health', key 'src/<id>') and served by feed-health.mjs to the FEEDS panel
// (js/bdoc-feed-health.js).
//
// Writes are throttled: one per source per container every WRITE_EVERY_MS, except that
// a change between ok and failing is written at once. Never throws, never blocks a
// response for more than one small write.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
'use strict';

const WRITE_EVERY_MS = 5 * 60 * 1000;
const STORE = 'feed-health';

// id → what the panel shows. every = how often the source should give fresh data
// (minutes); stale after 3× that, down after 8× or when the last try failed.
const SOURCES = {
  'gdelt-gkg':        { label: 'GDELT GKG files (24 h store)', layer: 'news, conflict, cyber', every: 15 },
  'gdelt-doc':        { label: 'GDELT DOC API', layer: 'news', every: 60 },
  'cyber-publishers': { label: 'Cyber news publishers (12 RSS)', layer: 'cyber incidents', every: 30 },
  'cyber-gkg':        { label: 'GDELT cyber stories', layer: 'cyber incidents', every: 15 },
  'cisa':             { label: 'CISA advisories', layer: 'cyber incidents', every: 360 },
  'cert-fr':          { label: 'CERT-FR (ANSSI) publications', layer: 'cyber incidents', every: 1440 },
  'cert-eu':          { label: 'CERT-EU advisories', layer: 'cyber incidents', every: 1440 },
  'ic3':              { label: 'FBI IC3 PSAs + industry alerts', layer: 'cyber incidents', every: 1440 },
  // Every proxy behind guard.js is recorded as fn:<name> (see judge() below).
  'fn:proxy-gdelt':      { label: 'News / conflict feed (GDELT)', layer: 'news, conflict', every: 15 },
  'fn:proxy-gdeltevents':{ label: 'War live events (GDELT)', layer: 'war live', every: 15 },
  'fn:proxy-newsgeo':    { label: 'War live news map', layer: 'war live', every: 15 },
  'fn:proxy-firms':      { label: 'NASA FIRMS fires', layer: 'fire', every: 60 },
  'fn:proxy-gdacs':      { label: 'GDACS disasters', layer: 'quakes, floods, cyclones, volcanoes', every: 60 },
  'fn:proxy-ucdp':       { label: 'UCDP conflict events', layer: 'UCDP', every: 1440 },
  'fn:proxy-weather':    { label: 'NWS alerts / storms', layer: 'alerts, hurricanes, lightning', every: 15 },
  'fn:proxy-adsb':       { label: 'Aircraft (ADS-B)', layer: 'air', every: 5 },
  'fn:proxy-maritime':   { label: 'Ships (AIS)', layer: 'vessels', every: 15 },
  // p214: the droplet relay posts every 60 s; health writes are throttled to 5 min.
  'ais-relay':           { label: 'AISStream relay (ships worldwide)', layer: 'vessels', every: 5 },
  'fn:proxy-ais':        { label: 'Ships worldwide (AISStream)', layer: 'vessels', every: 15 },
  // p221: the droplet weather worker posts radar, lightning and satellite frames every 1-10 min.
  'wx-worker':           { label: 'BDOC weather worker (HRRR, GLM, GOES, GFS)', layer: 'radar, lightning, clouds, wind', every: 5 },
  'fn:proxy-wx':         { label: 'Weather worker frames, MET Norway, AirNow', layer: 'radar, lightning, clouds, wind, air quality', every: 15 },
  'fn:proxy-outages':    { label: 'Internet outages', layer: 'outages', every: 30 },
  'fn:proxy-swpc':       { label: 'Space weather (NOAA SWPC)', layer: 'space weather', every: 30 },
  'fn:proxy-cisa':       { label: 'CISA KEV', layer: 'cyber', every: 1440 },
  'fn:proxy-cyber':      { label: 'Threat IOC feeds', layer: 'IOC', every: 60 },
  'fn:proxy-eu':         { label: 'EU warnings / Copernicus EMS', layer: 'EU warnings', every: 60 },
  'fn:proxy-celestrak':  { label: 'Satellites (CelesTrak)', layer: 'sat', every: 360 },
  'fn:proxy-launches':   { label: 'Launches', layer: 'sat', every: 360 }
};

// What a proxy answered → { ok, n }. Empty can be true (no fires in view), so an empty
// list is ok with n 0; stale / down markers and errors are not.
function judge(res) {
  if (!res || typeof res.statusCode !== 'number') return { ok: false, err: 'no response' };
  if (res.statusCode >= 400) return { ok: false, err: 'HTTP ' + res.statusCode };
  const body = typeof res.body === 'string' ? res.body : '';
  if (!body) return { ok: res.statusCode === 204, n: 0 };
  const bad = { ok: false, err: 'served stale or down' };
  let n = null, j;
  if (body.length < 3e6 && /^\s*[[{]/.test(body)) {
    try {
      j = JSON.parse(body);
      const arr = Array.isArray(j) ? j : (j.features || j.items || j.articles || j.incidents || j.events || j.data || null);
      if (Array.isArray(arr)) n = arr.length;
    } catch (_) { /* not JSON: fine, count unknown */ }
  }
  // p256: only the answer's own markers count. Text search also matched a nested one: a single
  // dead outlet in the news map's `_sources` marked the whole healthy feed down.
  if (j && typeof j === 'object') {
    if (j._stale === true || j.ok === false || j.status === 'down' || j._gdelt_status === 'down' ||
        j._status === 'down' || j._status === 'stale') return bad;
  } else if (/^\s*\{\s*"ok"\s*:\s*false/.test(body) || /"_stale"\s*:\s*true/.test(body.slice(0, 400) + ' ' + body.slice(-400))) {
    return bad; // too big to parse, or cut short
  }
  return { ok: true, n };
}

const last = (globalThis.__feedHealthLast = globalThis.__feedHealthLast || new Map());

// result: { ok: bool, n: items (optional), ms: took (optional), err: short text (optional) }
// store: a Blobs store, or a function that returns one (only called when a write is due).
async function record(store, id, result, now = Date.now()) {
  try {
    if (!store || !id) return false;
    const ok = !!(result && result.ok);
    const prev = last.get(id);
    if (prev && prev.ok === ok && now - prev.t < WRITE_EVERY_MS) return false;
    if (typeof store === 'function') store = store();
    if (!store) return false;
    last.set(id, { ok, t: now });
    const key = 'src/' + id;
    let row = null;
    try { row = await store.get(key, { type: 'json' }); } catch (_) { row = null; }
    row = row || { id, okCount: 0, failCount: 0 };
    row.lastTry = new Date(now).toISOString();
    if (ok) {
      row.lastOk = row.lastTry; row.okCount = (row.okCount || 0) + 1;
      if (result.n != null) row.n = result.n;
      row.lastErr = null;
    } else {
      row.failCount = (row.failCount || 0) + 1;
      row.lastErr = String((result && result.err) || 'no data').slice(0, 120);
      row.lastFail = row.lastTry;
    }
    if (result && result.ms != null) row.ms = result.ms;
    await store.setJSON(key, row);
    return true;
  } catch (_) { return false; }
}

// Row as kept → row as shown. status: ok | stale | down | idle | unknown
// p227: p212 put most proxies behind a sign-in and p206c starts every visit with no
// layers on, so a healthy source can simply not be ASKED for a day. Age alone (the old
// 8× rule) graded that "down" and the panel cried wolf — on 2026-12-02 it showed 18 down
// feeds that were all fine. Now: DOWN means the last call failed; IDLE means the last
// call was fine but nobody has pulled the source for 8× its interval.
function grade(row, now = Date.now()) {
  const meta = SOURCES[row.id] || { label: String(row.id).replace(/^fn:(?:proxy-)?/, ''), layer: '', every: 60 };
  const okAge = row.lastOk ? (now - Date.parse(row.lastOk)) / 60000 : Infinity;
  const tryAge = row.lastTry ? (now - Date.parse(row.lastTry)) / 60000 : Infinity;
  const failedLast = !!(row.lastFail && (!row.lastOk || Date.parse(row.lastFail) > Date.parse(row.lastOk)));
  let status = 'ok';
  if (!row.lastOk && !row.lastFail && !row.lastTry) status = 'unknown';
  else if (failedLast && okAge > meta.every * 3) status = 'down';
  else if (!failedLast && tryAge > meta.every * 8) status = 'idle';
  else if (okAge > meta.every * 3 || failedLast) status = 'stale';
  return {
    id: row.id, label: meta.label, layer: meta.layer, every: meta.every, status,
    lastOk: row.lastOk || null, lastTry: row.lastTry || null, okAgeMin: isFinite(okAge) ? Math.round(okAge) : null,
    tryAgeMin: isFinite(tryAge) ? Math.round(tryAge) : null,
    n: row.n == null ? null : row.n, lastErr: failedLast ? (row.lastErr || null) : null
  };
}

module.exports = { SOURCES, STORE, WRITE_EVERY_MS, record, grade, judge, _last: last };
