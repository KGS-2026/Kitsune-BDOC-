// ============================================================
// _lib/blobstore.js — Netlify Blobs for the CommonJS (Lambda-style) functions.
//
// p213. The .mjs functions get Blobs wired in for free. A CommonJS `exports.handler`
// runs in Lambda compatibility mode, where @netlify/blobs needs connectLambda(event)
// first (Netlify docs, "Lambda compatibility mode"). Same fallback as _snapshot.js:
// explicit SITE_ID + NETLIFY_BLOBS_TOKEN when neither wiring is there.
// Never throws: returns null when Blobs cannot be reached, so a caller can carry on
// without its cache. @netlify/blobs is required lazily because CI does not install it.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
'use strict';

let mod = null;
function blobs() {
  if (mod) return mod;
  try { mod = require('@netlify/blobs'); } catch (_) { mod = false; }
  return mod;
}

function store(name, event) {
  const b = blobs();
  if (!b) return null;
  if (event && event.blobs && typeof b.connectLambda === 'function') {
    try { b.connectLambda(event); } catch (_) { /* fall through to the other two ways */ }
  }
  try { return b.getStore(name); } catch (_) { /* not wired: try explicit credentials */ }
  const siteID = process.env.SITE_ID || process.env.NETLIFY_SITE_ID;
  const token = process.env.NETLIFY_BLOBS_TOKEN || process.env.NETLIFY_API_TOKEN || process.env.NETLIFY_AUTH_TOKEN;
  if (!siteID || !token) return null;
  try { return b.getStore({ name, siteID, token }); } catch (_) { return null; }
}

// Tests swap the module in.
function _setModule(m) { mod = m; }

module.exports = { store, _setModule };
