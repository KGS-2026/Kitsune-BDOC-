// p245 — PICK LADDER EVERYWHERE. Final act of the starvation purge: every
// click-to-coordinate converter now carries the never-miss ellipsoid rung.
// p242.1 proved tile-geometry picks (globe.pick/pickPosition) return null even
// over a rendered globe on this stack; p242.1 cured the cursor HUD only, so
// battle placement / right-click / AOI / scale bar / ISR hover could still
// silently refuse. Contracts pin the retrofit:
'use strict';
const { test } = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SW = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
const ISR = fs.readFileSync(path.join(ROOT, 'js', 'bdoc-isr.js'), 'utf8');

test('screenToLatLon (battle/right-click/AOI converter) has the rung-3 ellipsoid', () => {
  const at = HTML.indexOf('function screenToLatLon(position)');
  const body = HTML.slice(at, at + 1500);
  assert.ok(/pickEllipsoid/.test(body), 'rung 3 present');
  assert.ok(body.indexOf('globe.pick') < body.indexOf('pickPosition') &&
            body.indexOf('pickPosition') < body.indexOf('pickEllipsoid'),
    'rung order: terrain -> pickPosition -> ellipsoid');
  assert.ok(/Rung 3 \(p245\)/.test(body), 'annotated');
});

test('scale legend lives through the ladder', () => {
  const at = HTML.indexOf('function updateScaleLegend()');
  const body = HTML.slice(at, at + 900);
  assert.ok(body.includes('pickEllipsoid'), 'scale pair falls back to ellipsoid');
});

test('ISR hover telemetry carries the rung too', () => {
  assert.ok(ISR.includes('p245 PICK LADDER'), 'ISR annotated + laddered');
  assert.ok(/globe\.pick[\s\S]{0,200}pickEllipsoid/.test(ISR), 'fallback after globe.pick');
});

test('ritual: isr pin p245 in HTML+SW, SW v231, pill p245, changelog', () => {
  assert.ok(HTML.includes('js/bdoc-isr.js?v=p245') && SW.includes("'/js/bdoc-isr.js?v=p245',"),
    'ISR pin synced both sides');
  assert.match(SW, /const SW_VERSION = 'bdoc-v235';/, 'SW at current build');
  assert.ok(SW.includes("// (prev) const SW_VERSION = 'bdoc-v230';"), 'prev chain intact');
  assert.ok(HTML.includes('>BUILD p249<'), 'pill advanced');
  assert.ok(/ver:'p245 \(2026-12-09\) — PICK LADDER EVERYWHERE'/.test(HTML), 'changelog entry');
});
