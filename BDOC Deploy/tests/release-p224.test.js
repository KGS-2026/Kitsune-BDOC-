// p224: three fused county layers behind one proxy.
//   countyrisk (the county brief's level for every county), roadwx (road weather impact),
//   floodrisk (flood risk)
// node --test tests/release-p224.test.js
//
// Fixtures follow the live formats read on 2026-11-28 (NWS active alerts GeoJSON, NOAA
// riv_gauges MapServer layers 0 and 15, WPC wpc_precip_hazards GeoJSON, FEMA OpenShelters,
// USGS 2.5_day, NHC CurrentStorms, FIRMS area CSV, the aviationweather.gov METAR cache CSV).
// No network: every upstream is a stub. County outlines are the real file.
'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');

process.env.BDOC_ALLOWED_ORIGINS = 'https://kgsbdoc.netlify.app';

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'netlify', 'functions');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const HTML = read('index.html');
const SW = read('service-worker.js');
const AUTH = read('js/auth.js');
const MOD = read('js/modules/fused-layers.js');
const METER = read('js/bdoc-layer-meter.js');
const FX = require(path.join(FN, '_lib', 'fusion.js'));
const CB = require(path.join(FN, '_lib', 'county-brief.js'));
const guard = require(path.join(FN, '_lib', 'guard.js'));
const P = require(path.join(FN, 'proxy-fused.js'));
const TOPO = require(path.join(FN, '_lib', 'us-counties-10m.json'));

const NOW = Date.UTC(2026, 10, 28, 21, 40);   // 28 Nov 2026 21:40Z
const iso = ms => new Date(ms).toISOString();
const H = 3600e3;

const G = FX.indexOf(FX.countiesFrom(TOPO));
const C = id => G.byId.get(id);

// ── fixtures ──────────────────────────────────────────────────────────────────
const alert = (event, severity, same, extra = {}) => ({
  id: 'urn:' + event + same.join(''),
  properties: Object.assign({ status: 'Actual', messageType: 'Alert', event, severity, geocode: { SAME: same },
    onset: iso(NOW - 2 * H), ends: iso(NOW + 12 * H), senderName: 'NWS Test' }, extra)
});
const ALERTS = { type: 'FeatureCollection', features: [
  alert('Flood Warning', 'Moderate', ['012057'], { description: 'Alafia River At Lithia affecting Hillsborough County.\n' }),
  alert('Winter Storm Warning', 'Severe', ['027053', '027123']),
  alert('High Wind Warning', 'Severe', ['032003'], { onset: iso(NOW + 6 * H), ends: iso(NOW + 18 * H) }),
  alert('Flash Flood Warning', 'Severe', ['048201'], { onset: iso(NOW - 8 * H), ends: iso(NOW - H) }),      // over
  alert('Flash Flood Warning', 'Severe', ['006037'], { messageType: 'Cancel' }),                            // cancelled
  alert('Flash Flood Watch', 'Severe', ['013121']),
  alert('Small Craft Advisory', 'Minor', ['077730']),                                                       // marine zone
  alert('Flood Advisory', 'Minor', ['009110']),                                                             // CT planning region
  alert('Test Message', 'Minor', ['012057'], { status: 'Test' })
] };

const gattr = (gaugelid, status, waterbody, location, lat, lon, extra = {}) => ({ attributes: Object.assign({ gaugelid, status, waterbody, location, latitude: lat, longitude: lon, units: 'ft', state: 'XX' }, extra) });
const GAUGES_OBS = { features: [
  gattr('LTHF1', 'minor', 'Alafia River', 'Lithia', 27.87, -82.21, { observed: 14.2, obstime: '2026-11-28T21:00:00Z' }),
  gattr('NOFL1', 'no_flooding', 'Some Creek', 'Nowhere', 27.9, -82.3, { observed: 2 }),
  gattr('bad id!', 'major', 'X', 'Y', 27.9, -82.3),
  gattr('NOPOS1', 'major', 'X', 'Y', null, null)
] };
const GAUGES_FC = { features: [
  gattr('LTHF1', 'moderate', 'Alafia River', 'Lithia', 27.87, -82.21, { forecast: 16.5, fcsttime: '2026-11-29T12:00:00Z' }),
  gattr('ATLG1', 'action', 'Chattahoochee River', 'Atlanta', 33.75, -84.39, { forecast: 9.1, fcsttime: '2026-11-29T06:00:00Z' })
] };

const NHC = { activeStorms: [] };
const QUAKES = { type: 'FeatureCollection', features: [
  { properties: { mag: 5.2, place: '10 km S of Ridgecrest, CA', time: NOW - H }, geometry: { coordinates: [-117.67, 35.53, 8] } },
  { properties: { mag: 6.1, place: 'Los Angeles, CA', time: NOW - 30 * H }, geometry: { coordinates: [-118.25, 34.05, 10] } },   // over a day old
  { properties: { mag: 4.0, place: 'off Oregon', time: NOW - H }, geometry: { coordinates: [-130, 40, 10] } }                     // at sea
] };
const SHELTERS = { features: [
  { attributes: { shelter_name: 'Lithia Springs Elementary', city: 'Lithia', latitude: null, longitude: null, shelter_status: 'OPEN', evacuation_capacity: 400, total_population: 37 },
    geometry: { x: -82.2, y: 27.86 } }
] };
const FIRMS_HDR = 'latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_ti5,frp,daynight';
const FIRMS_CSV = [FIRMS_HDR]
  .concat(Array.from({ length: 26 }, (_, i) => `${(34.8 + i * 0.001).toFixed(3)},-118.900,330.1,0.4,0.4,2026-11-28,2010,N,VIIRS,n,2.0NRT,290.1,5.${i % 10},D`))
  .concat(['34.050,-118.250,310.0,0.4,0.4,2026-11-28,2010,N,VIIRS,n,2.0NRT,280.0,3.1,D']).join('\n');

const metarRow = (raw, id, minsAgo, lat, lon) => `${raw},${id},${iso(NOW - minsAgo * 60e3).slice(0, 19)}Z,${lat},${lon},-1,-2,360,15,,0.5,29.90,,,,,,,,,,,,,`;
const METAR_HDR = 'raw_text,station_id,observation_time,latitude,longitude,temp_c,dewpoint_c,wind_dir_degrees,wind_speed_kt,wind_gust_kt,visibility_statute_mi,altim_in_hg,sea_level_pressure_mb,corrected,auto,auto_station,maintenance_indicator_on,no_signal,lightning_sensor_off,freezing_rain_sensor_off,present_weather_sensor_off,wx_string,sky_cover,cloud_base_ft_agl';
const METAR_CSV = ['No errors', 'No warnings', '12 ms', 'data source=metars', '6 results', METAR_HDR,
  metarRow('KMSP 282053Z 36015KT 1/2SM -FZRA BR OVC005 M01/M02 A2990 RMK AO2 FZRANO', 'KMSP', 47, 44.88, -93.22),
  metarRow('KDSM 282054Z 32012KT 2SM -SN BR OVC008 M03/M04 A2995 RMK AO2', 'KDSM', 46, 41.53, -93.66),
  metarRow('KABQ 282052Z 00000KT 3/4SM BR OVC003 02/01 A3010 RMK AO2', 'KABQ', 48, 35.04, -106.61),
  metarRow('KJFK 281851Z 04020G30KT 1/4SM +SN FG VV002 M01/M01 A2980', 'KJFK', 169, 40.64, -73.78),   // 2 h 49 min old
  metarRow('KSTL 282051Z 18008KT 5SM RA OVC020 08/07 A2990', 'KSTL', 49, 38.75, -90.37),
  metarRow('KBAD 282051Z 18008KT 1/4SM FG', 'kbad', 49, 38.75, -90.37)
].join('\n') + '\n';

