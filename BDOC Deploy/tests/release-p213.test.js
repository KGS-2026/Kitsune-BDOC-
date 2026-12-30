// p213: live feeds hardening. GDELT 24 h store + clustering, cyber incidents without Google
// News (GDELT + government CERTs), state-actor and named-target rules, feed health.
// node --test tests/release-p213.test.js
//
// No network: fetch is stubbed, Netlify Blobs is an in-memory map, the .mjs functions are
// loaded with their @netlify/blobs import swapped for a stub.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { pathToFileURL } = require('url');

process.env.BDOC_ALLOWED_ORIGINS = 'https://kgsbdoc.netlify.app';

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'netlify', 'functions');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const HTML = read('index.html');
const SW = read('service-worker.js');
const gkg = require(path.join(FN, '_lib', 'gkg.js'));
const cyber = require(path.join(FN, '_lib', 'cyber-incidents.js'));
const health = require(path.join(FN, '_lib', 'feed-health.js'));
const blobstore = require(path.join(FN, '_lib', 'blobstore.js'));

const NOW = Date.parse('2026-11-28T05:00:00Z');
const HOUR = 3600e3, DAY = 24 * HOUR;

function memStore() {
  const m = new Map();
  return {
    _m: m,
    get: async (k) => (m.has(k) ? JSON.parse(m.get(k)) : null),
    setJSON: async (k, v) => { m.set(k, JSON.stringify(v)); },
    list: async ({ prefix = '' } = {}) => ({ blobs: [...m.keys()].filter(k => k.startsWith(prefix)).map(key => ({ key })) })
  };
}
// One GKG row: 27 tab-separated columns, only the ones the parser reads filled in.
function gkgRow({ stamp, domain = 'example.com', url, title, themes = '', locs }) {
  const c = new Array(27).fill('');
  c[1] = stamp; c[3] = domain; c[4] = url || 'https://' + domain + '/' + encodeURIComponent(title).slice(0, 40);
  c[8] = themes; c[10] = locs || '1#United States#US#US##39.828#-98.5795#US#10'; c[15] = '-3.2,1,4';
  c[26] = '<PAGE_TITLE>' + title + '</PAGE_TITLE>';
  return c.join('\t');
}
// The smallest zip unzipFirst reads: one local file header + deflated data.
function zipOf(text) {
  const data = zlib.deflateRawSync(Buffer.from(text, 'utf8'));
  const name = Buffer.from('x.gkg.csv');
  const h = Buffer.alloc(30);
  h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8);
  h.writeUInt32LE(data.length, 18); h.writeUInt32LE(Buffer.byteLength(text), 22);
  h.writeUInt16LE(name.length, 26); h.writeUInt16LE(0, 28);
  return Buffer.concat([h, name, data]);
}
// Load an .mjs function with '@netlify/blobs' replaced by a stub and relative imports made absolute.
async function loadMjs(file, getStore = () => null) {
  let src = fs.readFileSync(path.join(FN, file), 'utf8');
  src = src.replace(/import \{ getStore \} from '@netlify\/blobs';/, 'const getStore = globalThis.__p213GetStore;');
  src = src.replace(/from '\.\/(_lib\/[^']+)'/g, (m, p) => "from '" + pathToFileURL(path.join(FN, p)).href + "'");
  globalThis.__p213GetStore = getStore;
  return import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));
}

// ── 1. GDELT GKG records ───────────────────────────────────────────────────
test('gkg: a GKG row becomes a record with title, place, category; deals and blockade breaches are not cyber', () => {
  const stamp = gkg.stampOf(NOW - HOUR);
  const text = [
    gkgRow({ stamp, title: 'Hackers breach US Air Force cloud platform &#x2013; report' }),
    gkgRow({ stamp, title: 'Cyber Monday deals: the best VPN sale of the year' }),
    gkgRow({ stamp, title: 'Tanker tries to breach the naval blockade near Hormuz', themes: 'ARMEDCONFLICT,10;MILITARY,40' })
  ].join('\n');
  const recs = gkg.parseSlice(text);
  const af = recs.find(r => /Air Force/.test(r.t));
  assert.ok(af, 'Air Force story kept');
  assert.equal(af.c, 'cyber');
  assert.ok(!af.t.includes('&#x'), 'entities decoded');
  assert.equal(af.cc, 'US');
  assert.ok(!recs.some(r => /Cyber Monday/.test(r.t) && r.c === 'cyber'), 'shopping is not cyber');
  const ship = recs.find(r => /blockade/.test(r.t));
  assert.ok(!ship || ship.c !== 'cyber', 'a blockade breach is not cyber');
});

