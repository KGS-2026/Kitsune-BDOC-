// p217: analyst core.
//   1. BQL: one query language over every live layer (js/bdoc-query.js), with a
//      deterministic plain-English front end (no model, nothing leaves the browser).
//   2. Object index (js/bdoc-ontology.js): aircraft, ships, quakes, fires, satellites,
//      conflict markers and AIS behaviour events as one kind of object.
//   3. Alert rules (js/bdoc-rules.js): "new" and "count" rules with throttle and history.
//   4. Analyst glue (js/bdoc-analyst.js): cited brief, case file export, search bar and
//      Kitsune AI hooks. The search bar no longer geocodes on every keystroke.
// node --test tests/release-p217.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const HTML = read('index.html');
const SW = read('service-worker.js');
const AI = read('js/kitsune-ai.js');
const Q = require('../js/bdoc-query.js');
const ONT = require('../js/bdoc-ontology.js');
const RULES = require('../js/bdoc-rules.js');
const AN = require('../js/bdoc-analyst.js');

const NOW = Date.parse('2026-11-28T18:00:00Z');
const NORFOLK = { lat: 36.85, lon: -76.29 };
function world() {
  return [
    ONT.fromAircraft({ hex: 'ae1234', cs: 'RCH401', lat: 36.9, lon: -76.2, alt: 31000, spd: 440, hdg: 90, isMil: true, squawk: '4421', t: 'C17', src: 'adsb_lol' }, NOW - 60e3),
    ONT.fromAircraft({ hex: 'a0b1c2', cs: 'UAL123', lat: 36.7, lon: -76.5, alt: 9000, spd: 250, hdg: 180, isMil: false, squawk: '7700', src: 'adsb_lol' }, NOW - 30e3),
    ONT.fromAircraft({ hex: 'ae9999', cs: 'TOPCAT1', lat: 51.5, lon: -0.1, alt: 1500, spd: 120, isMil: true, category: 'A7', src: 'adsb_lol' }, NOW - 10 * 3600e3),
    ONT.fromVessel({ mmsi: 366999001, name: 'GULF STAR', lat: 36.95, lon: -76.33, sog: 0.2, cog: 10, shipType: 84, navStat: 0, dest: 'NORFOLK', heard: NOW - 120e3 }, NOW),
    ONT.fromVessel({ mmsi: 538000777, name: 'OCEAN DAWN', lat: 26.3, lon: 56.4, sog: 11.5, shipType: 71, navStat: 0, heard: NOW - 300e3 }, NOW),
    ONT.fromQuake({ id: 'us7000abcd', lat: 38.2, lon: 142.1, mag: 6.3, depth: 24, place: 'off the east coast of Honshu', ts: NOW - 3 * 3600e3, tsunami: true }),
    ONT.fromQuake({ id: 'nc1', lat: 37.5, lon: -122, mag: 3.1, depth: 8, place: 'Bay Area', ts: NOW - 30 * 3600e3 }),
    ONT.fromFire({ lat: 34.1, lon: -118.3, frp: 180, brt: 380, conf: 'h', acqDate: '2026-11-28', acqTime: '1530' }),
    ONT.fromEvent({ kind: 'dark', mmsi: 538000777, name: 'OCEAN DAWN', lat: 26.3, lon: 56.4, ts: NOW - 90 * 60e3, gapMin: 95, shipType: 84 }),
    ONT.fromSat({ norad: 25544, name: 'ISS (ZARYA)', lat: 10, lon: 170, altKm: 420, ts: NOW })
  ];
}
const CTX = { now: NOW, places: { norfolk: NORFOLK }, view: { w: -80, s: 34, e: -70, n: 40 }, zones: [{ name: 'Hampton Roads', lat: 36.95, lon: -76.3, radKm: 30 }] };
const names = r => r.matches.map(o => o.name);

