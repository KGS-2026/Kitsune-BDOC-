// p225: which link brought each signup and payer.
//   js/bdoc-attribution.js keeps the utm_* tags (first and last tagged link) in localStorage;
//   js/auth.js sends them with email sign-up (user_metadata), once for a new Google account,
//   and with checkout; stripe-checkout keeps only known keys and writes them into the
//   session and subscription metadata; Plausible gets Signup and Checkout Complete.
// node --test tests/release-p225.test.js
// No network: Stripe, Supabase and fetch are stubs.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');

process.env.BDOC_ALLOWED_ORIGINS = 'https://kgsbdoc.netlify.app';

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'netlify', 'functions');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const HTML = read('index.html');
const SW = read('service-worker.js');
const AUTH = read('js/auth.js');
const ATTR = read('js/bdoc-attribution.js');
const PRICING = read('pricing.html');
const VETS = read('vets.html');
const PRIVACY = read('privacy.html');
const REPORT = require(path.join(ROOT, 'tools', 'attribution', 'report.js'));

function memStore(init) {
  const m = new Map(Object.entries(init || {}));
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), _m: m };
}

function runAttr(search, ls) {
  const sb = { localStorage: ls, location: { search }, URLSearchParams, Date, JSON, String, console };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(ATTR, sb);
  return sb.BDOC_Attribution;
}

