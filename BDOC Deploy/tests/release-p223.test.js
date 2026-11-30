// p223: four U.S. Government sensor layers behind one proxy.
//   rivers (NOAA NWPS gauges), smoke (NOAA HMS plumes), airports (FAA NAS status), buoys (NOAA NDBC)
// node --test tests/release-p223.test.js
//
// Fixtures follow the live formats read on 2026-11-28 (NWPS gauges JSON, HMS smoke KML,
// FAA airport-status-information XML, aviationweather.gov stationinfo JSON, NDBC
// latest_obs.txt). No network: every upstream is a stub.
'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

process.env.BDOC_ALLOWED_ORIGINS = 'https://kgsbdoc.netlify.app';

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'netlify', 'functions');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const HTML = read('index.html');
const SW = read('service-worker.js');
const AUTH = read('js/auth.js');
const MOD = read('js/modules/sensors.js');
const METER = read('js/bdoc-layer-meter.js');
const S = require(path.join(FN, '_lib', 'sensors.js'));
const guard = require(path.join(FN, '_lib', 'guard.js'));
const P = require(path.join(FN, 'proxy-sensors.js'));

const NOW = Date.UTC(2026, 10, 28, 21, 40);   // 28 Nov 2026 21:40Z

// ── fixtures ──────────────────────────────────────────────────────────────────
const gauge = (lid, name, lat, lon, obsCat, fcCat, extra = {}) => ({
  lid, name, latitude: lat, longitude: lon, rfc: { abbreviation: 'SERFC' }, wfo: { abbreviation: 'FFC' }, state: { abbreviation: 'GA' },
  status: {
    observed: Object.assign({ primary: 6.42, primaryUnit: 'ft', secondary: 1.23, secondaryUnit: 'kcfs', floodCategory: obsCat, validTime: '2026-11-28T21:15:00Z' }, extra.obs || {}),
    forecast: Object.assign({ primary: -999, primaryUnit: 'ft', secondary: -999, secondaryUnit: 'kcfs', floodCategory: fcCat, validTime: '0001-01-01T00:00:00Z' }, extra.fc || {})
  }
});
const NWPS_JSON = {
  gauges: [
    gauge('ATLG1', 'Chattahoochee River at Atlanta', 33.8597, -84.4547, 'no_flooding', 'fcst_not_current'),
    gauge('VNNG1', 'Chattahoochee River near Vinings', 33.8592, -84.4544, 'action', 'minor', { fc: { primary: 17.8, validTime: '2026-11-29T12:00:00Z' } }),
    gauge('WHTG1', 'Flint River at Whitewater', 33.4, -84.3, 'moderate', 'not_defined'),
    gauge('XXXG1', 'Gauge with no flood categories', 33.5, -84.2, 'not_defined', 'not_defined', { obs: { primary: -999, secondary: -999, validTime: '0001-01-01T00:00:00Z' } }),
    gauge('BADG1', 'Gauge off the globe', 133.5, -84.2, 'major', 'major'),
    gauge('MAJG1', 'Ocmulgee River at Macon', 32.84, -83.62, 'major', 'major')
  ]
};