const box = (w, s, e, n) => [[[w, s], [e, s], [e, n], [w, n], [w, s]]];
const ERO1 = { type: 'FeatureCollection', features: [
  { properties: { dn: 2, outlook: 'Slight' }, geometry: { type: 'Polygon', coordinates: box(-83, 27, -82, 29) } },          // Tampa Bay
  { properties: { dn: 1, outlook: 'Marginal' }, geometry: { type: 'Polygon', coordinates: box(-85.5, 33, -83.5, 35) } },
  { properties: { dn: 3, outlook: 'Moderate' }, geometry: { type: 'MultiPolygon', coordinates: [box(-10, 0, -9, 1), box(-84.6, 33.7, -84.3, 34)] } }   // Fulton's centre
] };
const ERO2 = { type: 'FeatureCollection', features: [
  { properties: { dn: 2, outlook: 'Slight' }, geometry: { type: 'Polygon', coordinates: box(-94, 44.5, -93, 45.5) } },      // Hennepin
  { properties: { dn: 1, outlook: 'Marginal' }, geometry: { type: 'Polygon', coordinates: box(-107, 34.5, -106, 35.5) } }   // Bernalillo: marginal tomorrow adds nothing
] };

let calls = [];
let firmsCalls = [];
function stub(routes) {
  calls = [];
  return async (url, opts) => {
    calls.push({ url: String(url), ua: opts && opts.headers && opts.headers['User-Agent'] });
    for (const [re, res] of routes) if (re.test(url)) return typeof res === 'function' ? res(url) : res;
    return new Response('not found', { status: 404 });
  };
}
const txt = (b, status = 200, type = 'text/plain') => new Response(b, { status, headers: { 'Content-Type': type } });
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
const ROUTES = () => [
  [/api\.weather\.gov\/alerts\/active/, () => json(ALERTS)],
  [/riv_gauges\/MapServer\/0\/query/, () => json(GAUGES_OBS)],
  [/riv_gauges\/MapServer\/15\/query/, () => json(GAUGES_FC)],
  [/CurrentStorms\.json/, () => json(NHC)],
  [/2\.5_day\.geojson/, () => json(QUAKES)],
  [/OpenShelters\/MapServer\/0\/query/, () => json(SHELTERS)],
  [/metars\.cache\.csv\.gz/, () => new Response(zlib.gzipSync(METAR_CSV))],
  [/wpc_precip_hazards\/MapServer\/0\/query/, () => json(ERO1)],
  [/wpc_precip_hazards\/MapServer\/1\/query/, () => json(ERO2)]
];
const firms = (status = 200, b = FIRMS_CSV) => async (q) => { firmsCalls.push(q); return { statusCode: status, body: b }; };
const call = (query, deps = {}) => P.inner({ queryStringParameters: query }, Object.assign({ now: NOW }, deps, { fetch: deps.fetch || stub(ROUTES()), firms: deps.firms || firms() }));
// ROUTES() with one upstream answered differently; key is part of its URL pattern
const swap = (key, fn) => ROUTES().map(([re, f]) => (re.source.replace(/\\/g, '').includes(key) ? [re, fn] : [re, f]));
const without = (key) => ROUTES().filter(([re]) => !re.source.replace(/\\/g, '').includes(key));
const body = r => JSON.parse(r.body);
const rowOf = (b, id) => b.counties.find(r => r.id === id);

beforeEach(() => { P._cache.clear(); firmsCalls = []; });

// ── 1. county outlines ───────────────────────────────────────────────────────
test('county file: Census 2017 counties only, every county decodes, licence file beside it', () => {
  assert.deepStrictEqual(Object.keys(TOPO.objects), ['counties']);
  assert.equal(TOPO.objects.counties.geometries.length, 3231);
  assert.equal(G.counties.length, 3231, 'every geometry becomes a county, Falls Church included');
  assert.equal(new Set(G.counties.map(c => c.geoid)).size, 3231);
  for (const c of G.counties) {
    assert.match(c.geoid, /^\d{5}$/);
    assert.ok(c.state && c.polys.length && c.outline.length, c.geoid);
    assert.ok(Number.isFinite(c.lat) && Number.isFinite(c.lon), c.geoid);
    for (const p of c.polys) for (const r of p) assert.ok(r.length >= 4, c.geoid);
  }
  const h = C('12057');
  const ring = h.polys[0][0];
  assert.deepStrictEqual(ring[0], ring[ring.length - 1], 'rings are closed');
  assert.ok(Math.abs(h.lat - 27.9) < 0.2 && Math.abs(h.lon + 82.4) < 0.2, 'Hillsborough centre');
  // the source collapses Falls Church, VA to a line: it is drawn as its box
  assert.deepStrictEqual(C('51610').polys, [[[[-77.172, 38.876], [-77.15, 38.876], [-77.15, 38.893], [-77.172, 38.893], [-77.172, 38.876]]]]);
  const lic = read('netlify/functions/_lib/us-counties-10m.LICENSE.txt');
  assert.match(lic, /public domain/i);
  assert.match(lic, /ISC/);
  assert.match(lic, /Michael Bostock/);
});

test('countyAt: the county under a point, a nearby county for a point just off the outline, nothing at sea', () => {
  const at = (la, lo) => (FX.countyAt(G, la, lo) || {}).geoid || null;
  assert.equal(at(27.95, -82.46), '12057');   // Tampa
  assert.equal(at(33.75, -84.39), '13121');   // Atlanta
  assert.equal(at(61.2, -149.9), '02020');    // Anchorage
  assert.equal(at(21.3, -157.85), '15003');   // Honolulu
  assert.equal(at(18.45, -66.07), '72127');   // San Juan
  assert.equal(at(41.76, -72.68), '09003');   // Hartford
  assert.equal(at(38.884, -77.16), '51610');  // Falls Church (the box)
  assert.equal(at(30, -60), null);
  assert.equal(at(40, -130), null);
  assert.equal(at('x', -82), null);
  assert.equal(at(95, -82), null);
  // two squares with a strip of sea between them: a point in the strip goes to the nearer one
  const sq = (geoid, w) => ({ geoid, state: 'FL', name: geoid, lat: 28.5, lon: w + 0.5, bbox: [w, 28, w + 1, 29], outline: box(w, 28, w + 1, 29), polys: [box(w, 28, w + 1, 29)] });
  const two = FX.indexOf([sq('A', -83), sq('B', -81.96)]);
  assert.equal(FX.countyAt(two, 28.5, -81.98).geoid, 'A', '0.02 deg past A, 0.02 short of B: nearer centre wins');
  assert.equal(FX.countyAt(two, 28.5, -81.965).geoid, 'B');
  assert.equal(FX.countyAt(two, 28.5, -81.5).geoid, 'B');
  assert.equal(FX.countyAt(two, 28.5, -84.2), null, 'more than 0.05 deg from any box');
});

