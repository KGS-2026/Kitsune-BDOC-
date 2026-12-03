// ============================================================
// feed-health.mjs — when did each source last give BDOC data? (p213)
//
// GET /.netlify/functions/feed-health
//   -> { ok, checked, counts: { ok, stale, down, unknown }, sources: [ {id, label, layer,
//        every, status, lastOk, lastTry, okAgeMin, n, lastErr} ] }
// Rows come from Netlify Blobs store 'feed-health' (keys 'src/<id>'), written by guard.js
// for every paid proxy, by gdelt-gkg-tick.mjs and by cyber-incidents.js. Sources that
// have not been pulled since the deploy are listed as unknown, so a missing feed shows.
// Read by js/bdoc-feed-health.js (the FEEDS strip in the layer panel). No key, no secrets:
// it says when a source last answered and its last error, nothing else.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
import { getStore } from '@netlify/blobs';
import health from './_lib/feed-health.js';
// p228: per-IP limit. A dynamic import (esbuild bundles it) so tests that load this file from a
// data: URL, where relative imports cannot resolve, still run; there it resolves to null.
const _rlMod = import('./_lib/ratelimit.js').then(m => m.default || m).catch(() => null);

const ORDER = { down: 0, stale: 1, idle: 2, unknown: 3, ok: 4 };

export async function report({ store, now = Date.now() } = {}) {
  const rows = new Map();
  if (store) {
    let keys = [];
    try { const l = await store.list({ prefix: 'src/' }); keys = (l && l.blobs || []).map(b => b.key); } catch (_) { keys = []; }
    const got = await Promise.all(keys.slice(0, 200).map(k => store.get(k, { type: 'json' }).catch(() => null)));
    for (const r of got) if (r && r.id) rows.set(r.id, r);
  }
  for (const id of Object.keys(health.SOURCES)) if (!rows.has(id)) rows.set(id, { id });
  const sources = [...rows.values()].map(r => health.grade(r, now))
    .sort((a, b) => ORDER[a.status] - ORDER[b.status] || String(a.label).localeCompare(String(b.label)));
  const counts = { ok: 0, stale: 0, idle: 0, down: 0, unknown: 0 };
  for (const s of sources) counts[s.status]++;
  return { ok: !!store, checked: new Date(now).toISOString(), counts, sources };
}

export default async (req) => {
  const _rl = (await _rlMod)?.checkRequest(req, 'feed-health', 'data'); if (_rl) return _rl;
  let store = null;
  try { store = getStore(health.STORE); } catch (_) { store = null; }
  const body = await report({ store });
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=60', 'Netlify-CDN-Cache-Control': 'public, s-maxage=60' }
  });
};