test('gkg: copies fold, old records drop, coveredHours counts back from the newest file', () => {
  const s1 = gkg.stampOf(NOW - HOUR), old = gkg.stampOf(NOW - 30 * HOUR);
  const r = (t, s) => ({ t, s, u: 'https://a/' + t.length, d: 'a', c: 'conflict', w: 5, k: 1, p: 2 });
  const pool = gkg.mergePool([r('Strike hits port city', old)], [r('Strike hits port city', s1), r('Strike hits port city!', s1), r('Drone downed over base', s1)], NOW);
  assert.equal(pool.length, 2);
  assert.equal(pool.find(x => /port/.test(x.t)).k, 2, 'two copies folded');
  const stamps = gkg.recentStamps(104, NOW);
  assert.equal(gkg.coveredHours(stamps, 24), 24);
  assert.equal(gkg.coveredHours(stamps.slice(0, 4), 24), 1);
});

test('gkg: mergeCyber keeps 14 days of cyber stories only', () => {
  const rec = (t, ageH, c = 'cyber') => ({ t, s: gkg.stampOf(NOW - ageH * HOUR), u: 'https://a/' + t, d: 'a', c, w: 1, k: 1, p: 1 });
  const out = gkg.mergeCyber([rec('Old breach at a bank', 20 * 24), rec('Breach at a hospital', 10 * 24)], [rec('New ransomware at a port', 1), rec('Strike on a town', 1, 'conflict')], NOW);
  assert.deepStrictEqual(out.map(x => x.t).sort(), ['Breach at a hospital', 'New ransomware at a port']);
});

test('gkg: one story from many outlets is one cluster; an unrelated story stays apart', () => {
  const s = gkg.stampOf(NOW - 2 * HOUR);
  const titles = [
    'Hackers breach US Air Force cloud platform, military data at risk',
    'Air Force Cloud One platform breached by hackers, report says',
    'US Air Force cloud breach exposes missile and personnel data',
    'Hackers gain access to Air Force Cloud One system',
    'DWP cyber incident disrupts Universal Credit sign-in',
    'Universal Credit sign-in down after DWP cyber incident'
  ];
  const filler = Array.from({ length: 300 }, (_, i) => 'Unrelated headline number ' + i + ' about weather in town ' + i);
  const recs = [...titles, ...filler].map((t, i) => ({ t, s, u: 'https://o' + i + '.example/x', d: 'o' + i + '.example', c: i < 6 ? 'cyber' : 'other', w: 5, k: 1, p: 1, la: 0, lo: 0, cc: 'US' }));
  const freq = gkg.docFreq(recs);
  const cl = gkg.rankClusters(gkg.cluster(recs.slice(0, 6), { freq }), NOW);
  const af = cl.find(c => c.items.some(x => /Air Force/.test(x.t)));
  const dwp = cl.find(c => c.items.some(x => /DWP/.test(x.t)));
  assert.ok(af && dwp && af !== dwp, 'two clusters');
  assert.equal(af.items.length, 4);
  assert.equal(dwp.items.length, 2);
  assert.ok(af.sources >= 4);
});

