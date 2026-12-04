// p214: three code-only fixes.
//   1. Live wire (tools/wire) off Google News: GDELT with the news prefilter instead.
//   2. AISStream key out of the page: the droplet relay holds it (tools/wire/lib/ais.js),
//      posts to ais-ingest, the page reads proxy-ais.
//   3. The satellite mosaic layer is NASA GIBS Blue Marble, not EOX's non-commercial tiles.
// node --test tests/release-p214.test.js
//
// No network: WebSocket and fetch are fakes, Netlify Blobs is an in-memory map, and the
// page's ship and mosaic code runs in a vm with stub Cesium objects.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

process.env.BDOC_ALLOWED_ORIGINS = 'https://kgsbdoc.netlify.app';

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const FN = path.join(ROOT, 'netlify', 'functions');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const HTML = read('index.html');
const SW = read('service-worker.js');

const { AisRelay, aisText, AIS_URL, SNAP_MAX, MAX_VESSELS, KEEP_MS } = require(path.join(ROOT, 'tools/wire/lib/ais.js'));
const aisLib = require(path.join(FN, '_lib', 'ais.js'));
const ingest = require(path.join(FN, 'ais-ingest.js'));
const proxyAis = require(path.join(FN, 'proxy-ais.js'));
const health = require(path.join(FN, '_lib', 'feed-health.js'));
const classify = require(path.join(ROOT, 'tools/wire/lib/classify.js'));
const { SOURCES: WIRE_SOURCES } = require(path.join(ROOT, 'tools/wire/lib/sources.js'));

const NOW = Date.parse('2026-11-28T06:00:00Z');
const KEY = 'test-ais-key-0123456789abcdef';   // a made-up key, never a real one
const INGEST = 'test-ingest-key-abcdef0123456789';

function memStore() {
  const m = new Map();
  return {
    _m: m,
    get: async (k) => (m.has(k) ? JSON.parse(m.get(k)) : null),
    setJSON: async (k, v) => { m.set(k, JSON.stringify(v)); }
  };
}

// Capture what the relay logs (util.log writes JSON lines to stdout).
async function captureStdout(fn) {
  const real = process.stdout.write;
  let out = '';
  process.stdout.write = (s, ...rest) => { out += String(s); return true; };
  try { await fn(); } finally { process.stdout.write = real; }
  return out;
}

class FakeWS {
  constructor(url) { this.url = url; this.sent = []; this.closed = false; FakeWS.all.push(this); }
  send(s) { this.sent.push(s); }
  close() { this.closed = true; }
}
FakeWS.all = [];

const pos = (mmsi, lat, lon, extra = {}) => ({
  MessageType: 'PositionReport',
  MetaData: { MMSI: mmsi, latitude: lat, longitude: lon, ShipName: extra.name || 'TEST SHIP   @@@' },
  Message: { PositionReport: { Cog: extra.cog != null ? extra.cog : 90, TrueHeading: extra.th != null ? extra.th : 511, Sog: 12.3, NavigationalStatus: 0 } }
});
const stat = (mmsi, lat, lon, extra = {}) => ({
  MessageType: 'ShipStaticData',
  MetaData: { MMSI: mmsi, latitude: lat, longitude: lon, ShipName: '' },
  Message: { ShipStaticData: { Type: 80, Destination: extra.dest || 'ROTTERDAM@@@', CallSign: 'PD1234@', ImoNumber: 9876543, Name: 'FROM STATIC' } }
});

// ── 1. wire tool: no Google News, GDELT takes the topic searches ─────────────
test('wire: no source is Google News and GDELT uses the wider news prefilter', () => {
  assert.ok(WIRE_SOURCES.length >= 100);
  for (const s of WIRE_SOURCES) assert.ok(!/news\.google\.com/.test(s.url || ''), s.id + ' is Google News');
  const wire = fs.readFileSync(path.join(ROOT, 'tools/wire/wire.js'), 'utf8');
  assert.ok(wire.includes('new Gdelt({ prefilter: newsPrefilter'), 'GDELT must use newsPrefilter');
  assert.ok(!/customSource|gnSearchUrl/.test(wire), 'watch terms no longer build Google News searches');
});

