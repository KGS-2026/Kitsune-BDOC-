// ============================================================
// BDOC p224 MODULE: fused-layers.js — county maps built from several feeds at once
//   countyrisk : the county brief's level (p168) for every U.S. county: NWS warnings, river
//                gauges, NHC storms, USGS quakes, NASA fire detections, open FEMA shelters
//   roadwx     : road weather impact: NWS warnings that close or slow roads, plus airport
//                weather stations reporting freezing rain, snow or visibility under a mile
//   floodrisk  : flood risk: flood warnings and watches, river gauges now and at the crest,
//                WPC's excessive rainfall outlook for today and tomorrow
// Every answer comes from /.netlify/functions/proxy-fused (Analyst). The browser never
// calls NOAA, USGS, NASA or FEMA itself. A county card has a button that opens the full
// county brief for that county.
// Depends on the page's shared scope at call time: V, Cesium, layers, esc, af, us.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================

(function () {
  'use strict';

  var FN = '/.netlify/functions/proxy-fused?what=';
  var CARD = 'font-family:\'JetBrains Mono\',monospace;font-size:11px;padding:10px;background:#0a0e14;border-radius:2px;line-height:1.6;color:#c8ccd6';
  var DIM = 'color:#7d8590';
  var EVERY = 5 * 60e3;

  function on(k) { try { return !!layers[k]; } catch (_) { return false; } } // eslint-disable-line no-undef
  function say(col, msg) { try { af(col, msg); } catch (_) {} }              // eslint-disable-line no-undef
  function tick() { try { us(1); } catch (_) {} }                            // eslint-disable-line no-undef
  function h(s) { try { return esc(String(s == null ? '' : s)); } catch (_) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); } } // eslint-disable-line no-undef

  async function getJson(url, ms) {
    var r = await fetch(url, { signal: AbortSignal.timeout(ms || 25000) });
    var j = await r.json().catch(function () { return {}; });
    if (!r.ok || !j || j.ok === false) throw new Error((j && j.error) || ('HTTP ' + r.status));
    return j;
  }

  // Each layer has its own look, so two of them on at once stay readable: county risk is a
  // solid wash, road weather is striped, flood risk runs in blues.
  var STYLE = {
    countyrisk: {
      title: 'COUNTY RISK', word: 'County risk', what: 'counties',
      SEVERE: { col: '#ff4d3a', a: 0.38 }, ELEVATED: { col: '#ff9a3c', a: 0.26 }, WATCH: { col: '#E8B339', a: 0.18 }
    },
    roadwx: {
      title: 'ROAD WEATHER', word: 'Road weather', what: 'roads', stripes: true,
      SEVERE: { col: '#ff4d3a', a: 0.5 }, ELEVATED: { col: '#E8B339', a: 0.42 }, WATCH: { col: '#9aa0a6', a: 0.34 }
    },
    floodrisk: {
      title: 'FLOOD RISK', word: 'Flood risk', what: 'flood',
      SEVERE: { col: '#a371f7', a: 0.42 }, ELEVATED: { col: '#2f81f7', a: 0.3 }, WATCH: { col: '#5BA4CF', a: 0.18 }
    }
  };
  var WORD = { SEVERE: 'Severe', ELEVATED: 'Elevated', WATCH: 'Watch' };

  function levelStyle(key, level) { var s = STYLE[key]; return (s && s[level]) || { col: '#7d8590', a: 0.15 }; }

  function hhmm(iso) { var t = Date.parse(iso || ''); return Number.isFinite(t) ? new Date(t).toISOString().slice(11, 16) + 'Z' : ''; }

  // The card. The button carries the county centre; the click is caught in the info box's
  // own document (bindBriefButton), since the box runs no scripts.
  function countyCard(key, c, j) {
    var s = STYLE[key], st = levelStyle(key, c.level);
    var lat = Math.round(c.lat * 1e4) / 1e4, lon = Math.round(c.lon * 1e4) / 1e4;
    return '<div style="' + CARD + '">'
      + '<b style="color:' + st.col + '">' + h(s.title) + ': ' + h(String(c.level || '').toUpperCase()) + '</b><br>'
      + '<span style="font-size:12px;font-weight:700">' + h(c.name) + ', ' + h(c.state) + '</span><br>'
      + (c.reasons || []).map(function (r) { return '<span style="color:' + st.col + '">&#9679;</span> ' + h(r); }).join('<br>') + '<br>'
      + '<span style="' + DIM + '">Checked:</span> ' + h(hhmm(j.updated)) + '<br>'
      + ((j.missing || []).length ? '<span style="color:#E8B339">Not checked this time: ' + h(j.missing.join(', ')) + '</span><br>' : '')
      + (Number.isFinite(lat) && Number.isFinite(lon)
        ? '<button type="button" data-bdoc-brief="' + lat + ',' + lon + '" style="margin:6px 0 4px;padding:4px 10px;background:#161b22;color:#E8B339;border:1px solid #E8B339;border-radius:2px;font:inherit;cursor:pointer">Open the full county brief</button><br>'
        : '')
      + '<span style="color:#666;font-size:8px">Source: ' + h(j.source || 'U.S. Government feeds') + '. Not an official warning; follow your local NWS office and emergency managers.</span>'
      + '</div>';
  }

  // A click on "Open the full county brief" inside the info box. The box is a same-origin
  // frame that Cesium reloads now and then, so the listener is bound to each document it loads.
  var bound = null;
  function bindBriefButton() {
    var d = null;
    try { d = V.infoBox && V.infoBox.frame && V.infoBox.frame.contentDocument; } catch (_) {} // eslint-disable-line no-undef
    if (!d || d === bound || d.__bdocBrief) return;
    d.__bdocBrief = 1;
    bound = d;
    d.addEventListener('click', function (ev) {
      var b = ev.target && ev.target.closest ? ev.target.closest('[data-bdoc-brief]') : null;
      if (!b) return;
      var p = String(b.getAttribute('data-bdoc-brief') || '').split(',').map(Number);
      if (p.length !== 2 || !p.every(Number.isFinite)) return;
      ev.preventDefault();
      try { window.bdocCountyBrief(p[0], p[1]); } catch (e) { console.warn('[fused brief]', e); }
    });
  }
  var frameHooked = false;
  function hookFrame() {
    if (frameHooked) { bindBriefButton(); return; }
    try {
      V.infoBox.frame.addEventListener('load', bindBriefButton);                         // eslint-disable-line no-undef
      frameHooked = true;
    } catch (_) {}
    bindBriefButton();
  }

  function hierarchy(rings) {
    var C = Cesium;                                                                       // eslint-disable-line no-undef
    var flat = function (r) { var a = []; r.forEach(function (p) { a.push(p[0], p[1]); }); return C.Cartesian3.fromDegreesArray(a); };
    return new C.PolygonHierarchy(flat(rings[0]), rings.slice(1).map(function (r) { return new C.PolygonHierarchy(flat(r)); }));
  }

  function material(key, level) {
    var C = Cesium, st = levelStyle(key, level), col = C.Color.fromCssColorString(st.col);  // eslint-disable-line no-undef
    if (!STYLE[key].stripes) return col.withAlpha(st.a);
    return new C.StripeMaterialProperty({ evenColor: col.withAlpha(st.a), oddColor: col.withAlpha(0.06), repeat: 12, orientation: C.StripeOrientation.VERTICAL }); // eslint-disable-line no-undef
  }

  function summary(key, j) {
    var s = STYLE[key], c = j.counts || {};
    if (!j.total) return s.word + ': no county flagged right now' + ((j.missing || []).length ? ' (not checked: ' + j.missing.join(', ') + ')' : '');
    return s.word + ': ' + (c.SEVERE || 0) + ' severe, ' + (c.ELEVATED || 0) + ' elevated'
      + (key === 'countyrisk' ? '' : ', ' + (c.WATCH || 0) + ' watch') + ' counties'
      + ((j.missing || []).length ? ' (not checked: ' + j.missing.join(', ') + ')' : '');
  }

  function makeLayer(key) {
    var L = { ents: [], gen: 0, timer: null, last: null };
    function clear() { L.ents.forEach(function (e) { try { V.entities.remove(e); } catch (_) {} }); L.ents = []; } // eslint-disable-line no-undef
    async function draw(live) {
      var j = await getJson(FN + STYLE[key].what, 25000);
      if (!live()) return { cancelled: true };
      clear();
      (j.counties || []).forEach(function (c) {
        var card = countyCard(key, c, j), mat = material(key, c.level), st = levelStyle(key, c.level);
        (c.polys || []).forEach(function (rings) {
          if (!rings || !rings[0] || rings[0].length < 4) return;
          L.ents.push(V.entities.add({                                                    // eslint-disable-line no-undef
            name: c.name + ', ' + c.state + ' · ' + WORD[c.level],
            polygon: { hierarchy: hierarchy(rings), material: mat, height: 0, outline: true,
              outlineColor: Cesium.Color.fromCssColorString(st.col).withAlpha(0.85) },      // eslint-disable-line no-undef
            description: card
          }));
        });
      });
      L.last = j;
      hookFrame();
      var c = j.counts || {};
      say(c.SEVERE ? levelStyle(key, 'SEVERE').col : c.ELEVATED ? levelStyle(key, 'ELEVATED').col : '#3FB950', summary(key, j));
      tick();
      return { ok: true, n: j.total || 0, counts: c, missing: j.missing || [] };
    }
    async function load() {
      var g = ++L.gen;
      var res;
      try { res = await draw(function () { return g === L.gen && on(key); }); }
      catch (e) { console.warn('[fused ' + key + ']', e); res = { ok: false, error: e.message }; }
      if (g !== L.gen) return { cancelled: true };
      if (!L.timer) L.timer = setInterval(function () { if (on(key)) load(); }, EVERY);
      return res;
    }
    function destroy() {
      L.gen++;
      if (L.timer) { clearInterval(L.timer); L.timer = null; }
      clear();
    }
    return { load: load, destroy: destroy, ents: function () { return L.ents; }, _state: L };
  }

  window.BDOCFused = {
    countyrisk: makeLayer('countyrisk'), roadwx: makeLayer('roadwx'), floodrisk: makeLayer('floodrisk'),
    _pure: { STYLE: STYLE, levelStyle: levelStyle, countyCard: countyCard, summary: summary, hhmm: hhmm }
  };
})();