// ── 2. the tick ────────────────────────────────────────────────────────────
test('tick: reads new GKG files into the pool and the 14-day cyber key, records health, skips files it holds', async () => {
  const m = await loadMjs('gdelt-gkg-tick.mjs');
  const store = memStore(), hs = memStore();
  const stamps = gkg.recentStamps(3, NOW);
  const files = {};
  stamps.forEach((st, i) => { files[st] = zipOf(gkgRow({ stamp: st, domain: 'n' + i + '.example', title: 'Ransomware attack hits city hall in test town ' + i })); });
  let fetched = [];
  const fetchImpl = async (url) => {
    const st = (String(url).match(/(\d{14})\.gkg/) || [])[1];
    fetched.push(st);
    if (files[st]) return { ok: true, status: 200, arrayBuffer: async () => files[st] };
    return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
  };
  const r1 = await m.tick({ store, healthStore: hs, fetchImpl, now: NOW });
  assert.equal(r1.read, 3);
  const pool = await store.get('pool');
  assert.equal(pool.recs.length, 3);
  assert.ok(pool.stamps.includes(stamps[0]));
  const cy = await store.get('cyber');
  assert.equal(cy.recs.length, 3, 'cyber key written');
  const row = await hs.get('src/gdelt-gkg');
  assert.ok(row && row.lastOk, 'health recorded');
  fetched = [];
  const r2 = await m.tick({ store, healthStore: hs, fetchImpl, now: NOW });
  assert.equal(r2.read, 0);
  assert.ok(fetched.length > 0 && fetched.length <= 24, 'at most 24 files a run');
  assert.ok(!fetched.some(st => files[st]), 'files already held are not fetched again');
  const cfg = fs.readFileSync(path.join(FN, 'gdelt-gkg-tick.mjs'), 'utf8');
  assert.match(cfg, /export const config = \{ schedule: '\*\/15 \* \* \* \*' \}/);
});

// ── 3. proxy-gdelt answers 24 h from the pool, with an honest window ───────
test('proxy-gdelt: 24h asks are answered from the pool as clustered stories; the window says what was covered', async () => {
  const store = memStore();
  const stamps = gkg.recentStamps(104, Date.now());
  const s = stamps[8];
  const recs = [
    'Hackers breach US Air Force cloud platform, military data at risk',
    'Air Force Cloud One platform breached by hackers, report says',
    'US Air Force cloud breach exposes missile and personnel data',
    'Drone strike hits fuel depot near the front line'
  ].map((t, i) => ({ t, s, u: 'https://o' + i + '.example/a', d: 'o' + i + '.example', la: 38.9, lo: -77, n: 'Washington', cc: 'US', a: 'USDC', p: 3, tc: {}, tn: -2, c: i < 3 ? 'cyber' : 'conflict', w: 10, k: 1 }));
  await store.setJSON('pool', { v: 1, updated: new Date().toISOString(), stamps, hours: 24, recs });
  blobstore._setModule({ getStore: () => store });
  delete globalThis.__gkgPool;
  try {
    const p = require.resolve(path.join(FN, 'proxy-gdelt.js'));
    delete require.cache[p];
    const fn = require(p);
    const res = await fn.inner({ httpMethod: 'GET', headers: {}, queryStringParameters: { query: 'air force OR drone', timespan: '24h', maxpoints: '60' } });
    const body = JSON.parse(res.body);
    assert.equal(body._gdelt_source, 'gkg-store');
    assert.equal(body._gdelt_window, '24h');
    const af = body.features.find(f => /Air Force/.test(f.properties.name));
    assert.ok(af, 'Air Force story present');
    assert.equal(af.properties.sources, 3, 'three outlets, one card');
    assert.equal(body.features.filter(f => /Air Force/.test(f.properties.name)).length, 1);
  } finally { blobstore._setModule(null); delete globalThis.__gkgPool; }
});

test('page: the GDELT label is filled from the window the server covered, cards show outlet counts', () => {
  assert.ok(!HTML.includes('LIVE OSINT FEED · GDELT 24H'), 'no fixed 24H label');
  assert.ok(HTML.includes('id="sp-gdelt-head"'));
  assert.ok(HTML.includes("gd._gdelt_window"));
  assert.ok(HTML.includes("it.outlets+' outlets'"));
});

