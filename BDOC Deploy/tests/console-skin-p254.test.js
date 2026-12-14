// p254 — CONSOLE SKIN V2. Contracts: security posture of the third-party skin batch
// (Astra BDOC-Console-v2, scanned 2026-12-14) and the additive-adapter integration.
const { test } = require('node:test');
const fs = require('fs');
const path = require('path');
const assert = require('node:assert');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const HTML = read('index.html');
const SW = read('service-worker.js');
const TOK = read('css/bdoc-console-tokens.css');
const SKIN = read('css/bdoc-console-skin.css');
const ADAPTER = read('js/bdoc-console.js');

test('ritual: SW v240, pill p254, changelog entry, skin trio pinned both sides', () => {
  assert.match(SW, /const SW_VERSION = 'bdoc-v240';/);
  assert.ok(SW.includes("// (prev) const SW_VERSION = 'bdoc-v239';"), 'prev chain intact');
  assert.ok(HTML.includes('>BUILD p254<'), 'pill p254');
  assert.ok(/ver:'p254 \(2026-12-14\) — CONSOLE SKIN V2'/.test(HTML), 'changelog entry');
  for (const f of ['css/bdoc-console-tokens.css', 'css/bdoc-console-skin.css', 'js/bdoc-console.js']) {
    assert.ok(HTML.includes(f + '?v=p254'), f + ' referenced with pin');
    assert.ok(SW.includes("'/" + f + "?v=p254',"), f + ' precached');
  }
});

test('skin security posture: no network surface, no priority wars, tokens-only', () => {
  for (const [name, css] of [['tokens', TOK], ['skin', SKIN]]) {
    assert.ok(!css.includes('@import'), name + ': no css imports');
    assert.ok(!/url\(\s*['"]?https?:/.test(css), name + ': no remote url()');
    assert.ok(css.includes('var(--bd-'), name + ': derives from tokens');
  }
  assert.ok(!SKIN.includes('!important') && !TOK.includes('!important'), 'no !important (loses to nothing, fights nothing)');
  assert.equal((ADAPTER.match(/\b(fetch|XMLHttpRequest|localStorage|document\.cookie|postMessage|WebSocket|sendBeacon)\b/g) || []).length, 0,
    'adapter: zero storage/network surface');
  assert.ok(ADAPTER.includes("data-kgs-console") && ADAPTER.includes('destroy()'), 'adapter opt-in guard + teardown');
  assert.ok(SKIN.length + TOK.length < 30000, 'combined css budget <30KB');
});

test('adapter loads after cesium-init and is defer', () => {
  const ci = HTML.indexOf('js/cesium-init.js?v=p253');
  const con = HTML.indexOf('js/bdoc-console.js?v=p254');
  assert.ok(ci > -1 && con > ci, 'ordering after core init');
  assert.match(HTML, /<script defer src="js\/bdoc-console\.js\?v=p254"><\/script>/);
});
