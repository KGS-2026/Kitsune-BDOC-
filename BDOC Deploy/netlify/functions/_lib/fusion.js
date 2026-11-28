// Fused county layers (p224): the pure half of proxy-fused.js.
//
// Three map layers, each one colour per U.S. county, each built from several Government
// feeds at once so the map says something no single feed says:
//
//   countyrisk  The county brief's level (p168, _lib/county-brief.js levelOf) worked out
//               for every county at once instead of one county per click: NWS warnings,
//               river gauges at action stage or worse, NHC storms, USGS quakes, NASA
//               FIRMS fire detections and open FEMA shelters. Same rules, same words.
//   roadwx      Road weather impact: NWS warnings that close or slow roads, plus what
//               airport weather stations (METAR) report right now: freezing rain, snow,
//               visibility under a mile.
//   floodrisk   Flood risk: flood and flash flood warnings and watches, river gauges now
//               and at the forecast crest, and NOAA WPC's excessive rainfall outlook for
//               today and tomorrow.
//
// Counties come from the Census 2017 cartographic boundaries (us-counties-10m.json, see
// its LICENSE file). Pure functions only, so tests/release-p224.test.js can pin each rule.
// (c) 2026 Kitsune Global Solutions LLC
'use strict';

const CB = require('./county-brief');

const LEVELS = ['SEVERE', 'ELEVATED', 'WATCH'];
const RANK = { SEVERE: 3, ELEVATED: 2, WATCH: 1, NORMAL: 0 };
const num = (v) => { const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v; return typeof n === 'number' && Number.isFinite(n) ? n : null; };
const r3 = (n) => Math.round(n * 1000) / 1000;

// ── geometry ────────────────────────────────────────────────────────────────

// Counties the Census renamed or redrew after 2017, as the 2017 county that holds them.
// NWS alerts carry today's codes; the outlines are the 2017 edition.
const ALIAS = Object.freeze(Object.assign(Object.create(null), {
  '02063': '02261', '02066': '02261',     // Chugach, Copper River (2019) <- Valdez-Cordova
  '02270': '02158',                       // Wade Hampton -> Kusilvak (2015)
  '46113': '46102',                       // Shannon -> Oglala Lakota (2015)
  // Connecticut planning regions (2022) -> the old county holding most of each region
  '09110': '09003', '09120': '09001', '09130': '09007', '09140': '09009', '09150': '09015',
  '09160': '09005', '09170': '09009', '09180': '09011', '09190': '09001'
}));

function decodeArcs(topo) {
  const [sx, sy] = topo.transform.scale, [tx, ty] = topo.transform.translate;
  return topo.arcs.map(arc => {
    let x = 0, y = 0;
    return arc.map(p => { x += p[0]; y += p[1]; return [x * sx + tx, y * sy + ty]; });
  });
}

// One ring from arc indexes (~i = arc i walked backwards). Arcs share their end points.
function ringOf(arcs, idxs) {
  const out = [];
  for (const i of idxs) {
    const a = i >= 0 ? arcs[i] : arcs[~i].slice().reverse();
    for (let k = out.length ? 1 : 0; k < a.length; k++) out.push(a[k]);
  }
  // rounded to 0.001 degrees (about 110 m, finer than the 1:10m source) with repeats dropped
  const r = [];
  for (const [x, y] of out) {
    const p = [r3(x), r3(y)], q = r[r.length - 1];
    if (!q || q[0] !== p[0] || q[1] !== p[1]) r.push(p);
  }
  return r;
}

const ringArea = (ring) => { let a = 0; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]); return Math.abs(a / 2); };

// Area-weighted centre of the rings. A county cut by the 180th meridian (the Aleutians)
// is measured with its west half moved east by 360 so the centre does not land in Africa.
function centreOf(rings, wraps) {
  let A = 0, X = 0, Y = 0;
  for (const ring0 of rings) {
    const ring = wraps ? ring0.map(([x, y]) => [x < 0 ? x + 360 : x, y]) : ring0;
    const a = ringArea(ring);
    if (!a) continue;
    let sx = 0, sy = 0;
    for (const p of ring) { sx += p[0]; sy += p[1]; }
    A += a; X += a * sx / ring.length; Y += a * sy / ring.length;
  }
  if (!A) return null;
  let lon = X / A;
  if (lon > 180) lon -= 360;
  return [r3(lon), r3(Y / A)];
}

