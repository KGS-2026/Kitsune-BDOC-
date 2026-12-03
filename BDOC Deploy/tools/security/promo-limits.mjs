#!/usr/bin/env node
// p228: put a redemption cap and an expiry on the four military / veteran Stripe promotion codes.
//
// Stripe cannot add max_redemptions or expires_at to a promotion code that already exists, and two
// ACTIVE codes cannot share a name. So for each code this script:
//   1. finds the active promotion code with that name and reads its coupon and times_redeemed;
//   2. deactivates it (it stays in Stripe, with its history; nothing is deleted);
//   3. creates a new promotion code with the SAME name on the SAME coupon, with
//      max_redemptions = MAX_REDEMPTIONS minus what the old one already used, and
//      expires_at = EXPIRES_AT (both from netlify/functions/_lib/promo.js).
// Buyers keep typing the same code. Existing subscriptions keep their discount (the coupon is unchanged).
//
// Dry run by default: prints what it would do and changes nothing.
//   STRIPE_SECRET_KEY=sk_live_... node tools/security/promo-limits.mjs           # dry run
//   STRIPE_SECRET_KEY=sk_live_... node tools/security/promo-limits.mjs --apply   # do it
// Never commit the key; pass it in the environment for one run.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const promo = require('../../netlify/functions/_lib/promo.js');

const KEY = process.env.STRIPE_SECRET_KEY || '';
const APPLY = process.argv.includes('--apply');
if (!/^sk_(live|test)_/.test(KEY)) { console.error('Set STRIPE_SECRET_KEY (sk_live_… or sk_test_…) in the environment.'); process.exit(2); }

async function api(method, path, form) {
  const r = await fetch('https://api.stripe.com/v1/' + path, {
    method,
    headers: { Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form ? new URLSearchParams(form).toString() : undefined
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`${method} ${path}: ${j.error && j.error.message}`);
  return j;
}

const exp = promo.expiresAtUnix();
console.log(`${APPLY ? 'APPLYING' : 'DRY RUN'}: cap ${promo.MAX_REDEMPTIONS} per code, expiry ${promo.EXPIRES_AT} (${KEY.startsWith('sk_live_') ? 'LIVE' : 'test'} mode)`);
for (const code of promo.PROMO_CODES) {
  const list = await api('GET', `promotion_codes?code=${encodeURIComponent(code)}&active=true&limit=5`);
  const old = list.data[0];
  if (!old) { console.log(`${code}: no active promotion code, skipped`); continue; }
  if (old.max_redemptions && old.expires_at) { console.log(`${code}: already capped (${old.max_redemptions}, expires ${new Date(old.expires_at * 1000).toISOString()}), skipped`); continue; }
  const used = old.times_redeemed || 0;
  const left = Math.max(1, promo.MAX_REDEMPTIONS - used);
  const coupon = typeof old.coupon === 'string' ? old.coupon : old.coupon.id;
  console.log(`${code}: ${old.id} on coupon ${coupon}, used ${used} → new code with max_redemptions ${left}, expires_at ${exp}`);
  if (!APPLY) continue;
  await api('POST', `promotion_codes/${old.id}`, { active: 'false' });
  const form = { coupon, code, max_redemptions: String(left), expires_at: String(exp), 'metadata[p228_replaces]': old.id };
  if (old.restrictions && old.restrictions.first_time_transaction) form['restrictions[first_time_transaction]'] = 'true';
  try {
    const neu = await api('POST', 'promotion_codes', form);
    console.log(`${code}: created ${neu.id}; old ${old.id} deactivated`);
  } catch (e) {
    // put the old one back so the code never stops working
    await api('POST', `promotion_codes/${old.id}`, { active: 'true' });
    console.error(`${code}: create failed (${e.message}); old code re-activated`);
  }
}
