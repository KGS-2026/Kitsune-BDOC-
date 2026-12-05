// p226: map sources BDOC may use commercially.
//   The free Cesium ion token (non-commercial terms) and Esri's keyless server.arcgisonline.com basemaps
//   are gone. js/bdoc-basemap.js picks the sources: Esri through BDOC's own ArcGIS Location Platform key
//   (ESRI_API_KEY, read from /.netlify/functions/config) or, with no key, NASA GIBS Blue Marble plus USGS
//   The National Map over the U.S.; 3D Terrain and Hillshade from AWS Terrain Tiles; borders and country
//   names from Natural Earth. Every source in use is credited on the globe.
// node --test tests/release-p226.test.js
// No network: fetch is a stub and Cesium is a small fake (the real-tile and real-Cesium checks were run
// by hand for the release and are written up in BDOC_p226_apply_notes.md).
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const HTML = read('index.html');
const SW = read('service-worker.js');
const CI = read('js/cesium-init.js');
const FILTERS = read('js/filters.js');
const SRC = read('js/bdoc-basemap.js');
const SOURCES = read('sources.html');
const METER = read('js/bdoc-layer-meter.js');
const MOD = path.join(ROOT, 'js', 'bdoc-basemap.js');
const fresh = () => { delete require.cache[require.resolve(MOD)]; return require(MOD); };
const BM = fresh();

function allJs(dir) {
  let out = [];
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) { if (f.name !== 'vendor') out = out.concat(allJs(p)); }
    else if (f.name.endsWith('.js')) out.push([path.relative(ROOT, p), fs.readFileSync(p, 'utf8')]);
  }
  return out;
}
const PAGE_FILES = [['index.html', HTML]].concat(allJs(path.join(ROOT, 'js')));

