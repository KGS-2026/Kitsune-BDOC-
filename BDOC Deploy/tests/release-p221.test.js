// p221: the rebuilt weather package.
// node --test tests/release-p221.test.js
//
//   worker -> wx-ingest -> Blobs 'wx-live' -> proxy-wx -> js/modules/wx-suite.js
//   NHC CurrentStorms + KMZ -> proxy-weather?type=cone
//   MET Norway (worldwide forecast) and AirNow (air quality) through proxy-wx
//
// No network: every upstream is a stub. The envelopes below have the shapes the worker
// (tools/wx/wx_worker.py) posted in a dry run against the live NOAA buckets on 2026-11-28.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

process.env.BDOC_ALLOWED_ORIGINS = 'https://kgsbdoc.netlify.app';

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'netlify', 'functions');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const HTML = read('index.html');
const SUITE = read('js/modules/wx-suite.js');
const fresh = f => { const p = path.join(FN, f + '.js'); delete require.cache[require.resolve(p)]; return require(p); };
const wx = require(path.join(FN, '_lib', 'wx.js'));
const kmz = require(path.join(FN, '_lib', 'kmz.js'));
const guard = require(path.join(FN, '_lib', 'guard.js'));

const NOW = Date.UTC(2026, 10, 28, 21, 50, 0);
const S = ms => Math.floor(ms / 1000);

// ── helpers ──────────────────────────────────────────────────────────────
function memStore() {
  const m = new Map();
  return {
    _m: m,
    get: async (k) => (m.has(k) ? JSON.parse(m.get(k)) : null),
    setJSON: async (k, v) => { m.set(k, JSON.stringify(v)); },
    list: async ({ prefix } = {}) => ({ blobs: [...m.keys()].filter(k => !prefix || k.startsWith(prefix)).map(key => ({ key })) }),
    delete: async (k) => { m.delete(k); }
  };
}
// a real PNG of w x h transparent pixels
function pngB64(w = 16, h = 16) {
  const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = b => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}
// a ZIP with the given entries [{name, data, method 0|8}]
function zipOf(entries) {
  const locals = [], centrals = []; let off = 0;
  for (const e of entries) {
    const data = Buffer.from(e.data);
    const comp = e.method === 8 ? zlib.deflateRawSync(data) : data;
    const name = Buffer.from(e.name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(e.method, 8);
    lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(e.method, 10);
    ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, name, comp); centrals.push(ch, name);
    off += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, eocd]);
}
const jsonResp = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const ev = (query, extra = {}) => ({ httpMethod: 'GET', headers: {}, queryStringParameters: query, ...extra });
const body = r => JSON.parse(r.body);

// envelopes as the worker builds them (epoch seconds, run as YYYYMMDDHH)
const PALETTE = { bins: [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75],
  colors: [[156, 231, 255, 110], [80, 190, 255, 150], [30, 120, 255, 170], [0, 210, 60, 190], [0, 170, 40, 200], [0, 120, 30, 210], [255, 235, 0, 220], [255, 190, 0, 225],
    [255, 130, 0, 230], [255, 40, 0, 235], [200, 0, 0, 240], [160, 0, 60, 240], [200, 0, 200, 240], [130, 60, 255, 240], [255, 255, 255, 240]] };
const futFrame = (min) => ({ v: 1, kind: 'frame', png: pngB64(),
  meta: { layer: 'future', id: 'future-' + new Date(Date.UTC(2026, 10, 28, 20) + min * 60e3).toISOString().slice(0, 16).replace(/[-:]/g, '') + 'Z',
    valid: S(Date.UTC(2026, 10, 28, 20) + min * 60e3), run: '2026112820', fcstMin: min, bounds: [-134.1, 21.1, -60.9, 52.7] } });
const futManifest = (mins) => ({ v: 1, kind: 'manifest', meta: { layer: 'future', id: 'manifest-future', run: '2026112820', updated: S(NOW - 120e3),
  bounds: [-134.1, 21.1, -60.9, 52.7], frames: mins.map(m => { const f = futFrame(m).meta; return { id: f.id, valid: f.valid, fcstMin: m }; }), palette: PALETTE, source: 'NOAA HRRR' } });
const satManifest = { v: 1, kind: 'manifest', meta: { layer: 'goes19-meso1', id: 'manifest-goes19-meso1', updated: S(NOW - 60e3), band: 13,
  frames: [{ id: 'goes19-meso1-20261128T2148Z', valid: S(NOW - 120e3), bounds: [-98.2, 27.1, -86.4, 37.9] }, { id: 'goes19-meso1-20261128T2149Z', valid: S(NOW - 60e3), bounds: [-98.1, 27.1, -86.3, 37.9] }] } };
const flashes = [[35.1, -97.5, 12, 3.2, 19], [33.0, -96.2, 400, 11.0, 18], [21.3, 179.9, 50, 1.1, 18], [21.4, -179.8, 30, 2.0, 18], [40.0, -100.0, 900, 0.4, 19]];
const lightningEnv = { v: 1, kind: 'lightning', meta: { id: 'lightning', updated: S(NOW - 30e3), windowMin: 15, flashes, source: 'NOAA GOES GLM' } };
function windEnv() {
  const nx = 360, ny = 181, u = new Array(nx * ny).fill(0), v = new Array(nx * ny).fill(0);
  // 10 m/s westerly at 40N, 100W (grid lon 260), 0 next door at 101W
  u[(90 - 40) * nx + 260] = 100; v[(90 - 40) * nx + 260] = -50;
  return { v: 1, kind: 'wind', meta: { id: 'wind', run: '2026112812', updated: S(NOW - 3600e3), la1: 90, lo1: 0, dx: 1, dy: 1, nx, ny, u, v, scale: 0.1, source: 'NOAA GFS' } };
}

