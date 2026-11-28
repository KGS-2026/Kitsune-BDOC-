// ============================================================
// BDOC p223 MODULE: sensors.js — U.S. Government sensor layers
//   rivers   : NOAA NWPS river gauges, coloured by flood category now or at the forecast crest
//   smoke    : NOAA HMS smoke plumes drawn by satellite analysts (light / medium / heavy)
//   airports : FAA ground stops, ground delay programs, delays and closures
//   buoys    : NOAA NDBC buoys and coastal stations: wind, waves, pressure, water temperature
// Every feed comes through /.netlify/functions/proxy-sensors (Operator). The browser never
// calls NOAA or the FAA itself.
// Depends on the page's shared scope at call time: V, Cesium, layers, esc, af, us.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================

(function () {
  'use strict';

  var FN = '/.netlify/functions/proxy-sensors?what=';
  var CARD = 'font-family:\'JetBrains Mono\',monospace;font-size:11px;padding:10px;background:#0a0e14;border-radius:2px;line-height:1.6;color:#c8ccd6';
  var DIM = 'color:#7d8590';
  var CONUS = [-125, 24, -66, 50];

  function on(k) { try { return !!layers[k]; } catch (_) { return false; } } // eslint-disable-line no-undef
  function say(col, msg) { try { af(col, msg); } catch (_) {} }              // eslint-disable-line no-undef
  function tick() { try { us(1); } catch (_) {} }                            // eslint-disable-line no-undef
  function h(s) { try { return esc(String(s == null ? '' : s)); } catch (_) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); } } // eslint-disable-line no-undef

  async function getJson(url, ms) {
    var r = await fetch(url, { signal: AbortSignal.timeout(ms || 15000) });
    var j = await r.json().catch(function () { return {}; });
    if (!r.ok || !j || j.ok === false) throw new Error((j && j.error) || ('HTTP ' + r.status));
    return j;
  }

  // ── units ──
  function kt(ms) { return ms == null ? null : Math.round(ms * 1.94384); }
  function ft(m) { return m == null ? null : Math.round(m * 3.28084 * 10) / 10; }
  function degF(c) { return c == null ? null : Math.round(c * 9 / 5 + 32); }
  function hhmm(iso) { var t = Date.parse(iso || ''); return Number.isFinite(t) ? new Date(t).toISOString().slice(11, 16) + 'Z' : ''; }
  function dayTime(iso) {
    var t = Date.parse(iso || '');
    if (!Number.isFinite(t)) return '';
    var d = new Date(t), mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
    return d.getUTCDate() + ' ' + mon + ' ' + d.toISOString().slice(11, 16) + 'Z';
  }
  function ago(iso, now) {
    var t = Date.parse(iso || '');
    if (!Number.isFinite(t)) return '';
    var m = Math.max(0, Math.round(((now || Date.now()) - t) / 60000));
    return m < 90 ? m + ' min ago' : Math.round(m / 6) / 10 + ' h ago';
  }

  // The view as a box the proxy accepts: whole degrees, at most 70 x 36. Zoomed out past
  // that, the lower 48 (where the gauges are) and only gauges at action stage or worse.
  function viewBox() {
    var rect = null;
    try { rect = V.camera.computeViewRectangle(V.scene.globe.ellipsoid); } catch (_) {} // eslint-disable-line no-undef
    if (!rect) return CONUS.slice();
    var d = Cesium.Math.toDegrees;                                                     // eslint-disable-line no-undef
    return clampBox([d(rect.west), d(rect.south), d(rect.east), d(rect.north)]);
  }
  function clampBox(b) {
    var w = b[0], s = b[1], e = b[2], n = b[3];
    if (!(e > w)) return CONUS.slice();                // across the date line or the whole globe
    if (e - w > 70 || n - s > 36) return CONUS.slice();
    return [Math.floor(w), Math.max(-90, Math.floor(s)), Math.ceil(e), Math.min(90, Math.ceil(n))];
  }

  // A layer: its entities, a generation counter so a late answer after "off" draws nothing,
  // and a refresh timer while it is on.
  function makeLayer(key, everyMs, draw) {
    var L = { ents: [], gen: 0, timer: null, moveSub: null };
    function clear() { L.ents.forEach(function (e) { try { V.entities.remove(e); } catch (_) {} }); L.ents = []; } // eslint-disable-line no-undef
    async function load() {
      var g = ++L.gen;
      var res;
      try { res = await draw(function () { return g === L.gen && on(key); }, L); }
      catch (e) { console.warn('[sensors ' + key + ']', e); res = { ok: false, error: e.message }; }
      if (g !== L.gen) return { cancelled: true };
      if (!L.timer && everyMs) L.timer = setInterval(function () { if (on(key)) load(); }, everyMs);
      return res;
    }
    function destroy() {
      L.gen++;
      if (L.timer) { clearInterval(L.timer); L.timer = null; }
      if (L.moveSub) { try { L.moveSub(); } catch (_) {} L.moveSub = null; }
      clear();
    }
    L.clear = clear;
    return { load: load, destroy: destroy, ents: function () { return L.ents; }, _state: L };
  }

  // ═══ RIVERS (NWPS) ═══
  var RIVER = {
    '-1': { col: '#5b6573', px: 4, word: 'no flood category' },
    0: { col: '#3FB950', px: 5, word: 'below flood stage' },
    1: { col: '#E8B339', px: 8, word: 'action stage' },
    2: { col: '#ff9a3c', px: 9, word: 'minor flood' },
    3: { col: '#ff4d3a', px: 11, word: 'moderate flood' },
    4: { col: '#c86bff', px: 13, word: 'major flood' }
  };
  var CAT_RANK = { no_flooding: 0, action: 1, minor: 2, moderate: 3, major: 4 };
  function riverStyle(rank) { return RIVER[rank] || RIVER['-1']; }
  function catWord(cat) { return cat in CAT_RANK ? riverStyle(CAT_RANK[cat]).word : String(cat || 'not reported').replace(/_/g, ' '); }

  function riverCard(g, now) {
    var st = riverStyle(g.rank), o = g.obs || {}, f = g.fc;
    var flow = o.flow != null && o.flowUnit === 'kcfs' ? Math.round(o.flow * 1000).toLocaleString() + ' cfs' : (o.flow != null ? o.flow + ' ' + h(o.flowUnit || '') : null);
    return '<div style="' + CARD + '">'
      + '<b style="color:' + st.col + '">RIVER GAUGE ' + h(g.lid) + '</b><br>'
      + '<span style="font-size:12px;font-weight:700">' + h(g.name) + '</span><br>'
      + '<span style="' + DIM + '">Now:</span> ' + (o.stage != null ? o.stage + ' ' + h(o.unit || 'ft') + ', ' : '') + h(catWord(o.cat))
      + (o.time ? ' <span style="' + DIM + '">(' + h(ago(o.time, now)) + ')</span>' : '') + '<br>'
      + (flow ? '<span style="' + DIM + '">Flow:</span> ' + flow + '<br>' : '')
      + (f ? '<span style="' + DIM + '">Forecast:</span> ' + (f.stage != null ? f.stage + ' ' + h(f.unit || 'ft') + ', ' : '') + h(catWord(f.cat)) + (f.time ? ' by ' + h(dayTime(f.time)) : '') + '<br>' : '')
      + (/^[A-Z0-9]{3,8}$/.test(g.lid) ? '<a href="https://water.noaa.gov/gauges/' + g.lid.toLowerCase() + '" target="_blank" rel="noopener" style="color:#5BA4CF">Hydrograph and flood impacts (NOAA)</a><br>' : '')
      + '<span style="color:#666;font-size:8px">Source: NOAA National Water Prediction Service. Stages are provisional.</span>'
      + '</div>';
  }

  var rivers = makeLayer('rivers', 5 * 60e3, async function (live, L) {
    var b = viewBox();
    var j = await getJson(FN + 'rivers&bbox=' + b.join(','), 20000);
    if (!live()) return { cancelled: true };
    L.clear();
    var now = Date.now();
    (j.gauges || []).forEach(function (g) {
      var st = riverStyle(g.rank);
      L.ents.push(V.entities.add({                                                     // eslint-disable-line no-undef
        name: 'River gauge ' + g.lid,
        position: Cesium.Cartesian3.fromDegrees(g.lon, g.lat),                         // eslint-disable-line no-undef
        point: { pixelSize: st.px, color: Cesium.Color.fromCssColorString(st.col).withAlpha(g.rank >= 1 ? 0.95 : 0.7), // eslint-disable-line no-undef
          outlineColor: Cesium.Color.BLACK.withAlpha(0.6), outlineWidth: 1,             // eslint-disable-line no-undef
          scaleByDistance: new Cesium.NearFarScalar(5e4, 1.3, 4e6, 0.6), disableDepthTestDistance: 5e6 }, // eslint-disable-line no-undef
        description: riverCard(g, now)
      }));
    });
    var c = j.counts || {};
    var flooding = (c.minor || 0) + (c.moderate || 0) + (c.major || 0);
    var worst = c.major ? 4 : c.moderate ? 3 : c.minor ? 2 : c.action ? 1 : 0;
    say(riverStyle(worst).col, 'Rivers: ' + (c.reporting || 0) + ' gauges reporting'
      + (j.floodingOnly ? ' (zoom in to see every gauge)' : '')
      + ', ' + flooding + ' in flood, ' + (c.action || 0) + ' at action stage (NOAA)');
    tick();
    if (!L.moveSub) {
      var t = null;
      L.moveSub = V.camera.moveEnd.addEventListener(function () {                      // eslint-disable-line no-undef
        if (!on('rivers')) return;
        clearTimeout(t); t = setTimeout(function () { rivers.load(); }, 1500);
      });
    }
    return { ok: true, n: (j.gauges || []).length, flooding: flooding };
  });

  // ═══ SMOKE (HMS) ═══
  var SMOKE = {
    light: { fill: 'rgba(200,200,200,0.22)', word: 'Light' },
    medium: { fill: 'rgba(150,150,150,0.34)', word: 'Medium' },
    heavy: { fill: 'rgba(95,95,95,0.5)', word: 'Heavy' },
    unknown: { fill: 'rgba(180,180,180,0.2)', word: 'Unclassified' }
  };

  function hierarchy(rings) {
    var C = Cesium;                                                                     // eslint-disable-line no-undef
    var flat = function (r) { var a = []; r.forEach(function (p) { a.push(p[0], p[1]); }); return C.Cartesian3.fromDegreesArray(a); };
    return new C.PolygonHierarchy(flat(rings[0]), rings.slice(1).map(function (r) { return new C.PolygonHierarchy(flat(r)); }));
  }

  var smoke = makeLayer('smoke', 15 * 60e3, async function (live, L) {
    var j = await getJson(FN + 'smoke', 25000);
    if (!live()) return { cancelled: true };
    L.clear();
    var when = j.today ? 'today' : 'yesterday (today\'s analysis is not out yet)';
    (j.polys || []).forEach(function (p) {
      var s = SMOKE[p.density] || SMOKE.unknown;
      var card = '<div style="' + CARD + '">'
        + '<b style="color:#c8ccd6">SMOKE: ' + h(s.word.toUpperCase()) + '</b><br>'
        + (p.start ? '<span style="' + DIM + '">Seen:</span> ' + h(dayTime(p.start)) + (p.end ? ' to ' + h(hhmm(p.end)) : '') + '<br>' : '')
        + (p.sat ? '<span style="' + DIM + '">Satellite:</span> ' + h(p.sat) + '<br>' : '')
        + '<span style="' + DIM + '">Analysis:</span> ' + h(j.day) + ', ' + h(when) + '<br>'
        + '<span style="color:#888;font-size:9px">Drawn by NOAA analysts from satellite pictures. It shows smoke anywhere in the air column, so it can be overhead without reaching the ground. Check Air Quality for what people breathe.</span><br>'
        + '<span style="color:#666;font-size:8px">Source: NOAA/NESDIS Hazard Mapping System.</span>'
        + '</div>';
      (p.polygons || []).forEach(function (rings) {
        L.ents.push(V.entities.add({                                                   // eslint-disable-line no-undef
          name: s.word + ' smoke',
          polygon: { hierarchy: hierarchy(rings), material: Cesium.Color.fromCssColorString(s.fill), height: 0, outline: false }, // eslint-disable-line no-undef
          description: card
        }));
      });
    });
    var c = j.counts || {};
    if (!(j.polys || []).length) say('#7d8590', 'Smoke: no smoke plumes drawn by NOAA for ' + j.day);
    else say('#9aa0a6', 'Smoke: ' + (c.heavy || 0) + ' heavy, ' + (c.medium || 0) + ' medium, ' + (c.light || 0) + ' light plumes, ' + when + ' (NOAA HMS)');
    tick();
    return { ok: true, n: (j.polys || []).length };
  });

  // ═══ AIRPORTS (FAA NAS status) ═══
  var AIRPORT = {
    ground_stop: { col: '#DA3633', word: 'Ground stop' },
    closure: { col: '#c86bff', word: 'Closed' },
    ground_delay: { col: '#ff9a3c', word: 'Ground delay program' },
    delay: { col: '#E8B339', word: 'Delays' },
    restriction: { col: '#6e7681', word: 'Restricted to some traffic' }
  };

  function itemText(it) {
    var r = it.reason ? ' Reason: ' + it.reason + '.' : '';
    if (it.kind === 'ground_delay') return 'Ground delay program: average ' + (it.avg || 'n/a') + (it.max ? ', up to ' + it.max : '') + '.' + r;
    if (it.kind === 'ground_stop') return 'Ground stop' + (it.end ? ' until ' + it.end : '') + '.' + r;
    if (it.kind === 'closure') return 'Closed' + (it.start ? ' from ' + it.start : '') + (it.reopen ? ', reopens ' + it.reopen : '') + '.' + r;
    if (it.kind === 'restriction') return 'Closed to some traffic only (NOTAM)' + (it.reopen ? ' until ' + it.reopen : '') + '.' + r;
    var span = it.min && it.max ? it.min + ' to ' + it.max : (it.max || it.min || '');
    return (it.dir ? it.dir.charAt(0).toUpperCase() + it.dir.slice(1) + ' delays' : 'Delays') + (span ? ' of ' + span : '') + (it.trend ? ', ' + it.trend : '') + '.' + r;
  }

  var airports = makeLayer('airports', 2 * 60e3, async function (live, L) {
    var j = await getJson(FN + 'airports', 20000);
    if (!live()) return { cancelled: true };
    L.clear();
    var placed = 0, serious = 0;
    (j.airports || []).forEach(function (a) {
      if (a.lat == null || a.lon == null) return;
      var st = AIRPORT[a.worst] || AIRPORT.delay;
      if (a.worst !== 'restriction') serious++;
      placed++;
      L.ents.push(V.entities.add({                                                     // eslint-disable-line no-undef
        name: a.arpt + ' ' + st.word,
        position: Cesium.Cartesian3.fromDegrees(a.lon, a.lat),                         // eslint-disable-line no-undef
        point: { pixelSize: a.worst === 'restriction' ? 6 : 11, color: Cesium.Color.fromCssColorString(st.col).withAlpha(0.95), // eslint-disable-line no-undef
          outlineColor: Cesium.Color.BLACK.withAlpha(0.7), outlineWidth: 1.5, disableDepthTestDistance: 5e6 }, // eslint-disable-line no-undef
        label: a.worst === 'restriction' ? undefined : { text: a.arpt, font: '600 11px JetBrains Mono, monospace', fillColor: Cesium.Color.fromCssColorString(st.col), // eslint-disable-line no-undef
          outlineColor: Cesium.Color.BLACK, outlineWidth: 3, style: Cesium.LabelStyle.FILL_AND_OUTLINE, pixelOffset: new Cesium.Cartesian2(0, -16), // eslint-disable-line no-undef
          scaleByDistance: new Cesium.NearFarScalar(1e5, 1.1, 6e6, 0.6), disableDepthTestDistance: 5e6 }, // eslint-disable-line no-undef
        description: '<div style="' + CARD + '">'
          + '<b style="color:' + st.col + '">' + h(a.arpt) + (a.name ? ' · ' + h(a.name) : '') + '</b><br>'
          + a.items.map(function (it) { return '<span style="color:' + (AIRPORT[it.kind] || AIRPORT.delay).col + '">&#9679;</span> ' + h(itemText(it)); }).join('<br>') + '<br>'
          + (j.faaUpdated ? '<span style="' + DIM + '">FAA update:</span> ' + h(j.faaUpdated) + '<br>' : '')
          + '<span style="color:#666;font-size:8px">Source: FAA ATCSCC NAS status. Check with the airline before you travel.</span>'
          + '</div>'
      }));
    });
    var miss = (j.unplaced || []).length;
    if (!serious) say('#3FB950', 'Airports: no FAA ground stops, delay programs or closures right now' + (placed ? ' (' + placed + ' partial restrictions)' : ''));
    else say('#ff9a3c', 'Airports: ' + serious + ' with FAA delays, stops or closures' + (miss ? '; not placed on the map: ' + (j.unplaced || []).join(', ') : ''));
    tick();
    return { ok: true, n: placed, serious: serious };
  });

  // ═══ BUOYS (NDBC) ═══
  // coloured by wave height in feet; stations without a wave sensor are blue
  function buoyColor(wvhtM) {
    var f = ft(wvhtM);
    if (f == null) return '#5BA4CF';
    if (f < 3) return '#3FB950';
    if (f < 6) return '#E8B339';
    if (f < 10) return '#ff9a3c';
    if (f < 15) return '#ff4d3a';
    return '#c86bff';
  }

  function buoyCard(b, now) {
    var rows = [];
    if (b.wspd != null) rows.push(['Wind', (b.wdir != null ? b.wdir + '° ' : '') + kt(b.wspd) + ' kt' + (b.gst != null ? ', gusts ' + kt(b.gst) + ' kt' : '')]);
    if (b.wvht != null) rows.push(['Waves', ft(b.wvht) + ' ft' + (b.dpd != null ? ' every ' + b.dpd + ' s' : '') + (b.mwd != null ? ' from ' + b.mwd + '°' : '')]);
    if (b.pres != null) rows.push(['Pressure', b.pres + ' hPa' + (b.ptdy != null ? ' (' + (b.ptdy > 0 ? '+' : '') + b.ptdy + ' in 3 h)' : '')]);
    if (b.atmp != null) rows.push(['Air', degF(b.atmp) + '°F']);
    if (b.wtmp != null) rows.push(['Water', degF(b.wtmp) + '°F']);
    if (b.dewp != null) rows.push(['Dew point', degF(b.dewp) + '°F']);
    if (b.vis != null) rows.push(['Visibility', b.vis + ' nmi']);
    if (b.tide != null) rows.push(['Tide', b.tide + ' ft']);
    return '<div style="' + CARD + '">'
      + '<b style="color:' + buoyColor(b.wvht) + '">BUOY / STATION ' + h(b.id) + '</b><br>'
      + rows.map(function (r) { return '<span style="' + DIM + '">' + h(r[0]) + ':</span> ' + h(r[1]); }).join('<br>') + '<br>'
      + '<span style="' + DIM + '">Observed:</span> ' + h(dayTime(b.time)) + ' (' + h(ago(b.time, now)) + ')<br>'
      + (/^[A-Z0-9]{4,6}$/.test(b.id) ? '<a href="https://www.ndbc.noaa.gov/station_page.php?station=' + b.id.toLowerCase() + '" target="_blank" rel="noopener" style="color:#5BA4CF">Station history (NOAA NDBC)</a><br>' : '')
      + '<span style="color:#666;font-size:8px">Source: NOAA National Data Buoy Center.</span>'
      + '</div>';
  }

  var buoys = makeLayer('buoys', 10 * 60e3, async function (live, L) {
    var j = await getJson(FN + 'buoys', 20000);
    if (!live()) return { cancelled: true };
    L.clear();
    var now = Date.now(), big = 0;
    (j.buoys || []).forEach(function (b) {
      if (ft(b.wvht) >= 10) big++;
      L.ents.push(V.entities.add({                                                     // eslint-disable-line no-undef
        name: 'Buoy ' + b.id,
        position: Cesium.Cartesian3.fromDegrees(b.lon, b.lat),                         // eslint-disable-line no-undef
        point: { pixelSize: b.wvht != null ? 7 : 5, color: Cesium.Color.fromCssColorString(buoyColor(b.wvht)).withAlpha(0.9), // eslint-disable-line no-undef
          outlineColor: Cesium.Color.BLACK.withAlpha(0.6), outlineWidth: 1,             // eslint-disable-line no-undef
          scaleByDistance: new Cesium.NearFarScalar(1e5, 1.3, 8e6, 0.6), disableDepthTestDistance: 5e6 }, // eslint-disable-line no-undef
        description: buoyCard(b, now)
      }));
    });
    say(big ? '#ff4d3a' : '#5BA4CF', 'Buoys: ' + (j.buoys || []).length + ' stations reporting in the last 6 h' + (big ? ', ' + big + ' with waves of 10 ft or more' : '') + ' (NOAA NDBC)');
    tick();
    return { ok: true, n: (j.buoys || []).length, big: big };
  });

  window.BDOCSensors = {
    rivers: rivers, smoke: smoke, airports: airports, buoys: buoys,
    _pure: { riverStyle: riverStyle, catWord: catWord, riverCard: riverCard, buoyColor: buoyColor, buoyCard: buoyCard,
      itemText: itemText, clampBox: clampBox, kt: kt, ft: ft, degF: degF, ago: ago, CONUS: CONUS }
  };
})();
