// ============================================================
// _lib/gkg-pool.js — read the 24 h GDELT GKG pool from a CommonJS function.
//
// p213. gdelt-gkg-tick keeps the last 26 h of security-relevant GKG stories in Netlify
// Blobs ('gdelt-gkg' / 'pool'). proxy-newsgeo and proxy-carrier-outages read it here in
// place of Google News RSS, whose terms allow personal, non-commercial use only.
// GDELT is free for commercial use with a citation.
// Never throws and never waits longer than `ms`: null means "no pool right now".
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
'use strict';
const blobstore = require('./blobstore');

async function readPool(event, opts = {}) {
  const ms = opts.ms || 3000;
  const st = opts.store || blobstore.store('gdelt-gkg', event);
  if (!st) return null;
  let timer = null;
  try {
    const p = await Promise.race([
      st.get('pool', { type: 'json' }),
      new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('pool read timeout')), ms); })
    ]);
    return p && Array.isArray(p.recs) ? p : null;
  } catch (_) {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

module.exports = { readPool };
