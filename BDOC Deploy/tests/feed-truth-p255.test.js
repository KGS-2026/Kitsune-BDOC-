// p255: FEED TRUTH. Bugs reproduced by running the app with mocked and dead feeds
// (2026-12-26): alerts drawn in the wrong state, a Tornado Warning cut from the map, dead
// feeds read as "all clear", fires from one strip of the planet, layers drawn twice, and
// adminClient() returning null on Node 18.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const HTML = read('index.html');
const SW = read('service-worker.js');
const FT = require('../js/bdoc-feed-truth.js');

const alert = (event, areaDesc, UGC, geometry = null, severity = 'Severe') =>
  ({ id: event + areaDesc, geometry, properties: { event, areaDesc, severity, geocode: UGC && { UGC } } });
const near = (p, lat, lon) => assert.ok(p && Math.abs(p.lat - lat) < 0.5 && Math.abs(p.lon - lon) < 0.5, JSON.stringify(p));

test('an alert with no shape lands in the state it was issued for', () => {
  near(FT.placeAlert(alert('Flood Watch', 'Washington, GA', ['GAC303'])), 32.7, -83.5);
  near(FT.placeAlert(alert('Flood Watch', 'Washington, GA')), 32.7, -83.5);
  near(FT.placeAlert(alert('Winter Storm Watch', 'Delaware, OH', ['OHC041'])), 40.4, -82.8);
  near(FT.placeAlert(alert('Heat Advisory', 'Fulton, GA; DeKalb, GA')), 32.7, -83.5);
  assert.equal(FT.areaCode({ areaDesc: 'Central West Virginia' }), 'WV');
  assert.equal(FT.areaCode({ areaDesc: 'Southwest Virginia' }), 'VA');
  assert.equal(FT.areaCode({ areaDesc: 'St. Croix (U.S. Virgin Islands)' }), 'VI');
  assert.equal(FT.areaCode({ areaDesc: 'Indianapolis' }), null, 'Indiana only as a whole word');
  assert.equal(FT.areaCode({ areaDesc: 'Coastal waters', geocode: { UGC: ['GMZ630'] } }), 'GM');
  assert.equal(FT.placeAlert(alert('x', 'Nowhere')), null);
  assert.equal(FT.placeAlert(alert('x', 'Cobb, GA')).approx, true);
});

test('MultiPolygon alerts are placed on their shape and every part is drawn', () => {
  const sq = (x, y) => [[[x, y], [x + 1, y], [x + 1, y + 1], [x, y]]];
  const g = { type: 'MultiPolygon', coordinates: [sq(-84, 33), sq(-80, 35)] };
  assert.equal(FT.rings(g).length, 2);
  const p = FT.placeAlert(alert('Flood Warning', 'Cobb, GA', null, g));
  assert.equal(p.approx, false);
  assert.ok(p.lon < -83 && p.lat < 34);
  assert.deepEqual(FT.rings({ type: 'Polygon', coordinates: [[[1, 1], [null, 2], [2, 2]]] }), [], 'bad points never reach Cesium');
});

test('a late Tornado Warning outranks advisories, and equal alerts keep feed order', () => {
  const list = [alert('Wind Advisory', 'a', null, null, 'Minor'), alert('Wind Advisory', 'b', null, null, 'Minor'),
    alert('Tornado Watch', 'c', null, null, 'Extreme'), alert('Tornado Warning', 'd', null, null, 'Extreme')];
  assert.deepEqual(FT.rankAlerts(list).map(f => f.properties.areaDesc), ['d', 'c', 'a', 'b']);
});

test('fires: the strongest stay, every region stays, no row is drawn twice', () => {
  const rows = [];
  for (let i = 0; i < 20000; i++) rows.push({ lat: -55 + i * 0.006, lon: -70 + (i % 50), frp: i < 2000 ? 100 : 3 });
  rows.push({ lat: 65, lon: 100, frp: 900 }, { lat: 70, lon: 25, frp: 1 });
  const out = FT.pickFires(rows, 799);
  assert.equal(out.length, 799);
  assert.equal(new Set(out).size, 799);
  assert.ok(out.some(r => r.frp === 900));
  assert.ok(out.some(r => r.lat === 70), 'a weak fire alone in its region is kept');
  assert.equal(FT.pickFires(rows.slice(0, 5), 799).length, 5);
});

test('a dead feed is unknown, never clear', async () => {
  assert.throws(() => FT.okJson({ ok: false, status: 503 }), /503/);
  assert.throws(() => FT.okJson(null));
  const r = body => ({ ok: true, json: async () => body });
  await assert.rejects(FT.okFeatures(r({ features: [], _gdelt_status: 'down' })));
  await assert.rejects(FT.okFeatures(r({ offline: true })));
  assert.equal((await FT.okFeatures(r({ features: [] }))).features.length, 0);
  const s = (operational, degraded, major) => FT.serviceSummary({ operational, degraded, major, total: 12 });
  assert.equal(s(0, 0, 0).level, 'unknown');
  assert.equal(s(12, 0, 0).level, 'ok');
  assert.match(s(12, 0, 0).text, /all clear/);
  assert.doesNotMatch(s(11, 0, 0).text, /all clear/);
  assert.match(s(10, 0, 1).text, /1 could not be checked/);
});

