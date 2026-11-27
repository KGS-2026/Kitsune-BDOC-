/* BDOC auth fetch (p157)
 *
 * Attaches the signed-in user's Supabase access token to every same-origin call
 * to /.netlify/functions/* and /api/*, so netlify/functions/_lib/guard.js can
 * enforce tier SERVER-SIDE.
 *
 * Why a fetch wrapper instead of editing call sites: there are ~40 of them
 * across index.html and js/modules/*. Editing each one is 40 chances to miss a
 * gated endpoint, and every new layer added later would have to remember. One
 * wrapper covers all of them, now and in future.
 *
 * SECURITY INVARIANT — the token is attached ONLY to:
 *   - our own origin, on the function paths above
 *   - the local bridge on 127.0.0.1:9876 (its own separate pairing token)
 * It is never attached to USGS, NOAA, OpenSky, Cesium Ion, or any other host.
 * Getting this wrong would leak a session token to third parties, so the origin
 * check is deliberately strict and runs before anything else. It also keeps
 * supabase-js out of its own way: the client's token refresh comes through this
 * wrapper, and a foreign URL never reaches getSession().
 *
 * p162 — WHY THE WAIT FOR A TOKEN IS BOUNDED: until p162 this file read a global
 * that never existed, so it attached nothing and stripe-checkout 401ed every
 * customer. Fixing that put getSession() in front of every function call. With a
 * valid token that is a 15 µs storage read, but with an expired one it retries the
 * refresh for ~30 s while Supabase is unreachable. Unbounded, that held every feed
 * back 28 s and failed the link probe on a healthy uplink (measured, supabase-js
 * 2.118.0). So a stall costs one TOKEN_WAIT_MS, then calls go out as a guest until
 * it settles: the free map stays up, and guard.js still fails closed on paid layers.
 *
 * Every function fetch now calls getSession(), so never await one inside an
 * onAuthStateChange callback (p157 note in js/auth.js).
 *
 * Load order: AFTER js/auth.js (needs window.BDOC_Auth.client), BEFORE any layer
 * module that fetches.
 */
(function () {
  'use strict';

  if (window.__bdocAuthFetchInstalled) return;   // idempotent
  window.__bdocAuthFetchInstalled = true;

  var nativeFetch = window.fetch.bind(window);
  var FN_PATH = /^\/(?:\.netlify\/functions|api)\//;
  var LINK_PROBE = '/.netlify/functions/ping';
  var TOKEN_WAIT_MS = 3000;     // callers' own timeouts start at 5 s
  var CLIENT_WAIT_MS = 4000;    // p212: longest a guarded 401 waits for auth.js to make its client
  var sessionStalled = false;   // a getSession() outlived TOKEN_WAIT_MS and is still running

  function parseUrl(input) {
    try {
      var raw = typeof input === 'string' ? input
              : (input && input.url) ? input.url
              : String(input);
      return new URL(raw, location.href);
    } catch (_) { return null; }
  }

  function isOurFunction(u) {
    return !!u && u.origin === location.origin && FN_PATH.test(u.pathname);
  }

  function isLocalBridge(u) {
    return !!u
      && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')
      && (u.port === '9876');
  }

  function bridgeToken() {
    try { return localStorage.getItem('bdoc_bridge_token') || ''; }
    catch (_) { return ''; }
  }

  async function currentToken() {
    var timer;
    try {
      var c = window.BDOC_Auth && window.BDOC_Auth.client;
      if (!c || !c.auth || sessionStalled) return null;
      // getSession() refreshes the token if it is close to expiry.
      var read = c.auth.getSession();
      var res = await Promise.race([read, new Promise(function (done) {
        timer = setTimeout(done, TOKEN_WAIT_MS);
      })]);
      if (!res) {
        if (!sessionStalled) console.warn('[auth-fetch] session read stalled, calling functions as a guest');
        sessionStalled = true;
        var settled = function () { sessionStalled = false; };
        read.then(settled, settled);
        return null;
      }
      return (res.data && res.data.session && res.data.session.access_token) || null;
    } catch (_) { return null; }
    finally { clearTimeout(timer); }
  }

  window.fetch = async function (input, init) {
    var u = parseUrl(input);

    // Local IPC bridge: send its pairing token, never the Supabase JWT.
    if (isLocalBridge(u)) {
      var bt = bridgeToken();
      if (!bt) return nativeFetch(input, init);
      var bh = new Headers((init && init.headers) || undefined);
      bh.set('X-BDOC-Bridge', bt);
      return nativeFetch(input, Object.assign({}, init || {}, { headers: bh }));
    }

    // Anything that is not our own function endpoint goes through untouched, and so
    // does the link probe: it has to measure the uplink, not Supabase.
    if (!isOurFunction(u) || u.pathname === LINK_PROBE) return nativeFetch(input, init);

    var token = await currentToken();
    if (!token) {
      // guest: guard allows recon layers. p212: the paid proxies are now guarded, and a
      // call fired before auth.js has made its client (boot: proxy-adsb on the phone
      // dashboard, saved paid layers restored early) goes out as a guest and gets 401.
      // On the guard's own 401 only, wait for the client once and retry with the token.
      // A Request object's body can be read only once, so those are not retried.
      var res = await nativeFetch(input, init);
      if (res.status !== 401 || !isGuard401(res) || (typeof Request !== 'undefined' && input instanceof Request)) return tierEvent(res, u);
      token = await tokenAfterBoot();
      if (!token) return res;
      return tierEvent(await nativeFetch(input, withAuth(input, init, token)), u);
    }
    return tierEvent(await nativeFetch(input, withAuth(input, init, token)), u);
  };

  function isGuard401(res) {
    try { return res.headers && res.headers.get('X-BDOC-Guard') === 'auth'; } catch (_) { return false; }
  }

  // Waits (bounded) for auth.js to create its Supabase client, then reads the token.
  async function tokenAfterBoot() {
    var waited = 0;
    while (!(window.BDOC_Auth && window.BDOC_Auth.client) && waited < CLIENT_WAIT_MS) {
      await new Promise(function (r) { setTimeout(r, 100); });
      waited += 100;
    }
    return currentToken();
  }

  // p212: 402 from the guard = signed in, but the server's plan does not include this
  // layer (subscription lapsed, or the 30-day offline tier cache is ahead of the server).
  // Tell auth.js so it re-reads the plan and locks the layer instead of failing quietly.
  function tierEvent(res, u) {
    try {
      if (res && res.status === 402 && res.headers && res.headers.get('X-BDOC-Guard') === 'tier' &&
          typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('bdoc:tier-denied', { detail: { path: u && u.pathname } }));
      }
    } catch (_) {}
    return res;
  }

  function withAuth(input, init, token) {
    var headers = new Headers(
      (init && init.headers) ||
      (typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined)
    );
    if (!headers.has('Authorization')) headers.set('Authorization', 'Bearer ' + token);

    if (typeof Request !== 'undefined' && input instanceof Request) {
      return new Request(input, Object.assign({}, init || {}, { headers: headers }));
    }
    return Object.assign({}, init || {}, {
      headers: headers,
      credentials: 'same-origin'
    });
  }

  // Exposed for tests / debugging.
  window.BDOCAuthFetch = { isOurFunction: isOurFunction, isLocalBridge: isLocalBridge };
})();