test('wire: newsPrefilter adds the news-only terms, the firehose prefilter does not', () => {
  for (const t of ['Grand jury subpoenas county election office', 'Poll monitors report intimidation at vote center',
    'School lockdown after suspicious package', 'Fact check: viral hoax about 911 outage']) {
    assert.equal(classify.newsPrefilter(t), true, t);
  }
  assert.equal(classify.prefilter('Fact check: viral hoax about the city budget'), false, 'bsky/wiki firehose is not widened');
  assert.equal(classify.newsPrefilter('Local bakery wins pie contest'), false);
  assert.equal(classify.newsPrefilter(null), false);
});

// ── 2a. the droplet relay ─────────────────────────────────────────────────────
test('relay: no key, no connection', () => {
  FakeWS.all = [];
  const r = new AisRelay({ key: '', wsImpl: FakeWS });
  assert.equal(r.enabled(), false);
  assert.equal(r.start(), false);
  assert.equal(FakeWS.all.length, 0);
});

test('relay: subscribes worldwide within the open handler, and the key never reaches the log', async () => {
  FakeWS.all = [];
  const r = new AisRelay({ key: KEY, site: 'https://kgsbdoc.netlify.app/', ingestKey: INGEST, wsImpl: FakeWS, firstPostMs: 1e9, postMs: 1e9 });
  const out = await captureStdout(async () => {
    assert.equal(r.start(), true);
    const ws = FakeWS.all[0];
    assert.equal(ws.url, AIS_URL);
    assert.equal(AIS_URL, 'wss://stream.aisstream.io/v0/stream');
    ws.onopen();
    const sub = JSON.parse(ws.sent[0]);
    assert.equal(sub.APIKey, KEY);
    assert.deepStrictEqual(sub.BoundingBoxes, [[[-90, -180], [90, 180]]]);
    assert.deepStrictEqual(sub.FilterMessageTypes, ['PositionReport', 'ShipStaticData']);
    // AISStream answers a bad key with {"error": "..."} that may echo it.
    ws.onmessage({ data: JSON.stringify({ error: 'Api Key Is Not Valid: ' + KEY }) });
    assert.ok(r.status().err.includes('[key]'));
    assert.ok(!r.status().err.includes(KEY));
    // A message as an ArrayBuffer (binaryType arraybuffer) is read too.
    ws.onmessage({ data: new TextEncoder().encode(JSON.stringify(pos(211000001, 54.1, 10.2))).buffer });
    assert.equal(r.vessels.size, 1);
    assert.equal(r.status().err, null);
    r.stop();
    assert.equal(ws.closed, true);
  });
  assert.ok(out.includes('ais connected'));
  assert.ok(!out.includes(KEY), 'the AISStream key was logged');
  assert.ok(!out.includes(INGEST), 'the ingest key was logged');
});

test('relay: ingest keeps clean fields and rejects bad positions', () => {
  const r = new AisRelay({ key: KEY, now: () => NOW });
  assert.equal(r.ingest(pos(12345, 1, 1), NOW), false, 'MMSI must be 9 digits');
  assert.equal(r.ingest(pos(211000001, 0, 0), NOW), false, 'null island');
  assert.equal(r.ingest(pos(211000001, 91, 0), NOW), false);
  assert.equal(r.ingest({ MetaData: null }, NOW), false);
  assert.equal(r.ingest(pos(211000001, 54.1, 10.2, { cog: 359.7 }), NOW), true);
  assert.equal(r.ingest(stat(211000001, 54.1, 10.2), NOW), true);
  const v = r.vessels.get(211000001);
  assert.equal(v.name, 'TEST SHIP', '@ padding stripped');
  assert.equal(v.hdg, v.cog, 'heading 511 (not available) falls back to course');
  assert.equal(v.type, 80);
  assert.equal(v.dest, 'ROTTERDAM');
  assert.equal(v.call, 'PD1234');
  assert.equal(v.imo, 9876543);
  assert.equal(aisText('<b>X</b>\u0007@@', 40), 'b X /b');
  const row = r.snapshot(NOW).rows[0];
  assert.equal(row[3], 0, 'a course of 359.7 rounds to 0, not 360');
  assert.ok(aisLib.cleanRow(row), 'relay rows pass the Netlify check');
});