test('names: county, parish, independent city; SAME codes to county codes, renamed counties aliased', () => {
  assert.equal(FX.fullName(C('12057')), 'Hillsborough County');
  assert.equal(FX.fullName(C('22071')), 'Orleans Parish');
  assert.equal(FX.fullName(C('51760')), 'Richmond (city)');
  assert.equal(FX.fullName(C('51159')), 'Richmond County');
  assert.equal(FX.fullName(C('24510')), 'Baltimore (city)');
  assert.equal(FX.fullName(C('29510')), 'St. Louis (city)');
  assert.equal(FX.fullName(C('02020')), 'Anchorage');
  assert.equal(FX.fullName(C('11001')), 'District of Columbia');
  assert.equal(FX.geoidOfSame('012057'), '12057');
  assert.equal(FX.geoidOfSame('009110'), '09003', 'Capitol planning region -> Hartford');
  assert.equal(FX.geoidOfSame('002063'), '02261', 'Chugach -> Valdez-Cordova');
  assert.equal(FX.geoidOfSame('046113'), '46102');
  assert.equal(FX.geoidOfSame('077730'), null, 'marine zone');
  assert.equal(FX.geoidOfSame('12057'), null);
  assert.equal(FX.geoidOfSame(null), null);
  for (const [from, to] of Object.entries(FX.ALIAS)) assert.ok(C(to), from + ' -> ' + to + ' must be a county in the file');
  assert.equal(Object.getPrototypeOf(FX.ALIAS), null);
  assert.equal(FX.geoidOfSame('0__proto__'), null);
});

// ── 2. feeds -> counties ─────────────────────────────────────────────────────
test('feeds: alerts by SAME code, gauges merged from both map layers, quakes, shelters, fires', () => {
  const a = FX.alertsByCounty(ALERTS);
  assert.deepStrictEqual([...a.keys()].sort(), ['006037', '09003', '12057', '13121', '27053', '27123', '32003', '48201'].map(k => k.length === 6 ? k.slice(1) : k).sort());
  assert.equal(a.get('12057').length, 2, 'the test message is bucketed; the rules drop it');
  assert.equal(FX.alertsByCounty(null).size, 0);

  const g = FX.gaugesFrom(GAUGES_OBS, GAUGES_FC);
  assert.deepStrictEqual(g.map(x => x.lid).sort(), ['ATLG1', 'LTHF1']);
  const l = g.find(x => x.lid === 'LTHF1');
  assert.equal(l.name, 'Alafia River at Lithia');
  assert.deepStrictEqual(l.status.observed, { floodCategory: 'minor', primary: 14.2, primaryUnit: 'ft', time: '2026-11-28T21:00:00Z' });
  assert.equal(l.status.forecast.floodCategory, 'moderate');
  const by = FX.gaugesByCounty(G, g);
  assert.deepStrictEqual(by.get('12057').map(x => [x.lid, x.rank, x.stage, x.observed, x.forecast]), [['LTHF1', 3, 14.2, 'minor', 'moderate']]);
  assert.deepStrictEqual(by.get('13121').map(x => [x.lid, x.rank, x.observed, x.forecast]), [['ATLG1', 1, null, 'action']]);

  const q = FX.quakesFrom(QUAKES, NOW);
  assert.deepStrictEqual(q.map(x => x.mag), [5.2, 4.0]);
  const qc = FX.pointsByCounty(G, q);
  assert.deepStrictEqual([...qc.keys()], ['06029']);

  const s = FX.sheltersFrom(SHELTERS);
  assert.deepStrictEqual(s.map(x => [x.name, x.lat, x.lon]), [['Lithia Springs Elementary', 27.86, -82.2]], 'falls back to the point');

  const f = FX.firesByCounty(G, FIRMS_CSV);
  assert.deepStrictEqual(f.get('06029'), { count: 26, maxFrp: 6 });
  assert.deepStrictEqual(f.get('06037'), { count: 1, maxFrp: 3 });
  assert.equal(FX.firesByCounty(G, '{"error":"no key"}'), null);
  assert.equal(FX.firesByCounty(G, 'a,b,c\n1,2,3'), null);
  assert.equal(FX.firesByCounty(G, ''), null);
});

test('METAR: visibility, present weather, what it does to roads, and the cache file', () => {
  assert.equal(FX.metarVis('KXXX 281253Z 10SM CLR'), 10);
  assert.equal(FX.metarVis('KXXX 281253Z 36010KT 1/2SM FG'), 0.5);
  assert.equal(FX.metarVis('KXXX 281253Z 36010KT 1 1/4SM BR'), 1.25);
  assert.equal(FX.metarVis('KXXX 281253Z 36010KT M1/4SM FG'), 0.24);
  assert.equal(FX.metarVis('KXXX 281253Z 36010KT P6SM'), 6);
  assert.equal(FX.metarVis('KXXX 281253Z 36010KT 9999 RMK 1/2SM'), null, 'remarks are not the report');
  assert.deepStrictEqual(FX.metarWx('KMSP 282053Z 36015KT 1/2SM -FZRA BR OVC005 M01/M02 A2990 RMK AO2 FZRANO'), ['-FZRA', 'BR']);
  assert.deepStrictEqual(FX.metarWx('KXXX 282053Z 27015KT 10SM VCSH +TSRA BLSN SCT020'), ['VCSH', '+TSRA', 'BLSN']);
  const road = (wx, vis) => FX.roadObs(wx, vis);
  assert.deepStrictEqual(road(['-FZRA', 'BR'], 0.5), { level: 'SEVERE', words: ['freezing rain', 'visibility 1/2 mi'] });
  assert.deepStrictEqual(road(['+SN'], 1), { level: 'SEVERE', words: ['heavy snow'] });
  assert.deepStrictEqual(road(['-SN'], 0.25), { level: 'SEVERE', words: ['heavy snow', 'visibility 1/4 mi'] });
  assert.deepStrictEqual(road(['-SN', 'BR'], 2), { level: 'ELEVATED', words: ['snow'] });
  assert.deepStrictEqual(road(['BLSN'], 3), { level: 'ELEVATED', words: ['blowing snow'] });
  assert.deepStrictEqual(road(['PL'], 5), { level: 'ELEVATED', words: ['ice pellets'] });
  assert.deepStrictEqual(road(['FG'], 0.24), { level: 'SEVERE', words: ['visibility under 1/4 mi'] });
  assert.deepStrictEqual(road(['BR'], 0.75), { level: 'ELEVATED', words: ['visibility 3/4 mi'] });
  assert.equal(road(['RA'], 5), null);
  assert.equal(road([], null), null);
  const m = FX.metarsFrom(METAR_CSV, NOW);
  assert.deepStrictEqual(m.map(x => x.id), ['KMSP', 'KDSM', 'KABQ', 'KSTL'], 'KJFK is 2 h 49 min old; a bad id is dropped');
  assert.deepStrictEqual({ vis: m[0].vis, wx: m[0].wx, lat: m[0].lat, time: m[0].time }, { vis: 0.5, wx: ['-FZRA', 'BR'], lat: 44.88, time: '2026-11-28T20:53:00.000Z' });
  assert.deepStrictEqual(FX.metarsFrom('no header\n1,2,3', NOW), []);
  assert.deepStrictEqual(FX.metarsFrom(null, NOW), []);
});

