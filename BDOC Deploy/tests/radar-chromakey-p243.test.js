// p243 — weather no-data chroma-key. Root cause of the user-reported "square around
// the United States": past MRMS radar frames export as OPAQUE 3-channel pngs (verified
// live 2026-12-09: exportImage bbox -127,21,-65,51 @2480x1200 format=png -> no alpha,
// no-data = 253,253,253). Draped via SingleTileImageryProvider at alpha .75, the white
// veil covered the whole CONUS box — land AND open Pacific, razor edges at -127W/
// -65E/21-51N (into Canada). Fix: Cesium ImageryLayer colorToAlpha keys the no-data
// white out on every weather drape (wx-suite singleLayer + index.html tiled radar and
// WPC forecast providers).
'use strict';
const { test } = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SW = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
const WX = fs.readFileSync(path.join(ROOT, 'js', 'modules', 'wx-suite.js'), 'utf8');

const KEY_ATTEMPT = (ns) =>
  ns + 'layer.colorToAlpha' + (ns === 'layer.' ? '' : '') ;

test('wx-suite singleLayer keys out the MRMS no-data white', () => {
  assert.ok(WX.includes('layer.colorToAlpha = new Cs.Color(253/255, 253/255, 253/255, 1)'),
    'colorToAlpha set to rgb(253)');
  assert.ok(WX.includes('layer.colorToAlphaThreshold = 0.08'), 'threshold loosened past quantization');
  const at = WX.indexOf('colorToAlpha');
  assert.ok(at > 0 && WX.slice(Math.max(0, at - 400), at).includes('_isBDOCWeather = true'),
    'keying applied inside singleLayer right after layer creation');
});

test('index.html tiled radar + WPC forecast carry the same chroma-key', () => {
  const occurrences = [];
  let re = /colorToAlpha/g, m;
  while ((m = re.exec(HTML))) occurrences.push(m.index);
  assert.ok(occurrences.length >= 2, `expected >=2 keyed providers in index.html, got ${occurrences.length}`);
  for (const at of occurrences) {
    // window spans up TO the match plus the key expression itself (the rgb text
    // trails `colorToAlpha` on the same line, so end the window after it).
    const window = HTML.slice(Math.max(0, at - 400), at + 160);
    assert.ok(window.includes('_isBDOCWeather') && window.includes('253'),
      `chroma-key @${at} paired with a BDOC weather provider using the rgb(253) key`);
  }
});

test('modules registry bumped and SW parity held', () => {
  assert.match(HTML, /_version: 'p248'/, 'LazyLoader _version current-build');
  const mods = (SW.match(/\/js\/modules\/[a-z-]+\.js\?v=p248/g) || []).length;
  assert.ok(mods >= 12, `expected >=12 module precaches, got ${mods}`);
  assert.ok(!/\/js\/modules\/[a-z-]+\.js\?v=p230'/.test(SW), 'no stale p230 module pins remain');
  assert.ok(WX.includes("p243 NO-DATA CHROMA-KEY"), 'fix annotated for future archaeology');
});
