// proxy-fused (p224): three county maps, each built from several Government feeds at once.
//
//   GET ?what=counties   The county brief's level for every U.S. county (countyrisk)
//   GET ?what=roads      Road weather impact per county (roadwx)
//   GET ?what=flood      Flood risk per county (floodrisk)
//
// The rules live in _lib/fusion.js. Each feed is read once per instance and kept 5
// minutes, so the three layers share one copy of the NWS alerts and the gauges. A feed
// that does not answer within 8 seconds is left out and named in "missing": the level is
// worked out from the feeds that did answer, so a missing feed can only hide a reason to
// raise a county, never invent one (the county brief's rule since 5 Nov).
//
// All three are Analyst layers (guard.js: they are on neither the Recon nor the Operator
// list). Every upstream is public domain and keyless except NASA FIRMS, which goes through
// proxy-firms in-process with the key it already uses. Nothing the browser sends reaches
// an upstream.
// (c) 2026 Kitsune Global Solutions LLC
'use strict';

const zlib = require('zlib');
const FX = require('./_lib/fusion');

const UA = 'KITSUNE-BDOC/8.0 (kgsbdoc.netlify.app)';
const TTL = 300;          // seconds a feed, and a full answer, is kept
const RETRY = 60;         // seconds a feed that failed is left alone before it is tried again
const FEED_MS = 8000;     // Netlify stops a synchronous function at about 10 s

const NWPS = 'https://mapservices.weather.noaa.gov/eventdriven/rest/services/water/riv_gauges/MapServer/';
const GAUGE_Q = "/query?where=status+IN+('action','minor','moderate','major')&returnGeometry=false&f=json&outFields=";
const WPC = 'https://mapservices.weather.noaa.gov/vector/rest/services/hazards/wpc_precip_hazards/MapServer/';
const ERO_Q = '/query?where=1%3D1&outFields=dn,outlook,valid_time,issue_time&returnGeometry=true&outSR=4326&maxAllowableOffset=0.02&f=geojson';

const URLS = Object.freeze({
  nws_alerts: 'https://api.weather.gov/alerts/active?status=actual',
  nwps_gauges: NWPS + '0' + GAUGE_Q + 'gaugelid,status,location,latitude,longitude,waterbody,state,observed,units,obstime',
  nwps_forecast: NWPS + '15' + GAUGE_Q + 'gaugelid,status,location,latitude,longitude,waterbody,state,forecast,units,fcsttime',
  nhc_storms: 'https://www.nhc.noaa.gov/CurrentStorms.json',
  usgs_quakes: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson',
  fema_shelters: 'https://gis.fema.gov/arcgis/rest/services/NSS/OpenShelters/MapServer/0/query?where=1%3D1' +
    '&outFields=shelter_name,city,latitude,longitude,shelter_status,evacuation_capacity,total_population&returnGeometry=true&outSR=4326&f=json',
  awc_metars: 'https://aviationweather.gov/data/cache/metars.cache.csv.gz',
  wpc_ero1: WPC + '0' + ERO_Q,
  wpc_ero2: WPC + '1' + ERO_Q
});
// FIRMS box: the 50 states, Puerto Rico and the U.S. Virgin Islands (lon1,lat1,lon2,lat2)
const FIRMS_AREA = '-180,17,-64,72';

const SOURCE = Object.freeze({
  counties: 'NOAA/NWS, NOAA NWPS, NOAA NHC, USGS, NASA FIRMS and FEMA, fused per county by BDOC',
  roads: 'NOAA/NWS alerts and aviationweather.gov airport observations, fused per county by BDOC',
  flood: 'NOAA/NWS, NOAA NWPS and NOAA WPC, fused per county by BDOC'
});
const NOTE = Object.freeze({
  counties: 'The county brief\'s level, worked out for every county. Click a county for its full brief.',
  roads: 'NWS warnings that close or slow roads, plus what airport weather stations report in the last 90 minutes.',
  flood: 'Flood warnings and watches, river gauges now and at the forecast crest, and WPC\'s rainfall outlook at the county centre.'
});

const out = (statusCode, body, maxAge) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Netlify-Vary': 'query', 'Cache-Control': maxAge ? 'public, max-age=' + maxAge : 'no-store' },
  body: JSON.stringify(body)
});

// County outlines and the point index, built once per instance (about 90 ms).
let geoIndex = null;
const counties = () => geoIndex || (geoIndex = FX.indexOf(FX.countiesFrom(require('./_lib/us-counties-10m.json'))));

// feed -> { v, exp } once read, { err, exp } after a failure, { p } while in flight
const cache = (globalThis.__bdocFusedCache = globalThis.__bdocFusedCache || new Map());

async function fetchOk(deps, url, accept) {
  const f = deps.fetch || fetch;
  const r = await f(url, { headers: { 'User-Agent': UA, Accept: accept }, signal: AbortSignal.timeout(FEED_MS) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r;
}
async function json(deps, url, accept) {
  const j = await (await fetchOk(deps, url, accept || 'application/json')).json();
  if (!j || typeof j !== 'object' || j.error) throw new Error('not an answer');
  return j;
}
// The METAR cache is gzipped. Some fetch stacks unzip it on the way in, some do not.
async function gzText(deps, url) {
  const r = await fetchOk(deps, url, 'application/gzip, text/csv');
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > 40e6) throw new Error('too large');
  return (buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf) : buf).toString('utf8');
}
function withTimeout(p, ms) {
  let t;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error('timeout')), ms); })]).finally(() => clearTimeout(t));
}

