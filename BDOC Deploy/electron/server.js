// KGS BDOC — Local API Server (Electron)
// Replaces Netlify Functions for offline/desktop operation.
// Serves static files AND proxies API calls. Caches responses to disk
// so last-known data is available when the grid goes down.

const express   = require('express');
const path      = require('path');
const fs        = require('fs');
const crypto    = require('crypto');
const os        = require('os');

const FN_DIR = path.join(__dirname, '..', 'netlify', 'functions');

// Disk cache dir for API responses
const CACHE_DIR = path.join(os.homedir(), '.bdoc', 'cache');

// ── Simple disk cache ─────────────────────────────────────────────────────────
// Named by hash: a cut-off readable name let two long queries share one file.
function cacheFile(key) {
  return path.join(CACHE_DIR, 'fn_' + crypto.createHash('sha1').update(key).digest('hex') + '.json');
}
function diskRead(key) {
  try { return JSON.parse(fs.readFileSync(cacheFile(key), 'utf8')); } catch { return null; }
}
function diskWrite(key, entry) {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(cacheFile(key), JSON.stringify(entry));
  } catch (e) { console.warn('[Cache write]', e.message); }
}

// ── The site's own functions, run in-process ──────────────────────────────────
// This file used to carry its own copy of each proxy. The copies drifted from the functions the
// page is written against: satellites and fires came back as one quoted string, every GDACS
// layer got floods, and searches ignored the query. Running the real function keeps the answer
// the same as the site's. What is added here is the disk copy for when the network is gone.
const OPEN_FNS = ['proxy-celestrak', 'proxy-gdelt', 'proxy-gdacs', 'proxy-aw', 'proxy-cisa', 'proxy-swpc',
  'proxy-polymarket', 'proxy-treasury', 'proxy-adsb', 'proxy-firms', 'proxy-status', 'proxy-osrm',
  'proxy-newsgeo', 'gov-alert', 'cyber-incidents'];
// Plan-only on the site. Here they need the same signed-in plan, or this machine's unlock file.
const PLAN_FNS = ['proxy-watch', 'proxy-mecams', 'proxy-signals', 'proxy-eu'];
const LIVE_FNS = 'https://kgsbdoc.netlify.app/.netlify/functions/';

const header = (res, name) => {
  const k = Object.keys(res.headers || {}).find(h => h.toLowerCase() === name);
  return k ? String(res.headers[k]) : '';
};
async function fromSite(pathAndQuery, type) {
  const r = await fetch(LIVE_FNS + pathAndQuery, { signal: AbortSignal.timeout(20000) });
  return { statusCode: r.status, headers: { 'content-type': type, 'cache-control': r.headers.get('cache-control') || '' }, body: await r.text() };
}
const maxAgeMs = (res) => {
  const m = /max-age=(\d+)/.exec(header(res, 'cache-control'));
  return m ? Number(m[1]) * 1000 : 0;
};

function send(res, r, stale) {
  res.status(r.statusCode).set('Cache-Control', 'no-store');
  for (const n of ['content-type', 'x-bdoc-guard', 'x-bdoc-source']) { const v = header(r, n); if (v) res.set(n, v); }
  if (stale) res.set('X-BDOC-Stale', '1');
  res.end(r.isBase64Encoded ? Buffer.from(r.body || '', 'base64') : String(r.body == null ? '' : r.body));
}

// call() gives a Netlify-style answer. Order: a fresh disk copy, then live, then the last good copy.
async function answer(res, key, call, { useFresh = true, failed = () => false } = {}) {
  const kept = diskRead(key);
  if (useFresh && kept && Date.now() - kept.ts < kept.fresh) return send(res, kept.r);
  let r = null;
  try { r = await call(); } catch (e) { console.warn('[local fn]', key.slice(0, 80), e.message); }
  const bad = !r || r.statusCode >= 500 || r.statusCode === 429 || failed(r);
  if (bad && kept) return send(res, kept.r, true);
  if (!r || (bad && r.statusCode >= 500)) return res.status(503).json({ error: 'Offline — no cached data available', offline: true });
  if (r.statusCode === 200 && !bad) {
    diskWrite(key, { ts: Date.now(), fresh: maxAgeMs(r), r: { statusCode: 200, headers: r.headers, body: r.body, isBase64Encoded: !!r.isBase64Encoded } });
  }
  return send(res, r);
}

function queryKey(name, query) {
  return name + '?' + Object.keys(query).sort().map(k => k + '=' + query[k]).join('&');
}