// ── 4. feed health ─────────────────────────────────────────────────────────
test('feed health: judge, grade, and record writes on a state change but throttles repeats', async () => {
  assert.equal(health.judge({ statusCode: 502, body: '' }).ok, false);
  assert.equal(health.judge({ statusCode: 200, body: '{"_stale":true,"features":[]}' }).ok, false);
  assert.deepStrictEqual(health.judge({ statusCode: 200, body: '{"features":[1,2,3]}' }), { ok: true, n: 3 });
  const st = memStore();
  health._last.clear();
  assert.equal(await health.record(st, 'cisa', { ok: true, n: 5 }, NOW), true);
  assert.equal(await health.record(st, 'cisa', { ok: true, n: 6 }, NOW + 60e3), false, 'throttled');
  assert.equal(await health.record(st, 'cisa', { ok: false, err: 'HTTP 503' }, NOW + 120e3), true, 'flip written at once');
  const row = await st.get('src/cisa');
  assert.equal(row.okCount, 1); assert.equal(row.failCount, 1); assert.equal(row.lastErr, 'HTTP 503');
  const g = health.grade(row, NOW + 130e3);
  assert.equal(g.status, 'stale');
  // p227: age with no failed pull is IDLE (nobody asked), not down; a failed pull is down
  assert.equal(health.grade({ id: 'fn:proxy-adsb', lastOk: new Date(NOW - 60 * 60e3).toISOString() }, NOW).status, 'idle');
  assert.equal(health.grade({ id: 'fn:proxy-adsb', lastOk: new Date(NOW - 60 * 60e3).toISOString(), lastTry: new Date(NOW - 60 * 60e3).toISOString(), lastFail: new Date(NOW - 5 * 60e3).toISOString(), lastErr: 'HTTP 429' }, NOW).status, 'down');
  assert.equal(health.grade({ id: 'x' }, NOW).status, 'unknown');
});

test('feed health: every paid proxy records fn:<name> through guard.js without waiting long', async () => {
  const st = memStore();
  blobstore._setModule({ getStore: (n) => (n === health.STORE ? st : null) });
  health._last.clear();
  try {
    const guard = require(path.join(FN, '_lib', 'guard.js'));
    const h = guard.wrap({ name: 'proxy-gdelt', layer: 'news' }, async () => ({ statusCode: 200, headers: {}, body: '{"features":[1]}' }));
    const t0 = Date.now();
    const res = await h({ httpMethod: 'GET', headers: { origin: 'https://kgsbdoc.netlify.app' }, queryStringParameters: {} });
    assert.ok(Date.now() - t0 < 1500);
    assert.ok(res.statusCode < 500);
    const row = await st.get('src/fn:proxy-gdelt');
    assert.ok(row && row.lastOk, 'recorded');
  } finally { blobstore._setModule(null); }
});

test('feed-health endpoint lists recorded rows and every known source, worst first', async () => {
  const st = memStore();
  await st.setJSON('src/cisa', { id: 'cisa', lastOk: new Date(NOW - 10 * 60e3).toISOString(), lastTry: new Date(NOW).toISOString(), n: 8 });
  await st.setJSON('src/fn:proxy-adsb', { id: 'fn:proxy-adsb', lastOk: new Date(NOW - 5 * HOUR).toISOString(), lastFail: new Date(NOW).toISOString(), lastErr: 'HTTP 429' });
  const m = await loadMjs('feed-health.mjs', () => st);
  const out = await m.report({ store: st, now: NOW });
  assert.equal(out.sources[0].id, 'fn:proxy-adsb');
  assert.equal(out.sources[0].status, 'down');
  assert.equal(out.sources[0].lastErr, 'HTTP 429');
  assert.equal(out.sources.find(s => s.id === 'cisa').status, 'ok');
  assert.ok(out.sources.length >= Object.keys(health.SOURCES).length);
  assert.ok(out.counts.unknown > 0, 'sources not pulled yet are listed');
  const res = await m.default();
  assert.equal(res.status, 200);
});

