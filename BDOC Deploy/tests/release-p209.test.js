// p209 release: annual plans are back.
// p187 hid the three Annual buttons because the Stripe yearly prices had been created as
// ONE-TIME prices (P136, verified via launch-selftest), and auth.js forced every annual click
// to monthly. p209 puts the buttons back and moves the safety check to the server:
//  - the plans window shows ANNUAL — $99.99/yr, $299.99/yr and $4,999/yr under the monthly buttons
//  - auth.js no longer forces annual=false; it falls back to monthly only when stripe-checkout
//    answers {error:'annual_unavailable'}
//  - stripe-checkout reads STRIPE_PRICE_*_YEARLY, confirms the price is active recurring/year
//    before opening Checkout, and answers 409 annual_unavailable otherwise
//  - the military/veteran promo is attached to annual checkouts exactly as to monthly
//  - SW bdoc-v198 with v197 kept as a (prev) line; changelog entry and build pill p209
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path'), Module = require('module');

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'netlify', 'functions');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const HTML = read('index.html'), SW = read('service-worker.js'), AUTH = read('js/auth.js');
const WEBHOOK = read('netlify/functions/stripe-webhook.js');
const MODAL = (() => { const i = HTML.indexOf('<div class="mo-bg" id="moBg">'); return HTML.slice(i, HTML.indexOf('CONTINUE FREE', i)); })();

test('auth.js is served at ?v=p209 in the page and the precache (js/* is immutable for a year)', () => {
  // p211: auth.js moved on to a later ?v=; p209 or later in both places, and the same in each
  const av = (/<script[^>]*src="js\/auth\.js\?v=(p2(?:09|[1-9]\d))"><\/script>/.exec(HTML) || [])[1];
  assert.ok(av, 'auth.js ?v=p209 or later in the page');
  assert.ok(SW.includes(`'/js/auth.js?v=${av}',`));
  assert.ok(!HTML.includes('js/auth.js?v=p188') && !SW.includes("'/js/auth.js?v=p188',"));
});
test('SW bdoc-v198 for p209, with v197 kept as a (prev) line', () => {
  assert.match(SW, /^(?:\/\/ \(prev\) )?const SW_VERSION = 'bdoc-v198';  \/\/ p209:[^\n]*\n\/\/ \(prev\) const SW_VERSION = 'bdoc-v197';  \/\/ p208b:/m);
  assert.equal((SW.match(/^const SW_VERSION = /gm) || []).length, 1, 'one live SW_VERSION line');
});

test('plans window: one Annual button per paid plan, under the monthly button, at the right price', () => {
  const want = [['operator', '$99.99/yr'], ['analyst', '$299.99/yr'], ['enterprise', '$4,999/yr']];
  for (const [tier, price] of want) {
    const monthly = MODAL.indexOf(`BDOC_Auth.subscribe('${tier}')`);
    const annual = MODAL.indexOf(`BDOC_Auth.subscribe('${tier}',true)`);
    assert.ok(monthly > -1, tier + ' monthly button');
    assert.ok(annual > monthly, tier + ' annual button sits after (under) the monthly one');
    const btn = MODAL.slice(annual, MODAL.indexOf('</button>', annual));
    assert.ok(btn.includes('ANNUAL — ' + price), tier + ' annual label shows ' + price);
  }
  assert.equal((MODAL.match(/subscribe\('(?:operator|analyst|enterprise)',true\)/g) || []).length, 3, 'exactly three annual buttons');
  assert.ok(!MODAL.includes('Monthly · cancel anytime'), 'old monthly-only caption gone');
  assert.ok(MODAL.includes('50% OFF ALL TIERS'), 'veteran banner still there');
  assert.ok(MODAL.includes('id="bdocFounding"'), 'founding banner still there');
});

test('auth.js: no unconditional annual-to-monthly switch; falls back only on annual_unavailable', () => {
  assert.ok(!/if\(annual\)\{[^}]*annual=false;/.test(AUTH), 'the p187 forced fallback is still there');
  assert.match(AUTH, /data\.error==='annual_unavailable'/);
  assert.match(AUTH, /body:JSON\.stringify\(\{tier:tierName,annual:!!isAnnual,promoCode(?:,attribution:[^\n]*?)?\}\)/, 'annual flag and promo both sent');
});

test('webhook maps all three yearly price env vars to their tier (an annual buyer gets upgraded)', () => {
  for (const [env, tier] of [['OPERATOR', 'operator'], ['ANALYST', 'analyst'], ['ENTERPRISE', 'enterprise']]) {
    assert.ok(WEBHOOK.includes(`[process.env.STRIPE_PRICE_${env}_YEARLY,`) && new RegExp(`STRIPE_PRICE_${env}_YEARLY,\\s*'${tier}'`).test(WEBHOOK), env + ' yearly → ' + tier);
  }
});