// ── 1. ion and keyless Esri are gone ─────────────────────────────────────────────────────────
test('no Cesium ion token anywhere in the page or its scripts, and the config block holds no keys', () => {
  for (const [name, text] of PAGE_FILES) {
    for (const m of text.matchAll(/eyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}/g)) {
      const payload = Buffer.from(m[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
      assert.ok(!/cesium\.com/.test(payload), name + ' still carries a Cesium ion token');
    }
  }
  assert.ok(!HTML.includes('Qra9l0L3MAmjAO6wXu7Zp3IvR6OEo_bI5hlEupju6jM'), 'the old ion token signature is gone');
  assert.match(HTML, /\n  keys:\{\},\n/);
  assert.ok(!/CFG\.keys\.cesium/.test(CI));
  assert.match(CI, /Cesium\.Ion\.defaultAccessToken='';if\(Cesium\.ArcGisMapService\)Cesium\.ArcGisMapService\.defaultAccessToken=''/);
});

test('nothing loads from Cesium ion: no ion terrain, imagery, 3D tiles or OSM Buildings calls', () => {
  const ion = /IonImageryProvider\s*[.(]|IonResource\s*\.|fromIonAssetId\s*\(|createWorldTerrain(?:Async)?\s*\(|createWorldImagery(?:Async)?\s*\(|createOsmBuildings(?:Async)?\s*\(|Terrain\.fromWorldTerrain\s*\(|assets\.ion\.cesium\.com|api\.cesium\.com/;
  for (const [name, text] of PAGE_FILES) assert.ok(!ion.test(text), name + ' still calls Cesium ion: ' + (text.match(ion) || [''])[0]);
  assert.ok(!/toggleIon2521176|btnIon2521176/.test(HTML + CI), 'the ion asset 2521176 button and loader are gone');
  assert.match(HTML, /<button class="bm-btn" id="btn3d" hidden /);
  assert.match(CI, /var toggle3DBuildings=async function toggle3DBuildings\(\)\{[^}]*commercial 3D map licence/);
});

test("no keyless Esri basemap URLs (server/services.arcgisonline.com) are fetched anywhere", () => {
  for (const [name, text] of PAGE_FILES) {
    assert.ok(!/https?:\/\/(?:server|services|tile)\.arcgisonline\.com/.test(text), name + ' still fetches a keyless Esri basemap');
    assert.ok(!/fromBasemapType\([^)]*\)(?![^;]*token)/.test(text.replace(/\{ token: state\.key \}/g, 'token')) || name.split(path.sep).join('/') === 'js/bdoc-basemap.js');
  }
  // the only Esri tiles go through BDOC's key
  assert.match(SRC, /fromBasemapType\(Cesium\.ArcGisBaseMapType\.SATELLITE, \{ token: state\.key \}\)/);
  assert.match(SRC, /const url = spec\.esri \? spec\.url \+ '\?token=' \+ encodeURIComponent\(state\.key\) : spec\.url;/);
});

// ── 2. config: the Esri key comes from Netlify env only ─────────────────────────────────────
test('config hands out esri_api_key from ESRI_API_KEY only (trimmed), empty when unset', async () => {
  const CFGFN = path.join(ROOT, 'netlify', 'functions', 'config.js');
  const run = async () => { delete require.cache[require.resolve(CFGFN)]; return JSON.parse((await require(CFGFN).handler({})).body); };
  const prev = process.env.ESRI_API_KEY;
  try {
    delete process.env.ESRI_API_KEY;
    assert.strictEqual((await run()).esri_api_key, '');
    process.env.ESRI_API_KEY = '  AAPTtestkey-0123456789_abcdef  ';
    assert.strictEqual((await run()).esri_api_key, 'AAPTtestkey-0123456789_abcdef');
  } finally { if (prev === undefined) delete process.env.ESRI_API_KEY; else process.env.ESRI_API_KEY = prev; }
  assert.ok(!/AAPT[A-Za-z0-9]{20,}/.test(read('netlify/functions/config.js')), 'no Esri key is written into the function');
  for (const [name, text] of PAGE_FILES) assert.ok(!/AAPT[A-Za-z0-9_-]{30,}/.test(text), name + ' holds an Esri key');
});

// ── 3. pure tile maths ───────────────────────────────────────────────────────────────────────
test('geographic tile rectangles follow Cesium (2 x 1 tiles at level 0, y = 0 at the north)', () => {
  assert.deepStrictEqual(BM.geoTileRect(0, 0, 0), { west: -180, east: 0, north: 90, south: -90 });
  assert.deepStrictEqual(BM.geoTileRect(1, 0, 0), { west: 0, east: 180, north: 90, south: -90 });
  const r = BM.geoTileRect(3, 1, 2);
  assert.deepStrictEqual(r, { west: -45, east: 0, north: 45, south: 0 });
});

test('terrarium decoding: (R*256 + G + B/256) - 32768', () => {
  const px = Uint8ClampedArray.from([128, 0, 0, 255, 162, 144, 0, 255, 0, 0, 0, 255, 126, 98, 128, 255]);
  const h = BM.decodeTerrarium(px);
  assert.deepStrictEqual(Array.from(h), [0, 162 * 256 + 144 - 32768, -32768, 126 * 256 + 98 + 0.5 - 32768]);
  assert.strictEqual(162 * 256 + 144 - 32768, 8848, 'the fixture pixel is Everest');
});

test('the terrarium zoom matches the heightmap spacing and drops near the poles', () => {
  assert.strictEqual(BM.pickMercZoom(14, BM.geoTileRect(24296, 5644, 14)), 13);   // Everest, level 14 -> z13
  assert.strictEqual(BM.pickMercZoom(0, BM.geoTileRect(0, 0, 0)), 0);
  const polar = BM.geoTileRect(10, 0, 6);  // touches 90 N
  const z = BM.pickMercZoom(6, polar), r = BM.mercTileRange(polar, z);
  assert.ok(z <= 5 && (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1) <= 6, 'never more than 6 tiles per heightmap');
  for (const lvl of [2, 5, 9, 12, 14]) {
    const rect = BM.geoTileRect(7, 3, lvl), zz = BM.pickMercZoom(lvl, rect), rr = BM.mercTileRange(rect, zz);
    assert.ok(zz <= BM.TERRAIN_MAX_Z && (rr.x1 - rr.x0 + 1) * (rr.y1 - rr.y0 + 1) <= 6);
  }
});

test('heights are sampled bilinearly, wrap at the antimeridian and read missing tiles as 0 m', () => {
  // A ramp: height = global pixel x at zoom 1 (512 px wide).
  const ramp = (tx) => { const t = new Float32Array(65536); for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) t[y * 256 + x] = tx * 256 + x; return t; };
  const rect = { west: -90, east: 0, north: 40, south: 0 };
  const hts = BM.sampleHeights(rect, 1, 5, (tx) => ramp(tx));
  // lon -90 -> px 128 (minus the half-pixel offset) ; lon 0 -> px 256
  assert.ok(Math.abs(hts[0] - 127.5) < 1e-3 && Math.abs(hts[4] - 255.5) < 1e-3);
  for (let j = 1; j < 5; j++) assert.ok(Math.abs(hts[j * 5] - hts[0]) < 1e-3, 'a ramp in x is flat in y');
  const across = BM.sampleHeights({ west: 179, east: -179 + 360, north: 1, south: -1 }, 1, 3, (tx) => (tx === 0 || tx === 1) ? ramp(tx) : null);
  assert.ok(across.every(v => Number.isFinite(v)));
  const empty = BM.sampleHeights(rect, 3, 4, () => null);
  assert.ok(empty.every(v => v === 0));
});

test('hillshade: flat ground is the even grey of a 45 degree sun, and every pixel is opaque', () => {
  const flat = new Float32Array(65536).fill(250);
  const px = BM.hillshadeRGBA(flat, 10, 400);
  assert.strictEqual(px.length, 256 * 256 * 4);
  assert.strictEqual(px[0], Math.round(Math.cos(Math.PI / 4) * 255));
  for (let i = 3; i < px.length; i += 4 * 997) assert.strictEqual(px[i], 255);
  // a slope facing the north-west sun (ground rising toward the south-east) is brighter than one facing away
  const facesNW = new Float32Array(65536), facesSE = new Float32Array(65536);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) { facesNW[y * 256 + x] = 1000 + (x + y) * 20; facesSE[y * 256 + x] = 12000 - (x + y) * 20; }
  assert.ok(BM.hillshadeRGBA(facesNW, 10, 400)[130 * 1024 + 520] > BM.hillshadeRGBA(facesSE, 10, 400)[130 * 1024 + 520] + 100);
  // sea floor shades as flat sea (no sunken-ocean relief over the water)
  const sea = new Float32Array(65536); for (let i = 0; i < sea.length; i++) sea[i] = -4000 - (i % 256) * 30;
  assert.strictEqual(BM.hillshadeRGBA(sea, 10, 400)[130 * 1024 + 520], px[0]);
});

// ── 4. terrain provider (fake Cesium) ────────────────────────────────────────────────────────
function fakeCesium() {
  class HeightmapTerrainData { constructor(o) { Object.assign(this, o); } }
  class Event { constructor() { this.ls = []; } addEventListener(f) { this.ls.push(f); } raiseEvent(...a) { this.ls.forEach(f => f(...a)); } }
  return {
    HeightmapTerrainData, Event,
    Credit: class { constructor(html, show) { this.html = html; this.showOnScreen = show; } },
    GeographicTilingScheme: class { constructor() { this.ellipsoid = {}; } getNumberOfXTilesAtLevel(l) { return 2 << l; } },
    TerrainProvider: { getEstimatedLevelZeroGeometricErrorForAHeightmap: () => 77067 }
  };
}
test('terrain provider: heights from the tiles, ocean drawn at sea level, last level hands off to upsampling', async () => {
  const B = fresh(), C = fakeCesium();
  const calls = [];
  const tp = B.createTerrainProvider(C, { fetchTile: async (z, x, y) => { calls.push([z, x, y]); return new Float32Array(65536).fill(x % 2 ? -3000 : 1200); } });
  assert.strictEqual(tp.bdocSource, 'aws-terrain-tiles');
  assert.match(tp.credit.html, /AWS Terrain Tiles/);
  assert.ok(tp.credit.showOnScreen);
  const td = await tp.requestTileGeometry(24296, 5644, 14);
  assert.strictEqual(td.width, 65); assert.strictEqual(td.height, 65);
  assert.strictEqual(td.childTileMask, 0, 'deepest level: Cesium upsamples below it');
  assert.ok(calls.every(c => c[0] === 13));
  const vals = new Set(Array.from(td.buffer));
  assert.ok(vals.has(1200) || vals.has(0));
  assert.ok(Array.from(td.buffer).every(v => v >= B.SEA_LEVEL_FLOOR), 'nothing below sea level');
  const mid = await tp.requestTileGeometry(5, 2, 4);
  assert.strictEqual(mid.childTileMask, 15);
  assert.strictEqual(tp.getTileDataAvailable(0, 0, 14), true);
  assert.strictEqual(tp.getTileDataAvailable(0, 0, 15), false);
  assert.ok(Math.abs(tp.getLevelMaximumGeometricError(3) - 77067 / 8) < 1e-9);
});

test('terrain provider: offline tiles give a flat globe at the top levels and a rejection below', async () => {
  const B = fresh(), C = fakeCesium();
  const tp = B.createTerrainProvider(C, { fetchTile: async () => { throw new Error('offline'); } });
  const top = await tp.requestTileGeometry(0, 0, 0);
  assert.ok(Array.from(top.buffer).every(v => v === 0));
  await assert.rejects(tp.requestTileGeometry(3, 3, 5), /offline/);
  assert.deepStrictEqual(tp.stats, { ok: 0, failed: 2, active: 0 });
});

test('terrain provider: more than 12 heightmaps at once are deferred (undefined), as Cesium expects', async () => {
  const B = fresh(), C = fakeCesium();
  let release; const gate = new Promise(r => { release = r; });
  const tp = B.createTerrainProvider(C, { fetchTile: async () => { await gate; return new Float32Array(65536); } });
  const ps = [];
  for (let i = 0; i < 12; i++) ps.push(tp.requestTileGeometry(i, 1, 6));
  assert.strictEqual(tp.requestTileGeometry(40, 1, 6), undefined);
  release(); await Promise.all(ps);
  assert.ok(tp.requestTileGeometry(40, 1, 6) instanceof Promise);
});

test('a provider that keeps failing trips the watcher once', () => {
  const C = fakeCesium(); const ev = new C.Event(); let trips = 0;
  BM.watchErrors({ errorEvent: ev }, 3, 30000, () => trips++);
  for (let i = 0; i < 10; i++) ev.raiseEvent({});
  assert.strictEqual(trips, 1);
});

// ── 5. basemap plans ─────────────────────────────────────────────────────────────────────────
const KEYED = { key: 'AAPTxxxxxxxxxxxxxxxxxxxx', styles: { labels: 'arcgis/imagery/labels', dark: 'arcgis/dark-gray', streets: 'arcgis/streets', topo: 'arcgis/topographic', outdoor: 'arcgis/outdoor' } };
test('no key: NASA Blue Marble everywhere, USGS over the U.S., nothing from Esri', () => {
  for (const name of ['satellite', 'hybrid', 'streets', 'topo', 'terrain']) {
    const p = BM.basePlan(name, null);
    assert.ok(p.layers.length >= 1, name);
    assert.ok(p.layers.every(l => !l.esri), name + ' uses Esri without a key');
    assert.strictEqual(p.layers[0].url, BM.GIBS_BMNG);
    for (const l of p.layers.slice(1)) { assert.strictEqual(l.kind, 'usgs'); assert.ok(l.url.startsWith('https://basemap.nationalmap.gov/arcgis/rest/services/USGS')); assert.ok(l.maximumLevel <= 16); }
  }
  // imagery-fix-p1: dark without a key is TRUE VECTOR — zero raster layers, land-fill entities + NE hairlines
  {
    const dp = BM.basePlan('dark', null);
    assert.strictEqual(dp.layers.length, 0, 'dark no-key carries no raster base');
    assert.strictEqual(dp.vectorFlat, true, 'dark no-key is the vector-flat style');
    assert.strictEqual(dp.isDark, true);
  }
  assert.strictEqual(BM.basePlan('terrain', null).hillshade, true);
  assert.strictEqual(BM.basePlan('nonsense', null), null);
  assert.strictEqual(BM.US_RECTS.length, 4);
});

test('with the key: World Imagery and Esri static styles, all through the key, labels where the style has them', () => {
  assert.deepStrictEqual(BM.basePlan('satellite', KEYED).layers.map(l => l.kind), ['esri-imagery']);
  const hy = BM.basePlan('hybrid', KEYED);
  assert.strictEqual(hy.labels, true);
  assert.ok(hy.layers[1].overlay && hy.layers[1].url.includes('arcgis/imagery/labels/static/tile/{z}/{y}/{x}'));
  for (const [name, style] of [['streets', 'arcgis/streets'], ['topo', 'arcgis/topographic'], ['terrain', 'arcgis/outdoor'], ['dark', 'arcgis/dark-gray']]) {
    const l = BM.basePlan(name, KEYED).layers[0];
    assert.strictEqual(l.url, BM.ESRI_STATIC + style + '/static/tile/{z}/{y}/{x}');
    assert.ok(l.esri && l.tile === 512, name);
  }
  // a key whose static styles did not answer still gets World Imagery, and the no-key maps for the rest
  const half = { key: KEYED.key, styles: {} };
  assert.strictEqual(BM.basePlan('satellite', half).layers[0].kind, 'esri-imagery');
  assert.ok(BM.basePlan('topo', half).layers.every(l => !l.esri));
});

test('mini-map: Esri dark gray with the key, NASA Blue Marble (z <= 8) without', () => {
  assert.strictEqual(BM.miniMapUrl(5, 9, 12, null), 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_NextGeneration/default/default/GoogleMapsCompatible_Level8/5/12/9.jpg');
  assert.match(BM.miniMapUrl(10, 1, 2, null), /Level8\/8\/2\/1\.jpg$/);
  assert.strictEqual(BM.miniMapUrl(5, 9, 12, KEYED), BM.ESRI_STATIC + 'arcgis/dark-gray/static/tile/5/12/9?token=' + KEYED.key);
  assert.match(HTML, /const src=window\.BDOCBasemap\?BDOCBasemap\.miniMapUrl\(z,x,y,BDOCBasemap\.esriState\(\)\)/);
});

// ── 6. reading the key at run time ───────────────────────────────────────────────────────────
function withFetch(handler, fn) {
  const prev = global.fetch;
  global.fetch = async (url) => handler(String(url));
  return Promise.resolve().then(fn).finally(() => { global.fetch = prev; });
}
const res = (status, type, body) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => type }, json: async () => body });
test('no key in the config: the page stays on the NASA/USGS map and never calls Esri', () => withFetch(url => {
  assert.ok(!/arcgis\.com/.test(url), 'Esri was called without a key');
  return res(200, 'application/json', { esri_api_key: '' });
}, async () => {
  const B = fresh();
  assert.strictEqual(await B.ready(), null);
  assert.strictEqual(B.esriState(), null);
}));

test('a key in the config: styles are probed once, the first spelling that serves a tile wins', () => withFetch(url => {
  if (url.endsWith('/.netlify/functions/config')) return res(200, 'application/json', { esri_api_key: 'AAPTabcdefghijklmnopqrstuvwxyz0123' });
  assert.ok(url.startsWith(BM.ESRI_STATIC) && url.includes('?token=AAPTabcdefghijklmnopqrstuvwxyz0123'));
  if (url.includes('arcgis/imagery/labels/')) return res(404, 'application/json');
  return res(200, 'image/png');
}, async () => {
  const B = fresh();
  const st = await B.ready();
  assert.strictEqual(st.key, 'AAPTabcdefghijklmnopqrstuvwxyz0123');
  assert.deepStrictEqual(st.styles, { labels: 'arcgis/imagery-labels', dark: 'arcgis/dark-gray', streets: 'arcgis/streets', topo: 'arcgis/topographic', outdoor: 'arcgis/outdoor' });
  B.markEsriFailed();
  assert.strictEqual(B.esriState(), null, 'after repeated tile failures the visit drops back to the no-key map');
}));

test('a malformed key or a dead config endpoint falls back quietly', async () => {
  await withFetch(() => res(200, 'application/json', { esri_api_key: 'short' }), async () => assert.strictEqual(await fresh().ready(), null));
  await withFetch(() => { throw new Error('offline'); }, async () => assert.strictEqual(await fresh().ready(), null));
});

// ── 7. wiring in the page ────────────────────────────────────────────────────────────────────
test('bdoc-basemap.js loads before cesium-init.js, and the precache lists them (both bumped to p233 by the imagery-fix pass; the untouched duo stays p226)', () => {
  const a = HTML.indexOf('<script defer src="js/bdoc-basemap.js?v=p233"></script>'), b = HTML.indexOf('<script defer src="js/cesium-init.js?v=p233"></script>');
  assert.ok(a > 0 && b > a);
  for (const f of ["'/js/bdoc-basemap.js?v=p233',", "'/js/cesium-init.js?v=p233',", "'/js/filters.js?v=p226',", "'/js/bdoc-layer-meter.js?v=p226',", "'/data/borders-ne50m.json?v=p226',"]) assert.ok(SW.includes(f), f);
  assert.ok(HTML.includes('<script defer src="js/filters.js?v=p226"></script>') && HTML.includes('<script defer src="js/bdoc-layer-meter.js?v=p226"></script>'));
});

test('globe start-up: NASA base layer, NASA credit, Esri upgrade once the config answers', () => {
  assert.match(CI, /baseLayer:new Cesium\.ImageryLayer\(new Cesium\.UrlTemplateImageryProvider\(\{url:_BM\?_BM\.GIBS_BMNG:'https:\/\/gibs\.earthdata\.nasa\.gov\//);
  assert.match(CI, /_BM\.setCredit\(Cesium,V,'base',_BM\.CREDIT\.nasa\)/);
  assert.match(CI, /BDOCBasemap\.ready\(\)\.then\(/);
  assert.match(CI, /_bordersLayer=_labelsLayer|_labelsLayer=_BM\.createBorders\(Cesium,V\)/);
  assert.match(CI, /BDOCBasemap\.createTerrainProvider\(Cesium\)/);
  assert.match(CI, /watchErrors\(tp,8,30000,/);
});

test('labels overlay, hillshade and NVG night lights use the module (no Esri reference or hillshade services)', () => {
  assert.match(HTML, /async function toggleLabelsOverlay\(on\)\{[\s\S]{0,400}BDOCBasemap\.createLabelsOverlay\(Cesium,V\)/);
  assert.match(HTML, /function toggleHillshade\(on\)\{[\s\S]{0,300}BDOCBasemap\.createHillshadeProvider\(Cesium\)/);
  assert.match(FILTERS, /await window\.BDOCBasemap\.createNightProvider\(Cesium\)/);
  assert.ok(!/IonImageryProvider|3812\)/.test(FILTERS));
});

test('service worker: Esri tile hosts pass straight through (key never in Cache Storage); AWS terrain is tile-cached', () => {
  const at = SW.indexOf('if (ESRI_TILE_HOSTS.includes(url.hostname)) return;');
  assert.ok(at > 0 && at < SW.indexOf('event.respondWith('), 'the bare return comes before any cache strategy');
  for (const h of ['ibasemaps-api.arcgis.com', 'static-map-tiles-api.arcgis.com']) assert.ok(SW.includes("'" + h + "'"));
  assert.match(SW, /url\.pathname\.startsWith\('\/elevation-tiles-prod\/terrarium\/'\)/);
});

test('layer meter: base map tiles count as "Map and app", not against the ArcGIS data layers', () => {
  const sb = {
    console, performance: { timeOrigin: 0, now: () => 1000, addEventListener() {}, setResourceTimingBufferSize() {}, clearResourceTimings() {} },
    PerformanceObserver: class { observe() {} }, setInterval: () => 0, setTimeout: () => 0,
    document: { readyState: 'complete', querySelector: () => null, getElementById: () => null, addEventListener() {}, contains: () => false, hidden: false },
    layers: {}, Set, Array, Object, Math, String, RegExp, JSON
  };
  sb.window = sb; vm.createContext(sb); vm.runInContext(METER, sb);
  const { attribute, OTHER } = sb.BDOCLayerMeter._test;
  const on = { gridinfra: true, volcanoes: true };
  for (const u of ['https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/3/2/1?token=x',
    'https://static-map-tiles-api.arcgis.com/arcgis/rest/services/static-basemap-tiles-service/v1/arcgis/streets/static/tile/3/2/1?token=x',
    'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/9/1/2.png',
    'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/8/96/70']) {
    assert.deepStrictEqual(JSON.parse(JSON.stringify(attribute(u, on))), [[OTHER, 1]], u);
  }
  assert.deepStrictEqual(JSON.parse(JSON.stringify(attribute('https://services9.arcgis.com/x/arcgis/rest/services/Monitored_Global_USGS_Volcanos/FeatureServer/0/query', on))), [['volcanoes', 0.5], ['gridinfra', 0.5]]);
});

// ── 8. credits ───────────────────────────────────────────────────────────────────────────────
test('every source in use has an on-screen credit, and the sources page carries the full terrain list', () => {
  assert.match(BM.CREDIT.esriImagery, /^Powered by <a href="https:\/\/www\.esri\.com\/"[^>]*>Esri<\/a> · Imagery: Esri, Maxar, Earthstar Geographics, and the GIS User Community$/);
  assert.match(BM.CREDIT.esriVector, /OpenStreetMap contributors/);
  assert.match(BM.CREDIT.nasa, /NASA GIBS/);
  assert.match(BM.CREDIT.usgs, /USGS The National Map/);
  assert.match(BM.CREDIT.terrain, /USGS 3DEP, SRTM and GMTED2010, NOAA ETOPO1, Copernicus EU-DEM .*\/sources\.html#terrain.*AWS Terrain Tiles/);
  assert.match(BM.CREDIT.borders, /Natural Earth/);
  const row = SOURCES.slice(SOURCES.indexOf('<tr id="terrain">'), SOURCES.indexOf('</tr>', SOURCES.indexOf('<tr id="terrain">')));
  for (const s of ['ArcticDEM', 'Geoscience Australia', 'Österreich', 'Open Government Licence – Canada', 'EU-DEM', 'ETOPO1', 'INEGI', 'Land Information New Zealand', 'Kartverket', 'Environment Agency', '3DEP (formerly NED) and global GMTED2010 and SRTM']) assert.ok(row.includes(s), s);
  assert.match(SOURCES, /ArcGIS Location Platform/);
  assert.match(SOURCES, /USGS The National Map/);
  assert.match(SOURCES, /Natural Earth/);
  assert.ok(!/opentopomap\.org|carto\.com/.test(SOURCES), 'unused basemaps are no longer listed');
});

test('Natural Earth borders file: country lines, state lines and country names, public domain note', () => {
  const d = JSON.parse(read('data/borders-ne50m.json'));
  assert.match(d._about, /Natural Earth/);
  assert.ok(d.c.length > 300 && d.s.length > 300 && d.l.length > 200);
  for (const line of d.c.concat(d.s)) {
    assert.ok(line.length >= 4 && line.length % 2 === 0);
    for (let i = 0; i < line.length; i += 2) assert.ok(Math.abs(line[i]) <= 180 && Math.abs(line[i + 1]) <= 90);
  }
  assert.ok(d.l.some(l => /United States/.test(l[2])) && d.l.every(l => typeof l[2] === 'string' && Number.isFinite(l[3])));
});

// ── 9. release bookkeeping ───────────────────────────────────────────────────────────────────
test('versions: SW bdoc-v211 shipped with v210 kept as prev, pill p226+, changelog p226 first', () => {
  assert.equal((SW.match(/^const SW_VERSION = /gm) || []).length, 1);
  // p227 took the current slot (v212/p227); p226's v211 and its v210 prev line must still be recorded.
  assert.match(SW, /const SW_VERSION = 'bdoc-v211';  \/\/ p226:/);
  assert.match(SW, /\/\/ \(prev\) const SW_VERSION = 'bdoc-v210';  \/\/ p225:/);
  assert.match(HTML, /id="bdocBuildPill"[^>]*>BUILD p2(2[6-9]|[3-9]\d)<\/span>/);
  const c26 = HTML.indexOf("{ver:'p226 (2026-12-01) — "), c25 = HTML.indexOf("{ver:'p225 ");
  assert.ok(c26 > 0 && c26 < c25, 'p226 entry first');
  const entry = HTML.slice(c26, HTML.indexOf(']}', c26));
  const items = entry.split('\n').slice(1).filter(l => l.startsWith("    '"));
  assert.ok(items.length >= 3 && items.length <= 9);
  for (const it of items) assert.match(it.trim(), /^'[^'\\]+',?$/);
});
