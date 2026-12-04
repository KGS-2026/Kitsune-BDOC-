// p228 blue-team pass: per-IP rate limits on every non-proxy function (item 8), Stripe webhook
// signature / replay / idempotency (item 10), promo-code caps, expiry and redemption log (item 11).
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'netlify', 'functions');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const rl = require('../netlify/functions/_lib/ratelimit');
const promo = require('../netlify/functions/_lib/promo');

// ── item 8 ──────────────────────────────────────────────────────────────────

test('limiter: Nth+1 call in the window is refused, a new window starts fresh, IPs are separate', () => {
  const t = 1e12;
  for (let i = 0; i < 10; i++) assert.equal(rl.hit('k:1.1.1.1', 10, 60, t).limited, false);
  const r = rl.hit('k:1.1.1.1', 10, 60, t);
  assert.equal(r.limited, true);
  assert.ok(r.retryAfter >= 1 && r.retryAfter <= 60);
  assert.equal(rl.hit('k:2.2.2.2', 10, 60, t).limited, false);
  assert.equal(rl.hit('k:1.1.1.1', 10, 60, t + 61000).limited, false);
});

test('limiter: only the Netlify edge IP header counts; x-forwarded-for cannot rotate the key', () => {
  assert.equal(rl.ipFrom({ 'X-Forwarded-For': '9.9.9.9' }), '');
  assert.equal(rl.ipFrom({ 'x-nf-client-connection-ip': '3.3.3.3', 'x-forwarded-for': '9.9.9.9' }), '3.3.3.3');
  const h = new Map([['x-nf-client-connection-ip', '4.4.4.4']]);
  assert.equal(rl.ipFrom({ forEach: f => h.forEach(f), get: k => h.get(k) }), '4.4.4.4');
});

test('limiter: the 11th checkout call from one IP in a minute gets 429 before any work', async () => {
  rl._buckets.clear();
  const ev = { httpMethod: 'POST', headers: { 'x-nf-client-connection-ip': '5.5.5.5' }, body: '{}' };
  for (let i = 0; i < 10; i++) assert.equal(rl.check(ev, 'stripe-checkout', 'payment'), null);
  const r = rl.check(ev, 'stripe-checkout', 'payment');
  assert.equal(r.statusCode, 429);
  assert.ok(r.headers['Retry-After']);
  assert.equal(rl.check({ headers: {} }, 'stripe-checkout', 'payment'), null, 'no edge IP (tests, netlify dev): not limited');
});

test('limiter: v2 functions get a real 429 Response', async () => {
  rl._buckets.clear();
  const req = new Request('https://x.test/', { headers: { 'x-nf-client-connection-ip': '6.6.6.6' } });
  for (let i = 0; i < 60; i++) assert.equal(rl.checkRequest(req, 'wire', 'data'), null);
  const r = rl.checkRequest(req, 'wire', 'data');
  assert.equal(r.status, 429);
  assert.deepEqual(await r.json(), { error: 'rate limit' });
});

