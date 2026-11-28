// ============================================================
// proxy-wx.js — the rebuilt weather package's one read endpoint (p221)
// ============================================================
// GET /.netlify/functions/proxy-wx?what=...
//   manifest&layer=future|goes19-conus|goes18-conus|goes19-meso1|goes19-meso2
//        -> the loop's frame list (Blobs 'wx-live', written by wx-ingest.js)
//   frame&layer=..&id=..      -> image/png of one frame (ids are immutable)
//   lightning[&bbox=w,s,e,n][&limit=N] -> GOES GLM flashes, last 15 minutes
//   wind                      -> GFS 10 m wind on a 1° grid for the particle layer
//   forecast&lat=..&lon=..    -> MET Norway Locationforecast 2.0, hourly then 6-hourly,
//                                about 9 days, worldwide. Free (like the old Tomorrow.io
//                                fallback it replaces) so the right-click forecast works
//                                for every plan.
//   aqi&bbox=w,s,e,n          -> US EPA AirNow monitor readings (ozone, PM2.5), needs
//                                AIRNOW_API_KEY in Netlify env.
//   geotimes                  -> (p222) the frames each geostationary satellite can show
//                                now: GOES-East/West and Himawari times from NASA GIBS
//                                (the browser then loads GIBS tiles itself), Meteosat slots
//                                for each EUMETSAT product. See _lib/geosat.js.
//   eumet&product=..&t=ISO    -> (p222) one Meteosat picture of the 0° disk as image/png,
//                                fetched from EUMETView. Only frames that are EUMETSAT Core
//                                data are served (hourly infrared; 10-min lightning and fire).
// Licences, checked 2026-11-28:
//   NOAA HRRR / GOES / GLM / GFS: US government work, public domain (17 USC 105).
//   MET Norway: CC BY 4.0 and NLOD 2.0, commercial use allowed with the credit
//     "Based on data from MET Norway"; their terms ask for an identifying User-Agent,
//     coordinates to at most 4 decimals, and honouring Expires. All three are done here.
//   AirNow: free federal data; preliminary, not for regulatory use; credit AirNow and
//     the reporting agencies; keep under 500 requests an hour per key (20-min cache here).
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
'use strict';

const wx = require('./_lib/wx');
const geo = require('./_lib/geosat');
const blobstore = require('./_lib/blobstore');

const UA = 'KITSUNE-BDOC/8.0 (kgsbdoc.netlify.app)';
const METNO = 'https://api.met.no/weatherapi/locationforecast/2.0/compact';
const AIRNOW = 'https://www.airnowapi.org/aq/data/';
const STALE_S = { future: 45 * 60, sat: 20 * 60, wind: 8 * 3600 };

const out = (statusCode, body, maxAge) => ({
  statusCode,
  // public + max-age: guard.js keeps a paid answer in its per-instance memo for that long
  // and then sends the browser 'private, no-store' (markGated); the free forecast can sit
  // in the CDN, keyed by query.
  headers: { 'Content-Type': 'application/json', 'Netlify-Vary': 'query', 'Cache-Control': maxAge ? 'public, max-age=' + maxAge : 'no-store' },
  body: JSON.stringify(body)
});

// Small per-instance caches for the two upstreams that are not ours.
const cache = (globalThis.__bdocWxCache = globalThis.__bdocWxCache || new Map());
function cacheGet(k, now) { const e = cache.get(k); if (!e) return null; if (e.exp <= now) { cache.delete(k); return null; } return e.v; }
function cachePut(k, v, exp) { cache.set(k, { v, exp }); while (cache.size > 400) cache.delete(cache.keys().next().value); }

function round(v, d) { const f = Math.pow(10, d); return Math.round(v * f) / f; }