// TopoJSON counties -> the county shape _lib/county-brief.js uses, plus polygons for drawing.
function countiesFrom(topo) {
  const arcs = decodeArcs(topo);
  const out = [];
  for (const g of topo.objects.counties.geometries) {
    const geoid = String(g.id || '');
    const state = CB.STATE_BY_FIPS[geoid.slice(0, 2)];
    if (!/^\d{5}$/.test(geoid) || !state) continue;
    const polysIdx = g.type === 'Polygon' ? [g.arcs] : g.type === 'MultiPolygon' ? g.arcs : [];
    let polys = polysIdx.map(p => p.map(r => ringOf(arcs, r)).filter(r => r.length >= 4)).filter(p => p.length);
    // A county the 1:10m source collapses to a line (Falls Church, VA) is drawn as its box,
    // at least 0.01 degrees a side, so its alerts still land somewhere.
    if (!polys.length) {
      const pts = [].concat(...polysIdx.map(p => [].concat(...p.map(r => ringOf(arcs, r)))));
      if (!pts.length) continue;
      let [w, s, e, n] = [Math.min(...pts.map(q => q[0])), Math.min(...pts.map(q => q[1])), Math.max(...pts.map(q => q[0])), Math.max(...pts.map(q => q[1]))];
      if (e - w < 0.01) { w -= 0.005; e += 0.005; }
      if (n - s < 0.01) { s -= 0.005; n += 0.005; }
      [w, s, e, n] = [w, s, e, n].map(r3);
      polys = [[[[w, s], [e, s], [e, n], [w, n], [w, s]]]];
    }
    const outline = [].concat(...polys);
    let w = 180, s = 90, e = -180, n = -90;
    for (const ring of outline) for (const [x, y] of ring) { if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y; }
    const c = centreOf(polys.map(p => p[0]), e - w > 180) || [(w + e) / 2, (s + n) / 2];
    const name = String((g.properties && g.properties.name) || 'County').slice(0, 60);
    out.push({ geoid, state, stateFips: geoid.slice(0, 2), countyFips: geoid.slice(2), name, basename: name,
      lat: c[1], lon: c[0], bbox: [w, s, e, n], outline, polys });
  }
  return out;
}

// 1-degree grid over the county boxes, so a point is tested against a handful of counties.
const cellKey = (lon, lat) => (Math.floor(lon) + 180) * 200 + (Math.floor(lat) + 90);
function indexOf(counties) {
  const cells = new Map(), byId = new Map();
  counties.forEach((c, i) => {
    byId.set(c.geoid, c);
    for (let x = Math.floor(c.bbox[0]); x <= Math.floor(c.bbox[2]); x++) {
      for (let y = Math.floor(c.bbox[1]); y <= Math.floor(c.bbox[3]); y++) {
        const k = (x + 180) * 200 + (y + 90);
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k).push(i);
      }
    }
  });
  return { counties, cells, byId };
}

