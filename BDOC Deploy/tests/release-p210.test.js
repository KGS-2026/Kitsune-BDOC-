// p210 release: licence clean-up, step 1 of the 2026-11-27 data-source licence audit.
// Every source below forbade or restricted use in a paid app; each is removed, swapped for a
// source whose terms allow commercial use, or switched off:
//  - adsb.fi, OpenSky, NewsAPI, GNews, NewsData: removed (adsb.lol and GDELT stay)
//  - ip-api.com -> IP2Location LITE DB1 (CC BY-SA 4.0), country-level, built offline into _lib/ip-country.json
//  - RainViewer -> NOAA/NWS MRMS radar ImageServer (US coverage)
//  - TeleGeography (CC BY-NC-SA) -> OpenStreetMap undersea cables (ODbL), prebuilt /osm-cables.json + live Overpass
//  - iNaturalist API -> GBIF.org, CC0 and CC BY 4.0 records only; photos only when the photo is CC0/CC BY too
//  - WAQI and Open-Meteo off (air quality layer paused, AOI Watch weather row removed)
//  - Cloudflare Radar API (CC BY-NC) -> Cloudflare's embeddable charts (CC BY 4.0) listed in /cf-radar-embeds.json
//  - Broadcastify: link-out only (no in-app stream, no webPlayer iframe)
//  - Planespotters photos only in the free Tools > Aircraft Photo panel, credited and linked
//  - Google 3D Photo off until Cesium ion Commercial; map credit bar visible; config returns no Google Maps key
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'netlify', 'functions');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const HTML = read('index.html'), SW = read('service-worker.js'), CSS = read('css/bdoc.css');
const INV = read('tests/public-surface.inventory.json');
const resp = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => JSON.parse(body), text: async () => body });
const fresh = p => { delete require.cache[require.resolve(p)]; return require(p); };

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (/\.(js|html)$/.test(e.name)) out.push(p);
  }
  return out;
}

test('removed functions are gone from disk and from the public-surface baseline', () => {
  for (const f of ['proxy-opensky', 'adsb-global', 'proxy-news', 'proxy-gnews', 'proxy-newsdata', 'proxy-cables', 'proxy-inaturalist', 'proxy-waqi', 'proxy-cfradar']) {
    assert.ok(!fs.existsSync(path.join(FN, f + '.js')), f + '.js still on disk');
    assert.ok(!INV.includes('"' + f + '.js"'), f + '.js still in the inventory');
  }
  assert.ok(!fs.existsSync(path.join(ROOT, 'cable-geo.json')) && !fs.existsSync(path.join(ROOT, 'landing-point-geo.json')), 'TeleGeography static files removed');
  assert.ok(!SW.includes("'/cable-geo.json'") && !SW.includes("'/landing-point-geo.json'"));
});

test('no shipped page, script or function calls a removed source', () => {
  const banned = [
    /https:\/\/(?:opensky-network\.org|api\.adsb\.fi|opendata\.adsb\.fi)/,
    /https:\/\/(?:newsapi\.org|gnews\.io|newsdata\.io)/,
    /https?:\/\/ip-api\.com/,
    /https:\/\/(?:api|tilecache)\.rainviewer\.com/,
    /https:\/\/www\.submarinecablemap\.com\/api/,
    /https:\/\/api\.inaturalist\.org/,
    /https:\/\/api\.waqi\.info/,
    /https:\/\/(?:api|air-quality-api)\.open-meteo\.com/,
    /api\.cloudflare\.com\/client\/v4\/radar/,
    /https:\/\/broadcastify\.cdnstream1\.com/,
    /broadcastify\.com\/webPlayer/
  ];
  const files = walk(path.join(ROOT, 'js')).concat(walk(FN), [path.join(ROOT, 'index.html'), path.join(ROOT, 'electron', 'server.js')]);
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    for (const rx of banned) assert.ok(!rx.test(src), path.relative(ROOT, f) + ' still references ' + rx);
  }
});

