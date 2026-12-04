// p211: three free open-data layers (SPC Day 1 outlook, Safecast radiation, UCDP events),
// ThreatFox and C2IntelFeeds out of the IOC layer, OpenFEMA disclaimer. Runs the shipped
// handlers and the layer module with fetch and Cesium stubbed (no network, no browser).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const HTML = read('index.html');
const SW = read('service-worker.js');
const SOURCES = read('sources.html');
const AUTH = read('js/auth.js');
const METER = read('js/bdoc-layer-meter.js');
const MOD = read('js/modules/layers-open.js');
const CYBER = read('netlify/functions/proxy-cyber.js');
const resp = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => JSON.parse(body), text: async () => body });
const code = src => src.replace(/\/\/[^\n]*/g, ''); // strip line comments

// ── IOC layer: non-commercial feeds out ──
test('proxy-cyber calls neither ThreatFox nor C2IntelFeeds (non-commercial terms)', () => {
  const c = code(CYBER);
  assert.ok(!/threatfox-api\.abuse\.ch/.test(c));
  assert.ok(!/C2IntelFeeds/.test(c));
  assert.ok(!/ABUSECH_AUTH_KEY|THREATFOX_AUTH_KEY/.test(c), 'no ThreatFox key read');
  assert.match(c, /const legs = \{ feodo: fetchFeodo, et: fetchEmergingThreats \};/);
});
test('the page no longer names ThreatFox or C2IntelFeeds for the IOC layer', () => {
  assert.ok(HTML.includes('<span class="ly-n">☠ Botnet C2 + ET IOC Feed</span>'));
  assert.ok(!/ThreatFox \+ ET IOC Feed|threatfox:'ThreatFox|c2intel:'C2IntelFeeds|ABUSECH_AUTH_KEY/.test(HTML));
  assert.ok(SOURCES.includes('abuse.ch Feodo Tracker and SSLBL (CC0)'));
  assert.ok(!/ThreatFox/.test(SOURCES));
});

// ── credits ──
test('sources page carries the OpenFEMA disclaimer word for word, and credits SPC, Safecast and UCDP', () => {
  assert.ok(SOURCES.includes("This product uses the Federal Emergency Management Agency's OpenFEMA API, but is not endorsed by FEMA."));
  assert.ok(SOURCES.includes('href="https://www.spc.noaa.gov/">NOAA Storm Prediction Center</a>'));
  assert.ok(SOURCES.includes('href="https://safecast.org/">Safecast</a>') && /Safecast data, CC0/.test(SOURCES));
  assert.ok(/Uppsala Conflict Data Program \(UCDP\)<\/a>/.test(SOURCES) && /Sundberg and Melander 2013/.test(SOURCES) && /CC BY 4\.0/.test(SOURCES));
});

// ── proxy-feed entries ──
test('proxy-feed: SPC and Safecast entries are keyless, and an upstream error is never cached', async () => {
  const saved = global.fetch;
  const urls = [];
  global.fetch = async (u) => { urls.push(String(u)); return String(u).includes('safecast') ? resp(500, '{"error":"x"}') : resp(200, '{"type":"FeatureCollection","features":[]}'); };
  try {
    delete require.cache[require.resolve('../netlify/functions/proxy-feed.js')];
    const h = require('../netlify/functions/proxy-feed.js').inner; // p212: inside the paywall wrap
    const a = await h({ httpMethod: 'GET', queryStringParameters: { feed: 'spc-day1-cat' } });
    assert.strictEqual(a.statusCode, 200);
    assert.match(a.headers['Cache-Control'], /public, max-age=900/);
    assert.strictEqual(urls[0], 'https://www.spc.noaa.gov/products/outlook/day1otlk_cat.lyr.geojson');
    const t = await h({ httpMethod: 'GET', queryStringParameters: { feed: 'spc-day1-torn' } });
    assert.strictEqual(t.statusCode, 200);
    const b = await h({ httpMethod: 'GET', queryStringParameters: { feed: 'safecast', latitude: '33.7', longitude: '-84.4', distance: '50000', captured_after: '2026-01-01', per_page: '500', evil: 'x' } });
    assert.strictEqual(b.statusCode, 500);
    assert.strictEqual(b.headers['Cache-Control'], 'no-store');
    const u = new URL(urls[2]);
    assert.strictEqual(u.origin + u.pathname, 'https://api.safecast.org/measurements.json');
    assert.strictEqual(u.searchParams.get('distance'), '50000');
    assert.strictEqual(u.searchParams.get('evil'), null, 'only allowlisted params pass');
  } finally { global.fetch = saved; }
});

