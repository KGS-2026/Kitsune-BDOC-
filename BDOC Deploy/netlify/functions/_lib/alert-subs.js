// alert-subs.js — p218: one radius-alert subscription, from setup to "stop".
//
// A subscription is a few zones (center + radius, optional BQL filter), what to alert
// on, and one or more routes from alert-channels.js. It is not tied to an account: the
// person gets a manage token once, the server keeps only its SHA-256, and anyone without
// it can do nothing but stop a route through that route's own stop link.
//
// A route only receives alerts after the person proves it is theirs:
//   telegram  they open t.me/<bot>?start=<one-time payload> and tap Start
//   others    BDOC sends a 6-digit code to the route and they type it back
// so nobody can point BDOC at someone else's inbox, phone or webhook.
//
// Paid tiers buy more zones and routes. The browser sends its Supabase token; the
// server reads the tier with it (guard.verifyUser) and stamps it with the time. A paid
// stamp older than TIER_FRESH_MS falls back to Recon limits, so a lapsed plan stops
// costing money without anyone running a cleanup. The page restamps on every open.
// Pure: randomness and the clock are passed in.
// (c) 2026 Kitsune Global Solutions LLC
'use strict';

const crypto = require('crypto');
const zl = require('./zone-alerts.js');
const ch = require('./alert-channels.js');
const rx = require('./radius-events.js');

// Starting limits per plan. Pricing is the owner's call; these are the defaults.
const LIMITS = {
  recon: { zones: 1, channels: 1, filter: false, kinds: ['telegram', 'ntfy', 'discord', 'slack'] },
  operator: { zones: 3, channels: 2, filter: true, kinds: ['telegram', 'ntfy', 'discord', 'slack', 'email'] },
  analyst: { zones: 5, channels: 3, filter: true, kinds: ['telegram', 'ntfy', 'discord', 'slack', 'email', 'webhook', 'signal', 'sms'] },
  enterprise: { zones: 10, channels: 5, filter: true, kinds: ch.KINDS.slice() }
};
const TIER_FRESH_MS = 35 * 864e5;
const CODE_TTL_MS = 15 * 60 * 1000;
const CODE_TRIES = 5;
const CODES_PER_HOUR = 5;

const sha = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const hex = (rand, n) => rand(n).toString('hex');

function safeEq(a, b) {
  const A = Buffer.from(String(a || '')), B = Buffer.from(String(b || ''));
  return A.length === B.length && A.length > 0 && crypto.timingSafeEqual(A, B);
}

function limitsFor(tier) { return LIMITS[tier] || LIMITS.recon; }

// The plan whose limits apply right now.
function effectiveTier(rec, now) {
  if (!rec || !LIMITS[rec.tier] || rec.tier === 'recon') return 'recon';
  return (now - (rec.tierAt || 0) <= TIER_FRESH_MS) ? rec.tier : 'recon';
}

function cleanPrefs(raw) {
  const p = zl.cleanPrefs(raw);
  const r = raw || {};
  delete p.national;   // FEMA national alerts stay a web-push feature (gov-alert-tick.mjs)
  p.air = r.air !== false;
  p.conflict = r.conflict === true;
  return p;
}

// Zones from the page, cut to the plan, each with its filter checked.
function cleanZones(raw, tier) {
  const L = limitsFor(tier);
  const zones = zl.cleanZones(raw).slice(0, L.zones);
  const src = Array.isArray(raw) ? raw : [];
  for (const z of zones) {
    const orig = src.find(o => o && String(o.id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) === z.id) || {};
    if (!orig.filter) continue;
    if (!L.filter) return { error: 'Filters on a zone come with Operator and up.' };
    const f = rx.cleanFilter(orig.filter);
    if (f && f.error) return { error: f.error };
    if (f) z.filter = f;
  }
  return zones;
}

