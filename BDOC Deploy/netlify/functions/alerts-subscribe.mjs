// ============================================================
// alerts-subscribe.mjs — p218: set up radius alerts by Telegram, ntfy, email, Discord,
// Slack, a signed webhook, and (when switched on) Signal or SMS.
// All decisions live in _lib/alerts-api.js; this passes in the real store, clock,
// randomness, network and the caller's tier. Nothing here sends until a person asks.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
import { getStore } from '@netlify/blobs';
import { randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import api from './_lib/alerts-api.js';
import guard from './_lib/guard.js';
import io from './_lib/alert-io.js';
// p228: per-IP limit. A dynamic import (esbuild bundles it) so tests that load this file from a
// data: URL, where relative imports cannot resolve, still run; there it resolves to null.
const _rlMod = import('./_lib/ratelimit.js').then(m => m.default || m).catch(() => null);

export default async (req) => {
  const _rl = (await _rlMod)?.checkRequest(req, 'alerts-subscribe', 'auth'); if (_rl) return _rl;
  const url = new URL(req.url);
  let body = null;
  if (req.method === 'POST' && !url.searchParams.get('off')) {
    try { body = await req.text(); } catch (_) { body = ''; }
    if (body.length > 20000) return new Response(JSON.stringify({ error: 'too large' }), { status: 413, headers: api.HEADERS });
  }
  const headers = {};
  req.headers.forEach((v, k) => { headers[k] = v; });
  const out = await api.handle({
    method: req.method,
    query: Object.fromEntries(url.searchParams),
    headers,
    body,
    ip: req.headers.get('x-nf-client-connection-ip') || req.headers.get('x-forwarded-for') || 'unknown'
  }, {
    store: getStore(io.STORE),
    env: process.env,
    site: process.env.URL || 'https://kgsbdoc.netlify.app',
    now: Date.now,
    rand: randomBytes,
    fetch: globalThis.fetch,
    lookup: (host) => lookup(host, { all: true }),
    verifyUser: guard.verifyUser,
    rateLimited: guard.rateLimited
  });
  return new Response(out.body, { status: out.status, headers: out.headers });
};

export const config = { path: '/.netlify/functions/alerts-subscribe' };