// ── proxy-ucdp ──
function loadUcdp() {
  delete require.cache[require.resolve('../netlify/functions/proxy-ucdp.js')];
  return require('../netlify/functions/proxy-ucdp.js').inner; // p212: inside the paywall wrap
}
test('proxy-ucdp: no token or version → 503 not_configured, no upstream call', async () => {
  const saved = global.fetch; delete process.env.UCDP_TOKEN; delete process.env.UCDP_VERSION;
  global.fetch = async () => { throw new Error('must not call UCDP without a token'); };
  try {
    const r = await loadUcdp()({ httpMethod: 'GET', queryStringParameters: {} });
    assert.strictEqual(r.statusCode, 503);
    const j = JSON.parse(r.body);
    assert.strictEqual(j.status, 'not_configured');
    assert.deepStrictEqual(j.missing, ['UCDP_TOKEN', 'UCDP_VERSION']);
    assert.strictEqual(r.headers['Cache-Control'], 'no-store');
  } finally { global.fetch = saved; }
});
test('proxy-ucdp: sends the token as a header, pages, trims, dedupes, never echoes the token', async () => {
  const saved = global.fetch;
  process.env.UCDP_TOKEN = 'tok-test-123'; process.env.UCDP_VERSION = '26.0.10';
  const calls = [];
  const ev = (id, extra) => Object.assign({ id, latitude: 48.5, longitude: 37.9, date_start: '2026-10-02 00:00:00.000', date_end: '2026-10-02 00:00:00.000', type_of_violence: 1, best: 4, low: 3, high: 6, side_a: 'Government of Russia (Soviet Union)', side_b: 'Government of Ukraine', country: 'Ukraine', where_coordinates: 'Bakhmut town', source_article: 'Reuters 2026-10-03' }, extra || {});
  global.fetch = async (u, o) => {
    calls.push({ u: String(u), h: o.headers });
    const page = Number(new URL(String(u)).searchParams.get('page'));
    if (page === 0) return resp(200, JSON.stringify({ TotalCount: 2500, TotalPages: 3, Result: [ev(1), ev(2), ev(3, { latitude: 'x' })] }));
    if (page === 1) return resp(200, JSON.stringify({ Result: [ev(2), ev(4, { type_of_violence: 3 })] }));
    return resp(500, '');
  };
  try {
    const r = await loadUcdp()({ httpMethod: 'GET', queryStringParameters: { days: '9999' } });
    assert.strictEqual(r.statusCode, 200);
    assert.ok(!r.body.includes('tok-test-123'), 'token never in the response');
    const j = JSON.parse(r.body);
    assert.strictEqual(calls.length, 3, 'first page plus two more (max 3)');
    assert.strictEqual(calls[0].h['x-ucdp-access-token'], 'tok-test-123');
    const u = new URL(calls[0].u);
    assert.strictEqual(u.origin + u.pathname, 'https://ucdpapi.pcr.uu.se/api/gedevents/26.0.10');
    assert.strictEqual(u.searchParams.get('pagesize'), '1000');
    const since = new Date(u.searchParams.get('StartDate') + 'T00:00:00Z');
    const days = Math.round((Date.now() - since.getTime()) / 86400000);
    assert.ok(days >= 729 && days <= 731, 'days clamped to 730, got ' + days);
    assert.deepStrictEqual(j.events.map(e => e.id), ['1', '2', '4'], 'bad coordinate dropped, duplicate dropped, failed page skipped');
    assert.strictEqual(j.events[0].date, '2026-10-02');
    assert.strictEqual(j.events[0].type, 'State-based');
    assert.strictEqual(j.events[2].type, 'One-sided');
    assert.strictEqual(j.total, 2500);
    assert.strictEqual(j.truncated, true);
    assert.match(j.credit, /Candidate Events Dataset, version 26\.0\.10.*CC BY 4\.0/);
    assert.match(r.headers['Cache-Control'], /public, max-age=21600/);
  } finally { global.fetch = saved; delete process.env.UCDP_TOKEN; delete process.env.UCDP_VERSION; }
});
test('proxy-ucdp: a refused token → 503 key_rejected; yearly GED version gets the GED credit', async () => {
  const saved = global.fetch;
  process.env.UCDP_TOKEN = 't'; process.env.UCDP_VERSION = '25.1';
  try {
    global.fetch = async () => resp(401, '');
    let r = await loadUcdp()({ httpMethod: 'GET', queryStringParameters: {} });
    assert.strictEqual(r.statusCode, 503);
    assert.strictEqual(JSON.parse(r.body).status, 'key_rejected');
    global.fetch = async () => resp(200, JSON.stringify({ TotalCount: 1, TotalPages: 1, Result: [{ id: 9, latitude: 1, longitude: 2, type_of_violence: 2, best: 0 }] }));
    r = await loadUcdp()({ httpMethod: 'GET', queryStringParameters: {} });
    assert.match(JSON.parse(r.body).credit, /Georeferenced Event Dataset \(GED\), version 25\.1/);
  } finally { global.fetch = saved; delete process.env.UCDP_TOKEN; delete process.env.UCDP_VERSION; }
});