test('relay: snapshot is newest first, capped, and old ships are pruned', () => {
  let t = NOW;
  const r = new AisRelay({ key: KEY, now: () => t });
  r.ingest(pos(211000001, 10, 10), NOW - KEEP_MS - 1000);   // too old
  r.ingest(pos(211000002, 11, 11), NOW - 60000);
  r.ingest(pos(211000003, 12, 12), NOW - 1000);
  r.ingest(pos(211000002, 11.5, 11.5), NOW);                 // heard again: newest now
  const s = r.snapshot(NOW);
  assert.equal(s.v, 1);
  assert.equal(s.total, 2);
  assert.deepStrictEqual(s.rows.map(x => x[0]), [211000002, 211000003]);
  assert.equal(s.rows[0][12], 0);
  assert.equal(s.rows[1][12], 1);
  for (let i = 0; i < SNAP_MAX + 50; i++) r.ingest(pos(300000000 + i, 1 + i / 1e5, 1), NOW);
  assert.equal(r.snapshot(NOW).rows.length, SNAP_MAX);
});

test('relay: vessel map never grows past MAX_VESSELS', () => {
  const r = new AisRelay({ key: KEY, now: () => NOW });
  for (let i = 0; i <= MAX_VESSELS; i++) r.ingest(pos(400000000 + i, 1, 1 + i / 1e5), NOW);
  assert.equal(r.vessels.size, MAX_VESSELS);
  assert.equal(r.vessels.has(400000000), false, 'the oldest heard was evicted');
});

test('relay: postOnce sends the snapshot to ais-ingest with x-wire-key, and only when there is something', async () => {
  const calls = [];
  const fetchImpl = async (u, init) => { calls.push({ u, init }); return { ok: true, status: 200 }; };
  const r = new AisRelay({ key: KEY, site: 'https://kgsbdoc.netlify.app/', ingestKey: INGEST, fetchImpl, now: () => NOW });
  assert.equal(await r.postOnce(), false, 'nothing heard: no post');
  assert.equal(calls.length, 0);
  r.ingest(pos(211000001, 54.1, 10.2), NOW);
  assert.equal(await r.postOnce(), true);
  assert.equal(calls[0].u, 'https://kgsbdoc.netlify.app/.netlify/functions/ais-ingest');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers['x-wire-key'], INGEST);
  assert.ok(!calls[0].init.body.includes(KEY), 'the AISStream key is not in the snapshot');
  const clean = aisLib.clean(JSON.parse(calls[0].init.body), NOW);
  assert.equal(clean.rows.length, 1);

  const bad = new AisRelay({ key: KEY, site: 'https://x.example', ingestKey: INGEST, now: () => NOW,
    fetchImpl: async () => { throw new Error('connect failed ' + KEY); } });
  bad.ingest(pos(211000001, 54.1, 10.2), NOW);
  const out = await captureStdout(async () => { assert.equal(await bad.postOnce(), false); });
  assert.ok(bad.status().post.lastErr.includes('[key]'));
  assert.ok(!out.includes(KEY));
});

