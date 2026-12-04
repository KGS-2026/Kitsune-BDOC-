// p219: AIS behaviour analytics.
//   The droplet relay already sees every AIS position. tools/wire/lib/ais-behavior.js
//   turns that stream into three inferred events: a ship that went dark while ships
//   around it were still heard, a possible ship-to-ship transfer, and an impossible
//   jump. They travel in the snapshot, are cleaned again in _lib/ais.js, come out of
//   proxy-ais, and the page draws and indexes them (type:event kind:dark).
// node --test tests/release-p219.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

process.env.BDOC_ALLOWED_ORIGINS = 'https://kgsbdoc.netlify.app';
const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'netlify', 'functions');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const HTML = read('index.html');
const SW = read('service-worker.js');
const { AisBehaviour, km } = require(path.join(ROOT, 'tools/wire/lib/ais-behavior.js'));
const { AisRelay } = require(path.join(ROOT, 'tools/wire/lib/ais.js'));
const aisLib = require(path.join(FN, '_lib', 'ais.js'));
const ingest = require(path.join(FN, 'ais-ingest.js'));
const proxyAis = require(path.join(FN, 'proxy-ais.js'));
const Q = require('../js/bdoc-query.js');
const ONT = require('../js/bdoc-ontology.js');

const T0 = Date.parse('2026-11-28T06:00:00Z');
const MIN = 60e3;
const INGEST = 'test-ingest-key-abcdef0123456789';
function memStore() { const m = new Map(); return { _m: m, get: async k => (m.has(k) ? JSON.parse(m.get(k)) : null), setJSON: async (k, v) => { m.set(k, JSON.stringify(v)); } }; }
const ship = (mmsi, lat, lon, o) => Object.assign({ mmsi, lat, lon, sog: 12, nav: 0, type: 70, name: 'SHIP ' + mmsi }, o || {});

// A busy patch of sea (one 0.5° cell): `subject` reports every minute until `stopAt`,
// four neighbours keep reporting the whole time.
function busySea(b, until, stopAt, subjectOpts, neighboursQuiet) {
  for (let t = T0; t <= until; t += MIN) {
    if (t <= stopAt) b.observe(ship(211000001, 36.1 + (t - T0) / 3600e3 * 0.2, -10.1, Object.assign({ type: 84, name: 'GULF STAR' }, subjectOpts)), t, true);
    if (!neighboursQuiet || t <= stopAt) for (let i = 2; i <= 5; i++) b.observe(ship(211000000 + i, 36.2 + i * 0.02, -10.2), t, true);
  }
}

test('dark: a steady reporter goes silent while its neighbours are still heard', () => {
  const b = new AisBehaviour({ now: () => T0 });
  busySea(b, T0 + 60 * MIN, T0 + 15 * MIN);
  b.sweep(T0 + 40 * MIN);
  assert.equal(b.events.length, 0, '25 min silent: not yet');
  b.sweep(T0 + 60 * MIN);
  const ev = b.list().find(e => e.kind === 'dark');
  assert.ok(ev, 'dark event after 45 min silent');
  assert.equal(ev.mmsi, 211000001);
  assert.equal(ev.name, 'GULF STAR');
  assert.equal(ev.ts, T0 + 15 * MIN, 'stamped with when it was last heard');
  assert.equal(ev.gapMin, 45);
  assert.ok(ev.coverage >= 3);
  b.sweep(T0 + 61 * MIN);
  assert.equal(b.events.filter(e => e.kind === 'dark').length, 1, 'one event per silence');
  assert.equal(b.events[0].gapMin, 46, 'silence stays current while dark');
  // it comes back 120 km away
  b.observe(ship(211000001, 37.2, -10.1, { type: 84, name: 'GULF STAR' }), T0 + 200 * MIN, true);
  const back = b.events.find(e => e.kind === 'dark');
  assert.equal(back.backTs, T0 + 200 * MIN);
  assert.equal(back.gapMin, 185);
  assert.ok(back.movedKm > 100 && back.movedKm < 130, String(back.movedKm));
});