// ── Build Express app ─────────────────────────────────────────────────────────
// unlocked(): true when this machine opens every layer (the unlock file, see main.js).
function createServer({ unlocked = () => false } = {}) {
  const app = express();
  // p248 MI-fix (crew-2): loopback Express had no Host validation — a DNS-rebound web page
  // could reach 127.0.0.1:9080 cross-origin and abuse local proxies as open relay/SSRF pivot.
  app.use(function hostGuard(req, res, next) {
    const host = String(req.headers.host || '').split(':')[0].toLowerCase();
    if (host !== 'localhost' && host !== '127.0.0.1') return res.status(403).json({ error: 'Forbidden' });
    next();
  });
  const STATIC_DIR = path.join(__dirname, '..');

  // ── Health check ─────────────────────────────────────────────────────────────
  app.get('/api/health', (_, res) => res.json({
    status: 'ok', mode: 'electron-offline', version: '8.0', ts: Date.now()
  }));

  // ── Public client config ──────────────────────────────────────────────────────
  // Nothing served this, so the SPA fallback answered with index.html, Supabase never
  // initialized, and the sign-in form could not work. The last copy is kept for offline use.
  app.get('/.netlify/functions/config', (req, res) => answer(res, 'config', () => fromSite('config', 'application/json')));

  // The guard checks a token with the site's public Supabase key, which only the config has here.
  function learnPublicKey() {
    if (process.env.SUPABASE_ANON_KEY) return;
    try {
      const key = JSON.parse(diskRead('config').r.body).supabase_anon_key;
      if (key) process.env.SUPABASE_ANON_KEY = key;
    } catch { /* not fetched yet */ }
  }

  function event(req, headers) {
    return { httpMethod: 'GET', path: req.path, queryStringParameters: { ...req.query }, headers };
  }

  for (const fn of OPEN_FNS) {
    app.get('/.netlify/functions/' + fn, (req, res) => answer(res, queryKey(fn, req.query), () => {
      // NASA wants a key for fires. Without one on this machine, the site's free answer is used.
      if (fn === 'proxy-firms' && !process.env.NASA_FIRMS_KEY) {
        return fromSite(fn + '?' + new URLSearchParams(req.query), 'text/plain');
      }
      const mod = require(path.join(FN_DIR, fn + '.js'));
      return (mod.inner || mod.handler)(event(req, {}));
    }, {
      // A feed that failed upstream answers 200 with nothing in it, marked no-store.
      failed: r => r.statusCode === 200 && /no-store/.test(header(r, 'cache-control'))
    }));
  }

  for (const fn of PLAN_FNS) {
    app.get('/.netlify/functions/' + fn, (req, res) => {
      const open = unlocked();
      return answer(res, queryKey(fn, req.query), () => {
        const mod = require(path.join(FN_DIR, fn + '.js'));
        if (open) return mod.inner(event(req, {}));
        learnPublicKey();
        return mod.handler(event(req, { authorization: req.headers.authorization || '' }));
      }, { useFresh: open }); // the plan is checked on every call, so no shortcut past it
    });
  }

  // A function with no local version must say so. The SPA fallback below would answer 200
  // with a page of HTML, and every layer would then fail trying to parse it.
  app.all('/.netlify/functions/*', (_, res) => res.status(503).json({ error: 'Offline', offline: true }));

  // Bundled CDN files. Scripts load with crossorigin, so they need this header for SRI.
  app.use('/vendor', express.static(path.join(__dirname, 'vendor'), {
    setHeaders: (res) => res.setHeader('Access-Control-Allow-Origin', '*')
  }));

  // ── Serve static BDOC files ───────────────────────────────────────────────────
  app.use(express.static(STATIC_DIR, {
    // Only a file asked for by version may be kept for good. Without one, the copy from before an
    // update kept running after it.
    setHeaders: (res, filePath) => {
      const versioned = /[?&]v=/.test(res.req.url);
      if (/\.(js|css)$/.test(filePath)) {
        res.setHeader('Cache-Control', versioned ? 'public, max-age=31536000, immutable' : 'no-cache');
      }
    }
  }));

  // SPA fallback
  app.get('*', (req, res) => {
    // A missing file must be a 404. Answering with the page made its loader fail on parsing HTML.
    if (/^\/(data|js|css|assets|vendor|electron|plugins)\//.test(req.path)) return res.status(404).end();
    res.sendFile(path.join(STATIC_DIR, 'index.html'));
  });

  return require('http').createServer(app);
}

module.exports = { createServer };
