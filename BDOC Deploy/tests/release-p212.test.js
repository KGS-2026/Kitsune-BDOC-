// p212: server-side paywall on every proxy, Network Builder restored, no free text in analytics.
// node --test tests/release-p212.test.js
//
// Runs the shipped proxies through the real _lib/guard.js with fetch stubbed (no network),
// the real js/bdoc-auth-fetch.js + js/auth.js in a sandbox, and the real service worker
// against a fake Cache Storage.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const Module = require('module');

process.env.BDOC_ALLOWED_ORIGINS = 'https://kgsbdoc.netlify.app';

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'netlify', 'functions');
const SITE = 'https://kgsbdoc.netlify.app';
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const HTML = read('index.html');
const SW = read('service-worker.js');
const AUTH = read('js/auth.js');
const AUTH_FETCH = read('js/bdoc-auth-fetch.js');
const guard = require(path.join(FN, '_lib', 'guard.js'));
const tick = () => new Promise(r => setImmediate(r));

// ── fetch stub: counts upstream calls, answers with a cacheable 200 ─────────
let upstream = [];
const realFetch = global.fetch;
beforeEach(() => {
  upstream = [];
  global.fetch = async (url) => {
    upstream.push(String(url));
    return new Response(JSON.stringify({ ok: true, features: [], data: [], events: [] }), {
      status: 200, headers: { 'Content-Type': 'application/json' }
    });
  };
  guard._memo.clear();
  guard._tokenCache.clear();
});
afterEach(() => { global.fetch = realFetch; });

const fresh = f => { const p = path.join(FN, f + '.js'); delete require.cache[require.resolve(p)]; return require(p); };
const ev = (o = {}) => ({
  httpMethod: o.method || 'GET',
  headers: o.headers || {},
  queryStringParameters: o.query || {},
  body: o.body
});
const asUser = (tier, extra = {}) => {
  const tok = 'tok-' + tier + '-' + Math.random().toString(36).slice(2);
  guard._tokenCache.set(tok, { user: { id: 'u-' + tier }, tier, exp: Date.now() + 60000 });
  return { authorization: 'Bearer ' + tok, ...extra };
};

// ── 1. the server's tier table is the client's ─────────────────────────────
test('guard RECON and OPERATOR lists are exactly js/auth.js TIERS (server and app agree on every layer)', () => {
  const sb = { window: {}, document: { getElementById: () => null, querySelectorAll: () => [] }, localStorage: { getItem: () => null }, location: { hostname: 'x', search: '' }, console };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(AUTH, sb);
  const T = sb.BDOC_Auth.TIERS;
  assert.deepStrictEqual([...guard.RECON].sort(), [...T.recon].sort());
  assert.deepStrictEqual([...guard.OPERATOR].sort(), [...T.operator].sort());
  assert.deepStrictEqual([...T.analyst], ['*']);
  assert.deepStrictEqual([...T.enterprise], ['*']);
});

test('tierAllows: Operator is refused the Analyst-only layers, Analyst and Command get everything', () => {
  for (const l of ['signals', 'camwall', 'aoiwatch', 'euwarn', 'cems', 'some-new-layer']) {
    assert.equal(guard.tierAllows('operator', l), false, l);
    assert.equal(guard.tierAllows('analyst', l), true, l);
    assert.equal(guard.tierAllows('enterprise', l), true, l);
  }
  assert.equal(guard.tierAllows('operator', 'vessels'), true);
  assert.equal(guard.tierAllows('recon', 'incidents'), true);   // lost from the p157 copy
  assert.equal(guard.tierAllows('__proto__', 'vessels'), false);
  assert.equal(guard.tierAllows('constructor', 'vessels'), false);
});

// ── 2. every proxy is behind the guard ─────────────────────────────────────
const PROXIES = fs.readdirSync(FN).filter(f => /^proxy-.*\.js$/.test(f)).map(f => f.slice(0, -3));