test('WPC excessive rainfall outlook: highest category over the county centre, Polygon and MultiPolygon', () => {
  assert.equal(FX.eroAt(ERO1, C('12057')), 2);
  assert.equal(FX.eroAt(ERO1, C('13121')), 3, 'inside the Moderate part of a MultiPolygon, over the Marginal');
  assert.equal(FX.eroAt(ERO1, C('36081')), 0);
  assert.equal(FX.eroAt({ features: [{ properties: { dn: 9 }, geometry: { type: 'Polygon', coordinates: box(-180, -90, 180, 90) } }] }, C('36081')), 0, 'only 1 to 4');
  assert.equal(FX.eroAt(null, C('36081')), 0);
});

// ── 3. the rules ─────────────────────────────────────────────────────────────
function feeds(over = {}) {
  return Object.assign({
    alerts: FX.alertsByCounty(ALERTS),
    gauges: FX.gaugesByCounty(G, FX.gaugesFrom(GAUGES_OBS, GAUGES_FC)),
    nhc: NHC, quakes: FX.pointsByCounty(G, FX.quakesFrom(QUAKES, NOW)),
    fires: FX.firesByCounty(G, FIRMS_CSV), shelters: FX.pointsByCounty(G, FX.sheltersFrom(SHELTERS)),
    metars: FX.metarsFrom(METAR_CSV, NOW), ero1: ERO1, ero2: ERO2
  }, over);
}

test('county risk is the county brief\'s own level: same rules, same words, for every county at once', () => {
  const rows = FX.sortRows(FX.countyRisk(G, feeds(), NOW));
  const by = Object.fromEntries(rows.map(r => [r.id, r]));
  // Hillsborough worked out the brief's way (county-brief.js on its own inputs) gives the same answer
  const c = C('12057');
  const shelters = { features: [{ attributes: Object.assign({}, SHELTERS.features[0].attributes, { latitude: 27.86, longitude: -82.2 }) }] };
  const brief = CB.levelOf({
    alerts: CB.alertsOf({ features: ALERTS.features.filter(f => f.properties.geocode.SAME.includes('012057')) }, NOW, c),
    gauges: CB.gaugesOf({ gauges: FX.gaugesFrom(GAUGES_OBS, GAUGES_FC) }, c),
    storms: CB.stormsNear(NHC, c), quakes: CB.quakesOf(QUAKES, c, NOW), fires: CB.firesOf(FIRMS_CSV, c), shelters: CB.sheltersOf(shelters, c)
  });
  assert.deepStrictEqual({ level: by['12057'].level, reasons: by['12057'].reasons }, brief);
  assert.deepStrictEqual(brief, { level: 'SEVERE', reasons: ['Alafia River at Lithia: moderate flood', 'Flood Warning: Alafia River At Lithia', '1 shelter open'] });
  assert.deepStrictEqual(by['06029'].reasons, ['M5.2 earthquake', '26 fire detections']);
  assert.equal(by['06029'].level, 'SEVERE');
  assert.equal(by['06037'], undefined, 'one small fire detection is listed in a brief but does not raise the level; the old quake is gone; the cancelled warning too');
  assert.equal(by['27053'].level, 'SEVERE');
  assert.equal(by['32003'].level, 'SEVERE', 'the brief counts a warning that starts later too');
  assert.equal(by['09003'].level, 'ELEVATED', 'CT planning region code lands on Hartford');
  assert.deepStrictEqual(by['13121'].reasons, ['Flash Flood Watch', 'Chattahoochee River at Atlanta: action stage']);
  assert.equal(by['48201'], undefined, 'an ended warning raises nothing');
  assert.equal(rows.length, 7);
  assert.deepStrictEqual(rows.map(r => r.id), ['06029', '12057', '13121', '27053', '27123', '32003', '09003'], 'severe first, then by state and name');
  assert.deepStrictEqual(FX.countsOf(rows), { SEVERE: 6, ELEVATED: 1, WATCH: 0 });
  assert.equal(by['12057'].name, 'Hillsborough County');
  assert.equal(by['12057'].polys, C('12057').polys);
});

test('county risk: a storm near the coast raises the counties the brief would, by the same distances', () => {
  const nhc = { activeStorms: [{ name: 'Ana', classification: 'TS', latitudeNumeric: 24.0, longitudeNumeric: -81.0, intensity: '50', movementDir: 330, movementSpeed: 9 }] };
  const rows = FX.countyRisk(G, { nhc }, NOW);
  const by = Object.fromEntries(rows.map(r => [r.id, r]));
  const monroe = by['12087'];
  assert.equal(monroe.level, 'SEVERE');
  assert.match(monroe.reasons[0], /^Ana \d+ km away$/);
  for (const r of rows) {
    const d = CB.stormsNear(nhc, C(r.id))[0].distanceKm;
    assert.equal(r.level, d <= 300 ? 'SEVERE' : 'ELEVATED', r.id + ' ' + d);
    assert.ok(d <= 1000, r.id);
  }
  assert.equal(by['36081'], undefined, 'New York is too far');
});

test('road weather: warnings that close or slow roads, later ones one level down, plus station reports', () => {
  const rows = FX.sortRows(FX.roadImpact(G, feeds(), NOW));
  const by = Object.fromEntries(rows.map(r => [r.id, r]));
  assert.deepStrictEqual({ l: by['27053'].level, r: by['27053'].reasons }, { l: 'SEVERE', r: ['Winter Storm Warning', 'KMSP: freezing rain, visibility 1/2 mi (20:53Z)'] });
  assert.deepStrictEqual({ l: by['27123'].level, r: by['27123'].reasons }, { l: 'SEVERE', r: ['Winter Storm Warning'] });
  assert.deepStrictEqual({ l: by['32003'].level, r: by['32003'].reasons }, { l: 'WATCH', r: ['High Wind Warning from 29 03:40Z (high-profile vehicles)'] });
  assert.deepStrictEqual({ l: by['19153'].level, r: by['19153'].reasons }, { l: 'ELEVATED', r: ['KDSM: snow (20:54Z)'] });
  assert.deepStrictEqual({ l: by['35001'].level, r: by['35001'].reasons }, { l: 'ELEVATED', r: ['KABQ: visibility 3/4 mi (20:52Z)'] });
  assert.equal(by['12057'].level, 'ELEVATED', 'Flood Warning slows roads');
  assert.equal(by['13121'].level, 'WATCH', 'Flash Flood Watch');
  assert.equal(by['09003'], undefined, 'a flood advisory is not a road product');
  assert.equal(by['29189'], undefined, 'rain at 5 miles is not an impact');
  assert.equal(by['36081'], undefined, 'a report older than 90 minutes is not now');
  assert.equal(by['48201'], undefined);
  assert.equal(by['06037'], undefined);
  // at most three station lines per county, worst first
  const m = (id, wx, vis) => ({ id, lat: 44.9, lon: -93.3, time: iso(NOW - 600e3), vis, wx });
  const many = FX.roadImpact(G, { metars: [m('KAAA', ['BR'], 0.75), m('KBBB', ['-FZRA'], 3), m('KCCC', ['-SN'], 2), m('KDDD', ['BR'], 0.5)] }, NOW);
  assert.deepStrictEqual(many[0].reasons, ['KBBB: freezing rain (21:30Z)', 'KAAA: visibility 3/4 mi (21:30Z)', 'KCCC: snow (21:30Z)']);
  assert.equal(many[0].level, 'SEVERE');
});

