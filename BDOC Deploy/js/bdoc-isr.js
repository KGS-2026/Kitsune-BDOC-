/* ═══════════════════════════════════════════════════════════════════
   BDOC ISR CORNER TELEMETRY (p236) — canon organ #9
   Fixed-corner grammar: UTC block TL · cursor-readout BL · edge
   coordinate rulers (bottom=lon, left=lat) as live measuring
   instruments driven by camera view-bounds. No blur over globe.
   Hidden on phones (deck space). Reduced-motion safe.
   ═══════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  var DEV = window.BDOC_DEVICE || {};
  if (DEV.klass === 'phone') return;               // deck real estate wins
  if (!document.body) { document.addEventListener('DOMContentLoaded', boot, { once: true }); }
  else boot();

  function el(tag, cls, parent) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    (parent || document.body).appendChild(e);
    return e;
  }

  function boot() {
    if (document.getElementById('bdocIsrTl')) return;
    var root = el('div', 'isr-root');

    /* ── TL: mission clock ── */
    var tl = el('div', 'isr-tl', root);
    tl.id = 'bdocIsrTl';
    tl.innerHTML =
      '<span class="isr-tl-z">ZULU</span>' +
      '<span class="isr-tl-clock" id="isrClock">--:--:--</span>' +
      '<span class="isr-tl-date" id="isrDate">-- --- --</span>';

    /* ── BL: cursor readout ── */
    var bl = el('div', 'isr-bl', root);
    bl.id = 'bdocIsrBl';
    bl.innerHTML =
      row('POS', '<span id="isrLat">--.----</span> <span class="isr-dim">/</span> <span id="isrLon">--.----</span>') +
      row('DMS', '<span id="isrDms">--°--\'--" --  --°--\'--"</span>') +
      row('CAM', '<span id="isrAlt">ALT --</span> <span id="isrHdg">HDG --°</span>');

    function row(k, v) {
      return '<div class="isr-row"><span class="isr-k">' + k + '</span><span class="isr-v">' + v + '</span></div>';
    }

    /* ── edge rulers ── */
    var rb = el('div', 'isr-ruler isr-ruler-b', root);
    rb.innerHTML = '<span class="isr-ruler-val" id="isrRuleLon">--</span>';
    var rl = el('div', 'isr-ruler isr-ruler-l', root);
    rl.innerHTML = '<span class="isr-ruler-val" id="isrRuleLat">--</span>';

    /* ── clock (1s, pauses hidden) ── */
    var MON = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
    function tick() {
      if (document.hidden) return;
      var d = new Date();
      function p(n, w) { n = String(n); while (n.length < (w || 2)) n = '0' + n; return n; }
      var c = document.getElementById('isrClock'), dd = document.getElementById('isrDate');
      if (c) c.textContent = p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ':' + p(d.getUTCSeconds());
      if (dd) dd.textContent = p(d.getUTCDate()) + ' ' + MON[d.getUTCMonth()] + ' ' + String(d.getUTCFullYear()).slice(2);
    }
    tick();
    setInterval(tick, 1000);

    /* ── DMS helper ── */
    function dms(v, posC, negC) {
      var h = v >= 0 ? posC : negC; v = Math.abs(v);
      var deg = Math.floor(v), minF = (v - deg) * 60, min = Math.floor(minF), sec = Math.round((minF - min) * 60);
      if (sec === 60) { sec = 0; min++; }
      return deg + '\u00B0' + (min < 10 ? '0' : '') + min + '\u2032' + (sec < 10 ? '0' : '') + sec + '\u2033 ' + h;
    }

    /* ── cursor + camera telemetry (throttled) ── */
    var lastMove = 0;
    function fmt(n, ax) {
      var v = n.toFixed(4);
      return v;
    }
    function applyTelemetry(lon, lat) {
      var L = document.getElementById('isrLat'), N = document.getElementById('isrLon'),
          D = document.getElementById('isrDms'), A = document.getElementById('isrAlt'), H = document.getElementById('isrHdg');
      if (L) L.textContent = fmt(lat);
      if (N) N.textContent = fmt(lon);
      if (D) D.textContent = dms(lat, 'N', 'S') + '  ' + dms(lon, 'E', 'W');
      try {
        if (window.V && V.camera) {
          var cart = V.camera.positionCartographic;
          var hdg = (V.camera.heading * 180 / Math.PI);
          if (hdg < 0) hdg += 360;
          if (A) A.textContent = 'ALT ' + Math.round(cart.height).toLocaleString() + 'm';
          if (H) H.textContent = 'HDG ' + Math.round(hdg) + '\u00B0';
        }
      } catch (e) {}
      /* ruler labels: interpolate cursor fraction across the view rect */
      try {
        if (window.V && V.camera && Cesium) {
          var rect = V.camera.computeViewRectangle();
          if (rect) {
            var w = window.innerWidth, hh = window.innerHeight;
            var fx = (window.__isrMouseX || w / 2) / w, fy = (window.__isrMouseY || hh / 2) / hh;
            var lonSpan = Cesium.Math.toDegrees(rect.east - rect.west);
            var latSpan = Cesium.Math.toDegrees(rect.north - rect.south);
            var lo = Cesium.Math.toDegrees(rect.west) + lonSpan * fx;
            var la = Cesium.Math.toDegrees(rect.north) - latSpan * fy;
            var rv = document.getElementById('isrRuleLon'), lv = document.getElementById('isrRuleLat');
            if (rv) rv.textContent = Math.abs(lo) < 100 ? lo.toFixed(2) + '\u00B0' : '--';
            if (lv) lv.textContent = Math.abs(la) < 90 ? la.toFixed(2) + '\u00B0' : '--';
          }
        }
      } catch (e) {}
    }

    document.addEventListener('mousemove', function (ev) {
      window.__isrMouseX = ev.clientX; window.__isrMouseY = ev.clientY;
      var now = Date.now();
      if (now - lastMove < 90) return;
      lastMove = now;
      try {
        if (window.V && Cesium) {
          var ray = V.camera.getPickRay(new Cesium.Cartesian2(ev.clientX, ev.clientY));
          var globePos = ray ? V.scene.globe.pick(ray, V.scene) : null;
          // p245 PICK LADDER: tile-geometry picks can starve; ellipsoid never misses.
          if (!globePos && ray) { try { globePos = V.camera.pickEllipsoid(new Cesium.Cartesian2(ev.clientX, ev.clientY), V.scene.globe.ellipsoid); } catch (_e) {} }
          if (globePos) {
            var carto = Cesium.Cartographic.fromCartesian(globePos);
            applyTelemetry(Cesium.Math.toDegrees(carto.longitude), Cesium.Math.toDegrees(carto.latitude));
            return;
          }
        }
      } catch (e) {}
      /* fallback: keep last, dim block slightly */
    }, { passive: true });

    /* initial fill from camera center */
    function fill() {
      try {
        if (window.V && V.camera) {
          var c = V.camera.positionCartographic;
          applyTelemetry(Cesium.Math.toDegrees(c.longitude), Cesium.Math.toDegrees(c.latitude));
        }
      } catch (e) {}
    }
    setTimeout(fill, 4000); setTimeout(fill, 12000);
  }
})();