test('feed-health panel: strip after the LOAD meter, pinned in the page and the service worker', () => {
  const js = read('js/bdoc-feed-health.js');
  assert.ok(js.includes("'/.netlify/functions/feed-health'"));
  assert.ok(js.includes("getElementById('lyMeter')"));
  assert.ok(!/innerHTML\s*=/.test(js), 'text only, no HTML from the server');
  assert.ok(HTML.includes('<script defer src="js/bdoc-feed-health.js?v=p255"></script>'));
  assert.ok(HTML.includes('<link rel="stylesheet" href="css/bdoc-feed-health.css?v=p255">'));
  assert.ok(SW.includes("'/js/bdoc-feed-health.js?v=p255',"));
  assert.ok(SW.includes("'/css/bdoc-feed-health.css?v=p255',"));
  const vm = require('vm');
  const sb = { window: {}, document: { readyState: 'complete', hidden: true, querySelector: () => null, getElementById: () => null, addEventListener() {}, contains: () => false }, setInterval: () => 0, clearTimeout() {}, setTimeout: () => 0, fetch: () => Promise.reject(new Error('x')) };
  sb.window = sb;
  vm.runInNewContext(js, sb);
  const t = sb.BDOCFeedHealth._test;
  assert.equal(t.ago(null), 'never since deploy');
  assert.equal(t.ago(12), '12 min ago');
  assert.equal(t.summary({ counts: { ok: 20, stale: 2, down: 1, unknown: 0 } }), '20 live · 2 stale · 1 down');
  assert.equal(t.level({ ok: 3, stale: 0, down: 1 }), 'down');
});

// ── 5. cyber rules ─────────────────────────────────────────────────────────
test('cyber: state hacking campaigns and hacked warning systems count; roundups, deals and court cases do not', () => {
  for (const h of [
    'APT28 targets European shipbuilders in espionage campaign',
    'Researchers say Turla hijacked rival hackers servers to spy on Ukraine',
    'Hackers hijack emergency alert system to broadcast fake missile warning',
    'Emergency warning sirens hacked in Texas county',
    'Russian state-sponsored hackers target Western logistics firms, CISA warns',
    'Hackers breach US Air Force cloud platform, military data at risk',
    'Chinese hackers exploit Ivanti vulnerability to breach agencies',
    'Des pirates informatiques russes ciblent la CIA'
  ]) assert.equal(cyber.isIncident(h), true, h);
  for (const h of [
    'This week in ransomware: LockBit, Akira and more',
    'Weekly cyber digest: CIA, ODNI and the Air Force',
    'Water utilities warned to boost cyber defenses after Iranian attacks',
    'Microsoft patches zero-day exploited by ransomware gangs',
    'Denmark arrests teenager over data breach affecting 11,000 people',
    'Human rights breaches in Afghanistan, Belarus, and Cuba',
    'Scarlett Johansson Hack for the Craziest Lashes'
  ]) assert.equal(cyber.isIncident(h), false, h);
});

test('cyber: a named target lands on its seat; a target that is speaking does not', () => {
  const at = (t) => { const p = cyber.locate(t, ''); return p ? p.name : null; };
  assert.equal(at('Hackers breach US Air Force cloud platform'), 'Pentagon, Arlington, VA');
  assert.equal(at('Air Force Cloud Platform Breached by Hackers'), 'Pentagon, Arlington, VA');
  assert.equal(at('Des pirates informatiques russes ciblent la CIA'), 'CIA, Langley, VA');
  assert.equal(at('UK pensions department hit by cyber incident'), 'DWP, London');
  assert.equal(at('Hackers hit US Treasury systems'), 'Treasury, Washington, DC');
  assert.equal(at('Pentagon says hackers accessed its cloud'), 'Pentagon, Arlington, VA');
  assert.equal(cyber.locate('FBI warns of North Korean hackers targeting crypto firms', ''), null);
  assert.equal(cyber.locate('Treasury sanctions Russian hackers', ''), null);
  assert.equal(cyber.locate('Indian Air Force website hacked by Pakistani group', '').cc, 'IN');
  assert.equal(cyber.locate('Royal Air Force portal breached', ''), null);
  assert.equal(cyber.locate('Ransomware attack hits Seminole County, Florida', '').level, 'county', 'county still wins');
  assert.equal(cyber.locate('Hackers breach US Air Force cloud platform', '').via, 'target');
});