test('flood risk: warnings and watches, gauges now or at the forecast crest, WPC outlook today and tomorrow', () => {
  const rows = FX.sortRows(FX.floodRisk(G, feeds(), NOW));
  const by = Object.fromEntries(rows.map(r => [r.id, r]));
  assert.deepStrictEqual({ l: by['12057'].level, r: by['12057'].reasons },
    { l: 'SEVERE', r: ['Alafia River at Lithia: moderate flood forecast', 'Flood Warning', 'WPC Slight risk of flooding rain today'] });
  assert.deepStrictEqual({ l: by['13121'].level, r: by['13121'].reasons },
    { l: 'SEVERE', r: ['WPC Moderate risk of flooding rain today', 'Flash Flood Watch', 'Chattahoochee River at Atlanta: action stage forecast'] });
  assert.deepStrictEqual({ l: by['27053'].level, r: by['27053'].reasons }, { l: 'WATCH', r: ['WPC Slight risk of flooding rain tomorrow'] });
  assert.deepStrictEqual({ l: by['09003'].level, r: by['09003'].reasons }, { l: 'WATCH', r: ['Flood Advisory'] });
  assert.equal(by['35001'], undefined, 'a Marginal risk tomorrow adds nothing');
  assert.equal(by['32003'], undefined, 'wind is not flooding');
  // neighbours under today's Slight outlook come in as ELEVATED on the outlook alone
  for (const id of ['12103', '12101', '12081']) assert.deepStrictEqual(by[id] && by[id].reasons, ['WPC Slight risk of flooding rain today'], id);
  // the gauge reads "now" when the forecast is no worse
  const g = new Map([['12057', [{ lid: 'X', name: 'River at Town', observed: 'major', forecast: 'minor', rank: 4 }]]]);
  assert.deepStrictEqual(FX.floodRisk(G, { gauges: g }, NOW)[0].reasons, ['River at Town: major flood now']);
});

test('rules drop test, cancelled and ended alerts; a row keeps six reasons of 160 characters', () => {
  const t = FX.alertRows([alert('Flood Warning', 'Moderate', ['012057'], { status: 'Exercise' })], NOW, FX.floodTable);
  assert.deepStrictEqual(t, []);
  const dup = FX.alertRows([alert('Flood Warning', 'Moderate', ['012057']), alert('Flood Warning', 'Moderate', ['012057'])], NOW, FX.floodTable);
  assert.equal(dup.length, 1);
  const r = FX.row(C('12057'), 'SEVERE', Array.from({ length: 9 }, (_, i) => String(i).repeat(200)));
  assert.equal(r.reasons.length, 6);
  assert.ok(r.reasons.every(x => x.length === 160));
  assert.deepStrictEqual(FX.missingOf({ nws_alerts: 'ok', awc_metars: 'error', wpc_ero: 'error', nasa_firms: 'error' }),
    ['airport weather observations', 'WPC excessive rainfall outlook', 'NASA fire detections']);
  assert.deepStrictEqual(Object.keys(FX.NEEDS).sort(), ['counties', 'flood', 'roads']);
  assert.deepStrictEqual(FX.NEEDS.counties, ['nws_alerts', 'nwps_gauges', 'nwps_forecast', 'nhc_storms', 'usgs_quakes', 'nasa_firms', 'fema_shelters']);
});

// ── 4. the proxy ─────────────────────────────────────────────────────────────
test('proxy: an unknown layer is a 400 with no upstream call; the paywall layer falls back to countyrisk', async () => {
  for (const w of ['', 'nope', '__proto__', 'constructor']) {
    const r = await call({ what: w });
    assert.equal(r.statusCode, 400, w);
    assert.equal(calls.length, 0, w);
    assert.equal(P.layerOf({ queryStringParameters: { what: w } }), 'countyrisk', w);
  }
  assert.equal(P.layerOf({}), 'countyrisk');
  assert.deepStrictEqual(['counties', 'roads', 'flood'].map(w => P.layerOf({ queryStringParameters: { what: w } })), ['countyrisk', 'roadwx', 'floodrisk']);
});