test('an overtaken or switched-off load reports itself stale', () => {
  let on = true;
  const first = FT.begin('t', () => on);
  assert.equal(first(), true);
  const second = FT.begin('t', () => on);
  assert.equal(first(), false);
  assert.equal(second(), true);
  on = false;
  assert.equal(second(), false);
});

test('labels on a line across the date line sit on the line', () => {
  assert.equal(Math.abs(FT.midLon(179, -179)), 180);
  assert.equal(FT.midLon(-170, 160), 175);
  assert.equal(FT.midLon(-84, -80), -82);
});

test('proxy-swpc: no reading is null, both feeds down is an error', async () => {
  const { inner } = require('../netlify/functions/proxy-swpc.js');
  const real = global.fetch;
  try {
    global.fetch = async () => ({ ok: false, status: 503 });
    const down = await inner({});
    assert.equal(down.statusCode, 502);
    assert.equal(down.headers['Cache-Control'], 'no-store');
    global.fetch = async u => /planetary/.test(u) ? { ok: false, status: 503 }
      : { ok: true, json: async () => [{ energy: '0.1-0.8nm', flux: 2e-5 }] };
    const half = await inner({});
    const d = JSON.parse(half.body);
    assert.equal(half.statusCode, 200);
    assert.equal(d.gScale, null);
    assert.equal(d.flareClass, 'M2.0');
    assert.match(half.headers['Cache-Control'], /max-age=60$/);
  } finally { global.fetch = real; }
});

test('adminClient works on a runtime with no global WebSocket (Node 18)', () => {
  const out = execFileSync(process.execPath, ['-e',
    "delete globalThis.WebSocket;const c=require('./netlify/functions/_supabase.js').adminClient();process.stdout.write(c&&typeof c.from==='function'?'ok':'null')"],
    { cwd: ROOT, env: { ...process.env, SUPABASE_SERVICE_KEY: 'test-only' } }).toString();
  assert.equal(out, 'ok');
});

test('wiring: the page uses the helpers, and the release is stamped', () => {
  for (const f of ['pickFires', 'rankAlerts', 'placeAlert', 'serviceSummary', 'okFeatures', 'midLon']) assert.ok(HTML.includes('FeedTruth.' + f), f);
  assert.doesNotMatch(HTML, /stateCentroids|stCentroids/);
  assert.doesNotMatch(HTML + read('js/modules/layers-infra.js'), /None1[01]px/);
  assert.doesNotMatch(HTML, /TSUNAMI<\/b>[^\n]*WARNING ISSUED/);
  assert.ok(HTML.indexOf('js/bdoc-feed-truth.js?v=p255') > 0 && SW.includes("'/js/bdoc-feed-truth.js?v=p255'"));
  const wz = read('js/modules/watch-zones.js');
  for (const k of ['eq', 'nws', 'kin', 'out']) assert.ok(wz.includes("'wz:" + k + ":' + z.id"), 'each zone alerts on its own: ' + k);
});

// ── second pass ─────────────────────────────────────────────────────────────
{
  const { test } = require('node:test');
  const assert = require('node:assert');
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const root = path.join(__dirname, '..');
  const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
  const HTML2 = read('index.html');

  test('units are saved with the other coordinate settings and restored', () => {
    const a = HTML2.indexOf("const BDOC_Settings={"), b = HTML2.indexOf('// BDOC PHASE 2 TURN 4', a);
    const code = HTML2.slice(a, b) + ';globalThis.S=BDOC_Settings;globalThis.set=setCoordSetting;';
    const mem = new Map(), els = { setUnits: {} };
    const boot = () => {
      const c = vm.createContext({ localStorage: { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) }, document: { getElementById: id => els[id] || null } });
      vm.runInContext(code, c);
      return c;
    };
    boot().set('units', 'nautical');
    assert.equal(boot().S.units, 'nautical');
    assert.equal(els.setUnits.value, 'nautical');
    mem.set('bdoc_coord_settings', '{"units":"cubits"}');
    assert.equal(boot().S.units, 'metric');
  });

  test('the header feed number comes from feed health, and is blank until it is known', () => {
    const els = { srcN: {}, srcDot: {} };
    const document = { getElementById: id => els[id] || null, querySelector: () => null, addEventListener() {}, readyState: 'loading' };
    const window = {};
    vm.runInNewContext(read('js/bdoc-feed-health.js'), { window, document, setInterval() {}, setTimeout });
    const h = window.BDOCFeedHealth._test.header;
    h(null);
    assert.deepEqual([els.srcN.textContent, els.srcDot.className], ['--', 'dt']);
    h({ counts: { ok: 20, idle: 5, stale: 1, down: 2, unknown: 3 } });
    assert.deepEqual([els.srcN.textContent, els.srcDot.className], ['25', 'dt dt-y']);
    h({ counts: { ok: 28, idle: 0, stale: 0, down: 0, unknown: 0 } });
    assert.deepEqual([els.srcN.textContent, els.srcDot.className], ['28', 'dt dt-g']);
    assert.ok(!/id="srcN">\d/.test(HTML2), 'no invented starting number');
  });
}
