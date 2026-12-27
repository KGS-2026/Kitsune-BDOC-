// zone-weather.js — p255: which NWS alerts touch a watch zone's whole circle.
//
// Watch zones asked NWS for the alerts at their centre point only, so a tornado warning
// 20 km from the centre of a 100 km zone reached nobody. This reads the national list once
// per run and keeps an alert for a zone when:
//   1. it has a polygon, and the polygon reaches the circle; or
//   2. it has none (about 97% of them), one of its counties reaches the circle, and so does
//      the forecast zone it was issued for. Western counties are huge: a wind warning for
//      the San Bernardino mountains is not news to someone watching 10 km around Barstow.
//      Forecast zone shapes come from NWS once each and are kept in Blobs.
// When a zone shape cannot be had, the county decides, so a problem there can add an alert
// but never lose one. When the national list fails, or the centre is in no county (at sea),
// the old question about the centre point is asked too.
//
// All IO is passed in, so tests/zone-weather.test.js runs it with fakes.
// (c) 2026 Kitsune Global Solutions LLC
'use strict';

const F = require('./fusion');

const API = 'https://api.weather.gov';
const NATIONAL = API + '/alerts/active?status=actual';
const MAX_SHAPES = 24;                          // new shapes fetched per run; the rest wait a run
const SHAPE_TTL_MS = 120 * 24 * 3600 * 1000;    // NWS redraws its zones about twice a year
const KM_DEG = 111.32;
const RAD = Math.PI / 180;

let _index = null;
function counties() {
  if (!_index) _index = F.indexOf(F.countiesFrom(require('./us-counties-10m.json')));
  return _index;
}

// True when the shape holds the zone's centre or comes within its radius. Points are placed
// in km around the centre, with longitude taken the short way so the Aleutians work.
function ringsReach(rings, z) {
  const place = ([lon, lat]) => {
    let d = lon - z.lon;
    if (d > 180) d -= 360; else if (d < -180) d += 360;
    return [d * Math.cos((lat + z.lat) / 2 * RAD) * KM_DEG, (lat - z.lat) * KM_DEG];
  };
  const r2 = z.radKm * z.radKm;
  let inside = false;
  for (const ring of rings) {
    if (!Array.isArray(ring) || !ring.length) continue;
    let [ax, ay] = place(ring[ring.length - 1]);
    for (const p of ring) {
      const [bx, by] = place(p);
      const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
      const t = len ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len)) : 0;
      const nx = ax + t * dx, ny = ay + t * dy;
      if (nx * nx + ny * ny <= r2) return true;
      if ((ay > 0) !== (by > 0) && ax - ay * dx / dy > 0) inside = !inside;
      ax = bx; ay = by;
    }
  }
  return inside;
}

function ringsOf(geometry) {
  const g = geometry || {};
  if (g.type === 'Polygon') return g.coordinates || [];
  if (g.type === 'MultiPolygon') return [].concat(...(g.coordinates || []));
  if (g.type === 'GeometryCollection') return [].concat(...(g.geometries || []).map(ringsOf));
  return [];
}

// Points closer than about 400 m to the last one kept are dropped: a coastal zone is
// several hundred KB as NWS sends it.
function thin(rings) {
  return rings.map(ring => {
    const out = [];
    for (const [x, y] of ring) {
      const q = out[out.length - 1];
      if (!q || Math.abs(q[0] - x) > 0.004 || Math.abs(q[1] - y) > 0.004) out.push([Math.round(x * 1e3) / 1e3, Math.round(y * 1e3) / 1e3]);
    }
    return out;
  }).filter(r => r.length >= 3);
}

// Counties whose shape reaches the circle.
function reach(z) {
  const G = counties();
  const dLat = z.radKm / 110;
  const dLon = dLat / Math.max(0.05, Math.cos(Math.min(89, Math.abs(z.lat) + dLat) * RAD));
  const ids = new Set(), stateFips = new Set(), states = new Set();
  for (const c of G.counties) {
    const [w, s, e, n] = c.bbox;
    if (s > z.lat + dLat || n < z.lat - dLat) continue;
    const wraps = e - w > 180 || z.lon + dLon > 180 || z.lon - dLon < -180;
    if (!wraps && (w > z.lon + dLon || e < z.lon - dLon)) continue;
    if (!ringsReach(c.outline, z)) continue;
    ids.add(c.geoid); stateFips.add(c.stateFips); states.add(c.state);
  }
  return { ids, stateFips, states, onLand: !!F.countyAt(G, z.lat, z.lon) };
}