test('relay: wire.js runs it only with AISSTREAM_API_KEY, and deploy.sh leaves the key empty', () => {
  const wire = require(path.join(ROOT, 'tools/wire/wire.js'));
  assert.equal(wire.readConfig({}).aisKey, '');
  assert.equal(wire.readConfig({ AISSTREAM_API_KEY: KEY }).aisKey, KEY);
  const row = wire.aisRow({ ok: true, lastEvent: NOW, vessels: 1234, err: null, post: {} });
  assert.equal(row.id, 'ais');
  assert.equal(row.c1h, 1234);
  const deploy = fs.readFileSync(path.join(ROOT, 'tools/wire/deploy.sh'), 'utf8');
  assert.match(deploy, /^AISSTREAM_API_KEY=$/m, 'the env template must ship with an empty key');
  const readme = fs.readFileSync(path.join(ROOT, 'tools/wire/README.md'), 'utf8');
  assert.ok(readme.includes('AISSTREAM_API_KEY'));
});

// ── 2b. Netlify side ──────────────────────────────────────────────────────────
const snapBody = (rows, ts = NOW) => ({ v: 1, ts, total: rows.length, rows });
const ROW = (mmsi, lat, lon, name = 'SHIP') => [mmsi, lat, lon, 90, 10.5, 90, 70, name, 'HAMBURG', 'CALL1', 1234567, 0, 30];

test('_lib/ais clean: refuses what is not a snapshot, dedupes, strips markup, bounds the clock', () => {
  assert.throws(() => aisLib.clean(null, NOW));
  assert.throws(() => aisLib.clean({ v: 2, rows: [] }, NOW));
  assert.throws(() => aisLib.clean(snapBody([[1, 2, 3]]), NOW), /no usable rows/);
  const c = aisLib.clean(snapBody([ROW(211000001, 1, 1, '<img src=x onerror=alert(1)>'), ROW(211000001, 2, 2), ROW(211000002, 3, 3)], NOW + 3600e3), NOW);
  assert.equal(c.rows.length, 2);
  assert.ok(!/[<>]/.test(c.rows[0][7]));
  assert.equal(c.relayTs, NOW, 'a relay clock an hour off is not trusted');
  assert.equal(c.ts, NOW);
  const big = []; for (let i = 0; i < aisLib.MAX_ROWS + 10; i++) big.push(ROW(500000000 + i, 1, 1));
  assert.equal(aisLib.clean(snapBody(big), NOW).rows.length, aisLib.MAX_ROWS);
});

test('_lib/ais view: _stale leads, bbox (also across the antimeridian), limit, stale after 10 min', () => {
  const empty = aisLib.view(null, {}, NOW);
  assert.ok(JSON.stringify(empty).startsWith('{"_stale":true'));
  assert.equal(health.judge({ statusCode: 200, body: JSON.stringify(empty) }).ok, false, 'feed health sees no data as down');
  const snap = aisLib.clean(snapBody([ROW(211000001, 10, 179.5), ROW(211000002, 10, -179.5), ROW(211000003, 10, 0)]), NOW);
  const all = aisLib.view(snap, {}, NOW + 1000);
  assert.equal(all._stale, false);
  assert.equal(all.ok, true);
  assert.equal(all.n, 3);
  assert.equal(all.ageS, 1);
  assert.deepStrictEqual(aisLib.view(snap, { bbox: '170,0,-170,20' }, NOW).rows.map(r => r[0]), [211000001, 211000002]);
  assert.deepStrictEqual(aisLib.view(snap, { bbox: '-10,0,10,20' }, NOW).rows.map(r => r[0]), [211000003]);
  assert.equal(aisLib.view(snap, { bbox: 'nonsense' }, NOW).n, 3);
  assert.equal(aisLib.view(snap, { limit: '1' }, NOW).n, 1);
  const old = aisLib.view(snap, {}, NOW + aisLib.STALE_MS + 1000);
  assert.equal(old._stale, true);
  assert.equal(health.judge({ statusCode: 200, body: JSON.stringify(old) }).ok, false);
});

