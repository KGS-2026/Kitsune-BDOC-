// bdoc-alerts.js — p218: "Text me when something happens near here."
//
// Sets up radius alerts that reach a person with BDOC closed and without web push:
// Telegram, the ntfy app, email, a Discord or Slack channel, a signed webhook for a SOC,
// and Signal or SMS where the deploy has them switched on. The server half is
// netlify/functions/alerts-subscribe.mjs (setup) and radius-alerts-tick.mjs (sending).
//
// Opened from Settings > Alerts, from the TEXT ME button on a search result (p217), and
// from chat ("text me alerts"). The subscription's id and manage token stay in this
// browser only (localStorage), so the person can manage it later without an account.
// The page's fetch wrapper (bdoc-auth-fetch.js) adds the Supabase token when signed in,
// which is how the server knows the plan.
// (c) 2026 Kitsune Global Solutions LLC
(function (root) {
  'use strict';
  const API = '/.netlify/functions/alerts-subscribe';
  const KEY = 'bdoc_alert_sub_v1';
  const STAMP_MS = 7 * 864e5;
  const LABEL = { telegram: 'Telegram', ntfy: 'ntfy app', email: 'Email', discord: 'Discord channel', slack: 'Slack channel', webhook: 'Webhook (SOC)', signal: 'Signal', sms: 'Text message (SMS)' };
  const FIELDS = {
    telegram: [],
    ntfy: [{ k: 'topic', ph: 'Topic (blank: BDOC picks one nobody can guess)' }],
    email: [{ k: 'to', ph: 'you@example.com', type: 'email' }],
    discord: [{ k: 'url', ph: 'https://discord.com/api/webhooks/...' }],
    slack: [{ k: 'url', ph: 'https://hooks.slack.com/services/...' }],
    webhook: [{ k: 'url', ph: 'https://your-soc.example/bdoc' }],
    signal: [{ k: 'number', ph: '+1 555 010 0199', type: 'tel' }],
    sms: [{ k: 'number', ph: '+1 555 010 0199', type: 'tel' }]
  };

  const escH = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  // ── Pure helpers (tests/release-p218.test.js) ───────────────────────────
  function saved(storage) {
    try { const v = JSON.parse((storage || root.localStorage).getItem(KEY) || 'null'); return v && /^[0-9a-f]{12}$/.test(v.id) && v.manage ? v : null; } catch (_) { return null; }
  }
  function save(storage, v) { try { (storage || root.localStorage).setItem(KEY, JSON.stringify(v)); } catch (_) { } }
  function forget(storage) { try { (storage || root.localStorage).removeItem(KEY); } catch (_) { } }

  // Form values → the create body the server expects.
  function createBody(f) {
    const zone = { id: 'z1', name: String(f.name || '').trim().slice(0, 60), lat: +f.lat, lon: +f.lon, radKm: Math.round(+f.radKm || 50) };
    if (f.filter && String(f.filter).trim()) zone.filter = String(f.filter).trim();
    const channel = { kind: f.kind };
    (FIELDS[f.kind] || []).forEach(x => { if (f[x.k] != null && String(f[x.k]).trim()) channel[x.k] = String(f[x.k]).trim(); });
    return {
      action: 'create', zones: [zone], channel,
      prefs: { level: f.level === 'all' ? 'all' : 'serious', quake: !!f.quake, weather: !!f.weather, fire: !!f.fire, air: !!f.air, conflict: !!f.conflict }
    };
  }

  // A p217 query like near:"Norfolk"~80km becomes a prefilled area, and the rest of the
  // query becomes the zone filter.
  function fromQuery(bql, places) {
    const out = {};
    const m = /near:(?:"([^"]+)"|(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)|(\S+?))~?(\d+(?:\.\d+)?)?(km|mi|nm|m)?(?=\s|$)/i.exec(String(bql || ''));
    if (m) {
      const unit = (m[6] || 'km').toLowerCase(), r = m[5] ? +m[5] : 50;
      out.radKm = Math.round(unit === 'mi' ? r * 1.609 : unit === 'nm' ? r * 1.852 : unit === 'm' ? r / 1000 : r);
      if (m[2] != null) { out.lat = +m[2]; out.lon = +m[3]; out.name = (+m[2]).toFixed(2) + ', ' + (+m[3]).toFixed(2); }
      else {
        const name = m[1] || m[4];
        const p = places && places[String(name).toLowerCase()];
        if (p) { out.lat = p.lat; out.lon = p.lon; }
        out.name = name;
      }
    }
    // Radius alerts carry quakes, NWS warnings, fires, emergency squawks and reported
    // violence. A query's type picks which of those to tick; only clauses those alerts
    // can answer (magnitude, squawk, altitude) become the zone filter.
    const TYPE = { quake: 'quake', earthquake: 'quake', eq: 'quake', fire: 'fire', fires: 'fire', air: 'air', aircraft: 'air', conflict: 'conflict', battle: 'conflict', weather: 'weather' };
    const only = [];
    String(bql || '').replace(/\btype:([a-z|]+)/ig, (_, t) => { t.toLowerCase().split('|').forEach(x => { if (TYPE[x] && only.indexOf(TYPE[x]) < 0) only.push(TYPE[x]); }); return ''; });
    if (only.length) out.only = only;
    const keep = (String(bql || '').match(/\b(?:mag|magnitude|squawk|alt|altitude)(?:[:=]|[<>]=?)\S+/ig) || []);
    if (keep.length) out.filter = keep.join(' ').slice(0, 200);
    return out;
  }

  // ── Network ─────────────────────────────────────────────────────────────
  async function call(body) {
    const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' });
    let j = {};
    try { j = await r.json(); } catch (_) { }
    if (!r.ok || j.error) throw new Error(j.error || ('HTTP ' + r.status));
    return j;
  }
  let _config = null;
  async function config() {
    if (_config) return _config;
    const r = await fetch(API + '?config=1', { cache: 'no-store' });
    _config = await r.json();
    return _config;
  }

  // ── UI ──────────────────────────────────────────────────────────────────
  const CSS = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);z-index:9800;width:400px;max-width:94vw;max-height:88vh;overflow:auto;' +
    'background:var(--glass-fill,rgba(15,17,21,.72));-webkit-backdrop-filter:var(--glass-blur,blur(10px));backdrop-filter:var(--glass-blur,blur(10px));' +
    'border:1px solid var(--glass-hairline,rgba(255,255,255,.10));border-radius:var(--glass-radius,14px);box-shadow:var(--glass-shadow,0 8px 32px rgba(0,0,0,.3));' +
    'padding:18px 20px;font-family:var(--m,monospace);font-size:10px;color:var(--t2,#c9ccd2)';
  const IN = 'width:100%;box-sizing:border-box;margin:3px 0 8px;padding:6px 8px;background:rgba(255,255,255,.05);border:1px solid var(--glass-hairline,rgba(255,255,255,.12));border-radius:8px;color:var(--t1,#fff);font:inherit';
  const BT = 'padding:6px 12px;margin:4px 6px 0 0;background:rgba(45,114,210,.18);border:1px solid rgba(45,114,210,.45);border-radius:8px;color:var(--t1,#fff);font:inherit;cursor:pointer';
  const LB = 'display:block;color:var(--t3,#8a8f98);font-size:8px;letter-spacing:.6px;text-transform:uppercase;margin-top:4px';

  function el() { return root.document.getElementById('bdocAlertsModal'); }
  function close() { const e = el(); if (e) e.remove(); }
  function shell(title, inner) {
    close();
    const d = root.document.createElement('div');
    d.id = 'bdocAlertsModal';
    d.setAttribute('role', 'dialog');
    d.setAttribute('aria-label', title);
    d.style.cssText = CSS;
    d.innerHTML = '<div style="display:flex;align-items:center;margin-bottom:10px"><b style="flex:1;color:var(--t1,#fff);font-size:12px;letter-spacing:.5px">' + escH(title) + '</b>' +
      '<button aria-label="Close" style="background:none;border:none;color:var(--t3);font-size:16px;cursor:pointer" onclick="BDOCAlerts.close()">×</button></div>' + inner;
    root.document.body.appendChild(d);
    return d;
  }
  function msgLine(text, warn) {
    const m = root.document.getElementById('bdocAlertsMsg');
    if (m) { m.textContent = text || ''; m.style.color = warn ? 'var(--yl,#f5a524)' : 'var(--gn,#3fb950)'; }
  }

  function mapCenter() {
    try {
      const V = root.V, C = root.Cesium;
      const c = root.document.getElementById('cesiumContainer') || V.canvas;
      const p = V.camera.pickEllipsoid(new C.Cartesian2(c.clientWidth / 2, c.clientHeight / 2));
      if (!p) return null;
      const g = C.Cartographic.fromCartesian(p);
      return { lat: +C.Math.toDegrees(g.latitude).toFixed(4), lon: +C.Math.toDegrees(g.longitude).toFixed(4) };
    } catch (_) { return null; }
  }

  async function open(pre) {
    const s = saved();
    if (s && !(pre && pre.fresh)) return manage();
    const p = pre || {};
    let cfg;
    try { cfg = await config(); } catch (_) { cfg = { enabled: ['ntfy', 'discord', 'slack', 'webhook'], costs: {} }; }
    const zones = (root.WatchZones && root.WatchZones.zones) || [];
    const c = (p.lat != null) ? p : (mapCenter() || { lat: 0, lon: 0 });
    const zoneOpts = '<option value="">Map center' + (p.name ? ' (' + escH(p.name) + ')' : '') + '</option>' +
      zones.map((z, i) => '<option value="' + i + '">' + escH(z.name) + ' (' + Math.round(z.radKm) + ' km)</option>').join('');
    const kinds = (cfg.enabled || []).filter(k => LABEL[k]);
    const kindOpts = kinds.map(k => '<option value="' + k + '">' + LABEL[k] + ((cfg.costs && cfg.costs[k]) ? ' · ' + escH(cfg.costs[k].cash) : '') + '</option>').join('');
    const chk = (id, on, text) => '<label style="display:block;margin:3px 0;cursor:pointer"><input type="checkbox" id="' + id + '"' + (on ? ' checked' : '') + '> ' + text + '</label>';
    shell('Text me alerts', '<div style="color:var(--t3);line-height:1.5;margin-bottom:8px">Alerts reach you with BDOC closed. Pick an area, what matters, and where to send it.</div>' +
      '<span style="' + LB + '">Area</span><select id="baZone" style="' + IN + '">' + zoneOpts + '</select>' +
      '<div style="display:flex;gap:6px"><div style="flex:2"><span style="' + LB + '">Name</span><input id="baName" style="' + IN + '" maxlength="60" value="' + escH(p.name || 'My area') + '"></div>' +
      '<div style="flex:1"><span style="' + LB + '">Radius km</span><input id="baRad" type="number" min="5" max="500" style="' + IN + '" value="' + escH(p.radKm || 50) + '"></div></div>' +
      '<input type="hidden" id="baLat" value="' + escH(c.lat) + '"><input type="hidden" id="baLon" value="' + escH(c.lon) + '">' +
      '<span style="' + LB + '">Alert on</span>' +
      chk('baQuake', true, 'Earthquakes') + chk('baWx', true, 'NWS weather warnings (US)') + chk('baFire', true, 'Wildfires (satellite detections)') +
      chk('baAir', true, 'Aircraft squawking emergency or hijack') + chk('baConf', !!p.conflict, 'News reports of violence (unconfirmed)') +
      '<div style="color:var(--t3);line-height:1.4;margin:2px 0 4px">Search rules for anything else (military aircraft, dark ships) run while BDOC is open.</div>' +
      '<span style="' + LB + '">How much</span><select id="baLevel" style="' + IN + '"><option value="serious">Serious only</option><option value="all">Everything</option></select>' +
      '<span style="' + LB + '">Filter (optional, Operator and up)</span><input id="baFilter" style="' + IN + '" placeholder="mag>=5   or   squawk:7500" value="' + escH(p.filter || '') + '">' +
      '<span style="' + LB + '">Send to</span><select id="baKind" style="' + IN + '" onchange="BDOCAlerts._fields()">' + kindOpts + '</select>' +
      '<div id="baFields"></div><div id="baNote" style="color:var(--t3);margin:-2px 0 8px;line-height:1.4"></div>' +
      '<button style="' + BT + '" onclick="BDOCAlerts._create()">Send me a code</button>' +
      '<div id="bdocAlertsMsg" style="margin-top:8px;line-height:1.4"></div>');
    if (p.only && p.only.length) {
      const ids = { quake: 'baQuake', weather: 'baWx', fire: 'baFire', air: 'baAir', conflict: 'baConf' };
      Object.keys(ids).forEach(k => { const b = root.document.getElementById(ids[k]); if (b) b.checked = p.only.indexOf(k) >= 0; });
    }
    root.document.getElementById('baZone').onchange = function () {
      const z = zones[+this.value];
      if (this.value === '' || !z) return;
      root.document.getElementById('baName').value = z.name;
      root.document.getElementById('baRad').value = Math.round(z.radKm);
      root.document.getElementById('baLat').value = z.lat;
      root.document.getElementById('baLon').value = z.lon;
    };
    _fields();
  }

  function _fields() {
    const k = (root.document.getElementById('baKind') || {}).value;
    const box = root.document.getElementById('baFields');
    if (!box) return;
    box.innerHTML = (FIELDS[k] || []).map(x => '<input id="baF_' + x.k + '" type="' + (x.type || 'text') + '" style="' + IN + '" placeholder="' + escH(x.ph) + '">').join('');
    const n = root.document.getElementById('baNote');
    if (n) n.textContent = (_config && _config.costs && _config.costs[k] && _config.costs[k].note) || '';
  }

  function readForm() {
    const v = (id) => (root.document.getElementById(id) || {}).value;
    const c = (id) => !!(root.document.getElementById(id) || {}).checked;
    const f = { name: v('baName'), lat: v('baLat'), lon: v('baLon'), radKm: v('baRad'), level: v('baLevel'), filter: v('baFilter'), kind: v('baKind'),
      quake: c('baQuake'), weather: c('baWx'), fire: c('baFire'), air: c('baAir'), conflict: c('baConf') };
    (FIELDS[f.kind] || []).forEach(x => { f[x.k] = v('baF_' + x.k); });
    return f;
  }

  async function _create() {
    msgLine('Working…');
    let j;
    try { j = await call(createBody(readForm())); } catch (e) { msgLine(e.message, true); return; }
    save(null, { id: j.id, manage: j.manage, stamped: Date.now() });
    afterRoute(j, 'Text me alerts');
  }

  // After a route is created or added: the Telegram link, or the code box, plus a
  // webhook's signing secret, shown once.
  function afterRoute(j, title) {
    const secret = j.secret ? '<span style="' + LB + '">Signing secret (shown once)</span><input readonly style="' + IN + '" value="' + escH(j.secret) + '" onclick="this.select()">' +
      '<div style="color:var(--t3);line-height:1.4;margin-bottom:6px">Each POST has X-BDOC-Timestamp and X-BDOC-Signature: sha256=HMAC(secret, timestamp + "." + body). The code is in data.code.</div>' : '';
    if (j.link) {
      shell(title, '<div style="line-height:1.5">Open Telegram and tap <b>Start</b>. The link works once, for 24 hours.</div>' +
        '<a href="' + escH(j.link) + '" target="_blank" rel="noopener" style="' + BT + ';display:inline-block;text-decoration:none">Open Telegram</a>' +
        '<button style="' + BT + '" onclick="BDOCAlerts.manage()">I tapped Start</button><div id="bdocAlertsMsg" style="margin-top:8px"></div>');
      return;
    }
    shell(title, secret + '<div style="line-height:1.5">BDOC sent a 6-digit code there. Type it here within 15 minutes.</div>' +
      '<input id="baCode" inputmode="numeric" maxlength="6" autocomplete="one-time-code" style="' + IN + ';font-size:16px;letter-spacing:4px;text-align:center">' +
      '<button style="' + BT + '" onclick="BDOCAlerts._verify(\'' + escH(j.channel) + '\')">Turn on</button>' +
      '<button style="' + BT + ';background:none" onclick="BDOCAlerts._resend(\'' + escH(j.channel) + '\')">Send a new code</button>' +
      '<div id="bdocAlertsMsg" style="margin-top:8px;line-height:1.4"></div>');
  }

  async function _verify(chId) {
    const s = saved(); if (!s) return;
    try { await call({ action: 'verify', id: s.id, manage: s.manage, channel: chId, code: (root.document.getElementById('baCode') || {}).value }); }
    catch (e) { msgLine(e.message, true); return; }
    manage('On. A confirmation is on its way there.');
  }
  async function _resend(chId) {
    const s = saved(); if (!s) return;
    try { await call({ action: 'resend', id: s.id, manage: s.manage, channel: chId }); msgLine('New code sent.'); }
    catch (e) { msgLine(e.message, true); }
  }

  async function manage(note) {
    const s = saved();
    if (!s) return open({ fresh: true });
    let j;
    try { j = await call({ action: 'get', id: s.id, manage: s.manage }); }
    catch (e) {
      if (/not found/i.test(e.message)) { forget(); return open({ fresh: true }); }
      shell('Your alerts', '<div id="bdocAlertsMsg"></div>'); msgLine(e.message, true); return;
    }
    const v = j.view;
    const zones = v.zones.map(z => '<div>' + escH(z.name) + ' · ' + z.radKm + ' km' + (z.filter ? ' · <code>' + escH(z.filter) + '</code>' : '') + '</div>').join('');
    const st = { active: 'on', pending: 'waiting for code', off: 'off' };
    const routes = v.channels.map(c => '<div style="display:flex;align-items:center;gap:6px;margin:4px 0">' +
      '<span style="flex:1">' + escH(c.label) + ' <span style="color:' + (c.status === 'active' ? 'var(--gn)' : 'var(--yl)') + '">' + escH(st[c.status] || c.status) + '</span>' +
      (c.kind === 'ntfy' ? '<br><span style="color:var(--t3)">Subscribe to ' + escH(c.topic) + ' on ' + escH(c.server) + '</span>' : '') +
      (c.lastErr ? '<br><span style="color:var(--yl)">' + escH(c.lastErr) + '</span>' : '') + '</span>' +
      (c.status === 'active' ? '<button style="' + BT + '" onclick="BDOCAlerts._test(\'' + escH(c.id) + '\')">Test</button>' : '') +
      '<button style="' + BT + ';background:none" onclick="BDOCAlerts._remove(\'' + escH(c.id) + '\')">Remove</button></div>').join('');
    shell('Your alerts', '<div style="color:var(--t3);margin-bottom:6px">Plan: ' + escH(v.tier) + ' · up to ' + v.limits.zones + ' area' + (v.limits.zones === 1 ? '' : 's') + ', ' + v.limits.channels + ' route' + (v.limits.channels === 1 ? '' : 's') + '</div>' +
      '<span style="' + LB + '">Areas</span>' + zones + '<span style="' + LB + '">Routes</span>' + routes +
      '<button style="' + BT + '" onclick="BDOCAlerts._add()">Add a route</button>' +
      '<button style="' + BT + ';background:none" onclick="BDOCAlerts._delete()">Delete everything</button>' +
      '<div id="bdocAlertsMsg" style="margin-top:8px;line-height:1.4"></div>');
    if (note) msgLine(note);
  }

  async function _test(chId) {
    const s = saved(); if (!s) return;
    try { await call({ action: 'test', id: s.id, manage: s.manage, channel: chId }); msgLine('Test sent.'); }
    catch (e) { msgLine(e.message, true); }
  }
  async function _remove(chId) {
    const s = saved(); if (!s) return;
    try { const j = await call({ action: 'remove', id: s.id, manage: s.manage, channel: chId }); if (j.deleted) { forget(); close(); if (root.af) root.af('var(--gn)', 'Alerts removed'); return; } manage('Removed.'); }
    catch (e) { msgLine(e.message, true); }
  }
  async function _delete() {
    const s = saved(); if (!s) return;
    if (root.confirm && !root.confirm('Delete these alerts and every route? This cannot be undone.')) return;
    try { await call({ action: 'delete', id: s.id, manage: s.manage }); } catch (e) { msgLine(e.message, true); return; }
    forget(); close();
    if (root.af) root.af('var(--gn)', 'Alerts deleted');
  }
  async function _add() {
    let cfg; try { cfg = await config(); } catch (_) { cfg = { enabled: [] }; }
    const kinds = (cfg.enabled || []).filter(k => LABEL[k]);
    shell('Add a route', '<span style="' + LB + '">Send to</span><select id="baKind" style="' + IN + '" onchange="BDOCAlerts._fields()">' +
      kinds.map(k => '<option value="' + k + '">' + LABEL[k] + '</option>').join('') + '</select><div id="baFields"></div><div id="baNote" style="color:var(--t3);margin-bottom:8px"></div>' +
      '<button style="' + BT + '" onclick="BDOCAlerts._addGo()">Send me a code</button><div id="bdocAlertsMsg" style="margin-top:8px"></div>');
    _fields();
  }
  async function _addGo() {
    const s = saved(); if (!s) return;
    const f = readForm();
    const channel = { kind: f.kind };
    (FIELDS[f.kind] || []).forEach(x => { if (f[x.k]) channel[x.k] = f[x.k]; });
    let j;
    try { j = await call({ action: 'add', id: s.id, manage: s.manage, channel }); } catch (e) { msgLine(e.message, true); return; }
    afterRoute(j, 'Add a route');
  }

  // A signed-in person's plan changes over time. Once a week, an open page restamps it,
  // so a paid plan keeps its limits and a lapsed one falls back on the server by itself.
  async function restamp() {
    const s = saved();
    if (!s || Date.now() - (s.stamped || 0) < STAMP_MS) return;
    try { await call({ action: 'update', id: s.id, manage: s.manage }); save(null, Object.assign({}, s, { stamped: Date.now() })); }
    catch (e) { if (/not found/i.test(e.message)) forget(); }
  }

  // Chat: "text me alerts", "alert me on telegram", "set up sms alerts".
  function chatHook(q) {
    if (!/\b(text|telegram|signal|sms|ntfy|discord|slack|webhook|email)\b.*\balerts?\b|\balerts?\b.*\b(by|on|to|via)\s+(text|telegram|signal|sms|ntfy|discord|slack|webhook|email)\b|\btext me\b/i.test(String(q || ''))) return false;
    open();
    if (typeof root.msg === 'function') root.msg('sy', '<b>RADIUS ALERTS</b><br><br>Opened the setup. Pick an area, what to watch, and where to send it.');
    return true;
  }

  const api = { open, manage, close, chatHook, restamp, createBody, fromQuery, saved, save, forget, FIELDS, LABEL, KEY,
    _fields, _create, _verify, _resend, _test, _remove, _delete, _add, _addGo };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root && root.document) {
    root.BDOCAlerts = api;
    setTimeout(restamp, 25000);
  }
})(typeof window !== 'undefined' ? window : globalThis);
