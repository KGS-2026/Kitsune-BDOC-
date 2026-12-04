// p227: feed health stops crying wolf. p212 put most proxies behind a sign-in and p206c
// starts every visit with no layers on, so a healthy source can simply not be ASKED for a
// day. The old grade() called that DOWN (age > 8× interval); on 2026-12-02 the panel
// showed 18 "down" feeds that were all fine. Now: DOWN = the last pull failed;
// IDLE = nobody has pulled it lately, the last pull was fine.
// node --test tests/release-p227.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'netlify', 'functions');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const HTML = read('index.html');
const SW = read('service-worker.js');
const health = require(path.join(FN, '_lib', 'feed-health.js'));

const NOW = Date.parse('2026-12-02T19:00:00Z');
const MIN = 60e3, HOUR = 3600e3;
const iso = (ms) => new Date(NOW - ms).toISOString();

async function loadMjs(file, getStore = () => null) {
  let src = fs.readFileSync(path.join(FN, file), 'utf8');
  src = src.replace(/import \{ getStore \} from '@netlify\/blobs';/, 'const getStore = globalThis.__p227GetStore;');
  src = src.replace(/from '\.\/(_lib\/[^']+)'/g, (m, p) => "from '" + pathToFileURL(path.join(FN, p)).href + "'");
  globalThis.__p227GetStore = getStore;
  return import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));
}

function memStore() {
  const m = new Map();
  return {
    get: async (k) => (m.has(k) ? JSON.parse(m.get(k)) : null),
    setJSON: async (k, v) => { m.set(k, JSON.stringify(v)); },
    list: async () => ({ blobs: [...m.keys()].map(key => ({ key })) })
  };
}

// ── 1. grade: idle vs down vs stale vs unknown ──────────────────────────────
test('grade: age with no failed pull is IDLE, a failed pull is DOWN', () => {
  // proxy-adsb every=5 min. Last good pull 24 h ago, never failed since: IDLE, not down.
  const idle = health.grade({ id: 'fn:proxy-adsb', lastOk: iso(24 * HOUR), lastTry: iso(24 * HOUR), okCount: 30 }, NOW);
  assert.equal(idle.status, 'idle');
  assert.equal(idle.lastErr, null, 'an idle row shows no error');
  assert.equal(idle.tryAgeMin, 1440);
  // The same row with a later failed pull is DOWN and names the error.
  const down = health.grade({ id: 'fn:proxy-adsb', lastOk: iso(24 * HOUR), lastTry: iso(10 * MIN), lastFail: iso(10 * MIN), lastErr: 'HTTP 429' }, NOW);
  assert.equal(down.status, 'down');
  assert.equal(down.lastErr, 'HTTP 429');
  // A recent good pull is OK; ok but aging toward 3x with calls still coming is STALE.
  assert.equal(health.grade({ id: 'fn:proxy-adsb', lastOk: iso(2 * MIN), lastTry: iso(2 * MIN) }, NOW).status, 'ok');
  assert.equal(health.grade({ id: 'fn:proxy-adsb', lastOk: iso(20 * MIN), lastTry: iso(20 * MIN) }, NOW).status, 'stale');
  // Never asked since deploy: unknown.
  assert.equal(health.grade({ id: 'fn:proxy-adsb' }, NOW).status, 'unknown');
  // A row that only ever failed is DOWN (e.g. FlightRadar24 with no subscription).
  assert.equal(health.grade({ id: 'fn:proxy-flightradar24', lastTry: iso(2 * HOUR), lastFail: iso(2 * HOUR), lastErr: 'HTTP 402' }, NOW).status, 'down');
  // Unknown-source rows keep a label and default interval.
  assert.equal(health.grade({ id: 'fn:proxy-whatever', lastOk: iso(20 * HOUR), lastTry: iso(20 * HOUR) }, NOW).status, 'idle');
});