test('cyber build: one target or one group merges across outlets and languages; confidence says how far to trust it', () => {
  const it = (title, o = {}) => ({ title, link: 'https://x.example/' + encodeURIComponent(title), summary: '', published: NOW - (o.h || 1) * HOUR, source: o.source || 'Outlet', feed: o.feed || 'f', lang: o.lang || 'en', official: !!o.official });
  const out = cyber.build([
    it('Hackers breach US Air Force cloud platform', { source: 'A', h: 5 }),
    it('Air Force Cloud One breached, Pentagon investigates', { source: 'B', h: 4 }),
    it('Des pirates informatiques piratent le cloud de l’US Air Force', { source: 'C', lang: 'fr', h: 3 }),
    it("Campagnes d'attaques du mode opératoire APT28 contre des chantiers navals", { source: 'CERT-FR', feed: 'cert-fr', official: true, lang: 'fr', h: 6 }),
    it('APT28 hackers target shipbuilders with new backdoor', { source: 'D', h: 2 }),
    it('Hackers hit US Treasury systems', { source: 'E', h: 1 })
  ], NOW);
  const af = out.find(x => x.place && x.place.name === 'Pentagon, Arlington, VA');
  assert.equal(af.reports, 3);
  assert.equal(af.confidence, 'multi');
  const apt = out.find(x => /APT28/.test(x.title));
  assert.equal(apt.reports, 2);
  assert.equal(apt.confidence, 'official');
  assert.equal(apt.origin.cc, 'RU');
  assert.equal(out.find(x => /Treasury/.test(x.title)).confidence, 'single');
});

// ── 6. cyber sources ───────────────────────────────────────────────────────
test('cyber feeds: no Google News; CERT-FR, CERT-EU and FBI IC3 are in, marked official', () => {
  const fn = require(path.join(FN, 'cyber-incidents.js'));
  assert.ok(!fn.FEEDS.some(f => /news\.google\.com/.test(f.url) || f.google), 'no Google News');
  assert.ok(!fs.readFileSync(path.join(FN, 'cyber-incidents.js'), 'utf8').includes('news.google.com'));
  for (const host of ['cert.cyber.gouv.fr', 'cert.europa.eu', 'www.ic3.gov']) {
    const f = fn.FEEDS.find(x => new URL(x.url).host === host);
    assert.ok(f, host);
    assert.equal(f.official, true, host);
  }
});

test('cyber collect: GDELT stories from the store, CERT notes under advisories, health per source', async () => {
  const fn = require(path.join(FN, 'cyber-incidents.js'));
  const store = memStore(), hs = memStore();
  const s = gkg.stampOf(NOW - 2 * HOUR);
  await store.setJSON('cyber', { v: 1, recs: [
    { t: 'Hackers breach US Air Force cloud platform', s, u: 'https://a.example/1', d: 'a.example', c: 'cyber' },
    { t: 'Air Force Cloud One breached by hackers', s, u: 'https://b.example/1', d: 'b.example', c: 'cyber' }
  ] });
  const rss = (t) => `<rss><channel><item><title>${t}</title><link>https://cert.example/${encodeURIComponent(t)}</link><pubDate>${new Date(NOW - HOUR).toUTCString()}</pubDate></item></channel></rss>`;
  const fetchImpl = async (url) => {
    if (url.includes('cert.europa.eu')) return { ok: true, status: 200, text: async () => rss('2026-022: Critical vulnerabilities in Nginx') };
    throw new Error('offline');
  };
  health._last.clear();
  const out = await fn.collect({ now: NOW, fetchImpl, gkgStore: store, healthStore: hs });
  assert.equal(out.ok, true);
  assert.equal(out.feeds.gdelt, 'ok');
  const af = out.incidents.find(x => x.place && x.place.name === 'Pentagon, Arlington, VA');
  assert.equal(af.reports, 2);
  assert.ok(out.advisories.some(a => a.source === 'CERT-EU' && /Nginx/.test(a.title)));
  assert.ok(!out.incidents.some(x => /Nginx/.test(x.title)), 'a vulnerability note is not an incident');
  assert.ok((await hs.get('src/cert-eu')).lastOk);
  assert.ok((await hs.get('src/cyber-gkg')).lastOk);
  assert.ok((await hs.get('src/cyber-publishers')).lastFail);
});

