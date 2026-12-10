// p244 — CLOUD VEIL TAME. Second act of the "square around the US" saga: with the
// radar chroma-key shipped (p243), the surviving pale panels were the IR CLOUD drapes
// themselves — GOES-West/East tiled sectors (rects [-180,-106.1] / [-106.1,6], hard
// seam at -106.1) at alpha 0.7, EUMETSAT Meteosat single-picture at alpha 0.9, plus
// the WxClouds GIBS fallback at 0.6 — no gamma lift, so mid-gray ground temperatures
// read as wash. Cure: defaults 0.5/0.55/0.5 + gamma 1.3 + saturation 0.85 on every
// cloud/IR layer so only cold bright cores punch. Contracts:
'use strict';
const { test } = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SW = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
const GEO = fs.readFileSync(path.join(ROOT, 'js', 'modules', 'geosat.js'), 'utf8');

test('geosat sectors: gamma+saturation tame in addLayer, opacity default 0.5', () => {
  assert.ok(GEO.includes('layer.gamma = 1.3; layer.saturation = 0.85'),
    'sector layers carry gamma 1.3 / saturation 0.85');
  assert.match(GEO, /opacity: 0\.5, playing: false/, 'sat default opacity 0.5 (was 0.7)');
});

test('Meteosat single-picture wears 0.55 and is tamed like the sectors', () => {
  assert.match(GEO, /this\.layer\.alpha = 0\.55;/, 'EUMET overlay alpha 0.55 (was 0.9)');
  const at = GEO.indexOf('this.layer.alpha = 0.55;');
  const window = GEO.slice(at, at + 240);
  assert.ok(window.includes('gamma = 1.3'), 'gamma applied at the Meteosat site too');
});

test('WxClouds GIBS fallback tuned in index.html (parity)', () => {
  const anchor = HTML.indexOf("[[id,w,e,credit]");
  const seg = HTML.slice(HTML.indexOf("const WxClouds={"), HTML.indexOf("function loadCloudLayer"));
  assert.match(seg, /opacity:0\.5,/ , 'fallback default 0.5');
  assert.ok(seg.includes('gamma=1.3;layer.saturation=0.85'), 'fallback carries the same tame');
});

test('ritual: geosat module repinned + SW parity + pill/changelog (evolves per build)', () => {
  assert.match(HTML, /_version: 'p248'/);
  const mods = (SW.match(/\/js\/modules\/[a-z-]+\.js\?v=p248/g) || []).length;
  assert.ok(mods >= 12, 'module precaches current');
  assert.ok(HTML.includes('>BUILD p250<'), 'pill advanced with the build');
  assert.ok(/ver:'p244 \(2026-12-09\) — CLOUD VEIL TAME'/.test(HTML), 'changelog entry');
  assert.ok(SW.includes("'bdoc-v235'"), 'SW advanced past v230');
});