test('changelog and build pill say p209', () => {
  assert.match(HTML, /\{ver:'p209 \(2026-11-27\) — ANNUAL PLANS ARE BACK'/);
  assert.match(HTML, />BUILD p2\d\d<\/span>/);
});

// ── behaviour: run stripe-checkout against a fake Stripe ─────────────────────
const PRICES = {
  STRIPE_PRICE_OPERATOR_MONTHLY: 'price_op_m', STRIPE_PRICE_OPERATOR_YEARLY: 'price_op_y',
  STRIPE_PRICE_ANALYST_MONTHLY: 'price_an_m', STRIPE_PRICE_ANALYST_YEARLY: 'price_an_y',
  STRIPE_PRICE_ENTERPRISE_MONTHLY: 'price_en_m', STRIPE_PRICE_ENTERPRISE_YEARLY: 'price_en_y',
};

function loadCheckout({ priceObjects = {}, env = PRICES } = {}) {
  const calls = { retrieve: [], create: [], promo: [] };
  const fakeStripe = {
    prices: { retrieve: async id => { calls.retrieve.push(id); if (!(id in priceObjects)) throw new Error('No such price'); return priceObjects[id]; } },
    promotionCodes: { list: async q => { calls.promo.push(q.code); return { data: q.code === 'VETERAN50' ? [{ id: 'promo_vet' }] : [] }; } },
    checkout: { sessions: { create: async cfg => { calls.create.push(cfg); return { id: 'cs_test', url: 'https://checkout.stripe.test/cs_test' }; } } },
  };
  const saved = {};
  for (const k of Object.keys(PRICES)) { saved[k] = process.env[k]; delete process.env[k]; }
  Object.assign(process.env, env);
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
  const restore = () => { for (const k of Object.keys(PRICES)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } };
  return { handler: mod.handler, calls, restore };
}

async function post(handler, body) {
  const origFetch = global.fetch;
  global.fetch = async () => ({ ok: true, json: async () => ({ id: 'user-1', email: 'buyer@example.test' }) });
  try {
    const r = await handler({ httpMethod: 'POST', headers: { Authorization: 'Bearer t', Origin: 'https://kgsbdoc.netlify.app' }, body: JSON.stringify(body) });
    return { status: r.statusCode, body: JSON.parse(r.body) };
  } finally { global.fetch = origFetch; }
}

const recurringYear = id => ({ id, active: true, type: 'recurring', recurring: { interval: 'year' } });

test('annual checkout with a ONE-TIME yearly price answers 409 annual_unavailable and opens no Checkout', async () => {
  const c = loadCheckout({ priceObjects: { price_op_y: { id: 'price_op_y', active: true, type: 'one_time', recurring: null } } });
  try {
    const r = await post(c.handler, { tier: 'operator', annual: true });
    assert.equal(r.status, 409);
    assert.equal(r.body.error, 'annual_unavailable');
    assert.equal(c.calls.create.length, 0, 'no Checkout session for a broken yearly price');
  } finally { c.restore(); }
});

test('annual checkout with a monthly-interval price is refused too (only recurring/year counts)', async () => {
  const c = loadCheckout({ priceObjects: { price_an_y: { id: 'price_an_y', active: true, type: 'recurring', recurring: { interval: 'month' } } } });
  try {
    const r = await post(c.handler, { tier: 'analyst', annual: true });
    assert.equal(r.status, 409);
    assert.equal(c.calls.create.length, 0);
  } finally { c.restore(); }
});

test('annual checkout with no yearly env var answers 409 annual_unavailable (not a generic 400)', async () => {
  const env = { ...PRICES }; delete env.STRIPE_PRICE_ENTERPRISE_YEARLY;
  const c = loadCheckout({ env });
  try {
    const r = await post(c.handler, { tier: 'enterprise', annual: true });
    assert.equal(r.status, 409);
    assert.equal(r.body.error, 'annual_unavailable');
  } finally { c.restore(); }
});

test('annual checkout with a real recurring/year price uses the STRIPE_PRICE_*_YEARLY id', async () => {
  for (const [tier, id] of [['operator', 'price_op_y'], ['analyst', 'price_an_y'], ['enterprise', 'price_en_y']]) {
    const c = loadCheckout({ priceObjects: { [id]: recurringYear(id) } });
    try {
      const r = await post(c.handler, { tier, annual: true });
      assert.equal(r.status, 200, tier);
      assert.equal(c.calls.create[0].line_items[0].price, id, tier + ' uses its yearly price');
      assert.equal(c.calls.create[0].mode, 'subscription');
      assert.equal(c.calls.create[0].metadata.userId, 'user-1', 'identity still from the token');
    } finally { c.restore(); }
  }
});

test('veteran 50% code is attached to an annual checkout the same way as monthly', async () => {
  const c = loadCheckout({ priceObjects: { price_op_y: recurringYear('price_op_y') } });
  try {
    const annual = await post(c.handler, { tier: 'operator', annual: true, promoCode: 'VETERAN50' });
    const monthly = await post(c.handler, { tier: 'operator', annual: false, promoCode: 'VETERAN50' });
    assert.equal(annual.status, 200); assert.equal(monthly.status, 200);
    assert.deepEqual(c.calls.create[0].discounts, [{ promotion_code: 'promo_vet' }], 'annual gets the promo');
    assert.deepEqual(c.calls.create[1].discounts, [{ promotion_code: 'promo_vet' }], 'monthly gets the promo');
    assert.equal(c.calls.create[0].allow_promotion_codes, undefined, 'discounts and allow_promotion_codes never together');
  } finally { c.restore(); }
});

test('monthly checkout is untouched: no price lookup, monthly id used', async () => {
  const c = loadCheckout();
  try {
    const r = await post(c.handler, { tier: 'analyst' });
    assert.equal(r.status, 200);
    assert.equal(c.calls.retrieve.length, 0, 'monthly path does not call prices.retrieve');
    assert.equal(c.calls.create[0].line_items[0].price, 'price_an_m');
    assert.equal(c.calls.create[0].allow_promotion_codes, true);
  } finally { c.restore(); }
});
