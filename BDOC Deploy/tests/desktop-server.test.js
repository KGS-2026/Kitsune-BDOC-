// The desktop app's local server (electron/server.js), p255: it must give the page the same
// answers as the site, keep the last good one for when the network is gone, and hold the paywall.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'bdoc-desktop-'));
const F = '/.netlify/functions/';
const saved = {}, realFetch = globalThis.fetch;
let server, base, down = false, open = false, asked = [];

before(async () => {
  for (const k of ['HOME', 'USERPROFILE', 'NASA_FIRMS_KEY', 'SUPABASE_ANON_KEY', 'supabase']) saved[k] = process.env[k];
  process.env.HOME = process.env.USERPROFILE = HOME;
  delete process.env.NASA_FIRMS_KEY; delete process.env.SUPABASE_ANON_KEY; delete process.env.supabase;
  globalThis.fetch = async (url, init) => {
    url = String(url);
    if (url.startsWith('http://localhost:')) return realFetch(url, init);
    asked.push(url);
    if (down) throw new Error('no network');
    if (/celestrak/.test(url)) return new Response('ISS\r\n1 25544U\r\n2 25544\r\n');
    if (/functions\/proxy-firms/.test(url)) return new Response('latitude,longitude\n1,2\n');
    if (/functions\/config/.test(url)) return Response.json({ supabase_anon_key: 'public-key' });
    if (/auth\/v1\/user/.test(url)) return init.headers.Authorization === 'Bearer good' ? Response.json({ id: 'u1' }) : new Response('', { status: 401 });
    if (/rest\/v1\/profiles/.test(url)) return Response.json([{ tier: 'analyst' }]);
    if (/noaa-scales/.test(url)) return Response.json({ 0: {} });
    return Response.json({ features: [{ url }] });
  };
  server = require('../electron/server.js').createServer({ unlocked: () => open });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = 'http://localhost:' + server.address().port;
});
after(() => {
  server.close();
  globalThis.fetch = realFetch;
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  fs.rmSync(HOME, { recursive: true, force: true });
});
const get = async (p, headers = {}) => { const r = await realFetch(base + p, { headers }); return { status: r.status, stale: r.headers.get('x-bdoc-stale'), cache: r.headers.get('cache-control'), text: await r.text() }; };
// Everything kept on disk is past its time, as it would be a day later.
const nextDay = () => { const d = path.join(HOME, '.bdoc', 'cache'); for (const f of fs.readdirSync(d)) { const p = path.join(d, f), j = JSON.parse(fs.readFileSync(p, 'utf8')); j.ts -= 864e5; fs.writeFileSync(p, JSON.stringify(j)); } };

test('satellites and fires arrive as text, and each GDACS layer gets its own events', async () => {
  assert.equal((await get(F + 'proxy-celestrak?group=stations&format=tle')).text, 'ISS\r\n1 25544U\r\n2 25544\r\n');
  assert.equal((await get(F + 'proxy-firms?mode=area&area=1,2,3,4&days=1')).text, 'latitude,longitude\n1,2\n');
  await get(F + 'proxy-gdacs?eventtype=VO&fromDate=2026-12-01&toDate=2026-12-30');
  assert.match(asked.pop(), /eventtype=VO/);
  await get(F + 'proxy-gdacs?eventtype=TS&fromDate=2026-12-01&toDate=2026-12-30');
  assert.match(asked.pop(), /eventtype=TS/);
});

test('status pages come from the known list only', async () => {
  const n = asked.length;
  assert.equal((await get(F + 'proxy-status?url=https://example.com/x')).status, 403);
  assert.equal(asked.length, n);
});

test('plan-only feeds: guest refused, subscriber served, unlocked machine served', async () => {
  const u = F + 'proxy-signals?source=hf';
  assert.equal((await get(u)).status, 401);
  await get(F + 'config');                         // the page always asks for this first
  assert.equal((await get(u, { authorization: 'Bearer bad' })).status, 401);
  assert.equal((await get(u, { authorization: 'Bearer good' })).status, 200);
  assert.equal((await get(u)).status, 401, 'one person\'s answer does not open it for a guest');
  open = true;
  assert.equal((await get(u)).status, 200);
  open = false;
});

test('with no network the last good answer is served and marked, and nothing kept says offline', async () => {
  nextDay();
  down = true;
  const r = await get(F + 'proxy-celestrak?group=stations&format=tle');
  assert.deepEqual([r.status, r.stale, r.text], [200, '1', 'ISS\r\n1 25544U\r\n2 25544\r\n']);
  const none = await get(F + 'proxy-celestrak?group=weather&format=tle');
  assert.deepEqual([none.status, JSON.parse(none.text).offline], [503, true]);
  down = false;
});

test('a file without a version is checked again after an update; a missing data file is a 404', async () => {
  assert.equal((await get('/js/deeplink.js')).cache, 'no-cache');
  assert.match((await get('/js/deeplink.js?v=p255')).cache, /immutable/);
  assert.equal((await get('/data/none.json')).status, 404);
});

test('the installer packs every folder and page the app opens', () => {
  const files = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).build.files;
  for (const f of ['*.html', 'data/**', 'js/**', 'css/**', 'electron/**', 'netlify/functions/**']) assert.ok(files.includes(f), f);
});

test('main process: one copy at a time, whole-origin check, clean exit on Windows shutdown', () => {
  const src = fs.readFileSync(path.join(ROOT, 'electron', 'main.js'), 'utf8');
  assert.match(src, /requestSingleInstanceLock\(\)/);
  assert.doesNotMatch(src, /url\.startsWith\(/, 'http://localhost:9080@other.site starts the same');
  assert.match(src, /'session-end', \(\) => \{ cleanExit = true; beat\(\); \}/);
});
