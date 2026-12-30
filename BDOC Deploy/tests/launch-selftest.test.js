// launch-selftest.js, p255: it crashed on load without a Stripe key, and called the site READY
// when Stripe refused to answer.
const { test } = require('node:test');
const assert = require('node:assert');

test('a missing Stripe key is reported as a blocker, not a crash', async (t) => {
  const saved = { ...process.env }, realFetch = globalThis.fetch;
  t.after(() => { for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env, saved); globalThis.fetch = realFetch; });
  delete process.env.STRIPE_SECRET_KEY; delete process.env.Stripe_s_key;
  process.env.LAUNCH_SELFTEST_KEY = 'test-only';
  globalThis.fetch = async () => new Response('[]');
  const { handler } = require('../netlify/functions/launch-selftest.js');
  const out = JSON.parse((await handler({ queryStringParameters: { key: 'test-only' }, headers: {} })).body);
  assert.equal(out.launch_ready, false);
  assert.ok(out.blockers.some(b => /STRIPE secret key missing/.test(b)));
  assert.ok(out.blockers.some(b => /^Could not check webhooks\.list/.test(b)));
});