// ---------- BQL ----------
test('BQL parses fields, Boolean logic, sort and limit', () => {
  const p = Q.parse('type:quake mag>=5 OR (type:fire frp>100) sort:-mag limit:20');
  assert.equal(p.ast.op, 'or');
  assert.deepEqual(p.sort, { field: 'mag', dir: 'desc' });
  assert.equal(p.limit, 20);
  assert.deepEqual(p.errors, []);
  const n = Q.parse('near:"Tampa Bay"~25mi -type:sat within:bbox(-10,30,10,40)');
  assert.equal(n.places[0], 'tampa bay');
  assert.ok(Math.abs(n.ast.items[0].near.radKm - 40.23) < 0.01);
  assert.deepEqual(n.ast.items[2].within, { kind: 'bbox', w: -10, s: 30, e: 10, n: 40 });
  assert.equal(n.ast.items[1].op, 'not');
  assert.deepEqual(Q.parse('near:27.9,-82.4~10km').ast.near, { kind: 'point', lat: 27.9, lon: -82.4, radKm: 10 });
  assert.equal(Q.parse('near:me').ast.near.kind, 'me');
  assert.equal(Q.parse('limit:999999').limit, 5000);
  assert.ok(Q.parse('near:91,0').errors.length, 'impossible latitude is an error');
  assert.ok(Q.parse('type:air )').errors.includes('unexpected )'));
  assert.equal(Q.parseDur('6h'), 6 * 36e5);
  assert.equal(Q.parseDur('90min'), 90 * 6e4);
});

test('plain words, URLs and callsigns are not mistaken for queries', () => {
  for (const s of ['Tampa', 'UAL123', 'Strait of Hormuz', 'https://example.com', '12:30', '36.85, -76.29'])
    assert.equal(Q.looksLikeQuery(s), false, s);
  for (const s of ['type:air', 'alt>30000', '-is:mil type:air', 'squawk:7700', 'mag>=5', 'near:"Norfolk"~50km'])
    assert.equal(Q.looksLikeQuery(s), true, s);
});

test('run: type, tags, comparisons, alternation and emergency squawks', () => {
  const w = world();
  assert.deepEqual(names(Q.run('type:air is:mil', w, CTX)).sort(), ['RCH401', 'TOPCAT1']);
  assert.deepEqual(names(Q.run('type:air alt>30k', w, CTX)), ['RCH401']);
  assert.deepEqual(names(Q.run('squawk:7500|7600|7700', w, CTX)), ['UAL123']);
  assert.deepEqual(names(Q.run('type:vessel is:tanker', w, CTX)), ['GULF STAR']);
  assert.deepEqual(names(Q.run('type:quake mag>=6', w, CTX)), ['M6.3 off the east coast of Honshu']);
  assert.deepEqual(names(Q.run('type:air -is:mil', w, CTX)), ['UAL123']);
  assert.deepEqual(names(Q.run('type:air NOT is:mil', w, CTX)), ['UAL123']);
  assert.deepEqual(names(Q.run('is:heli', w, CTX)), ['TOPCAT1']);
  assert.deepEqual(names(Q.run('cs:rch*', w, CTX)), ['RCH401']);
  assert.deepEqual(names(Q.run('honshu', w, CTX)), ['M6.3 off the east coast of Honshu'], 'free text searches names');
  assert.deepEqual(names(Q.run('type:fire frp>100 OR is:tsunami sort:name', w, CTX)), ['Fire 34.100, -118.300', 'M6.3 off the east coast of Honshu']);
  assert.equal(Q.run('type:air limit:1', w, CTX).matches.length, 1);
  assert.equal(Q.run('type:air limit:1', w, CTX).total, 3);
});

test('run: near sorts by distance; within view, box and zone; time windows', () => {
  const w = world();
  const r = Q.run('near:"Norfolk"~40km', w, CTX);
  assert.deepEqual(r.matches.map(o => o.type).sort(), ['air', 'air', 'vessel']);
  for (let i = 1; i < r.distances.length; i++) assert.ok(r.distances[i] >= r.distances[i - 1], 'nearest first');
  assert.ok(r.distances[0] < 15);
  const un = Q.run('near:"Atlantis"~40km', w, CTX);
  assert.equal(un.total, 0);
  assert.deepEqual(un.unresolved, ['Atlantis']);
  assert.deepEqual(names(Q.run('within:view type:vessel', w, CTX)), ['GULF STAR']);
  assert.deepEqual(names(Q.run('within:"hampton roads" type:air', w, CTX)), ['RCH401']);
  // a box across the antimeridian still holds the ISS at 170E and Honshu at 142E
  assert.deepEqual(names(Q.run('within:bbox(140,0,-170,45)', w, CTX)).sort(), ['ISS (ZARYA)', 'M6.3 off the east coast of Honshu']);
  assert.deepEqual(names(Q.run('type:quake last:6h', w, CTX)), ['M6.3 off the east coast of Honshu']);
  assert.deepEqual(names(Q.run('type:air last:1h', w, CTX)).sort(), ['RCH401', 'UAL123']);
  assert.deepEqual(names(Q.run('type:quake since:2026-11-27T00:00Z before:2026-11-28T00:00Z', w, CTX)), ['M3.1 Bay Area']);
  assert.deepEqual(names(Q.run('type:quake since:2026-11-28T00:00Z', w, CTX)), ['M6.3 off the east coast of Honshu']);
  assert.deepEqual(names(Q.run('type:quake before:2026-11-28T00:00Z', w, CTX)), ['M3.1 Bay Area']);
});