// Every HTTP function either goes through guard.wrap (which limits) or calls the p228 limiter,
// except the decoy (canary) and scheduled-only ticks. A new function must pick one.
test('every non-scheduled function is rate limited', () => {
  const skip = new Set(['_snapshot.js', '_supabase.js', 'canary.mjs', 'csp-report.js']);
  const missing = [];
  for (const f of fs.readdirSync(FN)) {
    if (!/\.(m?js)$/.test(f) || skip.has(f)) continue;
    const s = fs.readFileSync(path.join(FN, f), 'utf8');
    if (/export const config = \{ schedule:/.test(s)) continue;
    if (/\bwrap\(\{/.test(s) || /_lib\/ratelimit/.test(s)) continue;
    missing.push(f);
  }
  assert.deepEqual(missing, []);
  assert.match(read('netlify/functions/csp-report.js'), /rate/i, 'csp-report keeps its own limiter');
});

test('Stripe- and auth-facing functions use the tight limits', () => {
  const kind = f => (/rl\.check(?:Request)?\([^,]+, '[^']+', '(\w+)'\)/.exec(read('netlify/functions/' + f)) || [])[1];
  assert.equal(kind('stripe-checkout.js'), 'payment');
  assert.equal(kind('stripe-portal.js'), 'payment');
  assert.equal(kind('admin-user.js'), 'auth');
  assert.equal(kind('export-contacts.js'), 'auth');
  assert.equal(kind('ais-ingest.js'), 'ingest');
  assert.deepEqual(rl.LIMITS.payment, [10, 60]);
  assert.deepEqual(rl.LIMITS.data, [60, 60]);
});

// ── item 10: the webhook, run for real with a fake Stripe and a fake Supabase ────────────

const SECRET = 'whsec_test_p228';
function sign(payload, t) {
  const ts = t || Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', SECRET).update(`${ts}.${payload}`).digest('hex');
  return `t=${ts},v1=${sig}`;
}
function fakeDb() {
  const db = { profiles: [{ id: 'u1', tier: 'recon', stripe_subscription_id: null }], audit_log: [], promo_redemptions: [], updates: 0 };
  const q = (table) => {
    const st = { table, filters: [], patch: null, op: 'select' };
    const api = {
      select() { return api; },
      eq(col, val) { st.filters.push([col, val]); return api; },
      limit() { return api; },
      update(p) { st.op = 'update'; st.patch = p; return api; },
      insert(row) {
        if (table === 'promo_redemptions' && db.promo_redemptions.some(r => r.checkout_session === row.checkout_session)) return Promise.resolve({ error: { message: 'duplicate key value violates unique constraint' } });
        db[table].push(row); return Promise.resolve({ error: null });
      },
      then(res, rej) {
        const match = r => st.filters.every(([c, v]) => c === 'metadata->>eventId' ? (r.metadata && r.metadata.eventId) === v : r[c] === v);
        let rows = db[table].filter(match);
        if (st.op === 'update') { rows.forEach(r => Object.assign(r, st.patch)); db.updates++; }
        return Promise.resolve({ data: rows.map(r => ({ ...r })), error: null }).then(res, rej);
      }
    };
    return api;
  };
  return { db, client: { from: q } };
}
function loadWebhook({ subStatus = 'active', db }) {
  const realStripe = require('stripe')('sk_test_x');
  const fakeStripe = {
    webhooks: realStripe.webhooks,   // the real signature check
    subscriptions: { retrieve: async id => ({ id, status: subStatus, items: { data: [{ price: { id: 'price_op_m' } }] } }) },
    promotionCodes: { retrieve: async id => ({ id, code: 'VETERAN50', coupon: { id: 'cpn_mil' } }) },
  };
  const env = { STRIPE_WEBHOOK_SECRET: SECRET, STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_PRICE_OPERATOR_MONTHLY: 'price_op_m' };
  const saved = {}; for (const k of Object.keys(env)) { saved[k] = process.env[k]; process.env[k] = env[k]; }
  const orig = Module._load;
  Module._load = function (req, parent, ...rest) {
    if (req === 'stripe') return () => fakeStripe;
    if (/(^|\/)_supabase$/.test(req)) return { adminClient: () => db.client, configReport: () => ({}) };
    return orig.call(this, req, parent, ...rest);
  };
  const file = path.join(FN, 'stripe-webhook.js');
  delete require.cache[require.resolve(file)];
  let mod; try { mod = require(file); } finally { Module._load = orig; }
  return { handler: mod.handler, restore: () => { for (const k of Object.keys(env)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } } };
}
const quiet = fn => async (...a) => { const o = [console.log, console.warn, console.error]; console.log = console.warn = console.error = () => {}; try { return await fn(...a); } finally { [console.log, console.warn, console.error] = o; } };
const checkoutEvent = (id, extra) => JSON.stringify({ id, type: 'checkout.session.completed', data: { object: Object.assign({ id: 'cs_1', mode: 'subscription', subscription: 'sub_1', customer: 'cus_1', metadata: { userId: 'u1' } }, extra || {}) } });
const deliver = (h, body, sig) => h({ httpMethod: 'POST', headers: { 'stripe-signature': sig === undefined ? sign(body) : sig }, body, isBase64Encoded: false });

test('webhook: no signature, a forged signature, or a replay older than 5 minutes → 400, no write', quiet(async () => {
  const D = fakeDb(); const W = loadWebhook({ db: D });
  try {
    const body = checkoutEvent('evt_a');
    assert.equal((await deliver(W.handler, body, '')).statusCode, 400);
    assert.equal((await deliver(W.handler, body, 't=1,v1=deadbeef')).statusCode, 400);
    const old = Math.floor(Date.now() / 1000) - 301;
    const r = await deliver(W.handler, body, sign(body, old));
    assert.equal(r.statusCode, 400);
    assert.doesNotMatch(r.body, /tolerance|timestamp/i, 'no library detail leaks back');
    assert.equal(D.db.profiles[0].tier, 'recon');
    assert.equal(D.db.updates, 0);
    // inside the window it goes through
    assert.equal((await deliver(W.handler, body, sign(body, Math.floor(Date.now() / 1000) - 200))).statusCode, 200);
    assert.equal(D.db.profiles[0].tier, 'operator');
  } finally { W.restore(); }
}));

test('webhook: the same checkout.session.completed delivered twice writes once', quiet(async () => {
  const D = fakeDb(); const W = loadWebhook({ db: D });
  try {
    const body = checkoutEvent('evt_dup', { discounts: [{ promotion_code: 'promo_new', coupon: 'cpn_mil' }], total_details: { amount_discount: 500 } });
    assert.equal((await deliver(W.handler, body)).statusCode, 200);
    assert.equal((await deliver(W.handler, body)).statusCode, 200);
    assert.equal(D.db.updates, 1, 'second delivery is acknowledged without a profile write');
    assert.equal(D.db.audit_log.filter(a => a.action === 'subscription_created').length, 1);
    assert.equal(D.db.promo_redemptions.length, 1);
    const p = D.db.promo_redemptions[0];
    assert.equal(p.code, 'VETERAN50'); assert.equal(p.checkout_session, 'cs_1'); assert.equal(p.amount_discount, 500); assert.equal(p.user_id, 'u1');
  } finally { W.restore(); }
}));

test('webhook: a late copy for a subscription that has since been cancelled does not re-grant', quiet(async () => {
  const D = fakeDb(); const W = loadWebhook({ subStatus: 'canceled', db: D });
  try {
    assert.equal((await deliver(W.handler, checkoutEvent('evt_late'))).statusCode, 200);
    assert.equal(D.db.profiles[0].tier, 'recon');
    assert.equal(D.db.updates, 0);
  } finally { W.restore(); }
}));

test('webhook source: tolerance is explicit 300 s and a missing header is refused', () => {
  const s = read('netlify/functions/stripe-webhook.js');
  assert.match(s, /const SIGNATURE_TOLERANCE_SEC = 300;/);
  assert.match(s, /process\.env\.STRIPE_WEBHOOK_SECRET,\s*SIGNATURE_TOLERANCE_SEC\s*\)/);
  assert.match(s, /if \(!sig\) throw/);
});

// ── item 11 ─────────────────────────────────────────────────────────────────

test('promo constants: four codes kept, 200 per code, expiry 2027-03-01', () => {
  assert.deepEqual([...promo.PROMO_CODES], ['MILITARY50', 'VETERAN50', 'GWOT50', 'YUT50']);
  assert.equal(promo.MAX_REDEMPTIONS, 200);
  assert.equal(promo.EXPIRES_AT, '2027-03-01T00:00:00Z');
  assert.equal(promo.normalize('yut/50'), 'YUT50');
  assert.equal(promo.expired(Date.parse('2027-02-28T23:59:59Z')), false);
  assert.equal(promo.expired(Date.parse('2027-03-01T00:00:00Z')), true);
});

test('promo gate: expired or at cap → not pre-applied; log unreachable → still applied', async () => {
  const fetchCount = n => async () => ({ ok: true, status: 206, headers: { get: () => `0-0/${n}` } });
  const o = { base: 'https://sb.test', serviceKey: 'k' };
  assert.equal((await promo.mayApply('VETERAN50', { ...o, fetchImpl: fetchCount(199) })).ok, true);
  const cap = await promo.mayApply('VETERAN50', { ...o, fetchImpl: fetchCount(200) });
  assert.equal(cap.ok, false); assert.match(cap.reason, /cap/);
  assert.equal((await promo.mayApply('VETERAN50', { ...o, now: Date.parse('2027-03-02T00:00:00Z'), fetchImpl: fetchCount(0) })).ok, false);
  assert.equal((await promo.mayApply('VETERAN50', { ...o, fetchImpl: async () => { throw new Error('down'); } })).ok, true);
  assert.equal((await promo.mayApply('FREE100', o)).ok, false);
});

test('checkout reads the list from _lib/promo.js and asks the gate before applying', () => {
  const s = read('netlify/functions/stripe-checkout.js');
  assert.match(s, /const PROMO_WHITELIST = promo\.PROMO_CODES;/);
  assert.match(s, /await promo\.mayApply\(normalizedPromo/);
  assert.match(s, /if \(promoGate\.ok\) \{/);
});

test('migration 005: redemption log is service-role only and one row per checkout session', () => {
  const m = read('supabase/migrations/005_promo_redemptions.sql');
  assert.match(m, /checkout_session text\s+not null unique/);
  assert.match(m, /enable row level security/);
  assert.match(m, /revoke all on public\.promo_redemptions from anon, authenticated/);
  assert.doesNotMatch(m, /create policy/i);
});

// ── item 16 ─────────────────────────────────────────────────────────────────
// Paid layers try their guarded proxy first and used to fall back to the public source on any
// non-OK answer. Since p212 the guard answers 401/402 to people without the plan, so the
// fallback handed them the paid layer anyway. A guard refusal now ends the chain.

test('paid-layer fallbacks stop on a guard refusal; upstream errors still fall back', () => {
  const html = read('index.html');
  const src = html.split('\n').find(l => l.startsWith('function _bdocGuardDenied('));
  assert.ok(src, 'helper present');
  const denied = new Function(src + '\nreturn _bdocGuardDenied;')();
  const resp = (status, guard) => ({ status, ok: status < 300, headers: { get: k => (k === 'X-BDOC-Guard' ? guard : null) } });
  for (const s of [401, 402, 403, 429]) assert.equal(denied(resp(s, 'x')), true, 'refusal ' + s);
  assert.equal(denied(resp(502, 'deny')), false, 'upstream error still falls back');
  assert.equal(denied(resp(401, null)), false, 'a 401 from elsewhere is not a guard refusal');
  assert.equal(denied(null), false);

  const lines = html.split('\n');
  const after = (marker, n) => { const i = lines.findIndex(l => l.includes(marker)); assert.ok(i > -1, marker); return lines.slice(i, i + n).join('\n'); };
  const paid = {
    hurricanes: after("proxy-weather?type=hurricanes", 2),
    lightning: after("proxy-weather?type=lightning", 3),
    vessels: after("proxy-maritime?type=vessels", 2),
    vesselLocations: after("proxy-maritime?type=locations", 2),
  };
  for (const [k, v] of Object.entries(paid)) assert.match(v, /!_bdocGuardDenied\(r\)/, k);
  const overpass = lines.filter(l => /res=await fetch\('https:\/\/overpass/.test(l));
  assert.equal(overpass.length, 4, 'deflock + cell towers, two mirrors each');
  for (const l of overpass) assert.match(l, /if\(!res\|\|\(!res\.ok&&!_bdocGuardDenied\(res\)\)\)/);
  // no other proxy-then-public chain is left without the check (alerts is a free layer)
  const leftovers = lines.filter(l => /if\(!r\w*\|\|!r\w*\.ok\)\{\w+=await fetch\(['`]https:/.test(l));
  assert.deepEqual(leftovers.map(l => /https:\/\/[^/]+/.exec(l)[0]), ['https://api.weather.gov']);
});

// ── item 12 ─────────────────────────────────────────────────────────────────
test('CAPTCHA: off with no site key, every Supabase auth call carries the token when on', async () => {
  const cfg = require('../netlify/functions/config.js');
  delete process.env.TURNSTILE_SITE_KEY;
  const r = await cfg.handler({ headers: {} });
  assert.equal(JSON.parse(r.body).turnstile_site_key, '');
  const auth = read('js/auth.js'), wire = read('js/bdoc-wire.js');
  assert.match(auth, /signInWithPassword\(\{email,password:pass,options:captchaToken\?\{captchaToken\}:undefined\}\)/);
  assert.match(auth, /options:\{captchaToken,data:/);
  assert.match(auth, /redirectTo:window\.location\.origin\+'\/\?type=recovery',captchaToken/);
  assert.match(auth, /If an account exists for that email, a reset link is on its way\./);
  assert.match(wire, /signInWithPassword\(\{ email: em, password: pass\.value, options: captchaToken \? \{ captchaToken \} : undefined \}\)/);
  for (const page of ['index.html', 'wire.html']) assert.match(read(page), /<script[^>]*src="\/?js\/bdoc-captcha\.js\?v=p228"><\/script>/, page);
  const csp = /Content-Security-Policy-Report-Only = "([^"]+)"/.exec(read('netlify.toml'))[1];
  assert.match(csp, /script-src[^;]*https:\/\/challenges\.cloudflare\.com/);
  assert.match(csp, /frame-src[^;]*https:\/\/challenges\.cloudflare\.com/);
  // no key → token() resolves '' without touching the network
  const vm = require('vm'); const ctx = { window: {}, document: {} }; vm.runInNewContext(read('js/bdoc-captcha.js'), ctx);
  assert.equal(await ctx.window.BDOCCaptcha.token(''), '');
});
