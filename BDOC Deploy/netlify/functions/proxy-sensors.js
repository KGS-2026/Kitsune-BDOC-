// proxy-sensors (p223): four U.S. Government sensor feeds, read server-side and cut down
// to what the map draws.
//
//   GET ?what=rivers&bbox=w,s,e,n   NOAA NWPS river gauges in the view (whole-degree box,
//                                   at most 70 x 36 degrees; past 600 sq deg only gauges at
//                                   action stage or worse come back)
//   GET ?what=smoke                 NOAA HMS smoke polygons for today (UTC), or yesterday's
//                                   while today's file is not out yet
//   GET ?what=airports              FAA NAS status (ground stops, ground delay programs,
//                                   delays, closures), placed with aviationweather.gov
//                                   station coordinates
//   GET ?what=buoys                 NOAA NDBC latest observation per station, last 6 hours
//
// All Operator layers (guard.js: rivers, smoke, airports, buoys). Every upstream is public
// domain and keyless; requests carry an identifying User-Agent. Nothing the browser sends
// reaches an upstream except the rounded box.
// (c) 2026 Kitsune Global Solutions LLC
'use strict';

const S = require('./_lib/sensors');

const UA = 'KITSUNE-BDOC/8.0 (kgsbdoc.netlify.app)';
// seconds an answer is kept (here and in guard.js's memo) per feed
const TTL = { rivers: 300, smoke: 900, airports: 120, buoys: 600, stations: 7 * 86400 };

const out = (statusCode, body, maxAge) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Netlify-Vary': 'query', 'Cache-Control': maxAge ? 'public, max-age=' + maxAge : 'no-store' },
  body: JSON.stringify(body)
});

const cache = (globalThis.__bdocSensorCache = globalThis.__bdocSensorCache || new Map());
function cacheGet(k, now) { const e = cache.get(k); if (!e) return null; if (e.exp <= now) { cache.delete(k); return null; } return e.v; }
function cachePut(k, v, exp) { cache.set(k, { v, exp }); while (cache.size > 300) cache.delete(cache.keys().next().value); }
// airport coordinates do not move; kept apart so the feed cache cannot push them out
const stations = (globalThis.__bdocStationCache = globalThis.__bdocStationCache || new Map());

async function get(deps, url, accept, ms) {
  const f = deps.fetch || fetch;
  const r = await f(url, { headers: { 'User-Agent': UA, Accept: accept }, signal: AbortSignal.timeout(ms || 12000) });
  return r;
}

async function rivers(q, deps, now) {
  const b = S.roundBbox(q.bbox);
  if (!b) return out(400, { error: 'bbox=w,s,e,n in degrees, at most ' + S.MAX_SPAN[0] + ' x ' + S.MAX_SPAN[1] });
  const key = 'rivers:' + b.join(',');
  const hit = cacheGet(key, now);
  if (hit) return out(200, hit, TTL.rivers);
  let r;
  try { r = await get(deps, S.riversUrl(b), 'application/json', 15000); }
  catch (e) { return out(502, { ok: false, error: 'NWPS unreachable' }); }
  if (!r.ok) return out(502, { ok: false, error: 'NWPS ' + r.status });
  let j;
  try { j = await r.json(); } catch (e) { return out(502, { ok: false, error: 'NWPS sent something other than JSON' }); }
  const body = Object.assign({ ok: true, updated: new Date(now).toISOString(), source: 'NOAA National Water Prediction Service' }, S.shapeRivers(j, b));
  cachePut(key, body, now + TTL.rivers * 1000);
  return out(200, body, TTL.rivers);
}

async function smoke(q, deps, now) {
  const hit = cacheGet('smoke', now);
  if (hit) return out(200, hit, TTL.smoke);
  // Analysts start the day's file after their first pass, so early in the UTC day it may be
  // missing or empty; yesterday's last analysis is the newest there is then.
  let lastErr = 'HMS unreachable', todayEmpty = false;
  for (const back of [0, 1]) {
    const ms = now - back * 86400e3;
    let r;
    try { r = await get(deps, S.hmsUrl(ms), 'application/vnd.google-earth.kml+xml, application/xml, text/xml', 15000); }
    catch (e) { lastErr = 'HMS unreachable'; continue; }
    if (!r.ok) { lastErr = 'HMS ' + r.status; continue; }
    const text = await r.text();
    if (text.length > 12e6) { lastErr = 'HMS file too large'; continue; }
    if (!/<(?:kml|Document)\b/i.test(text)) { lastErr = 'HMS sent no KML'; continue; }
    const p = S.parseHms(text);
    if (!p.polys.length && back === 0) { todayEmpty = true; continue; }
    const body = Object.assign({ ok: true, day: S.hmsDay(ms), today: back === 0, updated: new Date(now).toISOString(),
      source: 'NOAA/NESDIS Hazard Mapping System (analyst-drawn from satellite imagery)' }, p);
    cachePut('smoke', body, now + TTL.smoke * 1000);
    return out(200, body, TTL.smoke);
  }
  // today's file is out and holds no smoke, and yesterday's cannot be read: that is an answer
  if (todayEmpty) {
    const body = { ok: true, day: S.hmsDay(now), today: true, polys: [], counts: { light: 0, medium: 0, heavy: 0, unknown: 0, skipped: 0 }, vertices: 0,
      updated: new Date(now).toISOString(), source: 'NOAA/NESDIS Hazard Mapping System (analyst-drawn from satellite imagery)' };
    cachePut('smoke', body, now + 300e3);
    return out(200, body, 300);
  }
  return out(502, { ok: false, error: lastErr });
}