test('proxy: county risk reads its seven feeds once, answers with every flagged county and its outline, kept 5 min', async () => {
  const r = await call({ what: 'counties' });
  assert.equal(r.statusCode, 200);
  assert.equal(r.headers['Cache-Control'], 'public, max-age=300');
  assert.equal(r.headers['Netlify-Vary'], 'query');
  const b = body(r);
  assert.equal(b.ok, true);
  assert.equal(b.layer, 'countyrisk');
  assert.deepStrictEqual(b.counts, { SEVERE: 6, ELEVATED: 1, WATCH: 0 });
  assert.equal(b.total, 7);
  assert.deepStrictEqual(b.missing, []);
  assert.deepStrictEqual(Object.values(b.sources), Array(7).fill('ok'));
  assert.equal(b.updated, iso(NOW));
  assert.match(b.note, /county brief/);
  const h = rowOf(b, '12057');
  assert.deepStrictEqual(Object.keys(h), ['id', 'name', 'state', 'level', 'reasons', 'lat', 'lon', 'polys']);
  assert.deepStrictEqual(h.polys, C('12057').polys);
  assert.equal(calls.length, 6, 'alerts, both gauge layers, NHC, USGS, FEMA; nothing that only roads or flood need');
  assert.ok(calls.every(c => /^KITSUNE-BDOC\//.test(c.ua)), 'identifying User-Agent');
  assert.ok(calls.every(c => c.url.startsWith('https://')));
  assert.deepStrictEqual(firmsCalls, [{ mode: 'area', area: '-180,17,-64,72', days: '1' }]);
});

test('proxy: the three layers share one copy of each feed; a feed is read again after 5 minutes', async () => {
  const f = stub(ROUTES());
  const deps = { fetch: f, firms: firms() };
  await call({ what: 'counties' }, deps);
  const n1 = calls.length;
  await call({ what: 'roads' }, deps);
  assert.deepStrictEqual(calls.slice(n1).map(c => /metars/.test(c.url)), [true], 'roads adds only the METAR file');
  const n2 = calls.length;
  const fl = body(await call({ what: 'flood' }, deps));
  assert.equal(calls.length - n2, 2, 'flood adds only the two WPC outlook days');
  assert.equal(fl.layer, 'floodrisk');
  assert.equal(rowOf(fl, '13121').level, 'SEVERE');
  const n3 = calls.length;
  await call({ what: 'flood' }, Object.assign({ now: NOW + 299e3 }, deps));
  assert.equal(calls.length, n3, 'still fresh');
  await call({ what: 'flood' }, Object.assign({ now: NOW + 301e3 }, deps));
  assert.equal(calls.length - n3, 5, 'alerts, both gauge layers, both outlook days');
});

test('proxy: two requests at once share each upstream call', async () => {
  const f = stub(ROUTES());
  const deps = { fetch: f, firms: firms() };
  const [a, b] = await Promise.all([call({ what: 'roads' }, deps), call({ what: 'roads' }, deps)]);
  assert.equal(a.statusCode, 200);
  assert.equal(a.body, b.body);
  assert.equal(calls.length, 2);
});

test('proxy: a feed that fails is named, the answer is kept 1 min, and the feed is tried again after that', async () => {
  const deps = { fetch: stub(swap('metars', () => txt('down', 503))), firms: firms() };
  const r = await call({ what: 'roads' }, deps);
  assert.equal(r.statusCode, 200);
  assert.equal(r.headers['Cache-Control'], 'public, max-age=60');
  const b = body(r);
  assert.deepStrictEqual(b.missing, ['airport weather observations']);
  assert.deepStrictEqual(b.sources, { nws_alerts: 'ok', awc_metars: 'error' });
  assert.equal(rowOf(b, '27053').reasons.length, 1, 'warnings still drawn without the stations');
  const n = calls.length;
  await call({ what: 'roads' }, Object.assign({}, deps, { now: NOW + 30e3 }));
  assert.equal(calls.length, n, 'not retried inside a minute');
  await call({ what: 'roads' }, Object.assign({}, deps, { now: NOW + 61e3 }));
  assert.equal(calls.filter(c => /metars/.test(c.url)).length, 2, 'retried after a minute');
  // FIRMS without a key (proxy-firms 503) is a missing feed, not a failure of the layer
  P._cache.clear();
  const c = body(await call({ what: 'counties' }, { firms: firms(503, JSON.stringify({ error: 'NASA_FIRMS_KEY not configured' })) }));
  assert.deepStrictEqual(c.missing, ['NASA fire detections']);
  assert.equal(rowOf(c, '06029').reasons.join('|'), 'M5.2 earthquake');
});

test('proxy: METAR file read gzipped or plain; an ArcGIS error body, a hung feed and no feeds at all', async () => {
  const r = body(await call({ what: 'roads' }, { fetch: stub(swap('metars', () => txt(METAR_CSV))) }));
  assert.equal(rowOf(r, '19153').reasons[0], 'KDSM: snow (20:54Z)');

  P._cache.clear();
  const f = body(await call({ what: 'flood' }, { fetch: stub(swap('riv_gauges', () => json({ error: { code: 500, message: 'x' } }))) }));
  assert.deepStrictEqual(f.missing, ['river gauges', 'river forecasts']);
  assert.ok(!f.counties.some(x => x.reasons.some(t => /Alafia/.test(t))));

  P._cache.clear();
  const none = await call({ what: 'flood' }, { fetch: stub([]) });
  assert.equal(none.statusCode, 502);
  assert.deepStrictEqual(body(none), { ok: false, layer: 'floodrisk', error: 'No feed answered', missing: ['NWS warnings', 'river gauges', 'river forecasts', 'WPC excessive rainfall outlook'] });
  assert.equal(none.headers['Cache-Control'], 'no-store');

  // tomorrow's outlook failing alone is not a missing feed
  P._cache.clear();
  const d = body(await call({ what: 'flood' }, { fetch: stub(swap('wpc_precip_hazards/MapServer/1/', () => txt('x', 500))) }));
  assert.deepStrictEqual(d.missing, []);
  assert.equal(rowOf(d, '27053'), undefined);

  // a FIRMS call that never answers is given up after 8 s, not left to Netlify's 10 s limit
  P._cache.clear();
  const src = read('netlify/functions/proxy-fused.js');
  assert.match(src, /const FEED_MS = 8000;/);
  assert.match(src, /withTimeout\(Promise\.resolve\(run\(/);
  assert.match(src, /AbortSignal\.timeout\(FEED_MS\)/);
});

test('proxy: a nationwide day stays a size the browser and guard.js can carry', async () => {
  // every county under a warning: the biggest answer county risk can give
  const all = { type: 'FeatureCollection', features: [alert('Flood Warning', 'Moderate', G.counties.map(c => '0' + c.geoid))] };
  const r = await call({ what: 'counties' }, { fetch: stub(swap('alerts/active', () => json(all))) });
  const b = body(r);
  assert.equal(b.total, 3231);
  assert.ok(r.body.length < 2.5e6, 'about ' + Math.round(r.body.length / 1e3) + ' kB');
  assert.ok(zlib.gzipSync(r.body).length < 700e3, 'gzipped');
});

const asUser = (tier) => {
  const tok = 'tok-' + tier + '-' + Math.random().toString(36).slice(2);
  guard._tokenCache.set(tok, { user: { id: 'u-' + tier }, tier, exp: Date.now() + 60000 });
  return { authorization: 'Bearer ' + tok };
};
const realFetch = global.fetch;
afterEach(() => { global.fetch = realFetch; });

test('paywall: the fused layers are Analyst; Recon and Operator get 402 with no upstream call, Analyst gets through', async () => {
  const sb = { window: {}, document: { getElementById: () => null, querySelectorAll: () => [] }, localStorage: { getItem: () => null }, location: { hostname: 'x', search: '' }, console };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(AUTH, sb);
  for (const l of ['countyrisk', 'roadwx', 'floodrisk']) {
    assert.ok(!guard.OPERATOR.includes(l) && !guard.RECON.includes(l), l);
    assert.equal(guard.tierAllows('analyst', l), true, l);
    assert.equal(guard.tierAllows('operator', l), false, l);
    assert.equal(guard.tierAllows('recon', l), false, l);
    assert.equal(sb.BDOC_Auth.minTier(l), 'analyst', l);
  }
  guard._memo.clear();
  global.fetch = stub(ROUTES());
  for (const tier of ['recon', 'operator']) {
    const r = await P.handler({ httpMethod: 'GET', headers: asUser(tier), queryStringParameters: { what: 'roads' } }, {});
    assert.equal(r.statusCode, 402, tier);
  }
  assert.equal(calls.length, 0);
  const an = await P.handler({ httpMethod: 'GET', headers: asUser('analyst'), queryStringParameters: { what: 'roads' } }, {});
  assert.equal(an.statusCode, 200);
  assert.match(an.headers['Cache-Control'], /private, no-store/);
  assert.equal(calls.length, 2);
  const guest = await P.handler({ httpMethod: 'GET', headers: {}, queryStringParameters: { what: '__proto__' } }, {});
  assert.equal(guest.statusCode, 401, 'a prototype name is not a free layer');
});

// ── 5. the page ──────────────────────────────────────────────────────────────
test('index.html: three layer rows next to their relatives, three flags, one toggle branch that lazy-loads fused-layers', () => {
  for (const k of ['countyrisk', 'roadwx', 'floodrisk']) {
    assert.match(HTML, new RegExp(`<div class="ly" data-layer="${k}" onclick="togLy\\(this\\)"><div class="sw"></div><div class="ly-d" style="background:#[0-9a-fA-F]{6}"></div><span class="ly-n" title="[^"<]{60,}">[^<]+</span><span class="ly-tg tg-l">FUSED</span></div>`), k);
  }
  const at = k => HTML.indexOf(`data-layer="${k}" onclick`);
  assert.equal(HTML.indexOf('\n', at('alerts')) + 1, HTML.lastIndexOf('<div', at('countyrisk')), 'County Risk Map right under Severe Weather Alerts');
  assert.equal(HTML.indexOf('\n', at('airports')) + 1, HTML.lastIndexOf('<div', at('roadwx')), 'Road Weather Impact right under Airport Delays');
  assert.equal(HTML.indexOf('\n', at('rivers')) + 1, HTML.lastIndexOf('<div', at('floodrisk')), 'Flood Risk right under River Gauges');
  assert.match(HTML, /title="Every U\.S\. county coloured by the county brief's level/);
  const layersObj = /const layers=\{([^}]*)\};/.exec(HTML)[1];
  for (const k of ['countyrisk', 'roadwx', 'floodrisk']) assert.ok(layersObj.includes(k + ':false'), k);
  assert.ok(HTML.includes("if(ly==='countyrisk'||ly==='roadwx'||ly==='floodrisk'){"));
  assert.ok(HTML.includes("BDOC.LazyLoader.load('fused-layers').then(()=>layers[k]?window.BDOCFused[k].load():{cancelled:true})"));
  assert.ok(HTML.includes('else if(window.BDOCFused)window.BDOCFused[k].destroy()'));
  assert.match(HTML, /_version: 'p2(?:1[2-9]|[2-9]\d)',/, 'a new module file needs no LazyLoader bump');  // p228: or later
  const mv = /src="js\/bdoc-layer-meter\.js\?v=(\w+)"/.exec(HTML)[1];
  assert.ok(mv >= 'p224');
  assert.ok(SW.includes(`'/js/bdoc-layer-meter.js?v=${mv}',`));
  assert.ok(fs.existsSync(path.join(ROOT, 'js', 'modules', 'fused-layers.js')));
});

test('the browser module only talks to proxy-fused', () => {
  for (const host of ['api.weather.gov', 'mapservices.weather.noaa.gov', 'aviationweather.gov', 'firms.modaps', 'gis.fema.gov', 'earthquake.usgs.gov', 'nhc.noaa.gov']) assert.ok(!MOD.includes(host), host);
  const fetches = [...MOD.matchAll(/fetch\(([^,)]+)/g)].map(m => m[1].trim());
  assert.deepStrictEqual(fetches, ['url']);
  assert.ok(MOD.includes("var FN = '/.netlify/functions/proxy-fused?what=';"));
  assert.ok(!/innerHTML|eval\(|new Function/.test(MOD));
});

// ── 6. the module, run against the real proxy ────────────────────────────────
function harness(upstream, on) {
  const ents = new Set();
  const timers = [];
  const said = [];
  const briefs = [];
  const frameDoc = { listeners: {}, addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); } };
  const frame = { contentDocument: frameDoc, loads: [], addEventListener(t, f) { if (t === 'load') this.loads.push(f); } };
  const color = (css) => ({ css, withAlpha: (a) => ({ css, a }) });
  const sb = {
    console: { warn() {}, log() {} },
    AbortSignal, Date, Math, JSON, Number, String, Array, Object, Promise, setTimeout: () => 0, clearTimeout() {},
    setInterval: (fn, ms) => { timers.push(ms); return timers.length; }, clearInterval() {},
    layers: Object.assign({ countyrisk: false, roadwx: false, floodrisk: false }, on),
    af: (c, m) => said.push(m), us() {},
    esc: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    bdocCountyBrief: (la, lo) => briefs.push([la, lo]),
    Cesium: {
      Cartesian3: { fromDegreesArray: a => a },
      PolygonHierarchy: function (p, h) { this.p = p; this.h = h; },
      Color: { fromCssColorString: color },
      StripeMaterialProperty: function (o) { this.stripe = o; },
      StripeOrientation: { VERTICAL: 1, HORIZONTAL: 0 }
    },
    V: { entities: { add: e => { ents.add(e); return e; }, remove: e => ents.delete(e) }, infoBox: { frame } },
    fetch: async (url) => {
      const u = new URL(url, 'https://kgsbdoc.netlify.app');
      const r = await P.inner({ queryStringParameters: Object.fromEntries(u.searchParams) }, { now: NOW, fetch: upstream, firms: firms() });
      return new Response(r.body, { status: r.statusCode, headers: r.headers });
    }
  };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(MOD, sb);
  return { sb, ents, timers, said, briefs, frame, frameDoc, F: sb.BDOCFused };
}

test('module: each layer draws one polygon per county part, refreshes every 5 min, and leaves nothing behind when off', async () => {
  const h = harness(stub(ROUTES()), { countyrisk: true, roadwx: true, floodrisk: true });
  const r = await h.F.countyrisk.load();
  assert.deepStrictEqual({ ok: r.ok, n: r.n, missing: Array.from(r.missing) }, { ok: true, n: 7, missing: [] });
  const parts = ['06029', '12057', '13121', '27053', '27123', '32003', '09003'].reduce((n, id) => n + C(id).polys.length, 0);
  assert.equal(h.ents.size, parts);
  const one = [...h.ents].find(e => /^Hillsborough County, FL/.test(e.name));
  assert.equal(one.name, 'Hillsborough County, FL · Severe');
  assert.equal(one.polygon.height, 0);
  assert.equal(one.polygon.material.css, '#ff4d3a');
  assert.ok(one.polygon.hierarchy instanceof h.sb.Cesium.PolygonHierarchy);
  assert.ok(h.said.some(m => m === 'County risk: 6 severe, 1 elevated counties'), h.said.join(' | '));
  const road = await h.F.roadwx.load();
  assert.equal(road.ok, true);
  const striped = h.F.roadwx.ents()[0].polygon.material;
  assert.ok(striped.stripe, 'road weather is striped so it reads apart from county risk');
  await h.F.floodrisk.load();
  assert.deepStrictEqual(h.timers, [5 * 60e3, 5 * 60e3, 5 * 60e3]);
  // loading again replaces rather than stacks
  const before = h.F.countyrisk.ents().length;
  await h.F.countyrisk.load();
  assert.equal(h.F.countyrisk.ents().length, before);
  for (const k of ['countyrisk', 'roadwx', 'floodrisk']) h.F[k].destroy();
  assert.equal(h.ents.size, 0);
});

test('module: the card lists the reasons, escapes feed text, and its button opens the county brief for that county', async () => {
  const evil = { type: 'FeatureCollection', features: [alert('Flood Warning', 'Moderate', ['012057'], { description: '<img src=x onerror=alert(1)> River At Lithia affecting Hillsborough County.\n' })] };
  const h = harness(stub(swap('alerts/active', () => json(evil))), { countyrisk: true });
  await h.F.countyrisk.load();
  const card = h.F.countyrisk.ents().find(e => /^Hillsborough/.test(e.name)).description;
  assert.ok(!card.includes('<img'), card);
  assert.ok(card.includes('&lt;img src=x'));
  assert.match(card, /COUNTY RISK: SEVERE/);
  assert.match(card, /Hillsborough County, FL/);
  assert.match(card, /1 shelter open/);
  assert.match(card, /data-bdoc-brief="27\.9\d*,-82\.4\d*"/);
  assert.match(card, /Not an official warning/);
  // the info box's own document gets one click listener; a click on the button opens the brief
  assert.equal(h.frame.loads.length, 1);
  assert.equal(h.frameDoc.listeners.click.length, 1);
  await h.F.countyrisk.load();
  assert.equal(h.frameDoc.listeners.click.length, 1, 'bound once per document');
  const btn = { getAttribute: () => '27.915,-82.423' };
  let prevented = false;
  h.frameDoc.listeners.click[0]({ target: { closest: (sel) => (sel === '[data-bdoc-brief]' ? btn : null) }, preventDefault: () => { prevented = true; } });
  assert.deepStrictEqual(h.briefs, [[27.915, -82.423]]);
  assert.equal(prevented, true);
  h.frameDoc.listeners.click[0]({ target: { closest: () => null }, preventDefault() {} });
  h.frameDoc.listeners.click[0]({ target: { closest: () => ({ getAttribute: () => 'javascript:alert(1)' }) }, preventDefault() {} });
  assert.equal(h.briefs.length, 1, 'other clicks and junk coordinates do nothing');
  // missing feeds are named on the card
  P._cache.clear();
  const h2 = harness(stub(without('OpenShelters')), { countyrisk: true });
  await h2.F.countyrisk.load();
  assert.match(h2.F.countyrisk.ents()[0].description, /Not checked this time: FEMA shelters/);
});

test('module: an answer that lands after the layer is switched off draws nothing; a dead feed set returns ok:false', async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const up = async (url, o) => { await gate; return stub(ROUTES())(url, o); };
  const h = harness(up, { floodrisk: true });
  const p = h.F.floodrisk.load();
  h.sb.layers.floodrisk = false;
  h.F.floodrisk.destroy();
  release();
  const r = await p;
  assert.equal(r.cancelled, true);
  assert.equal(h.ents.size, 0);
  P._cache.clear();
  const dead = harness(stub([]), { roadwx: true });
  const d = await dead.F.roadwx.load();
  assert.equal(d.ok, false);
  assert.equal(dead.ents.size, 0);
});

test('module pure helpers: colours per layer and level, summary lines', () => {
  const h = harness(stub([]), {});
  const U = h.F._pure;
  assert.equal(U.levelStyle('countyrisk', 'SEVERE').col, '#ff4d3a');
  assert.equal(U.levelStyle('floodrisk', 'ELEVATED').col, '#2f81f7');
  assert.equal(U.levelStyle('roadwx', 'WATCH').col, '#9aa0a6');
  assert.equal(U.levelStyle('nope', 'SEVERE').col, '#7d8590');
  assert.equal(U.summary('roadwx', { total: 3, counts: { SEVERE: 1, ELEVATED: 1, WATCH: 1 }, missing: ['airport weather observations'] }),
    'Road weather: 1 severe, 1 elevated, 1 watch counties (not checked: airport weather observations)');
  assert.equal(U.summary('floodrisk', { total: 0, counts: {}, missing: [] }), 'Flood risk: no county flagged right now');
  assert.equal(U.hhmm('2026-11-28T21:40:00Z'), '21:40Z');
});

// ── 7. the layer meter ───────────────────────────────────────────────────────
function meter(on) {
  const sb = {
    console, performance: { timeOrigin: 0, now: () => 1000, addEventListener() {}, setResourceTimingBufferSize() {}, clearResourceTimings() {} },
    PerformanceObserver: class { observe() {} }, setInterval: () => 0, setTimeout: () => 0,
    document: { readyState: 'complete', querySelector: () => null, getElementById: () => null, addEventListener() {}, contains: () => false, hidden: false },
    layers: on, Set, Array, Object, Math, String, RegExp, JSON
  };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(METER, sb);
  return sb;
}

test('layer meter: proxy-fused traffic and entities count against the right layer', () => {
  const all = { countyrisk: true, roadwx: true, floodrisk: true, rivers: true };
  const m = meter(all);
  const { attribute, ENTS } = m.BDOCLayerMeter._test;
  const who = u => attribute(u, all).map(x => x[0]).join(',');
  assert.equal(who('https://kgsbdoc.netlify.app/.netlify/functions/proxy-fused?what=counties'), 'countyrisk');
  assert.equal(who('/.netlify/functions/proxy-fused?what=roads'), 'roadwx');
  assert.equal(who('/.netlify/functions/proxy-fused?what=flood'), 'floodrisk');
  assert.deepStrictEqual(Array.from(ENTS.countyrisk()), []);
  m.BDOCFused = { countyrisk: { ents: () => [{ show: true }, { show: true }, { show: true }] }, roadwx: { ents: () => [] }, floodrisk: { ents: () => [{ show: true }] } };
  const snap = m.BDOCLayerMeter.snapshot();
  assert.equal(snap.rows.find(r => r.layer === 'countyrisk').drawn, 3);
  assert.equal(snap.rows.find(r => r.layer === 'floodrisk').drawn, 1);
});

test('versions: SW bdoc-v209 (v207 kept as prev, v208 left for p220), pill p224, one changelog entry for p221-p224', () => {
  assert.equal((SW.match(/^const SW_VERSION = /gm) || []).length, 1);
  assert.match(SW, /^(?:\/\/ \(prev\) )?const SW_VERSION = 'bdoc-v209';  \/\/ p221-p224:[^\n]*\n\/\/ \(prev\) const SW_VERSION = 'bdoc-v207';  \/\/ p219:/m);  // p225: or kept as prev
  assert.ok(!/SW_VERSION = 'bdoc-v208'/.test(SW), 'v208 is not taken here');
  assert.match(HTML, /id="bdocBuildPill"[^>]*>BUILD p2(?:2[4-9]|[3-9]\d)<\/span>/);  // p225: or later
  assert.match(HTML, /_version: 'p2(?:1[2-9]|[2-9]\d)',/, 'only new module files, so the loader version stays');  // p228: or later
  const c24 = HTML.indexOf("{ver:'p224 (2026-11-28) — "), c19 = HTML.indexOf("{ver:'p219 ");
  assert.ok(c24 > 0 && c24 < c19, 'p224 entry first');
  const entry = HTML.slice(c24, HTML.indexOf(']}', c24));
  const items = entry.split('\n').slice(1).filter(l => l.startsWith("    '"));
  assert.ok(items.length >= 3 && items.length <= 9, items.length + ' items');
  for (const it of items) assert.match(it.trim(), /^'[^'\\]+',?$/);
  for (const w of [/radar/i, /satellite/i, /River Gauges|river gauges/, /County Risk Map/, /Road Weather Impact/, /Flood Risk by County/]) assert.match(entry, w);
});