// The county under a point. Gauges often sit on the river that is the county line, and the
// 1:10m outline can put them a few hundred metres outside both counties: then the county
// whose box (grown by 0.05 degrees, about 5 km) holds the point and whose centre is
// nearest takes it.
function countyAt(G, lat, lon) {
  lat = num(lat); lon = num(lon);
  if (lat === null || lon === null || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  const ids = G.cells.get(cellKey(lon, lat)) || [];
  for (const i of ids) { const c = G.counties[i]; if (CB.inCounty(c, lat, lon)) return c; }
  let best = null, bd = Infinity;
  const near = new Set(ids);
  for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) for (const i of G.cells.get(cellKey(lon + dx * 0.05, lat + dy * 0.05)) || []) near.add(i);
  for (const i of near) {
    const c = G.counties[i], b = c.bbox;
    if (lat < b[1] - 0.05 || lat > b[3] + 0.05 || lon < b[0] - 0.05 || lon > b[2] + 0.05) continue;
    const d = (c.lat - lat) ** 2 + (c.lon - lon) ** 2;
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}

// NWS SAME code (006037) -> county GEOID (06037), or null for marine zones and the like.
function geoidOfSame(code) {
  const s = String(code || '');
  if (!/^\d{6}$/.test(s)) return null;
  const g = s.slice(1);
  return CB.STATE_BY_FIPS[g.slice(0, 2)] ? (ALIAS[g] || g) : null;
}

// ── feeds -> buckets per county ─────────────────────────────────────────────

// NWS active alerts -> Map(geoid -> [feature]) by the SAME county codes each alert lists.
function alertsByCounty(geo) {
  const out = new Map();
  for (const f of (geo && Array.isArray(geo.features) ? geo.features : [])) {
    const p = f && f.properties;
    const same = p && p.geocode && Array.isArray(p.geocode.SAME) ? p.geocode.SAME : [];
    for (const g of new Set(same.map(geoidOfSame).filter(Boolean))) {
      if (!out.has(g)) out.set(g, []);
      out.get(g).push(f);
    }
  }
  return out;
}

// NOAA's river gauge map service (riv_gauges layer 0 = observed, layer 15 = forecast) ->
// one record per gauge in the NWPS API's shape, so the brief's flood words still apply.
const CATS = new Set(['action', 'minor', 'moderate', 'major']);
function gaugesFrom(observed, forecast) {
  const by = new Map();
  const add = (j, which) => {
    for (const f of (j && Array.isArray(j.features) ? j.features : [])) {
      const a = (f && f.attributes) || {};
      const lid = String(a.gaugelid || '').toUpperCase();
      if (!/^[A-Z0-9]{3,8}$/.test(lid) || !CATS.has(a.status)) continue;
      const lat = num(a.latitude), lon = num(a.longitude);
      if (lat === null || lon === null) continue;
      const g = by.get(lid) || { lid, name: '', latitude: lat, longitude: lon, status: { observed: {}, forecast: {} } };
      const where = [String(a.waterbody || '').trim(), String(a.location || '').trim()].filter(Boolean);
      if (!g.name && where.length) g.name = (where.length === 2 ? where[0] + ' at ' + where[1] : where[0]).slice(0, 80);
      if (which === 'obs') g.status.observed = { floodCategory: a.status, primary: num(a.observed), primaryUnit: String(a.units || 'ft').slice(0, 6), time: a.obstime || null };
      else g.status.forecast = { floodCategory: a.status, primary: num(a.forecast), primaryUnit: String(a.units || 'ft').slice(0, 6), time: a.fcsttime || null };
      by.set(lid, g);
    }
  };
  add(observed, 'obs');
  add(forecast, 'fc');
  for (const g of by.values()) if (!g.name) g.name = g.lid;
  return [...by.values()];
}

// Gauge -> what the brief keeps for it (gaugesOf's flooding entry), and its county.
function gaugesByCounty(G, gauges) {
  const out = new Map();
  for (const g of gauges || []) {
    const obs = g.status.observed || {}, fc = g.status.forecast || {};
    const rank = Math.max(CB.floodRank(obs.floodCategory), CB.floodRank(fc.floodCategory));
    if (rank < 1) continue;
    const c = countyAt(G, g.latitude, g.longitude);
    if (!c) continue;
    if (!out.has(c.geoid)) out.set(c.geoid, []);
    out.get(c.geoid).push({ lid: g.lid, name: g.name, lat: g.latitude, lon: g.longitude,
      stage: num(obs.primary) !== null && obs.primary > -900 ? obs.primary : null, unit: obs.primaryUnit || 'ft',
      observed: obs.floodCategory || null, forecast: CB.floodRank(fc.floodCategory) >= 0 ? fc.floodCategory : null, rank });
  }
  for (const list of out.values()) list.sort((a, b) => b.rank - a.rank);
  return out;
}

// Points (quakes, shelters) -> Map(geoid -> [item]).
function pointsByCounty(G, items) {
  const out = new Map();
  for (const it of items) {
    const c = countyAt(G, it.lat, it.lon);
    if (!c) continue;
    if (!out.has(c.geoid)) out.set(c.geoid, []);
    out.get(c.geoid).push(it);
  }
  return out;
}

// USGS 2.5_day GeoJSON -> quakes of the last 24 h (quakesOf's rule), anywhere.
function quakesFrom(geo, now) {
  const out = [];
  for (const f of (geo && Array.isArray(geo.features) ? geo.features : [])) {
    const [lon, lat] = (f && f.geometry && f.geometry.coordinates) || [];
    const p = (f && f.properties) || {};
    if (num(lat) === null || num(lon) === null || !(now - num(p.time) <= 24 * 3600e3)) continue;
    out.push({ mag: num(p.mag), place: String(p.place || '').slice(0, 100), time: num(p.time), lat, lon });
  }
  return out.sort((a, b) => (b.mag || 0) - (a.mag || 0));   // quakesOf's order, so the reasons read the same
}

// FEMA open shelters (ArcGIS JSON). A row without coordinates in its attributes falls back
// to the feature's point, if it has one.
function sheltersFrom(arc) {
  const out = [];
  for (const f of (arc && Array.isArray(arc.features) ? arc.features : [])) {
    const a = (f && f.attributes) || {}, gm = (f && f.geometry) || {};
    const lat = num(a.latitude) !== null ? num(a.latitude) : num(gm.y);
    const lon = num(a.longitude) !== null ? num(a.longitude) : num(gm.x);
    if (lat === null || lon === null) continue;
    out.push({ name: String(a.shelter_name || 'Shelter').slice(0, 100), city: String(a.city || '').slice(0, 40), lat, lon,
      population: num(a.total_population), capacity: num(a.evacuation_capacity) });
  }
  return out;
}

// FIRMS area CSV (last 24 h) -> Map(geoid -> {count, maxFrp}), firesOf's numbers per county.
function firesByCounty(G, csv) {
  if (typeof csv !== 'string' || !csv || csv.charAt(0) === '{') return null;
  const lines = csv.split('\n');
  const hdr = lines[0].trim().split(',');
  const iLat = hdr.indexOf('latitude'), iLon = hdr.indexOf('longitude'), iFrp = hdr.indexOf('frp');
  if (iLat < 0 || iLon < 0) return null;
  const out = new Map();
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',');
    const c = countyAt(G, parseFloat(cols[iLat]), parseFloat(cols[iLon]));
    if (!c) continue;
    const e = out.get(c.geoid) || { count: 0, maxFrp: 0 };
    e.count++;
    e.maxFrp = Math.max(e.maxFrp, Math.round(parseFloat(cols[iFrp]) || 0));
    out.set(c.geoid, e);
  }
  return out;
}

