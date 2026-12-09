/* ═══════════════════════════════════════════════════════════════════
   BDOC CRISIS AOR PLATE (p237 rev4, p243 WORLD-VIEW FLOOR)
   FORENSIC RESULT (night 2026-12-08): this build does not render via
   the Cesium Entity API (even fixed-pixel test billboards are silent)
   while raw scene.primitives render perfectly (pixel-proofed). The
   plate therefore lives on a dedicated BillboardCollection with manual
   metres→pixels scaling on camera change. Same for every future map
   organ: PRIMITIVES ONLY (note for all future organ work).

   p243 (F2, p242 harvest): the metre-fixed fit meant zooming out to
   world view (flyHome, ~18 000 km) shrank the plate toward sub-pixel
   — the AOR read as if it had vanished the moment an operator pulled
   back (CONFIRMED p240 + p242 sweeps). fit() now enforces a minimum
   on-screen diameter (MINPX px) so the plate ring stays readable at
   any altitude; the ceiling (40x) still governs deep zoom-ins.
   ═══════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  var BC = null, CUR = null, CACHE = {};
  var PHYS = 0;                       // physical plate size in metres
  var POS = null;                     // Cartesian3
  var MINPX = 132;                    // p243: min on-screen plate diameter (px)

  function plate(name) {
    if (CACHE[name]) return CACHE[name];
    var S = 640, c = document.createElement('canvas');
    c.width = c.height = S;
    var g = c.getContext('2d');
    g.translate(S / 2, S / 2);
    var R = S / 2 - 8;
    g.beginPath(); g.arc(0, 0, R, 0, 7);
    g.fillStyle = 'rgba(180,40,36,0.10)'; g.fill();
    g.rotate(-21 * Math.PI / 180);
    g.strokeStyle = 'rgba(218,54,51,0.50)';
    g.lineWidth = 2;
    for (var x = -R; x <= R; x += 34) {
      g.beginPath(); g.moveTo(x, -R); g.lineTo(x, R); g.stroke();
      g.beginPath(); g.moveTo(-R, x); g.lineTo(R, x); g.stroke();
    }
    g.rotate(21 * Math.PI / 180);
    g.strokeStyle = 'rgba(218,54,51,0.55)';
    g.lineWidth = 2.5;
    for (var a = 0; a < 360; a += 30) {
      var r1 = R * 0.30, r2 = R * 0.94, t = a * Math.PI / 180;
      g.beginPath();
      g.moveTo(Math.cos(t) * r1, Math.sin(t) * r1);
      g.lineTo(Math.cos(t) * r2, Math.sin(t) * r2);
      g.stroke();
    }
    g.lineWidth = 3;
    g.strokeStyle = 'rgba(218,54,51,0.80)';
    [0.55, 0.85].forEach(function (f) { g.beginPath(); g.arc(0, 0, R * f, 0, 7); g.stroke(); });
    g.lineWidth = 6;
    g.strokeStyle = 'rgba(255,255,255,0.96)';
    g.setLineDash([34, 18]);
    g.beginPath(); g.arc(0, 0, R, 0, 7); g.stroke();
    g.setLineDash([]);
    g.fillStyle = 'rgba(218,54,51,0.95)';
    g.beginPath(); g.arc(0, 0, 7, 0, 7); g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.9)';
    g.lineWidth = 2;
    g.beginPath(); g.arc(0, 0, 12, 0, 7); g.stroke();
    g.font = '600 32px "IBM Plex Mono", monospace';
    g.textAlign = 'center';
    var cap = '◤ AOR · ' + name.toUpperCase() + ' ◢';
    var w = g.measureText(cap).width + 56;
    var by = R - 96;                        /* bottom banner — classic plate chrome */
    g.fillStyle = 'rgba(5,7,10,0.94)';
    g.fillRect(-w / 2, by, w, 62);
    g.strokeStyle = 'rgba(232,179,73,0.95)';
    g.lineWidth = 3;
    g.strokeRect(-w / 2, by, w, 62);
    g.fillStyle = '#FFE9C4';
    g.fillText(cap, 0, by + 44);
    CACHE[name] = c;
    return c;
  }

  function clear() {
    if (BC && CUR) { BC.remove(CUR); CUR = null; }
  }

  function paint(z) {
    if (!(window.V && window.Cesium)) return;
    if (!BC) {
      BC = new Cesium.BillboardCollection({ scene: V.scene });
      V.scene.primitives.add(BC);
    }
    clear();
    PHYS = Math.max(160000, (z.zoom || 1200000) * 1.15);
    POS = Cesium.Cartesian3.fromDegrees(z.lon, z.lat, 1500);
    CUR = BC.add({
      position: POS,
      image: plate(z.name),
      scale: 1
    });
    fit();
  }

  /* metres → billboard px-scale: size_px = PHYS / (2*d*tan(fov/2)/H_canvas),
     floored at MINPX so the plate never collapses at world view (p243 F2). */
  function fit() {
    if (!CUR || !POS || !window.V) return;
    try {
      var cam = V.camera;
      var d = Cesium.Cartesian3.distance(cam.positionWC, POS);
      if (!(d > 0)) return;
      var fov = cam.frustum.fovy || cam.frustum.fov || Cesium.Math.toRadians(60);
      var mpix = 2 * d * Math.tan(fov / 2) / V.canvas.clientHeight;
      var px = PHYS / mpix;
      if (px < MINPX) px = MINPX;              // p243 F2: readable at 18 000 km
      CUR.scale = Math.min(px / 640, 40);       // 640 = canvas source px
    } catch (e) {}
  }

  function watch() {
    if (!window.V) { setTimeout(watch, 900); return; }
    try { V.camera.percentageChanged = 0.04; V.camera.changed.addEventListener(function () { fit(); }); } catch (e) {}
    setInterval(fit, 1500);                      // safety net (flyTo easing etc.)
  }

  function wrap() {
    if (typeof window.bdocCrisisZone !== 'function') return false;
    if (window.bdocCrisisZone.__aoiWrapped) return true;
    var prev = window.bdocCrisisZone;
    var wrapped = function (key) {
      try {
        var z = (typeof _BDOC_CRISIS !== 'undefined') ? _BDOC_CRISIS[key] : null;
        if (z) paint(z);
      } catch (e) { /* plate must never break the crisis flow */ }
      return prev.apply(this, arguments);
    };
    wrapped.__aoiWrapped = true;
    window.bdocCrisisZone = wrapped;
    return true;
  }
  (function boot() {
    if (wrap()) { watch(); return; }
    setTimeout(boot, 600);
  })();
})();