test('sources page credits the new sources and drops the removed ones', () => {
  const S = read('sources.html');
  for (const s of ['OpenStreetMap', 'GBIF.org', 'IP2Location LITE', 'NOAA/NWS', 'CC BY 4.0', 'Planespotters.net', 'broadcastify.com']) assert.ok(S.includes(s), 'sources.html should mention ' + s);
  for (const s of ['TeleGeography', 'iNaturalist</a>', 'World Air Quality Index', 'open-meteo.com', 'OpenSky', 'adsb.fi', 'NewsAPI', 'GNews', 'NewsData', 'ip-api']) assert.ok(!S.includes(s), 'sources.html still lists ' + s);
});

// ── undersea cables ──
test('osm-cables: query selects undersea telecom ways, optional bbox, never power cables', () => {
  const C = fresh(path.join(ROOT, 'js', 'osm-cables.js'));
  const q = C.query([10, -20, 20, -10]);
  assert.match(q, /^\[out:json\]\[timeout:25\]\[bbox:10\.000,-20\.000,20\.000,-10\.000\];/);
  assert.match(q, /way\["communication"="line"\]\["submarine"="yes"\]/);
  assert.match(q, /way\["seamark:type"="cable_submarine"\]\[!"power"\]/);
  assert.match(q, /out tags geom;$/);
  assert.ok(!/\[bbox:/.test(C.query(null)), 'planet query has no bbox');
  assert.match(C.CREDIT, /OpenStreetMap contributors/);
});
test('osm-cables: cable ends are the ends no other cable way joins; bad points dropped', () => {
  const C = fresh(path.join(ROOT, 'js', 'osm-cables.js'));
  const g = C.toGeo({ elements: [
    { type: 'way', id: 1, tags: { name: 'TAT-X', operator: 'Op' }, geometry: [{ lat: 0, lon: 0 }, { lat: 1, lon: 1 }] },
    { type: 'way', id: 2, tags: {}, geometry: [{ lat: 1, lon: 1 }, { lat: 'x', lon: 9 }, { lat: 2, lon: 3 }] },
    { type: 'way', id: 3, tags: { name: 'short' }, geometry: [{ lat: 5, lon: 5 }] },
    { type: 'node', id: 4, lat: 1, lon: 1 }
  ] });
  assert.equal(g.features.length, 2);
  assert.equal(g.license, 'ODbL-1.0');
  assert.deepEqual(g.features[1].geometry.coordinates, [[1, 1], [3, 2]]);
  assert.deepEqual(g.landings.map(l => l.slice(0, 2)).sort(), [[0, 0], [3, 2]]);
});
test('cables and cable ends read OpenStreetMap through osm-cables.js, loaded on every page view', () => {
  const AIR = read('js/modules/layers-air.js');
  assert.match(AIR, /window\.BDOC_OsmCables\.load\(V\)/);
  assert.match(HTML, /async function loadCableLandings\(\) \{[\s\S]{0,400}window\.BDOC_OsmCables\.load\(V\)/);
  // p212 widened: osm-cables.js moved to ?v=p212 (for=cable on its Overpass call).
  assert.ok(/<script[^>]*src="js\/osm-cables\.js\?v=p21[02]"><\/script>/.test(HTML));
  assert.ok(/'\/js\/osm-cables\.js\?v=p21[02]',/.test(SW));
  assert.ok(fs.existsSync(path.join(ROOT, 'tools', 'osm-cables', 'build-osm-cables.js')));
});

// ── GBIF ──
test('proxy-hazardbio asks GBIF for CC0 and CC BY 4.0 only, and drops non-open records and photos', async () => {
  const saved = global.fetch; let url = '';
  global.fetch = async (u) => { url = String(u); return resp(200, JSON.stringify({ count: 3, results: [
    { key: 1, decimalLatitude: 33.7, decimalLongitude: -84.3, species: 'Amblyomma americanum', eventDate: '2026-05-23T19:30:50', license: 'http://creativecommons.org/publicdomain/zero/1.0/legalcode', rightsHolder: 'A. Observer', datasetName: 'iNaturalist research-grade observations', references: 'https://www.inaturalist.org/observations/1',
      media: [{ identifier: 'https://inaturalist-open-data.s3.amazonaws.com/photos/9/original.jpg', license: 'https://creativecommons.org/licenses/by-nc/4.0/', rightsHolder: 'A. Observer' }] },
    { key: 2, decimalLatitude: 34.7, decimalLongitude: -85.3, species: 'Ixodes scapularis', license: 'http://creativecommons.org/licenses/by/4.0/legalcode', recordedBy: 'B. Observer',
      media: [{ identifier: 'https://inaturalist-open-data.s3.amazonaws.com/photos/10/original.jpg', license: 'https://creativecommons.org/licenses/by/4.0/', rightsHolder: 'B. Observer' }] },
    { key: 3, decimalLatitude: 34, decimalLongitude: -84, species: 'Dermacentor variabilis', license: 'http://creativecommons.org/licenses/by-nc/4.0/legalcode' }
  ] })); };
  try {
    const h = fresh(path.join(FN, 'proxy-hazardbio.js')).inner; // p212: inside the paywall wrap
    const r = await h({ httpMethod: 'GET', queryStringParameters: { category: 'ticks', nelat: '35', nelng: '-80', swlat: '30', swlng: '-86' } });
    assert.equal(r.statusCode, 200);
    assert.match(url, /^https:\/\/api\.gbif\.org\/v1\/occurrence\/search\?/);
    assert.match(url, /license=CC0_1_0&license=CC_BY_4_0/);
    assert.match(url, /scientificName=Ixodida/);
    assert.match(url, /decimalLatitude=30\.000%2C35\.000/);
    const j = JSON.parse(r.body);
    assert.deepEqual(j.data.map(d => d.id), [1, 2], 'the CC BY-NC record is dropped');
    assert.equal(j.data[0].photo, null, 'a CC BY-NC photo on a CC0 record is not passed on');
    assert.equal(j.data[0].license, 'CC0');
    assert.equal(j.data[1].photo, 'https://inaturalist-open-data.s3.amazonaws.com/photos/10/medium.jpg');
    assert.equal(j.data[1].by, 'B. Observer');
    assert.equal(j.data[1].photo_license, 'CC BY 4.0');
  } finally { global.fetch = saved; }
});
test('proxy-hazardbio plants mode turns lat/lng/radius into a box', async () => {
  const saved = global.fetch; let url = '';
  global.fetch = async (u) => { url = String(u); return resp(200, '{"count":0,"results":[]}'); };
  try {
    const h = fresh(path.join(FN, 'proxy-hazardbio.js')).inner; // p212: inside the paywall wrap
    const r = await h({ httpMethod: 'GET', queryStringParameters: { category: 'plants', lat: '33.75', lng: '-84.39', radius: '15' } });
    assert.equal(r.statusCode, 200);
    assert.match(url, /scientificName=Plantae/);
    assert.match(url, /decimalLatitude=33\.6\d\d%2C33\.8\d\d/);
    const bad = await h({ httpMethod: 'GET', queryStringParameters: { category: 'plants' } });
    assert.equal(bad.statusCode, 400);
  } finally { global.fetch = saved; }
});

// ── ip geolocation ──
test('ipgeo: country-level lookup from the built IP2Location table, credit line exported', () => {
  const G = fresh(path.join(FN, '_lib', 'ipgeo.js'));
  // ranges: 0.0.0.0 -> US, 1.0.0.0 -> unassigned, 2.0.0.0 -> FR
  G._setData({ s: ['0', (16777216).toString(36), (16777216).toString(36)].join(','), c: 'US--FR' });
  assert.equal(G.ready(), true);
  assert.equal(G.lookup('0.1.2.3').country_code, 'US');
  assert.equal(G.lookup('1.2.3.4'), null);
  const fr = G.lookup('2.2.2.2');
  assert.equal(fr.country_code, 'FR'); assert.equal(fr.precision, 'country');
  assert.ok(Number.isFinite(fr.lat) && Number.isFinite(fr.lon));
  assert.match(G.ATTRIBUTION, /IP2Location LITE data available from https:\/\/lite\.ip2location\.com/);
  G._reset();
});

// ── off switches and link-outs ──
test('air quality uses no non-commercial source and AOI Watch has no weather row', async () => {
  // p221: the layer is back on US EPA AirNow (proxy-wx); WAQI and the Open-Meteo free API stay out
  const aq = HTML.slice(HTML.indexOf('async function loadAirQuality(){'), HTML.indexOf('// [Phase 2 Turn 9] loadConflicts'));
  assert.match(aq, /BDOCWx\.aqi\.load\(\)/);
  assert.ok(!/waqi|aqicn|open-meteo/i.test(aq.replace(/\/\/[^\n]*/g, '')), 'no WAQI or Open-Meteo call');
  assert.ok(!/functions\/proxy-waqi/.test(HTML), 'no call to the deleted WAQI proxy');
  assert.ok(!/id: 'wx'/.test(read('js/modules/aoi-watch.js')) && !/poll_wx/.test(read('js/modules/aoi-watch.js')));
  const saved = global.fetch; let n = 0; global.fetch = async () => { n++; return resp(200, '{}'); };
  try {
    const w = fresh(path.join(FN, 'proxy-watch.js'));
    const r = await w.inner({ httpMethod: 'GET', queryStringParameters: { source: 'meteo' }, headers: {} }); // p212: inside the paywall wrap
    assert.equal(r.statusCode, 400); assert.equal(n, 0);
  } finally { global.fetch = saved; }
});
test('Internet Health shows only embedded Cloudflare Radar charts from radar.cloudflare.com, credited CC BY 4.0', () => {
  const J = JSON.parse(read('cf-radar-embeds.json'));
  assert.ok(Array.isArray(J.charts));
  for (const c of J.charts) assert.match(c.src, /^https:\/\/radar\.cloudflare\.com\//);
  assert.match(HTML, /\/\^https:\\\/\\\/radar\\\.cloudflare\\\.com\\\//);
  assert.match(HTML, /Charts \\u00A9 Cloudflare, Inc\. \(Cloudflare Radar\), CC BY 4\.0/);
  assert.match(read('netlify.toml'), /frame-src 'self' https:\/\/radar\.cloudflare\.com /);
});
test('scanner pins open broadcastify.com; no audio element or player iframe', () => {
  const fnSrc = HTML.slice(HTML.indexOf('function bdocPlayScanner('), HTML.indexOf('// Phase 5C (2026-05-04): Changelog popup'));
  assert.match(fnSrc, /window\.open\(listenUrl,'_blank','noopener,noreferrer'\)/);
  assert.ok(!/<audio|<iframe/.test(fnSrc));
  assert.ok(!HTML.includes('PLAY LIVE AUDIO</button>'));
});
test('aircraft photos: free Tools panel only, photographer credited, thumbnail links to Planespotters, no nofollow', () => {
  const P = read('js/aircraft-photo.js'), AIR = read('js/modules/layers-air.js');
  assert.ok(!AIR.includes('api.planespotters.net'), 'the paid air layer no longer fetches photos');
  assert.match(AIR, /bdocAcPhoto\(/);
  assert.match(P, /<a href="' \+ escH\(p\.link\) \+ '" target="_blank" rel="noopener" style="display:block">/);
  assert.ok(!/rel="[^"]*nofollow/.test(P), 'the photo link must not carry rel=nofollow');
  assert.match(P, /(?:©|\\u00A9) ' \+ escH\(p\.by/);
  assert.match(HTML, /onclick="if\(window\.bdocAcPhoto\)bdocAcPhoto\(''\);closeMenus\(\)"[^>]*><span>(?:📷 |<span class="ic ic-camera" aria-hidden="true"><\/span>)Aircraft Photo<\/span>/);
  assert.ok(HTML.includes('<script defer src="js/aircraft-photo.js?v=p210"></script>') && SW.includes("'/js/aircraft-photo.js?v=p210',"));
  assert.ok(!/canAccess|BDOC_Auth/.test(P), 'the photo panel is never tier-gated');
});
test('Google 3D Photo off and hidden; map credit bar visible; Esri and OSM credited on screen', () => {
  const CI = read('js/cesium-init.js');
  assert.match(CI, /const GOOGLE3D_ENABLED=false;/);
  assert.match(CI, /if\(!GOOGLE3D_ENABLED\)\{af\(/);
  assert.match(HTML, /<button class="bm-btn" id="btnGoogle3d" hidden /);
  assert.ok(!/creditContainer:document\.createElement/.test(CI));
  // p226: the fixed Esri/OSM line went with Esri's keyless basemaps; the credit now names the map in use
  // (BDOCBasemap.setCredit, checked in tests/release-p226.test.js).
  assert.match(CI, /new Cesium\.Credit\('Powered by <a href="https:\/\/www\.esri\.com\/"[^']*OpenStreetMap contributors<\/a>',true\)|_BM\.setCredit\(Cesium,V,'base',_BM\.CREDIT\.nasa\)/);
  assert.match(CSS, /\.cesium-viewer-bottom\{display:block!important;/);
  assert.ok(!/\.cesium-viewer-bottom,[^{]*\{display:none/.test(CSS), 'credits are not hidden');
  assert.match(HTML, /id="navCredit"[^>]*>Routes: <a href="https:\/\/project-osrm\.org\/"/);
});
test('config no longer hands out a Google Maps key', async () => {
  process.env.GOOGLE_MAPS_API_KEY = 'AIza-test-should-not-leak';
  try {
    const r = await fresh(path.join(FN, 'config.js')).handler({});
    assert.ok(!r.body.includes('AIza-test-should-not-leak'));
    assert.ok(!('google_maps_api_key' in JSON.parse(r.body)));
  } finally { delete process.env.GOOGLE_MAPS_API_KEY; }
});

// ── release bookkeeping ──
test('SW bdoc-v199 for p210, with v198 kept as a (prev) line', () => {
  assert.match(SW, /^(?:\/\/ \(prev\) )?const SW_VERSION = 'bdoc-v199';  \/\/ p210:[^\n]*\n\/\/ \(prev\) const SW_VERSION = 'bdoc-v198';  \/\/ p209:/m);
  assert.equal((SW.match(/^const SW_VERSION = /gm) || []).length, 1);
});
test('every changed script and the stylesheet moved to a new ?v= in the page and the precache', () => {
  // p211: later releases move these on; p210 or later, and the same in the page and the precache
  const lz = /_version:\s*'([^']+)'/.exec(HTML)[1];
  assert.match(lz, /^p2(?:1\d|[2-9]\d)$/);
  const mods = [...SW.matchAll(/'\/js\/modules\/[^'?]+\?v=([^']+)'/g)].map(m => m[1]);
  assert.ok(mods.length > 5 && mods.every(v => v === lz));
  for (const f of ['js/data.js', 'js/kitsune-ai.js', 'js/bdoc-layer-meter.js', 'js/cesium-init.js', 'css/bdoc.css']) {
    const esc = f.replace(/[.\/]/g, ch => '\\' + ch);
    const re = f.endsWith('.css') ? new RegExp('href="' + esc + '\\?v=(p2(?:1\\d|[2-9]\\d))"') : new RegExp('<script[^>]*src="' + esc + '\\?v=(p2(?:1\\d|[2-9]\\d))"></script>');
    const m = re.exec(HTML);
    assert.ok(m, f + ' ?v=p210 or later in the page');
    assert.ok(SW.includes(`'/${f}?v=${m[1]}',`), f + ' same ?v= in the precache');
  }
});
test('changelog entry and build pill p210', () => {
  assert.match(HTML, /\{ver:'p210 \(2026-11-27\) — DATA SOURCES CLEANED UP FOR A PAID APP',items:\[/);
  assert.match(HTML, />BUILD p2\d\d<\/span>/);  // p211: a later build moves the pill on
});
