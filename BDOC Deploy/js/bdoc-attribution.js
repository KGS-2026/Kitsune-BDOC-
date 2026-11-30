// p225: remember which tagged link brought this browser in, so a signup and a
// checkout can say which link they came from.
//
// What it keeps: the five utm_* tags from the address bar, cleaned, plus the day
// they were seen. Two copies: "first" (the link that found this person, kept for
// 90 days and never overwritten) and "last" (the most recent tagged link).
// Where it keeps them: this browser's localStorage, key bdoc_attr_v1. Nothing is
// sent anywhere by this file. js/auth.js reads BDOC_Attribution.flat() and sends
// the tags only when the person creates an account (Supabase user_metadata) or
// starts a checkout (Stripe Checkout metadata). Plausible reads the same tags
// from the address bar on its own; this file does not talk to Plausible.
//
// It never removes the tags from the address bar, because Plausible reads them
// after this runs. Load it in <head>, before anything rewrites the URL.
(function () {
  'use strict';
  var KEY = 'bdoc_attr_v1';
  var DAYS = 90;
  var FIELDS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];

  // Lower case, letters, digits and . _ ~ - only, at most 64 characters. Anything
  // else is dropped rather than escaped, so a hostile link can't plant markup or
  // a long string in Stripe or Supabase.
  function clean(v) {
    return String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9._~-]/g, '').slice(0, 64);
  }

  function store() {
    try { return window.localStorage; } catch (_) { return null; }
  }

  function read() {
    var ls = store();
    if (!ls) return null;
    try {
      var s = JSON.parse(ls.getItem(KEY) || 'null');
      if (s && typeof s === 'object' && s.exp > Date.now()) return s;
      if (s) ls.removeItem(KEY);
    } catch (_) {}
    return null;
  }

  function tagsFrom(search) {
    var q;
    try { q = new URLSearchParams(search || ''); } catch (_) { return null; }
    var t = {}, any = false;
    for (var i = 0; i < FIELDS.length; i++) {
      var v = clean(q.get(FIELDS[i]));
      if (v) { t[FIELDS[i]] = v; any = true; }
    }
    if (!any) return null;
    t.seen = new Date().toISOString().slice(0, 10);
    return t;
  }

  function capture(search) {
    var t = tagsFrom(search);
    if (!t) return false;
    var ls = store();
    if (!ls) return false;
    var cur = read();
    var next = {
      first: (cur && cur.first) || t,
      last: t,
      exp: (cur && cur.first && cur.exp) || (Date.now() + DAYS * 864e5)
    };
    try { ls.setItem(KEY, JSON.stringify(next)); return true; } catch (_) { return false; }
  }

  // Flat, Stripe-safe fields: utm_* is the last tagged link, first_utm_* the first.
  // Keys stay under Stripe's 40-character limit and values under 64 characters.
  function flat() {
    var s = read();
    var o = {};
    if (!s) return o;
    for (var i = 0; i < FIELDS.length; i++) {
      var f = FIELDS[i];
      if (s.last && s.last[f]) o[f] = clean(s.last[f]);
      if (s.first && s.first[f]) o['first_' + f] = clean(s.first[f]);
    }
    if (s.first && s.first.seen) o.first_seen = clean(s.first.seen);
    if (s.last && s.last.seen) o.last_seen = clean(s.last.seen);
    return o;
  }

  try { capture(window.location && window.location.search); } catch (_) {}

  window.BDOC_Attribution = {
    FIELDS: FIELDS.slice(),
    clean: clean,
    capture: capture,
    flat: flat,
    has: function () { var o = flat(); for (var k in o) { if (k !== 'first_seen' && k !== 'last_seen') return true; } return false; }
  };
})();
