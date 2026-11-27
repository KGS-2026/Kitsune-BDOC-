// p210: undersea cables from OpenStreetMap.
// TeleGeography's Submarine Cable Map data is licensed for non-commercial use only, so a paid
// app can't ship it. OSM cable geometry is ODbL: free for commercial use with the credit
// "© OpenStreetMap contributors", and a database built from it is offered under ODbL too.
// Order: the prebuilt /osm-cables.json (tools/osm-cables/build-osm-cables.js writes it), then a
// live Overpass query through /.netlify/functions/proxy-overpass, limited to the view when the
// camera is zoomed in (the proxy gives each mirror 8.5 s, so a whole-planet live query may time out).
// Landing points: OSM has no settled tag for a cable landing station, so the "landing" layer shows
// cable ENDS, the ends no other cable way joins. Most are landing sites; a cable mapped only part
// way across the sea also ends offshore, and the popup says so.
(function (root) {
  'use strict';
  var CREDIT = '© OpenStreetMap contributors (ODbL)';
  var SELECTORS = [
    'way["communication"="line"]["submarine"="yes"]',
    'way["communication"="line"]["location"="underwater"]',
    'way["telecom"="line"]["submarine"="yes"]',
    'way["telecom"="line"]["location"="underwater"]',
    'way["seamark:type"="cable_submarine"][!"power"]'
  ];
  function query(bbox) {
    // bbox = [south, west, north, east] or null for the whole planet
    var head = '[out:json][timeout:' + (bbox ? 25 : 180) + ']' + (bbox ? '[bbox:' + bbox.map(function (n) { return (+n).toFixed(3); }).join(',') + ']' : '') + ';';
    return head + '(' + SELECTORS.join(';') + ';);out tags geom;';
  }
  function key(c) { return (Math.round(c[0] * 20) / 20) + ',' + (Math.round(c[1] * 20) / 20); }
  // Overpass JSON -> {type:'FeatureCollection', features:[LineString], landings:[[lon,lat,name]], ...}
  function toGeo(osm, meta) {
    var els = (osm && Array.isArray(osm.elements)) ? osm.elements : [];
    var features = [], ends = Object.create(null);
    els.forEach(function (el) {
      if (!el || el.type !== 'way' || !Array.isArray(el.geometry)) return;
      var coords = [];
      el.geometry.forEach(function (g) {
        if (g && typeof g.lat === 'number' && typeof g.lon === 'number' && isFinite(g.lat) && isFinite(g.lon)) coords.push([+g.lon.toFixed(5), +g.lat.toFixed(5)]);
      });
      if (coords.length < 2) return;
      var t = el.tags || {};
      var name = String(t.name || t['seamark:cable_submarine:name'] || t.ref || '').slice(0, 120);
      features.push({ type: 'Feature', id: 'way/' + el.id, properties: { name: name, operator: String(t.operator || '').slice(0, 120) }, geometry: { type: 'LineString', coordinates: coords } });
      [coords[0], coords[coords.length - 1]].forEach(function (c) {
        var k = key(c);
        if (!ends[k]) ends[k] = { c: c, n: 0, name: name };
        ends[k].n++;
        if (!ends[k].name && name) ends[k].name = name;
      });
    });
    var landings = [];
    Object.keys(ends).forEach(function (k) { var e = ends[k]; if (e.n === 1) landings.push([e.c[0], e.c[1], e.name]); });
    return Object.assign({ type: 'FeatureCollection', attribution: CREDIT, license: 'ODbL-1.0', features: features, landings: landings }, meta || {});
  }
  var api = { CREDIT: CREDIT, query: query, toGeo: toGeo };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (!root) return;
  var _all = null;
  // Promise<{features, landings, source}>; view-limited answers are not cached, the planet one is.
  api.load = function (viewer) {
    if (_all) return _all;
    var p = (async function () {
      try {
        var r = await fetch('/osm-cables.json', { signal: AbortSignal.timeout(15000) });
        if (r.ok) { var d = await r.json(); if (d && Array.isArray(d.features) && d.features.length) { d.source = 'prebuilt'; return d; } }
      } catch (_) {}
      var bbox = null;
      try {
        var rect = viewer && viewer.camera && viewer.camera.computeViewRectangle && viewer.camera.computeViewRectangle();
        if (rect) {
          var D = 180 / Math.PI, w = rect.west * D, s = rect.south * D, e = rect.east * D, n = rect.north * D;
          if (e > w && (e - w) <= 40 && (n - s) <= 40) bbox = [s, w, n, e];
        }
      } catch (_) {}
      // p212: for=cable tells the server paywall this is the free cable layer (DeFlock and cell towers use the same proxy and are Operator).
      var res = await fetch('/.netlify/functions/proxy-overpass?for=cable', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(query(bbox)), signal: AbortSignal.timeout(25000) });
      if (!res.ok) { var err = new Error('Overpass ' + res.status); err.status = res.status; throw err; }
      var out = toGeo(await res.json(), { source: bbox ? 'live-view' : 'live-planet' });
      return out;
    })();
    _all = p;
    p.then(function (d) { if (d.source === 'live-view') _all = null; }, function () { _all = null; });
    return p;
  };
  root.BDOC_OsmCables = api;
})(typeof window !== 'undefined' ? window : null);