// p214 added proxy-ais (ships worldwide from the droplet relay), gated like proxy-maritime.
// p221 added proxy-wx (the weather worker's frames, lightning, wind; MET Norway; AirNow).
// p223 added proxy-sensors (NWPS river gauges, HMS smoke, FAA airport status, NDBC buoys).
// p224 added proxy-fused (county risk, road weather and flood risk maps per county).
test('all 46 proxies are wrapped by _lib/guard.js and still export the unwrapped handler', () => {
  assert.equal(PROXIES.length, 46);
  for (const n of PROXIES) {
    const src = fs.readFileSync(path.join(FN, n + '.js'), 'utf8');
    assert.ok(src.includes("require('./_lib/guard').wrap({ name: '" + n + "'"), n + ' not wrapped');
    const m = fresh(n);
    assert.equal(typeof m.handler, 'function', n);
    assert.equal(typeof m.inner, 'function', n);
    assert.notStrictEqual(m.handler, m.inner, n);
  }
});

// [proxy, query, method, gated?]  gated = needs a paid plan; open = free in the app today.
const CASES = [
  ['proxy-adsb', { mil: '1' }, 'GET', true],
  ['proxy-adsbdb', { hex: 'A835AF' }, 'GET', true],
  ['proxy-flightradar24', {}, 'GET', true],
  ['proxy-celestrak', { group: 'stations' }, 'GET', true],
  ['proxy-launches', {}, 'GET', true],
  ['proxy-maritime', { type: 'vessels' }, 'GET', true],
  ['proxy-ais', {}, 'GET', true],
  ['proxy-cams', {}, 'GET', true],
  ['proxy-mecams', { source: 'cams' }, 'GET', true],
  ['proxy-signals', { source: 'hf' }, 'GET', true],
  ['proxy-eu', { source: 'warnings' }, 'GET', true],
  ['proxy-eu', { source: 'cems' }, 'GET', true],
  ['proxy-watch', { source: 'usgs' }, 'GET', true],
  ['proxy-meshworld', {}, 'GET', true],
  ['proxy-outages', {}, 'GET', true],
  ['proxy-carrier-outages', {}, 'GET', true],
  ['proxy-cyber', {}, 'GET', true],
  ['proxy-abusech', {}, 'GET', true],
  ['proxy-treasury', { endpoint: 'debt_to_penny' }, 'GET', true],
  ['proxy-feed', { feed: 'spc-day1-cat' }, 'GET', true],
  ['proxy-feed', { feed: 'safecast' }, 'GET', true],
  ['proxy-feed', { feed: 'not-a-feed' }, 'GET', true],
  ['proxy-ucdp', {}, 'GET', true],
  ['proxy-kml', {}, 'GET', true],
  ['proxy-plantid', { mode: 'identify' }, 'POST', true],
  ['proxy-weather', { type: 'hurricanes' }, 'GET', true],
  ['proxy-weather', { type: 'storms' }, 'GET', true],
  ['proxy-weather', { type: 'lightning' }, 'GET', true],
  ['proxy-weather', { type: 'cone' }, 'GET', true],
  ['proxy-wx', { what: 'manifest', layer: 'future' }, 'GET', true],
  ['proxy-wx', { what: 'frame', layer: 'goes19-conus', id: 'goes19-conus-20261128T2141Z' }, 'GET', true],
  ['proxy-wx', { what: 'lightning' }, 'GET', true],
  ['proxy-wx', { what: 'wind' }, 'GET', true],
  ['proxy-wx', { what: 'aqi', bbox: '-90,30,-80,40' }, 'GET', true],
  ['proxy-wx', { what: 'geotimes' }, 'GET', true],
  ['proxy-wx', { what: 'eumet', product: 'meteosat-ir', t: '2026-11-28T21:00:00Z' }, 'GET', true],
  ['proxy-wx', { what: 'eumet', product: 'meteosat-lightning', t: '2026-11-28T21:50:00Z' }, 'GET', true],
  ['proxy-wx', { what: 'eumet', product: '__proto__' }, 'GET', true],
  ['proxy-sensors', { what: 'rivers', bbox: '-90,30,-80,40' }, 'GET', true],
  ['proxy-sensors', { what: 'smoke' }, 'GET', true],
  ['proxy-sensors', { what: 'airports' }, 'GET', true],
  ['proxy-sensors', { what: 'buoys' }, 'GET', true],
  ['proxy-sensors', { what: 'nope' }, 'GET', true],
  ['proxy-sensors', { what: '__proto__' }, 'GET', true],
  ['proxy-fused', { what: 'counties' }, 'GET', true],
  ['proxy-fused', { what: 'roads' }, 'GET', true],
  ['proxy-fused', { what: 'flood' }, 'GET', true],
  ['proxy-fused', { what: 'nope' }, 'GET', true],
  ['proxy-fused', { what: '__proto__' }, 'GET', true],
  ['proxy-gdacs', { eventtype: 'FL' }, 'GET', true],
  ['proxy-gdacs', { eventtype: 'TS' }, 'GET', true],
  ['proxy-gdacs', { eventtype: 'VO' }, 'GET', true],
  ['proxy-gdacs', { eventtype: 'TC' }, 'GET', true],
  ['proxy-gdacs', { eventtype: 'DR' }, 'GET', true],
  ['proxy-aw', { type: 'metar', icao: 'KDOV' }, 'GET', true],
  ['proxy-hazardbio', { category: 'ticks' }, 'GET', true],
  ['proxy-overpass', {}, 'POST', true],
  // free in the app today: origin lock and rate limit only
  ['proxy-weather', { type: 'alerts' }, 'GET', false],
  ['proxy-gdacs', { eventtype: 'EQ' }, 'GET', false],
  ['proxy-gdacs', {}, 'GET', false],
  ['proxy-aw', { type: 'sigmet', hazard: 'VA' }, 'GET', false],
  ['proxy-hazardbio', { category: 'plants', lat: '33.7', lng: '-84.4', radius: '15' }, 'GET', false],
  ['proxy-overpass', { for: 'cable' }, 'POST', false],
  ['proxy-firms', { mode: 'area', area: '-180,-90,180,90' }, 'GET', false],
  ['proxy-gdelt', { timespan: '24h' }, 'GET', false],
  ['proxy-gdeltevents', {}, 'GET', false],
  ['proxy-newsgeo', {}, 'GET', false],
  ['proxy-ogimage', { url: 'https://example.org/a' }, 'GET', false],
  ['proxy-spaceweather', { type: 'kp' }, 'GET', false],
  ['proxy-swpc', {}, 'GET', false],
  ['proxy-cisa', {}, 'GET', false],
  ['proxy-status', { url: 'https://www.githubstatus.com/api/v2/status.json' }, 'GET', false],
  ['proxy-polymarket', {}, 'GET', false],
  ['proxy-osrm', { profile: 'driving', coords: '-84.4,33.7;-84.3,33.8' }, 'GET', false],
  ['proxy-perenual', { q: 'oak' }, 'GET', false],
  ['proxy-ip2location', { ip: '8.8.8.8' }, 'GET', false],
  ['proxy-owm', { layer: 'wind_new', z: '1', x: '0', y: '0' }, 'GET', false],
  ['proxy-tomorrow', { mode: 'forecast', lat: '33.7', lon: '-84.4' }, 'GET', false],
  ['proxy-wx', { what: 'forecast', lat: '59.91', lon: '10.75' }, 'GET', false],
  ['proxy-supabase', { table: 'heartbeats' }, 'POST', false]
];