test('dark: no event for a coverage hole, a ship at anchor, or an irregular reporter', () => {
  const hole = new AisBehaviour();
  busySea(hole, T0 + 60 * MIN, T0 + 15 * MIN, null, true);
  hole.sweep(T0 + 60 * MIN);
  assert.equal(hole.events.length, 0, 'the whole area went quiet: receiver gap, not a dark ship');
  const anchor = new AisBehaviour();
  busySea(anchor, T0 + 60 * MIN, T0 + 15 * MIN, { nav: 1 });
  anchor.sweep(T0 + 60 * MIN);
  assert.equal(anchor.events.length, 0, 'at anchor');
  const sparse = new AisBehaviour();
  for (let t = T0; t <= T0 + 60 * MIN; t += MIN) for (let i = 2; i <= 5; i++) sparse.observe(ship(211000000 + i, 36.3, -10.2), t, true);
  sparse.observe(ship(211000001, 36.1, -10.1), T0, true);
  sparse.observe(ship(211000001, 36.1, -10.1), T0 + 5 * MIN, true);
  sparse.sweep(T0 + 60 * MIN);
  assert.equal(sparse.events.length, 0, 'two reports are not a pattern');
});

test('sts: tanker alongside another slow ship for 45+ minutes, away from a crowded port', () => {
  const b = new AisBehaviour();
  for (let t = T0; t <= T0 + 60 * MIN; t += 5 * MIN) {
    b.observe(ship(273000001, 36.40000, 22.80000, { sog: 0.3, type: 83, name: 'VOLGA SUN' }), t, true);
    b.observe(ship(636000002, 36.40200, 22.80100, { sog: 0.4, type: 80, name: 'SEA PEARL' }), t, true);
    b.sweep(t);
  }
  const ev = b.list().find(e => e.kind === 'sts');
  assert.ok(ev, 'possible STS');
  assert.deepEqual([ev.mmsi, ev.other].sort(), [273000001, 636000002]);
  assert.ok(ev.durMin >= 45 && ev.durMin <= 60, String(ev.durMin));
  assert.ok(km(ev.lat, ev.lon, 36.401, 22.8005) < 0.2);
  // they part: the event gets an end time after 30 min apart
  b.observe(ship(636000002, 36.6, 23.2, { sog: 11, type: 80 }), T0 + 70 * MIN, true);
  b.sweep(T0 + 70 * MIN);
  b.sweep(T0 + 101 * MIN);
  assert.ok(b.events.find(e => e.kind === 'sts').endTs, 'parted');
});

test('sts: no event for a tug at work, two cargo ships, ships under way, or a packed anchorage', () => {
  const run = (a, c, extra) => {
    const b = new AisBehaviour();
    for (let t = T0; t <= T0 + 60 * MIN; t += 5 * MIN) {
      b.observe(ship(273000001, 36.4, 22.8, a), t, true);
      b.observe(ship(636000002, 36.4015, 22.801, c), t, true);
      if (extra) extra(b, t);
      b.sweep(t);
    }
    return b.events.filter(e => e.kind === 'sts').length;
  };
  assert.equal(run({ sog: 0.2, type: 84 }, { sog: 0.2, type: 52 }), 0, 'tug');
  assert.equal(run({ sog: 0.2, type: 70 }, { sog: 0.2, type: 71 }), 0, 'no tanker');
  assert.equal(run({ sog: 9, type: 84 }, { sog: 9, type: 80 }), 0, 'under way');
  assert.equal(run({ sog: 0.2, type: 84, nav: 5 }, { sog: 0.2, type: 80 }), 0, 'moored at a berth');
  const crowd = (b, t) => { for (let i = 0; i < 8; i++) b.observe(ship(244000000 + i, 36.41 + i * 0.002, 22.81, { sog: 0.1, type: 70 }), t, true); };
  assert.equal(run({ sog: 0.2, type: 84 }, { sog: 0.2, type: 80 }, crowd), 0, 'packed anchorage');
  // the same anchorage split by a 0.05° line (22.80 sits on one): still one crowd
  const split = (b, t) => { for (let i = 0; i < 8; i++) b.observe(ship(245000000 + i, 36.4 + (i % 4) * 0.003, i < 4 ? 22.7985 : 22.8035, { sog: 0.1, type: 70 }), t, true); };
  assert.equal(run({ sog: 0.2, type: 84 }, { sog: 0.2, type: 80 }, split), 0, 'anchorage across a cell line');
  assert.equal(run({ sog: 0.2, type: 84 }, { sog: 0.2, type: 80 }), 1, 'control: same pair in open water');
});