const HMS_KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Smoke Polygons 20261128</name>
<Folder><name>Smoke (Heavy)</name>
<Placemark><styleUrl>#heavy</styleUrl><description><![CDATA[<b>Satellite:</b> GOES-EAST<br/><b>Start Time:</b> 2026332 1450<br/><b>End Time:</b> 2026332 1940<br/>]]></description>
<Polygon><outerBoundaryIs><LinearRing><coordinates>-120.1,40.1,0 -119.0,40.1,0 -119.0,41.2,0 -120.1,41.2,0 -120.1,40.1,0</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
</Folder>
<Folder><name>Smoke (Light)</name>
<Placemark><description><![CDATA[Satellite: GOES-WEST Start Time: 2026332 1600 End Time: 2026332 2010 Density: Light]]></description>
<MultiGeometry><Polygon><outerBoundaryIs><LinearRing><coordinates>-110,35 -100,35 -100,45 -110,45 -110,35</coordinates></LinearRing></outerBoundaryIs>
<innerBoundaryIs><LinearRing><coordinates>-106,38 -104,38 -104,40 -106,40 -106,38</coordinates></LinearRing></innerBoundaryIs></Polygon>
<Polygon><outerBoundaryIs><LinearRing><coordinates>-90,30 -89,30 -89,31</coordinates></LinearRing></outerBoundaryIs></Polygon></MultiGeometry></Placemark>
</Folder>
<Placemark><description>Satellite: NOAA-21 Start Time: 2026332 1830 End Time: 2026332 1830 Density: 16.000</description>
<Polygon><outerBoundaryIs><LinearRing><coordinates>-80,25 -79,25 -79,26 -80,26 -80,25</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
<Placemark><description>Too few points</description>
<Polygon><outerBoundaryIs><LinearRing><coordinates>-80,25 -79,25 -80,25</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
</Document></kml>`;
const HMS_EMPTY = '<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Smoke Polygons</name></Document></kml>';

const NAS_XML = `<AIRPORT_STATUS_INFORMATION><Update_Time>Fri Nov 28 21:38:12 2026 GMT</Update_Time><Dtd_File>http://www.fly.faa.gov/AirportStatus.dtd</Dtd_File>
<Delay_type><Name>Ground Delay Programs</Name><Ground_Delay_List><Ground_Delay><ARPT>SFO</ARPT><Reason>low ceilings</Reason><Avg>1 hour and 39 minutes</Avg><Max>3 hours and 2 minutes</Max></Ground_Delay></Ground_Delay_List></Delay_type>
<Delay_type><Name>Ground Stops</Name><Ground_Stop_List><Program><ARPT>EWR</ARPT><Reason>thunderstorms</Reason><End_Time>10:15 pm EST</End_Time></Program></Ground_Stop_List></Delay_type>
<Delay_type><Name>General Arrival/Departure Delay Info</Name><Arrival_Departure_Delay_List><Delay><ARPT>SFO</ARPT><Reason>TM Initiatives:GDP:LOW CEILINGS</Reason><Arrival_Departure Type="Departure"><Min>31 minutes</Min><Max>45 minutes</Max><Trend>Increasing</Trend></Arrival_Departure></Delay>
<Delay><ARPT>HNL</ARPT><Reason>VOL:Volume</Reason><Arrival_Departure Type="Arrival"><Min>16 minutes</Min><Max>30 minutes</Max><Trend>Decreasing</Trend></Arrival_Departure></Delay></Arrival_Departure_Delay_List></Delay_type>
<Delay_type><Name>Airport Closures</Name><Airport_Closure_List>
<Airport><ARPT>LAS</ARPT><Reason>!LAS 11/045 LAS AD AP CLSD TO NON SKED TRANSIENT GA ACFT EXC PPR</Reason><Start>Nov 28 at 15:00 UTC.</Start><Reopen>Nov 30 at 07:00 UTC.</Reopen></Airport>
<Airport><ARPT>BQN</ARPT><Reason>!BQN 11/012 BQN AD AP CLSD</Reason><Start>Nov 28 at 20:00 UTC.</Start><Reopen>Nov 29 at 10:00 UTC.</Reopen></Airport>
<Airport><ARPT>ZZZ</ARPT><Reason>!ZZZ AD AP CLSD</Reason><Start>Nov 28</Start><Reopen>Nov 29</Reopen></Airport>
<Airport><ARPT>bad id!</ARPT><Reason>ignored</Reason></Airport>
</Airport_Closure_List></Delay_type>
</AIRPORT_STATUS_INFORMATION>`;
const STATIONINFO_JSON = [
  { icaoId: 'KSFO', iataId: 'SFO', faaId: 'SFO', site: 'San Francisco Intl', lat: 37.6188, lon: -122.3754 },
  { icaoId: 'KEWR', iataId: 'EWR', faaId: 'EWR', site: 'Newark Liberty Intl', lat: 40.6925, lon: -74.1687 },
  { icaoId: 'PHNL', iataId: 'HNL', faaId: 'HNL', site: 'Honolulu Intl', lat: 21.3187, lon: -157.9224 },
  { icaoId: 'KLAS', iataId: 'LAS', faaId: 'LAS', site: 'Las Vegas/Harry Reid Intl', lat: 36.08, lon: -115.152 },
  { icaoId: 'TJBQ', iataId: 'BQN', faaId: 'BQN', site: 'Aguadilla/Borinquen', lat: 18.495, lon: -67.129 }
];

const NDBC_TXT = `#STN       LAT      LON  YYYY MM DD hh mm WDIR WSPD   GST WVHT  DPD APD MWD   PRES  PTDY  ATMP  WTMP  DEWP  VIS   TIDE
#text      deg      deg   yr mo day hr mn degT  m/s  m/s   m   sec sec degT   hPa   hPa  degC  degC  degC  nmi   ft
41002    31.759  -74.936 2026 11 28 21 00  230  9.0  11.0  3.2   9   6.8 190 1013.1  -1.2  19.5  23.1  15.2   MM     MM
42040    29.207  -88.237 2026 11 28 20 50   MM   MM    MM  1.1   6   4.9 150     MM    MM    MM  22.4    MM   MM     MM
44013    42.346  -70.651 2026 11 28 21 20  320  6.0   8.0   MM  MM    MM  MM 1020.4  +0.8   4.1   9.8  -1.0   MM     MM
46050    44.669 -124.546 2026 11 28 12 00  180 12.0  15.0  5.5  14  10.0 270  998.2  -3.1  11.0  12.4   9.9   MM     MM
51000    23.546 -153.792 2026 11 28 23 30  070  8.0  10.0  2.5  11   7.0 060 1015.0   MM  24.0  25.2  20.1   MM     MM
EMPTY    10.000   10.000 2026 11 28 21 00   MM   MM    MM   MM  MM    MM  MM     MM    MM    MM    MM    MM   MM     MM
BAD!ID   10.000   10.000 2026 11 28 21 00  100  1.0   1.0  1.0   1   1.0 100 1000.0   0.0  10.0  10.0  10.0   MM     MM
SHORT 1 2`;

// ── 1. pure parsers ──────────────────────────────────────────────────────────
test('layer table has no prototype: what=__proto__ and what=constructor are still paywalled as rivers', () => {
  assert.equal(Object.getPrototypeOf(S.LAYERS), null);
  assert.ok(Object.isFrozen(S.LAYERS));
  assert.equal(S.LAYERS.__proto__, undefined);
  for (const w of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', '', 'RIVERS']) {
    assert.equal(P.layerOf({ queryStringParameters: { what: w } }), 'rivers', w);
  }
  for (const w of ['rivers', 'smoke', 'airports', 'buoys']) assert.equal(P.layerOf({ queryStringParameters: { what: w } }), w);
  assert.equal(P.layerOf({}), 'rivers');
  assert.equal(S.rankOf('__proto__'), -1);
  assert.equal(S.rankOf('constructor'), -1);
});

test('roundBbox rounds outward to whole degrees and refuses anything wider than 70 x 36 or malformed', () => {
  assert.deepStrictEqual(S.roundBbox('-84.6,33.2,-83.9,34.1'), [-85, 33, -83, 35]);
  assert.deepStrictEqual(S.roundBbox('-125,24,-66,50'), [-125, 24, -66, 50], 'the lower 48 fits');
  assert.equal(S.roundBbox('-130,20,-50,55'), null, '80 degrees wide');
  assert.equal(S.roundBbox('-100,0,-90,40'), null, '40 degrees tall');
  assert.equal(S.roundBbox('-80,30,-90,40'), null, 'west of east');
  for (const bad of [undefined, '', '1,2,3', 'a,b,c,d', '1,2,3,4,5', '-84,33,Infinity,34']) assert.equal(S.roundBbox(bad), null, String(bad));
  assert.deepStrictEqual(S.roundBbox('-200,-95,-150,-80'), [-180, -90, -150, -80], 'clamped to the globe');
  assert.equal(S.riversUrl([-85, 33, -83, 35]), 'https://api.water.noaa.gov/nwps/v1/gauges?bbox.xmin=-85&bbox.ymin=33&bbox.xmax=-83&bbox.ymax=35&srid=EPSG_4326');
});

test('shapeRivers: worst gauge first, -999 and 0001 dates read as missing, off-globe skipped, forecast crest counts', () => {
  const r = S.shapeRivers(NWPS_JSON, [-85, 32, -83, 35]);
  assert.equal(r.floodingOnly, false);
  assert.deepStrictEqual(r.gauges.map(g => g.lid), ['MAJG1', 'WHTG1', 'VNNG1', 'ATLG1', 'XXXG1']);
  assert.deepStrictEqual(r.counts, { reporting: 4, action: 0, minor: 1, moderate: 1, major: 1, skipped: 1 });
  const v = r.gauges.find(g => g.lid === 'VNNG1');
  assert.equal(v.rank, 2, 'action now, minor at the crest: ranked by the crest');
  assert.deepStrictEqual(v.fc, { cat: 'minor', stage: 17.8, unit: 'ft', time: '2026-11-29T12:00:00Z' });
  assert.deepStrictEqual(v.obs, { cat: 'action', stage: 6.42, unit: 'ft', flow: 1.23, flowUnit: 'kcfs', time: '2026-11-28T21:15:00Z' });
  const x = r.gauges.find(g => g.lid === 'XXXG1');
  assert.equal(x.rank, -1);
  assert.equal(x.obs.stage, null);
  assert.equal(x.obs.flow, null);
  assert.equal(x.obs.time, null);
  assert.equal(x.obs.cat, 'not_defined');
  assert.equal(x.fc, null);
  assert.equal(r.gauges.find(g => g.lid === 'ATLG1').fc, null, 'fcst_not_current is not a forecast');
  assert.deepStrictEqual(S.shapeRivers(null, [-85, 32, -83, 35]).gauges, []);
  assert.deepStrictEqual(S.shapeRivers({ gauges: 'nope' }, [-85, 32, -83, 35]).gauges, []);
});

test('shapeRivers zoomed out past 600 square degrees keeps only action stage or worse, but counts every gauge', () => {
  const r = S.shapeRivers(NWPS_JSON, [-125, 24, -66, 50]);
  assert.equal(r.floodingOnly, true);
  assert.deepStrictEqual(r.gauges.map(g => g.lid), ['MAJG1', 'WHTG1', 'VNNG1']);
  assert.equal(r.counts.reporting, 4);
  assert.ok(S.WIDE_AREA === 600);
});

test('HMS: the day file address, the Julian time stamps and the density words or codes', () => {
  assert.equal(S.hmsUrl(NOW), 'https://satepsanone.nesdis.noaa.gov/pub/FIRE/web/HMS/Smoke_Polygons/KML/2026/11/hms_smoke20261128.kml');
  assert.equal(S.hmsUrl(Date.UTC(2027, 0, 3)), 'https://satepsanone.nesdis.noaa.gov/pub/FIRE/web/HMS/Smoke_Polygons/KML/2027/01/hms_smoke20270103.kml');
  assert.equal(S.hmsDay(NOW), '2026-11-28');
  assert.equal(S.hmsTime('2026332 1450'), '2026-11-28T14:50:00Z');
  assert.equal(S.hmsTime('2026001 0005'), '2026-01-01T00:05:00Z');
  for (const bad of ['', '2026400 1200', '2026332 2500', '2026332 1260', 'soon']) assert.equal(S.hmsTime(bad), null, bad);
  assert.equal(S.densityOf('Density: Light'), 'light');
  assert.equal(S.densityOf('Smoke (Heavy)'), 'heavy');
  assert.equal(S.densityOf('Density: 5.000'), 'light');
  assert.equal(S.densityOf('Density: 16.000'), 'medium');
  assert.equal(S.densityOf('Density: 27'), 'heavy');
  assert.equal(S.densityOf('Density: 99'), null);
  assert.equal(S.densityOf(undefined), null);
});

test('parseHms: density from the description, the folder or a code; holes kept; slivers skipped; heaviest drawn last', () => {
  const r = S.parseHms(HMS_KML);
  assert.deepStrictEqual(r.polys.map(p => p.density), ['light', 'medium', 'heavy']);
  assert.deepStrictEqual(r.counts, { light: 1, medium: 1, heavy: 1, unknown: 0, skipped: 1 });
  const heavy = r.polys[2];
  assert.equal(heavy.start, '2026-11-28T14:50:00Z');
  assert.equal(heavy.end, '2026-11-28T19:40:00Z');
  assert.equal(heavy.sat, 'GOES-EAST');
  assert.deepStrictEqual(heavy.polygons[0][0][0], [-120.1, 40.1]);
  const light = r.polys[0];
  assert.equal(light.polygons.length, 1, 'the three-point ring in the same placemark is dropped');
  assert.equal(light.polygons[0].length, 2, 'outer ring and one hole');
  assert.equal(light.sat, 'GOES-WEST');
  assert.equal(r.polys[1].sat, 'NOAA-21');
  assert.equal(r.vertices, 5 + 5 + 5 + 5);
  assert.deepStrictEqual(S.parseHms(HMS_EMPTY).polys, []);
  assert.deepStrictEqual(S.parseHms(undefined).polys, []);
});

test('parseHms thins a ring past 400 points evenly and keeps its closing point', () => {
  const pts = [];
  for (let i = 0; i < 1000; i++) { const a = i / 999 * 2 * Math.PI; pts.push((-100 + Math.cos(a)).toFixed(4) + ',' + (40 + Math.sin(a)).toFixed(4)); }
  const kml = '<kml><Document><Placemark><description>Density: Medium</description><Polygon><outerBoundaryIs><LinearRing><coordinates>' + pts.join(' ') + '</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></Document></kml>';
  const ring = S.parseHms(kml).polys[0].polygons[0][0];
  assert.equal(ring.length, 400);
  assert.deepStrictEqual(ring[ring.length - 1], ring[0], 'still closed');
});

test('parseNas: ground delay, ground stop, delays with direction and trend; a NOTAM closed to GA only is a restriction', () => {
  const r = S.parseNas(NAS_XML);
  assert.equal(r.updated, 'Fri Nov 28 21:38:12 2026 GMT');
  const by = k => r.items.filter(i => i.kind === k);
  assert.deepStrictEqual(by('ground_delay'), [{ kind: 'ground_delay', avg: '1 hour and 39 minutes', max: '3 hours and 2 minutes', arpt: 'SFO', reason: 'low ceilings' }]);
  assert.deepStrictEqual(by('ground_stop'), [{ kind: 'ground_stop', end: '10:15 pm EST', arpt: 'EWR', reason: 'thunderstorms' }]);
  const d = by('delay');
  assert.deepStrictEqual(d.map(i => [i.arpt, i.dir, i.min, i.max, i.trend]), [['SFO', 'departure', '31 minutes', '45 minutes', 'Increasing'], ['HNL', 'arrival', '16 minutes', '30 minutes', 'Decreasing']]);
  assert.deepStrictEqual(by('restriction').map(i => i.arpt), ['LAS']);
  assert.deepStrictEqual(by('closure').map(i => [i.arpt, i.reopen]), [['BQN', 'Nov 29 at 10:00 UTC.'], ['ZZZ', 'Nov 29']]);
  assert.ok(!r.items.some(i => /bad/i.test(i.arpt)), 'a malformed id is dropped');
  assert.deepStrictEqual(S.parseNas('<html>maintenance</html>').items, []);
});

test('icaoOf and stationsOf: FAA ids to ICAO (K, P, T prefixes) and back to coordinates under every id', () => {
  assert.equal(S.icaoOf('SFO'), 'KSFO');
  assert.equal(S.icaoOf('hnl'), 'PHNL');
  assert.equal(S.icaoOf('ANC'), 'PANC');
  assert.equal(S.icaoOf('SJU'), 'TJSJ');
  assert.equal(S.icaoOf('STT'), 'TIST');
  assert.equal(S.icaoOf('KATL'), 'KATL');
  for (const bad of ['', 'TOOLONG', 'a!b', null]) assert.equal(S.icaoOf(bad), null, String(bad));
  assert.equal(S.stationUrl(['KSFO', 'PHNL']), 'https://aviationweather.gov/api/data/stationinfo?ids=KSFO,PHNL&format=json');
  const st = S.stationsOf(STATIONINFO_JSON);
  assert.deepStrictEqual(st.SFO, [37.6188, -122.3754, 'San Francisco Intl']);
  assert.deepStrictEqual(st.KSFO, st.SFO);
  assert.deepStrictEqual(st.PHNL, st.HNL);
  assert.equal(Object.getPrototypeOf(st), null);
  assert.deepStrictEqual(Object.keys(S.stationsOf({ not: 'a list' })), []);
  assert.deepStrictEqual(Object.keys(S.stationsOf([{ faaId: 'X1Y', lat: 'n/a', lon: 1 }])), []);
});

test('byAirport: one marker per airport, its items worst first, airports ordered worst first, unplaced kept with null', () => {
  const items = S.parseNas(NAS_XML).items;
  const list = S.byAirport(items, S.stationsOf(STATIONINFO_JSON));
  assert.deepStrictEqual(list.map(a => [a.arpt, a.worst]), [['EWR', 'ground_stop'], ['BQN', 'closure'], ['ZZZ', 'closure'], ['SFO', 'ground_delay'], ['HNL', 'delay'], ['LAS', 'restriction']]);
  const sfo = list.find(a => a.arpt === 'SFO');
  assert.deepStrictEqual(sfo.items.map(i => i.kind), ['ground_delay', 'delay']);
  assert.equal(sfo.name, 'San Francisco Intl');
  const zzz = list.find(a => a.arpt === 'ZZZ');
  assert.equal(zzz.lat, null);
  assert.equal(zzz.lon, null);
});

test('parseNdbc: columns from the header, MM is missing, older than 6 h or more than 1 h ahead is stale, all-missing skipped', () => {
  const r = S.parseNdbc(NDBC_TXT, NOW);
  assert.deepStrictEqual(r.buoys.map(b => b.id), ['41002', '42040', '44013']);
  assert.equal(r.stale, 2, '46050 is 9 h 40 min old, 51000 is 1 h 50 min ahead');
  assert.equal(r.skipped, 3, 'EMPTY has no readings, BAD!ID is not an id, SHORT is a fragment');
  const a = r.buoys[0];
  assert.deepStrictEqual(a, { id: '41002', lat: 31.759, lon: -74.936, time: '2026-11-28T21:00:00Z', wdir: 230, wspd: 9, gst: 11, wvht: 3.2, dpd: 9, apd: 6.8, mwd: 190, pres: 1013.1, ptdy: -1.2, atmp: 19.5, wtmp: 23.1, dewp: 15.2, vis: null, tide: null });
  assert.equal(r.buoys[1].wspd, null);
  assert.equal(r.buoys[1].wtmp, 22.4);
  assert.equal(r.buoys[2].ptdy, 0.8, '+0.8 reads as a number');
  assert.equal(r.buoys[2].wvht, null);
  assert.deepStrictEqual(S.parseNdbc('no header here\n1 2 3', NOW).buoys, []);
});

// ── 2. the proxy ─────────────────────────────────────────────────────────────
let calls = [];
function stub(routes) {
  calls = [];
  return async (url, opts) => {
    calls.push({ url: String(url), ua: opts && opts.headers && opts.headers['User-Agent'] });
    for (const [re, res] of routes) if (re.test(url)) return typeof res === 'function' ? res(url) : res;
    return new Response('not found', { status: 404 });
  };
}
const txt = (body, status = 200, type = 'text/plain') => new Response(body, { status, headers: { 'Content-Type': type } });
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
const call = (query, deps) => P.inner({ queryStringParameters: query }, Object.assign({ now: NOW }, deps));
const body = r => JSON.parse(r.body);

beforeEach(() => { P._cache.clear(); P._stations.clear(); });

test('rivers: a bad box is a 400 with no upstream call; a good one asks NWPS for the rounded box and is cached 5 min', async () => {
  const f = stub([[/api\.water\.noaa\.gov/, () => json(NWPS_JSON)]]);
  const bad = await call({ what: 'rivers', bbox: '-130,20,-50,55' }, { fetch: f });
  assert.equal(bad.statusCode, 400);
  assert.equal(calls.length, 0);
  const r = await call({ what: 'rivers', bbox: '-84.6,32.2,-83.1,34.1' }, { fetch: f });
  assert.equal(r.statusCode, 200);
  assert.equal(r.headers['Cache-Control'], 'public, max-age=300');
  assert.deepStrictEqual(calls.map(c => c.url), [S.riversUrl([-85, 32, -83, 35])]);
  assert.match(calls[0].ua, /^KITSUNE-BDOC\//);
  const b = body(r);
  assert.equal(b.ok, true);
  assert.equal(b.gauges[0].lid, 'MAJG1');
  assert.match(b.source, /National Water Prediction Service/);
  // a nearby view rounds to the same box: served from memory
  const again = await call({ what: 'rivers', bbox: '-84.9,32.9,-83.5,34.6' }, { fetch: f });
  assert.equal(again.statusCode, 200);
  assert.equal(calls.length, 1);
  // after the five minutes, asked again
  await call({ what: 'rivers', bbox: '-84.9,32.9,-83.5,34.6' }, { fetch: f, now: NOW + 301e3 });
  assert.equal(calls.length, 2);
});

test('rivers: NWPS down, erroring or sending HTML is a 502 that names the cause, and is not cached', async () => {
  const down = await call({ what: 'rivers', bbox: '-85,33,-83,35' }, { fetch: async () => { throw new Error('ECONNRESET'); } });
  assert.equal(down.statusCode, 502);
  assert.equal(body(down).error, 'NWPS unreachable');
  const e500 = await call({ what: 'rivers', bbox: '-85,33,-83,35' }, { fetch: stub([[/./, () => txt('oops', 500)]]) });
  assert.equal(body(e500).error, 'NWPS 500');
  assert.equal(e500.headers['Cache-Control'], 'no-store');
  const html = await call({ what: 'rivers', bbox: '-85,33,-83,35' }, { fetch: stub([[/./, () => txt('<html>busy</html>', 200, 'text/html')]]) });
  assert.equal(body(html).error, 'NWPS sent something other than JSON');
  assert.equal(P._cache.size, 0);
});

test('smoke: today first; yesterday while today is missing, an error page or empty; an empty today with no yesterday is "no smoke"', async () => {
  const today = S.hmsUrl(NOW), yday = S.hmsUrl(NOW - 86400e3);
  let r = await call({ what: 'smoke' }, { fetch: stub([[new RegExp(today.replace(/[.?]/g, '\\$&')), () => txt(HMS_KML)]]) });
  assert.equal(r.statusCode, 200);
  let b = body(r);
  assert.equal(b.today, true);
  assert.equal(b.day, '2026-11-28');
  assert.equal(b.polys.length, 3);
  assert.equal(calls.length, 1);
  assert.equal(r.headers['Cache-Control'], 'public, max-age=900');

  P._cache.clear();
  r = await call({ what: 'smoke' }, { fetch: stub([[/hms_smoke20261127/, () => txt(HMS_KML)]]) });
  b = body(r);
  assert.equal(b.today, false, 'today 404, so yesterday');
  assert.equal(b.day, '2026-11-27');
  assert.deepStrictEqual(calls.map(c => c.url), [today, yday]);

  P._cache.clear();
  r = await call({ what: 'smoke' }, { fetch: stub([[/hms_smoke20261128/, () => txt('<html><body>Service Unavailable</body></html>', 200, 'text/html')], [/hms_smoke20261127/, () => txt(HMS_KML)]]) });
  assert.equal(body(r).day, '2026-11-27', 'an error page is not a KML');

  P._cache.clear();
  r = await call({ what: 'smoke' }, { fetch: stub([[/hms_smoke20261128/, () => txt(HMS_EMPTY)], [/hms_smoke20261127/, () => txt(HMS_KML)]]) });
  assert.equal(body(r).day, '2026-11-27', 'an empty early-morning file falls back to yesterday');

  P._cache.clear();
  r = await call({ what: 'smoke' }, { fetch: stub([[/hms_smoke20261128/, () => txt(HMS_EMPTY)]]) });
  b = body(r);
  assert.equal(r.statusCode, 200);
  assert.equal(b.today, true);
  assert.deepStrictEqual(b.polys, []);
  assert.equal(r.headers['Cache-Control'], 'public, max-age=300', 'kept only 5 min so new plumes show up');

  P._cache.clear();
  r = await call({ what: 'smoke' }, { fetch: stub([]) });
  assert.equal(r.statusCode, 502);
  assert.equal(body(r).error, 'HMS 404');
});

test('airports: FAA status placed with stationinfo, unplaced named, coordinates kept 7 days across feed refreshes', async () => {
  const f = stub([
    [/nasstatus\.faa\.gov/, () => txt(NAS_XML, 200, 'application/xml')],
    [/aviationweather\.gov\/api\/data\/stationinfo/, () => json(STATIONINFO_JSON)]
  ]);
  const r = await call({ what: 'airports' }, { fetch: f });
  assert.equal(r.statusCode, 200);
  assert.equal(r.headers['Cache-Control'], 'public, max-age=120');
  const b = body(r);
  assert.equal(b.faaUpdated, 'Fri Nov 28 21:38:12 2026 GMT');
  assert.deepStrictEqual(b.unplaced, ['ZZZ']);
  assert.deepStrictEqual(b.airports.find(a => a.arpt === 'HNL').lat, 21.3187);
  const st = calls.filter(c => /stationinfo/.test(c.url));
  assert.equal(st.length, 1);
  assert.deepStrictEqual(new URL(st[0].url).searchParams.get('ids').split(',').sort(), ['KEWR', 'KLAS', 'KSFO', 'KZZZ', 'PHNL', 'TJBQ']);
  // two minutes later the feed is read again, the station list is not
  await call({ what: 'airports' }, { fetch: f, now: NOW + 121e3 });
  assert.equal(calls.filter(c => /nasstatus/.test(c.url)).length, 2);
  assert.equal(calls.filter(c => /stationinfo/.test(c.url)).length, 1);
});

test('airports: station lookups go 40 at a time; a failed lookup is retried next time; FAA down or not XML is a 502', async () => {
  const ids = [];
  for (let i = 0; i < 45; i++) ids.push('A' + String.fromCharCode(65 + (i % 26)) + String.fromCharCode(65 + Math.floor(i / 26)));
  const xml = '<AIRPORT_STATUS_INFORMATION><Update_Time>now</Update_Time><Delay_type><Name>Airport Closures</Name><Airport_Closure_List>'
    + ids.map(a => `<Airport><ARPT>${a}</ARPT><Reason>!${a} AD AP CLSD</Reason></Airport>`).join('') + '</Airport_Closure_List></Delay_type></AIRPORT_STATUS_INFORMATION>';
  let f = stub([[/nasstatus/, () => txt(xml)], [/stationinfo/, () => json([])]]);
  await call({ what: 'airports' }, { fetch: f });
  const st = calls.filter(c => /stationinfo/.test(c.url));
  assert.equal(st.length, 2);
  assert.equal(new URL(st[0].url).searchParams.get('ids').split(',').length, 40);
  assert.equal(new URL(st[1].url).searchParams.get('ids').split(',').length, 5);

  P._cache.clear(); P._stations.clear();
  f = stub([[/nasstatus/, () => txt(NAS_XML)], [/stationinfo/, () => txt('busy', 503)]]);
  const r = await call({ what: 'airports' }, { fetch: f });
  assert.equal(r.statusCode, 200, 'the status still shows when coordinates fail');
  assert.equal(body(r).unplaced.length, 6);
  assert.equal(P._stations.size, 0, 'a failed lookup is not remembered as a miss');

  P._cache.clear();
  const down = await call({ what: 'airports' }, { fetch: async () => { throw new Error('timeout'); } });
  assert.equal(down.statusCode, 502);
  P._cache.clear();
  const page = await call({ what: 'airports' }, { fetch: stub([[/nasstatus/, () => txt('<html>maintenance</html>', 200, 'text/html')]]) });
  assert.equal(page.statusCode, 502);
  assert.equal(body(page).error, 'FAA NAS status sent no status document');
});

test('buoys: NDBC latest observations with units; nothing readable is a 502', async () => {
  const r = await call({ what: 'buoys' }, { fetch: stub([[/ndbc\.noaa\.gov\/data\/latest_obs\/latest_obs\.txt/, () => txt(NDBC_TXT)]]) });
  assert.equal(r.statusCode, 200);
  const b = body(r);
  assert.equal(b.buoys.length, 3);
  assert.equal(b.units.wvht, 'm');
  assert.equal(b.stale, 2);
  assert.equal(r.headers['Cache-Control'], 'public, max-age=600');
  P._cache.clear();
  const none = await call({ what: 'buoys' }, { fetch: stub([[/ndbc/, () => txt('#STN LAT LON\n')]]) });
  assert.equal(none.statusCode, 502);
});

test('an unknown what= is a 400 and calls nothing', async () => {
  const f = stub([]);
  for (const w of ['', 'nope', '__proto__']) {
    const r = await call({ what: w }, { fetch: f });
    assert.equal(r.statusCode, 400, w);
  }
  assert.equal(calls.length, 0);
});

// ── 3. the paywall ───────────────────────────────────────────────────────────
const realFetch = global.fetch;
afterEach(() => { global.fetch = realFetch; });
const asUser = (tier) => {
  const tok = 'tok-' + tier + '-' + Math.random().toString(36).slice(2);
  guard._tokenCache.set(tok, { user: { id: 'u-' + tier }, tier, exp: Date.now() + 60000 });
  return { authorization: 'Bearer ' + tok };
};

test('all four sensor layers are Operator in guard.js and js/auth.js; Recon is refused with 402, Operator gets through', async () => {
  for (const l of ['rivers', 'smoke', 'airports', 'buoys']) {
    assert.ok(guard.OPERATOR.includes(l), l);
    assert.equal(guard.tierAllows('operator', l), true, l);
    assert.equal(guard.tierAllows('recon', l), false, l);
  }
  const sb = { window: {}, document: { getElementById: () => null, querySelectorAll: () => [] }, localStorage: { getItem: () => null }, location: { hostname: 'x', search: '' }, console };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(AUTH, sb);
  for (const l of ['rivers', 'smoke', 'airports', 'buoys']) {
    assert.ok(sb.BDOC_Auth.TIERS.operator.includes(l), l);
    assert.equal(sb.BDOC_Auth.minTier(l), 'operator', l);
  }
  guard._memo.clear();
  global.fetch = stub([[/ndbc/, () => txt(NDBC_TXT)]]);
  // p225: pin the clock to the fixture's evening. NDBC_TXT is dated 28 Nov ~21:00Z and
  // proxy-sensors keeps 6 hours, so on the wall clock this test turned 502 on 29 Nov.
  const realNow = Date.now; Date.now = () => Date.UTC(2026, 10, 28, 21, 40);
  try {
  const recon = await P.handler({ httpMethod: 'GET', headers: asUser('recon'), queryStringParameters: { what: 'buoys' } }, {});
  assert.equal(recon.statusCode, 402);
  assert.equal(calls.length, 0);
  const op = await P.handler({ httpMethod: 'GET', headers: asUser('operator'), queryStringParameters: { what: 'buoys' } }, {});
  assert.equal(op.statusCode, 200);
  assert.equal(calls.length, 1);
  } finally { Date.now = realNow; }
  const guest = await P.handler({ httpMethod: 'GET', headers: {}, queryStringParameters: { what: '__proto__' } }, {});
  assert.equal(guest.statusCode, 401, 'a prototype name is not a free layer');
});

// ── 4. the page ──────────────────────────────────────────────────────────────
test('index.html: four layer rows, four layer flags, one toggle branch that lazy-loads sensors and tears down on off', () => {
  for (const [k, tag] of [['rivers', 'NOAA'], ['smoke', 'NOAA'], ['airports', 'FAA'], ['buoys', 'NOAA']]) {
    assert.match(HTML, new RegExp(`<div class="ly" data-layer="${k}" onclick="togLy\\(this\\)"><div class="sw"></div><div class="ly-d" style="background:#[0-9a-fA-F]{6}"></div><span class="ly-n" title="[^"<]{40,}">[^<]+</span><span class="ly-tg tg-l">${tag}</span></div>`), k);
  }
  const layersObj = /const layers=\{([^}]*)\};/.exec(HTML)[1];
  for (const k of ['rivers', 'smoke', 'airports', 'buoys']) assert.ok(layersObj.includes(k + ':false'), k);
  assert.ok(HTML.includes("if(ly==='rivers'||ly==='smoke'||ly==='airports'||ly==='buoys'){"));
  assert.ok(HTML.includes("BDOC.LazyLoader.load('sensors').then(()=>layers[k]?window.BDOCSensors[k].load():{cancelled:true})"));
  assert.ok(HTML.includes('else if(window.BDOCSensors)window.BDOCSensors[k].destroy()'));
  // the row sits next to its relative in the Environment group
  const at = k => HTML.indexOf(`data-layer="${k}" onclick`);
  assert.ok(at('smoke') > at('airquality') && at('rivers') > at('floods') && at('buoys') > at('dartbuoys') && at('airports') > at('metar'));
});

