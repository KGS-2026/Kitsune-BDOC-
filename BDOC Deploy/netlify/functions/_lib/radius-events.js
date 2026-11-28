// radius-events.js — p218: the event kinds a radius alert can carry beyond p165's
// quakes, NWS warnings and fires (those stay in zone-alerts.js and are reused as is).
//
//   air       aircraft squawking 7500 (hijack), 7700 (emergency) or, at "all", 7600
//             (radio failure) inside the zone, from adsb.lol (ODbL, credited in the text)
//   conflict  news-coded violence near the zone from BDOC's own GDELT archive
//             (incidents-tick.mjs). Labelled as news reports, never as confirmed.
//
// Every event also carries `obj`, the same object shape js/bdoc-ontology.js gives the
// page, so a zone's optional BQL filter (js/bdoc-query.js, the p217 query language)
// decides on the server exactly what it would decide in the browser.
// Pure: no fetch, no Blobs, no clock unless passed in.
// (c) 2026 Kitsune Global Solutions LLC
'use strict';

const zl = require('./zone-alerts.js');
const BQL = require('../../../js/bdoc-query.js');

const SQUAWK_MEANING = { '7500': 'hijack', '7600': 'radio failure', '7700': 'emergency' };
const SQUAWK_LEVEL = { serious: ['7500', '7700'], all: ['7500', '7700', '7600'] };
const CAMEO_ROOT = { '18': 'assault', '19': 'fighting', '20': 'mass violence' };
const INCIDENT_MIN_SOURCES = { serious: 3, all: 2 };
const MAX_FILTER = 200;

const num = (v) => (typeof v === 'number' && isFinite(v) ? v : (typeof v === 'string' && v.trim() !== '' && isFinite(+v) ? +v : NaN));
const s = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);

// A BQL filter a subscriber attached to a zone. Must parse, and must be short.
function cleanFilter(raw) {
  const q = s(raw, MAX_FILTER + 1);
  if (!q) return '';
  if (q.length > MAX_FILTER) return { error: 'Keep a filter under ' + MAX_FILTER + ' characters.' };
  const p = BQL.parse(q);
  if (p.errors && p.errors.length) return { error: 'Filter: ' + p.errors[0] };
  if (/\b(near|within):/i.test(q)) return { error: 'The zone already sets the area. Leave near: and within: out of the filter.' };
  return q;
}

// adsb.lol /v2/sqk/<code> answers: { ac: [ readsb aircraft ] }. One list per code.
function squawkEvents(zones, prefs, lists, now) {
  if (!prefs.air || !lists) return [];
  const codes = SQUAWK_LEVEL[prefs.level] || SQUAWK_LEVEL.serious;
  const out = [];
  for (const code of codes) {
    const ac = (lists[code] && Array.isArray(lists[code].ac)) ? lists[code].ac : [];
    for (const a of ac) {
      if (!a || String(a.squawk || code) !== code) continue;
      if (a.alt_baro === 'ground') continue;           // ramp tests and parked jets
      const lat = num(a.lat), lon = num(a.lon);
      if (!isFinite(lat) || !isFinite(lon)) continue;
      const hex = s(a.hex, 8).toLowerCase().replace(/[^0-9a-f]/g, '');
      if (!hex) continue;
      for (const z of zones) {
        const d = zl.km(z.lat, z.lon, lat, lon);
        if (d > z.radKm) continue;
        const call = s(a.flight, 10) || s(a.r, 12) || hex.toUpperCase();
        const alt = num(a.alt_baro);
        const bits = [s(a.t, 8), Math.round(d) + ' km from ' + z.name, isFinite(alt) ? Math.round(alt).toLocaleString('en-US') + ' ft' : ''].filter(Boolean);
        out.push({
          key: 'sq:' + hex + ':' + code,
          tag: 'ra:sq:' + hex,
          zoneId: z.id,
          severity: code === '7500' ? 'critical' : code === '7700' ? 'high' : 'info',
          title: z.name + ': ' + call + ' squawking ' + code + ' (' + SQUAWK_MEANING[code] + ')',
          body: bits.join(', ') + '. Source: adsb.lol (ODbL).',
          url: zl.flyUrl(lat, lon, 40),
          obj: {
            id: 'air:' + hex, type: 'air', name: call, lat, lon, alt: isFinite(alt) ? alt : null, spd: num(a.gs) || null,
            hdg: num(a.track) || null, ts: now, src: 'adsb_lol', tags: ['emergency'], props: { squawk: code, reg: s(a.r, 12), ac: s(a.t, 8) }, text: call
          }
        });
        break;
      }
    }
  }
  return out;
}

