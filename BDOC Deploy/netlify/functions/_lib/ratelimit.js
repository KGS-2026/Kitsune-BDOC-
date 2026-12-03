// p228: per-IP rate limit for the functions that do not go through guard.wrap().
//
// guard.wrap() already limits all 46 proxy-* functions (default 120/min, tile proxies higher).
// Everything else (Stripe, admin, ingest, config, wire, alerts...) had no limit at all. This is
// the same in-memory fixed window guard.js uses: a speed bump per warm instance, not a global
// guarantee (Netlify runs several instances). It stops one client hammering one instance, which
// at our traffic is the realistic abuse case. A durable global limit needs a shared counter
// (Upstash / a Supabase function) and is listed as a follow-up in docs.
//
// The client IP comes from x-nf-client-connection-ip, which Netlify's edge sets and a caller
// cannot forge. x-forwarded-for is NOT used: its first entry is whatever the caller sent.
// With no Netlify IP header (node tests, netlify dev) nothing is limited.
'use strict';

const LIMITS = Object.freeze({
  payment: [10, 60],   // checkout, portal: a person clicks these a few times at most
  auth: [10, 60],      // admin, exports, subscriptions, self-tests
  ingest: [20, 60],    // droplet relays: one post a minute each, retries included
  webhook: [120, 60],  // Stripe / Telegram deliveries: signature-checked, bursts on retry
  data: [60, 60],      // read-only data and config
});

const buckets = new Map();
const MAX_KEYS = 20000;

function hit(key, max, windowSec, now) {
  const t = now === undefined ? Date.now() : now;
  const win = windowSec * 1000;
  let b = buckets.get(key);
  if (!b || t > b.reset) { b = { n: 0, reset: t + win }; buckets.set(key, b); }
  b.n++;
  if (buckets.size > MAX_KEYS) buckets.clear();
  return { limited: b.n > max, retryAfter: Math.max(1, Math.ceil((b.reset - t) / 1000)) };
}

function lower(h) {
  const o = {};
  if (h && typeof h.forEach === 'function' && typeof h.get === 'function') { h.forEach((v, k) => { o[String(k).toLowerCase()] = v; }); return o; }
  for (const [k, v] of Object.entries(h || {})) o[k.toLowerCase()] = v;
  return o;
}
function ipFrom(headers) {
  const v = lower(headers)['x-nf-client-connection-ip'];
  return v ? String(v).trim().slice(0, 64) : '';
}
function limitsFor(kind) {
  const l = Array.isArray(kind) ? kind : LIMITS[kind];
  if (!l) throw new Error('ratelimit: unknown kind ' + kind);
  return l;
}

// v1 handler (event): returns a 429 response object, or null to carry on.
function check(event, name, kind) {
  const ip = ipFrom(event && event.headers);
  if (!ip) return null;
  const [max, win] = limitsFor(kind);
  const r = hit(name + ':' + ip, max, win);
  if (!r.limited) return null;
  return {
    statusCode: 429,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Retry-After': String(r.retryAfter) },
    body: JSON.stringify({ error: 'rate limit' })
  };
}

// v2 handler (Request): returns a 429 Response, or null to carry on.
function checkRequest(req, name, kind) {
  const ip = ipFrom(req && req.headers);
  if (!ip) return null;
  const [max, win] = limitsFor(kind);
  const r = hit(name + ':' + ip, max, win);
  if (!r.limited) return null;
  return new Response(JSON.stringify({ error: 'rate limit' }), {
    status: 429,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Retry-After': String(r.retryAfter) }
  });
}

module.exports = { check, checkRequest, hit, ipFrom, LIMITS, _buckets: buckets };
