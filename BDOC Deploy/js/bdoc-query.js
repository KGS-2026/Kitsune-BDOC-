// ============================================================
// BDOC QUERY LANGUAGE (BQL) — p217
// One query language over every live layer, the way an analyst asks:
//   type:air is:mil near:"Norfolk"~80km last:2h
//   type:vessel spd<1 within:view
//   type:quake mag>=5 OR (type:fire frp>100) sort:-mag limit:20
//   squawk:7500|7600|7700
// and a deterministic plain-English front end (no model, no cost, no data leaves
// the browser):
//   "military aircraft within 50 miles of Norfolk in the last 2 hours"
//
// Pure: no DOM, no Cesium, no network. Works in the page (window.BDOCQuery) and in
// node:test (module.exports). Place names in near:"..." are resolved by the caller
// (geocode once on Enter, cached) and passed in ctx.places, so a keystroke never
// sends anything to a third party.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
(function (root) {
  'use strict';

  // Fields the language knows. Anything else before a colon (http://, 12:30) is free text.
  const FIELD_ALIASES = {
    type: 'type', layer: 'type', kind: 'kind', is: 'is', has: 'has', not: 'not',
    near: 'near', within: 'within', last: 'last', since: 'since', before: 'before',
    sort: 'sort', limit: 'limit',
    name: 'name', callsign: 'cs', cs: 'cs', hex: 'hex', icao: 'hex', reg: 'reg', tail: 'reg',
    squawk: 'squawk', alt: 'alt', altitude: 'alt', spd: 'spd', speed: 'spd', hdg: 'hdg', heading: 'hdg',
    mmsi: 'mmsi', imo: 'imo', dest: 'dest', destination: 'dest', shiptype: 'shipType', nav: 'navStat',
    mag: 'mag', magnitude: 'mag', depth: 'depth', frp: 'frp', brt: 'brt', conf: 'conf',
    src: 'src', source: 'src', country: 'country', flag: 'flag', desc: 'desc', model: 'desc',
    id: 'id', gap: 'gapMin', dur: 'durMin'
  };
  const TYPE_ALIASES = {
    air: 'air', aircraft: 'air', plane: 'air', planes: 'air', flight: 'air', flights: 'air', jet: 'air', jets: 'air', adsb: 'air',
    vessel: 'vessel', vessels: 'vessel', ship: 'vessel', ships: 'vessel', boat: 'vessel', boats: 'vessel', ais: 'vessel', maritime: 'vessel',
    quake: 'quake', quakes: 'quake', earthquake: 'quake', earthquakes: 'quake', eq: 'quake', seismic: 'quake',
    fire: 'fire', fires: 'fire', wildfire: 'fire', wildfires: 'fire', hotspot: 'fire', hotspots: 'fire', firms: 'fire',
    sat: 'sat', sats: 'sat', satellite: 'sat', satellites: 'sat',
    conflict: 'conflict', conflicts: 'conflict', clash: 'conflict', clashes: 'conflict',
    battle: 'battle', battles: 'battle',
    event: 'event', events: 'event', alert: 'event', alerts: 'event',
    mil: 'mil', military: 'mil'
  };
  const DUR_UNITS = { s: 1e3, sec: 1e3, m: 6e4, min: 6e4, mins: 6e4, h: 36e5, hr: 36e5, hrs: 36e5, d: 864e5, day: 864e5, days: 864e5, w: 6048e5, wk: 6048e5 };
  const DIST_UNITS = { km: 1, m: 0.001, mi: 1.609344, nm: 1.852, ft: 0.0003048 };
  const DEFAULT_NEAR_KM = 50;
  const MAX_LIMIT = 5000, DEFAULT_LIMIT = 500;

  // ---------- tokenizer ----------
  function tokenize(q) {
    const out = [];
    const s = String(q || '');
    let i = 0;
    while (i < s.length) {
      const c = s[i];
      if (/\s/.test(c)) { i++; continue; }
      if (c === '(' || c === ')') { out.push({ t: c }); i++; continue; }
      let w = '', inQ = false;
      while (i < s.length) {
        const ch = s[i];
        if (ch === '"') { inQ = !inQ; w += ch; i++; continue; }
        if (!inQ && (/\s/.test(ch) || ch === '(' || ch === ')')) break;
        // bbox(...) keeps its own parentheses
        if (!inQ && ch === '(' ) break;
        w += ch; i++;
      }
      // within:bbox(...) — the word stopped at '(' ; glue the bracketed part back on
      if (/bbox$/i.test(w) && s[i] === '(') {
        const close = s.indexOf(')', i);
        if (close > i) { w += s.slice(i, close + 1); i = close + 1; }
      }
      if (w) out.push(classify(w));
    }
    return out;
  }
  function unquote(v) { v = String(v); return v.length >= 2 && v[0] === '"' && v[v.length - 1] === '"' ? v.slice(1, -1) : v.replace(/"/g, ''); }
  function classify(w) {
    const up = w.toUpperCase();
    if (up === 'OR' || w === '||') return { t: 'OR' };
    if (up === 'AND' || w === '&&') return { t: 'AND' };
    if (up === 'NOT') return { t: 'NOT' };
    if (w.length > 1 && w[0] === '-' && !/^-[\d.]/.test(w)) { const inner = classify(w.slice(1)); return { t: 'NEG', inner }; }
    const m = /^([a-zA-Z_]+)(>=|<=|!=|:|=|>|<)(.*)$/.exec(w);
    if (m && FIELD_ALIASES[m[1].toLowerCase()] && m[3] !== '') {
      return { t: 'TERM', field: FIELD_ALIASES[m[1].toLowerCase()], cmp: m[2] === '=' ? '=' : m[2], value: m[3], raw: w };
    }
    return { t: 'TEXT', value: unquote(w).toLowerCase(), raw: w };
  }

  // ---------- parser ----------
  function parse(q) {
    const toks = tokenize(q);
    const res = { raw: String(q || ''), ast: null, sort: null, limit: DEFAULT_LIMIT, errors: [], places: [] };
    let p = 0;
    const peek = () => toks[p];
    function primary() {
      const tk = toks[p];
      if (!tk) return null;
      if (tk.t === '(') {
        p++;
        const e = orExpr();
        if (peek() && peek().t === ')') p++; else res.errors.push('missing )');
        return e;
      }
      if (tk.t === ')') { p++; res.errors.push('unexpected )'); return null; }
      p++;
      return leaf(tk);
    }
    function leaf(tk) {
      if (tk.t === 'NEG') { const n = leaf(tk.inner); return n ? { op: 'not', item: n } : null; }
      if (tk.t === 'TEXT') return tk.value ? { op: 'text', value: tk.value } : null;
      if (tk.t === 'TERM') return term(tk);
      return null;
    }
    function unary() {
      const tk = peek();
      if (!tk) return null;
      if (tk.t === 'NOT') { p++; const n = unary(); return n ? { op: 'not', item: n } : null; }
      return primary();
    }
    function andExpr() {
      const items = [];
      while (p < toks.length) {
        const tk = peek();
        if (tk.t === 'OR' || tk.t === ')') break;
        if (tk.t === 'AND') { p++; continue; }
        const n = unary();
        if (n) items.push(n);
      }
      return items.length === 0 ? null : items.length === 1 ? items[0] : { op: 'and', items };
    }
    function orExpr() {
      const items = [];
      let n = andExpr();
      if (n) items.push(n);
      while (peek() && peek().t === 'OR') { p++; n = andExpr(); if (n) items.push(n); }
      return items.length === 0 ? null : items.length === 1 ? items[0] : { op: 'or', items };
    }
    function term(tk) {
      const f = tk.field, v = tk.value;
      if (f === 'sort') {
        let fld = unquote(v), dir = 'asc';
        if (fld[0] === '-') { dir = 'desc'; fld = fld.slice(1); }
        const mm = /^(.*):(asc|desc)$/i.exec(fld); if (mm) { fld = mm[1]; dir = mm[2].toLowerCase(); }
        res.sort = { field: FIELD_ALIASES[fld.toLowerCase()] || fld, dir };
        return null;
      }
      if (f === 'limit') {
        const n = parseInt(v, 10);
        if (isFinite(n) && n > 0) res.limit = Math.min(MAX_LIMIT, n); else res.errors.push('bad limit: ' + v);
        return null;
      }
      if (f === 'near') {
        const nv = parseNear(v);
        if (!nv) { res.errors.push('bad near: ' + v); return null; }
        if (nv.kind === 'place' && res.places.indexOf(nv.name) < 0) res.places.push(nv.name);
        return { op: 'near', near: nv };
      }
      if (f === 'within') {
        const wv = parseWithin(v);
        if (!wv) { res.errors.push('bad within: ' + v); return null; }
        return { op: 'within', within: wv };
      }
      if (f === 'last') {
        const ms = parseDur(v);
        if (!ms) { res.errors.push('bad last: ' + v); return null; }
        return { op: 'time', after: { rel: ms } };
      }
      if (f === 'since' || f === 'before') {
        const t = Date.parse(unquote(v));
        if (!isFinite(t)) { res.errors.push('bad ' + f + ': ' + v); return null; }
        return f === 'since' ? { op: 'time', after: { abs: t } } : { op: 'time', before: { abs: t } };
      }
      if (f === 'not') return { op: 'not', item: { op: 'term', field: 'is', cmp: ':', values: splitAlt(v) } };
      return { op: 'term', field: f, cmp: tk.cmp, values: splitAlt(v) };
    }
    res.ast = orExpr();
    while (p < toks.length) { // stray ')' — skip and keep parsing so one typo doesn't eat the query
      if (toks[p].t === ')') { res.errors.push('unexpected )'); p++; }
      const more = orExpr();
      if (more) res.ast = res.ast ? { op: 'and', items: [res.ast, more] } : more;
    }
    return res;
  }
  function splitAlt(v) { return unquote(v).split('|').map(s => s.trim().toLowerCase()).filter(Boolean); }
  function parseDur(v) {
    const m = /^(\d+(?:\.\d+)?)\s*([a-z]+)$/i.exec(unquote(v).trim());
    if (!m) return 0;
    const u = DUR_UNITS[m[2].toLowerCase()] || DUR_UNITS[m[2].toLowerCase().replace(/s$/, '')];
    return u ? Math.round(parseFloat(m[1]) * u) : 0;
  }
  function parseRadius(r) {
    if (r == null || r === '') return DEFAULT_NEAR_KM;
    const m = /^(\d+(?:\.\d+)?)\s*([a-z]*)$/i.exec(String(r).trim());
    if (!m) return null;
    const unit = DIST_UNITS[(m[2] || 'km').toLowerCase()];
    return unit ? parseFloat(m[1]) * unit : null;
  }
  function parseNear(v) {
    let s = String(v), rad = null;
    const tilde = s.lastIndexOf('~');
    if (tilde > 0 && s.lastIndexOf('"') < tilde) { rad = s.slice(tilde + 1); s = s.slice(0, tilde); }
    const radKm = parseRadius(rad);
    if (radKm == null || !(radKm > 0)) return null;
    const name = unquote(s).trim();
    if (!name) return null;
    if (/^me$/i.test(name)) return { kind: 'me', radKm };
    const ll = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.exec(name);
    if (ll) {
      const lat = +ll[1], lon = +ll[2];
      if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
      return { kind: 'point', lat, lon, radKm };
    }
    return { kind: 'place', name: name.toLowerCase(), label: name, radKm };
  }
  function parseWithin(v) {
    const s = unquote(v).trim();
    if (/^(view|screen|here)$/i.test(s)) return { kind: 'view' };
    const b = /^bbox\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)$/i.exec(s);
    if (b) return { kind: 'bbox', w: +b[1], s: +b[2], e: +b[3], n: +b[4] };
    if (!s) return null;
    return { kind: 'zone', name: s.toLowerCase() };
  }

  // ---------- evaluation ----------
  function haversineKm(lat1, lon1, lat2, lon2) {
    const R = 6371.0088, rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  }
  function inBox(lat, lon, b) {
    if (!b || !isFinite(lat) || !isFinite(lon)) return false;
    if (lat < b.s || lat > b.n) return false;
    return b.w <= b.e ? (lon >= b.w && lon <= b.e) : (lon >= b.w || lon <= b.e); // antimeridian
  }
  function hay(o) {
    if (o._hay != null) return o._hay;
    const parts = [o.name, o.text, o.type, o.src];
    if (o.tags) parts.push(o.tags.join(' '));
    if (o.props) for (const k in o.props) { const v = o.props[k]; if (v != null && typeof v !== 'object') parts.push(String(v)); }
    const h = parts.filter(Boolean).join(' ').toLowerCase();
    try { Object.defineProperty(o, '_hay', { value: h, enumerable: false, configurable: true, writable: true }); } catch (_) { }
    return h;
  }
  function fieldVal(o, f) {
    if (o[f] != null) return o[f];
    if (o.props && o.props[f] != null) return o.props[f];
    return null;
  }
  function globRe(v) { return new RegExp('^' + v.replace(/[.+?^${}()[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 'i'); }
  function num(v) {
    if (typeof v === 'number') return v;
    const m = /^(-?\d+(?:\.\d+)?)(k)?/i.exec(String(v).replace(/,/g, ''));
    if (!m) return NaN;
    return parseFloat(m[1]) * (m[2] ? 1000 : 1);
  }
  function matchOne(fv, want, cmp) {
    if (cmp === '>' || cmp === '<' || cmp === '>=' || cmp === '<=') {
      const a = num(fv), b = num(want);
      if (!isFinite(a) || !isFinite(b)) return false;
      return cmp === '>' ? a > b : cmp === '<' ? a < b : cmp === '>=' ? a >= b : a <= b;
    }
    const s = String(fv).toLowerCase();
    if (want.indexOf('*') >= 0) return globRe(want).test(s);
    if (cmp === '=' || cmp === '!=') return s === want || (isFinite(num(want)) && isFinite(num(fv)) && num(fv) === num(want) && /^-?[\d.]+$/.test(want));
    if (typeof fv === 'number') return isFinite(num(want)) && fv === num(want);
    return s.indexOf(want) >= 0;
  }
  function evalTerm(n, o) {
    const f = n.field, vals = n.values;
    if (f === 'type') {
      const t = String(o.type || '').toLowerCase();
      return vals.some(v => {
        const want = TYPE_ALIASES[v] || v;
        if (want === 'mil') return !!(o.tags && o.tags.indexOf('mil') >= 0);
        return t === want || globRe(v).test(t);
      });
    }
    if (f === 'is') {
      const tags = (o.tags || []).map(x => String(x).toLowerCase());
      return vals.some(v => tags.indexOf(v) >= 0);
    }
    if (f === 'has') return vals.some(v => { const x = fieldVal(o, FIELD_ALIASES[v] || v); return x != null && x !== '' && x !== 0; });
    const fv = fieldVal(o, f);
    if (n.cmp === '!=') return fv == null || !vals.some(v => matchOne(fv, v, '='));
    if (fv == null || fv === '') return false;
    return vals.some(v => matchOne(fv, v, n.cmp));
  }
  function centerOf(nv, ctx) {
    if (nv.kind === 'point') return { lat: nv.lat, lon: nv.lon };
    if (nv.kind === 'me') return ctx.me && isFinite(ctx.me.lat) ? ctx.me : null;
    const p = ctx.places && ctx.places[nv.name];
    return p && isFinite(p.lat) && isFinite(p.lon) ? p : null;
  }
  function evalNode(n, o, ctx) {
    if (!n) return true;
    switch (n.op) {
      case 'and': for (const it of n.items) if (!evalNode(it, o, ctx)) return false; return true;
      case 'or': for (const it of n.items) if (evalNode(it, o, ctx)) return true; return false;
      case 'not': return !evalNode(n.item, o, ctx);
      case 'text': return hay(o).indexOf(n.value) >= 0;
      case 'term': return evalTerm(n, o);
      case 'near': {
        const c = centerOf(n.near, ctx);
        if (!c) { ctx._unresolved && ctx._unresolved.add(n.near.label || n.near.kind); return false; }
        if (!isFinite(o.lat) || !isFinite(o.lon)) return false;
        const d = haversineKm(c.lat, c.lon, o.lat, o.lon);
        if (d <= n.near.radKm) { if (ctx._dist && (ctx._dist.get(o) == null || d < ctx._dist.get(o))) ctx._dist.set(o, d); return true; }
        return false;
      }
      case 'within': {
        const w = n.within;
        if (w.kind === 'view') return inBox(o.lat, o.lon, ctx.view);
        if (w.kind === 'bbox') return inBox(o.lat, o.lon, w);
        const z = (ctx.zones || []).find(z => String(z.name || '').toLowerCase() === w.name) ||
          (ctx.zones || []).find(z => String(z.name || '').toLowerCase().indexOf(w.name) >= 0);
        if (!z) { ctx._unresolved && ctx._unresolved.add('zone ' + w.name); return false; }
        if (z.bbox) return inBox(o.lat, o.lon, z.bbox);
        return isFinite(o.lat) && haversineKm(z.lat, z.lon, o.lat, o.lon) <= (+z.radKm || 0);
      }
      case 'time': {
        const ts = +o.ts;
        if (!isFinite(ts) || ts <= 0) return false;
        const now = ctx.now || Date.now();
        if (n.after) { const t = n.after.rel ? now - n.after.rel : n.after.abs; if (ts < t) return false; }
        if (n.before && ts >= n.before.abs) return false;
        return true;
      }
    }
    return false;
  }
  function hasOp(n, op) {
    if (!n) return false;
    if (n.op === op) return true;
    if (n.items) return n.items.some(x => hasOp(x, op));
    if (n.item) return hasOp(n.item, op);
    return false;
  }

  function run(query, objects, ctx) {
    const t0 = Date.now();
    const parsed = typeof query === 'string' ? parse(query) : query;
    const c = Object.assign({ now: Date.now() }, ctx || {});
    c._unresolved = new Set(); c._dist = new Map();
    const matches = [];
    const list = objects || [];
    for (let i = 0; i < list.length; i++) { const o = list[i]; if (o && evalNode(parsed.ast, o, c)) matches.push(o); }
    const dist = c._dist;
    const s = parsed.sort || (hasOp(parsed.ast, 'near') ? { field: '_dist', dir: 'asc' } : { field: 'ts', dir: 'desc' });
    const key = o => s.field === '_dist' ? (dist.has(o) ? dist.get(o) : Infinity) : fieldVal(o, s.field);
    matches.sort((a, b) => {
      const x = key(a), y = key(b);
      if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1;
      const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
      return s.dir === 'desc' ? -r : r;
    });
    const total = matches.length;
    const out = matches.slice(0, parsed.limit);
    const distances = out.map(o => dist.has(o) ? dist.get(o) : null);
    return { parsed, matches: out, total, distances, unresolved: Array.from(c._unresolved), tookMs: Date.now() - t0 };
  }

  // Is this string BQL (rather than a place name or callsign)?
  function looksLikeQuery(q) {
    const toks = tokenize(q);
    return toks.some(t => t.t === 'TERM' || (t.t === 'NEG' && t.inner && t.inner.t === 'TERM')) ||
      (toks.length >= 3 && toks.some(t => t.t === 'OR' || t.t === 'NOT'));
  }

  // ---------- plain English → BQL (deterministic) ----------
  const STOP_AFTER_PLACE = /\s+(?:in|within|over|above|below|under|with|that|which|who|heading|since|during|today|tonight|yesterday|faster|slower|higher|lower|from|for|this|last|past|and)\b|[,.?!;]|$/i;
  function fromNatural(text) {
    const orig = String(text || '').trim();
    let s = ' ' + orig.toLowerCase().replace(/[’']/g, "'") + ' ';
    const clauses = [];
    const types = [];
    const tags = [];
    const add = c => { if (clauses.indexOf(c) < 0) clauses.push(c); };
    const addType = t => { if (types.indexOf(t) < 0) types.push(t); };
    const addTag = t => { if (tags.indexOf(t) < 0) tags.push(t); };
    const events = [];
    const addEvent = k => { if (events.indexOf(k) < 0) events.push(k); };
    const cut = re => { s = s.replace(re, ' '); };

    // time first, so "in the last 6 hours" is never read as a place
    let m = /\b(?:in|over|during|within)?\s*(?:the\s+)?(?:last|past|previous)\s+(\d+(?:\.\d+)?|an?|one|two|three|six|twelve|24)?\s*(minutes?|mins?|hours?|hrs?|days?|weeks?)\b/.exec(s);
    if (m) {
      const words = { a: 1, an: 1, one: 1, two: 2, three: 3, six: 6, twelve: 12 };
      const n = m[1] ? (words[m[1]] || parseFloat(m[1])) : 1;
      const u = m[2][0] === 'm' ? 'm' : m[2][0] === 'h' ? 'h' : m[2][0] === 'd' ? 'd' : 'w';
      add('last:' + n + u); s = s.replace(m[0], ' ');
    } else if (/\btoday\b/.test(s)) { add('last:24h'); cut(/\btoday\b/); }
    else if (/\b(?:this|past) week\b/.test(s)) { add('last:7d'); cut(/\b(?:this|past) week\b/); }
    else if (/\byesterday\b/.test(s)) { add('last:48h'); cut(/\byesterday\b/); }
    else if (/\b(?:right now|now|currently|live)\b/.test(s)) { cut(/\b(?:right now|now|currently|live)\b/); }

    // emergencies and squawks
    if (/\b(?:emergenc\w*|mayday|hijack\w*|squawking? emergency)\b/.test(s)) { addType('air'); add('squawk:7500|7600|7700'); cut(/\b(?:emergenc\w*|mayday|hijack\w*)\b/); }
    m = /\bsquawk(?:ing)?\s*(\d{4})\b/.exec(s); if (m) { addType('air'); add('squawk:' + m[1]); s = s.replace(m[0], ' '); }

    // behaviour events from the AIS analytics (p218)
    if (/\b(?:went|gone|going) dark\b|\bdark (?:ships?|vessels?|tankers?)\b|\bais (?:gap|off)\b/.test(s)) { addEvent('dark'); cut(/\b(?:went|gone|going) dark\b|\bdark\b|\bais (?:gap|off)\b/); }
    if (/\b(?:ship[- ]to[- ]ship|sts|rendezvous|transfers?)\b/.test(s)) { addEvent('sts'); cut(/\b(?:ship[- ]to[- ]ship|sts|rendezvous|transfers?)\b/); }
    if (/\b(?:spoof\w*|impossible jumps?|teleport\w*)\b/.test(s)) { addEvent('jump'); cut(/\b(?:spoof\w*|impossible jumps?|teleport\w*)\b/); }

    // qualifiers
    if (/\b(?:military|mil)\b/.test(s)) { addTag('mil'); cut(/\b(?:military|mil)\b/); }
    if (/\b(?:vip|government|state) (?:jets?|aircraft|planes?|flights?)\b/.test(s)) { addTag('vip'); }
    if (/\btankers?\b/.test(s) && !/\b(?:air|aerial|refuel\w*)\b/.test(s)) { addType('vessel'); addTag('tanker'); cut(/\btankers?\b/); }
    if (/\bcargo\b/.test(s)) { addType('vessel'); addTag('cargo'); cut(/\bcargo\b/); }
    if (/\bfishing\b/.test(s)) { addType('vessel'); addTag('fishing'); cut(/\bfishing\b/); }
    if (/\b(?:helicopters?|helos?|choppers?)\b/.test(s)) { addType('air'); addTag('heli'); cut(/\b(?:helicopters?|helos?|choppers?)\b/); }
    if (/\b(?:drones?|uavs?)\b/.test(s)) { addType('air'); addTag('uav'); cut(/\b(?:drones?|uavs?)\b/); }

    // layer nouns
    const nouns = [
      [/\b(?:aircraft|planes?|jets?|flights?|airplanes?|traffic)\b/, 'air'],
      [/\b(?:ships?|vessels?|boats?|maritime)\b/, 'vessel'],
      [/\b(?:earthquakes?|quakes?|seismic)\b/, 'quake'],
      [/\b(?:fires?|wildfires?|hotspots?|burns?)\b/, 'fire'],
      [/\b(?:satellites?|sats)\b/, 'sat'],
      [/\b(?:conflicts?|clashes|attacks?|strikes?|fighting)\b/, 'conflict']
    ];
    for (const [re, t] of nouns) if (re.test(s)) { addType(t); cut(re); }

    // magnitude (quakes)
    m = /\b(?:over|above|greater than|bigger than|at least|>=?|of)?\s*(?:magnitude|mag|m)\s*(\d(?:\.\d)?)\s*(?:\+|or (?:more|greater|bigger|higher)|and up)?/.exec(s) ||
        (types.indexOf('quake') >= 0 ? /\b(?:over|above|greater than|bigger than|at least)\s*(\d(?:\.\d)?)\b(?!\s*(?:miles?|km|nm|feet|ft|knots?|kts?))/.exec(s) : null);
    if (m) { addType('quake'); add('mag>=' + m[1]); s = s.replace(m[0], ' '); }

    // altitude
    m = /\b(above|over|higher than|below|under|lower than)\s*([\d,.]+)\s*(k|thousand)?\s*(?:feet|ft)\b/.exec(s);
    if (m) {
      let n = parseFloat(m[2].replace(/,/g, '')); if (m[3]) n *= 1000;
      add('alt' + (/above|over|higher/.test(m[1]) ? '>' : '<') + Math.round(n)); s = s.replace(m[0], ' ');
      if (!types.length) addType('air');
    }
    // speed
    m = /\b(faster than|above|over|slower than|below|under|less than)\s*(\d+(?:\.\d+)?)\s*(?:knots|kts?|kn)\b/.exec(s);
    if (m) { add('spd' + (/faster|above|over/.test(m[1]) ? '>' : '<') + m[2]); s = s.replace(m[0], ' '); }
    if (/\b(?:stopped|stationary|drifting|not moving|loitering)\b/.test(s)) { add('spd<1'); cut(/\b(?:stopped|stationary|drifting|not moving|loitering)\b/); }

    // where
    if (/\b(?:in|on)\s+(?:the\s+)?(?:view|screen|this area|the area|frame|map)\b|\bon screen\b|\bvisible\b/.test(s)) { add('within:view'); cut(/\b(?:in|on)\s+(?:the\s+)?(?:view|screen|this area|the area|frame|map)\b|\bon screen\b|\bvisible\b/); }
    m = /\b(?:near|around|close to)\s+me\b|\bnearby\b|\baround here\b/.exec(s);
    if (m) { add('near:me~25km'); s = s.replace(m[0], ' '); }
    m = /\bwithin\s+(\d+(?:\.\d+)?)\s*(miles?|mi|km|kilometers?|nm|nautical miles?)\s+(?:of|from|around)\s+/.exec(s);
    let radius = null;
    if (m) {
      const u = /^n/.test(m[2]) ? 'nm' : /^k/.test(m[2]) ? 'km' : 'mi';
      radius = m[1] + u;
      s = s.replace(m[0], ' near ');
    }
    m = /\b(?:near|around|off the coast of|off|close to|outside|over|in|at|by)\s+(?:the\s+)?([a-z][a-z0-9 '.-]*?)(?=\s+(?:in|within|over|above|below|under|with|that|which|who|heading|since|during|today|tonight|yesterday|faster|slower|higher|lower|from|for|this|last|past|and)\b|[,.?!;]|\s*$)/.exec(s);
    if (m) {
      const place = m[1].trim().replace(/\s+/g, ' ');
      const bad = /^(?:me|here|view|screen|area|map|it|them|there|the world|world|all|any|general)$/.test(place) || /^\d/.test(place) || place.length < 2;
      if (!bad) {
        const label = recase(orig, place);
        add('near:"' + label + '"~' + (radius || defaultRadius(types)));
        s = s.replace(m[0], ' ');
      }
    }

    // a callsign / tail / MMSI the person typed stays as free text
    const leftovers = [];
    const ids = s.match(/\b(?:[a-z]{2,4}\d{1,4}[a-z]?|n\d{1,5}[a-z]{0,2}|\d{9})\b/g) || [];
    for (const id of ids) leftovers.push(id);
    m = /\b(?:named|called)\s+([a-z0-9 '-]+?)(?=\s+(?:in|near|within|over)\b|[,.?!;]|\s*$)/.exec(s);
    if (m) add('name:"' + m[1].trim() + '"');

    // behaviour events carry the vessel's own tags (tanker, cargo...), so "dark tankers"
    // is type:event kind:dark is:tanker, not type:vessel AND type:event (which matches nothing)
    if (events.length) {
      for (let i = types.length - 1; i >= 0; i--) if (types[i] === 'vessel') types.splice(i, 1);
      types.push('event');
      clauses.unshift('kind:' + events.join('|'));
    }
    if (types.length) clauses.unshift('type:' + types.join('|'));
    tags.slice().reverse().forEach(t => clauses.splice(types.length ? 1 : 0, 0, 'is:' + t));
    leftovers.forEach(l => add(l));
    const structured = clauses.filter(c => !/^[a-z0-9]+$/.test(c));
    return {
      bql: clauses.join(' '),
      clauses, types, tags, events,
      confident: structured.length >= 1 && (types.length > 0 || tags.length > 0 || clauses.some(c => /^(?:near|within|type|squawk|kind)/.test(c)))
    };
  }
  function defaultRadius(types) {
    if (types.length === 1 && types[0] === 'vessel') return '50km';
    if (types.length === 1 && types[0] === 'quake') return '250km';
    if (types.length === 1 && types[0] === 'air') return '80km';
    return '100km';
  }
  // keep the person's own capitalisation for the place label
  function recase(orig, lower) {
    const i = orig.toLowerCase().indexOf(lower);
    if (i >= 0) {
      const o = orig.slice(i, i + lower.length);
      if (o !== lower) return o;
    }
    return lower.replace(/\b[a-z]/g, c => c.toUpperCase());
  }

  // Short human description of a parsed query, for the "Interpreted as" line.
  function describe(parsed) {
    const parts = [];
    (function walk(n, neg) {
      if (!n) return;
      if (n.op === 'and') return n.items.forEach(x => walk(x, neg));
      if (n.op === 'or') { parts.push((neg ? 'not ' : '') + 'one of ' + n.items.length + ' options'); return; }
      if (n.op === 'not') return walk(n.item, !neg);
      const pre = neg ? 'not ' : '';
      if (n.op === 'text') parts.push(pre + '"' + n.value + '"');
      else if (n.op === 'term') parts.push(pre + n.field + ' ' + (n.cmp === ':' ? 'is ' : n.cmp + ' ') + n.values.join(' or '));
      else if (n.op === 'near') parts.push(pre + 'within ' + Math.round(n.near.radKm) + ' km of ' + (n.near.kind === 'me' ? 'you' : n.near.kind === 'point' ? n.near.lat + ', ' + n.near.lon : n.near.label));
      else if (n.op === 'within') parts.push(pre + 'inside ' + (n.within.kind === 'view' ? 'the current view' : n.within.kind === 'bbox' ? 'the box' : 'zone ' + n.within.name));
      else if (n.op === 'time') parts.push(pre + (n.after && n.after.rel ? 'seen in the last ' + fmtDur(n.after.rel) : n.after ? 'since ' + new Date(n.after.abs).toISOString().slice(0, 16) : 'before ' + new Date(n.before.abs).toISOString().slice(0, 16)));
    })(parsed.ast, false);
    return parts.join(', ');
  }
  function fmtDur(ms) {
    if (ms % 864e5 === 0) return (ms / 864e5) + ' d';
    if (ms % 36e5 === 0) return (ms / 36e5) + ' h';
    return Math.round(ms / 6e4) + ' min';
  }

  const api = { tokenize, parse, run, evalNode, looksLikeQuery, fromNatural, describe, haversineKm, inBox, parseNear, parseDur, FIELD_ALIASES, TYPE_ALIASES, VERSION: 'p217' };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.BDOCQuery = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