test('plain English becomes BQL the person can read back', () => {
  const cases = {
    'military aircraft within 50 miles of Norfolk in the last 2 hours': 'type:air is:mil last:2h near:"Norfolk"~50mi',
    'earthquakes over magnitude 5 today': 'type:quake last:24h mag>=5',
    'ships near Tampa Bay': 'type:vessel near:"Tampa Bay"~50km',
    'fires in view': 'type:fire within:view',
    'aircraft above 40,000 feet': 'type:air alt>40000',
    'any emergency squawks': 'type:air squawk:7500|7600|7700',
    'tankers that went dark near the Strait of Hormuz': 'type:event is:tanker kind:dark near:"Strait of Hormuz"~50km',
    'stationary cargo ships near Singapore': 'type:vessel is:cargo spd<1 near:"Singapore"~50km',
    'helicopters near me': 'type:air is:heli near:me~25km'
  };
  for (const [nl, bql] of Object.entries(cases)) {
    const r = Q.fromNatural(nl);
    assert.equal(r.bql, bql, nl);
    assert.equal(r.confident, true, nl);
    assert.deepEqual(Q.parse(r.bql).errors, [], 'translation parses: ' + nl);
  }
  assert.equal(Q.fromNatural('what is the weather').confident, false);
  assert.equal(Q.fromNatural('show me UAL123').confident, false);
  // the translated query actually finds the thing
  assert.deepEqual(names(Q.run(Q.fromNatural('military aircraft near Norfolk').bql, world(), CTX)), ['RCH401']);
  assert.deepEqual(names(Q.run(Q.fromNatural('dark tankers').bql, world(), CTX)), ['Went dark: OCEAN DAWN']);
});

// ---------- object index ----------
test('adapters normalise every layer and tag what matters', () => {
  const ac = ONT.fromAircraft({ hex: 'ABC123', cs: ' RCH1 ', lat: 1, lon: 2, alt: 30000, isMil: 1, isVIP: true, squawk: '7500', category: 'B6', src: 'adsb_lol' }, NOW);
  assert.equal(ac.id, 'air:abc123');
  assert.equal(ac.name, 'RCH1');
  assert.deepEqual(ac.tags, ['mil', 'vip', 'emergency', 'uav']);
  assert.equal(ac.src, 'ADS-B (adsb.lol)');
  assert.equal(ONT.fromAircraft({ hex: 'x', lat: 0, lon: 0 }), null, 'null island is not a position');
  assert.deepEqual(ONT.shipTags(85), ['tanker']);
  assert.deepEqual(ONT.shipTags(30), ['fishing']);
  assert.deepEqual(ONT.fromVessel({ mmsi: 1, lat: 1, lon: 1, navStat: 5, shipType: 70 }, NOW).tags, ['cargo', 'moored']);
  const f = ONT.fromFire({ lat: 1, lon: 1, frp: 120, acqDate: '2026-11-28', acqTime: '0405' });
  assert.equal(f.ts, Date.parse('2026-11-28T04:05:00Z'));
  assert.deepEqual(f.tags, ['intense']);
  const e = ONT.fromEvent({ kind: 'sts', mmsi: 1, name: 'A', otherName: 'B', lat: 1, lon: 1, ts: NOW, durMin: 45, shipType: 80 });
  assert.equal(e.inferred, true);
  assert.equal(e.name, 'Possible ship-to-ship: A + B');
  assert.ok(e.tags.includes('tanker'));
});