let realFetch;
beforeEach(() => { realFetch = global.fetch; guard._memo.clear(); guard._tokenCache.clear(); globalThis.__bdocWxCache && globalThis.__bdocWxCache.clear(); });
afterEach(() => { global.fetch = realFetch; });

// ── 1. what the worker may store ─────────────────────────────────────────
test('toIso takes epoch seconds, epoch ms, YYYYMMDDHH and ISO; anything outside 2020-2100 is null', () => {
  assert.equal(wx.toIso(1795902300), '2026-11-28T21:45:00.000Z');
  assert.equal(wx.toIso(1795902300000), '2026-11-28T21:45:00.000Z');
  assert.equal(wx.toIso('2026112820'), '2026-11-28T20:00:00.000Z');
  assert.equal(wx.toIso('2026-11-28T21:45:00Z'), '2026-11-28T21:45:00.000Z');
  for (const bad of [0, 1e20, '1999123100', 'yesterday', null, undefined, {}, 'x'.repeat(40)]) assert.equal(wx.toIso(bad), null, String(bad));
});

test('clean accepts the worker envelopes and stores ISO times, rounded bounds and the palette', () => {
  const f = wx.clean(futFrame(105), NOW);
  assert.equal(f.key, 'f/future/future-20261128T2145Z');
  assert.equal(f.value.valid, '2026-11-28T21:45:00.000Z');
  assert.equal(f.value.run, '2026-11-28T20:00:00.000Z');
  assert.equal(f.value.fcstMin, 105);
  assert.deepStrictEqual(f.value.bounds, [-134.1, 21.1, -60.9, 52.7]);
  assert.ok(Buffer.from(f.value.png, 'base64').subarray(1, 4).toString() === 'PNG');

  const m = wx.clean(futManifest([150, 105, 120]), NOW);
  assert.equal(m.key, 'm/future');
  assert.deepStrictEqual(m.value.frames.map(x => x.fcstMin), [105, 120, 150], 'sorted by valid time');
  assert.deepStrictEqual(m.value.palette, PALETTE);
  assert.deepStrictEqual([...m.keepIds].sort(), m.value.frames.map(x => x.id).sort());

  const sat = wx.clean(satManifest, NOW);   // storm sectors move: bounds per frame, none on top
  assert.equal(sat.value.bounds, undefined);
  assert.deepStrictEqual(sat.value.frames[1].bounds, [-98.1, 27.1, -86.3, 37.9]);
  assert.equal(sat.value.band, 13);

  const l = wx.clean(lightningEnv, NOW);
  assert.equal(l.key, 'lightning');
  assert.deepStrictEqual(l.value.flashes.map(x => x[2]), [12, 30, 50, 400, 900], 'newest first');

  const w = wx.clean(windEnv(), NOW);
  assert.equal(w.key, 'wind');
  assert.equal(w.value.run, '2026-11-28T12:00:00.000Z');
  assert.equal(w.value.u.length, 360 * 181);
});

test('clean refuses anything that is not a weather envelope (a stolen key cannot host files)', () => {
  const no = (env, re) => assert.throws(() => wx.clean(env, NOW), re);
  const fr = futFrame(105);
  no({ ...fr, v: 2 }, /v1/);
  no({ ...fr, kind: 'file' }, /unknown kind/);
  no({ ...fr, meta: { ...fr.meta, layer: 'warez' } }, /unknown layer/);
  no({ ...fr, meta: { ...fr.meta, id: 'goes19-conus-20261128T2145Z' } }, /bad frame id/);
  no({ ...fr, meta: { ...fr.meta, id: 'future-../../x' } }, /bad frame id/);
  no({ ...fr, png: Buffer.from('GIF89a' + 'x'.repeat(100)).toString('base64') }, /not a PNG/);
  no({ ...fr, png: 'A'.repeat(Math.ceil(wx.MAX_PNG * 4 / 3) + 10) }, /too large/);
  no({ ...fr, meta: { ...fr.meta, bounds: [-10, 40, 30, 60] } }, /outside the layer box/);
  no({ ...fr, meta: { ...fr.meta, bounds: [-60, 21, -130, 52] } }, /out of order/);
  no({ ...fr, meta: { ...fr.meta, valid: 'soon' } }, /valid time/);
  no({ ...fr, meta: { ...fr.meta, fcstMin: 99999 } }, /fcstMin/);
  no(futManifest(Array.from({ length: 31 }, (_, i) => i * 15)), /frames: 1 to 30/);
  const sm = JSON.parse(JSON.stringify(satManifest)); delete sm.meta.frames[0].bounds;
  no(sm, /bounds missing/);
  const pal = futManifest([15]); pal.meta.palette = { bins: [5], colors: [[1, 2, 3, 999]] };
  no(pal, /palette/);
  no({ ...lightningEnv, meta: { ...lightningEnv.meta, flashes: [[95, 0, 1, 1, 19]] } }, /out of range/);
  no({ ...lightningEnv, meta: { ...lightningEnv.meta, flashes: [[35, -97, 1, 1, 12]] } }, /out of range/);
  no({ ...lightningEnv, meta: { ...lightningEnv.meta, flashes: new Array(wx.LIGHTNING_MAX + 1).fill([35, -97, 1, 1, 19]) } }, /up to/);
  const w = windEnv(); w.meta.u[5] = 1.5;
  no(w, /ints/);
  const w2 = windEnv(); w2.meta.v = w2.meta.v.slice(1);
  no(w2, /nx\*ny/);
  const w3 = windEnv(); w3.meta.nx = 400; w3.meta.ny = 200;
  no(w3, /grid size/);
});