// A new route for rec. Returns { channel, code?, link?, secret?, error? }.
function newChannel(rec, raw, ctx) {
  const { tier, env, rand, now } = ctx;
  const L = limitsFor(tier);
  const kind = String((raw && raw.kind) || '');
  if (ch.KINDS.indexOf(kind) < 0) return { error: 'Pick where the alerts should go.' };
  if (L.kinds.indexOf(kind) < 0) return { error: kindPlanText(kind) };
  if (ch.enabledKinds(env).indexOf(kind) < 0) return { error: 'That route is not switched on yet.' };
  const live = (rec.channels || []).filter(c => c.status !== 'off');
  if (live.length >= L.channels) return { error: 'Your plan has room for ' + L.channels + ' alert route' + (L.channels === 1 ? '' : 's') + '. Remove one first.' };
  const dest = ch.cleanDestination(kind, raw, { ntfyUrl: env.NTFY_URL ? String(env.NTFY_URL).replace(/\/+$/, '') : undefined, rand });
  if (dest.error) return { error: dest.error };
  const dupe = live.find(c => c.kind === kind && ch.maskOf(c) === ch.maskOf(dest) && JSON.stringify(destKey(c)) === JSON.stringify(destKey(dest)));
  if (dupe) return { error: 'That route is already on this subscription.' };

  const c = Object.assign({ id: hex(rand, 3), status: 'pending', created: now, fails: 0, codes: [] }, dest);
  c.offToken = rand(18).toString('base64url');
  const out = { channel: c };
  if (kind === 'telegram') {
    const tok = rand(16).toString('base64url');
    c.linkHash = sha(tok);
    c.linkExp = now + 24 * 3600 * 1000;
    out.link = 'https://t.me/' + encodeURIComponent(env.TELEGRAM_BOT_NAME) + '?start=' + rec.id + '_' + c.id + '_' + tok;
  } else {
    if (kind === 'webhook') { c.secret = 'whsec_' + rand(24).toString('base64url'); out.secret = c.secret; }
    const issued = issueCode(c, now, rand);
    if (issued.error) return issued;
    Object.assign(c, issued.channel);
    out.code = issued.code;
  }
  return out;
}

function destKey(c) { return { to: c.to, url: c.url, number: c.number, topic: c.topic, server: c.server }; }

function kindPlanText(kind) {
  if (kind === 'email') return 'Email alerts come with Operator and up.';
  if (kind === 'sms' || kind === 'signal' || kind === 'webhook') return (kind === 'sms' ? 'Text' : kind === 'signal' ? 'Signal' : 'Webhook') + ' alerts come with Analyst and up.';
  return 'That route is not on your plan.';
}

// A fresh 6-digit code for a route. Keeps only its hash.
function issueCode(c, now, rand) {
  const recent = (c.codes || []).filter(t => now - t < 3600 * 1000);
  if (recent.length >= CODES_PER_HOUR) return { error: 'Too many codes for that route this hour. Try again later.' };
  const n = rand(4).readUInt32BE(0) % 1000000;
  const code = String(n).padStart(6, '0');
  return { code, channel: Object.assign({}, c, { codeHash: sha(c.id + ':' + code), codeExp: now + CODE_TTL_MS, codeTries: 0, codes: recent.concat(now) }) };
}

// The message that carries the code, on the route being checked.
function codeMessage(c, code, now) {
  const base = { severity: 'info', url: '/', ts: now, tag: 'bdoc-verify', type: 'bdoc.verify', id: 'verify-' + c.id };
  if (c.kind === 'sms') {
    return Object.assign(base, { title: 'BDOC code', body: '', smsBody: 'BDOC: your alert code is ' + code + '. Msg & data rates may apply. Reply STOP to end, HELP for help.' });
  }
  return Object.assign(base, {
    title: 'BDOC alert code: ' + code,
    body: 'Type ' + code + ' into BDOC to start radius alerts here. It works for 15 minutes. If you did not ask for this, ignore it and nothing more will be sent.',
    data: c.kind === 'webhook' ? { code } : undefined
  });
}

function verifyCode(rec, chId, code, now) {
  const i = (rec.channels || []).findIndex(c => c.id === chId);
  if (i < 0) return { error: 'No such alert route.' };
  const c = rec.channels[i];
  if (c.status === 'active') return { rec, channel: c };
  if (!c.codeHash || now > (c.codeExp || 0)) return { error: 'That code has expired. Ask for a new one.' };
  if ((c.codeTries || 0) >= CODE_TRIES) return { error: 'Too many wrong codes. Ask for a new one.' };
  const ok = safeEq(sha(c.id + ':' + String(code || '').replace(/\D/g, '')), c.codeHash);
  const next = Object.assign({}, c);
  if (!ok) {
    next.codeTries = (c.codeTries || 0) + 1;
    return { error: 'That code is not right.', rec: replaceChannel(rec, next, now) };
  }
  delete next.codeHash; delete next.codeExp; delete next.codeTries;
  next.status = 'active'; next.confirmed = now; next.fails = 0;
  return { rec: replaceChannel(rec, next, now), channel: next, activated: true };
}

// Telegram's /start <payload>. payload = <rec id hex>_<channel id hex>_<token>.
function parseTelegramPayload(p) {
  const m = /^([0-9a-f]{12})_([0-9a-f]{6})_([A-Za-z0-9_-]{16,40})$/.exec(String(p || ''));
  return m ? { id: m[1], chId: m[2], token: m[3] } : null;
}