// MET Norway compact -> rows [isoTime, tempC, windMs, windFromDeg, rh, cloudPct, precipMm, symbol, stepH]
// precip and symbol are for the step that starts at that time (1 h while MET gives hourly
// steps, then 6 h).
function shapeMetno(j) {
  const ts = (j && j.properties && Array.isArray(j.properties.timeseries)) ? j.properties.timeseries : [];
  const rows = [];
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i], d = (t.data && t.data.instant && t.data.instant.details) || {};
    const n1 = t.data && t.data.next_1_hours, n6 = t.data && t.data.next_6_hours;
    const next = ts[i + 1] ? (Date.parse(ts[i + 1].time) - Date.parse(t.time)) / 3600e3 : 6;
    const step = next <= 1.01 && n1 ? 1 : 6;
    const blk = step === 1 ? n1 : (n6 || n1);
    const pr = blk && blk.details && typeof blk.details.precipitation_amount === 'number' ? blk.details.precipitation_amount : null;
    const sym = blk && blk.summary && typeof blk.summary.symbol_code === 'string' ? blk.summary.symbol_code.slice(0, 40) : null;
    if (!Number.isFinite(Date.parse(t.time))) continue;
    rows.push([t.time, num(d.air_temperature), num(d.wind_speed), num(d.wind_from_direction), num(d.relative_humidity),
      num(d.cloud_area_fraction), pr, sym, step]);
  }
  return {
    updated: (j && j.properties && j.properties.meta && j.properties.meta.updated_at) || null,
    rows
  };
}
function num(v) { return typeof v === 'number' && Number.isFinite(v) ? v : null; }