async function coordsFor(arpts, deps, now) {
  const have = Object.create(null), need = [];
  for (const a of arpts) {
    const e = stations.get(a);
    if (e && e.exp > now) { if (e.v) have[a] = e.v; continue; }
    const icao = S.icaoOf(a);
    if (icao) need.push([a, icao]);
  }
  for (let i = 0; i < need.length; i += 40) {
    const chunk = need.slice(i, i + 40);
    let found = Object.create(null);
    try {
      const r = await get(deps, S.stationUrl(chunk.map(c => c[1])), 'application/json', 8000);
      if (r.ok) found = S.stationsOf(await r.json());
      else continue;   // try again next request
    } catch (e) { continue; }
    for (const [a, icao] of chunk) {
      const v = found[a] || found[icao] || null;
      // a miss is remembered for a day, a hit for a week
      stations.set(a, { v, exp: now + (v ? TTL.stations : 86400) * 1000 });
      if (v) have[a] = v;
    }
  }
  while (stations.size > 2000) stations.delete(stations.keys().next().value);
  return have;
}

async function airports(q, deps, now) {
  const hit = cacheGet('airports', now);
  if (hit) return out(200, hit, TTL.airports);
  let r;
  try { r = await get(deps, S.NAS, 'application/xml, text/xml', 10000); }
  catch (e) { return out(502, { ok: false, error: 'FAA NAS status unreachable' }); }
  if (!r.ok) return out(502, { ok: false, error: 'FAA NAS status ' + r.status });
  const text = await r.text();
  if (!/<AIRPORT_STATUS_INFORMATION\b/i.test(text)) return out(502, { ok: false, error: 'FAA NAS status sent no status document' });
  const p = S.parseNas(text);
  const coords = await coordsFor([...new Set(p.items.map(i => i.arpt))], deps, now);
  const list = S.byAirport(p.items, coords);
  const body = { ok: true, faaUpdated: p.updated, updated: new Date(now).toISOString(), airports: list,
    unplaced: list.filter(a => a.lat === null).map(a => a.arpt), source: 'FAA Air Traffic Control System Command Center (NAS status)' };
  cachePut('airports', body, now + TTL.airports * 1000);
  return out(200, body, TTL.airports);
}

async function buoys(q, deps, now) {
  const hit = cacheGet('buoys', now);
  if (hit) return out(200, hit, TTL.buoys);
  let r;
  try { r = await get(deps, S.NDBC, 'text/plain', 15000); }
  catch (e) { return out(502, { ok: false, error: 'NDBC unreachable' }); }
  if (!r.ok) return out(502, { ok: false, error: 'NDBC ' + r.status });
  const p = S.parseNdbc(await r.text(), now);
  if (!p.buoys.length) return out(502, { ok: false, error: 'NDBC sent no readable observations' });
  const body = Object.assign({ ok: true, updated: new Date(now).toISOString(), units: { wspd: 'm/s', gst: 'm/s', wvht: 'm', pres: 'hPa', atmp: 'degC', wtmp: 'degC', dewp: 'degC', vis: 'nmi', tide: 'ft' },
    source: 'NOAA National Data Buoy Center' }, p);
  cachePut('buoys', body, now + TTL.buoys * 1000);
  return out(200, body, TTL.buoys);
}

async function inner(event, deps = {}) {
  const q = (event && event.queryStringParameters) || {};
  const now = deps.now || Date.now();
  const what = String(q.what || '');
  if (what === 'rivers') return rivers(q, deps, now);
  if (what === 'smoke') return smoke(q, deps, now);
  if (what === 'airports') return airports(q, deps, now);
  if (what === 'buoys') return buoys(q, deps, now);
  return out(400, { error: 'what= rivers | smoke | airports | buoys' });
}

// Every route is a paid layer. An unknown what= is still checked against 'rivers' so a
// typo can never read as free.
function layerOf(event) {
  const q = (event && event.queryStringParameters) || {};
  return S.LAYERS[String(q.what || '')] || 'rivers';
}

module.exports.inner = inner;
module.exports.layerOf = layerOf;
module.exports._cache = cache;
module.exports._stations = stations;
module.exports.handler = require('./_lib/guard').wrap({ name: 'proxy-sensors', layer: layerOf, rate: [120, 60] }, (event) => inner(event));