function countyHit(p, R) {
  const same = p.geocode && Array.isArray(p.geocode.SAME) ? p.geocode.SAME : [];
  return same.some(code => {
    const whole = /^\d(\d\d)000$/.exec(String(code));   // 048000 = all of Texas
    return whole ? R.stateFips.has(whole[1]) : R.ids.has(F.geoidOfSame(code));
  });
}

// { getJson(url, ms), store (Blobs store or null), onError(message), now }
function create({ getJson, store = null, onError = () => {}, now = Date.now() }) {
  let national = null, fetched = 0;
  const points = new Map(), shapes = new Map();

  const point = (z) => {
    const id = z.lat.toFixed(4) + ',' + z.lon.toFixed(4);
    if (!points.has(id)) {
      points.set(id, getJson(API + '/alerts/active?point=' + id, 6000).catch(e => { onError(e.message); return null; }));
    }
    return points.get(id);
  };

  // Rings for a forecast or fire zone, or null when they cannot be had right now.
  const shape = (kind, ugc) => {
    const id = 'nwszone_' + kind + '_' + ugc;
    if (!shapes.has(id)) {
      shapes.set(id, (async () => {
        if (store) {
          try {
            const held = await store.get(id, { type: 'json' });
            if (held && Array.isArray(held.rings) && now - held.t < SHAPE_TTL_MS) return held.rings;
          } catch (_) {}
        }
        if (fetched >= MAX_SHAPES) return null;
        fetched++;
        try {
          const rings = thin(ringsOf((await getJson(API + '/zones/' + kind + '/' + ugc, 5000)).geometry));
          if (!rings.length) return null;
          if (store) { try { await store.setJSON(id, { t: now, rings }); } catch (_) {} }
          return rings;
        } catch (_) { return null; }
      })());
    }
    return shapes.get(id);
  };

  async function touches(f, z, R) {
    const rings = ringsOf(f.geometry);
    if (rings.length) return ringsReach(rings, z);
    const p = f.properties;
    if (!countyHit(p, R)) return false;
    // e.g. https://api.weather.gov/zones/forecast/CAZ362
    const refs = (Array.isArray(p.affectedZones) ? p.affectedZones : [])
      .map(u => /\/zones\/(forecast|fire|county)\/(([A-Z]{2})[CZ]\d{3})$/.exec(String(u))).filter(Boolean);
    if (!refs.length || refs.some(m => m[1] === 'county')) return true;
    const near = refs.filter(m => R.states.has(m[3]));
    if (!near.length) return true;
    const got = await Promise.all(near.map(m => shape(m[1], m[2])));
    return got.some(r => r === null || ringsReach(r, z));
  }

  // NWS alerts for one zone as a FeatureCollection, or null when nothing could be asked.
  // `keep` drops alerts the caller would ignore before any zone shape is fetched for them.
  async function forZone(z, keep = () => true) {
    if (!national) national = getJson(NATIONAL, 9000).then(g => {
      if (!g || !Array.isArray(g.features)) throw new Error('bad list');
      return g.features.filter(f => f && f.properties);
    }).catch(e => { onError(e.message); return null; });
    const all = await national;
    if (!all) return point(z);
    const R = reach(z);
    const cand = all.filter(f => keep(f.properties));
    const hits = await Promise.all(cand.map(f => touches(f, z, R)));
    const features = cand.filter((f, i) => hits[i]);
    if (!R.onLand) {
      const here = await point(z);
      const have = new Set(features.map(f => f.id));
      for (const f of (here && Array.isArray(here.features) ? here.features : [])) if (!have.has(f.id)) features.push(f);
    }
    return { type: 'FeatureCollection', features };
  }

  return { forZone };
}

module.exports = { create, ringsReach, ringsOf, thin, reach, countyHit, NATIONAL, MAX_SHAPES };
