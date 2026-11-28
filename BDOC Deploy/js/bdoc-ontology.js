// ============================================================
// BDOC OBJECT INDEX ("ontology-lite") — p217
// Every live layer becomes the same kind of object, so one query, one rule and one
// export work across aircraft, ships, quakes, fires, satellites, conflict markers and
// the AIS behaviour events (p218):
//   { id, type, name, lat, lon, alt(ft), spd(kt), hdg, ts(ms), src, tags[], props{}, text, ent }
// Adapters read the raw record a loader attached to its entity (_ac for aircraft,
// _bdoc for the rest). Entities without one still index by name, position and the
// plain text of their popup, so nothing on the globe is unsearchable.
// Pure apart from collect(): no DOM. Works in node:test via module.exports.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
(function (root) {
  'use strict';

  const SRC = {
    adsb_lol: 'ADS-B (adsb.lol)', opensky: 'ADS-B (OpenSky)', airplanes_live: 'ADS-B (airplanes.live)',
    ais: 'AIS (AISstream via BDOC relay)', usgs: 'USGS earthquakes', firms: 'NASA FIRMS',
    celestrak: 'CelesTrak TLE', conflict: 'BDOC conflict monitor', behaviour: 'BDOC AIS analytics'
  };
  const num = v => (v === '' || v == null || !isFinite(+v)) ? null : +v;
  const okPos = (lat, lon) => isFinite(lat) && isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);

  // Ship type code → tag (ITU-R M.1371 ranges)
  function shipTags(t) {
    t = +t || 0;
    const out = [];
    if (t >= 80 && t <= 89) out.push('tanker');
    else if (t >= 70 && t <= 79) out.push('cargo');
    else if (t >= 60 && t <= 69) out.push('passenger');
    else if (t === 30) out.push('fishing');
    else if (t === 35) out.push('mil');
    else if (t === 31 || t === 32 || t === 52) out.push('tug');
    else if (t === 36 || t === 37) out.push('pleasure');
    else if (t === 51) out.push('sar');
    else if (t === 55) out.push('law');
    return out;
  }

  function fromAircraft(ac, now) {
    if (!ac || !okPos(+ac.lat, +ac.lon)) return null;
    const tags = [];
    if (ac.isMil) tags.push('mil');
    if (ac.isVIP) tags.push('vip');
    const sq = String(ac.squawk || '');
    if (/^7(500|600|700)$/.test(sq)) tags.push('emergency');
    const cat = String(ac.category || '');
    if (cat === 'A7') tags.push('heli');
    if (cat === 'B6') tags.push('uav');
    const cs = String(ac.cs || '').trim();
    return {
      id: 'air:' + String(ac.hex || cs).toLowerCase(), type: 'air',
      name: cs || ac.reg || String(ac.hex || '').toUpperCase(),
      lat: +ac.lat, lon: +ac.lon, alt: num(ac.alt), spd: num(ac.spd), hdg: num(ac.hdg),
      ts: num(ac.ts) || now, src: SRC[ac.src] || ac.src || 'ADS-B', tags,
      props: { hex: ac.hex || '', cs, reg: ac.reg || '', squawk: sq, desc: ac.desc || '', model: ac.t || '', category: cat, country: ac.country || '' }
    };
  }
  function fromVessel(v, now) {
    if (!v || !okPos(+v.lat, +v.lon)) return null;
    const tags = shipTags(v.shipType);
    const nav = +v.navStat;
    if (nav === 1) tags.push('anchored');
    if (nav === 5) tags.push('moored');
    return {
      id: 'vessel:' + v.mmsi, type: 'vessel', name: v.name || ('MMSI ' + v.mmsi),
      lat: +v.lat, lon: +v.lon, alt: null, spd: num(v.sog), hdg: num(v.hdg != null ? v.hdg : v.cog),
      ts: num(v.heard) || now, src: SRC.ais, tags,
      props: { mmsi: String(v.mmsi), imo: v.imo ? String(v.imo) : '', cs: v.callSign || '', dest: v.dest || '', shipType: num(v.shipType), navStat: nav }
    };
  }
  function fromQuake(q) {
    if (!q || !okPos(+q.lat, +q.lon)) return null;
    const tags = [];
    if (q.tsunami) tags.push('tsunami');
    if (+q.mag >= 6) tags.push('major');
    return {
      id: 'quake:' + (q.id || (q.lat + ',' + q.lon + ',' + q.ts)), type: 'quake',
      name: 'M' + (+q.mag).toFixed(1) + ' ' + (q.place || ''), lat: +q.lat, lon: +q.lon,
      alt: null, spd: null, hdg: null, ts: num(q.ts), src: SRC.usgs, tags,
      props: { mag: num(q.mag), depth: num(q.depth), place: q.place || '' }
    };
  }
  function firmsTime(date, time) {
    if (!date) return null;
    const t = String(time || '0').padStart(4, '0');
    const ms = Date.parse(String(date) + 'T' + t.slice(0, 2) + ':' + t.slice(2, 4) + ':00Z');
    return isFinite(ms) ? ms : null;
  }
  function fromFire(f) {
    if (!f || !okPos(+f.lat, +f.lon)) return null;
    const frp = num(f.frp);
    const tags = [];
    if (frp != null && frp >= 100) tags.push('intense');
    return {
      id: 'fire:' + (+f.lat).toFixed(4) + ',' + (+f.lon).toFixed(4) + ',' + (f.acqDate || '') + (f.acqTime || ''), type: 'fire',
      name: 'Fire ' + (+f.lat).toFixed(3) + ', ' + (+f.lon).toFixed(3), lat: +f.lat, lon: +f.lon,
      alt: null, spd: null, hdg: null, ts: firmsTime(f.acqDate, f.acqTime), src: SRC.firms, tags,
      props: { frp, brt: num(f.brt), conf: f.conf || '' }
    };
  }
  function fromSat(s) {
    if (!s || !okPos(+s.lat, +s.lon)) return null;
    const tags = [];
    if (s.isMil) tags.push('mil');
    return {
      id: 'sat:' + (s.norad || s.name), type: 'sat', name: s.name || ('NORAD ' + s.norad), lat: +s.lat, lon: +s.lon,
      alt: s.altKm != null ? Math.round(+s.altKm * 3280.84) : null, spd: null, hdg: null, ts: num(s.ts), src: SRC.celestrak, tags,
      props: { norad: s.norad ? String(s.norad) : '', group: s.group || '', altKm: num(s.altKm) }
    };
  }
  function fromConflict(c) {
    if (!c || !okPos(+c.lat, +c.lon)) return null;
    const t = Date.parse(c.date || '');
    return {
      id: 'conflict:' + (c.id || (c.name + '@' + c.lat + ',' + c.lon)), type: 'conflict', name: c.name || 'Conflict event',
      lat: +c.lat, lon: +c.lon, alt: null, spd: null, hdg: null, ts: isFinite(t) ? t : null, src: c.src || SRC.conflict,
      tags: (+c.lv >= 4 ? ['high'] : []), text: c.desc || '', props: { level: num(c.lv), date: c.date || '' }
    };
  }
  // p218 behaviour events: { kind:'dark'|'sts'|'jump', mmsi, name, lat, lon, ts, gapMin, durMin, other, shipType, ... }
  function fromEvent(e) {
    if (!e || !okPos(+e.lat, +e.lon)) return null;
    const label = e.kind === 'dark' ? 'Went dark' : e.kind === 'sts' ? 'Possible ship-to-ship' : e.kind === 'jump' ? 'Impossible jump' : 'Event';
    const tags = ['behaviour', e.kind].concat(shipTags(e.shipType));
    return {
      id: 'event:' + (e.id || (e.kind + ':' + e.mmsi + ':' + e.ts)), type: 'event',
      name: label + ': ' + (e.name || ('MMSI ' + e.mmsi)) + (e.otherName ? ' + ' + e.otherName : ''),
      lat: +e.lat, lon: +e.lon, alt: null, spd: null, hdg: null, ts: num(e.ts), src: SRC.behaviour, tags,
      inferred: true,
      props: { kind: e.kind, mmsi: String(e.mmsi || ''), other: e.other ? String(e.other) : '', gapMin: num(e.gapMin), durMin: num(e.durMin), kn: num(e.kn), km: num(e.km), coverage: num(e.coverage) }
    };
  }
  function stripHtml(h) {
    return String(h || '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&#?\w+;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600);
  }
  // Anything with a name and a position: battle markers, layers we have no adapter for yet.
  function fromEntity(ent, type, posFn, now) {
    if (!ent || !ent.name || typeof posFn !== 'function') return null;
    let p = null;
    try { p = posFn(ent); } catch (_) { p = null; }
    if (!p || !okPos(p.lat, p.lon)) return null;
    let desc = '';
    try {
      const d = ent.description;
      if (typeof d === 'string') desc = d;
      else if (d && typeof d.getValue === 'function' && d.isConstant !== false) desc = d.getValue() || '';
    } catch (_) { desc = ''; }
    const name = stripHtml(ent.name);
    const text = stripHtml(desc);
    const tags = /\bmilitary\b|\bUSA[\s-]?\d|\bNROL\b/i.test(name + ' ' + text) ? ['mil'] : [];
    return {
      id: type + ':' + (ent.id || name + '@' + p.lat.toFixed(3) + ',' + p.lon.toFixed(3)), type, name,
      lat: p.lat, lon: p.lon, alt: p.altFt != null ? p.altFt : null, spd: null, hdg: null, ts: null,
      src: 'BDOC ' + type, tags, text, props: {}
    };
  }

  function adapt(ent, layerType, posFn, now) {
    if (!ent) return null;
    let o = null;
    if (ent._ac) o = fromAircraft(ent._ac, now);
    else if (ent._bdoc) {
      const b = ent._bdoc;
      const k = b.kind || layerType;
      o = k === 'quake' ? fromQuake(b) : k === 'fire' ? fromFire(b) : k === 'sat' ? fromSat(b)
        : k === 'conflict' ? fromConflict(b) : k === 'event' ? fromEvent(b) : (k === 'vessel' || b.mmsi) ? fromVessel(b, now) : null;
    }
    if (!o && !ent._bdoc && !ent._ac) o = fromEntity(ent, layerType, posFn, now);
    if (o) { try { Object.defineProperty(o, 'ent', { value: ent, enumerable: false, configurable: true }); } catch (_) { } }
    return o;
  }

  // Which global arrays hold which layer. Evaluated at call time (classic scripts share
  // one global scope, so top-level `let airEnts` is visible here without window.).
  const LAYERS = [
    ['air', 'airEnts'], ['air', 'milEnts'], ['vessel', 'vesselEnts'], ['quake', 'eqEnts'], ['fire', 'fireEnts'],
    ['sat', 'satEnts'], ['conflict', 'confEnts'], ['battle', 'battleEntities']
  ];
  function readGlobal(name) {
    try { return (0, eval)('typeof ' + name + '!=="undefined"?' + name + ':undefined'); } catch (_) { return undefined; }
  }

  // Build a fresh index from arrays: sources = { airEnts:[...], ... } (tests) or the page globals.
  function collect(sources, posFn, now) {
    now = now || Date.now();
    const out = [], seen = new Set();
    const get = name => sources ? sources[name] : readGlobal(name);
    for (const [type, name] of LAYERS) {
      const arr = get(name);
      if (!arr || typeof arr.length !== 'number') continue;
      for (let i = 0; i < arr.length; i++) {
        const ent = arr[i];
        if (!ent) continue;
        // rings/halos for quakes and fires carry no name or record: skip them quietly
        if (!ent._ac && !ent._bdoc && !ent.name) continue;
        const o = adapt(ent, type, posFn, now);
        if (!o || seen.has(o.id)) continue;
        seen.add(o.id); out.push(o);
      }
    }
    const extra = sources ? sources.events : (root && root.BDOCBehaviour && root.BDOCBehaviour.events);
    if (Array.isArray(extra)) for (const e of extra) { const o = fromEvent(e); if (o && !seen.has(o.id)) { seen.add(o.id); out.push(o); } }
    const byo = sources ? sources.imported : (root && root.BDOCImported);
    if (Array.isArray(byo)) for (const o of byo) if (o && o.id && !seen.has(o.id) && okPos(o.lat, o.lon)) { seen.add(o.id); out.push(o); }
    return out;
  }

  // Page helper: Cesium position → lat/lon, cached index for 2 s so typing doesn't rebuild it.
  let _cache = null, _cacheAt = 0;
  function cesiumPos(ent) {
    const C = root && root.Cesium;
    if (!C || !ent || !ent.position) return null;
    const c = ent.position.getValue ? ent.position.getValue(C.JulianDate.now()) : ent.position;
    if (!c) return null;
    const k = C.Cartographic.fromCartesian(c);
    if (!k) return null;
    return { lat: C.Math.toDegrees(k.latitude), lon: C.Math.toDegrees(k.longitude), altFt: k.height ? k.height * 3.28084 : null };
  }
  function snapshot(force) {
    const now = Date.now();
    if (!force && _cache && now - _cacheAt < 2000) return _cache;
    _cache = collect(null, cesiumPos, now); _cacheAt = now;
    return _cache;
  }
  function counts(objs) {
    const c = {};
    for (const o of objs) c[o.type] = (c[o.type] || 0) + 1;
    return c;
  }

  const api = { collect, snapshot, adapt, counts, fromAircraft, fromVessel, fromQuake, fromFire, fromSat, fromConflict, fromEvent, fromEntity, shipTags, stripHtml, SRC, VERSION: 'p217' };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.BDOCOntology = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
