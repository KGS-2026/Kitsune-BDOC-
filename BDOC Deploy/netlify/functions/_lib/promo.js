// p228: military / veteran promo codes: caps, expiry, and the redemption log.
//
// The four codes are Stripe promotion codes on the "Military & Veteran 50% off" coupon (50%,
// duration Forever). Until p228 they had no redemption cap, no expiry and no record on our side.
//
// Two layers, because Checkout also lets a buyer type a code on Stripe's own page
// (allow_promotion_codes), where this function never sees it:
//   1. Stripe side (the real limit): each promotion code carries max_redemptions = MAX_REDEMPTIONS
//      and expires_at = EXPIRES_AT. Stripe cannot add those to an existing code, so
//      tools/security/promo-limits.mjs swaps each code for a new one with the same name.
//   2. Our side (this file): stripe-checkout.js does not pre-apply a code that is expired or at
//      its cap, and stripe-webhook.js writes every redemption to public.promo_redemptions
//      (migration 005), so usage can be audited per code.
'use strict';

const PROMO_CODES = Object.freeze(['MILITARY50', 'VETERAN50', 'GWOT50', 'YUT50']);
const MAX_REDEMPTIONS = 200;                      // per code
const EXPIRES_AT = '2027-03-01T00:00:00Z';        // codes stop working at this instant (UTC)
const TABLE = 'promo_redemptions';

// "YUT/50", "yut 50", "Yut-50" → "YUT50"
function normalize(code) {
  return code ? String(code).toUpperCase().replace(/[\s/\\-]+/g, '').slice(0, 32) : '';
}
function isProgramCode(code) { return PROMO_CODES.includes(normalize(code)); }
function expired(now) { return (now === undefined ? Date.now() : now) >= Date.parse(EXPIRES_AT); }
function expiresAtUnix() { return Math.floor(Date.parse(EXPIRES_AT) / 1000); }

// How many times a code has been redeemed, from our log. Uses PostgREST over fetch with the
// service key (Node 18 on Netlify: no supabase-js). Returns null when it cannot tell.
async function redemptionCount(code, { base, serviceKey, fetchImpl } = {}) {
  const f = fetchImpl || globalThis.fetch;
  if (!base || !serviceKey || typeof f !== 'function') return null;
  try {
    const r = await f(`${base}/rest/v1/${TABLE}?code=eq.${encodeURIComponent(normalize(code))}&select=id`, {
      method: 'HEAD',
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, Prefer: 'count=exact', Range: '0-0' },
      signal: AbortSignal.timeout(5000)
    });
    if (!r.ok && r.status !== 206) return null;
    const m = /\/(\d+)$/.exec((r.headers && r.headers.get && r.headers.get('content-range')) || '');
    return m ? Number(m[1]) : null;
  } catch (_) { return null; }
}

// May checkout pre-apply this code? { ok, reason }.
async function mayApply(code, opts = {}) {
  const c = normalize(code);
  if (!PROMO_CODES.includes(c)) return { ok: false, reason: 'not a program code' };
  if (expired(opts.now)) return { ok: false, reason: 'expired ' + EXPIRES_AT };
  const n = await redemptionCount(c, opts);
  // Unknown count (log unreachable): still apply. Stripe's own max_redemptions is the hard cap,
  // and a veteran should not lose the discount because our log is down.
  if (n !== null && n >= MAX_REDEMPTIONS) return { ok: false, reason: `cap reached (${n}/${MAX_REDEMPTIONS})` };
  return { ok: true, count: n };
}

module.exports = { PROMO_CODES, MAX_REDEMPTIONS, EXPIRES_AT, TABLE, normalize, isProgramCode, expired, expiresAtUnix, redemptionCount, mayApply };