// Each loader returns what the rules read, already bucketed by county.
const LOAD = {
  nws_alerts: async (d) => FX.alertsByCounty(await json(d, URLS.nws_alerts, 'application/geo+json')),
  nwps_gauges: (d) => json(d, URLS.nwps_gauges),
  nwps_forecast: (d) => json(d, URLS.nwps_forecast),
  nhc_storms: async (d) => {
    const j = await json(d, URLS.nhc_storms);
    if (!Array.isArray(j.activeStorms)) throw new Error('no storm list');
    return j;
  },
  usgs_quakes: async (d, now) => FX.pointsByCounty(counties(), FX.quakesFrom(await json(d, URLS.usgs_quakes, 'application/geo+json'), now)),
  fema_shelters: async (d) => {
    const j = await json(d, URLS.fema_shelters);
    if (!Array.isArray(j.features)) throw new Error('no features');
    return FX.pointsByCounty(counties(), FX.sheltersFrom(j));
  },
  nasa_firms: async (d) => {
    const run = d.firms || ((q) => require('./proxy-firms').inner({ queryStringParameters: q }));
    const r = await withTimeout(Promise.resolve(run({ mode: 'area', area: FIRMS_AREA, days: '1' })), FEED_MS);
    if (!r || r.statusCode !== 200) throw new Error('FIRMS ' + (r && r.statusCode));
    const fires = FX.firesByCounty(counties(), String(r.body || ''));
    if (!fires) throw new Error('FIRMS sent no CSV');
    return fires;
  },
  awc_metars: async (d, now) => {
    const list = FX.metarsFrom(await gzText(d, URLS.awc_metars), now);
    if (!list.length) throw new Error('no readable reports');
    return list;
  },
  // today's outlook decides; tomorrow's only adds a WATCH, so it may be missing
  wpc_ero: async (d) => {
    const [d1, d2] = await Promise.all([json(d, URLS.wpc_ero1, 'application/geo+json'), json(d, URLS.wpc_ero2, 'application/geo+json').catch(() => null)]);
    if (!Array.isArray(d1.features)) throw new Error('no outlook');
    return { d1, d2: d2 && Array.isArray(d2.features) ? d2 : null };
  }
};

function feed(name, deps, now) {
  const e = cache.get(name);
  if (e && e.p) return e.p;
  if (e && e.exp > now) return e.err ? Promise.reject(e.err) : Promise.resolve(e.v);
  const p = Promise.resolve().then(() => LOAD[name](deps, now)).then(
    (v) => { cache.set(name, { v, exp: now + TTL * 1000 }); return v; },
    (err) => { cache.set(name, { err, exp: now + RETRY * 1000 }); throw err; });
  cache.set(name, { p });
  return p;
}

async function inner(event, deps = {}) {
  const q = (event && event.queryStringParameters) || {};
  const now = deps.now || Date.now();
  const what = String(q.what || '');
  if (!FX.LAYERS[what]) return out(400, { error: 'what= counties | roads | flood' });

  const G = counties();
  const names = FX.NEEDS[what];
  const sources = {}, got = {};
  for (const n of names) sources[n] = 'error';     // listed in a fixed order, whatever answers first
  await Promise.all(names.map(n => feed(n, deps, now).then(v => { got[n] = v; sources[n] = 'ok'; }, () => {})));
  if (!names.some(n => sources[n] === 'ok')) {
    return out(502, { ok: false, layer: FX.LAYERS[what], error: 'No feed answered', missing: FX.missingOf(sources) });
  }

  const f = { alerts: got.nws_alerts || null, nhc: got.nhc_storms || null, quakes: got.usgs_quakes || null,
    fires: got.nasa_firms || null, shelters: got.fema_shelters || null, metars: got.awc_metars || null,
    ero1: got.wpc_ero ? got.wpc_ero.d1 : null, ero2: got.wpc_ero ? got.wpc_ero.d2 : null };
  if (got.nwps_gauges || got.nwps_forecast) f.gauges = FX.gaugesByCounty(G, FX.gaugesFrom(got.nwps_gauges || null, got.nwps_forecast || null));

  const rows = FX.sortRows(FX.BUILD[what](G, f, now));
  const missing = FX.missingOf(sources);
  const body = { ok: true, layer: FX.LAYERS[what], updated: new Date(now).toISOString(), counts: FX.countsOf(rows),
    total: rows.length, counties: rows, sources, missing, source: SOURCE[what], note: NOTE[what] };
  // a partial answer is kept a minute, so the next one can pick up the missing feed
  return out(200, body, missing.length ? RETRY : TTL);
}

// Every route is a paid layer. An unknown what= is still checked against 'countyrisk' so a
// typo can never read as free.
function layerOf(event) {
  const q = (event && event.queryStringParameters) || {};
  return FX.LAYERS[String(q.what || '')] || 'countyrisk';
}

module.exports.inner = inner;
module.exports.layerOf = layerOf;
module.exports.URLS = URLS;
module.exports._cache = cache;
module.exports.handler = require('./_lib/guard').wrap({ name: 'proxy-fused', layer: layerOf, rate: [60, 60] }, (event) => inner(event));