// ── 2. wx-ingest ─────────────────────────────────────────────────────────
test('wx-ingest: POST only, no browsers, the wire key; a frame is saved and the worker is marked healthy', async () => {
  const ingest = fresh('wx-ingest');
  const env = { WIRE_INGEST_KEY: 'k'.repeat(40) };
  const store = memStore(), hs = memStore();
  const deps = { env, now: NOW, store, healthStore: hs };
  const post = (b, headers = { 'x-wire-key': env.WIRE_INGEST_KEY }, extra = {}) => ingest.handle({ httpMethod: 'POST', headers, body: b, ...extra }, deps);
  assert.equal((await ingest.handle({ httpMethod: 'GET', headers: {} }, deps)).statusCode, 405);
  assert.equal((await post('{}', { 'x-wire-key': env.WIRE_INGEST_KEY, Origin: 'https://evil.example' })).statusCode, 403);
  assert.equal((await post('{}', { 'x-wire-key': 'nope' })).statusCode, 401);
  assert.equal((await ingest.handle({ httpMethod: 'POST', headers: { 'x-wire-key': 'x' }, body: '{}' }, { ...deps, env: {} })).statusCode, 401, 'no key set: closed');
  assert.equal((await post('')).statusCode, 413);
  assert.equal((await post('x'.repeat(wx.MAX_BODY + 1))).statusCode, 413);
  const badEnv = await post(JSON.stringify({ v: 1, kind: 'frame', meta: {} }));
  assert.equal(badEnv.statusCode, 400);
  assert.equal(store._m.size, 0);

  const ok = await post(Buffer.from(JSON.stringify(futFrame(105))).toString('base64'), undefined, { isBase64Encoded: true });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.deepStrictEqual(body(ok), { ok: true, key: 'f/future/future-20261128T2145Z', pruned: 0 });
  assert.ok(store._m.has('f/future/future-20261128T2145Z'));
  const h = await hs.get('src/wx-worker');
  assert.ok(h && h.lastOk, 'feed health records the worker');
});

test('wx-ingest: a new manifest deletes the frames it no longer lists, in that layer only', async () => {
  const ingest = fresh('wx-ingest');
  const env = { WIRE_INGEST_KEY: 'k'.repeat(40) };
  const store = memStore();
  const deps = { env, now: NOW, store, healthStore: memStore() };
  const post = e => ingest.handle({ httpMethod: 'POST', headers: { 'x-wire-key': env.WIRE_INGEST_KEY }, body: JSON.stringify(e) }, deps);
  for (const m of [15, 30, 45]) assert.equal((await post(futFrame(m))).statusCode, 200);
  await store.setJSON('f/goes19-conus/goes19-conus-20261128T2141Z', { png: 'x' });
  const r = await post(futManifest([30, 45]));
  assert.equal(r.statusCode, 200);
  assert.equal(body(r).pruned, 1);
  const keys = [...store._m.keys()].sort();
  assert.deepStrictEqual(keys, ['f/future/future-20261128T2030Z', 'f/future/future-20261128T2045Z', 'f/goes19-conus/goes19-conus-20261128T2141Z', 'm/future']);
});

// ── 3. proxy-wx: reading back ────────────────────────────────────────────
async function loaded() {
  const store = memStore();
  for (const e of [futFrame(105), futManifest([105, 120]), satManifest, lightningEnv, windEnv()]) {
    const c = wx.clean(e, NOW); await store.setJSON(c.key, c.value);
  }
  return store;
}

test('proxy-wx manifest: the loop list with its age; stale after 45 min (radar) or 20 min (satellite); none yet is ok:false', async () => {
  const p = fresh('proxy-wx');
  const store = await loaded();
  const m = await p.inner(ev({ what: 'manifest', layer: 'future' }), { store, now: NOW });
  assert.equal(m.statusCode, 200);
  const j = body(m);
  assert.equal(j.ok, true); assert.equal(j._stale, false); assert.equal(j.ageS, 120);
  assert.equal(j.frames.length, 2); assert.deepStrictEqual(j.palette, PALETTE);
  assert.match(m.headers['Cache-Control'], /^public, max-age=60$/);
  assert.equal(body(await p.inner(ev({ what: 'manifest', layer: 'future' }), { store, now: NOW + 42 * 60e3 }))._stale, false);
  assert.equal(body(await p.inner(ev({ what: 'manifest', layer: 'future' }), { store, now: NOW + 46 * 60e3 }))._stale, true);
  assert.equal(body(await p.inner(ev({ what: 'manifest', layer: 'goes19-meso1' }), { store, now: NOW + 21 * 60e3 }))._stale, true);
  const none = body(await p.inner(ev({ what: 'manifest', layer: 'goes18-conus' }), { store, now: NOW }));
  assert.equal(none.ok, false); assert.deepStrictEqual(none.frames, []);
  assert.equal((await p.inner(ev({ what: 'manifest', layer: '__proto__' }), { store, now: NOW })).statusCode, 400);
});

test('proxy-wx frame: the PNG with its bounds; ids are checked against the layer; a missing frame is 404', async () => {
  const p = fresh('proxy-wx');
  const store = await loaded();
  const r = await p.inner(ev({ what: 'frame', layer: 'future', id: 'future-20261128T2145Z' }), { store, now: NOW });
  assert.equal(r.statusCode, 200);
  assert.equal(r.headers['Content-Type'], 'image/png');
  assert.equal(r.isBase64Encoded, true);
  assert.equal(r.headers['X-BDOC-Bounds'], '-134.1,21.1,-60.9,52.7');
  assert.equal(Buffer.from(r.body, 'base64').subarray(1, 4).toString(), 'PNG');
  assert.equal((await p.inner(ev({ what: 'frame', layer: 'future', id: 'goes19-conus-20261128T2145Z' }), { store, now: NOW })).statusCode, 400);
  assert.equal((await p.inner(ev({ what: 'frame', layer: 'future', id: '../m/future' }), { store, now: NOW })).statusCode, 400);
  assert.equal((await p.inner(ev({ what: 'frame', layer: 'future', id: 'future-20261128T2200Z' }), { store, now: NOW })).statusCode, 404);
  assert.equal((await p.inner(ev({ what: 'nope' }), { store, now: NOW })).statusCode, 400);
});

