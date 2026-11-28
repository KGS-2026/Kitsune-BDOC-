// ============================================================
// BDOC ANALYST — p217
// The search bar and Kitsune AI become an analyst console over every live layer:
//   - type BQL (type:air is:mil near:"Norfolk"~80km) or plain English
//     ("military aircraft within 50 miles of Norfolk in the last 2 hours")
//   - Enter runs it against the object index; results list, fly-to, a cited brief
//     (every line names its feed and how fresh it is), save as an alert rule, and a
//     case file export (GeoJSON for QGIS, KML for ATAK/Google Earth, CSV, Markdown).
// No model, no API cost, nothing leaves the browser except a place name you typed,
// geocoded once on Enter and cached.
// brief() and the exporters are pure for node:test.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
(function (root) {
  'use strict';
  const Q = () => root.BDOCQuery, ONT = () => root.BDOCOntology, RULES = () => root.BDOCRules;
  const GEO_KEY = 'bdoc_geo_cache_v1', GEO_MAX = 200;
  const ICON = { air: '✈', vessel: '⚓', quake: '◉', fire: '\u{1F525}', sat: '✦', conflict: '⚔', battle: '⚔', event: '⚠' };
  const COLOR = { air: 'var(--bl)', vessel: '#4FC3F7', quake: '#ff9900', fire: '#ff5500', sat: '#B388FF', conflict: 'var(--rd)', battle: 'var(--rd)', event: 'var(--yl)' };
  const TYPE_WORD = { air: ['aircraft', 'aircraft'], vessel: ['vessel', 'vessels'], quake: ['earthquake', 'earthquakes'], fire: ['fire detection', 'fire detections'], sat: ['satellite', 'satellites'], conflict: ['conflict marker', 'conflict markers'], battle: ['battle marker', 'battle markers'], event: ['behaviour event', 'behaviour events'] };

  function escH(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function ago(ts, now) {
    if (!ts) return 'time unknown';
    const s = Math.max(0, Math.round(((now || Date.now()) - ts) / 1000));
    if (s < 90) return s + ' s ago';
    if (s < 5400) return Math.round(s / 60) + ' min ago';
    if (s < 129600) return Math.round(s / 3600) + ' h ago';
    return Math.round(s / 86400) + ' d ago';
  }
  function facts(o) {
    const p = o.props || {}, f = [];
    if (o.type === 'air') { if (o.alt != null) f.push(Math.round(o.alt).toLocaleString('en-US') + ' ft'); if (o.spd != null) f.push(Math.round(o.spd) + ' kt'); if (p.squawk) f.push('squawk ' + p.squawk); if (p.model || p.desc) f.push(p.model || p.desc); }
    else if (o.type === 'vessel') { if (o.spd != null) f.push(o.spd.toFixed(1) + ' kt'); if (p.dest) f.push('to ' + p.dest); if (p.mmsi) f.push('MMSI ' + p.mmsi); }
    else if (o.type === 'quake') { if (p.depth != null) f.push(p.depth.toFixed(0) + ' km deep'); }
    else if (o.type === 'fire') { if (p.frp != null) f.push(p.frp.toFixed(0) + ' MW'); if (p.conf) f.push('confidence ' + p.conf); }
    else if (o.type === 'sat') { if (p.altKm != null) f.push(Math.round(p.altKm) + ' km up'); if (p.group) f.push(p.group); }
    else if (o.type === 'event') { if (p.gapMin != null) f.push('silent ' + Math.round(p.gapMin) + ' min'); if (p.durMin != null) f.push(Math.round(p.durMin) + ' min together'); if (p.kn != null) f.push('implied ' + Math.round(p.kn) + ' kt'); }
    return f;
  }

  // ---------- cited brief (pure) ----------
  function brief(res, opts) {
    opts = opts || {};
    const now = opts.now || Date.now();
    const m = res.matches || [], total = res.total != null ? res.total : m.length;
    const sources = [], srcIdx = {};
    m.forEach(o => {
      const k = o.src || 'unknown';
      if (!(k in srcIdx)) { srcIdx[k] = sources.length; sources.push({ name: k, n: 0, newest: 0, inferred: false }); }
      const s = sources[srcIdx[k]]; s.n++; if (o.ts && o.ts > s.newest) s.newest = o.ts; if (o.inferred) s.inferred = true;
    });
    const cite = o => srcIdx[o.src || 'unknown'] + 1;
    const lines = [];
    if (!total) {
      lines.push('Nothing on the loaded layers matches right now.');
      if (res.unresolved && res.unresolved.length) lines.push('Could not place: ' + res.unresolved.join(', ') + '. Try a fuller name or lat,lon.');
      return { total, lines, sources, text: lines.join('\n'), md: lines.join('\n') };
    }
    const byType = {};
    m.forEach(o => { byType[o.type] = (byType[o.type] || 0) + 1; });
    const parts = Object.keys(byType).sort((a, b) => byType[b] - byType[a]).map(t => byType[t] + ' ' + (TYPE_WORD[t] ? TYPE_WORD[t][byType[t] === 1 ? 0 : 1] : t));
    lines.push(total + (total === 1 ? ' match' : ' matches') + (total > m.length ? ' (showing ' + m.length + ')' : '') + ': ' + parts.join(', ') + '.');
    const mil = m.filter(o => o.tags && o.tags.indexOf('mil') >= 0).length;
    if (mil && mil < m.length) lines.push(mil + ' flagged military.');
    const emerg = m.filter(o => o.tags && o.tags.indexOf('emergency') >= 0);
    emerg.slice(0, 3).forEach(o => lines.push('EMERGENCY: ' + o.name + ' squawking ' + o.props.squawk + ' [' + cite(o) + ']'));
    const top = m.slice(0, opts.top || 5);
    top.forEach((o, i) => {
      const d = res.distances && res.distances[i] != null ? Math.round(res.distances[i]) + ' km away' : null;
      const bits = [o.name].concat(facts(o)); if (d) bits.push(d);
      bits.push(ago(o.ts, now));
      lines.push('- ' + bits.join(', ') + (o.inferred ? ' (inferred by BDOC analytics, not confirmed)' : '') + ' [' + cite(o) + ']');
    });
    const tss = m.map(o => o.ts).filter(Boolean);
    if (tss.length > 1) lines.push('Time span of matches: ' + ago(Math.min.apply(null, tss), now) + ' to ' + ago(Math.max.apply(null, tss), now) + '.');
    if (res.unresolved && res.unresolved.length) lines.push('Could not place: ' + res.unresolved.join(', ') + ' (those parts matched nothing).');
    const srcLines = sources.map((s, i) => '[' + (i + 1) + '] ' + s.name + ': ' + s.n + ' object' + (s.n === 1 ? '' : 's') + (s.newest ? ', newest ' + ago(s.newest, now) : '') + (s.inferred ? ', derived' : ''));
    const text = lines.join('\n') + '\nSources:\n' + srcLines.join('\n');
    return { total, lines, sources, srcLines, text, md: lines.join('\n') + '\n\n**Sources**\n\n' + srcLines.map(l => '- ' + l).join('\n') };
  }

  // ---------- case file exporters (pure) ----------
  const COLS = ['id', 'type', 'name', 'lat', 'lon', 'alt_ft', 'spd_kt', 'hdg', 'time_utc', 'source', 'tags', 'inferred'];
  function row(o) {
    return [o.id, o.type, o.name, +o.lat.toFixed(6), +o.lon.toFixed(6), o.alt, o.spd, o.hdg, o.ts ? new Date(o.ts).toISOString() : '', o.src, (o.tags || []).join(' '), o.inferred ? 'yes' : ''];
  }
  function toCSV(objs) {
    const cell = v => { if (v == null) return ''; let s = String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const propKeys = [];
    objs.forEach(o => Object.keys(o.props || {}).forEach(k => { if (propKeys.indexOf(k) < 0) propKeys.push(k); }));
    const head = COLS.concat(propKeys);
    return [head.join(',')].concat(objs.map(o => row(o).concat(propKeys.map(k => (o.props || {})[k])).map(cell).join(','))).join('\r\n') + '\r\n';
  }
  function toGeoJSON(objs, meta) {
    return JSON.stringify({
      type: 'FeatureCollection',
      bdoc: Object.assign({ generator: 'Kitsune BDOC p217', exported: new Date().toISOString() }, meta || {}),
      features: objs.map(o => ({
        type: 'Feature', id: o.id,
        geometry: { type: 'Point', coordinates: [+o.lon.toFixed(6), +o.lat.toFixed(6)] },
        properties: Object.assign({ type: o.type, name: o.name, alt_ft: o.alt, spd_kt: o.spd, hdg: o.hdg, time: o.ts ? new Date(o.ts).toISOString() : null, source: o.src, tags: o.tags || [], inferred: !!o.inferred }, o.props || {})
      }))
    }, null, 1);
  }
  function xml(s) { return String(s == null ? '' : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c])); }
  function toKML(objs, title) {
    const pm = objs.map(o => '  <Placemark>\n    <name>' + xml(o.name) + '</name>\n    <description>' + xml([o.type].concat(facts(o)).concat([o.src, o.ts ? new Date(o.ts).toISOString() : '', o.inferred ? 'inferred' : '']).filter(Boolean).join(' | ')) + '</description>\n' +
      (o.ts ? '    <TimeStamp><when>' + new Date(o.ts).toISOString() + '</when></TimeStamp>\n' : '') +
      '    <Point><coordinates>' + o.lon.toFixed(6) + ',' + o.lat.toFixed(6) + ',0</coordinates></Point>\n  </Placemark>').join('\n');
    return '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2">\n<Document>\n  <name>' + xml(title || 'BDOC case file') + '</name>\n' + pm + '\n</Document>\n</kml>\n';
  }
  function toMarkdown(res, query, b, now) {
    now = now || Date.now();
    b = b || brief(res, { now });
    const mdc = s => String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
    const rows = (res.matches || []).map((o, i) => '| ' + (i + 1) + ' | ' + mdc(o.type) + ' | ' + mdc(o.name) + ' | ' + o.lat.toFixed(4) + ', ' + o.lon.toFixed(4) + ' | ' + mdc(facts(o).join(', ')) + ' | ' + (o.ts ? new Date(o.ts).toISOString().slice(0, 16).replace('T', ' ') + 'Z' : '') + ' | ' + mdc(o.src) + (o.inferred ? ' (inferred)' : '') + ' |');
    return '# BDOC case file\n\n' +
      '- **Query:** `' + String(query).replace(/`/g, "'") + '`\n' +
      '- **Run:** ' + new Date(now).toISOString().slice(0, 16).replace('T', ' ') + 'Z\n' +
      '- **Matches:** ' + (res.total != null ? res.total : rows.length) + '\n\n' +
      '## Brief\n\n' + b.md + '\n\n## Objects\n\n| # | Type | Name | Position | Facts | Time (UTC) | Source |\n|---|---|---|---|---|---|---|\n' + rows.join('\n') + '\n\n' +
      '_Generated by Kitsune BDOC from open sources. Lines marked inferred come from BDOC analytics, not from the source feed. Check before acting._\n';
  }

  // ---------- page glue ----------
  function geoCache() { try { return JSON.parse(root.localStorage.getItem(GEO_KEY) || '{}') || {}; } catch (_) { return {}; } }
  function geoSave(c) {
    try { const ks = Object.keys(c); if (ks.length > GEO_MAX) ks.sort((a, b) => (c[a].t || 0) - (c[b].t || 0)).slice(0, ks.length - GEO_MAX).forEach(k => delete c[k]); root.localStorage.setItem(GEO_KEY, JSON.stringify(c)); } catch (_) { }
  }
  async function resolvePlaces(names) {
    const out = {}, cache = geoCache();
    const zones = (root.WatchZones && root.WatchZones.zones) || [];
    for (const n of names || []) {
      const z = zones.find(z => String(z.name || '').toLowerCase() === n);
      if (z) { out[n] = { lat: z.lat, lon: z.lon, label: z.name }; continue; }
      if (cache[n]) { out[n] = cache[n]; continue; }
      try {
        const r = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' + encodeURIComponent(n), { signal: AbortSignal.timeout(8000) });
        const d = r.ok ? await r.json() : [];
        if (d && d[0]) { out[n] = cache[n] = { lat: +d[0].lat, lon: +d[0].lon, label: String(d[0].display_name || n).split(',').slice(0, 2).join(','), t: Date.now() }; }
      } catch (_) { }
    }
    geoSave(cache);
    return out;
  }
  function viewBox() {
    try { const C = root.Cesium, r = root.V.camera.computeViewRectangle(); if (!r) return null; return { w: C.Math.toDegrees(r.west), s: C.Math.toDegrees(r.south), e: C.Math.toDegrees(r.east), n: C.Math.toDegrees(r.north) }; } catch (_) { return null; }
  }
  function zoneList() { return ((root.WatchZones && root.WatchZones.zones) || []).map(z => ({ name: z.name, lat: z.lat, lon: z.lon, radKm: z.radKm })); }
  function whereAmI() {
    return new Promise(res => {
      if (root._bdocMe) return res(root._bdocMe);
      if (!root.navigator || !root.navigator.geolocation) return res(null);
      root.navigator.geolocation.getCurrentPosition(p => { root._bdocMe = { lat: p.coords.latitude, lon: p.coords.longitude }; res(root._bdocMe); }, () => res(null), { timeout: 8000, maximumAge: 600000 });
    });
  }

  // What should the search bar / chat treat as a query? Returns { bql, interpreted } or null.
  function interpret(q, strict) {
    q = String(q || '').trim();
    if (q.length < 3) return null;
    if (Q().looksLikeQuery(q)) return { bql: q, interpreted: false };
    const words = q.split(/\s+/).length;
    if (words < 2) return null;
    const nl = Q().fromNatural(q);
    if (!nl.confident) return null;
    // in chat, a bare layer word ("ships", "aircraft history") stays with the existing briefs
    if (strict && (!(nl.types.length || nl.tags.length) || !nl.clauses.some(c => !/^type:/.test(c)))) return null;
    return { bql: nl.bql, interpreted: true };
  }

  let _last = null;
  async function run(q, opts) {
    opts = opts || {};
    const it = interpret(q, opts.strict);
    if (!it) return null;
    const parsed = Q().parse(it.bql);
    const ctx = { view: viewBox(), zones: zoneList(), now: Date.now() };
    ctx.places = await resolvePlaces(parsed.places);
    if (/near:me\b/i.test(it.bql)) ctx.me = await whereAmI();
    const objs = ONT().snapshot(true);
    const res = Q().run(parsed, objs, ctx);
    _last = { q, bql: it.bql, interpreted: it.interpreted, parsed, res, ctx, at: Date.now(), indexed: objs.length };
    return _last;
  }

  function box() { return root.document && root.document.getElementById('searchResults'); }
  const BTN = 'padding:3px 7px;background:rgba(45,114,210,0.10);border:1px solid var(--bdr);border-radius:3px;color:var(--t2);font-family:var(--m);font-size:8px;letter-spacing:.5px;cursor:pointer';
  function render(r) {
    const el = box(); if (!el) return;
    const res = r.res, now = Date.now();
    const head = '<div style="padding:7px 10px;border-bottom:1px solid var(--bdr);font-family:var(--m);font-size:9px;color:var(--t2)">' +
      '<b style="color:var(--t1)">' + res.total.toLocaleString('en-US') + '</b> of ' + r.indexed.toLocaleString('en-US') + ' live objects match' +
      (r.interpreted ? '<div style="color:var(--t3);font-size:8px;margin-top:2px">Read as <code style="color:var(--gn)">' + escH(r.bql) + '</code></div>' : '') +
      (res.unresolved.length ? '<div style="color:var(--yl);font-size:8px;margin-top:2px">Could not place: ' + escH(res.unresolved.join(', ')) + '</div>' : '') +
      (res.parsed.errors.length ? '<div style="color:var(--yl);font-size:8px;margin-top:2px">' + escH(res.parsed.errors.join('; ')) + '</div>' : '') +
      '<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:6px">' +
      '<button style="' + BTN + '" onclick="BDOCAnalyst.ui.brief()">BRIEF</button>' +
      '<button style="' + BTN + '" onclick="BDOCAnalyst.ui.fit()">SHOW ALL</button>' +
      '<button style="' + BTN + '" onclick="BDOCAnalyst.ui.rule(\'new\')">ALERT ON NEW</button>' +
      '<button style="' + BTN + '" onclick="BDOCAnalyst.ui.rule(\'count\')">ALERT ON COUNT</button>' +
      '<button style="' + BTN + '" onclick="BDOCAnalyst.ui.textMe()" title="Alerts by Telegram, ntfy, email or webhook, with BDOC closed">TEXT ME</button>' +
      '<button style="' + BTN + '" onclick="BDOCAnalyst.ui.exp(\'geojson\')">GEOJSON</button>' +
      '<button style="' + BTN + '" onclick="BDOCAnalyst.ui.exp(\'kml\')">KML</button>' +
      '<button style="' + BTN + '" onclick="BDOCAnalyst.ui.exp(\'csv\')">CSV</button>' +
      '<button style="' + BTN + '" onclick="BDOCAnalyst.ui.exp(\'md\')">CASE FILE</button>' +
      '</div></div><div id="bdocAnalystBrief"></div>';
    const rows = res.matches.slice(0, 60).map((o, i) => {
      const d = res.distances[i] != null ? Math.round(res.distances[i]) + ' km' : ago(o.ts, now);
      return '<div data-ari="' + i + '" onclick="BDOCAnalyst.ui.fly(' + i + ')" style="padding:5px 10px;cursor:pointer;border-bottom:1px solid var(--bdr);font-family:var(--m);font-size:9px;color:var(--t2);display:flex;align-items:center;gap:6px" onmouseenter="this.style.background=\'rgba(45,114,210,0.08)\'" onmouseleave="this.style.background=\'none\'">' +
        '<span style="color:' + (COLOR[o.type] || 'var(--t3)') + ';font-size:11px">' + (ICON[o.type] || '•') + '</span>' +
        '<span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escH(o.name) + (o.inferred ? ' <span style="color:var(--yl);font-size:7px">INFERRED</span>' : '') + '<span style="color:var(--t3)"> ' + escH(facts(o).slice(0, 2).join(' · ')) + '</span></span>' +
        '<span style="color:var(--t3);font-size:7px;letter-spacing:.5px">' + escH(d) + '</span></div>';
    }).join('');
    el.innerHTML = head + (rows || '<div style="padding:8px 10px;font-family:var(--m);font-size:9px;color:var(--t3)">Nothing on the loaded layers matches. Turn on the layer you are asking about, or widen the radius (~100km) or time (last:24h).</div>') +
      '<div style="padding:5px 10px;font-family:var(--m);font-size:7px;color:var(--t3)">Syntax: type: is: near:"place"~50km within:view last:6h alt&gt; spd&lt; mag&gt;= OR NOT ( ) sort: limit:</div>';
    el.style.display = 'block';
    root._srCache = null; // Enter on the bar re-runs the query instead of flying to a stale result
  }
  function hint(q, it) {
    const el = box(); if (!el) return;
    el.innerHTML = '<div style="padding:7px 10px;font-family:var(--m);font-size:9px;color:var(--t2)">⏎ <b>Enter</b> to run across every live layer' +
      (it.interpreted ? '<div style="color:var(--t3);font-size:8px;margin-top:2px">Will read it as <code style="color:var(--gn)">' + escH(it.bql) + '</code></div>' : '') + '</div>';
    el.style.display = 'block';
    root._srCache = null;
  }
  function download(name, mime, body) {
    const d = root.document, blob = new Blob([body], { type: mime }), url = URL.createObjectURL(blob), a = d.createElement('a');
    a.href = url; a.download = name; d.body.appendChild(a); a.click(); d.body.removeChild(a); setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  function toast(col, m) { try { if (typeof root.af === 'function') root.af(col, m); } catch (_) { } }
  function stamp() { return new Date().toISOString().slice(0, 16).replace(/[-:T]/g, ''); }

  const ui = {
    fly(i) {
      const o = _last && _last.res.matches[i]; if (!o || !root.V) return;
      try { root.V.camera.flyTo({ destination: root.Cesium.Cartesian3.fromDegrees(o.lon, o.lat, o.type === 'sat' ? (o.props.altKm || 500) * 1000 * 3 : o.type === 'quake' ? 400000 : 60000), duration: 1.4 }); if (o.ent) root.V.selectedEntity = o.ent; } catch (_) { }
    },
    fit() {
      const m = _last && _last.res.matches; if (!m || !m.length || !root.V) return;
      const lats = m.map(o => o.lat), lons = m.map(o => o.lon), C = root.Cesium;
      try { root.V.camera.flyTo({ destination: C.Rectangle.fromDegrees(Math.min.apply(null, lons) - 0.5, Math.min.apply(null, lats) - 0.5, Math.max.apply(null, lons) + 0.5, Math.max.apply(null, lats) + 0.5), duration: 1.5 }); } catch (_) { }
    },
    brief() {
      if (!_last) return;
      const b = brief(_last.res);
      const el = root.document.getElementById('bdocAnalystBrief');
      const html = b.lines.map(l => escH(l)).join('<br>') + '<div style="margin-top:4px;color:var(--t3)">' + (b.srcLines || []).map(escH).join('<br>') + '</div>';
      if (el) el.innerHTML = '<div style="padding:7px 10px;border-bottom:1px solid var(--bdr);font-family:var(--m);font-size:8.5px;line-height:1.5;color:var(--t2)">' + html + '</div>';
      return b;
    },
    rule(mode) {
      if (!_last || !RULES()) return;
      let bql = _last.bql, threshold = 1;
      // a rule keeps the box you are looking at now, not wherever the camera is later
      if (/within:(view|screen|here)\b/i.test(bql) && _last.ctx.view) { const v = _last.ctx.view; bql = bql.replace(/within:(view|screen|here)\b/ig, 'within:bbox(' + [v.w, v.s, v.e, v.n].map(x => x.toFixed(3)).join(',') + ')'); }
      if (/near:me\b/i.test(bql) && _last.ctx.me) bql = bql.replace(/near:me\b/ig, 'near:' + _last.ctx.me.lat.toFixed(4) + ',' + _last.ctx.me.lon.toFixed(4));
      if (mode === 'count') {
        const ans = root.prompt ? root.prompt('Alert when at least how many match? (now: ' + _last.res.total + ')', String(Math.max(1, _last.res.total + 1))) : null;
        if (ans == null) return;
        threshold = parseInt(ans, 10) || 1;
      }
      const out = RULES().store().add({ name: _last.q.slice(0, 80), query: bql, mode, threshold, places: _last.ctx.places || {} });
      if (!out.ok) { toast('var(--rd)', escH(out.error)); return; }
      RULES().start();
      try { if (root.Notification && root.Notification.permission === 'default') root.Notification.requestPermission(); } catch (_) { }
      toast('var(--gn)', 'Rule saved: ' + escH(out.rule.name) + (mode === 'count' ? ' (alerts at ' + threshold + '+)' : ' (alerts on each new match)') + '. Checked every minute while BDOC is open. Type <b>rules</b> in Kitsune AI to manage.');
      return out.rule;
    },
    // p218: the same area as a radius alert that reaches the person with BDOC closed.
    textMe() {
      if (!root.BDOCAlerts) return;
      const pre = _last ? root.BDOCAlerts.fromQuery(_last.bql, _last.ctx.places || {}) : {};
      if (_last && /near:me\b/i.test(_last.bql) && _last.ctx.me) { pre.lat = _last.ctx.me.lat; pre.lon = _last.ctx.me.lon; pre.name = 'Near me'; }
      root.BDOCAlerts.open(pre);
    },
    exp(kind) {
      if (!_last) return;
      const m = _last.res.matches, name = 'bdoc-' + stamp();
      if (kind === 'geojson') download(name + '.geojson', 'application/geo+json', toGeoJSON(m, { query: _last.bql }));
      else if (kind === 'kml') download(name + '.kml', 'application/vnd.google-earth.kml+xml', toKML(m, 'BDOC: ' + _last.bql));
      else if (kind === 'csv') download(name + '.csv', 'text/csv', toCSV(m));
      else download(name + '-case-file.md', 'text/markdown', toMarkdown(_last.res, _last.bql));
    }
  };

  // Search bar hooks (index.html calls these first)
  function intercept(q) {
    const it = interpret(q, false);
    if (!it) return false;
    hint(q, it);
    return true;
  }
  function onEnter(q) {
    const it = interpret(q, false);
    if (!it) return false;
    const el = box();
    if (el) { el.innerHTML = '<div style="padding:7px 10px;font-family:var(--m);font-size:9px;color:var(--t3)">Running across live layers…</div>'; el.style.display = 'block'; }
    run(q).then(r => { if (r) render(r); }).catch(e => { console.warn('[BDOC analyst]', e); toast('var(--rd)', 'Query failed: ' + escH(e && e.message || e)); });
    return true;
  }

  // Kitsune AI chat: plain-English questions over live data, rule management.
  function chatHook(q) {
    const say = (h) => { if (typeof root.msg === 'function') root.msg('sy', h); };
    const ql = String(q || '').trim().toLowerCase();
    if (root.BDOCAlerts && root.BDOCAlerts.chatHook(q)) return true;   // p218: "text me alerts"
    if (!RULES()) return false;
    if (ql === 'rules' || ql === 'alerts' || ql === 'my rules' || ql === 'list rules') {
      const rs = RULES().store().list();
      if (!rs.length) { say('<b>ALERT RULES</b><br><br>None yet. Run a search like <b>military aircraft near Norfolk</b> in the search bar, then press <b>ALERT ON NEW</b>.'); return true; }
      say('<b>ALERT RULES</b> (checked every minute while BDOC is open)<br><br>' + rs.map((r, i) => (i + 1) + '. <b>' + escH(r.name) + '</b>' + (r.enabled ? '' : ' (paused)') + '<br><code style="font-size:9px">' + escH(r.query) + '</code><br><span style="color:var(--t3);font-size:9px">' + (r.mode === 'count' ? 'alerts at ' + r.threshold + '+' : 'alerts on each new match') + ', last match count ' + r.lastTotal + (r.lastFired ? ', last alert ' + ago(r.lastFired) : '') + '</span>').join('<br><br>') + '<br><br>Type <b>delete rule 2</b>, <b>pause rule 2</b> or <b>alert log</b>.');
      return true;
    }
    let mm = /^(delete|remove|pause|resume) rule (\d+)$/.exec(ql);
    if (mm) {
      const rs = RULES().store().list(), r = rs[+mm[2] - 1];
      if (!r) { say('No rule ' + escH(mm[2]) + '. Type <b>rules</b> to list them.'); return true; }
      if (mm[1] === 'delete' || mm[1] === 'remove') RULES().store().remove(r.id); else RULES().store().update(r.id, { enabled: mm[1] === 'resume' });
      say('Rule <b>' + escH(r.name) + '</b> ' + (mm[1] === 'pause' ? 'paused' : mm[1] === 'resume' ? 'resumed' : 'deleted') + '.');
      return true;
    }
    if (ql === 'alert log' || ql === 'rule log' || ql === 'alert history') {
      const l = RULES().store().log().slice(0, 15);
      say('<b>ALERT HISTORY</b><br><br>' + (l.length ? l.map(e => '<span style="color:var(--t3)">' + new Date(e.ts).toISOString().slice(5, 16).replace('T', ' ') + 'Z</span> <b>' + escH(e.name) + '</b>: ' + escH(e.reason) + (e.names && e.names.length ? '<br><span style="font-size:9px;color:var(--t3)">' + escH(e.names.slice(0, 5).join(', ')) + '</span>' : '')).join('<br>') : 'No alerts have fired yet.'));
      return true;
    }
    const it = interpret(q, true);
    if (!it) return false;
    say('<span style="color:var(--t3);font-size:9px">Checking live layers for <code>' + escH(it.bql) + '</code>…</span>');
    run(q, { strict: true }).then(r => {
      if (!r) return;
      const b = brief(r.res);
      say('<b>LIVE ANSWER</b><br><br>' + b.lines.map(escH).join('<br>') + '<br><br><span style="color:var(--t3);font-size:9px">' + (b.srcLines || []).map(escH).join('<br>') + '</span><br><br><span style="font-size:9px">Same query in the search bar gives the list, alerts and exports: <code>' + escH(r.bql) + '</code></span>');
    }).catch(e => say('<b>Query failed.</b> ' + escH(e && e.message || e)));
    return true;
  }

  const api = { brief, toCSV, toGeoJSON, toKML, toMarkdown, facts, ago, interpret, run, render, intercept, onEnter, chatHook, resolvePlaces, ui, last: () => _last, VERSION: 'p217' };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) {
    root.BDOCAnalyst = api;
    // rules saved in an earlier visit start checking once the page has data
    if (root.document && root.setTimeout) root.setTimeout(() => { try { if (RULES() && RULES().store().list().some(r => r.enabled)) RULES().start(); } catch (_) { } }, 15000);
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
