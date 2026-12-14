// p253 — BORDERS DO NOT BLINK. Contracts: CEO report "lines and borders are still
// disappearing" (2026-12-14, post-p252). Root cause chain: border polylines ride at an
// ABSOLUTE height (liftLine over the ellipsoid), 3D terrain auto-arms at boot, so anywhere
// relief tops the line (Appalachians/Rockies) the depth test swallowed whole state lines.
// Fix trio: (1) depth-fail ghost material on every NE + county line — buried stretches keep
// rendering faint instead of vanishing; (2) map-style changes can no longer suppress the
// borders layer; (3) zoom-ramp restyling is NaN-armored and lift 20→40 m.
const { test } = require('node:test');
const fs = require('fs');
const path = require('path');
const assert = require('node:assert');

const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SW = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
const BM = fs.readFileSync(path.join(ROOT, 'js/bdoc-basemap.js'), 'utf8');
const CI = fs.readFileSync(path.join(ROOT, 'js/cesium-init.js'), 'utf8');

test('ritual: SW v239, pill p253, changelog entry, duo pins p253 both sides', () => {
  assert.match(SW, /const SW_VERSION = 'bdoc-v239';/);
  assert.ok(SW.includes("// (prev) const SW_VERSION = 'bdoc-v238';"), 'prev chain intact');
  assert.ok(HTML.includes('>BUILD p253<'), 'pill p253');
  for (const f of ['bdoc-basemap.js', 'cesium-init.js']) {
    assert.ok(HTML.includes('js/' + f + '?v=p253') && SW.includes("'/js/" + f + "?v=p253',"), f + ' pinned both sides');
  }
  assert.ok(/ver:'p253 \(2026-12-14\) — BORDERS DO NOT BLINK'/.test(HTML), 'changelog entry');
});

test('ghost-through-terrain: every NE + county border line carries a depth-fail material', () => {
  // 1.146 silently drops depthFailMaterial in the add() options — the assignment after
  // add() is the supported path (verified in-scene: 4429/4429 lines).
  assert.equal((BM.match(/\.depthFailMaterial\s*=/g) || []).length, 2, 'both collection builders assign depth-fail');
  assert.ok(BM.includes("color.alpha * 0.35"), 'NE ghost faintness 35%');
  assert.ok(BM.includes('WITHALPHA_018_SENTINEL') || BM.includes('withAlpha(0.18)'), 'county ghost faintness');
  assert.doesNotMatch(BM, /depthFailMaterial:\s*Cesium\.Material/, 'ctor option must not be used (dropped by 1.146)');
});

test('styles can never suppress the borders layer again', () => {
  assert.ok(CI.includes('_bordersLayer.suppress(false)'), 'suppress always released on style change');
  assert.ok(!/suppress\(?!!?\s*plan\.labels/.test(CI), 'no label-plan conditional suppress');
  assert.ok(CI.includes('_bordersLayer.show=!!layers.borders'), 'flag-driven show, single off switch');
});

test('zoom-ramp restyling is NaN-armored and lift raised to 40 m', () => {
  assert.ok(BM.includes('Number.isFinite(w)'), 'width guarded');
  assert.ok(BM.includes('Number.isFinite(a)'), 'alpha guarded');
  assert.match(BM, /const LINE_LIFT_M = 40,/);
});
