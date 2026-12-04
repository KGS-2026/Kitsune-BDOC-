// embed.html: the iframe-able mini globe.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const E = require('../js/bdoc-embed');
const page = read('embed.html'), js = read('js/bdoc-embed.js'), toml = read('netlify.toml'), app = read('index.html');

test('embed: four presets, and anything else in ?view= falls back to global', () => {
  assert.deepEqual(Object.keys(E.PRESETS).sort(), ['global', 'hormuz', 'taiwan', 'ukraine']);
  for (const v of Object.keys(E.PRESETS)) {
    assert.equal(E.pickView('?view=' + v), v);
    assert.match(page, new RegExp('data-view="' + v + '"'));
  }
  for (const bad of ['', '?view=', '?view=mars', '?view=__proto__', '?view=constructor']) assert.equal(E.pickView(bad), 'global', bad);
});

test('embed: "Open in BDOC" lands on the same view through the app deep link', () => {
  assert.equal(E.appUrl('hormuz'), '/?utm_source=embed&utm_medium=iframe&utm_campaign=hormuz#v=1&c=56.400,26.400,750000&h=0,-90');
  assert.match(E.appUrl('nope'), /utm_campaign=global#v=1&c=30\.000,25\.000,22000000/);
});

test('embed: same pinned Cesium build and integrity hashes as the app', () => {
  assert.ok(app.includes('cesium/1.146.0/Cesium.js" integrity="' + E.JS_SRI + '"'));
  assert.ok(page.includes('cesium/1.146.0/Cesium.js" integrity="' + E.JS_SRI + '"'));
  assert.ok(page.includes(E.CSS_SRI));
});

test('embed: no sign-in, no storage, no feeds, no Esri key', () => {
  for (const src of [page, js]) {
    assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB|document\.cookie|serviceWorker/);
    assert.doesNotMatch(src, /supabase|auth\.js|\.netlify\/functions|BM\.ready\(/i);
  }
});

test('embed: only /embed and /embed.html may be framed; the rest of the site stays DENY', () => {
  const rules = toml.split('[[headers]]').slice(1);
  const framable = rules.filter(r => /Content-Security-Policy = "frame-ancestors \*"/.test(r)).map(r => r.match(/for = "([^"]+)"/)[1]);
  assert.deepEqual(framable.sort(), ['/embed', '/embed.html']);
  assert.match(rules.find(r => /for = "\/\*"/.test(r)), /X-Frame-Options = "DENY"/);
});