test('collect: reads loader records, skips rings, de-duplicates, indexes the rest by name and popup text', () => {
  const ring = { position: {} };
  const quake = { _bdoc: { kind: 'quake', id: 'q1', lat: 10, lon: 20, mag: 5, ts: NOW } };
  const ac = { _ac: { hex: 'aa', cs: 'A1', lat: 1, lon: 1, src: 'adsb_lol' } };
  const sat = { id: 's1', name: 'USA 245', description: '<b>Type:</b> US MILITARY SAT', _pos: { lat: 5, lon: 6 } };
  const posFn = ent => ent._pos;
  const objs = ONT.collect({ airEnts: [ac], milEnts: [ac], eqEnts: [ring, ring, quake], satEnts: [sat], events: [{ kind: 'dark', mmsi: 9, lat: 3, lon: 3, ts: NOW }] }, posFn, NOW);
  assert.deepEqual(objs.map(o => o.type), ['air', 'quake', 'sat', 'event']);
  const s = objs.find(o => o.type === 'sat');
  assert.deepEqual(s.tags, ['mil']);
  assert.match(s.text, /US MILITARY SAT/);
  assert.equal(objs[0].ent, ac, 'the object points back at its globe entity');
  assert.ok(!Object.keys(objs[0]).includes('ent'), 'but does not serialise it');
});

// ---------- rules ----------
test('"new" rule: first run is a baseline, then each new match fires once, throttle holds bursts', () => {
  const w = world();
  let rule = RULES.normalizeRule({ name: 'mil near Norfolk', query: 'type:air is:mil near:"Norfolk"~80km', places: { norfolk: NORFOLK }, throttleMin: 10 });
  let out = RULES.evaluate(rule, w, CTX, NOW, Q);
  assert.equal(out.fire, false);
  assert.match(out.reason, /baseline: 1/);
  rule = out.state;
  out = RULES.evaluate(rule, w, CTX, NOW + 60e3, Q);
  assert.equal(out.fire, false, 'nothing new');
  rule = out.state;
  const w2 = w.concat([ONT.fromAircraft({ hex: 'ae7777', cs: 'NAVY12', lat: 36.8, lon: -76.0, isMil: true, src: 'adsb_lol' }, NOW)]);
  out = RULES.evaluate(rule, w2, CTX, NOW + 120e3, Q);
  assert.equal(out.fire, true);
  assert.deepEqual(out.newMatches.map(o => o.name), ['NAVY12']);
  rule = out.state;
  const w3 = w2.concat([ONT.fromAircraft({ hex: 'ae8888', cs: 'NAVY13', lat: 36.8, lon: -76.1, isMil: true, src: 'adsb_lol' }, NOW)]);
  out = RULES.evaluate(rule, w3, CTX, NOW + 180e3, Q);
  assert.equal(out.fire, false, 'inside the 10 min throttle');
  assert.match(out.reason, /held by the 10 min throttle/);
  out = RULES.evaluate(out.state, w3, CTX, NOW + 15 * 60e3, Q);
  assert.equal(out.fire, true, 'held match fires after the throttle');
  assert.deepEqual(out.newMatches.map(o => o.name), ['NAVY13']);
});

test('"count" rule fires once per crossing of the threshold', () => {
  const w = world();
  let rule = RULES.normalizeRule({ query: 'type:air', mode: 'count', threshold: 3, throttleMin: 1 });
  let out = RULES.evaluate(rule, w, CTX, NOW, Q);
  assert.equal(out.fire, true);
  out = RULES.evaluate(out.state, w, CTX, NOW + 5 * 60e3, Q);
  assert.equal(out.fire, false, 'still above: no repeat');
  out = RULES.evaluate(out.state, w.slice(1), CTX, NOW + 10 * 60e3, Q);
  assert.equal(out.fire, false); assert.equal(out.state.above, false);
  out = RULES.evaluate(out.state, w, CTX, NOW + 15 * 60e3, Q);
  assert.equal(out.fire, true, 'crossed again');
});