// ── layer module, run against a fake Cesium ──
function sandbox(fetchImpl, height) {
  const added = []; const toasts = [];
  class PolygonHierarchy { constructor(p, h) { this.positions = p; this.holes = h || []; } }
  const color = c => ({ css: c, withAlpha(a) { return { css: c, a }; } });
  const sb = {
    console: { warn() {}, log() {} },
    Cesium: {
      Color: { fromCssColorString: color, BLACK: color('#000') },
      Cartesian3: { fromDegrees: (lo, la) => ({ lo, la }), fromDegreesArray: a => a.slice() },
      PolygonHierarchy, NearFarScalar: function () {},
      Math: { toDegrees: r => r * 180 / Math.PI }
    },
    V: {
      entities: { add: e => { added.push(e); return e; }, remove() {} },
      scene: { globe: { ellipsoid: {} } },
      camera: {
        positionCartographic: { height: height || 200000 },
        computeViewRectangle: () => ({ north: 34.2 * Math.PI / 180, south: 33.4 * Math.PI / 180, west: -84.8 * Math.PI / 180, east: -84.0 * Math.PI / 180 }),
        moveEnd: { addEventListener() { return () => {}; } }
      }
    },
    layers: { spcoutlook: true, radiation: true, ucdp: true },
    esc: s => String(s == null ? '' : s).replace(/[<>&"']/g, ''),
    af: (c, m) => toasts.push(m), us() {}, EventLog: { add() {} },
    fetch: fetchImpl, AbortSignal: { timeout: () => undefined },
    setTimeout, clearTimeout, Date, Math, Number, String, JSON, Array, Object, Set, RegExp, isFinite
  };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext('var spcEnts=[],radEnts=[],ucdpEnts=[];', sb);
  vm.runInContext(MOD, sb);
  return { sb, added, toasts };
}
test('SPC loader draws polygons with holes, lowest risk first, and names the highest risk', async () => {
  const sq = (x, y, d) => [[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]];
  const fc = { type: 'FeatureCollection', features: [
    { properties: { DN: 4, LABEL: 'SLGT', LABEL2: 'Slight Risk', fill: '#FFE066', stroke: '#DDAA00', VALID: '202611271300', EXPIRE: '202611281200', ISSUE: '202611271254' }, geometry: { type: 'Polygon', coordinates: [sq(-95, 33, 2)] } },
    { properties: { DN: 2, LABEL: 'TSTM', fill: '#C1E9C1', stroke: '#55BB55' }, geometry: { type: 'MultiPolygon', coordinates: [[sq(-100, 30, 10), sq(-97, 32, 1)]] } },
    { properties: { DN: 3, LABEL: 'MRGL', fill: 'javascript:x', stroke: '#005500' }, geometry: { type: 'Polygon', coordinates: [sq(-96, 32, 4)] } }
  ] };
  const { sb, added, toasts } = sandbox(async (u) => { assert.strictEqual(u, '/.netlify/functions/proxy-feed?feed=spc-day1-cat'); return resp(200, JSON.stringify(fc)); });
  await sb.loadSpcOutlook();
  const polys = added.filter(e => e.polygon);
  assert.strictEqual(polys.length, 3);
  assert.deepStrictEqual(polys.map(p => p.polygon.zIndex), [2, 3, 4], 'lowest risk drawn first');
  assert.strictEqual(polys[0].polygon.hierarchy.holes.length, 1, 'TSTM hole kept');
  assert.strictEqual(polys[1].polygon.material.css, '#66A366', 'unsafe fill replaced with the SPC colour');
  assert.strictEqual(vm.runInContext('spcEnts.length', sb), 6, 'polygon + outline per area');
  assert.match(toasts[0], /3 outlook areas, highest Slight risk \(2 of 5\) \(valid 27 Nov 13:00Z to 28 Nov 12:00Z\)/);
});
test('radiation loader converts CPM at 334 per µSv/h, keeps µSv readings, skips other units', async () => {
  let called = '';
  const rows = [
    { latitude: 33.75, longitude: -84.39, value: 33.4, unit: 'cpm', captured_at: '2026-10-01T12:00:00Z', device_id: 7 },
    { latitude: 33.76, longitude: -84.38, value: 0.5, unit: 'usv', captured_at: '2026-10-02T12:00:00Z' },
    { latitude: 33.77, longitude: -84.37, value: 1200, unit: 'Bq/m3' },
    { latitude: 'x', longitude: -84.37, value: 30, unit: 'cpm' }
  ];
  const { sb, added, toasts } = sandbox(async (u) => { called = u; return resp(200, JSON.stringify(rows)); });
  await sb.loadRadiation();
  const q = new URL('https://x' + called).searchParams;
  assert.strictEqual(q.get('feed'), 'safecast');
  assert.ok(Math.abs(Number(q.get('latitude')) - 33.8) < 0.01 && Math.abs(Number(q.get('longitude')) + 84.4) < 0.01);
  const d = Number(q.get('distance'));
  assert.ok(d >= 5000 && d <= 150000, 'distance capped, got ' + d);
  assert.strictEqual(added.length, 2);
  assert.match(added[0].description, /≈ 0\.100 µSv\/h<\/span> <span style="color:#888">\(33 CPM\)/);
  assert.match(added[0].description, /CITIZEN DATA/);
  assert.match(added[1].description, />0\.500 µSv\/h<\/span>/);
  assert.strictEqual(added[1].point.color.css, '#ff7722');
  assert.match(toasts[0], /2 Safecast readings near view, highest 0\.50 µSv\/h \(citizen data\)/);
});
test('radiation loader asks to zoom in from orbit, without a network call', async () => {
  const { sb, toasts } = sandbox(async () => { throw new Error('no fetch from orbit'); }, 9e6);
  await sb.loadRadiation();
  assert.match(toasts[0], /zoom in/);
});
test('UCDP loader says it needs a token when the function is not configured', async () => {
  const { sb, added, toasts } = sandbox(async () => resp(503, '{"status":"not_configured"}'));
  await sb.loadUcdp();
  assert.strictEqual(added.length, 0);
  assert.match(toasts[0], /needs a free UCDP access token/);
});
test('UCDP loader plots events with the credit line', async () => {
  const body = { status: 'ok', version: '26.0.10', credit: 'UCDP Candidate Events Dataset, version 26.0.10. CC BY 4.0.', events: [{ id: '1', lat: 48.5, lon: 37.9, date: '2026-10-02', end: '2026-10-02', type: 'State-based', best: 12, low: 10, high: 15, civ: 2, a: 'Side A', b: 'Side B', country: 'Ukraine', where: 'Town' }] };
  const { sb, added, toasts } = sandbox(async () => resp(200, JSON.stringify(body)));
  await sb.loadUcdp();
  assert.strictEqual(added.length, 1);
  assert.match(added[0].description, /STATE-BASED VIOLENCE/);
  assert.match(added[0].description, /Candidate Events Dataset, version 26\.0\.10\. CC BY 4\.0\./);
  assert.match(toasts[0], /1 organized-violence events, 12 deaths/);
});

// ── wiring ──
test('each new layer has a row, a state key, an entity array, a loader branch, a tier and a meter entry', () => {
  for (const [ly, ents, fn] of [['spcoutlook', 'spcEnts', 'loadSpcOutlook'], ['radiation', 'radEnts', 'loadRadiation'], ['ucdp', 'ucdpEnts', 'loadUcdp']]) {
    assert.ok(HTML.includes(`data-layer="${ly}" onclick="togLy(this)"`), ly + ' row');
    assert.ok(new RegExp('const layers=\\{[^}]*\\b' + ly + ':false').test(HTML), ly + ' in layers');
    assert.ok(new RegExp('let eqEnts=\\[\\][^;]*\\b' + ents + '=\\[\\]').test(HTML), ents + ' declared');
    assert.ok(HTML.includes(`if(ly==='${ly}'){if(layers.${ly}){BDOC.layerLoadFx.start('${ly}');BDOC.LazyLoader.load('layers-open').then(()=>window.${fn}?window.${fn}():null)`), ly + ' togLy branch');
    assert.ok(MOD.includes(`window.${fn} = async function`), fn + ' defined');
    assert.ok(new RegExp('operator:\\[[^\\]]*\'' + ly + '\'').test(AUTH), ly + ' in the Operator tier');
    assert.ok(METER.includes(`${ly}: () => [${ents}],`), ly + ' meter entity map');
  }
  assert.ok(METER.includes("[/proxy-feed\\?feed=spc-/, ['spcoutlook']]") && METER.includes("[/proxy-feed\\?feed=safecast/, ['radiation']]") && METER.includes("[/proxy-ucdp/, ['ucdp']]"));
  assert.match(HTML, /emergency:\[[^\]]*'spcoutlook'\]/);
  assert.match(HTML, /disasters:\[[^\]]*'spcoutlook'\]/);
});
test('proxy-ucdp is declared in the public-surface inventory', () => {
  const inv = JSON.parse(read('tests/public-surface.inventory.json'));
  assert.match(inv.endpoints.added['proxy-ucdp.js'], /UCDP_TOKEN/);
});

