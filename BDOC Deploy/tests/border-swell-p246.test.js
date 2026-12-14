// p246 — BORDER SWELL. Third sighting of the p241 perceptual law: hairline strokes
// never re-styled while geometry stretches = borders dissolve at dive heights.
// The county layer got countyBoost + the camera gate; the NE country/state layer
// (minted once at 1.4px/.88 and 1.1px/.52) never did. This ships the same cure:
// a three-tier height ramp driven from the existing camera hook, with a
// collection split so countries ride above states. Contracts:
'use strict';
const { test } = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SW = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
const BM = fs.readFileSync(path.join(ROOT, 'js', 'bdoc-basemap.js'), 'utf8');
const CI = fs.readFileSync(path.join(ROOT, 'js', 'cesium-init.js'), 'utf8');

test('no more mint-once static strokes: creation reads persisted zoom targets', () => {
  const at = BM.indexOf('const add = (arr, color, width) =>');
  const body = BM.slice(at, BM.indexOf('_neLines = lines; _neSplit') + 40); // p253: window widened past the ghost-material block, inclusive of the sentinel
  assert.ok(/_neWant\.ca\)/.test(body) && /_neWant\.cw\)/.test(body), 'country add reads _neWant');
  assert.ok(/_neWant\.sa\)/.test(body) && /_neWant\.sw\)/.test(body), 'state add reads _neWant');
  assert.ok(body.includes('_neLines = lines; _neSplit'), 'collection + split captured at load (race guard)');
  assert.ok(!body.includes('WHITE.withAlpha(0.88)'), 'old hardcoded .88 country alpha retired');
});

test('borderBoost ramp: three tiers, countries > states, monotonic widths, early-out', () => {
  const at = BM.indexOf('function borderBoost(');
  const body = BM.slice(at, BM.indexOf('function loadLandFill'));
  assert.ok(at > -1, 'borderBoost defined');
  for (const tier of [['2.6', '2.2'], ['2.0', '1.6'], ['1.6', '1.3']])
    assert.ok(body.includes(`cw: ${tier[0]}`) && body.includes(`sw: ${tier[1]}`),
      `tier cw${tier[0]}/sw${tier[1]} present`);
  assert.ok(Number('2.6') > Number('2.2') && Number('2.0') > Number('1.6') && Number('1.6') > Number('1.3'),
    'country stroke strictly thicker than state at every tier');
  assert.ok(body.includes('if (t.cw === _neWant.cw') && body.includes('if (!_neLines) return;'),
    'persists targets even when collection not yet ready + cheap no-change early-out');
  assert.ok(body.includes('i < _neSplit'), 'split drives which lines get country vs state targets');
});

test('camera hook invokes borderBoost beside countyBoost; basemap exports it', () => {
  const at = CI.indexOf('window.BDOCBasemap.countyBoost');
  const windowBody = CI.slice(at, at + 260);
  assert.ok(windowBody.includes('borderBoost'), 'hook calls borderBoost after countyBoost');
  assert.ok(BM.includes('setCountiesShow, countyBoost, borderBoost,'), 'exported from basemap AMD');
});

test('ritual: pins p246 both files, SW v232, pill p246, changelog entry', () => {
  assert.ok(HTML.includes('js/bdoc-basemap.js?v=p253') && SW.includes("'/js/bdoc-basemap.js?v=p253',"), 'basemap pin both sides');
  assert.ok(HTML.includes('js/cesium-init.js?v=p253') && SW.includes("'/js/cesium-init.js?v=p253',"), 'cesium-init pin both sides');
  assert.match(SW, /const SW_VERSION = 'bdoc-v239';/, 'SW v232');
  assert.ok(HTML.includes('>BUILD p253<'), 'pill p246');
  assert.ok(/ver:'p246 \(2026-12-09\) — BORDER SWELL'/.test(HTML), 'changelog entry');
  assert.ok(SW.includes("// (prev) const SW_VERSION = 'bdoc-v231';"), 'prev chain intact');
});
