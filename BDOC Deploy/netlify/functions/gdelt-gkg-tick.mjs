// ============================================================
// gdelt-gkg-tick.mjs — keeps 24 hours of GDELT stories ready (p213).
//
// Every 15 minutes: read each GDELT GKG 15-minute file from the last 26 hours that is
// not in the pool yet (newest first, at most MAX_FILES per run, so the first runs
// after a deploy fill the 24 h in about an hour), keep the security-relevant stories
// (conflict, cyber, terror, disaster, outage, nuclear, unrest, health, sanctions),
// fold copies of the same headline, and save the pool to Netlify Blobs.
//
// Read by proxy-gdelt.js (news / conflict / headlines panels, "GDELT 24H") and
// cyber-incidents.js (cyber stories in place of Google News RSS). A scheduled function
// cannot be called by URL, which is why the readers open the store themselves.
//
// Storage: Netlify Blobs, store 'gdelt-gkg', key 'pool' = { v, updated, stamps, recs } (26 h, all
// categories) and key 'cyber' = { v, updated, recs } (14 days, cyber only).
// Source: GDELT Project raw files on storage.googleapis.com (not rate-limited; free for
// commercial use with citation). No key, no env var.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
import { getStore } from '@netlify/blobs';
import gkg from './_lib/gkg.js';
import health from './_lib/feed-health.js';

const MAX_FILES = 24;        // 2–9 MB each, batches of 4: ~1 s per 12 files measured on 28 Nov, well inside 30 s
const BATCH = 4;
const WANT = gkg.POOL_HOURS * 4;

export async function tick({ store, healthStore = null, fetchImpl = fetch, now = Date.now() } = {}) {
  const t0 = Date.now();
  // A failed read stops the run. Carrying on as if the store were empty replaced 26 hours of
  // stories, and the 14-day cyber list, with the last 15 minutes. The next run reads the files again.
  let pool, oldCyber;
  try {
    pool = (await store.get('pool', { type: 'json' })) || { v: 1, stamps: [], recs: [] };
    oldCyber = (await store.get('cyber', { type: 'json' })) || { v: 1, recs: [] };
  } catch (e) {
    await health.record(healthStore, 'gdelt-gkg', { ok: false, n: 0, ms: Date.now() - t0, err: 'store not readable' }, now);
    return { skipped: 'store not readable: ' + (e && e.message) };
  }
  const want = gkg.recentStamps(WANT, now);
  const floor = want[want.length - 1];
  const held = new Set((pool.stamps || []).filter(s => s >= floor));
  const todo = want.filter(s => !held.has(s)).slice(0, MAX_FILES);

  const fresh = [];
  let ok = 0, failed = 0, missing = 0;
  for (let i = 0; i < todo.length; i += BATCH) {
    await Promise.all(todo.slice(i, i + BATCH).map(async (stamp) => {
      try {
        const r = await fetchImpl(gkg.sliceUrl(stamp), { signal: AbortSignal.timeout(15000) });
        if (r.status === 404) { missing++; return; }         // not published yet, or a GDELT gap
        if (!r.ok) { failed++; return; }
        const text = gkg.unzipFirst(Buffer.from(await r.arrayBuffer())).toString('utf8');
        fresh.push(...gkg.parseSlice(text));
        held.add(stamp); ok++;
      } catch (_) { failed++; }   // left out of stamps, so the next tick retries it
    }));
  }

  const recs = gkg.mergePool(pool.recs, fresh, now);
  const stamps = [...held].sort();
  const out = { v: 1, updated: new Date(now).toISOString(), stamps, hours: gkg.coveredHours(stamps, 24), recs };
  // Cyber first: once the pool is saved its files count as read, and a failure after that lost them.
  // 14 days of cyber stories for cyber-incidents.js (key 'cyber' = { v, updated, recs }).
  let cyber = null;
  if (fresh.some(r => r.c === 'cyber')) {
    cyber = gkg.mergeCyber(oldCyber.recs, fresh, now);
    await store.setJSON('cyber', { v: 1, updated: out.updated, recs: cyber });
  }
  if (ok || !pool.updated) await store.setJSON('pool', out);
  const res = { read: ok, failed, missing, kept: fresh.length, pool: recs.length, cyber: cyber ? cyber.length : null, hours: out.hours, ms: Date.now() - t0 };
  await health.record(healthStore, 'gdelt-gkg', { ok: ok > 0 || (todo.length === missing && stamps.length > 0), n: recs.length, ms: res.ms, err: failed ? failed + ' files failed' : 'no new file' }, now);
  return res;
}

export default async () => {
  const res = await tick({ store: getStore('gdelt-gkg'), healthStore: getStore(health.STORE) });
  console.log('[gdelt-gkg-tick]', JSON.stringify(res));
};

export const config = { schedule: '*/15 * * * *' };
