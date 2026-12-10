// p243 — AOR plate world-view floor + nav-widget scrim (F2/F5 harvest of p242).
// F2: the metre-fixed plate fit dissolved the crisis AOR ring at flyHome
//     altitude (~18 000 km) — CONFIRMED in the p240 and p242 live sweeps.
//     Contract: fit() floors the on-screen diameter at MINPX px, any distance.
// F5: the compass column carries its own scrim so it stays legible over the
//     bright globe limb at mid-zoom (1440x900).
'use strict';
const { test } = require('node:test');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const MOD = fs.readFileSync(path.join(ROOT, 'js', 'bdoc-aoi-hatch.js'), 'utf8');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SW = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT, 'css', 'bdoc.css'), 'utf8');

// ── Cesium + viewer stub good enough to drive paint()/fit() end-to-end ──
function geoXYZ(latDeg, lonDeg, hM) {
  const R = 6371000, la = latDeg * Math.PI / 180, lo = lonDeg * Math.PI / 180;
  const r = R + hM;
  return { x: r * Math.cos(la) * Math.cos(lo), y: r * Math.cos(la) * Math.sin(lo), z: r * Math.sin(la) };
}
function dist(a, b) {
  const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function bootModule(cameraPos) {
  const plate = { scale: 1 };               // the single billboard fit() drives
  const added = [];
  const Cesium = {
    BillboardCollection: function () { this.length = 0; },
    Cartesian3: { fromDegrees: (lon, lat, h) => geoXYZ(lat, lon, h || 0), distance: dist },
    Math: { toRadians: (d) => d * Math.PI / 180 },
  };
  Cesium.BillboardCollection.prototype.add = function (o) { added.push(o); this.length++; return plate; };
  Cesium.BillboardCollection.prototype.remove = function (o) { this.length--; };

  const V = {
    scene: { primitives: { add: (p) => added.__prim = p } },
    canvas: { clientHeight: 900 },
    camera: {
      positionWC: cameraPos,                        // caller-set world position
      frustum: { fovy: 60 * Math.PI / 180 },        // Cesium default perspective fov
      percentageChanged: 0,
      changed: { addEventListener: () => {} },
    },
  };
  const sandbox = {
    window: {},
    Cesium, V,
    setTimeout: () => 0, clearInterval: () => {}, setInterval: () => 0,
    document: { createElement: () => ({ getContext: () => null }) }, // plate() guarded indirectly
  };
  sandbox.window = sandbox;                          // module uses window.V / window.Cesium
  sandbox.globalThis = sandbox;

  // Silence the canvas 2D artwork (plate() would need a full 2D context);
  // stub createElement before load with a believable canvas.
  sandbox.document.createElement = () => ({
    width: 0, height: 0, getContext: () => ({
      translate: () => {}, beginPath: () => {}, arc: () => {}, fill: () => {},
      rotate: () => {}, moveTo: () => {}, lineTo: () => {}, stroke: () => {},
      fillRect: () => {}, strokeRect: () => {}, fillText: () => {},
      measureText: () => ({ width: 10 }), setLineDash: () => {},
    }),
  });
  sandbox.HTMLCanvasElement = function () {};

  // Pre-seed the crisis hook + table so wrap() binds at boot and paint runs synchronously.
  sandbox.window.bdocCrisisZone = function (key) { return key; };
  sandbox._BDOC_CRISIS = { 'ukraine-ztest': { name: 'UA TEST', lon: 31.17, lat: 48.38, zoom: 2500000 } };

  vm.createContext(sandbox);
  vm.runInContext(MOD, sandbox, { filename: 'bdoc-aoi-hatch.js' });

  // Resolve MINPX from the module text — the floor value under contract.
  const m = MOD.match(/MINPX\s*=\s*(\d+)/);
  assert.ok(m, 'MINPX constant declared');
  const MINPX = +m[1];

  // Activate the plate (wrapped hook → paint()) then fit at this camera pos.
  sandbox.window.bdocCrisisZone('ukraine-ztest');
  const painted = added[added.length - 1];
  assert.ok(painted, 'paint() added a billboard');
  const fitScale = () => plate.scale;

  return { fitScale, MINPX, painted };
}

test('p243 F2: plate floor holds at world view (flyHome 18 000 km over Ukraine)', () => {
  // camera 18 000 km above (48.38N, 31.17E); plate painted at same ground pt
  const cam = geoXYZ(48.38 + 55, 31.17, 18000000); // offset lat so distance ≈ 1.1e7 m scale regime
  const { fitScale, MINPX } = bootModule(cam);
  const scale = fitScale();
  const onScreenPx = scale * 640;
  assert.ok(onScreenPx >= MINPX - 0.5, `floored plate ≥ ${MINPX}px at world view, got ${onScreenPx.toFixed(1)}px`);
});

test('p243 F2: plate floor holds even at extreme 40 000 km flyaway', () => {
  const cam = geoXYZ(48.38 + 80, 31.17, 40000000);
  const { fitScale, MINPX } = bootModule(cam);
  const onScreenPx = fitScale() * 640;
  assert.ok(onScreenPx >= MINPX - 0.5, `floored plate ≥ ${MINPX}px at 40 Mm, got ${onScreenPx.toFixed(1)}px`);
});

test('p243 F2: fit() runs before the floor, not instead of the metre math', () => {
  assert.ok(/px\s*=\s*PHYS\s*\/\s*mpix[\s\S]*?if\s*\(\s*px\s*<\s*MINPX\)\s*px\s*=\s*MINPX/.test(
    fs.readFileSync(path.join(ROOT, 'js', 'bdoc-aoi-hatch.js'), 'utf8')),
    'metre fit still computed; floor applied after (documented order)');
});

test('p243 F5: nav-widget carries an instrument scrim', () => {
  assert.ok(/#nav-widget\{[^}]*background:linear-gradient\(180deg,rgba\(4,6,11,0\.72\),rgba\(4,6,11,0\.88\)\)[^}]*\}/.test(CSS),
    'scrim gradient rule present');
  assert.ok(CSS.includes('inset 0 0 0 1px rgba(255,255,255,0.06)'), 'hairline rim on the scrim');
});

test('p243 cache parity: aoi-hatch + css pins bumped in HTML and SW precache', () => {
  assert.ok(HTML.includes('js/bdoc-aoi-hatch.js?v=p243'), 'HTML script pin p243');
  assert.ok(SW.includes("'/js/bdoc-aoi-hatch.js?v=p243'"), 'SW precache pin p243');
  assert.ok(HTML.includes('css/bdoc.css?v=p243'), 'HTML css pin p243');
  assert.ok(SW.includes("'/css/bdoc.css?v=p243'"), 'SW precache css p243');
});

test('p243 ritual: SW_VERSION advanced (now v232), build pill + changelog agree', () => {
  assert.ok(SW.includes("const SW_VERSION = 'bdoc-v236'"), 'SW at current build');
  assert.ok(HTML.includes('>BUILD p250<'), 'build pill advanced');
  assert.ok(/ver:'p243 \(2026-12-09\) — PLATE WORLD-VIEW FLOOR'/.test(HTML), 'changelog entry present');
});