test('ais-ingest: POST only, no browsers, the wire key, a real snapshot; then saved and recorded', async () => {
  const env = { WIRE_INGEST_KEY: INGEST };
  const store = memStore(), hs = memStore();
  const body = JSON.stringify(snapBody([ROW(211000001, 1, 1)]));
  const ev = (o = {}) => ({ httpMethod: 'POST', headers: { 'x-wire-key': INGEST }, body, ...o });
  const deps = { env, now: NOW, store, healthStore: hs };
  assert.equal((await ingest.handle(ev({ httpMethod: 'GET' }), deps)).statusCode, 405);
  assert.equal((await ingest.handle(ev({ headers: { 'x-wire-key': INGEST, Origin: 'https://kgsbdoc.netlify.app' } }), deps)).statusCode, 403);
  assert.equal((await ingest.handle(ev({ headers: { 'x-wire-key': 'wrong' } }), deps)).statusCode, 401);
  assert.equal((await ingest.handle(ev(), { ...deps, env: {} })).statusCode, 401, 'no key configured = closed');
  assert.equal((await ingest.handle(ev({ body: 'x'.repeat(aisLib.MAX_BODY + 1) }), deps)).statusCode, 413);
  assert.equal((await ingest.handle(ev({ body: '{"v":1,"rows":[]}' }), deps)).statusCode, 400);
  assert.equal((await ingest.handle(ev({ body: 'not json' }), deps)).statusCode, 400);
  assert.equal((await ingest.handle(ev(), { ...deps, store: null })).statusCode, 503);
  assert.equal(store._m.size, 0, 'nothing saved before a good request');
  health._last.clear();
  const ok = await ingest.handle(ev({ headers: { 'X-Wire-Key': INGEST } }), deps);
  assert.equal(ok.statusCode, 200);
  assert.deepStrictEqual(JSON.parse(ok.body), { ok: true, n: 1 });
  assert.equal((await store.get('latest')).rows.length, 1);
  assert.equal((await hs.get('src/ais-relay')).okCount, 1);
  assert.equal(health.SOURCES['ais-relay'].layer, 'vessels');
  assert.equal(health.SOURCES['fn:proxy-ais'].layer, 'vessels');
});

test('proxy-ais: serves the stored snapshot, gated like proxy-maritime', async () => {
  const store = memStore();
  await store.setJSON('latest', aisLib.clean(snapBody([ROW(211000001, 1, 1), ROW(211000002, 50, 50)]), NOW));
  const r = await proxyAis.inner({ queryStringParameters: { bbox: '0,0,10,10' } }, { store, now: NOW + 5000 });
  assert.equal(r.statusCode, 200);
  const j = JSON.parse(r.body);
  assert.equal(j.n, 1);
  assert.equal(j.rows[0][0], 211000001);
  const none = JSON.parse((await proxyAis.inner({}, { store: memStore(), now: NOW })).body);
  assert.equal(none._stale, true);
  const src = fs.readFileSync(path.join(FN, 'proxy-ais.js'), 'utf8');
  assert.ok(src.includes("require('./_lib/guard').wrap({ name: 'proxy-ais', layer: 'vessels' }"));
  // Code only (comments explain the history and may name AISStream).
  const code = [src, fs.readFileSync(path.join(FN, '_lib', 'ais.js'), 'utf8'), fs.readFileSync(path.join(FN, 'ais-ingest.js'), 'utf8')]
    .join('\n').split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');
  assert.ok(!/wss:\/\/|aisstream\.io|APIKey|AISSTREAM_API_KEY/i.test(code), 'the Netlify side never touches AISStream or its key');
  const inv = JSON.parse(read('tests/public-surface.inventory.json'));
  const listed = JSON.stringify(inv);
  assert.ok(listed.includes('ais-ingest.js') && listed.includes('proxy-ais.js'));
});

