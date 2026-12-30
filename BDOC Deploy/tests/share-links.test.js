// Share links (js/deeplink.js), p255. The file runs here against a small stand-in page.
// `layers` is declared with const, as index.html does: it is not a property of window, and
// looking for it there is why no shared link ever carried its layers.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'js', 'deeplink.js'), 'utf8');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const wait = (ms) => new Promise(r => setTimeout(r, ms));

function page({ url = 'https://x.test/', tier = null, ready = true, reload = false } = {}) {
  const u = new URL(url), on = {}, flights = [], asked = [];
  const free = ['eq', 'alerts'];
  const rows = Object.fromEntries(['eq', 'alerts', 'vessels', 'sanctions'].map(id => [id, { dataset: { layer: id }, classList: { contains: () => !!on[id] } }]));
  const win = {
    setTimeout, clearTimeout, URLSearchParams, console, isFinite, decodeURIComponent,
    location: { get hash() { return u.hash; }, get search() { return u.search; }, origin: u.origin, pathname: u.pathname },
    history: { replaceState: (a, b, to) => { const n = new URL(to, u); u.search = n.search; u.hash = n.hash; } },
    document: { readyState: 'complete', querySelector: (s) => rows[(/data-layer="([^"]*)"/.exec(s) || [])[1]] || null },
    navigator: {},
    BDOC_Auth: { tier, _initialized: ready, canAccess(id) { return free.includes(id) || this.tier === 'analyst'; } },
    bdocIsReload: () => reload,
    handlers: {}, addEventListener(n, f) { this.handlers[n] = f; },
    V: { scene: {}, camera: { positionCartographic: { longitude: 10, latitude: 45, height: 500000 }, heading: 0, pitch: -90, moveEnd: { addEventListener() {} }, flyTo: (o) => flights.push(o.destination) } },
    Cesium: { Math: { toDegrees: x => x, toRadians: x => x }, Cartesian3: { fromDegrees: (...a) => a } }
  };
  win.window = win;
  vm.createContext(win);
  vm.runInContext('const layers = {eq:false, alerts:false, vessels:false, sanctions:false};', win);
  win.togLy = (el) => {
    const id = el.dataset.layer;
    if (!win.BDOC_Auth.canAccess(id)) { asked.push(id); return; }
    on[id] = !on[id]; vm.runInContext(`layers.${id} = ${on[id]}`, win);
  };
  vm.runInContext(SRC, win);
  return { win, u, flights, asked, on: () => Object.keys(on).filter(k => on[k]).sort() };
}

test('a copied link carries the layers that are on, and nothing left over from how the sender arrived', async () => {
  const p = page({ url: 'https://x.test/?fly=34.6,-77.3&layers=eq' });
  await wait(150);
  p.win.togLy(p.win.document.querySelector('[data-layer="eq"]'));
  assert.equal(p.win.BDOC.DeepLink.url(), 'https://x.test/#v=1&c=10.000,45.000,500000&h=0,-90&l=eq');
  await wait(600);
  assert.equal(p.u.search, '', 'the old view leaves the address bar once the hash holds the new one');
  assert.match(HTML, /__BDOC_HASHVIEW\)\{qs\.delete\('fly'\);qs\.delete\('layers'\)\}/, 'links already out there: the hash wins');
});

test('a subscriber opening a link gets the paid layers once the plan is known, without the upgrade page', async () => {
  const p = page({ url: 'https://x.test/#v=1&c=30,50,300000&l=eq,vessels,sanctions', ready: false });
  await wait(150);
  assert.deepEqual([p.on(), p.asked], [['eq'], []]);
  assert.match(p.win.BDOC.DeepLink.url(), /l=eq,vessels,sanctions$/, 'still in the link while waiting');
  p.win.BDOC_Auth.tier = 'analyst'; p.win.BDOC_Auth._initialized = true;
  await wait(400);
  assert.deepEqual([p.on(), p.asked], [['eq', 'sanctions', 'vessels'], []]);
});

test('without the plan the upgrade page is asked for once, for the first locked layer', async () => {
  const p = page({ url: 'https://x.test/#v=1&c=30,50,300000&l=vessels,eq,sanctions' });
  await wait(150);
  assert.deepEqual([p.on(), p.asked], [['eq'], ['vessels']]);
});

test('a link pasted into an open tab is followed, also after a reload', async () => {
  const p = page({ reload: true });
  await wait(150);
  p.u.hash = '#v=1&c=30,50,300000&l=eq';
  p.win.handlers.hashchange();
  assert.deepEqual([p.flights, p.on()], [[[30, 50, 300000]], ['eq']]);
});

test('a place that is not on Earth is ignored, a height below ground is raised, a cut-off %xx is survived', () => {
  const parse = page().win.BDOC.DeepLink._parseHash;
  assert.equal(parse('#v=1&c=999,95,1000').camera, undefined);
  assert.equal(parse('#v=1&c=30,50,-5000').camera.h, 50);
  assert.deepEqual([...parse('#v=1&l=eq&x=%E0%A4%A').layers], ['eq']);
});

test('the reload the page does by itself (first visit, new version) keeps the layers of the link', () => {
  const src = /window\.bdocIsReload=function\(\)\{[^\n]*/.exec(HTML)[0];
  const ask = (self) => { const w = {}; vm.runInNewContext(src, { window: w, __BDOC_SELF_RELOAD: self, performance: { getEntriesByType: () => [{ type: 'reload' }] } }); return w.bdocIsReload(); };
  assert.deepEqual([ask(true), ask(false)], [false, true]);
  assert.match(HTML, /setItem\('__bdoc_self_reload','1'\)\}catch\(_\)\{\}window\.location\.reload\(\)/);
  assert.match(HTML, /sessionStorage\.removeItem\('__bdoc_self_reload'\)/, 'used once, so pressing reload later starts clean');
});