test('js/auth.js and the layer meter are re-versioned in the page and the service worker together', () => {
  const av = /src="js\/auth\.js\?v=(\w+)"/.exec(HTML)[1];
  assert.ok(av >= 'p223', 'auth.js ?v=p223 or later');  // p225 bumped it for link attribution
  assert.ok(SW.includes(`'/js/auth.js?v=${av}',`));
  const mv = /src="js\/bdoc-layer-meter\.js\?v=(\w+)"/.exec(HTML)[1];
  assert.ok(mv >= 'p223', 'layer meter ?v=p223 or later');  // p224 bumped it again for proxy-fused
  assert.ok(SW.includes(`'/js/bdoc-layer-meter.js?v=${mv}',`));
});

test('the browser module only talks to proxy-sensors; NOAA and FAA hosts appear only as links for the reader', () => {
  for (const host of ['api.water.noaa.gov', 'satepsanone', 'nasstatus.faa.gov', 'aviationweather.gov', 'latest_obs']) assert.ok(!MOD.includes(host), host);
  const fetches = [...MOD.matchAll(/fetch\(([^,)]+)/g)].map(m => m[1].trim());
  assert.deepStrictEqual(fetches, ['url']);
  assert.ok(MOD.includes("var FN = '/.netlify/functions/proxy-sensors?what=';"));
  assert.equal([...MOD.matchAll(/getJson\(FN \+ '(\w+)/g)].map(m => m[1]).join(','), 'rivers,smoke,airports,buoys');
});

// ── 5. the module, run against the real proxy ────────────────────────────────
function harness(upstream, on) {
  const ents = new Set();
  const moveCbs = [];
  const timers = [];
  const said = [];
  const color = () => ({ withAlpha: () => ({}) });
  const sb = {
    console: { warn() {}, log() {} },
    AbortSignal, Date, Math, JSON, Number, String, Array, Object, Promise, setTimeout: () => 0, clearTimeout() {},
    setInterval: (fn, ms) => { timers.push(ms); return timers.length; }, clearInterval() {},
    layers: Object.assign({ rivers: false, smoke: false, airports: false, buoys: false }, on),
    af: (c, m) => said.push(m), us() {},
    esc: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    Cesium: {
      Cartesian3: { fromDegrees: (x, y) => ({ x, y }), fromDegreesArray: a => a },
      Cartesian2: function () {}, NearFarScalar: function () {}, PolygonHierarchy: function (p, h) { this.p = p; this.h = h; },
      Color: { fromCssColorString: color, BLACK: { withAlpha: () => ({}) } }, LabelStyle: { FILL_AND_OUTLINE: 2 },
      Math: { toDegrees: r => r * 180 / Math.PI }
    },
    V: {
      entities: { add: e => { ents.add(e); return e; }, remove: e => ents.delete(e) },
      camera: { computeViewRectangle: () => ({ west: -85 * Math.PI / 180, south: 32 * Math.PI / 180, east: -83 * Math.PI / 180, north: 35 * Math.PI / 180 }),
        moveEnd: { addEventListener: f => { moveCbs.push(f); return () => {}; } } },
      scene: { globe: { ellipsoid: {} } }
    },
    // the page's fetch, answered by the real proxy with stubbed upstreams
    fetch: async (url) => {
      const u = new URL(url, 'https://kgsbdoc.netlify.app');
      const r = await P.inner({ queryStringParameters: Object.fromEntries(u.searchParams) }, { now: NOW, fetch: upstream });
      return new Response(r.body, { status: r.statusCode, headers: r.headers });
    }
  };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(MOD, sb);
  return { sb, ents, moveCbs, timers, said, S: sb.BDOCSensors };
}

test('module: each layer draws from the proxy, refreshes on its own clock, and leaves nothing behind when off', async () => {
  const up = stub([
    [/api\.water/, () => json(NWPS_JSON)], [/hms_smoke20261128/, () => txt(HMS_KML)],
    [/nasstatus/, () => txt(NAS_XML)], [/stationinfo/, () => json(STATIONINFO_JSON)], [/latest_obs/, () => txt(NDBC_TXT)]
  ]);
  const h = harness(up, { rivers: true, smoke: true, airports: true, buoys: true });
  const r = await h.S.rivers.load();
  assert.deepStrictEqual({ ok: r.ok, n: r.n, flooding: r.flooding }, { ok: true, n: 5, flooding: 3 });
  assert.equal(h.ents.size, 5);
  assert.equal(h.moveCbs.length, 1, 'redraws when the view moves');
  assert.match(calls.find(c => /api\.water/.test(c.url)).url, /bbox\.xmin=-85&bbox\.ymin=32&bbox\.xmax=-83&bbox\.ymax=35/);
  const s = await h.S.smoke.load();
  assert.equal(s.n, 3);
  assert.equal(h.ents.size, 5 + 3);
  const a = await h.S.airports.load();
  assert.deepStrictEqual({ n: a.n, serious: a.serious }, { n: 5, serious: 4 }, 'ZZZ has no coordinates; LAS is a restriction');
  const b = await h.S.buoys.load();
  assert.equal(b.n, 3);
  assert.equal(h.ents.size, 5 + 3 + 5 + 3);
  assert.deepStrictEqual(h.timers, [5 * 60e3, 15 * 60e3, 2 * 60e3, 10 * 60e3]);
  assert.ok(h.said.some(m => /^Rivers: 4 gauges reporting, 3 in flood, 0 at action stage \(NOAA\)$/.test(m)), h.said.join(' | '));
  assert.ok(h.said.some(m => /not placed on the map: ZZZ/.test(m)));
  // loading again replaces rather than stacks
  await h.S.buoys.load();
  assert.equal(h.ents.size, 16);
  for (const k of ['rivers', 'smoke', 'airports', 'buoys']) h.S[k].destroy();
  assert.equal(h.ents.size, 0);
});

test('module: an answer that lands after the layer is switched off draws nothing', async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const up = async (url) => { await gate; return json(NWPS_JSON); };
  const h = harness(up, { rivers: true });
  const p = h.S.rivers.load();
  h.sb.layers.rivers = false;
  h.S.rivers.destroy();
  release();
  const r = await p;
  assert.equal(r.cancelled, true);
  assert.equal(h.ents.size, 0);
});

test('module: a failing feed returns ok:false and draws nothing; text from the feed is escaped in the cards', async () => {
  const h = harness(stub([]), { buoys: true, rivers: true });
  const r = await h.S.buoys.load();
  assert.equal(r.ok, false);
  assert.equal(h.ents.size, 0);
  const evil = { gauges: [gauge('EVLG1', '<img src=x onerror=alert(1)>', 33.1, -84.1, 'minor', 'minor')] };
  const h2 = harness(stub([[/api\.water/, () => json(evil)]]), { rivers: true });
  await h2.S.rivers.load();
  const card = [...h2.ents][0].description;
  assert.ok(!card.includes('<img'), card);
  assert.ok(card.includes('&lt;img src=x'));
  assert.ok(card.includes('https://water.noaa.gov/gauges/evlg1'));
});

test('module pure helpers: view box clamp, unit conversions, buoy colours, FAA sentences', () => {
  const h = harness(stub([]), {});
  const U = h.S._pure;
  assert.deepStrictEqual(Array.from(U.clampBox([-84.6, 33.2, -83.9, 34.1])), [-85, 33, -83, 35]);
  assert.deepStrictEqual(Array.from(U.clampBox([-170, 10, -20, 70])), Array.from(U.CONUS), 'zoomed out: the lower 48');
  assert.deepStrictEqual(Array.from(U.clampBox([170, 10, -170, 30])), Array.from(U.CONUS), 'across the date line');
  assert.equal(U.kt(10), 19);
  assert.equal(U.ft(3.2), 10.5);
  assert.equal(U.degF(20), 68);
  assert.equal(U.kt(null), null);
  assert.deepStrictEqual([null, 0.5, 1.2, 2.5, 4, 6].map(U.buoyColor), ['#5BA4CF', '#3FB950', '#E8B339', '#ff9a3c', '#ff4d3a', '#c86bff']);
  assert.equal(U.itemText({ kind: 'ground_delay', avg: '1 hour', max: '3 hours', reason: 'low ceilings' }), 'Ground delay program: average 1 hour, up to 3 hours. Reason: low ceilings.');
  assert.equal(U.itemText({ kind: 'ground_stop', end: '10:15 pm EST' }), 'Ground stop until 10:15 pm EST.');
  assert.equal(U.itemText({ kind: 'delay', dir: 'departure', min: '31 minutes', max: '45 minutes', trend: 'Increasing' }), 'Departure delays of 31 minutes to 45 minutes, Increasing.');
  assert.equal(U.itemText({ kind: 'restriction', reopen: 'Nov 30' }), 'Closed to some traffic only (NOTAM) until Nov 30.');
  assert.equal(U.ago('2026-11-28T21:10:00Z', NOW), '30 min ago');
  assert.equal(U.ago('2026-11-28T18:40:00Z', NOW), '3 h ago');
  assert.equal(U.catWord('moderate'), 'moderate flood');
  assert.equal(U.catWord('not_defined'), 'not defined');
});

// ── 6. the layer meter ───────────────────────────────────────────────────────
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

test('layer meter: proxy-sensors traffic and entities count against the right layer; p222 satellite traffic too', () => {
  const all = { rivers: true, smoke: true, airports: true, buoys: true, clouds: true, lightning: true, fire: true, weather: true, sentinel: true };
  const m = meter(all);
  const { attribute } = m.BDOCLayerMeter._test;
  const who = u => attribute(u, all).map(x => x[0]).join(',');
  assert.equal(who('https://kgsbdoc.netlify.app/.netlify/functions/proxy-sensors?what=rivers&bbox=-85,32,-83,35'), 'rivers');
  assert.equal(who('/.netlify/functions/proxy-sensors?what=smoke'), 'smoke');
  assert.equal(who('/.netlify/functions/proxy-sensors?what=airports'), 'airports');
  assert.equal(who('/.netlify/functions/proxy-sensors?what=buoys'), 'buoys');
  assert.equal(who('/.netlify/functions/proxy-wx?what=geotimes'), 'clouds');
  assert.equal(who('/.netlify/functions/proxy-wx?what=eumet&product=meteosat-ir&t=2026-11-28T21%3A00%3A00Z'), 'clouds');
  assert.equal(who('/.netlify/functions/proxy-wx?what=eumet&product=meteosat-lightning&t=x'), 'lightning');
  assert.equal(who('/.netlify/functions/proxy-wx?what=eumet&product=meteosat-fire&t=x'), 'fire');
  assert.equal(who('/.netlify/functions/proxy-wx?what=manifest&layer=goes19-conus'), 'clouds');
  assert.equal(who('/.netlify/functions/proxy-wx?what=frame&layer=goes18-conus&id=x'), 'clouds');
  assert.equal(who('/.netlify/functions/proxy-wx?what=manifest&layer=future'), 'weather', 'future radar stays with weather');
  assert.equal(who('https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/GOES-East_ABI_Band13_Clean_Infrared/default/2026-11-28T20:50:00Z/GoogleMapsCompatible_Level6/3/2/2.png'), 'clouds');
  assert.equal(who('https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/Himawari_AHI_Band13_Clean_Infrared/default/x/GoogleMapsCompatible_Level6/1/0/1.png'), 'clouds');
  assert.equal(who('https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_NextGeneration/default/x/1/0/0.jpg'), 'sentinel');
  // entities: read through the module once it has loaded, nothing before
  const { ENTS } = m.BDOCLayerMeter._test;
  assert.deepStrictEqual(Array.from(ENTS.rivers()), []);
  m.BDOCSensors = { rivers: { ents: () => [{ show: true }, { show: true }] }, smoke: { ents: () => [] }, airports: { ents: () => [] }, buoys: { ents: () => [{ show: false }] } };
  const snap = m.BDOCLayerMeter.snapshot();
  assert.equal(snap.rows.find(r => r.layer === 'rivers').drawn, 2);
  assert.equal(snap.rows.find(r => r.layer === 'buoys').drawn, 0);
});