// ── METAR (aviationweather.gov cache file) ──────────────────────────────────

// Visibility from a METAR body: "10SM", "1/2SM", "1 1/4SM", "M1/4SM", "P6SM". Statute miles.
function metarVis(raw) {
  const body = String(raw || '').split(' RMK')[0];
  const m = /(?:^|\s)(M|P)?(?:(\d{1,2})\s)?(\d{1,2})(?:\/(\d{1,2}))?SM(?=\s|$)/.exec(body);
  if (!m) return null;
  let v = m[4] ? Number(m[3]) / Number(m[4]) : Number(m[3]);
  if (m[2]) v += Number(m[2]);
  if (m[1] === 'M') v = Math.min(v, 0.24);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
}

// Present-weather groups between the time and the remarks: "-FZRA", "+SN", "BLSN", "FG".
const WX = /^(?:\+|-|VC)?(?:MI|PR|BC|DR|BL|SH|TS|FZ)?(?:DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PY|PO|SQ|FC|SS|DS)+$|^(?:\+|-|VC)?(?:TS|SH)$/;
function metarWx(raw) {
  const toks = String(raw || '').split(' RMK')[0].trim().split(/\s+/);
  return toks.slice(2).filter(t => WX.test(t) && !/^\d/.test(t));
}

// What a station's weather does to roads, in the same three levels. Null if nothing.
function roadObs(wx, vis) {
  const has = (re) => wx.some(t => re.test(t));
  const words = [];
  let lvl = 0;
  const up = (l, w) => { if (l > lvl) lvl = l; if (!words.includes(w)) words.push(w); };
  if (has(/FZ(RA|DZ)/)) up(3, 'freezing rain');
  if (has(/^\+.*SN/) || (has(/SN/) && vis !== null && vis <= 0.25)) up(3, 'heavy snow');
  else if (has(/SN|SG/)) up(2, has(/BLSN/) ? 'blowing snow' : 'snow');
  if (has(/PL|IC/)) up(2, 'ice pellets');
  if (has(/GR|GS/)) up(2, 'hail');
  if (vis !== null && vis <= 0.25) up(3, 'visibility ' + visWords(vis));
  else if (vis !== null && vis < 1) up(2, 'visibility ' + visWords(vis));
  return lvl ? { level: lvl === 3 ? 'SEVERE' : 'ELEVATED', words } : null;
}
const visWords = (v) => (v < 0.25 ? 'under 1/4 mi' : v === 0.25 ? '1/4 mi' : v === 0.5 ? '1/2 mi' : v === 0.75 ? '3/4 mi' : v + ' mi');