test('every proxy is covered by the table below (a new proxy must be classified)', () => {
  const covered = new Set(CASES.map(c => c[0]));
  for (const n of PROXIES) assert.ok(covered.has(n), n + ' has no paywall test case');
});

for (const [name, query, method, gated] of CASES) {
  const q = JSON.stringify(query);
  if (gated) {
    test(`${name} ${q}: a guest gets 401 and the upstream is never called`, async () => {
      const r = await fresh(name).handler(ev({ method, query, body: method === 'POST' ? 'data=x' : undefined }), {});
      assert.equal(r.statusCode, 401);
      assert.equal(r.headers['X-BDOC-Guard'], 'auth');
      assert.deepStrictEqual(upstream, []);
    });
  } else {
    test(`${name} ${q}: free in the app, so a guest is let through to the handler`, async () => {
      const r = await fresh(name).handler(ev({ method, query, body: method === 'POST' ? '{}' : undefined }), {});
      assert.notEqual(r.statusCode, 401);
      assert.notEqual(r.statusCode, 402);
      assert.notEqual(r.statusCode, 403);
    });
  }
}

test('a free proxy still refuses another website (origin lock) and sheds a flood (rate limit)', async () => {
  const h = fresh('proxy-gdelt').handler;
  const evil = await h(ev({ headers: { origin: 'https://evil.example' } }), {});
  assert.equal(evil.statusCode, 403);
  const xs = await h(ev({ headers: { 'sec-fetch-site': 'cross-site' } }), {});
  assert.equal(xs.statusCode, 403);
  const p = fresh('proxy-perenual').handler;
  const e = ev({ query: { q: 'oak' }, headers: { 'x-nf-client-connection-ip': '10.9.9.9' } });
  let last;
  for (let i = 0; i < 31; i++) last = await p(e, {});
  assert.equal(last.statusCode, 429);
});