// ── 2. the endpoint reports and sorts the new status ───────────────────────
test('feed-health endpoint: counts.idle, idle sorted between stale and unknown, ok last', async () => {
  const st = memStore();
  await st.setJSON('src/fn:proxy-adsb', { id: 'fn:proxy-adsb', lastOk: iso(24 * HOUR), lastTry: iso(24 * HOUR) });           // idle
  await st.setJSON('src/fn:proxy-firms', { id: 'fn:proxy-firms', lastOk: iso(4 * HOUR), lastTry: iso(4 * HOUR) });           // stale (every 60)
  await st.setJSON('src/fn:proxy-maritime', { id: 'fn:proxy-maritime', lastOk: iso(2 * MIN), lastTry: iso(2 * MIN) });       // ok
  await st.setJSON('src/cisa', { id: 'cisa', lastOk: iso(30 * MIN), lastTry: iso(30 * MIN) });                                 // ok (every 360)
  const m = await loadMjs('feed-health.mjs', () => st);
  const out = await m.report({ store: st, now: NOW });
  assert.ok(out.counts.idle >= 1, 'idle counted separately');
  assert.equal(out.sources.find(s => s.id === 'fn:proxy-adsb').status, 'idle');
  assert.ok(out.sources.find(s => s.id === 'fn:proxy-adsb').tryAgeMin != null, 'idle row says when it was last asked');
  const rank = { down: 0, stale: 1, idle: 2, unknown: 3, ok: 4 };
  const seq = out.sources.map(s => rank[s.status]);
  for (let i = 1; i < seq.length; i++) assert.ok(seq[i - 1] <= seq[i], 'worst first, idle between stale and unknown');
  assert.deepEqual(Object.keys(out.counts).sort(), ['down', 'idle', 'ok', 'stale', 'unknown']);
});

// ── 3. the client panel shows idle without raising the alarm ───────────────
test('FEEDS panel: idle counted and worded, strip level and row dot styled', () => {
  const js = read('js/bdoc-feed-health.js');
  const css = read('css/bdoc-feed-health.css');
  assert.ok(js.includes("if (c.idle) parts.push(c.idle + ' idle')"), 'strip summary counts idle');
  assert.ok(js.includes("if (c.idle) return 'idle';"), 'strip level knows idle');
  assert.ok(js.includes("' · last asked ' + ago(s.tryAgeMin) + ', no errors'"), 'idle row says when it was last asked');
  assert.ok(css.includes('.fdh-row[data-status="idle"] .fdh-dot'), 'idle row dot styled');
  assert.ok(css.includes('.fdh[data-level="idle"] .fdh-strip .fdh-dot'), 'idle strip dot styled');
  assert.ok(!/data-status="idle"[^}]*ff5c5c/.test(css), 'idle is not red');
});

// ── 4. pins: version bump everywhere a p227 asset is referenced ───────────
test('p227 pins: ?v=p227 in the page and the precache, BUILD pill p227, SW v212', () => {
  assert.ok(HTML.includes('<script defer src="js/bdoc-feed-health.js?v=p227"></script>'));
  assert.ok(HTML.includes('<link rel="stylesheet" href="css/bdoc-feed-health.css?v=p227">'));
  assert.ok(SW.includes("'/js/bdoc-feed-health.js?v=p227',"));
  assert.ok(SW.includes("'/css/bdoc-feed-health.css?v=p227',"));
  assert.match(HTML, />BUILD p2(?:2[7-9]|[3-9]\d)<\/span>/);  // p228: or later
  assert.match(SW, /SW_VERSION = 'bdoc-v212'/);
  assert.match(HTML, /p227 \(2026-12-02\) — FEED HEALTH STOPS CRYING WOLF/);
  // The whole suite must not still pin the old cache tag for these files.
  assert.ok(!HTML.includes('bdoc-feed-health.js?v=p213'));
  assert.ok(!SW.includes('bdoc-feed-health.js?v=p213'));
});
