// ============================================================
// ais-ingest.js — the droplet's ship snapshot comes in here (p214)
// ============================================================
// POST /.netlify/functions/ais-ingest, header x-wire-key = WIRE_INGEST_KEY (the key the
// wire snapshot already uses; no new Netlify env var). Body: the snapshot that
// tools/wire/lib/ais.js builds every 60 s. Checked by _lib/ais.js clean() and saved to
// Netlify Blobs store 'ais-live', key 'latest', where proxy-ais.js reads it.
// A browser never calls this: any request with an Origin header is refused.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
'use strict';

const rl = require('./_lib/ratelimit');  // p228: per-IP limit
const ais = require('./_lib/ais');
const blobstore = require('./_lib/blobstore');
const health = require('./_lib/feed-health');
const { sameSecret } = require('./_lib/secret');

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body)
});

async function handle(event, deps = {}) {
  const env = deps.env || process.env;
  const now = deps.now || Date.now();
  const h = {};
  for (const [k, v] of Object.entries((event && event.headers) || {})) h[k.toLowerCase()] = v;
  if ((event && event.httpMethod) !== 'POST') return json(405, { error: 'POST only' });
  if (h.origin) return json(403, { error: 'not for browsers' });
  if (!env.WIRE_INGEST_KEY || !sameSecret(h['x-wire-key'], env.WIRE_INGEST_KEY)) return json(401, { error: 'bad key' });

  let raw = (event && event.body) || '';
  if (event && event.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8');
  if (!raw || raw.length > ais.MAX_BODY) return json(413, { error: 'body missing or too large' });
  let snap;
  try { snap = ais.clean(JSON.parse(raw), now); } catch (e) { return json(400, { error: 'bad snapshot: ' + String(e && e.message).slice(0, 80) }); }

  const store = deps.store !== undefined ? deps.store : blobstore.store(ais.STORE, event);
  if (!store) return json(503, { error: 'storage unavailable' });
  try {
    await store.setJSON(ais.KEY, snap);
  } catch (_) {
    return json(503, { error: 'storage write failed' });
  }
  const hstore = deps.healthStore !== undefined ? deps.healthStore : () => blobstore.store(health.STORE, event);
  await health.record(hstore, 'ais-relay', { ok: true, n: snap.rows.length }, now);
  return json(200, { ok: true, n: snap.rows.length });
}

exports.handle = handle;
exports.handler = (event) => rl.check(event, 'ais-ingest', 'ingest') || handle(event);