test('jump: positions that imply 60+ kt over 5+ km, once per half hour', () => {
  const b = new AisBehaviour();
  b.observe(ship(311000009, 10, 50), T0, true);
  b.observe(ship(311000009, 10.9, 50), T0 + 10 * MIN, true); // ~100 km in 10 min
  const ev = b.list().find(e => e.kind === 'jump');
  assert.ok(ev);
  assert.ok(ev.kn > 300 && ev.kn < 350, String(ev.kn));
  assert.equal(ev.fromLat, 10);
  b.observe(ship(311000009, 10, 50), T0 + 15 * MIN, true);
  assert.equal(b.events.filter(e => e.kind === 'jump').length, 1, 'cooldown');
  const slow = new AisBehaviour();
  slow.observe(ship(311000010, 10, 50), T0, true);
  slow.observe(ship(311000010, 10.05, 50), T0 + 10 * MIN, true); // 5.6 km in 10 min = 33 kt
  assert.equal(slow.events.length, 0);
});

test('bounded: event list capped at 500, static messages never move a ship', () => {
  const b = new AisBehaviour();
  for (let i = 0; i < 700; i++) { b.observe(ship(400000000 + i, 0.5, 0.5), T0, true); b.observe(ship(400000000 + i, 5.5, 0.5), T0 + MIN, true); }
  assert.equal(b.events.length, 500);
  const s = new AisBehaviour();
  s.observe(ship(311000011, 10, 50), T0, true);
  s.observe(ship(311000011, 40, 50, { name: 'RENAMED' }), T0 + MIN, false);
  assert.equal(s.events.length, 0);
  assert.equal(s.tracks.get(311000011).lat, 10);
  assert.equal(s.tracks.get(311000011).name, 'RENAMED');
});

// ---------- relay → ingest → proxy ----------
const posMsg = (mmsi, lat, lon, sog, name) => ({ MessageType: 'PositionReport', MetaData: { MMSI: mmsi, latitude: lat, longitude: lon, ShipName: name || '' }, Message: { PositionReport: { Sog: sog, Cog: 90, TrueHeading: 90, NavigationalStatus: 0 } } });
test('relay: snapshot carries the events; behaviour:false turns them off', () => {
  let now = T0;
  const r = new AisRelay({ key: 'k', now: () => now });
  r.ingest(posMsg(311000009, 10, 50, 12, 'FAST ONE'), T0);
  r.ingest(posMsg(311000009, 10.9, 50, 12, 'FAST ONE'), T0 + 10 * MIN);
  now = T0 + 10 * MIN;
  const snap = r.snapshot(now);
  assert.equal(snap.events.length, 1);
  assert.equal(snap.events[0].kind, 'jump');
  assert.equal(r.status().behaviour.counts.jump, 1);
  const off = new AisRelay({ key: 'k', now: () => now, behaviour: false });
  off.ingest(posMsg(311000009, 10, 50, 12), T0);
  assert.equal('events' in off.snapshot(now), false);
});

test('_lib/ais: events are cleaned field by field', () => {
  const now = T0 + 60 * MIN;
  const good = { kind: 'dark', mmsi: 211000001, name: 'GULF <b>STAR</b>', shipType: 84, lat: 36.123456789, lon: -10.5, ts: T0, gapMin: 45, coverage: 4, evil: 'x', other: 12 };
  const c = aisLib.cleanEvent(good, now);
  assert.equal(c.name, 'GULF b STAR /b');
  assert.equal(c.lat, 36.12346);
  assert.equal('evil' in c, false);
  assert.equal('other' in c, false, 'a bad MMSI for the other ship is dropped');
  assert.equal(c.id, 'dark:211000001:' + T0);
  assert.equal(aisLib.cleanEvent(Object.assign({}, good, { kind: 'pirates' }), now), null);
  assert.equal(aisLib.cleanEvent(Object.assign({}, good, { mmsi: 12 }), now), null);
  assert.equal(aisLib.cleanEvent(Object.assign({}, good, { lat: 91 }), now), null);
  assert.equal(aisLib.cleanEvent(Object.assign({}, good, { ts: now - 25 * 3600e3 }), now), null, 'older than a day');
  assert.equal(aisLib.cleanEvent(Object.assign({}, good, { ts: now + 3600e3 }), now), null, 'from the future');
  const many = Array.from({ length: 800 }, (_, i) => Object.assign({}, good, { mmsi: 211000000 + i }));
  assert.equal(aisLib.cleanEvents(many, now).length, aisLib.MAX_EVENTS);
  assert.equal(aisLib.cleanEvents([good, good], now).length, 1, 'de-duplicated');
  const snap = aisLib.clean({ v: 1, ts: now, rows: [[211000001, 36, -10, 0, 0, 0, 84, 'A', '', '', 0, 0, 0]], events: [good] }, now);
  assert.equal(snap.events.length, 1);
  assert.equal('events' in aisLib.clean({ v: 1, ts: now, rows: [[211000001, 36, -10, 0, 0, 0, 84, 'A', '', '', 0, 0, 0]] }, now), false, 'old relays still work');
  assert.equal(aisLib.view(snap, { bbox: '0,0,10,10' }, now).events.length, 0, 'box filter');
  assert.equal(aisLib.view(snap, {}, now).events.length, 1);
  assert.equal(aisLib.view(snap, { events: '0' }, now).events.length, 0);
});

