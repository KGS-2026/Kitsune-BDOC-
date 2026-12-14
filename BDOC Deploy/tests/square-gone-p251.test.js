// p251 — SQUARE GONE, MAP LAYERS BACK. Contracts for the CEO bug PDF (2026-12-10):
// (1) no U.S.-clipped imagery box, (2) entity-event leak closed + watchdog, (3) borders solid,
// default ON, survive style changes, (4) hybrid/topo repaired, (5) limb labels, AIS legend,
// negated-headline filter, (6) release ritual.
'use strict';
const { test } = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BM = require('../js/bdoc-basemap.js');
const BMS = fs.readFileSync(path.join(ROOT, 'js', 'bdoc-basemap.js'), 'utf8');
const CI = fs.readFileSync(path.join(ROOT, 'js', 'cesium-init.js'), 'utf8');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SW = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
const CYB = require('../netlify/functions/_lib/cyber-incidents.js');

test('square: no-key styles use one unclipped USGS world layer + a North America hi-res layer', () => {
  for (const name of ['satellite', 'hybrid', 'streets', 'topo', 'terrain']) {
    const p = BM.basePlan(name, null);
    assert.strictEqual(p.layers[0].url, BM.GIBS_BMNG, name + ': NASA stays underneath as the outage net');
    const us = p.layers.filter(l => l.kind === 'usgs');
    assert.strictEqual(us.length, 2, name);
    const world = us.find(l => l.world), hi = us.find(l => !l.world);
    assert.ok(world && world.maximumLevel === 8 && world.minTerrainLevel == null, name + ': world layer z0-8, no terrain gate');
    assert.ok(hi && hi.minTerrainLevel === 8 && hi.maximumLevel === 16, name + ': hi-res joins at terrain level 8');
    assert.strictEqual(world.url, hi.url, name + ': same pyramid on both, so no colour seam');
  }
  assert.ok(!BMS.includes('US_RECTS.map('), 'nothing clips to the old U.S. boxes any more');
  assert.deepStrictEqual(BM.USGS_HIRES_RECT, [-170, 14, -50, 72]);
  assert.ok(BMS.includes('new Cesium.ImageryLayer(bases[i].provider, { minimumTerrainLevel: bases[i].spec.minTerrainLevel })'));
  assert.ok(BMS.includes('spec.world ? {} : { rectangle: rectFrom(Cesium, USGS_HIRES_RECT) }'), 'only the hi-res layer is boxed');
});

test('hybrid: the retired USGSImageryTopo service is gone; hybrid forces the reference lines', () => {
  assert.ok(!/basePlan[\s\S]*usgs\('USGSImageryTopo'\)/.test(BMS), 'no live use of the 404 service');
  const hy = BM.basePlan('hybrid', null);
  assert.ok(hy.forceBorders, 'no-key hybrid = imagery + borders + names');
  assert.ok(hy.layers.every(l => !l.url || !l.url.includes('USGSImageryTopo')));
  assert.ok(BM.basePlan('hybrid', { key: 'AAPTxxxxxxxxxxxxxxxxxxxx', styles: {} }).forceBorders, 'keyed hybrid without the labels style too');
  for (const name of ['topo', 'streets', 'terrain']) assert.strictEqual(BM.basePlan(name, null).isLight, true, name + ': light style = bloom off');
  assert.ok(CI.includes('_bordersLayer.show=!!layers.borders;'), 'p253 law: styles never gate borders off');
  assert.ok(CI.includes('_bordersLayer.suppress(false)'), 'p253 law: suppression released on every style change');
});

test('borders: long chords densified to <=15 km and lifted 20 m (never under the curved ground)', () => {
  // Kansas-Oklahoma line: one 10-degree segment along 37N
  const out = BM.liftLine([-102, 37, -92, 37]);
  assert.strictEqual(out.length % 3, 0);
  assert.deepStrictEqual(out.slice(0, 3), [-102, 37, BM.LINE_LIFT_M]);
  assert.deepStrictEqual(out.slice(-3), [-92, 37, BM.LINE_LIFT_M]);
  const R = 6371000, toRad = Math.PI / 180;
  let maxKm = 0;
  for (let i = 3; i < out.length; i += 3) {
    assert.strictEqual(out[i + 2], BM.LINE_LIFT_M);
    const dlat = (out[i + 1] - out[i - 2]) * toRad, dlon = (out[i] - out[i - 3]) * toRad, la = out[i + 1] * toRad;
    const a = Math.sin(dlat / 2) ** 2 + Math.cos(la) ** 2 * Math.sin(dlon / 2) ** 2;
    maxKm = Math.max(maxKm, 2 * R * Math.asin(Math.sqrt(a)) / 1000);
  }
  const sagM = (maxKm * 1000) ** 2 / (8 * R);
  assert.ok(maxKm <= 15.5, 'segments <= ~15 km, got ' + maxKm.toFixed(1));
  assert.ok(sagM < BM.LINE_LIFT_M, 'chord sag ' + sagM.toFixed(1) + ' m stays under the 20 m lift');
  // antimeridian jumps are not densified across the globe
  assert.strictEqual(BM.liftLine([179.5, 60, -179.5, 60]).length, 6);
  assert.ok(BMS.includes('fromDegreesArrayHeights(liftLine(flat)), width: width'), 'country/state lines use it');
  assert.ok(BMS.includes('fromDegreesArrayHeights(liftLine(flat)), width: 1.0'), 'county lines use it');
});