function linkTelegram(rec, chId, token, chatId, now) {
  const i = (rec.channels || []).findIndex(c => c.id === chId && c.kind === 'telegram');
  if (i < 0) return { error: 'gone' };
  const c = rec.channels[i];
  if (c.status === 'active' && String(c.chatId) === String(chatId)) return { rec, channel: c };
  if (!c.linkHash || now > (c.linkExp || 0) || !safeEq(sha(token), c.linkHash)) return { error: 'expired' };
  if (!/^-?\d{1,20}$/.test(String(chatId))) return { error: 'bad chat' };
  const next = Object.assign({}, c, { chatId: String(chatId), status: 'active', confirmed: now, fails: 0 });
  delete next.linkHash; delete next.linkExp;
  return { rec: replaceChannel(rec, next, now), channel: next, activated: true };
}

function replaceChannel(rec, c, now) {
  return Object.assign({}, rec, { updated: now, channels: (rec.channels || []).map(x => x.id === c.id ? c : x) });
}

// Stop link: <rec id>.<channel id>.<offToken>, in every email and the setup screen.
function offParts(param) {
  const m = /^([0-9a-f]{12})\.([0-9a-f]{6})\.([A-Za-z0-9_-]{20,40})$/.exec(String(param || ''));
  return m ? { id: m[1], chId: m[2], token: m[3] } : null;
}

function turnOff(rec, chId, token, now) {
  const c = (rec.channels || []).find(x => x.id === chId);
  if (!c || !safeEq(token, c.offToken)) return { error: 'That stop link is not valid.' };
  return { rec: replaceChannel(rec, Object.assign({}, c, { status: 'off', stopped: now }), now), channel: c };
}

function offUrl(rec, c, site) {
  return ch.absUrl('/.netlify/functions/alerts-subscribe?off=' + rec.id + '.' + c.id + '.' + c.offToken, site);
}

// A brand-new subscription with its first route. Returns { rec, manage, out } or { error }.
function create(body, ctx) {
  const { tier, now, rand } = ctx;
  const zones = cleanZones(body.zones, tier);
  if (zones.error) return { error: zones.error };
  if (!zones.length) return { error: 'Pick an area first: a watch zone, or the map center with a radius.' };
  const manage = rand(24).toString('base64url');
  const rec = {
    v: 1, id: hex(rand, 6), created: now, updated: now,
    tier: LIMITS[tier] ? tier : 'recon', tierAt: now,
    manageHash: sha(manage), zones, prefs: cleanPrefs(body.prefs), channels: []
  };
  const nc = newChannel(rec, body.channel, ctx);
  if (nc.error) return { error: nc.error };
  rec.channels.push(nc.channel);
  return { rec, manage, out: nc };
}

function canManage(rec, token) { return !!rec && safeEq(sha(token || ''), rec.manageHash); }

// What the page may see. No hashes, secrets, stop tokens or full destinations.
function publicView(rec, now) {
  const tier = effectiveTier(rec, now);
  return {
    id: rec.id, tier, limits: limitsFor(tier), zones: rec.zones, prefs: rec.prefs,
    channels: (rec.channels || []).map(c => ({ id: c.id, kind: c.kind, status: c.status, label: ch.maskOf(c), lastOk: c.lastOk || null, lastErr: c.lastErr || null, topic: c.kind === 'ntfy' ? c.topic : undefined, server: c.kind === 'ntfy' ? c.server : undefined }))
  };
}

// What the sender works with this tick: the plan's zones and active routes, in order.
function effective(rec, now) {
  const tier = effectiveTier(rec, now);
  const L = limitsFor(tier);
  const zones = (rec.zones || []).slice(0, L.zones).map(z => L.filter ? z : Object.assign({}, z, { filter: undefined }));
  const channels = (rec.channels || []).filter(c => c.status === 'active' && L.kinds.indexOf(c.kind) >= 0).slice(0, L.channels);
  return { tier, zones, channels, prefs: rec.prefs || cleanPrefs({}) };
}

module.exports = {
  LIMITS, TIER_FRESH_MS, CODE_TTL_MS, CODE_TRIES, CODES_PER_HOUR,
  sha, safeEq, limitsFor, effectiveTier, cleanPrefs, cleanZones, newChannel, issueCode, codeMessage, verifyCode,
  parseTelegramPayload, linkTelegram, replaceChannel, offParts, turnOff, offUrl, create, canManage, publicView, effective
};