// ── release bookkeeping ──
test('SW bdoc-v200 for p211, with v199 kept as a (prev) line', () => {
  assert.match(SW, /^(?:\/\/ \(prev\) )?const SW_VERSION = 'bdoc-v200';  \/\/ p211:[^\n]*\n\/\/ \(prev\) const SW_VERSION = 'bdoc-v199';  \/\/ p210:/m);
  assert.equal((SW.match(/^const SW_VERSION = /gm) || []).length, 1);
});
test('modules, auth.js and the layer meter moved to a new ?v= in the page and the precache', () => {
  const lz = /_version:\s*'([^']+)'/.exec(HTML)[1];
  assert.match(lz, /^p2(?:1[1-9]|[2-9]\d)$/);
  const mods = [...SW.matchAll(/'\/js\/modules\/[^'?]+\?v=([^']+)'/g)].map(m => m[1]);
  assert.ok(mods.length > 5 && mods.every(v => v === lz));
  for (const f of ['js/auth.js', 'js/bdoc-layer-meter.js']) {
    const m = new RegExp('<script defer src="' + f.replace(/[./]/g, c => '\\' + c) + '\\?v=(p2(?:1[1-9]|[2-9]\\d))"></script>').exec(HTML);
    assert.ok(m, f + ' ?v=p211 or later in the page');
    assert.ok(SW.includes(`'/${f}?v=${m[1]}',`), f + ' same ?v= in the precache');
  }
});
test('changelog entry and build pill p211', () => {
  assert.match(HTML, /\{ver:'p211 \(2026-11-27\) — THREE FREE OPEN-DATA LAYERS',items:\[/);
  assert.match(HTML, />BUILD p2\d\d<\/span>/);
});