// The cache CSV starts with a few status lines, then a header row. Columns are found by
// name; visibility and weather are read from the raw report itself, which every row has.
function metarsFrom(csv, now) {
  const out = [];
  if (typeof csv !== 'string') return out;
  const lines = csv.split('\n');
  let h = -1;
  for (let i = 0; i < Math.min(lines.length, 12); i++) if (/(^|,)station_id(,|$)/.test(lines[i]) && /(^|,)latitude(,|$)/.test(lines[i])) { h = i; break; }
  if (h < 0) return out;
  const cols = lines[h].trim().split(',');
  const at = (n) => cols.indexOf(n);
  const iRaw = at('raw_text'), iId = at('station_id'), iT = at('observation_time'), iLa = at('latitude'), iLo = at('longitude');
  if (iRaw < 0 || iId < 0 || iLa < 0 || iLo < 0) return out;
  for (let i = h + 1; i < lines.length; i++) {
    const c = lines[i].split(',');
    if (c.length < cols.length - 2) continue;
    const raw = c[iRaw] || '', lat = num(c[iLa]), lon = num(c[iLo]);
    const t = iT >= 0 ? Date.parse(c[iT]) : NaN;
    if (lat === null || lon === null || !/^[A-Z0-9]{3,4}$/.test(c[iId] || '')) continue;
    if (Number.isFinite(t) && now - t > 90 * 60e3) continue;       // older than 90 minutes
    out.push({ id: c[iId], lat, lon, time: Number.isFinite(t) ? new Date(t).toISOString() : null, vis: metarVis(raw), wx: metarWx(raw) });
  }
  return out;
}

// ── WPC excessive rainfall outlook ──────────────────────────────────────────

const ERO_WORDS = { 1: 'Marginal', 2: 'Slight', 3: 'Moderate', 4: 'High' };
function inPolys(lat, lon, geometry) {
  if (!geometry) return false;
  const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
  return polys.some(p => CB.inRings(lat, lon, p));
}
// Highest outlook category (1..4) over the county centre, or 0.
function eroAt(geo, c) {
  let best = 0;
  for (const f of (geo && Array.isArray(geo.features) ? geo.features : [])) {
    const dn = num(f && f.properties && f.properties.dn);
    if (dn === null || dn < 1 || dn > 4 || dn <= best) continue;
    if (inPolys(c.lat, c.lon, f.geometry)) best = dn;
  }
  return best;
}

// ── rules ───────────────────────────────────────────────────────────────────

const hhmmZ = (iso) => { const t = Date.parse(iso || ''); if (!Number.isFinite(t)) return ''; const d = new Date(t); return d.getUTCDate() + ' ' + d.toISOString().slice(11, 16) + 'Z'; };
const down = (l) => (l === 'SEVERE' ? 'ELEVATED' : 'WATCH');
function topOf(levels) { let best = 'NORMAL'; for (const l of levels) if (RANK[l] > RANK[best]) best = l; return best; }

// countyrisk: the brief's levelOf, unchanged, fed the same things for every county.
function countyRisk(G, f, now) {
  const out = [];
  for (const c of G.counties) {
    const feats = f.alerts && f.alerts.get(c.geoid);
    const b = {
      alerts: feats ? CB.alertsOf({ features: feats }, now, c) : [],
      gauges: { flooding: (f.gauges && f.gauges.get(c.geoid)) || [] },
      storms: f.nhc ? CB.stormsNear(f.nhc, c) : [],
      quakes: (f.quakes && f.quakes.get(c.geoid)) || [],
      fires: (f.fires && f.fires.get(c.geoid)) || null,
      shelters: (f.shelters && f.shelters.get(c.geoid)) || []
    };
    const L = CB.levelOf(b);
    if (L.level !== 'NORMAL') out.push(row(c, L.level, L.reasons));
  }
  return out;
}