test('rule store: add, cap, update, remove, log', () => {
  const st = RULES.makeStore(RULES.memStorage());
  assert.equal(st.add({ query: '' }).ok, false);
  for (let i = 0; i < RULES.MAX_RULES; i++) assert.equal(st.add({ query: 'type:air', name: 'r' + i }).ok, true);
  const over = st.add({ query: 'type:air' });
  assert.equal(over.ok, false);
  assert.match(over.error, /25 rules/);
  const id = st.list()[0].id;
  st.update(id, { enabled: false });
  assert.equal(st.list()[0].enabled, false);
  st.remove(id);
  assert.equal(st.list().length, RULES.MAX_RULES - 1);
  st.appendLog({ ts: NOW, name: 'x', reason: '1 new' });
  assert.equal(st.log()[0].reason, '1 new');
});

// ---------- brief and case file ----------
test('brief: counts, emergencies, every line cited, inferred events labelled', () => {
  const r = Q.run('near:"Norfolk"~40km OR type:event', world(), CTX);
  const b = AN.brief(r, { now: NOW });
  assert.match(b.lines[0], /^4 matches: 2 aircraft, 1 vessel, 1 behaviour event\.$/);
  assert.ok(b.lines.some(l => /^EMERGENCY: UAL123 squawking 7700 \[\d\]$/.test(l)));
  for (const l of b.lines.filter(l => l.startsWith('- '))) assert.match(l, /\[\d+\]$/, 'cited: ' + l);
  assert.ok(b.lines.some(l => /OCEAN DAWN.*inferred by BDOC analytics, not confirmed/.test(l)));
  assert.ok(b.srcLines.some(l => /ADS-B \(adsb\.lol\): 2 objects, newest/.test(l)));
  assert.ok(b.srcLines.some(l => /BDOC AIS analytics: 1 object.*derived/.test(l)));
  const none = AN.brief(Q.run('near:"Atlantis"~5km', world(), CTX), { now: NOW });
  assert.match(none.text, /Nothing on the loaded layers matches/);
  assert.match(none.text, /Could not place: Atlantis/);
});

