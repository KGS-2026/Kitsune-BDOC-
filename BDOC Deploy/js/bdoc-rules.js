// ============================================================
// BDOC ALERT RULES — p217
// Any BQL query becomes a standing rule:
//   "new"   — tell me about each new thing that matches (first run sets the baseline)
//   "count" — tell me when the number of matches crosses N (fires once per crossing)
// with a throttle so a busy rule can't flood. Rules run in the browser every 60 s
// against the live object index; every firing is logged (bdoc_rule_log) so there is an
// alert history. Server-side delivery (push/Discord/Slack/webhook while the tab is
// closed) is the next step and listens for the same 'bdoc:rule-fired' event.
// Pure evaluate() for node:test; storage is injectable.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
(function (root) {
  'use strict';
  const KEY = 'bdoc_rules_v1', LOG_KEY = 'bdoc_rule_log_v1';
  const MAX_RULES = 25, MAX_LOG = 200, SEEN_TTL_MS = 24 * 36e5, TICK_MS = 60000;

  function uid() { return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function normalizeRule(r) {
    r = r || {};
    return {
      id: r.id || uid(),
      name: String(r.name || r.query || 'Rule').slice(0, 80),
      query: String(r.query || '').slice(0, 500),
      mode: r.mode === 'count' ? 'count' : 'new',
      threshold: Math.max(1, Math.min(100000, parseInt(r.threshold, 10) || 1)),
      throttleMin: Math.max(1, Math.min(1440, parseInt(r.throttleMin, 10) || 15)),
      enabled: r.enabled !== false,
      places: r.places && typeof r.places === 'object' ? r.places : {},
      created: +r.created || Date.now(),
      lastFired: +r.lastFired || 0,
      lastRun: +r.lastRun || 0,
      lastTotal: +r.lastTotal || 0,
      above: !!r.above,
      baselined: !!r.baselined,
      seen: r.seen && typeof r.seen === 'object' ? r.seen : {}
    };
  }

  // Returns { fire, newMatches[], total, reason, state } — state is the rule's next state;
  // the caller saves it. Never mutates the rule passed in.
  function evaluate(rule, objects, ctx, now, Q) {
    Q = Q || (root && root.BDOCQuery);
    now = now || Date.now();
    const r = normalizeRule(rule);
    const c = Object.assign({}, ctx || {}, { now, places: Object.assign({}, (ctx && ctx.places) || {}, r.places) });
    const res = Q.run(r.query, objects, c);
    const all = res.total > res.matches.length ? Q.run(Object.assign({}, res.parsed, { limit: 5000 }), objects, c).matches : res.matches;
    const state = Object.assign({}, r, { seen: Object.assign({}, r.seen), lastRun: now, lastTotal: res.total });
    const throttled = now - r.lastFired < r.throttleMin * 6e4;
    let fire = false, reason = '', newMatches = [];

    if (r.mode === 'new') {
      const fresh = all.filter(o => !(o.id in state.seen));
      if (!r.baselined) {
        all.forEach(o => { state.seen[o.id] = now; });
        state.baselined = true;
        reason = 'baseline: ' + all.length + ' already matching';
      } else if (fresh.length && !throttled) {
        fire = true; newMatches = fresh;
        fresh.forEach(o => { state.seen[o.id] = now; });
        reason = fresh.length + ' new';
      } else if (fresh.length) {
        reason = fresh.length + ' new, held by the ' + r.throttleMin + ' min throttle';
      }
      // refresh still-matching ids, forget ones gone for a day (so a ship that leaves and comes back alerts again)
      all.forEach(o => { if (o.id in state.seen && !newMatches.includes(o)) state.seen[o.id] = Math.max(state.seen[o.id], now); });
      for (const id in state.seen) if (now - state.seen[id] > SEEN_TTL_MS) delete state.seen[id];
      const ids = Object.keys(state.seen);
      if (ids.length > 20000) ids.sort((a, b) => state.seen[a] - state.seen[b]).slice(0, ids.length - 20000).forEach(id => delete state.seen[id]);
    } else {
      const isAbove = res.total >= r.threshold;
      if (isAbove && !r.above && !throttled) { fire = true; newMatches = all.slice(0, 50); reason = res.total + ' match (threshold ' + r.threshold + ')'; state.above = true; }
      else if (isAbove && !r.above) { reason = 'over threshold, held by throttle'; }
      else if (!isAbove) state.above = false;
    }
    if (fire) state.lastFired = now;
    return { fire, newMatches, total: res.total, reason, unresolved: res.unresolved, state };
  }

  function memStorage() { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; } }; }
  function makeStore(storage) {
    storage = storage || (root && root.localStorage) || memStorage();
    const read = (k, d) => { try { const v = JSON.parse(storage.getItem(k) || 'null'); return v == null ? d : v; } catch (_) { return d; } };
    const write = (k, v) => { try { storage.setItem(k, JSON.stringify(v)); return true; } catch (_) { return false; } };
    return {
      list: () => (read(KEY, []) || []).map(normalizeRule),
      save(rules) { return write(KEY, rules.slice(0, MAX_RULES).map(normalizeRule)); },
      add(rule) {
        const rules = this.list();
        if (rules.length >= MAX_RULES) return { ok: false, error: 'You have ' + MAX_RULES + ' rules, the most this browser keeps. Delete one first.' };
        const r = normalizeRule(rule);
        if (!r.query) return { ok: false, error: 'A rule needs a query' };
        rules.push(r); this.save(rules);
        return { ok: true, rule: r };
      },
      update(id, patch) { const rules = this.list(); const i = rules.findIndex(r => r.id === id); if (i < 0) return false; rules[i] = normalizeRule(Object.assign({}, rules[i], patch)); this.save(rules); return true; },
      remove(id) { const rules = this.list().filter(r => r.id !== id); this.save(rules); },
      log: () => read(LOG_KEY, []),
      appendLog(entry) { const l = read(LOG_KEY, []); l.unshift(entry); write(LOG_KEY, l.slice(0, MAX_LOG)); }
    };
  }

  // ---------- page runner ----------
  let _timer = null, _store = null;
  function store() { return _store || (_store = makeStore()); }
  function viewBox() {
    try { const V = root.V, C = root.Cesium; const r = V.camera.computeViewRectangle(); if (!r) return null; return { w: C.Math.toDegrees(r.west), s: C.Math.toDegrees(r.south), e: C.Math.toDegrees(r.east), n: C.Math.toDegrees(r.north) }; } catch (_) { return null; }
  }
  function zones() {
    const z = [];
    try { (root.WatchZones && root.WatchZones.zones || []).forEach(x => z.push({ name: x.name, lat: x.lat, lon: x.lon, radKm: x.radKm })); } catch (_) { }
    return z;
  }
  function notify(rule, out) {
    const top = out.newMatches.slice(0, 3).map(o => o.name).join(', ');
    const text = rule.name + ': ' + out.reason + (top ? ' (' + top + (out.newMatches.length > 3 ? ', …' : '') + ')' : '');
    const esc = root.esc || (s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])));
    try { if (typeof root.af === 'function') root.af('var(--yl)', '\u{1F514} RULE ' + esc(text)); } catch (_) { }
    try {
      if (root.Notification && root.Notification.permission === 'granted' && root.document && root.document.hidden)
        new root.Notification('BDOC rule: ' + rule.name, { body: out.reason + (top ? '\n' + top : ''), tag: 'bdoc-rule-' + rule.id });
    } catch (_) { }
    store().appendLog({ ts: Date.now(), rule: rule.id, name: rule.name, query: rule.query, reason: out.reason, ids: out.newMatches.slice(0, 50).map(o => o.id), names: out.newMatches.slice(0, 10).map(o => o.name) });
    try { root.dispatchEvent(new root.CustomEvent('bdoc:rule-fired', { detail: { rule: { id: rule.id, name: rule.name, query: rule.query }, reason: out.reason, matches: out.newMatches.slice(0, 50).map(o => ({ id: o.id, type: o.type, name: o.name, lat: o.lat, lon: o.lon, ts: o.ts, src: o.src })) } })); } catch (_) { }
  }
  function tick() {
    const Ont = root.BDOCOntology, Q = root.BDOCQuery;
    if (!Ont || !Q) return;
    const rules = store().list();
    if (!rules.some(r => r.enabled)) return;
    const objs = Ont.snapshot(true);
    const ctx = { view: viewBox(), zones: zones(), me: root._bdocMe || null };
    const next = rules.map(r => {
      if (!r.enabled) return r;
      let out;
      try { out = evaluate(r, objs, ctx, Date.now(), Q); } catch (e) { console.warn('[BDOC rules]', r.name, e); return r; }
      if (out.fire) notify(r, out);
      return out.state;
    });
    store().save(next);
  }
  function start() { if (_timer || !root.setInterval) return; _timer = root.setInterval(tick, TICK_MS); root.setTimeout(tick, 5000); }
  function stop() { if (_timer) { root.clearInterval(_timer); _timer = null; } }

  const api = { evaluate, normalizeRule, makeStore, memStorage, store, tick, start, stop, MAX_RULES, VERSION: 'p217' };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.BDOCRules = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