// NWS products that close or slow roads. A warning that has not started yet counts one
// level lower, with its start time, so the map shows what is happening now.
const ROAD_SEVERE = new Set(['Blizzard Warning', 'Ice Storm Warning', 'Winter Storm Warning', 'Lake Effect Snow Warning', 'Snow Squall Warning',
  'Dust Storm Warning', 'Flash Flood Warning', 'Flash Flood Emergency', 'Extreme Wind Warning', 'Hurricane Warning', 'Storm Surge Warning']);
const ROAD_ELEVATED = new Set(['Winter Weather Advisory', 'Dense Fog Advisory', 'Freezing Fog Advisory', 'Freezing Rain Advisory', 'Blowing Dust Advisory',
  'Dust Advisory', 'High Wind Warning', 'Wind Advisory', 'Flood Warning', 'Tropical Storm Warning', 'Dense Smoke Advisory', 'Extreme Cold Warning']);
const ROAD_WATCH = new Set(['Winter Storm Watch', 'High Wind Watch', 'Lake Effect Snow Watch', 'Flash Flood Watch', 'Hurricane Watch', 'Storm Surge Watch']);
const HIGH_PROFILE = new Set(['High Wind Warning', 'Wind Advisory', 'Extreme Wind Warning']);

function alertRows(feats, now, table) {
  const seen = new Set(), out = [];
  for (const f of feats || []) {
    const p = (f && f.properties) || {};
    if ((p.status && p.status !== 'Actual') || p.messageType === 'Cancel') continue;
    const gone = p.ends || p.expires;
    if (gone && Date.parse(gone) < now) continue;
    let lvl = table(p.event);
    if (!lvl) continue;
    const onset = Date.parse(p.onset || p.effective || '');
    const later = Number.isFinite(onset) && onset > now + 15 * 60e3;
    if (later) lvl = down(lvl);
    const key = p.event + (later ? ' from ' + hhmmZ(p.onset) : '');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ level: lvl, text: key + (HIGH_PROFILE.has(p.event) ? ' (high-profile vehicles)' : '') });
  }
  return out;
}
const roadTable = (ev) => (ROAD_SEVERE.has(ev) ? 'SEVERE' : ROAD_ELEVATED.has(ev) ? 'ELEVATED' : ROAD_WATCH.has(ev) ? 'WATCH' : null);

function roadImpact(G, f, now) {
  const obs = new Map();
  for (const m of f.metars || []) {
    const r = roadObs(m.wx, m.vis);
    if (!r) continue;
    const c = countyAt(G, m.lat, m.lon);
    if (!c) continue;
    if (!obs.has(c.geoid)) obs.set(c.geoid, []);
    obs.get(c.geoid).push({ level: r.level, text: m.id + ': ' + r.words.join(', ') + (m.time ? ' (' + m.time.slice(11, 16) + 'Z)' : '') });
  }
  const out = [];
  for (const c of G.counties) {
    const items = alertRows(f.alerts && f.alerts.get(c.geoid), now, roadTable).concat((obs.get(c.geoid) || []).sort((a, b) => RANK[b.level] - RANK[a.level]).slice(0, 3));
    if (!items.length) continue;
    items.sort((a, b) => RANK[b.level] - RANK[a.level]);
    out.push(row(c, topOf(items.map(i => i.level)), items.map(i => i.text)));
  }
  return out;
}

const FLOOD_SEVERE = new Set(['Flash Flood Emergency', 'Flash Flood Warning', 'Storm Surge Warning']);
const FLOOD_ELEVATED = new Set(['Flood Warning', 'Coastal Flood Warning', 'Lakeshore Flood Warning', 'Flood Watch', 'Flash Flood Watch', 'Coastal Flood Watch', 'Storm Surge Watch']);
const FLOOD_WATCH = new Set(['Flood Advisory', 'Coastal Flood Advisory', 'Lakeshore Flood Advisory', 'Hydrologic Outlook']);
const floodTable = (ev) => (FLOOD_SEVERE.has(ev) ? 'SEVERE' : FLOOD_ELEVATED.has(ev) ? 'ELEVATED' : FLOOD_WATCH.has(ev) ? 'WATCH' : null);