// ── 2c. the page: no key, a poll of proxy-ais ─────────────────────────────────
test('page: no AISStream key, address or socket left; the CI exemption for it is gone', () => {
  assert.ok(!HTML.includes('wss://stream.aisstream.io'));
  assert.ok(!/APIKey/.test(HTML));
  assert.ok(!/_aisWS\b/.test(HTML));
  assert.ok(HTML.includes("fetch('/.netlify/functions/proxy-ais?limit='+AIS_LIMIT"));
  const allow = fs.readFileSync(path.join(REPO, '.ci', 'allowlist.json'), 'utf8');
  assert.ok(!allow.includes('edf7d454b88be59e'), 'the AISStream key entry must be removed from .ci/allowlist.json');
  assert.ok(!/AISStream/i.test(allow));
});

function shipsBlock() {
  const s = HTML.indexOf('// ═══ SHIPS WORLDWIDE');
  const e = HTML.indexOf('// ═══ HEADLINES (GDELT)', s);
  assert.ok(s > 0 && e > s);
  return HTML.slice(s, e);
}

function pageSandbox(fetchImpl) {
  const ents = new Set();
  const feed = [];
  const timers = [];
  const sb = {
    console: { log() {}, warn() {}, error() {} },
    AbortSignal: { timeout: () => undefined },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
    document: { hidden: false, getElementById: () => null },
    fetch: fetchImpl,
    Cesium: {
      Cartesian3: { fromDegrees: (lon, lat) => ({ lon, lat }) },
      NearFarScalar: function () {}, DistanceDisplayCondition: function () {},
      HeightReference: { CLAMP_TO_GROUND: 1 },
      CallbackProperty: function (fn) { this.getValue = fn; }
    },
    V: { entities: {
      add: (o) => { const e = { ...o, billboard: { ...o.billboard } }; ents.add(e); return e; },
      remove: (e) => ents.delete(e), contains: (e) => ents.has(e),
      suspendEvents() {}, resumeEvents() {}
    } },
    layers: { vessels: true },
    NAV_STATUS: ['Under way (engine)', 'At anchor'],
    vesselColor: () => '#00aa44', vesselTypeName: () => 'CARGO',
    makeVesselSVG: (c, h) => 'icon:' + c + ':' + Math.round(h / 5) * 5,
    esc: (s) => String(s).replace(/[<>&"']/g, ''),
    af: (c, x) => feed.push(x),
    _ents: ents, _feed: feed, _timers: timers
  };
  vm.createContext(sb);
  vm.runInContext('let vesselEnts=[];\n' + shipsBlock() +
    '\nthis._api={poll:pollAISstream,connect:connectAISstream,disconnect:disconnectAISstream,map:()=>_aisVesselMap,ents:()=>vesselEnts,locked:()=>_aisLocked,fails:()=>_aisFailStreak,clearEnts:()=>{vesselEnts.forEach(e=>V.entities.remove(e));vesselEnts=[];}};', sb);
  return sb;
}

const answer = (rows, extra = {}) => ({ ok: true, status: 200, json: async () => ({ _stale: false, ok: true, ageS: 10, total: rows.length, n: rows.length, rows, ...extra }) });

test('page: the poll draws ships, moves them, drops the ones the relay no longer reports', async () => {
  let next = answer([ROW(211000001, 10, 20, 'ALPHA'), ROW(211000002, 11, 21, 'BRAVO'), ['bad']]);
  const urls = [];
  const sb = pageSandbox(async (u) => { urls.push(u); return next; });
  const api = sb._api;
  api.connect();
  assert.equal(sb._timers[0].ms, 0, 'first poll straight away');
  await api.poll();
  assert.ok(urls[0].startsWith('/.netlify/functions/proxy-ais?limit='));
  assert.equal(api.map().size, 2);
  assert.equal(sb._ents.size, 2);
  assert.equal(api.ents().length, 2, 'ships are in vesselEnts for search and the layer count');
  assert.ok(sb._feed.some(x => /2 vessels/.test(x)));
  const alpha = api.map().get(211000001);
  const html = alpha.ent.description.getValue();
  assert.ok(html.includes('ALPHA') && html.includes('LAST HEARD') && html.includes('via BDOC relay'));

  next = answer([ROW(211000001, 10.5, 20.5, 'ALPHA')]);
  await api.poll();
  assert.equal(api.map().size, 1);
  assert.equal(sb._ents.size, 1);
  assert.equal(api.ents().length, 1);
  assert.deepStrictEqual(alpha.ent.position, { lon: 20.5, lat: 10.5 }, 'same entity, moved');

  // loadVessels() clears vesselEnts and their entities: the next poll puts the ship back.
  api.clearEnts();
  await api.poll();
  assert.equal(sb._ents.size, 1);
  assert.equal(api.ents().length, 1);

  // Ships last heard more than 20 minutes ago come off.
  next = answer([ROW(211000001, 10.5, 20.5)], { ageS: 21 * 60 });
  await api.poll();
  assert.equal(api.map().size, 0);
  assert.equal(sb._ents.size, 0);
});

test('page: three failures show one warning; a 402 stops polling until the layer is turned on again', async () => {
  let res = { ok: false, status: 502, json: async () => ({}) };
  const sb = pageSandbox(async () => res);
  const api = sb._api;
  api.connect();
  for (let i = 0; i < 4; i++) await api.poll();
  assert.equal(sb._feed.filter(x => /not answering/.test(x)).length, 1);
  res = { ok: false, status: 402, json: async () => ({}) };
  await api.poll();
  assert.equal(api.locked(), true);
  api.disconnect();
  api.connect();
  assert.equal(api.locked(), false);
  assert.equal(api.fails(), 0);
  // A stale answer counts as a failure, not as ships.
  res = answer([], { _stale: true, ok: false, reason: 'no ship data from the relay yet' });
  await api.poll();
  assert.equal(api.fails(), 1);
});

test('page: turning the layer off stops the poll from drawing', async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const sb = pageSandbox(async () => { await gate; return answer([ROW(211000001, 10, 20)]); });
  sb._api.connect();
  const p = sb._api.poll();
  sb._api.disconnect();
  sb.layers.vessels = false;
  release();
  await p;
  assert.equal(sb._ents.size, 0);
});

// ── 3. satellite mosaic: NASA GIBS, not EOX ──────────────────────────────────
test('mosaic: no EOX tiles anywhere in the app; NASA GIBS Blue Marble with the GIBS acknowledgment', () => {
  for (const f of ['index.html', 'sources.html', 'service-worker.js', 'js/cesium-init.js']) {
    assert.ok(!/tiles\.maps\.eox\.at|s2cloudless/.test(read(f)), f + ' still uses EOX tiles');
  }
  assert.ok(!read('sources.html').includes('cloudless.eox.at'));
  assert.ok(HTML.includes("'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/'+GIBS_BMNG+'/default/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpg'"));
  assert.ok(HTML.includes("const GIBS_BMNG='BlueMarble_NextGeneration';"));
  assert.ok(HTML.includes("We acknowledge the use of imagery provided by services from NASA\\'s"));
  assert.ok(HTML.includes('<span class="ly-n">Satellite Mosaic</span>'));
  assert.ok(HTML.includes('data-layer="sentinel"'), 'layer id kept so saved layer states still work');
  assert.ok(read('sources.html').includes('Satellite mosaic layer (Blue Marble Next Generation'));
  assert.match(read('js/bdoc-layer-meter.js'), /BlueMarble_NextGeneration\/, \['sentinel'\]/);
});

test('mosaic: loads GIBS WMTS, and after repeated tile errors switches once to GIBS WMS', () => {
  const s = HTML.indexOf('// ═══ SATELLITE MOSAIC');
  const e = HTML.indexOf('// ═══ IMINT', s);
  assert.ok(s > 0 && e > s);
  const added = [];
  const removed = [];
  const sb = {
    console: { warn() {} },
    V: { imageryLayers: {
      addImageryProvider: (p) => { const l = { provider: p }; added.push(l); return l; },
      remove: (l) => removed.push(l)
    } },
    _wxLayers: { _sentinelLayer: null },
    layers: { sentinel: true },
    removeWeatherLayer: () => {},
    af() {}, EventLog: { add() {} },
    Cesium: {
      Credit: function (html) { this.html = html; },
      UrlTemplateImageryProvider: function (o) {
        this.opts = o; const ls = []; this.errorEvent = { addEventListener: (f) => ls.push(f) }; this._fire = () => ls.forEach(f => f({}));
      },
      WebMapServiceImageryProvider: function (o) { this.opts = o; this.wms = true; }
    }
  };
  vm.createContext(sb);
  vm.runInContext(HTML.slice(s, e) + '\nloadSentinelLayer();', sb);
  assert.equal(added.length, 1);
  const wmts = added[0].provider;
  assert.match(wmts.opts.url, /^https:\/\/gibs\.earthdata\.nasa\.gov\/wmts\/epsg3857\/best\/BlueMarble_NextGeneration\//);
  assert.equal(wmts.opts.maximumLevel, 8);
  assert.ok(wmts.opts.credit.html.includes('Global Imagery Browse Services (GIBS)'));
  assert.equal(sb._wxLayers._sentinelLayer, added[0]);
  for (let i = 0; i < 3; i++) wmts._fire();
  assert.equal(added.length, 1, 'a few tile errors are normal');
  wmts._fire(); wmts._fire(); wmts._fire();
  assert.equal(added.length, 2, 'switches once');
  assert.deepStrictEqual(removed, [added[0]]);
  const wms = added[1].provider;
  assert.equal(wms.wms, true);
  assert.equal(wms.opts.url, 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi');
  assert.equal(wms.opts.layers, 'BlueMarble_NextGeneration');
  assert.equal(sb._wxLayers._sentinelLayer, added[1]);
  assert.equal(added[1]._isBDOCWeather, true);
});

// ── 4. versions ───────────────────────────────────────────────────────────────
test('versions: SW bdoc-v203 (v202 kept as prev), meter ?v=p214, modules stay p212, pill and changelog p214', () => {
  assert.match(SW, /^(?:\/\/ \(prev\) )?const SW_VERSION = 'bdoc-v203';  \/\/ p214:[^\n]*\n\/\/ \(prev\) const SW_VERSION = 'bdoc-v202';/m);  // p216: kept as prev
  assert.equal((SW.match(/^const SW_VERSION = /gm) || []).length, 1);
  // p221 bumped the meter for the proxy-wx rules; the page and the SW must still agree
  const mv = (HTML.match(/<script[^>]*src="js\/bdoc-layer-meter\.js\?v=(p2\d\d)"><\/script>/) || [])[1];
  assert.ok(mv && mv >= 'p214', 'layer meter script tag');
  assert.ok(SW.includes("'/js/bdoc-layer-meter.js?v=" + mv + "',"));
  assert.match(HTML, /_version: 'p2(?:1[2-9]|[2-9]\d)',/, 'no js/modules change in p214');  // p228: or later
  assert.match(HTML, />BUILD p2(?:1[4-9]|[2-9]\d|[3-9]\d)<\/span>/);  // p216: or later
  const start = HTML.indexOf("{ver:'p214 (2026-11-28) — ");
  assert.ok(start > 0, 'no p214 changelog entry');
  const entry = HTML.slice(start, HTML.indexOf(']}', start));
  assert.ok(!entry.includes('\\'), 'changelog entry has a backslash');
  assert.ok(start < HTML.indexOf("{ver:'p213 "), 'p214 is listed first');
});