// ── 3. signed in: plan decides, and paid answers are never cached by URL ──
test('Operator gets Vessels; Operator is refused Signals with 402; Analyst gets Signals', async () => {
  const ves = await fresh('proxy-maritime').handler(ev({ query: { type: 'vessels' }, headers: asUser('operator') }), {});
  assert.notEqual(ves.statusCode, 401);
  assert.notEqual(ves.statusCode, 402);
  assert.ok(upstream.length > 0, 'Operator request never reached the upstream');

  upstream = [];
  const sigOp = await fresh('proxy-signals').handler(ev({ query: { source: 'hf' }, headers: asUser('operator') }), {});
  assert.equal(sigOp.statusCode, 402);
  assert.equal(sigOp.headers['X-BDOC-Guard'], 'tier');
  assert.deepStrictEqual(upstream, []);

  const sigAn = await fresh('proxy-signals').handler(ev({ query: { source: 'hf' }, headers: asUser('analyst') }), {});
  assert.notEqual(sigAn.statusCode, 402);
  assert.notEqual(sigAn.statusCode, 401);
});

test('a Recon (free) account is refused a paid layer with 402, not handed the data', async () => {
  const r = await fresh('proxy-cyber').handler(ev({ headers: asUser('recon') }), {});
  assert.equal(r.statusCode, 402);
  assert.deepStrictEqual(upstream, []);
});

test('a paid answer is private, no-store, Vary Authorization, marked gated, and names no origin but ours', async () => {
  const inner = async () => ({ statusCode: 200, headers: {
    'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=600',
    'Netlify-CDN-Cache-Control': 'public, durable, s-maxage=600', 'Netlify-Vary': 'query' }, body: '{"x":1}' });
  const h = guard.wrap({ name: 't-gated', layer: 'vessels' }, inner);
  const r = await h(ev({ headers: asUser('operator', { origin: SITE }) }), {});
  assert.equal(r.statusCode, 200);
  assert.equal(r.headers['Cache-Control'], 'private, no-store');
  assert.equal(r.headers['X-BDOC-Gated'], '1');
  assert.match(r.headers['Vary'], /Authorization/);
  assert.equal(r.headers['Access-Control-Allow-Origin'], SITE);
  for (const k of Object.keys(r.headers)) {
    assert.ok(!/^(netlify-cdn-cache-control|cdn-cache-control|netlify-vary)$/i.test(k), k + ' left on a paid answer');
  }
});