test('proxy-wx lightning: newest first, bbox filter works across the antimeridian, limit caps, stale after 5 min', async () => {
  const p = fresh('proxy-wx');
  const store = await loaded();
  const all = body(await p.inner(ev({ what: 'lightning' }), { store, now: NOW }));
  assert.equal(all.ok, true); assert.equal(all.total, 5); assert.equal(all.ageS, 30); assert.equal(all._stale, false);
  assert.deepStrictEqual(all.flashes.map(f => f[2]), [12, 30, 50, 400, 900]);
  const plains = body(await p.inner(ev({ what: 'lightning', bbox: '-101,30,-95,41' }), { store, now: NOW }));
  assert.deepStrictEqual(plains.flashes.map(f => f[0]), [35.1, 33, 40]);
  const pacific = body(await p.inner(ev({ what: 'lightning', bbox: '179,20,-179,22' }), { store, now: NOW }));
  assert.deepStrictEqual(pacific.flashes.map(f => f[1]), [-179.8, 179.9]);
  assert.equal(body(await p.inner(ev({ what: 'lightning', limit: '2' }), { store, now: NOW })).n, 2);
  assert.equal(body(await p.inner(ev({ what: 'lightning' }), { store, now: NOW + 6 * 60e3 }))._stale, true);
  assert.equal(body(await p.inner(ev({ what: 'lightning' }), { store: memStore(), now: NOW })).ok, false);
});

test('proxy-wx wind: the grid with its age, stale after 8 hours', async () => {
  const p = fresh('proxy-wx');
  const store = await loaded();
  const w = body(await p.inner(ev({ what: 'wind' }), { store, now: NOW }));
  assert.equal(w.ok, true); assert.equal(w._stale, false); assert.equal(w.nx, 360); assert.equal(w.ageS, 3600);
  assert.equal(body(await p.inner(ev({ what: 'wind' }), { store, now: NOW + 8 * 3600e3 }))._stale, true);
  assert.equal(body(await p.inner(ev({ what: 'wind' }), { store: memStore(), now: NOW })).ok, false);
});

// MET Norway compact, trimmed: hourly steps, then a 6-hour step
const METNO = {
  type: 'Feature', properties: { meta: { updated_at: '2026-11-28T21:12:44Z', units: {} }, timeseries: [
    { time: '2026-11-28T22:00:00Z', data: { instant: { details: { air_temperature: 1.4, wind_speed: 3.2, wind_from_direction: 210.5, relative_humidity: 88, cloud_area_fraction: 97, air_pressure_at_sea_level: 1003 } },
      next_1_hours: { summary: { symbol_code: 'lightsnow' }, details: { precipitation_amount: 0.3 } }, next_6_hours: { summary: { symbol_code: 'snow' }, details: { precipitation_amount: 2.1 } } } },
    { time: '2026-11-28T23:00:00Z', data: { instant: { details: { air_temperature: 1.1, wind_speed: 3.6, wind_from_direction: 220, relative_humidity: 90, cloud_area_fraction: 100 } },
      next_1_hours: { summary: { symbol_code: 'snow' }, details: { precipitation_amount: 0.8 } } } },
    { time: '2026-11-29T00:00:00Z', data: { instant: { details: { air_temperature: 0.7 } }, next_6_hours: { summary: { symbol_code: 'cloudy' }, details: { precipitation_amount: 0 } } } },
    { time: '2026-11-29T06:00:00Z', data: { instant: { details: { air_temperature: -2 } }, next_6_hours: { summary: { symbol_code: 'clearsky_day' }, details: { precipitation_amount: 0 } } } }
  ] }
};

