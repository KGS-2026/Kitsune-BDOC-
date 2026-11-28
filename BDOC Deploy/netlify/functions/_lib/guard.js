// BDOC function guard — server-side auth, tier, origin lock, rate limit.
//
// WHY THIS EXISTS (p157, from the 2026-10-08 external review, finding #14):
// Tier gating lived ONLY in the browser (Auth.canAccess / markLockedLayers).
// Two consequences, both exploitable with no skill:
//   1. DevTools: `Auth.tier='enterprise'; Auth.markLockedLayers()` unlocked
//      every paid layer.
//   2. Every /.netlify/functions/proxy-* was callable directly with no account
//      at all, so paid data was free and our upstream API quotas (FIRMS, OWM,
//      AIS) could be burned by any scraper.
// The browser cannot be the security boundary. This moves the decision here.
//
// DESIGN NOTES
// - Reads tier with the CALLER'S OWN JWT, not the service key. Under the
//   `profiles_select_own` RLS policy a user can only ever read their own row,
//   so even a bug here cannot leak another account. (Service key would bypass
//   RLS entirely — strictly worse.)
// - Uses this repo's `_supabase.js` for config: the Netlify env var is named
//   `supabase` (anon) and there is NO `SUPABASE_URL`. Hardcoding either name
//   breaks in production — see _supabase.js header.
// - Node 18 on Netlify: @supabase/supabase-js v2 throws at import (needs Node
//   20 WebSocket). PostgREST over plain fetch only. See CLAUDE.md rule 4.
// - FAILS CLOSED on gated layers, OPEN on recon layers: a control-plane outage
//   must never hand out paid data, but must also not break the free map.

'use strict';

// NOTE: guard.js lives in netlify/functions/_lib/, so _supabase.js is one level up.
const { supabaseUrl, anonKey } = require('../_supabase');

const ALLOWED_ORIGINS = (process.env.BDOC_ALLOWED_ORIGINS ||
  'https://kgsbdoc.netlify.app')
  .split(',').map(s => s.trim()).filter(Boolean);
// p212: Netlify's own URLs for this deploy (set by Netlify, never by a request), so a
// deploy preview's POSTs are not refused as cross-origin. A custom domain still goes in
// BDOC_ALLOWED_ORIGINS.
for (const v of [process.env.URL, process.env.DEPLOY_PRIME_URL, process.env.DEPLOY_URL]) {
  const o = String(v || '').replace(/\/+$/, '');
  if (/^https:\/\/[a-z0-9.-]+$/i.test(o) && !ALLOWED_ORIGINS.includes(o)) ALLOWED_ORIGINS.push(o);
}

const INTERNAL_SECRET = process.env.BDOC_INTERNAL_SECRET || '';

// Mirror of Auth.TIERS / Auth.canAccess() in js/auth.js. Server is now the source of
// truth; if these drift, the server wins and the client just shows a lock.
// p212: copied list for list from js/auth.js (the p157 copy had lost 'incidents' and had
// no Operator list, so it let Operator into the Analyst-only layers). Functions cannot
// read js/auth.js at runtime, so tests/release-p212.test.js fails the gate if the two
// ever differ.
const RECON = ['eq', 'conf', 'warlive', 'incidents', 'cable', 'news', 'spaceweather',
  'community', 'borders', 'alerts', 'fire'];

const OPERATOR = ['eq', 'conf', 'cable', 'news', 'spaceweather', 'community', 'headlines',
  'mesh', 'milbases', 'nukes', 'milairfields', 'air', 'gpsjam', 'fire', 'firedanger', 'sat',
  'weather', 'clouds', 'temp', 'hurricanes', 'alerts', 'wind', 'forecastradar', 'lightning',
  'airquality', 'vessels', 'outages', 'downdetect', 'forcetrack', 'territory', 'landings',
  'chokepoints', 'celltowers', 'deflock', 'internet', 'radio', 'webcams', 'deforest',
  'sentinel', 'imint', 'alliances', 'powerplants', 'oilgas', 'sanctions', 'vegetation',
  'cyber', 'floods', 'tsunamis', 'volcanoes', 'nucranges', 'hillshade', 'popdensity',
  'borders', 'embassies', 'wireshark', 'econintel', 'darkships', 'ioc', 'google3d', 'fallout',
  'hazardbio', 'gridinfra', 'substations', 'pipelines', 'metar', 'dartbuoys', 'fireperims',
  'warlive', 'incidents', 'meshworld', 'netbuilder', 'skybridge',
  'spcoutlook', 'radiation', 'ucdp',
  // p223: U.S. sensor feeds (NWPS river gauges, HMS smoke, FAA airport status, NDBC buoys)
  'rivers', 'smoke', 'airports', 'buoys'];