// ── 1. the browser side ─────────────────────────────────────────────────────
test('attribution: a tagged visit is kept as first and last; values are cleaned', () => {
  const ls = memStore();
  const A = runAttr('?utm_source=YouTube&utm_medium=video&utm_campaign=dec26-demo-a&utm_content=yt-description&x=1', ls);
  const f = A.flat();
  assert.equal(f.utm_source, 'youtube');
  assert.equal(f.utm_campaign, 'dec26-demo-a');
  assert.equal(f.utm_content, 'yt-description');
  assert.equal(f.first_utm_campaign, 'dec26-demo-a');
  assert.match(f.first_seen, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(!('x' in f));
  assert.equal(A.has(), true);
  const junk = runAttr('?utm_source=%3Cscript%3Ealert(1)%3C%2Fscript%3E&utm_campaign=' + 'a'.repeat(200), memStore()).flat();
  assert.equal(junk.utm_source, 'scriptalert1script');
  assert.equal(junk.utm_campaign.length, 64);
});

test('attribution: a later tagged visit replaces last but never first; an untagged visit changes nothing', () => {
  const ls = memStore();
  runAttr('?utm_source=youtube&utm_campaign=dec26-demo-a&utm_content=yt-description', ls);
  const before = ls.getItem('bdoc_attr_v1');
  runAttr('?foo=bar', ls);
  assert.equal(ls.getItem('bdoc_attr_v1'), before, 'untagged visit leaves the record alone');
  const f = runAttr('?utm_source=discord&utm_campaign=dec26-demo-b&utm_content=mtnmesh-discord', ls).flat();
  assert.equal(f.utm_campaign, 'dec26-demo-b');
  assert.equal(f.utm_content, 'mtnmesh-discord');
  assert.equal(f.first_utm_campaign, 'dec26-demo-a');
  assert.equal(f.first_utm_content, 'yt-description');
});

test('attribution: an expired record is dropped; no localStorage means no crash and no tags', () => {
  const ls = memStore({ bdoc_attr_v1: JSON.stringify({ first: { utm_source: 'old' }, last: { utm_source: 'old' }, exp: Date.now() - 1 }) });
  const A = runAttr('', ls);
  assert.deepEqual(A.flat(), {});
  assert.equal(ls.getItem('bdoc_attr_v1'), null);
  const sb = { location: { search: '?utm_source=x' }, URLSearchParams, console };
  Object.defineProperty(sb, 'localStorage', { get() { throw new Error('blocked'); } });
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(ATTR, sb);
  assert.deepEqual(sb.BDOC_Attribution.flat(), {});
});

test('attribution: the file only reads the address bar and localStorage (no network, no URL rewrite)', () => {
  for (const bad of [/fetch\(/, /XMLHttpRequest/, /sendBeacon/, /replaceState/, /pushState/, /document\.cookie/]) assert.ok(!bad.test(ATTR), String(bad));
});

// ── 2. the pages ────────────────────────────────────────────────────────────
test('pages: index loads attribution right after Plausible and before auth.js; /pricing and /vets load it too', () => {
  const p = HTML.indexOf('plausible.init()'), a = HTML.indexOf('<script src="js/bdoc-attribution.js?v=p225"></script>'), au = HTML.search(/<script[^>]*src="js\/auth\.js\?v=p2(?:2[5-9]|[3-9]\d)"><\/script>/);  // p228: or later
  assert.ok(p > 0 && a > p && au > a, 'order: plausible, attribution, auth');
  assert.ok(a < HTML.indexOf('</head>'), 'in <head>');
  for (const page of [PRICING, VETS]) {
    const pp = page.indexOf('plausible.io/js/'), pa = page.indexOf('<script src="/js/bdoc-attribution.js?v=p225"></script>');
    assert.ok(pp > 0 && pa > pp && pa < page.indexOf('</head>'));
  }
  assert.ok(SW.includes("'/js/bdoc-attribution.js?v=p225',"));
  assert.match(SW, /'\/js\/auth\.js\?v=p2(?:2[5-9]|[3-9]\d)',/);  // p228: or later
  assert.match(PRIVACY, /Campaign tags/);
  assert.match(PRIVACY, /Last updated: November 30, 2026/);
});

test('versions: SW bdoc-v210 with v209 kept as prev, pill p225, changelog p225 first', () => {
  assert.equal((SW.match(/^const SW_VERSION = /gm) || []).length, 1);
  // p226: later releases move these on; v210 stays as p225's line (or its (prev) line), the pill p225 or later
  assert.match(SW, /^(?:\/\/ \(prev\) )?const SW_VERSION = 'bdoc-v210';  \/\/ p225:[^\n]*\n\/\/ \(prev\) const SW_VERSION = 'bdoc-v209';  \/\/ p221-p224:/m);
  assert.match(HTML, /id="bdocBuildPill"[^>]*>BUILD p2(?:2[5-9]|[3-9]\d)<\/span>/);
  const c25 = HTML.indexOf("{ver:'p225 (2026-11-30) — "), c24 = HTML.indexOf("{ver:'p224 ");
  assert.ok(c25 > 0 && c25 < c24, 'p225 entry first');
  const entry = HTML.slice(c25, HTML.indexOf(']}', c25));
  const items = entry.split('\n').slice(1).filter(l => l.startsWith("    '"));
  assert.ok(items.length >= 3 && items.length <= 9);
  for (const it of items) assert.match(it.trim(), /^'[^'\\]+',?$/);
});

// ── 3. js/auth.js ───────────────────────────────────────────────────────────
function authSandbox({ attr = { utm_source: 'youtube', utm_campaign: 'dec26-demo-a', utm_content: 'yt-description' }, ls = memStore() } = {}) {
  const events = [];
  const els = {};
  const el = id => (els[id] = els[id] || { id, value: '', checked: false, style: {}, textContent: '', disabled: false });
  const sb = {
    console: { warn() {}, info() {}, error() {}, log() {} },
    localStorage: ls, sessionStorage: memStore(),
    location: { hostname: 'kgsbdoc.netlify.app', search: '', pathname: '/', origin: 'https://kgsbdoc.netlify.app', href: 'https://kgsbdoc.netlify.app/' },
    history: { replaceState() {} },
    document: { getElementById: el, querySelectorAll: () => [] },
    plausible: (n, o) => events.push([n, o]),
    setTimeout: (f) => f(), clearTimeout() {},
    AbortSignal: { timeout: () => undefined },
    URLSearchParams, Date, JSON, Object, Promise, Math,
  };
  sb.window = sb;
  sb.BDOC_Attribution = { flat: () => ({ ...attr }), has: () => Object.keys(attr).length > 0 };
  vm.createContext(sb);
  vm.runInContext(AUTH, sb);
  return { sb, events, el, ls };
}

test('auth: email sign-up sends the link tags in user_metadata next to phone and consent, and counts a Signup', async () => {
  const { sb, events, el } = authSandbox();
  const A = sb.BDOC_Auth;
  let args = null;
  A.client = { auth: { signUp: async a => { args = a; return { data: { user: { id: 'u1' } }, error: null }; } } };
  A.mode = 'signup';
  el('authEmail').value = 'new@example.test';
  el('authPass').value = 'longpassword1';
  el('authPhone').value = ' 555 ';
  el('authConsent').checked = true;
  await A.doAuth();
  assert.ok(args, 'signUp called');
  const d = args.options.data;
  assert.equal(d.utm_campaign, 'dec26-demo-a');
  assert.equal(d.utm_content, 'yt-description');
  assert.equal(d.phone, '555');
  assert.equal(d.marketing_consent, true);
  assert.ok(events.some(([n, o]) => n === 'Signup' && o.props.method === 'email'));
});

test('auth: a new Google account gets the tags once; an old account or one already tagged does not', async () => {
  const calls = [];
  const client = { auth: { updateUser: async a => { calls.push(a); return { error: null }; } } };
  {
    const { sb, events } = authSandbox();
    const A = sb.BDOC_Auth;
    A.client = client;
    A.user = { id: 'g1', created_at: new Date(Date.now() - 5 * 60e3).toISOString(), app_metadata: { provider: 'google' }, user_metadata: {} };
    await A._recordSignupAttribution();
    await A._recordSignupAttribution();
    assert.equal(calls.length, 1, 'once');
    assert.equal(calls[0].data.utm_campaign, 'dec26-demo-a');
    assert.equal(events.filter(([n]) => n === 'Signup').length, 1);
    assert.equal(events[0][1].props.method, 'google');
  }
  calls.length = 0;
  {
    const { sb, events } = authSandbox();
    const A = sb.BDOC_Auth;
    A.client = client;
    A.user = { id: 'old', created_at: new Date(Date.now() - 3 * 864e5).toISOString(), app_metadata: { provider: 'google' }, user_metadata: {} };
    await A._recordSignupAttribution();
    assert.equal(calls.length, 0, 'a returning user is not a new signup from this link');
    assert.equal(events.length, 0);
  }
  {
    const { sb } = authSandbox();
    const A = sb.BDOC_Auth;
    A.client = client;
    A.user = { id: 'tagged', created_at: new Date().toISOString(), app_metadata: { provider: 'email' }, user_metadata: { utm_source: 'reddit' } };
    await A._recordSignupAttribution();
    assert.equal(calls.length, 0, 'tags from sign-up are not overwritten');
  }
  {
    const { sb } = authSandbox({ attr: {} });
    const A = sb.BDOC_Auth;
    A.client = client;
    A.user = { id: 'untagged', created_at: new Date().toISOString(), app_metadata: { provider: 'google' }, user_metadata: {} };
    await A._recordSignupAttribution();
    assert.equal(calls.length, 0, 'no tags, no write');
  }
});

test('auth: checkout sends the link tags; the Stripe return counts Checkout Complete before the query is cleared', async () => {
  const { sb } = authSandbox();
  const A = sb.BDOC_Auth;
  let sent = null;
  sb.fetch = async (url, opt) => { sent = { url, body: JSON.parse(opt.body) }; return { json: async () => ({ url: 'https://checkout.stripe.test/x' }) }; };
  A.user = { id: 'u1', email: 'b@example.test' };
  await A.subscribe('operator', false);
  assert.equal(sent.url, '/.netlify/functions/stripe-checkout');
  assert.equal(sent.body.tier, 'operator');
  assert.equal(sent.body.attribution.utm_campaign, 'dec26-demo-a');
  assert.equal(sb.location.href, 'https://checkout.stripe.test/x');
  const i = AUTH.indexOf("plausible('Checkout Complete')"), j = AUTH.indexOf("if(returningFromStripe){window.history.replaceState(");
  assert.ok(i > 0 && i < j);
});

// ── 4. stripe-checkout ──────────────────────────────────────────────────────
function loadCheckout() {
  const calls = { create: [] };
  const fakeStripe = {
    prices: { retrieve: async id => ({ id, active: true, type: 'recurring', recurring: { interval: 'month' } }) },
    promotionCodes: { list: async () => ({ data: [] }) },
    checkout: { sessions: { create: async cfg => { calls.create.push(cfg); return { id: 'cs_test', url: 'https://checkout.stripe.test/cs_test' }; } } },
  };
  process.env.STRIPE_PRICE_OPERATOR_MONTHLY = 'price_op_m';
  const origLoad = Module._load;
  Module._load = function (req, parent, ...rest) {
    if (req === 'stripe') return () => fakeStripe;
    if (/(^|\/)_supabase$/.test(req)) return { supabaseUrl: () => 'https://sb.test', anonKey: () => 'anon', serviceKey: () => '' };
    return origLoad.call(this, req, parent, ...rest);
  };
  const file = path.join(FN, 'stripe-checkout.js');
  delete require.cache[require.resolve(file)];
  let mod;
  try { mod = require(file); } finally { Module._load = origLoad; }
  return { mod, calls };
}

async function post(handler, body) {
  const origFetch = global.fetch;
  global.fetch = async () => ({ ok: true, json: async () => ({ id: 'user-1', email: 'buyer@example.test' }) });
  try {
    const r = await handler({ httpMethod: 'POST', headers: { Authorization: 'Bearer t', Origin: 'https://kgsbdoc.netlify.app' }, body: JSON.stringify(body) });
    return { status: r.statusCode, body: JSON.parse(r.body) };
  } finally { global.fetch = origFetch; }
}

test('stripe-checkout: known tags go into session and subscription metadata; userId stays the token\'s', async () => {
  const { mod, calls } = loadCheckout();
  const r = await post(mod.handler, { tier: 'operator', annual: false, attribution: {
    utm_source: 'youtube', utm_campaign: 'dec26-demo-a', utm_content: 'yt-description', first_utm_campaign: 'dec26-demo-a', first_seen: '2026-12-02',
    userId: 'someone-else', utm_term: '<b>x</b>', utm_medium: 'a'.repeat(65), extra: 'nope', __proto__: { utm_source: 'proto' } } });
  assert.equal(r.status, 200);
  const cfg = calls.create[0];
  for (const md of [cfg.metadata, cfg.subscription_data.metadata]) {
    assert.equal(md.userId, 'user-1');
    assert.equal(md.utm_source, 'youtube');
    assert.equal(md.utm_campaign, 'dec26-demo-a');
    assert.equal(md.utm_content, 'yt-description');
    assert.equal(md.first_utm_campaign, 'dec26-demo-a');
    assert.equal(md.first_seen, '2026-12-02');
    assert.ok(!('utm_term' in md) && !('utm_medium' in md) && !('extra' in md));
    assert.ok(Object.keys(md).length <= 13);
    for (const [k, v] of Object.entries(md)) { assert.ok(k.length <= 40); assert.ok(String(v).length <= 500); }
  }
});

test('stripe-checkout: no tags or a junk attribution value still opens Checkout with only userId', async () => {
  for (const attribution of [undefined, null, 'utm_source=x', ['a'], { utm_source: 7 }]) {
    const { mod, calls } = loadCheckout();
    const r = await post(mod.handler, { tier: 'operator', annual: false, attribution });
    assert.equal(r.status, 200, JSON.stringify(attribution));
    assert.deepEqual(calls.create[0].metadata, { userId: 'user-1' });
    assert.deepEqual(calls.create[0].subscription_data.metadata, { userId: 'user-1' });
  }
});

// ── 5. the payer report ─────────────────────────────────────────────────────
test('report: counts paid sessions by campaign and channel, latest or first link, untagged as (none)', () => {
  const S = [
    { id: 'cs_1', status: 'complete', payment_status: 'paid', amount_total: 999, currency: 'usd', metadata: { utm_campaign: 'dec26-demo-a', utm_content: 'yt-description', first_utm_campaign: 'dec26-wave1', first_utm_content: 'nga-overlanders-fb' } },
    { id: 'cs_2', status: 'complete', payment_status: 'paid', amount_total: 499, currency: 'usd', metadata: { utm_campaign: 'dec26-demo-a', utm_content: 'yt-description' } },
    { id: 'cs_3', status: 'complete', payment_status: 'unpaid', amount_total: 999, currency: 'usd', metadata: { utm_campaign: 'dec26-demo-b' } },
    { id: 'cs_4', status: 'complete', payment_status: 'paid', amount_total: 2999, currency: 'usd', metadata: { userId: 'x' } },
  ];
  const rows = REPORT.group(S);
  assert.deepEqual(rows.map(r => [r.campaign, r.content, r.checkouts, r.cents]), [['dec26-demo-a', 'yt-description', 2, 1498], ['(none)', '(none)', 1, 2999]]);
  const csv = REPORT.toCsv(rows);
  assert.equal(csv.split('\n')[0], 'utm_campaign,utm_content,checkouts,amount');
  assert.match(csv, /dec26-demo-a,yt-description,2,14\.98 USD/);
  const first = REPORT.group(S, { first: true });
  assert.ok(first.some(r => r.campaign === 'dec26-wave1' && r.content === 'nga-overlanders-fb' && r.checkouts === 1));
  assert.ok(!/email|customer_details|name/.test(csv));
});

test('report: pages through Stripe with starting_after and sends the key only as a Bearer header', async () => {
  const seen = [];
  const pages = [
    { data: [{ id: 'cs_a', status: 'complete', payment_status: 'paid', amount_total: 1, metadata: {} }], has_more: true },
    { data: [{ id: 'cs_b', status: 'complete', payment_status: 'paid', amount_total: 1, metadata: {} }], has_more: false },
  ];
  const fetchImpl = async (url, opt) => { seen.push({ url, auth: opt.headers.Authorization }); return { ok: true, json: async () => pages[seen.length - 1] }; };
  const all = await REPORT.fetchSessions({ key: 'rk_test_k', since: '2026-12-01', fetchImpl });
  assert.equal(all.length, 2);
  assert.match(seen[0].url, /status=complete/);
  assert.match(seen[0].url, /created%5Bgte%5D=1796083200/);
  assert.match(seen[1].url, /starting_after=cs_a/);
  assert.ok(seen.every(s => s.auth === 'Bearer rk_test_k' && !s.url.includes('rk_test_k')));
  assert.throws(() => REPORT.parseArgs(['--since', 'Dec 1']), /YYYY-MM-DD/);
});