test('end to end: relay snapshot → ais-ingest → proxy-ais → object index → query', async () => {
  let now = T0;
  const r = new AisRelay({ key: 'k', now: () => now });
  r.ingest(posMsg(311000009, 10, 50, 12, 'FAST ONE'), T0);
  r.ingest(posMsg(311000009, 10.9, 50, 12, 'FAST ONE'), T0 + 10 * MIN);
  now = T0 + 10 * MIN;
  const store = memStore(), hs = memStore();
  const res = await ingest.handle({ httpMethod: 'POST', headers: { 'x-wire-key': INGEST }, body: JSON.stringify(r.snapshot(now)) }, { env: { WIRE_INGEST_KEY: INGEST }, now, store, healthStore: hs });
  assert.equal(res.statusCode, 200);
  const out = JSON.parse((await proxyAis.inner({ queryStringParameters: {} }, { store, now: now + 1000 })).body);
  assert.equal(out.events.length, 1);
  const objs = ONT.collect({ events: out.events }, null, now);
  assert.equal(objs[0].type, 'event');
  assert.equal(objs[0].inferred, true);
  assert.deepEqual(Q.run('type:event kind:jump', objs, { now }).matches.map(o => o.name), ['Impossible jump: FAST ONE']);
  assert.deepEqual(Q.run(Q.fromNatural('spoofed ships').bql, objs, { now }).matches.length, 1);
});

// ---------- page ----------
test('page: draws events under the vessels layer, labels them inferred, clears them with the layer', () => {
  assert.match(HTML, /try\{_aisEvents\(d\.events\)\}catch\(e\)\{console\.warn\('\[AIS events\]',e\)\} \/\/ p219/);
  assert.match(HTML, /function disconnectAISstream\(\)\{\n  _aisLive=false;\n  _aisEventEnts\.forEach/);
  const s = HTML.indexOf('function _aisEventPopup(e){');
  const src = HTML.slice(s, HTML.indexOf('function _aisEvents(list){', s));
  const ctx = { esc: x => String(x).replace(/</g, '&lt;'), console };
  vm.createContext(ctx);
  vm.runInContext(src + ';this.pop=_aisEventPopup', ctx);
  const html = ctx.pop({ kind: 'dark', mmsi: 211000001, name: '<img src=x>', ts: T0, gapMin: 45, coverage: 4, backTs: T0 + 200 * MIN, movedKm: 118 });
  assert.match(html, /WENT DARK, THEN CAME BACK/);
  assert.match(html, /Inferred by BDOC from the AIS stream, not reported by the ship/);
  assert.ok(!html.includes('<img'), 'ship name escaped');
  assert.match(html, /118 km/);
  assert.match(HTML, />BUILD p2(?:19|[2-9]\d|[3-9]\d)<\/span>/);  // p224: or later
  const c19 = HTML.indexOf("{ver:'p219 "), c18 = HTML.indexOf("{ver:'p218 ");
  assert.ok(c19 > 0 && c19 < c18, 'changelog p219 first');
  assert.match(HTML.slice(c19, c18), /inferred from the AIS stream, not reported by the ship/);
  assert.equal((SW.match(/^const SW_VERSION = /gm) || []).length, 1);
  assert.match(SW, /^(?:\/\/ \(prev\) )?const SW_VERSION = 'bdoc-v207';  \/\/ p219:[^\n]*\n\/\/ \(prev\) const SW_VERSION = 'bdoc-v206';  \/\/ p218:/m);
});