const TIER_RANK = { recon: 0, operator: 1, analyst: 2, enterprise: 3 };

function isReconLayer(layer) { return !layer || RECON.includes(layer); }

// ── token -> {user, tier} with a short cache ───────────────────────────────
// 60s is short enough that a Stripe upgrade lands quickly, long enough that a
// map panning session doesn't hammer /auth/v1/user on every tile request.
const tokenCache = new Map();

async function verifyUser(token) {
  if (!token) return null;
  const hit = tokenCache.get(token);
  if (hit && hit.exp > Date.now()) return hit;

  const base = supabaseUrl();
  const key = anonKey();
  if (!base || !key) return null;

  const u = await fetch(`${base}/auth/v1/user`, {
    headers: { apikey: key, Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(8000)
  });
  if (!u.ok) return null;
  const user = await u.json();
  if (!user || !user.id) return null;

  // Caller's own token — RLS restricts this to their row.
  const p = await fetch(
    `${base}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=tier`,
    { headers: { apikey: key, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000) }
  );
  const rows = p.ok ? await p.json() : [];
  const entry = {
    user,
    tier: (Array.isArray(rows) && rows[0] && rows[0].tier) || 'recon',
    exp: Date.now() + 60_000
  };
  tokenCache.set(token, entry);
  if (tokenCache.size > 5000) tokenCache.clear();
  return entry;
}

function tierAllows(tier, layer) {
  if (isReconLayer(layer)) return true;
  if (!Object.prototype.hasOwnProperty.call(TIER_RANK, tier)) return false;
  const rank = TIER_RANK[tier];
  // Analyst and Command (enterprise) get every layer, as in js/auth.js ('*').
  if (rank >= TIER_RANK.analyst) return true;
  // Operator gets its own list; anything not on it (Signals, Cam Wall, AOI Watch,
  // EU warnings, CEMS, or a layer nobody listed) needs Analyst. Fails closed.
  if (rank === TIER_RANK.operator) return OPERATOR.includes(layer);
  return false;
}

// ── per-instance rate limit (speed bump, not a guarantee) ──────────────────
// Netlify spins many instances; this stops a single scraper on one warm
// instance. A durable limit needs the bdoc_rate_hit() SQL function.
const buckets = new Map();
function rateLimited(key, max, windowSec) {
  const now = Date.now(), win = windowSec * 1000;
  const b = buckets.get(key) || { n: 0, reset: now + win };
  if (now > b.reset) { b.n = 0; b.reset = now + win; }
  b.n++; buckets.set(key, b);
  if (buckets.size > 20000) buckets.clear();
  return b.n > max;
}

function timingSafeEqual(a, b) {
  const crypto = require('crypto');
  const A = Buffer.from(String(a || '')), B = Buffer.from(String(b || ''));
  return A.length > 0 && A.length === B.length && crypto.timingSafeEqual(A, B);
}

function corsHeaders(origin) {
  const h = {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Vary': 'Origin, Authorization'
  };
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Headers'] = 'Authorization, Content-Type, X-BDOC-Internal';
    h['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
  }
  return h;
}

function deny(status, error, origin, extra) {
  // p212: X-BDOC-Guard tells js/bdoc-auth-fetch.js which refusal this was: 'auth' (no
  // or bad token: retry once with the session), 'tier' (signed in, plan too low: re-read
  // the plan and lock the layer), anything else (nothing to retry).
  const kind = status === 401 ? 'auth' : status === 402 ? 'tier' : 'deny';
  return {
    statusCode: status,
    headers: { ...corsHeaders(origin), 'Cache-Control': 'no-store', 'X-BDOC-Guard': kind, ...(extra || {}) },
    body: JSON.stringify({ error, _bdoc: { degraded: true, at: new Date().toISOString() } })
  };
}

// ── p212: headers on the inner handler's own response ──────────────────────
// The proxies were written to be called by anyone, so they answer with
// `Access-Control-Allow-Origin: *` and public CDN caching. Both are wrong once a
// layer is paid:
//   - A gated 200 cached by URL is handed to the next caller WITHOUT running this
//     guard: Netlify's CDN (Cache-Control public / Netlify-CDN-Cache-Control), the
//     browser HTTP cache (seen in p162 testing: a guest got a signed-in response),
//     and the service worker. Gated answers become `private, no-store`, carry
//     `Vary: Authorization`, and are marked X-BDOC-Gated so the worker keeps them
//     in a separate cache it only reads for signed-in requests.
//   - `ACAO: *` lets any website read whatever the CDN caches. Every answer now names
//     our own origin, or none.
function headerKey(h, name) {
  const low = name.toLowerCase();
  return Object.keys(h).find(k => k.toLowerCase() === low);
}
function dropHeader(h, name) {
  for (const k of Object.keys(h)) if (k.toLowerCase() === name.toLowerCase()) delete h[k];
}
function fixCors(h, origin) {
  const k = headerKey(h, 'Access-Control-Allow-Origin');
  if (!k) return;
  delete h[k];
  if (origin && ALLOWED_ORIGINS.includes(origin)) h['Access-Control-Allow-Origin'] = origin;
}
function markGated(res, origin) {
  const h = { ...(res.headers || {}) };
  for (const n of ['Cache-Control', 'Netlify-CDN-Cache-Control', 'CDN-Cache-Control',
    'Surrogate-Control', 'Netlify-Vary', 'Vary', 'Expires']) dropHeader(h, n);
  h['Cache-Control'] = 'private, no-store';
  h['Vary'] = 'Authorization, Origin';
  h['X-BDOC-Gated'] = '1';
  fixCors(h, origin);
  return { ...res, headers: h };
}
function fixOpen(res, origin) {
  if (!res || !res.headers) return res;
  const h = { ...res.headers };
  fixCors(h, origin);
  return { ...res, headers: h };
}

// ── p212: per-instance memo for gated GETs ────────────────────────────────
// Dropping CDN caching on paid layers means each paid request reaches the function.
// Without this, a dozen subscribers on Vessels would each hit Digitraffic (and
// FlightRadar24, Windy, FIRMS...) on every poll. The memo keeps the proxy's own
// freshness window (its s-maxage / max-age, capped at 5 min), keyed by function and
// query only, and is consulted ONLY after the caller passed the tier check. Layer data
// is the same for every subscriber; no proxy reads event.bdocUser.
const MEMO_MAX_TTL = 300;           // seconds
const MEMO_MAX_BODY = 1500000;      // bytes; bigger answers are not kept
const MEMO_MAX_ENTRIES = 200;
const memo = new Map();
function memoKey(name, event) {
  const q = event.queryStringParameters || {};
  const qs = Object.keys(q).sort().map(k => k + '=' + q[k]).join('&');
  return name + '?' + qs;
}
function freshFor(headers) {
  const h = headers || {};
  const read = (n) => { const k = headerKey(h, n); return k ? String(h[k]) : ''; };
  const all = [read('Netlify-CDN-Cache-Control'), read('CDN-Cache-Control'), read('Cache-Control')];
  for (const v of all) {
    if (!v) continue;
    if (/no-store|no-cache|private/i.test(v)) return 0;
    const m = /s-maxage=(\d+)/i.exec(v) || /max-age=(\d+)/i.exec(v);
    if (m) return Math.min(parseInt(m[1], 10), MEMO_MAX_TTL);
  }
  return 0;
}
function memoGet(key) {
  const e = memo.get(key);
  if (!e) return null;
  if (e.exp <= Date.now()) { memo.delete(key); return null; }
  return e.res;
}
function memoPut(key, res) {
  if (!res || res.statusCode !== 200 || typeof res.body !== 'string') return;
  if (res.body.length > MEMO_MAX_BODY) return;
  const ttl = freshFor(res.headers);
  if (!ttl) return;
  memo.set(key, { res, exp: Date.now() + ttl * 1000 });
  while (memo.size > MEMO_MAX_ENTRIES) memo.delete(memo.keys().next().value);
}

/**
 * wrap(opts, innerHandler) — add auth/tier/rate to an EXISTING v1 handler
 * without rewriting it.
 *
 *   const { wrap } = require('./_lib/guard');
 *   const inner = async (event) => { ...existing body... };
 *   exports.handler = wrap({ layer: 'vessels' }, inner);
 *
 * After auth, the inner handler can read event.bdocUser / event.bdocTier.
 * NEVER trust a userId sent by the client.
 *
 * opts:
 *   layer    — layer id, or (event) => id for multi-layer proxies.
 *              Recon layers stay open to guests; anything else needs a tier.
 *   auth     — override: 'user' | 'internal' | 'none'
 *   rate     — [maxRequests, windowSeconds] per IP. Default [120, 60].
 *   methods  — allowed HTTP methods. Default ['GET'].
 *   name     — label for rate-limit bucketing and logs.
 */
// p213: every answer a proxy gives is recorded as feed health (fn:<name>), so the FEEDS
// panel shows when a layer's source last gave data. At most one small Blobs write per
// proxy per container every 5 minutes (sooner when it flips between ok and failing);
// never waits more than 300 ms and never changes the response.
const feedHealth = require('./feed-health');
const blobstore = require('./blobstore');
async function noteHealth(name, event, res) {
  if (!name) return;
  try {
    const verdict = feedHealth.judge(res);
    await Promise.race([
      feedHealth.record(() => blobstore.store(feedHealth.STORE, event), 'fn:' + name, verdict),
      new Promise(r => setTimeout(r, 300))
    ]);
  } catch (_) { /* health is best effort */ }
}

function wrap(opts, inner) {
  const o = { rate: [120, 60], methods: ['GET', 'OPTIONS'], sameOrigin: true, ...opts };

  return async (event, context) => {
    const hdr = {};
    for (const [k, v] of Object.entries(event.headers || {})) hdr[k.toLowerCase()] = v;
    const origin = hdr['origin'] || '';
    const method = event.httpMethod || 'GET';
    const ip = hdr['x-nf-client-connection-ip'] || hdr['x-forwarded-for'] || 'unknown';

    try {
      if (method === 'OPTIONS') {
        return { statusCode: 204, headers: corsHeaders(origin), body: '' };
      }
      if (!o.methods.includes(method)) return deny(405, 'method not allowed', origin);

      // Cross-site browser calls: refuse. Non-browser clients send no Origin,
      // so curl/scripts still work but still face auth below.
      if (o.sameOrigin && origin && !ALLOWED_ORIGINS.includes(origin)) {
        return deny(403, 'origin not allowed', origin);
      }
      const site = hdr['sec-fetch-site'];
      if (o.sameOrigin && site && !['same-origin', 'none'].includes(site)) {
        return deny(403, 'cross-site request', origin);
      }

      const layer = typeof o.layer === 'function' ? o.layer(event) : o.layer;
      const bucket = `${ip}:${o.name || layer || 'fn'}`;
      if (rateLimited(bucket, o.rate[0], o.rate[1])) {
        return deny(429, 'rate limit', origin, { 'Retry-After': String(o.rate[1]) });
      }

      const mode = o.auth || (isReconLayer(layer) ? 'none' : 'user');

      if (mode === 'internal') {
        if (!INTERNAL_SECRET || !timingSafeEqual(hdr['x-bdoc-internal'], INTERNAL_SECRET)) {
          return deny(401, 'authentication required', origin);
        }
      } else if (mode === 'user') {
        const m = /^Bearer\s+(.+)$/i.exec(hdr['authorization'] || '');
        const who = m ? await verifyUser(m[1]) : null;
        if (!who) return deny(401, 'sign in required', origin);
        if (!tierAllows(who.tier, layer)) {
          return deny(402, 'upgrade required', origin);
        }
        event.bdocUser = who.user;
        event.bdocTier = who.tier;

        // p212: paid answer. Serve this instance's memo if fresh, never cache it by URL.
        const key = method === 'GET' ? memoKey(o.name || layer || 'fn', event) : null;
        const hit = key && memoGet(key);
        if (hit) return markGated(hit, origin);
        const res = await inner(event, context);
        if (key) memoPut(key, res);
        await noteHealth(o.name, event, res);
        return markGated(res, origin);
      }

      const res = await inner(event, context);
      await noteHealth(o.name, event, res);
      return fixOpen(res, origin);
    } catch (e) {
      // Full detail stays in Netlify logs; the client learns nothing useful.
      console.error(`[guard:${o.name || 'fn'}]`, (e && e.stack) || e);
      return deny(502, 'upstream error', origin);
    }
  };
}

module.exports = { wrap, verifyUser, rateLimited, tierAllows, isReconLayer, ALLOWED_ORIGINS, RECON, OPERATOR, TIER_RANK,
  _freshFor: freshFor, _memo: memo, _tokenCache: tokenCache };