test('a free answer keeps its CDN caching but loses ACAO *', async () => {
  const inner = async () => ({ statusCode: 200, headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=600' }, body: '{}' });
  const h = guard.wrap({ name: 't-open', layer: 'eq' }, inner);
  const same = await h(ev(), {});
  assert.equal(same.headers['Cache-Control'], 'public, max-age=600');
  assert.equal(same.headers['Access-Control-Allow-Origin'], undefined);
  const ours = await h(ev({ headers: { origin: SITE } }), {});
  assert.equal(ours.headers['Access-Control-Allow-Origin'], SITE);
});

test('paid memo: a second subscriber inside the freshness window does not hit the upstream again', async () => {
  let calls = 0;
  const inner = async () => { calls++; return { statusCode: 200, headers: { 'Cache-Control': 'public, max-age=60' }, body: '{"n":' + calls + '}' }; };
  const h = guard.wrap({ name: 't-memo', layer: 'vessels' }, inner);
  const a = await h(ev({ query: { type: 'vessels' }, headers: asUser('operator') }), {});
  const b = await h(ev({ query: { type: 'vessels' }, headers: asUser('analyst') }), {});
  assert.equal(calls, 1);
  assert.equal(b.body, a.body);
  assert.equal(b.headers['Cache-Control'], 'private, no-store');
  // a guest never reaches the memo
  const g = await h(ev({ query: { type: 'vessels' } }), {});
  assert.equal(g.statusCode, 401);
  // a different query is a different entry; no-store answers are never kept
  await h(ev({ query: { type: 'locations' }, headers: asUser('operator') }), {});
  assert.equal(calls, 2);
  assert.equal(guard._freshFor({ 'Cache-Control': 'no-store' }), 0);
  assert.equal(guard._freshFor({ 'Netlify-CDN-Cache-Control': 'public, s-maxage=9999' }), 300);
});

// ── 4. server-side callers and the public snapshot store ──────────────────
test('layer-publish calls handlers in-process unwrapped and no longer publishes the paid cyber or outages layers', () => {
  const src = fs.readFileSync(path.join(FN, 'layer-publish.js'), 'utf8');
  assert.ok(src.includes('(mod.inner || mod.handler)('));
  const block = src.slice(src.indexOf('const LAYERS = {'), src.indexOf('};', src.indexOf('const LAYERS = {')));
  assert.ok(!/^\s*cyber\s*:/m.test(block), 'cyber still published');
  assert.ok(!/^\s*outages\s*:/m.test(block), 'outages still published');
  for (const fn of ['proxy-gdeltevents', 'proxy-newsgeo', 'proxy-firms', 'proxy-spaceweather']) assert.ok(block.includes(fn));
});

function withFakeBlobs(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bdoc-blobs-'));
  const stub = path.join(dir, 'blobs.js');
  fs.writeFileSync(stub, "module.exports={getStore(){return {get:async(k,o)=>{const v={baseUrl:'/x/'+k,generated:'t'};return o&&o.type==='json'?v:JSON.stringify(v);},setJSON:async()=>{},set:async()=>{},list:async()=>({blobs:[]}),delete:async()=>{}}}};");
  const orig = Module._resolveFilename;
  Module._resolveFilename = function (req, ...rest) { return req === '@netlify/blobs' ? stub : orig.call(this, req, ...rest); };
  for (const f of ['_snapshot', 'layer-root', 'layer-snap']) delete require.cache[path.join(FN, f + '.js')];
  return Promise.resolve().then(fn).finally(() => { Module._resolveFilename = orig; });
}

test('layer-root and layer-snap serve only the free snapshot layers', () => withFakeBlobs(async () => {
  const { PUBLIC_LAYERS } = require(path.join(FN, '_snapshot.js'));
  assert.deepStrictEqual([...PUBLIC_LAYERS].sort(), ['events', 'firms', 'newsgeo', 'spacewx']);
  for (const l of PUBLIC_LAYERS) assert.ok(guard.isReconLayer({ events: 'warlive', newsgeo: 'warlive', firms: 'fire', spacewx: 'spaceweather' }[l]), l + ' is not a free layer');
  const root = require(path.join(FN, 'layer-root.js')).handler;
  const snap = require(path.join(FN, 'layer-snap.js')).handler;
  for (const paid of ['cyber', 'outages']) {
    const r = JSON.parse((await root({ queryStringParameters: { l: paid } })).body);
    assert.equal(r.baseUrl, null, paid + ' pointer still served');
    assert.equal((await snap({ queryStringParameters: { k: paid + '/20261127_1200.json' } })).statusCode, 404);
  }
  const ok = JSON.parse((await root({ queryStringParameters: { l: 'events' } })).body);
  assert.ok(ok.baseUrl, 'free layer pointer missing');
}));

test('the free cable layer tells the server so; DeFlock and cell towers do not', () => {
  const src = read('js/osm-cables.js');
  assert.ok(src.includes("fetch('/.netlify/functions/proxy-overpass?for=cable'"));
  assert.ok(!/proxy-overpass\?for=cable/.test(HTML), 'a paid Overpass caller claims to be the cable layer');
});

// ── 5. the browser side of the paywall ─────────────────────────────────────
function authSandbox(responses) {
  const calls = [], events = [];
  const sb = {
    console: { ...console, warn() {}, info() {} }, URL, Headers, Request: undefined, AbortSignal, setTimeout, clearTimeout,
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
    localStorage: { _v: {}, getItem(k) { return this._v[k] || null; }, setItem(k, v) { this._v[k] = v; }, removeItem(k) { delete this._v[k]; } },
    location: { href: SITE + '/', origin: SITE, hostname: 'kgsbdoc.netlify.app', search: '' },
    document: { getElementById: () => null, querySelectorAll: () => [] },
    window: null
  };
  sb.window = sb;
  const listeners = {};
  sb.addEventListener = (t, f) => { (listeners[t] = listeners[t] || []).push(f); };
  sb.dispatchEvent = e => { events.push(e.type); (listeners[e.type] || []).forEach(f => f(e)); return true; };
  sb.fetch = async (input, init) => {
    const h = init && init.headers;
    calls.push({ url: String(input), auth: h && typeof h.get === 'function' ? h.get('Authorization') : null });
    const next = responses.shift() || { status: 200 };
    return new Response('{}', { status: next.status, headers: next.headers || {} });
  };
  vm.createContext(sb);
  vm.runInContext(AUTH, sb);
  vm.runInContext(AUTH_FETCH, sb);
  return { sb, calls, events };
}

test('auth-fetch: a boot call that went out before the auth client existed is retried once with the token', async () => {
  const { sb, calls } = authSandbox([{ status: 401, headers: { 'X-BDOC-Guard': 'auth' } }, { status: 200 }]);
  sb.BDOC_Auth.client = null;
  const p = sb.fetch('/.netlify/functions/proxy-adsb?mil=1');
  setTimeout(() => { sb.BDOC_Auth.client = { auth: { getSession: async () => ({ data: { session: { access_token: 'JWT-1' } } }) } }; }, 150);
  const r = await p;
  assert.equal(r.status, 200);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].auth, null);
  assert.equal(calls[1].auth, 'Bearer JWT-1');
});

