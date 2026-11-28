// ============================================================
// proxy-ais.js — ships worldwide for the vessels layer (p214)
// ============================================================
// GET /.netlify/functions/proxy-ais[?bbox=w,s,e,n][&limit=N]
//   -> { _stale, ok, source, updated, ageS, total, n, rows: [[mmsi, lat, lon, hdg, sog,
//        cog, type, name, dest, call, imo, nav, ageS], ...] }  newest first
// Reads the snapshot the droplet relay posts to ais-ingest.js (Blobs 'ais-live').
// Replaces the browser WebSocket to stream.aisstream.io, which needed the AISStream key
// in the page. Behind the p212 paywall like proxy-maritime: layer 'vessels' (Operator).
// No upstream call here, so no key and nothing to rate-limit but the caller.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
'use strict';

const ais = require('./_lib/ais');
const blobstore = require('./_lib/blobstore');

async function inner(event, deps = {}) {
  const store = deps.store !== undefined ? deps.store : blobstore.store(ais.STORE, event);
  let snap = null;
  if (store) {
    try { snap = await store.get(ais.KEY, { type: 'json' }); } catch (_) { snap = null; }
  }
  const out = ais.view(snap, (event && event.queryStringParameters) || {}, deps.now || Date.now());
  return {
    statusCode: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, max-age=30' },
    body: JSON.stringify(out)
  };
}

module.exports.inner = inner;
module.exports.handler = require('./_lib/guard').wrap({ name: 'proxy-ais', layer: 'vessels' }, (event) => inner(event));