test('proxy-wx forecast: MET Norway with an identifying User-Agent, 2-decimal point, credit, cached until Expires', async () => {
  const p = fresh('proxy-wx');
  const calls = [];
  const expires = new Date(NOW + 47 * 60e3).toUTCString();
  const fetchStub = async (url, opt) => { calls.push({ url, opt }); return jsonResp(METNO, 200, { Expires: expires }); };
  const r = await p.inner(ev({ what: 'forecast', lat: '59.913868', lon: '10.752245' }), { fetch: fetchStub, now: NOW });
  assert.equal(r.statusCode, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=59.91&lon=10.75');
  assert.match(calls[0].opt.headers['User-Agent'], /^KITSUNE-BDOC\/\S+ \(kgsbdoc\.netlify\.app\)$/);
  const j = body(r);
  assert.equal(j.credit, 'Based on data from MET Norway'); assert.equal(j.licence, 'CC BY 4.0');
  assert.deepStrictEqual(j.rows[0], ['2026-11-28T22:00:00Z', 1.4, 3.2, 210.5, 88, 97, 0.3, 'lightsnow', 1]);
  assert.deepStrictEqual(j.rows[2].slice(6), [0, 'cloudy', 6]);
  assert.deepStrictEqual(j.rows[3].slice(6), [0, 'clearsky_day', 6]);
  // a click 300 m away inside the Expires window is served from cache
  await p.inner(ev({ what: 'forecast', lat: '59.9112', lon: '10.7539' }), { fetch: fetchStub, now: NOW + 40 * 60e3 });
  assert.equal(calls.length, 1);
  await p.inner(ev({ what: 'forecast', lat: '59.9112', lon: '10.7539' }), { fetch: fetchStub, now: NOW + 48 * 60e3 });
  assert.equal(calls.length, 2, 'refetched after Expires');
  assert.equal((await p.inner(ev({ what: 'forecast', lat: '95', lon: '0' }), { fetch: fetchStub, now: NOW })).statusCode, 400);
  const down = await p.inner(ev({ what: 'forecast', lat: '1', lon: '1' }), { fetch: async () => jsonResp({}, 503), now: NOW });
  assert.equal(down.statusCode, 502);
});

const AIRNOW_ROWS = [
  { Latitude: 33.7756, Longitude: -84.3963, UTC: '2026-11-28T19:00', Parameter: 'OZONE', Unit: 'PPB', AQI: 31, Category: 1, SiteName: 'Atlanta Jefferson St', AgencyName: 'Georgia EPD' },
  { Latitude: 33.7756, Longitude: -84.3963, UTC: '2026-11-28T20:00', Parameter: 'PM2.5', Unit: 'UG/M3', AQI: 68, Category: 2, SiteName: 'Atlanta Jefferson St', AgencyName: 'Georgia EPD' },
  { Latitude: 33.7756, Longitude: -84.3963, UTC: '2026-11-28T19:00', Parameter: 'PM2.5', Unit: 'UG/M3', AQI: 40, Category: 1, SiteName: 'Atlanta Jefferson St', AgencyName: 'Georgia EPD' },
  { Latitude: 34.0, Longitude: -84.0, UTC: '2026-11-28T20:00', Parameter: 'PM2.5', Unit: 'UG/M3', AQI: 155, Category: 4, SiteName: 'Gwinnett', AgencyName: 'Georgia EPD' },
  { Latitude: 34.1, Longitude: -84.1, UTC: '2026-11-28T20:00', Parameter: 'PM2.5', AQI: -999, SiteName: 'offline' }
];

test('proxy-wx aqi: 503 until AIRNOW_API_KEY is set; then newest reading per site, worst first, key never returned', async () => {
  const p = fresh('proxy-wx');
  let n = 0; const urls = [];
  const fetchStub = async (url) => { n++; urls.push(url); return jsonResp(AIRNOW_ROWS); };
  const none = await p.inner(ev({ what: 'aqi', bbox: '-85,33,-83,35' }), { fetch: fetchStub, now: NOW, env: {} });
  assert.equal(none.statusCode, 503); assert.equal(body(none).configured, false); assert.equal(n, 0);
  assert.equal((await p.inner(ev({ what: 'aqi', bbox: '170,10,-170,20' }), { fetch: fetchStub, now: NOW, env: { AIRNOW_API_KEY: 'K' } })).statusCode, 400);
  assert.equal((await p.inner(ev({ what: 'aqi' }), { fetch: fetchStub, now: NOW, env: { AIRNOW_API_KEY: 'K' } })).statusCode, 400);
  const key = 'SECRET-AIRNOW-KEY-123';
  const r = await p.inner(ev({ what: 'aqi', bbox: '-84.7,33.4,-83.6,34.3' }), { fetch: fetchStub, now: NOW, env: { AIRNOW_API_KEY: key } });
  assert.equal(r.statusCode, 200);
  const u = new URL(urls[0]);
  assert.equal(u.origin + u.pathname, 'https://www.airnowapi.org/aq/data/');
  assert.equal(u.searchParams.get('BBOX'), '-85,33,-83,35');
  assert.equal(u.searchParams.get('parameters'), 'OZONE,PM25');
  assert.equal(u.searchParams.get('startDate'), '2026-11-28T18');
  assert.equal(u.searchParams.get('endDate'), '2026-11-28T20');
  assert.ok(!r.body.includes(key));
  const j = body(r);
  assert.equal(j.preliminary, true); assert.match(j.credit, /AirNow/); assert.match(j.credit, /Preliminary/);
  assert.equal(j.n, 2);
  assert.deepStrictEqual(j.rows[0].slice(0, 4), [34, -84, 155, 'PM2.5']);
  assert.deepStrictEqual(j.rows[1].slice(2, 4), [68, 'PM2.5']);
  assert.deepStrictEqual(j.rows[1][7], { OZONE: 31, 'PM2.5': 68 });
  await p.inner(ev({ what: 'aqi', bbox: '-84.5,33.5,-83.7,34.1' }), { fetch: fetchStub, now: NOW + 10 * 60e3, env: { AIRNOW_API_KEY: key } });
  assert.equal(n, 1, 'same whole-degree box within 20 min: cached');
});

test('proxy-wx is behind the paywall except the forecast card; layers match the toggles they serve', async () => {
  const p = fresh('proxy-wx');
  const L = q => p.layerOf(ev(q));
  assert.equal(L({ what: 'forecast' }), null);
  assert.equal(L({ what: 'aqi' }), 'airquality');
  assert.equal(L({ what: 'lightning' }), 'lightning');
  assert.equal(L({ what: 'wind' }), 'wind');
  assert.equal(L({ what: 'manifest', layer: 'future' }), 'weather');
  assert.equal(L({ what: 'frame', layer: 'goes19-conus' }), 'clouds');
  assert.equal(L({ what: 'manifest', layer: 'nope' }), 'weather');
  for (const trick of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    assert.equal(L({ what: 'frame', layer: trick }), 'weather', trick + ' must not read as a free layer');
  }
  global.fetch = async () => { throw new Error('no network in this test'); };
  const guest = await p.handler(ev({ what: 'lightning' }), {});
  assert.equal(guest.statusCode, 401);
  const tok = 'tok-recon-' + Math.random();
  guard._tokenCache.set(tok, { user: { id: 'u1' }, tier: 'recon', exp: Date.now() + 60000 });
  assert.equal((await p.handler(ev({ what: 'wind' }, { headers: { authorization: 'Bearer ' + tok } }), {})).statusCode, 402);
  const src = read('netlify/functions/proxy-wx.js');
  assert.ok(src.includes("require('./_lib/guard').wrap({ name: 'proxy-wx', layer: layerOf"));
});

// ── 4. NHC cone ──────────────────────────────────────────────────────────
const CONE_KML = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>
<Placemark><name>Hurricane Lee Forecast Cone</name><description><![CDATA[<b>Advisory 11</b> &amp; cone]]></description><styleUrl>#cone</styleUrl>
<Polygon><outerBoundaryIs><LinearRing><coordinates>-60,20,0 -58,21,0 -59,24,0 -61,22,0 -60,20,0</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
<Placemark><name>stray point</name><Point><coordinates>-60,20,0</coordinates></Point></Placemark></Document></kml>`;
const TRACK_KML = `<kml><Document><Placemark><name>Track</name><LineString><coordinates>-60,20 -61,22 -63,25</coordinates></LineString></Placemark>
<Placemark><name>8:00 PM AST Mon &lt;b&gt;</name><description>Cat 3 &lt;script&gt;x&lt;/script&gt;</description><Point><coordinates>-61,22</coordinates></Point></Placemark></Document></kml>`;

test('kmz: the first KML of a stored or deflated KMZ; placemarks to GeoJSON with text stripped of markup; broken files give nothing', () => {
  const z = zipOf([{ name: 'readme.txt', data: 'x', method: 0 }, { name: 'AL132023_011adv_CONE.kml', data: CONE_KML, method: 8 }]);
  const kml = kmz.firstKml(z);
  assert.equal(kml, CONE_KML);
  assert.equal(kmz.firstKml(zipOf([{ name: 'a.kml', data: TRACK_KML, method: 0 }])), TRACK_KML);
  const f = kmz.kmlToFeatures(kml);
  assert.equal(f.length, 2);
  assert.equal(f[0].geometry.type, 'Polygon');
  assert.deepStrictEqual(f[0].geometry.coordinates[0][1], [-58, 21]);
  assert.equal(f[0].properties.desc, 'Advisory 11 & cone');
  assert.equal(f[0].properties.style, 'cone');
  const t = kmz.kmlToFeatures(TRACK_KML);
  assert.deepStrictEqual(t.map(x => x.geometry.type), ['LineString', 'Point']);
  assert.ok(!/[<>]/.test(t[1].properties.desc) && !/[<>]/.test(t[1].properties.name), 'no markup survives');
  assert.equal(kmz.kmlToFeatures(kml, 1).length, 1);
  assert.equal(kmz.firstKml(Buffer.from('not a zip at all, just text padding padding')), null);
  const trunc = z.subarray(0, z.length - 30);
  assert.equal(kmz.firstKml(trunc), null);
  const lying = Buffer.from(z); lying.writeUInt32LE(0x7fffffff, z.length - 22 + 16);   // central directory offset past the end
  assert.equal(kmz.firstKml(lying), null);
  assert.deepStrictEqual(kmz.kmlToFeatures(null), []);
});

test('proxy-weather type=cone: storm centre, cone polygon and track from NHC only; one bad file costs that file only', async () => {
  const pw = fresh('proxy-weather');
  const seen = [];
  const storms = { activeStorms: [
    { id: 'al132023', name: 'Lee', classification: 'HU', intensity: '105', pressure: '952', latitudeNumeric: 20.1, longitudeNumeric: -60.2, movementDir: 300, movementSpeed: 12,
      trackCone: { advNum: '011', issuance: '2023-09-09T21:00:00.000Z', kmzFile: 'https://www.nhc.noaa.gov/storm_graphics/api/AL132023_011adv_CONE.kmz' },
      forecastTrack: { kmzFile: 'https://www.nhc.noaa.gov/storm_graphics/api/AL132023_011adv_TRACK.kmz' } },
    { id: 'ep152023', name: 'Max', classification: 'TS', intensity: '45', pressure: '1000', latitudeNumeric: 15, longitudeNumeric: -102,
      trackCone: { advNum: '003', kmzFile: 'https://evil.example/storm.kmz' }, forecastTrack: { kmzFile: 'https://www.nhc.noaa.gov/storm_graphics/api/EP152023_003adv_TRACK.kmz' } }
  ] };
  const fake = async (url) => {
    seen.push(url);
    if (url.endsWith('CurrentStorms.json')) return jsonResp(storms);
    if (url.includes('AL132023_011adv_CONE')) return new Response(zipOf([{ name: 'cone.kml', data: CONE_KML, method: 8 }]));
    if (url.includes('AL132023_011adv_TRACK')) return new Response(zipOf([{ name: 'track.kml', data: TRACK_KML, method: 8 }]));
    return new Response('gone', { status: 404 });
  };
  const r = await pw.inner(ev({ type: 'cone' }), { fetch: fake });
  assert.equal(r.statusCode, 200);
  assert.match(r.headers['Cache-Control'], /public, max-age=600/);
  const fc = body(r);
  assert.equal(fc.storms, 2);
  assert.ok(!seen.some(u => u.includes('evil.example')), 'a KMZ link off nhc.noaa.gov is never fetched');
  const parts = fc.features.map(f => f.properties.storm + ':' + f.properties.part + ':' + f.geometry.type);
  assert.deepStrictEqual(parts, ['al132023:center:Point', 'al132023:cone:Polygon', 'al132023:track:LineString', 'al132023:track:Point', 'ep152023:center:Point']);
  const c = fc.features[1].properties;
  assert.equal(c.name, 'Lee'); assert.equal(c.intensityKt, 105); assert.equal(c.pressureMb, 952); assert.equal(c.advisory, '011');
  assert.equal(fc.errors.length, 1); assert.match(fc.errors[0], /^ep152023 track: 404/);
  assert.equal(fc._bdoc.degraded, true);
  const down = await pw.inner(ev({ type: 'cone' }), { fetch: async () => new Response('x', { status: 500 }) });
  assert.equal(down.statusCode, 502);
  global.fetch = async () => { throw new Error('no network'); };
  assert.equal((await pw.handler(ev({ type: 'cone' }), {})).statusCode, 401, 'Operator layer (hurricanes)');
});

// ── 5. the browser module's pure parts ───────────────────────────────────
// loaded the way a classic <script> runs it, in this realm so its arrays compare equal
function suite() {
  const f = path.join(ROOT, 'js', 'modules', 'wx-suite.js');
  delete require.cache[require.resolve(f)];
  delete globalThis.BDOCWx;
  require(f);
  return globalThis.BDOCWx;
}

test('radar loop: newest 12 CONUS MRMS times, export URL with the time, future frames after the last observed one, labels', () => {
  const P = suite()._pure;
  const t0 = Date.UTC(2026, 10, 28, 20, 0);
  const feats = [];
  for (let i = 0; i < 16; i++) feats.push({ attributes: { idp_subset: 'CONUS', idp_validtime: t0 + i * 6 * 60e3 } });
  feats.push({ attributes: { idp_subset: 'ALASKA', idp_validtime: t0 + 999 * 60e3 } }, { attributes: { idp_subset: 'CONUS', idp_validtime: t0 + 15 * 6 * 60e3 } });
  const times = P.pastTimes({ features: feats.reverse() }, 12);
  assert.equal(times.length, 12);
  assert.equal(times[11], t0 + 90 * 60e3);
  assert.equal(times[0], t0 + 24 * 60e3);
  assert.ok(times.every((t, i) => i === 0 || t > times[i - 1]));
  assert.deepStrictEqual(P.pastTimes(null, 12), []);
  const u = new URL(P.exportUrl(times[0], [-127, 21, -65, 51], 2480, 1200));
  assert.equal(u.host, 'mapservices.weather.noaa.gov');
  assert.equal(u.searchParams.get('time'), String(times[0]));
  assert.equal(u.searchParams.get('size'), '2480,1200');

  const last = times[11];
  const man = { ok: true, frames: [-15, 15, 60, 355, 365].map(m => ({ id: 'f' + m, valid: new Date(last + m * 60e3).toISOString() })) };
  assert.deepStrictEqual(P.futureFrames(man, last, last).map(f => f.id), ['f15', 'f60', 'f355']);
  assert.deepStrictEqual(P.futureFrames({ ok: false }, last, last), []);

  const nowS = last / 1000;
  assert.equal(P.frameLabel({ time: nowS, future: false }, nowS), 'NOW');
  assert.equal(P.frameLabel({ time: nowS - 40 * 60, future: false }, nowS), '-40m');
  assert.equal(P.frameLabel({ time: nowS + 75 * 60, future: true }, nowS), '+1h15 FCST');
  assert.equal(P.frameLabel({ time: nowS + 120 * 60, future: true }, nowS), '+2h FCST');
});

test('rain in the next 2 hours: future-radar pixel to dBZ, then one plain sentence', () => {
  const P = suite()._pure;
  assert.equal(P.pixelDbz([0, 210, 60, 190], PALETTE), 20);
  assert.equal(P.pixelDbz([2, 208, 61, 200], PALETTE), 20, 'near a palette colour');
  assert.equal(P.pixelDbz([10, 10, 10, 255], PALETTE), 0, 'not a radar colour');
  assert.equal(P.pixelDbz([0, 210, 60, 0], PALETTE), 0, 'transparent');
  const t = h => Date.UTC(2026, 10, 28, 22) + h * 15 * 60e3;
  const fmt = ms => new Date(ms).toISOString().slice(11, 16);
  assert.equal(P.rainSummary([0, 0, 0].map((d, i) => ({ t: t(i), dbz: d })), fmt).text, 'No rain or snow expected in the next 2 hours.');
  assert.equal(P.rainSummary([0, 0, 25, 45, 30].map((d, i) => ({ t: t(i), dbz: d })), fmt).text, 'Starting around 22:30 (light, up to heavy).');
  assert.equal(P.rainSummary([35, 30, 10].map((d, i) => ({ t: t(i), dbz: d })), fmt).text, 'Precipitation now (moderate), easing around 22:30.');
  assert.equal(P.rainSummary([55, 55].map((d, i) => ({ t: t(i), dbz: d })), fmt).text, 'Precipitation now (very heavy, storms likely), lasting the next 2 hours.');
  assert.equal(P.rainSummary([], fmt).text, '');
});

test('forecast card helpers: MET Norway rows to hourly and days, NWS temperature in both formats, the 48-hour chart', () => {
  const W = suite(), P = W._pure;
  const p = fresh('proxy-wx');
  const rows = p._shapeMetno(METNO).rows;
  const s = P.metnoSeries(rows, 0);
  assert.equal(s.hourly.length, 2);
  assert.deepStrictEqual(s.hourly.map(h => h.temp), [1.4, 1.1]);
  assert.deepStrictEqual(s.daily.map(d => d.date), ['2026-11-28', '2026-11-29']);
  assert.deepStrictEqual([s.daily[0].min, s.daily[0].max, s.daily[0].precip], [1.1, 1.4, 1.1]);
  assert.equal(s.daily[1].sym, 'clearsky_day', 'symbol nearest noon');
  assert.equal(P.symText('lightrainshowersandthunder_day'), 'light rain showers and thunder');
  assert.equal(P.symText('partlycloudy_night'), 'partly cloudy');
  assert.equal(P.nwsTempF({ temperature: 72, temperatureUnit: 'F' }), 72);
  assert.equal(P.nwsTempF({ temperature: 20, temperatureUnit: 'C' }), 68);
  assert.equal(P.nwsTempF({ temperature: { unitCode: 'wmoUnit:degC', value: 25 } }), 77);
  assert.equal(P.nwsTempF({ temperature: { unitCode: 'wmoUnit:degC', value: null } }), null);
  assert.equal(P.nwsWind({ windSpeed: '5 to 10 mph' }), '5 to 10 mph');
  assert.equal(P.nwsWind({ windSpeed: { unitCode: 'wmoUnit:km_h-1', minValue: 10, maxValue: 24.14 } }), '15 mph');
  const t0 = Date.UTC(2026, 10, 28, 0);
  const svg = P.chartSvg(Array.from({ length: 48 }, (_, i) => ({ t: t0 + i * 3600e3, temp: 40 + 10 * Math.sin(i / 8), bar: i % 5 ? 0 : 0.5 })), 'F');
  assert.match(svg, /^<svg viewBox="0 0 300 92"/);
  assert.match(svg, /<polyline points="/);
  assert.equal((svg.match(/<rect /g) || []).length, 10);
  assert.equal(P.chartSvg([{ t: 0, temp: 1 }], 'F'), '');
});

test('wind and air-quality helpers: bilinear wind that wraps the date line; EPA AQI colours and words', () => {
  const P = suite()._pure;
  const g = wx.clean(windEnv(), NOW).value;
  assert.deepStrictEqual(P.windAt(g, 40, -100).map(v => Math.round(v * 10) / 10), [10, -5]);
  assert.deepStrictEqual(P.windAt(g, 40, -100.5).map(v => Math.round(v * 100) / 100), [5, -2.5]);
  assert.deepStrictEqual(P.windAt(g, 40, 260).map(v => Math.round(v * 10) / 10), [10, -5], 'longitude wraps');
  assert.ok(P.windAt(g, 10, 179.5) && P.windAt(g, 10, -179.5), 'between 179E and 180 uses column 0');
  assert.equal(P.windAt(g, 95, 0), null);
  assert.equal(P.windAt(null, 0, 0), null);
  assert.deepStrictEqual([50, 51, 100, 101, 150, 151, 200, 201, 300, 301].map(P.aqiColor),
    ['#00e400', '#ffff00', '#ffff00', '#ff7e00', '#ff7e00', '#ff0000', '#ff0000', '#8f3f97', '#8f3f97', '#7e0023']);
  assert.equal(P.aqiWord(120), 'Unhealthy for sensitive groups');
  assert.deepStrictEqual(P.flashStyle(30), ['#ffffff', 7]);
  assert.deepStrictEqual(P.flashStyle(700), ['#ff3300', 3]);
});

// ── 6. wired into the app ─────────────────────────────────────────────────
test('index.html: radar, lightning, wind, air quality, cones and the forecast card run on wx-suite, each with its old path as the fallback', () => {
  assert.match(HTML, /await BDOC\.LazyLoader\.load\('wx-suite'\);\n      const r=await window\.BDOCWx\.radar\.fill\(this\);/);
  assert.match(HTML, /_loadLatestOnly\(\)\{/, 'single-frame radar kept as the fallback');
  assert.match(HTML, /this\._loadLatestOnly\(\);/);
  assert.match(HTML, /if\(window\.BDOCWx\)window\.BDOCWx\.radar\.release\(\);/);
  assert.match(HTML, /window\.BDOCWx\.radar\.label\(f,this\)/);
  assert.match(HTML, /if\(ly==='lightning'\)\{if\(layers\.lightning\)\{BDOC\.LazyLoader\.load\('wx-suite'\)[^\n]*if\(!ok&&layers\.lightning\)loadLightning\(\)/);
  assert.match(HTML, /if\(ly==='wind'\)\{if\(layers\.wind\)\{BDOC\.LazyLoader\.load\('wx-suite'\)[^\n]*loadWindLayer\(\)/);
  assert.match(HTML, /if\(ly==='hurricanes'\)\{[^\n]*window\.BDOCWx\.cone\.load\(\)[^\n]*hurricaneEnts\.push\(\.\.\.a\)/);
  assert.match(HTML, /async function fetchNWSForecast\(lat,lon\)\{\n  try\{await BDOC\.LazyLoader\.load\('wx-suite'\);return await window\.BDOCWx\.forecast\(lat,lon\)\}/);
  assert.match(HTML, /async function _fetchNWSForecastText\(lat,lon\)\{/);
  assert.match(HTML, /data-layer="airquality"[^\n]*Air Quality \(AirNow\)<\/span><span class="ly-tg tg-l">LIVE</);
  assert.match(HTML, /data-layer="temp"[^\n]*>Surface Temperature \(OWM\)</, 'no longer called a satellite thermal image');
  assert.ok(!/IR Thermal \(Satellite\)/.test(HTML));
  assert.ok(fs.existsSync(path.join(ROOT, 'js', 'modules', 'wx-suite.js')));
});

test('wx-suite uses only sources a paid app may use, and credits them', () => {
  for (const banned of ['open-meteo', 'rainviewer', 'tomorrow.io', 'proxy-tomorrow', 'aqicn', 'waqi', 'windy.com']) assert.ok(!SUITE.toLowerCase().includes(banned), banned);
  assert.match(SUITE, /mapservices\.weather\.noaa\.gov/);
  assert.match(SUITE, /api\.weather\.gov/);
  assert.match(SUITE, /NEXT 2 HOURS \(HRRR MODEL\)/, 'the rain strip says it is a model forecast');
  assert.match(SUITE, /esc\(m\.credit\) \+ ' \(CC BY 4\.0\)'/, 'MET Norway credit shown on the card');
  assert.match(SUITE, /preliminary data/);
  const pw = read('netlify/functions/proxy-wx.js');
  assert.ok(!/open-meteo/i.test(pw));
  const fh = require(path.join(FN, '_lib', 'feed-health.js'));
  assert.ok(fh.SOURCES['wx-worker'] && fh.SOURCES['fn:proxy-wx']);
  assert.match(read('js/bdoc-layer-meter.js'), /proxy-wx\\\?what=lightning/);
});

test('the weather worker\'s own tests pass (python3 -I, stdlib only)', (t) => {
  const py = spawnSync('python3', ['--version']);
  if (py.error) { t.skip('python3 not installed'); return; }
  const r = spawnSync('python3', ['-I', '-m', 'unittest', 'discover', '-s', path.join(ROOT, 'tools', 'wx'), '-p', 'test_*.py'], { encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stderr.slice(-2000));
  assert.match(r.stderr, /\nOK/);
});