test('auth-fetch: a guest stays a guest (one call, the 401 comes back) and a non-guard 401 is never retried', async () => {
  const a = authSandbox([{ status: 401, headers: { 'X-BDOC-Guard': 'auth' } }]);
  a.sb.BDOC_Auth.client = { auth: { getSession: async () => ({ data: { session: null } }) } };
  assert.equal((await a.sb.fetch('/.netlify/functions/proxy-maritime?type=vessels')).status, 401);
  assert.equal(a.calls.length, 1);

  const b = authSandbox([{ status: 401 }]);
  b.sb.BDOC_Auth.client = { auth: { getSession: async () => ({ data: { session: null } }) } };
  assert.equal((await b.sb.fetch('/.netlify/functions/stripe-checkout')).status, 401);
  assert.equal(b.calls.length, 1);
});

test('auth-fetch: the guard\'s 402 makes auth.js re-read the plan, at most once a minute', async () => {
  const { sb, events } = authSandbox([{ status: 402, headers: { 'X-BDOC-Guard': 'tier' } }, { status: 402, headers: { 'X-BDOC-Guard': 'tier' } }]);
  let loads = 0;
  sb.BDOC_Auth.client = { auth: { getSession: async () => ({ data: { session: { access_token: 'JWT-2' } } }) } };
  sb.BDOC_Auth.user = { id: 'u1' };
  sb.BDOC_Auth.loadProfile = async () => { loads++; };
  await sb.fetch('/.netlify/functions/proxy-signals?source=hf');
  await sb.fetch('/.netlify/functions/proxy-signals?source=hf');
  await tick();
  assert.deepStrictEqual(events, ['bdoc:tier-denied', 'bdoc:tier-denied']);
  assert.equal(loads, 1);
});