function floodRisk(G, f, now) {
  const out = [];
  for (const c of G.counties) {
    const items = alertRows(f.alerts && f.alerts.get(c.geoid), now, floodTable);
    for (const g of ((f.gauges && f.gauges.get(c.geoid)) || []).slice(0, 4)) {
      const fcWorse = CB.floodRank(g.forecast) > CB.floodRank(g.observed);
      const word = CB.floodWords(fcWorse ? g.forecast : g.observed);
      items.push({ level: g.rank >= 3 ? 'SEVERE' : 'ELEVATED', text: g.name + ': ' + word + (fcWorse ? ' forecast' : ' now') });
    }
    const d1 = f.ero1 ? eroAt(f.ero1, c) : 0, d2 = f.ero2 ? eroAt(f.ero2, c) : 0;
    if (d1) items.push({ level: d1 >= 3 ? 'SEVERE' : d1 === 2 ? 'ELEVATED' : 'WATCH', text: 'WPC ' + ERO_WORDS[d1] + ' risk of flooding rain today' });
    if (d2 >= 2) items.push({ level: 'WATCH', text: 'WPC ' + ERO_WORDS[d2] + ' risk of flooding rain tomorrow' });
    if (!items.length) continue;
    items.sort((a, b) => RANK[b.level] - RANK[a.level]);
    out.push(row(c, topOf(items.map(i => i.level)), [...new Set(items.map(i => i.text))]));
  }
  return out;
}

// "Hillsborough County", "Orleans Parish", "Richmond (city)": the outlines carry the bare
// name, and Virginia has a Richmond County and a Richmond city.
function fullName(c) {
  const s = c.stateFips, n = c.name;
  if (c.geoid === '11001' || c.geoid === '32510' || s === '02' || s === '72' || s === '78' || s === '66' || s === '60' || s === '69') return n;
  if (s === '22') return n + ' Parish';
  if ((s === '51' && c.countyFips >= '510') || c.geoid === '24510' || c.geoid === '29510') return n + ' (city)';
  return n + ' County';
}

function row(c, level, reasons) {
  return { id: c.geoid, name: fullName(c), state: c.state, level, reasons: reasons.slice(0, 6).map(r => String(r).slice(0, 160)), lat: c.lat, lon: c.lon, polys: c.polys };
}

function countsOf(rows) {
  const n = { SEVERE: 0, ELEVATED: 0, WATCH: 0 };
  for (const r of rows) n[r.level]++;
  return n;
}
const sortRows = (rows) => rows.sort((a, b) => RANK[b.level] - RANK[a.level] || a.state.localeCompare(b.state) || a.name.localeCompare(b.name));

// Feed names in words for "not checked" lines; the brief's own words where it has them.
const SOURCE_NAMES = Object.assign({}, CB.SOURCE_NAMES, {
  nwps_forecast: 'river forecasts', awc_metars: 'airport weather observations', wpc_ero: 'WPC excessive rainfall outlook'
});
const missingOf = (sources) => Object.keys(sources || {}).filter(k => sources[k] !== 'ok').map(k => SOURCE_NAMES[k] || k);

// what= -> layer id (guard.js), feeds it needs, and its builder
const LAYERS = Object.freeze(Object.assign(Object.create(null), { counties: 'countyrisk', roads: 'roadwx', flood: 'floodrisk' }));
const NEEDS = Object.freeze(Object.assign(Object.create(null), {
  counties: ['nws_alerts', 'nwps_gauges', 'nwps_forecast', 'nhc_storms', 'usgs_quakes', 'nasa_firms', 'fema_shelters'],
  roads: ['nws_alerts', 'awc_metars'],
  flood: ['nws_alerts', 'nwps_gauges', 'nwps_forecast', 'wpc_ero']
}));
const BUILD = Object.freeze(Object.assign(Object.create(null), { counties: countyRisk, roads: roadImpact, flood: floodRisk }));

module.exports = {
  LEVELS, RANK, ALIAS, LAYERS, NEEDS, BUILD, SOURCE_NAMES, ERO_WORDS,
  decodeArcs, ringOf, centreOf, countiesFrom, indexOf, countyAt, geoidOfSame,
  alertsByCounty, gaugesFrom, gaugesByCounty, pointsByCounty, quakesFrom, sheltersFrom, firesByCounty,
  metarVis, metarWx, roadObs, metarsFrom, eroAt, alertRows, roadTable, floodTable,
  countyRisk, roadImpact, floodRisk, fullName, row, countsOf, sortRows, missingOf
};