// Rows from the incidents store: {code, lat, lon, prec, place, cc, m, s, a, url}.
// `a` is distinct articles. Region-precision rows are a province centroid, not a place,
// so "serious" skips them.
function incidentEvents(zones, prefs, rows, day, now) {
  if (!prefs.conflict || !Array.isArray(rows)) return [];
  const min = INCIDENT_MIN_SOURCES[prefs.level] || INCIDENT_MIN_SOURCES.serious;
  const out = [];
  for (const r of rows) {
    if (!r) continue;
    const lat = num(r.lat), lon = num(r.lon), a = num(r.a) || 0;
    if (!isFinite(lat) || !isFinite(lon)) continue;
    const root = String(r.code || '').slice(0, 2);
    if (!CAMEO_ROOT[root]) continue;
    if (a < min && !(root === '20' && a >= 1 && prefs.level === 'all')) continue;
    if (prefs.level !== 'all' && r.prec === 'region') continue;
    for (const z of zones) {
      const d = zl.km(z.lat, z.lon, lat, lon);
      if (d > z.radKm) continue;
      const place = s(r.place, 60) || (lat.toFixed(2) + ', ' + lon.toFixed(2));
      out.push({
        key: 'inc:' + day + ':' + r.code + ':' + lat + ':' + lon,
        tag: 'ra:inc:' + z.id,
        zoneId: z.id,
        severity: root === '20' || a >= 10 ? 'high' : 'info',
        title: z.name + ': news reports of ' + CAMEO_ROOT[root] + ' near ' + place,
        body: a + ' article' + (a === 1 ? '' : 's') + ', ' + Math.round(d) + ' km from your zone center. GDELT news coding, not confirmed.',
        url: zl.flyUrl(lat, lon, 60),
        obj: {
          id: 'inc:' + day + ':' + r.code + ':' + lat + ':' + lon, type: 'conflict', name: place, lat, lon, ts: now, src: 'gdelt',
          tags: [CAMEO_ROOT[root].replace(' ', '_')], props: { cameo: String(r.code || ''), articles: a, country: s(r.cc, 3) }, text: place
        }
      });
      break;
    }
  }
  return out;
}

// p165 events have no obj. Give quakes, NWS and fire one from what the event says,
// so a filter like "mag>=5" or "type:quake" works on them too.
function withObj(e, now) {
  if (e.obj) return e;
  const m = /M(\d+(?:\.\d+)?) earthquake/.exec(e.title || '');
  const c = /#v=1&c=(-?[\d.]+),(-?[\d.]+)/.exec(e.url || '');
  const lon = c ? +c[1] : null, lat = c ? +c[2] : null;
  let type = 'event';
  if (String(e.key).startsWith('eq:')) type = 'quake';
  else if (String(e.key).startsWith('fire:')) type = 'fire';
  else if (String(e.key).startsWith('nws:')) type = 'weather';
  return Object.assign({}, e, { obj: { id: e.key, type, name: e.title, lat, lon, ts: now, tags: [e.severity], props: m ? { mag: +m[1] } : {}, text: (e.title || '') + ' ' + (e.body || '') } });
}

// Keep only events whose zone has no filter, or whose object the filter matches.
function applyFilters(events, zones, now) {
  const byId = new Map(zones.map(z => [z.id, z]));
  return events.filter(e => {
    const z = e.zoneId ? byId.get(e.zoneId) : null;
    const q = z && typeof z.filter === 'string' ? z.filter : '';
    if (!q) return true;
    const o = withObj(e, now).obj;
    try { return BQL.run(q, [o], { now }).total > 0; } catch (_) { return false; }
  });
}

// zone-alerts.js quake events do not say which zone matched; nws and fire events are
// built per zone. The tick tags them with zoneId as it builds, so filters apply.
function tagZone(events, zoneId) { return events.map(e => Object.assign({}, e, { zoneId: e.zoneId || zoneId })); }

// Quakes: find the zone the same way quakeEvents does (first zone inside the radius).
function quakeZone(e, zones) {
  const c = /#v=1&c=(-?[\d.]+),(-?[\d.]+)/.exec(e.url || '');
  if (!c) return null;
  const lon = +c[1], lat = +c[2];
  const z = zones.find(z => zl.km(z.lat, z.lon, lat, lon) <= z.radKm);
  return z ? z.id : null;
}

module.exports = { SQUAWK_MEANING, CAMEO_ROOT, MAX_FILTER, cleanFilter, squawkEvents, incidentEvents, withObj, applyFilters, tagZone, quakeZone };
