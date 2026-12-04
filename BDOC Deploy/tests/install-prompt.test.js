// PWA install card and offline wording. The offline strip itself must not change by a byte.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');
const I = require('../js/bdoc-install');
const html = read('index.html'), sw = read('service-worker.js'), data = read('js/data.js'), hud = read('js/bdoc-offline-hud.js');

const base = { installed: false, desktop: false, offline: false, busy: false, snoozed: false, canPrompt: true, ios: false };

test('install: offered only when it can work and nothing else needs the screen', () => {
  assert.equal(I.allowed(base), true);
  assert.equal(I.allowed({ ...base, canPrompt: false, ios: true }), true);
  assert.equal(I.allowed({ ...base, canPrompt: false }), false);
  for (const k of ['installed', 'desktop', 'offline', 'busy', 'snoozed']) assert.equal(I.allowed({ ...base, [k]: true }), false, k);
});

test('install: "Not now" lasts 30 days; junk in storage does not hide it forever', () => {
  const now = 1.8e12;
  assert.equal(I.snoozed(String(now - 1000), now), true);
  assert.equal(I.snoozed(String(now - I.SNOOZE_MS - 1), now), false);
  for (const junk of [null, '', 'yes', '-5', 'Infinity']) assert.equal(I.snoozed(junk, now), false, String(junk));
});

test('install: iPhone and iPad (which asks as a Mac) get the Share instructions', () => {
  assert.equal(I.isIos('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5), true);
  assert.equal(I.isIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5), true);
  assert.equal(I.isIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0), false);
});

test('install: never on screen offline, and it comes down when the link drops', () => {
  const on = {}, timers = [], nodes = {};
  let removed = 0;
  const el = () => ({ appendChild() {}, setAttribute() {}, addEventListener() {}, remove() { removed++; delete nodes.bdocInstall; } });
  const win = {
    navigator: { userAgent: 'Chrome', onLine: false, maxTouchPoints: 0 },
    localStorage: { getItem: () => null, setItem() {} },
    getComputedStyle: () => ({ display: 'none' }),
    addEventListener: (n, f) => { on[n] = f; },
    setTimeout: f => { timers.push(f); return timers.length; }, setInterval() {},
    document: { getElementById: id => nodes[id] || null, createElement: el, body: { appendChild: n => { nodes.bdocInstall = n; } } }
  };
  I.boot(win);
  on.beforeinstallprompt({ preventDefault() {} });
  timers.shift()();
  assert.equal(nodes.bdocInstall, undefined, 'offline: no card');
  win.navigator.onLine = true;
  timers.shift()();
  assert.ok(nodes.bdocInstall, 'online again: card');
  on.offline();
  assert.equal(nodes.bdocInstall, undefined);
  assert.equal(removed, 1);
});

test('offline strip: text and trigger wording are exactly as before', () => {
  assert.ok(data.includes("el.textContent='OFFLINE MODE — FEEDS CUT · LAST LIVE '+(lastOk?this.tAgo(lastOk)+' AGO':'NEVER');"));
  assert.ok(data.includes("'⚠ ALL FEEDS CUT — OFFLINE MODE · cached data active':'✓ FEEDS RESTORED — live'"));
});

test('offline wording: the link badge speaks plainly and keeps its four labels', () => {
  const ctx = { window: undefined };
  vm.createContext(ctx);
  vm.runInContext(hud.replace('const BDOCOfflineHUD', 'var BDOCOfflineHUD'), ctx);
  const S = ctx.BDOCOfflineHUD.STATES;
  assert.deepEqual(['cloud', 'local', 'mesh', 'cache'].map(k => S[k].label), ['ONLINE', 'LOCAL', 'MESH', 'CACHED']);
  assert.equal(S.cache.desc, 'No connection. Showing saved data');
  assert.doesNotMatch(hud, /PERSISTED :|QUEUED    :|ENTITIES  :/);
});

test('install: files load, are precached, and the badge script has a new version', () => {
  assert.ok(html.includes('js/bdoc-install.js?v=i1') && html.includes('css/bdoc-install.css?v=i1'));
  assert.ok(html.includes('js/bdoc-offline-hud.js?v=i2') && !html.includes('bdoc-offline-hud.js?v=p158f'));
  for (const f of ['/js/bdoc-install.js?v=i1', '/css/bdoc-install.css?v=i1', '/js/bdoc-offline-hud.js?v=i2']) assert.ok(sw.includes("'" + f + "'"), f);
});
