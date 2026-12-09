// p242 — cursor-coords camera ground-fill + release ritual watchdogs.
// Contracts born from the 2026-12-09 live sweep (dead LAT/LON/MGRS/ELEV/ALT strip
// on fresh boots + touch, P156g lineage; ticker inline-style typo; SW reg guard).
'use strict';
const { test } = require('node:test');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SW = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT, 'css', 'bdoc.css'), 'utf8');

test('camera ground-fill installed inside initCursorCoords', () => {
  assert.ok(HTML.includes('if(V.camera.changed)V.camera.changed.addEventListener(ccGroundFill)'),
    'camera.changed listener wired');
  assert.ok(HTML.includes('ccGroundFill();'), 'boot-time fill invoked');
});

test('ground-fill writes the full cc* slate defensively', () => {
  for (const id of ["'ccLat'", "'ccLon'", "'ccMGRS'", "'ccElev'", "'ccAlt'"]) {
    assert.ok(HTML.includes(`getElementById(${id})`), `writes ${id}`);
  }
  assert.ok(HTML.includes('formatMGRS(lat,lon)'), 'MGRS formatted');
});

test('p242 pick ladder: ellipsoid fallback backs every tile-geometry pick', () => {
  const ladder = HTML.split('pickEllipsoid').length - 1;
  assert.ok(ladder >= 2, `expected ladder in MOUSE_MOVE + ground-fill, got ${ladder}`);
  assert.ok(HTML.includes("elev===null?'--':formatElev(elev)"),
    'elevation honest (--) when terrain pick lost');
});

test('SW registration guards falsy reg (blocked-SW/private-mode)', () => {
  assert.ok(HTML.includes('if(reg&&reg.update)reg.update()'), 'unguarded deref replaced');
  assert.ok(!/then\(reg=>\{\s*\n\s*console\.log\('\[BDOC SW\] Registered[\s\S]{0,120}\n\s*reg\.update\(\)/.test(HTML),
    'no naked reg.update() remains');
});

test('bdocTicker inline style typo (double paren) is gone', () => {
  assert.ok(!HTML.includes('rgba(8,12,20,0.6))'), 'no stray closing paren');
  assert.ok(HTML.includes('background:rgba(8,12,20,0.6);border-top:'), 'declaration intact');
});

test('crisis rows get a title/score gutter + non-squeezable score', () => {
  assert.ok(CSS.includes('.crisis-list .bm-btn{gap:8px}'), 'row gap rule');
  assert.ok(CSS.includes('.crisis-list .bm-btn span:last-child{flex:0 0 auto}'), 'score flex rule');
});

test('desktop crawl lane clears the GTA widget', () => {
  assert.ok(/\(min-width:1025px\)\{\s*\n\s*#bdocTickerScroll\{padding-left:216px\}/.test(CSS),
    'clearance rule present and desktop-scoped');
});

test('release ritual: BUILD pill p244, css pin parity link↔precache, SW v230', () => {
  assert.match(HTML, /id="bdocBuildPill"[^>]*>BUILD p244<\/span>/);
  assert.ok(HTML.includes('href="css/bdoc.css?v=p243"'), 'link pin intact (css untouched this build)');
  assert.ok(SW.includes("'/css/bdoc.css?v=p243',"), 'precache pin synced');
  assert.match(SW, /const SW_VERSION = 'bdoc-v230';/, 'SW_VERSION v230 active');
  assert.ok(SW.includes("// (prev) const SW_VERSION = 'bdoc-v229';"), '(prev) chain v229 preserved');
  assert.ok(SW.includes("// (prev) const SW_VERSION = 'bdoc-v228';"), '(prev) chain v228 preserved');
});