test('cyber handler: when every feed fails, the last good map is served marked stale', async () => {
  const fn = require(path.join(FN, 'cyber-incidents.js'));
  const last = memStore();
  await last.setJSON('last', { ok: true, checked: new Date(NOW).toISOString(), incidents: [{ id: 'c0', title: 'Kept' }], advisories: [], feeds: {} });
  blobstore._setModule({ getStore: (n) => (n === 'cyber-incidents' ? last : null) });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('offline'); };
  try {
    const r = await fn.handler({ httpMethod: 'GET' });
    assert.equal(r.statusCode, 200);
    const body = JSON.parse(r.body);
    assert.equal(body._stale, true);
    assert.equal(body.incidents[0].title, 'Kept');
  } finally { globalThis.fetch = realFetch; blobstore._setModule(null); }
});

test('cyber map: popups say OFFICIAL or 1 OUTLET · UNCONFIRMED and when a pin is a named target', () => {
  const js = read('js/bdoc-cyber-map.js');
  assert.ok(js.includes('1 OUTLET · UNCONFIRMED'));
  assert.ok(js.includes("p.via === 'target' ? 'named target'"));
  assert.ok(HTML.includes('<script defer src="js/bdoc-cyber-map.js?v=p213"></script>'));
  assert.ok(SW.includes("'/js/bdoc-cyber-map.js?v=p213',"));
});

// ── 6b. no Google News anywhere server-side in the app ───────────────────────
test('no Netlify function pulls Google News RSS (its terms are personal, non-commercial)', () => {
  const offenders = [];
  const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f);
    if (fs.statSync(p).isDirectory()) walk(p); else if (/\.(?:js|mjs)$/.test(f) && /news\.google\.com\/rss/.test(fs.readFileSync(p, 'utf8'))) offenders.push(path.relative(ROOT, p)); } };
  walk(FN);
  assert.deepStrictEqual(offenders, []);
});

const stampAgo = (h) => gkg.stampOf(Date.now() - h * HOUR);
test('newsgeo: AP, Reuters, WION and the Iran / Gulf theatre come from the GDELT pool, placed by GKG when the gazetteer cannot', async () => {
  const news = require(path.join(FN, 'proxy-newsgeo.js'));
  const store = memStore();
  await store.setJSON('pool', { v: 1, updated: new Date().toISOString(), stamps: [stampAgo(1)], recs: [
    { t: 'Iranian drone attack hits tanker near Strait of Hormuz', u: 'https://www.example.org/1', d: 'example.org', s: stampAgo(1), la: 26.57, lo: 56.25, n: 'Strait of Hormuz', cc: 'IR', p: 3, c: 'conflict' },
    { t: 'Militants attack army post in remote district', u: 'https://apnews.com/article/2', d: 'apnews.com', s: stampAgo(2), la: 34.0, lo: 71.5, n: 'Khyber Pakhtunkhwa, Pakistan', cc: 'PK', p: 3, c: 'conflict' },
    { t: 'Militants attack army post in remote district', u: 'https://www.cnn.com/3', d: 'cnn.com', s: stampAgo(2), la: 34.0, lo: 71.5, n: 'X', cc: 'PK', p: 3, c: 'conflict' },
    { t: 'Old Reuters story about missile strike in Kyiv', u: 'https://www.reuters.com/4', d: 'reuters.com', s: stampAgo(50), la: 50.45, lo: 30.52, n: 'Kyiv', cc: 'UP', p: 3, c: 'conflict' }
  ] });
  blobstore._setModule({ getStore: (n) => (n === 'gdelt-gkg' ? store : null) });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 404, text: async () => '' });
  try {
    const r = await news.inner({ queryStringParameters: { max: '50' } });
    const j = JSON.parse(r.body);
    const got = Object.fromEntries(j.features.map(x => [x.properties.title, x.properties]));
    const ir = got['Iranian drone attack hits tanker near Strait of Hormuz'];
    assert.ok(ir, 'theatre story from any outlet');
    const ap = got['Militants attack army post in remote district'];
    assert.ok(ap, 'AP story by domain');
    assert.equal(ap.domain, 'AP');
    assert.equal(ap.url, 'https://apnews.com/article/2', 'links to the outlet, never to Google');
    assert.equal(ap.precision, 'region', 'GKG place used with an honest 60 km radius');
    assert.ok(!got['Old Reuters story about missile strike in Kyiv'], 'older than 48 h');
    assert.ok(!Object.keys(got).some(t => /cnn/.test(got[t].url || '')), 'CNN is neither a pool outlet nor the theatre');
    const src = j._sources.find(x => x.id === 'gdelt-pool');
    assert.ok(src && src.ok && src.n === 2, 'theatre + AP; CNN and the 50 h Reuters story are left out');
  } finally { globalThis.fetch = realFetch; blobstore._setModule(null); }
});