test('case file exports: CSV safe in spreadsheets, GeoJSON valid, KML and Markdown escaped', () => {
  const evil = Object.assign(ONT.fromAircraft({ hex: 'e1', cs: '=HYPERLINK("x")', lat: 1, lon: 2, src: 'adsb_lol' }, NOW), {});
  const objs = [evil].concat(Q.run('type:vessel', world(), CTX).matches);
  const csv = AN.toCSV(objs);
  assert.ok(csv.split('\r\n')[0].startsWith('id,type,name,lat,lon'));
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`), 'formula neutralised and quoted');
  const gj = JSON.parse(AN.toGeoJSON(objs, { query: 'type:vessel' }));
  assert.equal(gj.type, 'FeatureCollection');
  assert.deepEqual(gj.features[0].geometry.coordinates, [2, 1]);
  assert.equal(gj.bdoc.query, 'type:vessel');
  const kml = AN.toKML([Object.assign({}, evil, { name: 'A & B <x>' })], 'q');
  assert.ok(kml.includes('<name>A &amp; B &lt;x&gt;</name>'));
  assert.ok(kml.includes('<coordinates>2.000000,1.000000,0</coordinates>'));
  const md = AN.toMarkdown(Q.run('type:vessel', world(), CTX), 'type:vessel', null, NOW);
  assert.match(md, /^# BDOC case file/);
  assert.match(md, /\| GULF STAR \|/);
  assert.match(md, /Check before acting/);
});

test('interpret: chat leaves bare layer words to the existing briefs', () => {
  global.BDOCQuery = Q;
  try {
    assert.equal(AN.interpret('ships', true), null);
    assert.equal(AN.interpret('aircraft history', true), null);
    assert.equal(AN.interpret('internet outages in view', true), null);
    assert.equal(AN.interpret('military aircraft', true).bql, 'type:air is:mil');
    assert.deepEqual(AN.interpret('type:air alt>30000', true), { bql: 'type:air alt>30000', interpreted: false });
    assert.equal(AN.interpret('Tampa', false), null, 'a place name stays a place search');
  } finally { delete global.BDOCQuery; }
});

// ---------- wiring ----------
test('page wiring: scripts after kitsune-ai, precached, service worker bumped', () => {
  // p218: bdoc-analyst.js moved on to ?v=p218 (TEXT ME button); the order still holds.
  const order = ['js/kitsune-ai.js?v=p217', 'js/bdoc-query.js?v=p217', 'js/bdoc-ontology.js?v=p217', 'js/bdoc-rules.js?v=p217', 'js/bdoc-analyst.js?v=p218'];
  let at = -1;
  for (const s of order) {
    const i = HTML.indexOf((s==='js/kitsune-ai.js?v=p217'?'<script src="':'<script defer src="')+s+'"></script>');
    assert.ok(i > at, s + ' in order');
    at = i;
    assert.ok(SW.includes(`'/${s}',`), s + ' precached');
  }
  assert.ok(!HTML.includes('kitsune-ai.js?v=p210'));
  assert.match(SW, /^(?:\/\/ \(prev\) )?const SW_VERSION = 'bdoc-v205';  \/\/ p217:[^\n]*\n\/\/ \(prev\) const SW_VERSION = 'bdoc-v204';  \/\/ p216:/m);
  assert.equal((SW.match(/^const SW_VERSION = /gm) || []).length, 1);
  assert.match(AI, /BDOCAnalyst\.chatHook\(q\)/);
  // loaders hand their raw record to the index
  assert.match(HTML, /e\._bdoc=\{kind:'quake'/);
  assert.match(HTML, /fireEnts\[fireEnts\.length-1\]\._bdoc=\{kind:'fire'/);
  assert.equal((HTML.match(/v\.ent\._bdoc=v;/g) || []).length, 2);
  assert.match(HTML, /onkeydown="if\(event\.key==='Enter'\)\{if\(window\.BDOCAnalyst&&BDOCAnalyst\.onEnter\(this\.value\)\)/);
});

// The search bar, run for real in a vm: typing a place never calls Nominatim; Enter does.
function searchSandbox(fetchImpl) {
  const s = HTML.indexOf('function handleSearch(q){');
  const e = HTML.indexOf('function flyToSearch(', s);
  const src = HTML.slice(s, e);
  const box = { style: { display: 'none' }, innerHTML: '' };
  const bar = { value: '' };
  const calls = [];
  const flew = [];
  const ctx = {
    _searchTimeout: null, airEnts: [], eqEnts: [], fireEnts: [], satEnts: [], milEnts: [], vesselEnts: [], confEnts: [],
    parseCoordQuery: () => null, esc: x => String(x), window: {},
    document: { getElementById: id => id === 'searchResults' ? box : bar },
    setTimeout: fn => { fn(); return 1; }, clearTimeout: () => { },
    AbortSignal: { timeout: () => undefined },
    fetch: (u) => { calls.push(u); return Promise.resolve(fetchImpl(u)); },
    flyToSearch: (lat, lon, name) => flew.push([lat, lon, name]),
    console
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(src + '\nthis.handleSearch=handleSearch;this.geocodeSearch=geocodeSearch;', ctx);
  return { ctx, box, calls, flew };
}
test('search bar: no geocoding while typing, one lookup on Enter, then it flies', async () => {
  const sb = searchSandbox(() => ({ ok: true, json: async () => [{ display_name: 'Norfolk, Virginia, United States', lat: '36.85', lon: '-76.29' }] }));
  for (const partial of ['No', 'Nor', 'Norf', 'Norfolk']) sb.ctx.handleSearch(partial);
  assert.equal(sb.calls.length, 0, 'no request per keystroke');
  assert.match(sb.box.innerHTML, /Search places for/);
  assert.equal(sb.ctx._srCache[0].type, 'geocode');
  await sb.ctx.geocodeSearch('Norfolk', true);
  assert.equal(sb.calls.length, 1);
  assert.match(sb.calls[0], /^https:\/\/nominatim\.openstreetmap\.org\/search\?format=json&limit=5&q=Norfolk$/);
  assert.deepEqual(sb.flew, [[36.85, -76.29, 'Norfolk, Virginia, United States']]);
});
test('search bar: a query is handed to the analyst before any local search', () => {
  const sb = searchSandbox(() => ({ ok: true, json: async () => [] }));
  let seen = null;
  sb.ctx.BDOCAnalyst = { intercept: q => { seen = q; return true; } };
  sb.ctx.handleSearch('type:air is:mil');
  assert.equal(seen, 'type:air is:mil');
  assert.equal(sb.box.innerHTML, '', 'analyst owns the dropdown');
});
