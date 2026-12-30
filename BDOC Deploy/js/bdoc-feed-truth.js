// ============================================================
// bdoc-feed-truth.js (p255): what a feed answer really says.
//
// Pure helpers shared by the map loaders in index.html, so the decisions that
// matter in an emergency can be tested without a browser:
//   - a failed feed is UNKNOWN, never "all clear"
//   - an NWS alert lands in the state it was issued for
//   - when a layer has to drop items, the most dangerous ones stay
//   - a slow load that was overtaken by a newer one draws nothing
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FeedTruth = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // code: [name, lat, lon]
  var STATES = {
    AL: ['Alabama', 32.8, -86.8], AK: ['Alaska', 64.2, -152.5], AZ: ['Arizona', 34.3, -111.7], AR: ['Arkansas', 34.8, -92.2],
    CA: ['California', 37.2, -119.5], CO: ['Colorado', 39.0, -105.5], CT: ['Connecticut', 41.6, -72.7], DE: ['Delaware', 39.0, -75.5],
    FL: ['Florida', 28.6, -82.4], GA: ['Georgia', 32.7, -83.5], HI: ['Hawaii', 20.5, -157.5], ID: ['Idaho', 44.4, -114.6],
    IL: ['Illinois', 40.0, -89.2], IN: ['Indiana', 39.9, -86.3], IA: ['Iowa', 42.0, -93.5], KS: ['Kansas', 38.5, -98.4],
    KY: ['Kentucky', 37.8, -85.7], LA: ['Louisiana', 31.0, -92.0], ME: ['Maine', 45.4, -69.2], MD: ['Maryland', 39.0, -76.8],
    MA: ['Massachusetts', 42.3, -71.8], MI: ['Michigan', 44.3, -85.4], MN: ['Minnesota', 46.3, -94.3], MS: ['Mississippi', 32.7, -89.7],
    MO: ['Missouri', 38.4, -92.5], MT: ['Montana', 47.1, -109.6], NE: ['Nebraska', 41.5, -99.8], NV: ['Nevada', 39.5, -116.9],
    NH: ['New Hampshire', 43.7, -71.6], NJ: ['New Jersey', 40.1, -74.7], NM: ['New Mexico', 34.5, -106.0], NY: ['New York', 43.0, -75.5],
    NC: ['North Carolina', 35.5, -79.8], ND: ['North Dakota', 47.4, -100.5], OH: ['Ohio', 40.4, -82.8], OK: ['Oklahoma', 35.6, -97.5],
    OR: ['Oregon', 44.0, -120.5], PA: ['Pennsylvania', 41.0, -77.6], RI: ['Rhode Island', 41.7, -71.5], SC: ['South Carolina', 33.9, -80.9],
    SD: ['South Dakota', 44.4, -100.2], TN: ['Tennessee', 35.9, -86.4], TX: ['Texas', 31.5, -99.4], UT: ['Utah', 39.3, -111.7],
    VT: ['Vermont', 44.1, -72.6], VA: ['Virginia', 37.5, -78.8], WA: ['Washington', 47.4, -120.7], WV: ['West Virginia', 38.6, -80.6],
    WI: ['Wisconsin', 44.6, -89.8], WY: ['Wyoming', 43.0, -107.6], DC: ['District of Columbia', 38.9, -77.0],
    PR: ['Puerto Rico', 18.2, -66.5], GU: ['Guam', 13.4, 144.8], VI: ['U.S. Virgin Islands', 18.3, -64.9],
    AS: ['American Samoa', -14.3, -170.7], MP: ['Northern Mariana Islands', 15.2, 145.8]
  };
  // NWS marine zones use a water-body prefix where land zones use a state.
  var WATERS = {
    AN: ['Atlantic, north', 40.0, -71.0], AM: ['Atlantic, south', 30.0, -79.0], GM: ['Gulf', 27.5, -90.0],
    PZ: ['Pacific coast', 40.0, -126.0], PK: ['Alaska waters', 57.0, -155.0], PH: ['Hawaii waters', 21.0, -157.5],
    LS: ['Lake Superior', 47.5, -88.0], LM: ['Lake Michigan', 43.8, -87.0], LH: ['Lake Huron', 44.8, -82.5],
    LC: ['Lake St. Clair', 42.45, -82.7], LE: ['Lake Erie', 42.2, -81.2], LO: ['Lake Ontario', 43.6, -77.8],
    SL: ['St. Lawrence River', 44.8, -75.3], PM: ['Marianas waters', 14.0, 145.2], PS: ['American Samoa waters', -14.3, -170.4]
  };
  // Longest first, so "West Virginia" is tried before "Virginia".
  var BY_NAME = Object.keys(STATES).sort(function (a, b) { return STATES[b][0].length - STATES[a][0].length; });

  // Letters only, one space around each word, so a name matches whole words and nothing else.
  function words(t) { return ' ' + String(t).replace(/[^A-Za-z]+/g, ' ').trim() + ' '; }

  // Which state (or water body) an alert is for: the UGC zone code decides, then the
  // ", GA" suffix, and only then a state name in the text. "Washington, GA" is Georgia.
  function areaCode(props) {
    var p = props || {}, ugc = p.geocode && p.geocode.UGC, i, c, m;
    if (Array.isArray(ugc)) {
      for (i = 0; i < ugc.length; i++) {
        c = String(ugc[i]).slice(0, 2).toUpperCase();
        if (STATES[c] || WATERS[c]) return c;
      }
    }
    var text = String(p.areaDesc || ''), re = /,\s*([A-Z]{2})(?=\s*(?:;|,|$))/g;
    while ((m = re.exec(text))) if (STATES[m[1]]) return m[1];
    var plain = words(text);
    for (i = 0; i < BY_NAME.length; i++) if (plain.indexOf(words(STATES[BY_NAME[i]][0])) >= 0) return BY_NAME[i];
    return null;
  }

  function hash(s) { var h = 0; for (var i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0; return h; }
  function okPt(c) { return !!c && typeof c[0] === 'number' && typeof c[1] === 'number' && isFinite(c[0]) && isFinite(c[1]); }

  // Outer rings of a Polygon, MultiPolygon or GeometryCollection, bad points dropped.
  function rings(g) {
    if (!g) return [];
    var raw = g.type === 'Polygon' ? [g.coordinates && g.coordinates[0]]
      : g.type === 'MultiPolygon' ? (g.coordinates || []).map(function (p) { return p && p[0]; })
      : g.type === 'GeometryCollection' ? (g.geometries || []).reduce(function (a, x) { return a.concat(rings(x)); }, [])
      : [];
    return raw.map(function (r) { return Array.isArray(r) ? r.filter(okPt) : []; }).filter(function (r) { return r.length > 2; });
  }

  // {lat, lon, approx}. approx = somewhere in the state, not the warned area itself.
  function placeAlert(f) {
    var g = f && f.geometry, p = (f && f.properties) || {};
    if (g && g.type === 'Point' && okPt(g.coordinates)) return { lat: g.coordinates[1], lon: g.coordinates[0], approx: false };
    var rs = rings(g);
    if (rs.length) {
      var ring = rs.reduce(function (a, r) { return r.length > a.length ? r : a; }), la = 0, lo = 0;
      ring.forEach(function (c) { lo += c[0]; la += c[1]; });
      return { lat: la / ring.length, lon: lo / ring.length, approx: false };
    }
    var code = areaCode(p), s = code && (STATES[code] || WATERS[code]);
    if (!s) return null;
    // A stable offset per alert, so alerts for one state do not sit on one pixel.
    var h = hash(String(p.id || f.id || p.areaDesc || ''));
    return { lat: s[1] + ((h & 0xFF) / 255 - 0.5) * 0.5, lon: s[2] + (((h >> 8) & 0xFF) / 255 - 0.5) * 0.5, approx: true };
  }

  var SEVERITY = { Extreme: 4, Severe: 3, Moderate: 2, Minor: 1 };
  function alertRank(f) {
    var p = (f && f.properties) || {}, e = String(p.event || '');
    var kind = /Tornado Warning|Tsunami Warning|Extreme Wind Warning|Flash Flood Emergency/.test(e) ? 3 : /Warning|Emergency/.test(e) ? 2 : /Watch/.test(e) ? 1 : 0;
    return kind * 10 + (SEVERITY[p.severity] || 0);
  }
  // Most dangerous first; feed order is kept between equals.
  function rankAlerts(features) {
    return (features || []).map(function (f, i) { return { f: f, i: i, r: alertRank(f) }; })
      .sort(function (a, b) { return b.r - a.r || a.i - b.i; }).map(function (x) { return x.f; });
  }

  // At most `max` of rows [{lat, lon, frp}]: the strongest half, then the strongest
  // left in each 10 degree cell in turn, so no region vanishes from the map.
  function pickFires(rows, max) {
    if (rows.length <= max) return rows.slice();
    var sorted = rows.slice().sort(function (a, b) { return b.frp - a.frp; });
    var out = sorted.slice(0, Math.ceil(max / 2)), cells = {}, order = [];
    sorted.slice(out.length).forEach(function (r) {
      var k = Math.floor(r.lat / 10) + ':' + Math.floor(r.lon / 10);
      if (!cells[k]) { cells[k] = []; order.push(k); }
      cells[k].push(r);
    });
    for (var d = 0; out.length < max; d++) {
      for (var i = 0; i < order.length && out.length < max; i++) if (cells[order[i]][d]) out.push(cells[order[i]][d]);
    }
    return out;
  }

  // fetch() resolves on a 503, so "it parsed" is not "it worked".
  function okJson(r) {
    if (!r || !r.ok) throw new Error('HTTP ' + (r ? r.status : 'unreachable'));
    return r.json();
  }
  function okFeatures(r) {
    return Promise.resolve(okJson(r)).then(function (d) {
      if (!d || !Array.isArray(d.features) || d.offline === true || d._gdelt_status === 'down') throw new Error('no data');
      return d;
    });
  }

  // {level, text}: "all clear" only when every service answered.
  function serviceSummary(s) {
    var known = s.operational + s.degraded + s.major, unknown = s.total - known;
    var tail = unknown ? ', ' + unknown + ' could not be checked' : '';
    if (s.major) return { level: 'bad', text: s.major + ' MAJOR OUTAGE' + (s.major > 1 ? 'S' : '') + ' detected out of ' + s.total + ' services' + tail };
    if (s.degraded) return { level: 'warn', text: s.degraded + ' degraded, ' + s.operational + ' operational out of ' + s.total + ' services' + tail };
    if (!known) return { level: 'unknown', text: 'UNKNOWN, none of ' + s.total + ' status pages could be reached' };
    if (unknown) return { level: 'warn', text: s.operational + '/' + s.total + ' services operational' + tail };
    return { level: 'ok', text: s.operational + '/' + s.total + ' services operational \u2014 all clear' };
  }

  // One number per layer: begin() starts a load, and the function it returns says
  // whether that load is still the newest one and the layer is still switched on.
  var gens = {};
  function begin(key, isOn) {
    var g = gens[key] = (gens[key] || 0) + 1;
    return function () { return gens[key] === g && (!isOn || !!isOn()); };
  }

  // Middle longitude the short way round, so a line over the date line is labelled on it.
  function midLon(a, b) {
    var d = ((b - a + 540) % 360 + 360) % 360 - 180, m = a + d / 2;
    return m > 180 ? m - 360 : m < -180 ? m + 360 : m;
  }

  return {
    areaCode: areaCode, rings: rings, placeAlert: placeAlert, rankAlerts: rankAlerts, pickFires: pickFires,
    okJson: okJson, okFeatures: okFeatures, serviceSummary: serviceSummary, begin: begin, midLon: midLon
  };
});
