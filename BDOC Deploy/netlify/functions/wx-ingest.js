// ============================================================
// wx-ingest.js — the droplet weather worker's frames come in here (p221)
// ============================================================
// POST /.netlify/functions/wx-ingest, header x-wire-key = WIRE_INGEST_KEY (the key the
// wire snapshot and the AIS relay already use; no new Netlify env var).
// Body: one envelope from tools/wx/wx_worker.py, {v:1, kind, meta, png?}:
//   frame      -> Blobs 'wx-live' f/<layer>/<id>   (PNG kept as base64 with its bounds)
//   manifest   -> m/<layer>, then frames the manifest no longer lists are deleted
//   lightning  -> lightning
//   wind       -> wind
// Checked by _lib/wx.js clean(). A browser never calls this: any request with an Origin
// header is refused.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
'use strict';

const rl = require('./_lib/ratelimit');  // p228: per-IP limit
const wx = require('./_lib/wx');
const blobstore = require('./_lib/blobstore');
const health = require('./_lib/feed-health');
const { sameSecret } = require('./_lib/secret');

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body)
});

async function prune(store, layer, keepIds) {
  if (typeof store.list !== 'function' || typeof store.delete !== 'function') return 0;
  let gone = 0;
  try {
    const res = await store.list({ prefix: 'f/' + layer + '/' });
    for (const b of (res && res.blobs) || []) {
      const id = String(b.key).slice(('f/' + layer + '/').length);
      if (!keepIds.has(id)) { await store.delete(b.key); gone++; }
    }
  } catch (_) { /* a frame left behind is overwritten or pruned next time */ }
  return gone;
}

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
  if (!raw || raw.length > wx.MAX_BODY) return json(413, { error: 'body missing or too large' });
  let item;
  try { item = wx.clean(JSON.parse(raw), now); } catch (e) { return json(400, { error: 'bad envelope: ' + String(e && e.message).slice(0, 80) }); }

  const store = deps.store !== undefined ? deps.store : blobstore.store(wx.STORE, event);
  if (!store) return json(503, { error: 'storage unavailable' });
  try {
    await store.setJSON(item.key, item.value);
  } catch (_) {
    return json(503, { error: 'storage write failed' });
  }
  let pruned = 0;
  if (item.keepIds) pruned = await prune(store, item.value.layer, item.keepIds);
  const hstore = deps.healthStore !== undefined ? deps.healthStore : () => blobstore.store(health.STORE, event);
  await health.record(hstore, 'wx-worker', { ok: true, n: 1 }, now);
  return json(200, { ok: true, key: item.key, pruned });
}

exports.handle = handle;
exports.handler = (event) => rl.check(event, 'wx-ingest', 'ingest') || handle(event);