test('carrier outages: tier 1 is the GDELT pool (last 6 h), the DOC API only when the pool has nothing', async () => {
  const carrier = require(path.join(FN, 'proxy-carrier-outages.js'));
  const store = memStore();
  await store.setJSON('pool', { v: 1, updated: new Date().toISOString(), stamps: [], recs: [
    { t: 'Verizon outage leaves customers in Atlanta with no service', u: 'https://www.ajc.com/x', d: 'ajc.com', s: stampAgo(1), c: 'outage' },
    { t: 'AT&T outage reported in Dallas last week', u: 'https://example.com/y', d: 'example.com', s: stampAgo(9), c: 'outage' }
  ] });
  blobstore._setModule({ getStore: (n) => (n === 'gdelt-gkg' ? store : null) });
  const realFetch = globalThis.fetch; const hits = [];
  globalThis.fetch = async (u) => { hits.push(String(u)); return { ok: false, status: 500, text: async () => '' }; };
  try {
    const r = await carrier.inner({ queryStringParameters: {} });
    assert.equal(r.headers['X-Source-Tier'], 'gdelt-pool');
    const list = JSON.parse(r.body);
    assert.equal(list.length, 1);
    assert.equal(list[0].carrier, 'Verizon');
    assert.deepEqual(list[0].lat, 33.75);
    assert.equal(hits.length, 0, 'the pool answered, so no network call');
  } finally { globalThis.fetch = realFetch; blobstore._setModule(null); }
});

// ── 7. versions ────────────────────────────────────────────────────────────
test('versions: SW bdoc-v202 (v201 kept as prev), modules stay p212, pill and changelog p213', () => {
  assert.match(SW, /^(?:\/\/ \(prev\) )?const SW_VERSION = 'bdoc-v202';/m);  // p214: kept as prev
  assert.match(SW, /^\/\/ \(prev\) const SW_VERSION = 'bdoc-v201';/m);
  assert.match(HTML, /_version: 'p2(?:1[2-9]|[2-9]\d)',/, 'no js/modules change in p213');  // p228: or later
  assert.match(HTML, /BUILD p2(?:1[3-9]|[2-9]\d|[3-9]\d)\b/);  // p214: or later
  const start = HTML.indexOf("{ver:'p213 ");
  assert.ok(start > 0, 'no p213 changelog entry');
  const entry = HTML.slice(start, HTML.indexOf(']}', start));
  assert.ok(!entry.includes('\\'), 'changelog entry has a backslash');
});

test('p255: a failed read of the store never replaces the kept stories with the last 15 minutes', async () => {
  const m = await loadMjs('gdelt-gkg-tick.mjs');
  for (const bad of ['pool', 'cyber']) {
    const writes = [];
    const store = { async get(k) { if (k === bad) throw new Error('blobs down'); return null; }, async setJSON(k) { writes.push(k); } };
    const r = await m.tick({ store, healthStore: null, fetchImpl: async () => ({ status: 404 }), now: NOW });
    assert.match(r.skipped, /store not readable/);
    assert.deepEqual(writes, [], bad);
  }
});
