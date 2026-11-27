// ============================================================
// BDOC p211 MODULE: layers-open.js — free open-data layers
//   spcoutlook : NOAA Storm Prediction Center Day 1 severe-storm outlook (US, public domain)
//   radiation  : Safecast citizen radiation readings near the view (CC0)
//   ucdp       : UCDP organized-violence events (CC BY 4.0, needs UCDP_TOKEN server-side)
// Depends on the page's shared scope at call time: V, Cesium, layers, esc, af, us, EventLog,
// and the entity arrays declared in index.html: spcEnts, radEnts, ucdpEnts.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================

(function () {
  'use strict';

  const MONO = 'font-family:\'JetBrains Mono\',monospace;font-size:11px;padding:10px;background:#0a0e14;border-radius:2px;line-height:1.6;color:#c8ccd6';
  const clear = (arr) => { (arr || []).forEach(e => { try { V.entities.remove(e); } catch (_) {} }); };
  const safeColor = (c, fb) => (/^#[0-9a-f]{6}$/i.test(String(c || '')) ? c : fb);

  // ═══ SPC DAY 1 CONVECTIVE OUTLOOK ═══
  // SPC risk levels, lowest to highest. DN is SPC's own sort number; we fall back to this order.
  const SPC_ORDER = { TSTM: 2, MRGL: 3, SLGT: 4, ENH: 5, MDT: 6, HIGH: 8 };
  const SPC_NAME = { TSTM: 'General thunderstorms', MRGL: 'Marginal risk (1 of 5)', SLGT: 'Slight risk (2 of 5)', ENH: 'Enhanced risk (3 of 5)', MDT: 'Moderate risk (4 of 5)', HIGH: 'High risk (5 of 5)' };
  const SPC_FALLBACK = { TSTM: '#C1E9C1', MRGL: '#66A366', SLGT: '#FFE066', ENH: '#FFA366', MDT: '#E06666', HIGH: '#EE99EE' };

  function spcTime(s) {
    // SPC stamps look like 202611271300 (UTC). Show "27 Nov 13:00Z".
    const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(String(s || ''));
    if (!m) return '';
    const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+m[2] - 1] || m[2];
    return (+m[3]) + ' ' + mon + ' ' + m[4] + ':' + m[5] + 'Z';
  }

  function ringsOf(g) {
    if (!g) return [];
    if (g.type === 'Polygon') return [g.coordinates];
    if (g.type === 'MultiPolygon') return g.coordinates;
    return [];
  }

  function toHierarchy(rings) {
    const outer = (rings[0] || []).flatMap(pt => [pt[0], pt[1]]);
    if (outer.length < 6) return null;
    const holes = rings.slice(1).filter(r => r && r.length >= 3)
      .map(r => new Cesium.PolygonHierarchy(Cesium.Cartesian3.fromDegreesArray(r.flatMap(pt => [pt[0], pt[1]]))));
    return { hierarchy: new Cesium.PolygonHierarchy(Cesium.Cartesian3.fromDegreesArray(outer), holes), flat: outer };
  }

  window.loadSpcOutlook = async function () {
    clear(spcEnts); spcEnts = [];
    try {
      const r = await fetch('/.netlify/functions/proxy-feed?feed=spc-day1-cat', { signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw new Error('SPC ' + r.status);
      const fc = await r.json();
      const feats = (fc && Array.isArray(fc.features)) ? fc.features.slice() : [];
      // Draw the lowest risk first so higher risks sit on top.
      const rank = f => { const p = f.properties || {}; return Number(p.DN) || SPC_ORDER[String(p.LABEL || '').toUpperCase()] || 0; };
      feats.sort((a, b) => rank(a) - rank(b));
      let areas = 0, top = '', topRank = 0, valid = '', expire = '';
      for (const f of feats) {
        const p = f.properties || {};
        const code = String(p.LABEL || '').toUpperCase();
        const name = SPC_NAME[code] || String(p.LABEL2 || code || 'Outlook area');
        const fill = safeColor(p.fill, SPC_FALLBACK[code] || '#C1E9C1');
        const edge = safeColor(p.stroke, fill);
        const z = rank(f);
        if (z > topRank) { topRank = z; top = name; }
        valid = valid || spcTime(p.VALID); expire = expire || spcTime(p.EXPIRE);
        const desc = '<div style="' + MONO + '">'
          + '<b style="color:' + fill + '">⛈ SPC DAY 1 OUTLOOK</b><br>'
          + '<span style="font-size:13px;font-weight:700">' + esc(name) + '</span><br>'
          + (spcTime(p.VALID) ? '<span style="color:#888">Valid:</span> ' + esc(spcTime(p.VALID)) + (spcTime(p.EXPIRE) ? ' to ' + esc(spcTime(p.EXPIRE)) : '') + '<br>' : '')
          + (spcTime(p.ISSUE) ? '<span style="color:#888">Issued:</span> ' + esc(spcTime(p.ISSUE)) + '<br>' : '')
          + '<span style="color:#888;font-size:9px">Source: NOAA/NWS Storm Prediction Center. U.S. government work, public domain. Forecast, not a warning: for warnings turn on Weather Warnings.</span>'
          + '</div>';
        for (const rings of ringsOf(f.geometry)) {
          const h = toHierarchy(rings);
          if (!h) continue;
          const c = Cesium.Color.fromCssColorString(fill);
          spcEnts.push(V.entities.add({
            name: 'SPC ' + name,
            polygon: { hierarchy: h.hierarchy, material: c.withAlpha(code === 'TSTM' ? 0.14 : 0.30), outline: false, zIndex: z },
            description: desc,
            show: layers.spcoutlook
          }));
          spcEnts.push(V.entities.add({
            polyline: { positions: Cesium.Cartesian3.fromDegreesArray(h.flat), width: code === 'TSTM' ? 1 : 1.8, material: Cesium.Color.fromCssColorString(edge).withAlpha(0.9), clampToGround: true, zIndex: z },
            description: desc,
            show: layers.spcoutlook
          }));
          areas++;
        }
      }
      if (!areas) { af('var(--yl)', 'SPC outlook: no thunderstorm areas in today\'s Day 1 outlook'); us(1); return; }
      af('#FFA366', 'SPC Day 1: ' + areas + ' outlook areas, highest ' + top + (valid ? ' (valid ' + valid + (expire ? ' to ' + expire : '') + ')' : ''));
      try { EventLog.add('info', 'SPC Day 1 outlook loaded: ' + areas + ' areas, highest ' + top); } catch (_) {}
      us(1);
    } catch (e) {
      console.warn('[SPC]', e);
      af('var(--yl)', 'SPC outlook: feed unavailable (' + esc(e.message) + ')');
    }
  };

  // ═══ SAFECAST RADIATION ═══
  // Readings come from volunteers' bGeigie and fixed sensors. Most report CPM from an LND 7317
  // tube; 334 CPM is about 1 µSv/h for Cs-137. That conversion is approximate.
  const CPM_PER_USVH = 334;
  let _radMove = null, _radLast = { key: '', t: 0 };

  function radView() {
    try {
      const rect = V.camera.computeViewRectangle(V.scene.globe.ellipsoid);
      if (!rect) return null;
      const n = Cesium.Math.toDegrees(rect.north), s = Cesium.Math.toDegrees(rect.south);
      let w = Cesium.Math.toDegrees(rect.west), e = Cesium.Math.toDegrees(rect.east);
      if (e < w) e += 360;
      let lon = (w + e) / 2; if (lon > 180) lon -= 360;
      const lat = (n + s) / 2;
      // half the view diagonal in metres, capped at 150 km (Safecast is dense in cities, sparse elsewhere)
      const dLat = (n - s) * 111320, dLon = (e - w) * 111320 * Math.cos(lat * Math.PI / 180);
      const dist = Math.max(5000, Math.min(150000, Math.round(Math.sqrt(dLat * dLat + dLon * dLon) / 2)));
      return { lat: +lat.toFixed(4), lon: +lon.toFixed(4), dist };
    } catch (_) { return null; }
  }

  function toUsvh(m) {
    const v = Number(m.value);
    if (!Number.isFinite(v) || v < 0) return null;
    const unit = String(m.unit || '').toLowerCase();
    if (/usv|µsv|μsv|microsievert/.test(unit)) return { usvh: v, cpm: null, approx: false };
    if (unit === 'cpm' || unit === '') return { usvh: v / CPM_PER_USVH, cpm: v, approx: true };
    return null; // other units (e.g. Bq/m3) are not comparable on this layer
  }

  function radColor(usvh) {
    if (usvh >= 1.0) return '#DA3633';     // well above background anywhere
    if (usvh >= 0.30) return '#ff7722';
    if (usvh >= 0.15) return '#E8B349';
    return '#3FB950';                       // typical natural background is about 0.05 to 0.2
  }

  window.loadRadiation = async function () {
    if (!V) return;
    const h = (V.camera.positionCartographic && V.camera.positionCartographic.height) || 0;
    if (h > 3e6) { af('var(--yl)', 'Radiation: zoom in to a region or city to load Safecast readings'); return; }
    const vw = radView();
    if (!vw) return;
    const key = vw.lat.toFixed(2) + '|' + vw.lon.toFixed(2) + '|' + Math.round(vw.dist / 5000);
    if (key === _radLast.key && Date.now() - _radLast.t < 60000) return;
    _radLast = { key, t: Date.now() };
    const since = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);
    try {
      const url = '/.netlify/functions/proxy-feed?feed=safecast&latitude=' + vw.lat + '&longitude=' + vw.lon + '&distance=' + vw.dist + '&captured_after=' + since + '&per_page=500';
      const r = await fetch(url, { signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw new Error('Safecast ' + r.status);
      const j = await r.json();
      const rows = Array.isArray(j) ? j : (j && Array.isArray(j.measurements) ? j.measurements : []);
      clear(radEnts); radEnts = [];
      let n = 0, hi = 0;
      for (const m of rows) {
        const lat = Number(m.latitude), lon = Number(m.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
        const d = toUsvh(m);
        if (!d) continue;
        const col = radColor(d.usvh);
        hi = Math.max(hi, d.usvh);
        const when = String(m.captured_at || '').slice(0, 16).replace('T', ' ');
        radEnts.push(V.entities.add({
          name: 'Safecast reading',
          position: Cesium.Cartesian3.fromDegrees(lon, lat),
          point: { pixelSize: 6, color: Cesium.Color.fromCssColorString(col).withAlpha(0.85), outlineColor: Cesium.Color.BLACK.withAlpha(0.6), outlineWidth: 1, scaleByDistance: new Cesium.NearFarScalar(1e4, 1.4, 2e6, 0.5), disableDepthTestDistance: 5e6 },
          description: '<div style="' + MONO + '">'
            + '<b style="color:' + col + '">☢ RADIATION READING (CITIZEN DATA)</b><br>'
            + '<span style="font-size:13px;font-weight:700">' + (d.approx ? '≈ ' : '') + d.usvh.toFixed(3) + ' µSv/h</span>'
            + (d.cpm != null ? ' <span style="color:#888">(' + Math.round(d.cpm) + ' CPM)</span>' : '') + '<br>'
            + (when ? '<span style="color:#888">Measured:</span> ' + esc(when) + ' UTC<br>' : '')
            + (m.location_name ? '<span style="color:#888">Place:</span> ' + esc(String(m.location_name).slice(0, 80)) + '<br>' : '')
            + (m.device_id != null ? '<span style="color:#888">Device:</span> ' + esc(String(m.device_id).slice(0, 24)) + '<br>' : '')
            + '<span style="color:#888;font-size:9px">Typical natural background is about 0.05 to 0.2 µSv/h. CPM is converted at 334 CPM per µSv/h, which is approximate. One volunteer reading is not an official measurement.</span><br>'
            + '<span style="color:#666;font-size:8px">Source: Safecast, CC0.</span>'
            + '</div>',
          show: layers.radiation
        }));
        n++;
      }
      if (!n) af('var(--yl)', 'Radiation: no Safecast readings in the last year near this view');
      else af(radColor(hi), 'Radiation: ' + n + ' Safecast readings near view, highest ' + hi.toFixed(2) + ' µSv/h (citizen data)');
      us(1);
    } catch (e) {
      console.warn('[Safecast]', e);
      af('var(--yl)', 'Radiation: Safecast unavailable (' + esc(e.message) + ')');
    }
    if (!_radMove) {
      let t = null;
      _radMove = V.camera.moveEnd.addEventListener(() => {
        if (!layers.radiation) return;
        clearTimeout(t); t = setTimeout(() => window.loadRadiation(), 1500);
      });
    }
  };

  // ═══ UCDP ORGANIZED VIOLENCE ═══
  const UCDP_COL = { 'State-based': '#DA3633', 'Non-state': '#ff7722', 'One-sided': '#c86bff', Unknown: '#888888' };

  window.loadUcdp = async function () {
    clear(ucdpEnts); ucdpEnts = [];
    try {
      const r = await fetch('/.netlify/functions/proxy-ucdp?days=120', { signal: AbortSignal.timeout(14000) });
      const j = await r.json().catch(() => ({}));
      if (r.status === 503 && j.status === 'not_configured') { af('var(--yl)', 'UCDP: needs a free UCDP access token in the site settings before it can load'); return; }
      if (r.status === 503 && j.status === 'key_rejected') { af('var(--yl)', 'UCDP: the access token was refused'); return; }
      if (!r.ok) throw new Error('UCDP ' + r.status);
      const evs = Array.isArray(j.events) ? j.events : [];
      let n = 0, deaths = 0;
      for (const e of evs) {
        if (!Number.isFinite(e.lat) || !Number.isFinite(e.lon)) continue;
        const col = UCDP_COL[e.type] || UCDP_COL.Unknown;
        const best = Number(e.best) || 0;
        deaths += best;
        ucdpEnts.push(V.entities.add({
          name: 'UCDP event',
          position: Cesium.Cartesian3.fromDegrees(e.lon, e.lat),
          point: { pixelSize: Math.min(14, 4 + Math.round(Math.log2(best + 1))), color: Cesium.Color.fromCssColorString(col).withAlpha(0.8), outlineColor: Cesium.Color.BLACK.withAlpha(0.6), outlineWidth: 1, scaleByDistance: new Cesium.NearFarScalar(1e5, 1.3, 1e7, 0.45), disableDepthTestDistance: 5e6 },
          description: '<div style="' + MONO + '">'
            + '<b style="color:' + col + '">⚔ ' + esc(e.type).toUpperCase() + ' VIOLENCE</b><br>'
            + '<span style="font-size:13px;font-weight:700">' + esc(e.a) + (e.b ? ' vs ' + esc(e.b) : '') + '</span><br>'
            + '<span style="color:#888">Date:</span> ' + esc(e.date) + (e.end && e.end !== e.date ? ' to ' + esc(e.end) : '') + '<br>'
            + '<span style="color:#888">Deaths (best estimate):</span> <b>' + best + '</b>' + (e.low != null && e.high != null ? ' <span style="color:#888">(range ' + e.low + ' to ' + e.high + ')</span>' : '') + '<br>'
            + (e.civ ? '<span style="color:#888">Civilian deaths:</span> ' + e.civ + '<br>' : '')
            + ((e.where || e.country) ? '<span style="color:#888">Where:</span> ' + esc([e.where, e.country].filter(Boolean).join(', ')) + '<br>' : '')
            + (e.src ? '<span style="color:#888;font-size:9px">Reported in: ' + esc(e.src) + '</span><br>' : '')
            + '<span style="color:#666;font-size:8px">' + esc(j.credit || 'UCDP, CC BY 4.0') + '</span>'
            + '</div>',
          show: layers.ucdp
        }));
        n++;
      }
      if (!n) { af('var(--yl)', 'UCDP: no events returned for the last 120 days'); return; }
      af('#DA3633', 'UCDP: ' + n + ' organized-violence events, ' + deaths.toLocaleString() + ' deaths (best estimate), version ' + esc(j.version || '?') + (j.truncated ? ', first 3,000 shown' : ''));
      try { EventLog.add('warn', 'UCDP layer: ' + n + ' events since ' + (j.since || '?')); } catch (_) {}
      us(1);
    } catch (e) {
      console.warn('[UCDP]', e);
      af('var(--yl)', 'UCDP: feed unavailable (' + esc(e.message) + ')');
    }
  };
})();