test('auth.js: signing out deletes the paid-layer offline cache', async () => {
  const deleted = [];
  const { sb } = authSandbox([]);
  sb.caches = { keys: async () => ['bdoc-v201-api', 'bdoc-v201-gated', 'bdoc-v200-gated'], delete: async k => { deleted.push(k); return true; } };
  sb.BDOC_Auth.client = { auth: { signOut: async () => {} } };
  sb.BDOC_Auth.updateUI = () => {}; sb.BDOC_Auth.markLockedLayers = () => {};
  await sb.BDOC_Auth.logout();
  await tick(); await tick();
  assert.deepStrictEqual(deleted.sort(), ['bdoc-v200-gated', 'bdoc-v201-gated']);
});

// ── 6. service worker: paid answers never reach a guest from disk ─────────
function fakeCaches() {
  const store = new Map();   // cacheName -> Map(url -> Response)
  const keyOf = k => typeof k === 'string' ? k : k.url;
  const open = async name => {
    if (!store.has(name)) store.set(name, new Map());
    const m = store.get(name);
    return {
      put: async (k, res) => { m.set(keyOf(k), res); },
      match: async (k, o) => {
        const u = keyOf(k);
        if (m.has(u)) return m.get(u).clone();
        if (o && o.ignoreSearch) for (const [kk, v] of m) if (kk.split('?')[0] === u.split('?')[0]) return v.clone();
        return undefined;
      }
    };
  };
  return { store, api: { open, keys: async () => [...store.keys()], match: async () => undefined } };
}
async function swFetch(c, request, net) {
  const handlers = {};
  vm.runInNewContext(SW, {
    self: { addEventListener(t, f) { handlers[t] = f; }, location: { origin: SITE } },
    URL, console, AbortSignal, Response,
    fetch: net, caches: c.api
  });
  let answer;
  handlers.fetch({ request, respondWith(p) { answer = p; } });
  const r = await answer; await tick();
  return r;
}

test('service worker: a paid answer goes to the -gated cache only, and offline it is served only to a signed-in request', async () => {
  const c = fakeCaches();
  const url = SITE + '/.netlify/functions/proxy-maritime?type=vessels';
  const signedIn = new Request(url, { headers: { Authorization: 'Bearer JWT' } });
  await swFetch(c, signedIn, async () => new Response('{"paid":1}', { status: 200, headers: { 'X-BDOC-Gated': '1' } }));
  const names = [...c.store.keys()];
  assert.ok(names.some(n => n.endsWith('-gated')), 'no gated cache written');
  for (const n of names) if (n.endsWith('-api')) assert.equal(c.store.get(n).size, 0, 'paid answer written to the API cache');

  const offline = async () => { throw new Error('offline'); };
  const guest = await swFetch(c, new Request(url), offline);
  assert.equal(guest.status, 503, 'guest got a paid answer from disk');
  const back = await swFetch(c, new Request(url, { headers: { Authorization: 'Bearer JWT' } }), offline);
  assert.equal(back.status, 200);
  assert.equal(await back.text(), '{"paid":1}');
});

test('service worker: a free answer is still cached for everyone, and the -gated cache survives activation', async () => {
  const c = fakeCaches();
  const url = SITE + '/.netlify/functions/proxy-firms?mode=area';
  await swFetch(c, new Request(url), async () => new Response('fires', { status: 200 }));
  const r = await swFetch(c, new Request(url), async () => { throw new Error('offline'); });
  assert.equal(await r.text(), 'fires');
  assert.match(SW, /const validCaches = \[STATIC_CACHE, CDN_CACHE, API_CACHE, TILE_CACHE, GATED_CACHE\];/);
});