async function forecast(q, deps, now) {
  const lat = Number(q.lat), lon = Number(q.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return out(400, { error: 'lat, lon required' });
  // 2 decimals (about 1 km) keeps MET's 4-decimal limit and lets nearby clicks share a cache entry.
  const la = round(lat, 2), lo = round(lon, 2);
  const key = 'metno:' + la + ',' + lo;
  const hit = cacheGet(key, now);
  if (hit) return out(200, hit, 600);
  const f = deps.fetch || fetch;
  let res;
  try {
    res = await f(METNO + '?lat=' + la + '&lon=' + lo, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
  } catch (e) { return out(502, { ok: false, error: 'MET Norway unreachable' }); }
  if (!res.ok) return out(502, { ok: false, error: 'MET Norway ' + res.status });
  const j = await res.json();
  const shaped = shapeMetno(j);
  if (!shaped.rows.length) return out(502, { ok: false, error: 'MET Norway gave no forecast' });
  const body = {
    ok: true, lat: la, lon: lo, source: 'MET Norway Locationforecast 2.0',
    credit: 'Based on data from MET Norway', licence: 'CC BY 4.0',
    updated: shaped.updated, rows: shaped.rows
  };
  const exp = Date.parse((res.headers && res.headers.get && res.headers.get('expires')) || '');
  cachePut(key, body, Number.isFinite(exp) && exp > now ? Math.min(exp, now + 3 * 3600e3) : now + 30 * 60e3);
  return out(200, body, 600);
}

// AirNow: newest reading per site and pollutant inside the box, worst AQI per site.
function hourStamp(ms) { return new Date(ms).toISOString().slice(0, 13); }
function shapeAirnow(rows) {
  const sites = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    const lat = num(r.Latitude), lon = num(r.Longitude), aqi = num(r.AQI);
    if (lat == null || lon == null || aqi == null || aqi < 0) continue;
    const k = lat.toFixed(4) + ',' + lon.toFixed(4);
    const s = sites.get(k) || { lat, lon, site: String(r.SiteName || '').slice(0, 80), agency: String(r.AgencyName || '').slice(0, 80), p: {} };
    const p = String(r.Parameter || '').slice(0, 10), t = String(r.UTC || '');
    if (!s.p[p] || s.p[p].t < t) s.p[p] = { aqi: Math.round(aqi), t, cat: num(r.Category) };
    sites.set(k, s);
  }
  const outRows = [];
  for (const s of sites.values()) {
    let worst = null, worstP = null, t = '';
    for (const [p, v] of Object.entries(s.p)) { if (worst == null || v.aqi > worst) { worst = v.aqi; worstP = p; } if (v.t > t) t = v.t; }
    outRows.push([round(s.lat, 4), round(s.lon, 4), worst, worstP, s.site, s.agency, t, Object.fromEntries(Object.entries(s.p).map(([p, v]) => [p, v.aqi]))]);
  }
  outRows.sort((a, b) => b[2] - a[2]);
  return outRows;
}

async function aqi(q, deps, now) {
  const env = deps.env || process.env;
  const box = wx.parseBbox(q.bbox);
  if (!box) return out(400, { error: 'bbox=w,s,e,n required' });
  if (box[0] > box[2]) return out(400, { error: 'bbox may not cross the antimeridian' });
  if (!env.AIRNOW_API_KEY) return out(503, { ok: false, error: 'AirNow not configured: set AIRNOW_API_KEY in Netlify env', configured: false });
  // whole degrees, so a pan of a few km reuses the cached answer
  const b = [Math.floor(box[0]), Math.floor(box[1]), Math.ceil(box[2]), Math.ceil(box[3])];
  const key = 'airnow:' + b.join(',');
  const hit = cacheGet(key, now);
  if (hit) return out(200, hit, 600);
  const url = AIRNOW + '?startDate=' + hourStamp(now - 3 * 3600e3) + '&endDate=' + hourStamp(now - 3600e3) +
    '&parameters=OZONE,PM25&BBOX=' + b.join(',') + '&dataType=A&format=application/json&verbose=1&monitorType=0&includerawconcentrations=0';
  const f = deps.fetch || fetch;
  let res;
  try {
    res = await f(url + '&API_KEY=' + encodeURIComponent(env.AIRNOW_API_KEY), { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(12000) });
  } catch (e) { return out(502, { ok: false, error: 'AirNow unreachable' }); }
  if (!res.ok) return out(502, { ok: false, error: 'AirNow ' + res.status });
  let rows;
  try { rows = await res.json(); } catch (_) { return out(502, { ok: false, error: 'AirNow gave no JSON' }); }
  const body = {
    ok: true, bbox: b, source: 'US EPA AirNow', preliminary: true,
    credit: 'Air quality data from AirNow and the state, local and tribal agencies that report to it. Preliminary, not verified.',
    n: 0, rows: shapeAirnow(rows)
  };
  body.n = body.rows.length;
  cachePut(key, body, now + 20 * 60e3);
  return out(200, body, 600);
}

// ── p222 geostationary satellites ─────────────────────────────────────────
async function geotimes(q, deps, now) {
  const hit = cacheGet('geotimes', now);
  if (hit) return out(200, hit, 120);
  const f = deps.fetch || fetch;
  const sats = {};
  await Promise.all(Object.keys(geo.SATS).map(async (k) => {
    const S = geo.SATS[k];
    let times = [], error = null;
    try {
      const r = await f(geo.describeUrl(k, now), { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) error = 'GIBS ' + r.status;
      else times = geo.settledTimes(await r.text(), now);
      if (!error && !times.length) error = 'no settled frames';
    } catch (e) { error = 'GIBS unreachable'; }
    sats[k] = { times, latest: times.length ? times[times.length - 1] : null, error, lon: S.lon, strip: S.strip, alone: S.alone, full: S.full,
      credit: S.credit, maxZoom: 6, tiles: times.length ? geo.tileTemplate(k, '{time}') : null };
  }));
  const eumet = {};
  for (const k of Object.keys(geo.EUMET_PRODUCTS)) {
    const P = geo.EUMET_PRODUCTS[k];
    const t = geo.eumetSlots(k, now);
    eumet[k] = { times: t, stepMin: P.stepMin, box: geo.EUMET_BOX, label: P.label, credit: geo.eumetCredit(t[t.length - 1] || geo.iso(now)) };
  }
  const anyOk = Object.values(sats).some(s => s.times.length);
  const body = { ok: anyOk, updated: geo.iso(now), settleMin: geo.SETTLE_MIN, sats, eumet };
  // a failed GIBS answer is retried after a minute, a good one is reused for two
  cachePut('geotimes', body, now + (anyOk ? 120e3 : 60e3));
  return out(200, body, anyOk ? 120 : 30);
}

// Meteosat pictures are about 1 MB, so they get their own short list (guard.js only memos
// answers up to 1.5 MB, and a frame for a given time never changes).
const imgCache = (globalThis.__bdocEumetCache = globalThis.__bdocEumetCache || new Map());
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
async function eumet(q, deps, now) {
  const product = String(q.product || '');
  const t = String(q.t || '');
  if (!geo.EUMET_PRODUCTS[product]) return out(400, { error: 'product= meteosat-ir | meteosat-lightning | meteosat-fire' });
  if (!geo.eumetAllowed(product, t, now)) return out(400, { error: 'that time is not one of the frames on offer (see what=geotimes)' });
  const key = product + '@' + t;
  let png = imgCache.get(key);
  if (!png) {
    const f = deps.fetch || fetch;
    let r;
    try { r = await f(geo.eumetUrl(product, t), { headers: { 'User-Agent': UA, Accept: 'image/png' }, signal: AbortSignal.timeout(15000) }); }
    catch (e) { return out(502, { ok: false, error: 'EUMETView unreachable' }); }
    if (!r.ok) return out(502, { ok: false, error: 'EUMETView ' + r.status });
    png = Buffer.from(await r.arrayBuffer());
    // GeoServer answers an error as XML with status 200; only a real PNG is passed on
    if (png.length < 67 || png.length > 4500000 || !png.subarray(0, 8).equals(PNG_SIG)) return out(502, { ok: false, error: 'EUMETView gave no picture' });
    imgCache.set(key, png);
    while (imgCache.size > 24) imgCache.delete(imgCache.keys().next().value);
  }
  return {
    statusCode: 200,
    headers: { 'Content-Type': 'image/png', 'Netlify-Vary': 'query', 'Cache-Control': 'public, max-age=300',
      'X-BDOC-Bounds': geo.EUMET_BOX.join(','), 'X-BDOC-Credit': geo.eumetCredit(t) },
    body: png.toString('base64'),
    isBase64Encoded: true
  };
}

async function inner(event, deps = {}) {
  const q = (event && event.queryStringParameters) || {};
  const now = deps.now || Date.now();
  const what = String(q.what || '');
  if (what === 'forecast') return forecast(q, deps, now);
  if (what === 'aqi') return aqi(q, deps, now);
  if (what === 'geotimes') return geotimes(q, deps, now);
  if (what === 'eumet') return eumet(q, deps, now);

  const store = deps.store !== undefined ? deps.store : blobstore.store(wx.STORE, event);
  const read = async (k) => { if (!store) return null; try { return await store.get(k, { type: 'json' }); } catch (_) { return null; } };

  if (what === 'manifest') {
    const L = wx.LAYERS[q.layer];
    if (!L) return out(400, { error: 'unknown layer' });
    const m = await read(wx.manifestKey(q.layer));
    if (!m) return out(200, { ok: false, _stale: true, layer: q.layer, frames: [], label: L.label });
    const ageS = Math.round((now - Date.parse(m.updated)) / 1000);
    const limit = q.layer === 'future' ? STALE_S.future : STALE_S.sat;
    return out(200, Object.assign({ ok: true, _stale: ageS > limit, ageS }, m), 60);
  }
  if (what === 'frame') {
    const L = wx.LAYERS[q.layer];
    const m = wx.ID_RE.exec(String(q.id || ''));
    if (!L || !m || m[1] !== q.layer) return out(400, { error: 'bad layer or id' });
    const f = await read(wx.frameKey(q.layer, q.id));
    if (!f || typeof f.png !== 'string') return out(404, { error: 'no such frame' });
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'image/png', 'Netlify-Vary': 'query', 'Cache-Control': 'public, max-age=300', 'X-BDOC-Bounds': (f.bounds || []).join(',') },
      body: f.png,
      isBase64Encoded: true
    };
  }
  if (what === 'lightning') {
    return out(200, wx.viewLightning(await read(wx.KEYS.lightning), q, now), 30);
  }
  if (what === 'wind') {
    const w = await read(wx.KEYS.wind);
    if (!w) return out(200, { ok: false, _stale: true });
    const ageS = Math.round((now - Date.parse(w.updated || w.run)) / 1000);
    return out(200, Object.assign({ ok: true, _stale: ageS > STALE_S.wind, ageS }, w), 600);
  }
  return out(400, { error: 'what= manifest | frame | lightning | wind | forecast | aqi | geotimes | eumet' });
}

// Which paywall layer a request sits behind (guard.js). The forecast card stays free, as
// the Tomorrow.io fallback was; everything else is Operator, as before p221.
function layerOf(event) {
  const q = (event && event.queryStringParameters) || {};
  const what = String(q.what || '');
  if (what === 'forecast') return null;
  if (what === 'aqi') return 'airquality';
  if (what === 'lightning') return 'lightning';
  if (what === 'wind') return 'wind';
  if (what === 'geotimes') return 'clouds';
  if (what === 'eumet') { const P = geo.EUMET_PRODUCTS[String(q.product || '')]; return P ? P.guard : 'clouds'; }
  const L = wx.LAYERS[q.layer];
  return L ? L.guard : 'weather';
}

module.exports.inner = inner;
module.exports.layerOf = layerOf;
module.exports._shapeMetno = shapeMetno;
module.exports._shapeAirnow = shapeAirnow;
module.exports._cache = cache;
module.exports._imgCache = imgCache;
// 300 a minute: one radar loop is 13 NOAA frames from the browser plus up to 25 of ours.
module.exports.handler = require('./_lib/guard').wrap({ name: 'proxy-wx', layer: layerOf, rate: [300, 60] }, (event) => inner(event));