test('entity events: the stray suspend is gone, the fill batch is balanced, and a watchdog heals leaks', () => {
  const at = BMS.indexOf('function setLandFillShow('), body = BMS.slice(at, BMS.indexOf('function setCountiesShow('));
  assert.ok(at > -1 && !body.includes('suspendEvents'), 'setLandFillShow no longer pauses the collection');
  assert.ok(body.includes('_landWant = !!on;'), 'wish remembered across the lazy load');
  const lf = BMS.slice(BMS.indexOf('function loadLandFill('), at);
  assert.ok(lf.includes('ents.suspendEvents();') && lf.includes('} finally { ents.resumeEvents(); }'), 'fill creation batched with a finally');
  assert.strictEqual((BMS.match(/suspendEvents\(\)/g) || []).length, (BMS.match(/resumeEvents\(\)/g) || []).length, 'balanced in the module');
  assert.ok(CI.includes('(ec._suspendCount|0)>0') && CI.includes('ec.resumeEvents()'), 'watchdog present');
  assert.ok(HTML.includes('V.entities.suspendEvents();try{webcamEnts.forEach(e=>V.entities.remove(e));webcamEnts=[];}finally{V.entities.resumeEvents();}'));
  assert.ok(HTML.includes('  }finally{V.entities.resumeEvents();}\n  af(\'var(--gn)\',`Webcams:'), 'webcam load batch has a finally');
});

test('borders default ON, CLEAR ALL keeps them, row says VECTOR', () => {
  assert.ok(HTML.includes('nucranges:false,borders:true,hillshade:false'));
  assert.ok(HTML.includes('<div class="ly on" data-layer="borders" onclick="togLy(this)">'));
  assert.ok(HTML.includes(`document.querySelectorAll('.ly.on[data-layer]:not([data-layer="borders"])')`));
  assert.ok(/Country &amp; State Borders<\/span><span class="ly-tg"[^>]*>VECTOR</.test(HTML));
});

test('limb labels, AIS legend, negated headlines', () => {
  assert.ok(BMS.includes('function labelHorizon(') && BMS.includes('> 0.12'), 'limb test');
  assert.ok(BMS.includes('setCountiesShow, countyBoost, borderBoost, labelHorizon,'), 'exported');
  assert.ok(CI.includes('window.BDOCBasemap.labelHorizon(Cesium,V)'), 'camera hook calls it');
  const i = HTML.indexOf('id="vesselLegend">'), seg = HTML.slice(i, HTML.indexOf('</div>', i));
  assert.ok(!seg.includes('\\u25CF') && (seg.match(/&#9679;/g) || []).length === 6, 'legend dots are entities, not raw escapes');
  assert.strictEqual(CYB.notIncident("'Rhode Island has not been affected' by cyberattack reported in 17 states"), true);
  assert.strictEqual(CYB.notIncident('Cyberattack hits Texas county court systems'), false, 'real attacks still pass');
});

test('ritual: SW v237, pill p251, changelog, basemap + cesium-init pins p251 both sides', () => {
  assert.match(SW, /const SW_VERSION = 'bdoc-v240';/);
  assert.ok(SW.includes("// (prev) const SW_VERSION = 'bdoc-v236';"), 'prev chain intact');
  assert.ok(HTML.includes('>BUILD p254<'));
  assert.ok(/ver:'p251 \(2026-12-10\) — SQUARE GONE, MAP LAYERS BACK'/.test(HTML));
  for (const f of ['bdoc-basemap.js', 'cesium-init.js'])
    assert.ok(HTML.includes('js/' + f + '?v=p253') && SW.includes("'/js/" + f + "?v=p253',"), f + ' pinned both sides');
});