// ── 7. Network Builder is back, and an empty module can never ship again ──
test('Network Builder: the module has its body again and defines NetBuilder.open', () => {
  const src = read('js/modules/net-builder.js');
  assert.ok(src.length > 60000, 'net-builder.js is ' + src.length + ' bytes');
  assert.ok(src.includes('BDOC P155 MODULE: net-builder.js'));
  assert.match(src, /window\.NetBuilder\s*=/);
  assert.match(src, /\bopen\s*[:(]/);
  assert.ok(HTML.includes("BDOC.LazyLoader.load('net-builder').then(()=>window.NetBuilder.open())"));
});

test('no lazily loaded module, and no shipped js / css / html file, is empty', () => {
  const names = new Set();
  for (const f of ['index.html', ...fs.readdirSync(path.join(ROOT, 'js')).filter(f => f.endsWith('.js')).map(f => 'js/' + f),
    ...fs.readdirSync(path.join(ROOT, 'js', 'modules')).map(f => 'js/modules/' + f)]) {
    for (const m of read(f).matchAll(/LazyLoader\.load\('([a-z0-9-]+)'/g)) names.add(m[1]);
  }
  assert.ok(names.size >= 20);
  for (const n of names) {
    const p = path.join(ROOT, 'js', 'modules', n + '.js');
    assert.ok(fs.existsSync(p), n + '.js missing');
    assert.ok(fs.statSync(p).size > 0, n + '.js is empty');
  }
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => {
    const p = path.join(d, e.name);
    if (e.isDirectory()) return ['node_modules', '.git'].includes(e.name) ? [] : walk(p);
    return /\.(js|css|html)$/.test(e.name) ? [p] : [];
  });
  const empty = walk(ROOT).filter(p => fs.statSync(p).size === 0).map(p => path.relative(ROOT, p));
  assert.deepStrictEqual(empty, []);
});

// ── 8. analytics: counts, not names ────────────────────────────────────────
test('analytics never receives a workspace name or which scanner feed was opened', () => {
  assert.ok(HTML.includes("plausible('Workspace Load',{props:{layers:on}})"));
  assert.ok(HTML.includes("plausible('Scanner Opened');"));
  for (const m of HTML.matchAll(/plausible\('([^']+)',\{props:\{([^}]*)\}/g)) {
    assert.ok(!/\bname\s*:/.test(m[2]), m[1] + ' sends a name');
  }
});

// ── 9. versions ────────────────────────────────────────────────────────────
test('versions: SW bdoc-v201 (v200 kept as prev), LazyLoader and every module p212, changed scripts p212, pill, changelog', () => {
  assert.match(SW, /^(?:\/\/ \(prev\) )?const SW_VERSION = 'bdoc-v201';/m);  // p213: kept as prev
  assert.match(SW, /^\/\/ \(prev\) const SW_VERSION = 'bdoc-v200';/m);
  assert.match(HTML, /_version: 'p2(?:1[2-9]|[2-9]\d)',/);  // p228: or later
  const mods = [...SW.matchAll(/'\/js\/modules\/[^']+\?v=([a-z0-9]+)'/g)].map(m => m[1]);
  assert.ok(mods.length >= 10);
  assert.equal(new Set(mods).size, 1, 'every module on one version');  // p228: p212 or later
  assert.match(mods[0], /^p2(?:1[2-9]|[2-9]\d)$/);
  for (const f of ['js/bdoc-auth-fetch.js', 'js/osm-cables.js']) {
    assert.ok(HTML.includes(`<script defer src="${f}?v=p212"></script>`), f + ' html pin');
    assert.ok(SW.includes(`'/${f}?v=p212',`), f + ' sw pin');
  }
  // p223: js/auth.js gained the sensor layers, so its pin moved on; page and worker must still agree
  const av = (/<script[^>]*src="js\/auth\.js\?v=(p2(?:1[2-9]|[2-9]\d))"><\/script>/.exec(HTML) || [])[1];
  assert.ok(av, 'js/auth.js html pin p212 or later');
  assert.ok(SW.includes(`'/js/auth.js?v=${av}',`), 'js/auth.js sw pin');
  assert.match(HTML, /BUILD p2(?:1[2-9]|[2-9]\d|[3-9]\d)\b/);  // p213: or later
  const start = HTML.indexOf("{ver:'p212 ");
  assert.ok(start > 0, 'no p212 changelog entry');
  const entry = HTML.slice(start, HTML.indexOf(']}', start));
  assert.ok(!entry.includes('\\'), 'changelog entry has a backslash');
});
