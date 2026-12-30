// alerts-api.js — p218: the request handling behind /.netlify/functions/alerts-subscribe.
//
// alerts-subscribe.mjs is a thin shell that passes in the real store, clock, randomness,
// network and tier lookup. Tests pass fakes, so every answer here is pinned without a
// network or Netlify.
//
//   GET  ?config=1                       which routes this deploy can send on, costs, plan limits
//   GET  ?off=<id>.<route>.<token>       a page with one Stop button (mail scanners prefetch GETs,
//   POST ?off=...                        so GET never changes anything; the button and RFC 8058
//                                        one-click POSTs do)
//   POST { action: 'create'|'verify'|'resend'|'add'|'remove'|'update'|'get'|'test'|'delete', ... }
// (c) 2026 Kitsune Global Solutions LLC
'use strict';

const ch = require('./alert-channels.js');
const subs = require('./alert-subs.js');
const io = require('./alert-io.js');

const HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type,authorization',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS'
};
const TESTS_PER_HOUR = 3;

const J = (obj, status) => ({ status: status || 200, headers: HEADERS, body: JSON.stringify(obj) });
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function page(title, text, form) {
  return {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'" },
    body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title>' +
      '<body style="font:16px/1.5 system-ui,sans-serif;background:#0f1115;color:#e6e8ec;display:flex;min-height:90vh;align-items:center;justify-content:center">' +
      '<main style="max-width:420px;padding:28px;border:1px solid rgba(255,255,255,.12);border-radius:14px;background:rgba(30,34,43,.68)">' +
      '<h1 style="font-size:20px;margin:0 0 10px">' + esc(title) + '</h1><p>' + esc(text) + '</p>' + (form || '') + '</main>'
  };
}

// The tier the caller's own Supabase token reads. No token, or any failure: Recon.
async function tierOf(req, deps) {
  const auth = String(req.headers.authorization || '');
  const m = /^Bearer\s+(.{20,4000})$/.exec(auth);
  if (!m || !deps.verifyUser) return 'recon';
  try { const u = await deps.verifyUser(m[1]); return (u && subs.LIMITS[u.tier]) ? u.tier : 'recon'; }
  catch (_) { return 'recon'; }
}

// Sends one message on a route, inside the daily budgets. Returns the deliver() result.
async function send(c, msg, deps) {
  const st = deps.store;
  if (ch.DAILY_BUDGET[c.kind] && !(await io.budgetTake(st, c.kind, ch.DAILY_BUDGET[c.kind], deps.now()))) {
    return { outcome: 'skip', detail: 'daily ' + c.kind + ' budget spent' };
  }
  return ch.deliver(c, msg, { env: deps.env, site: deps.site, fetch: deps.fetch, lookup: deps.lookup });
}

async function sendCode(rec, c, code, deps) {
  const r = await send(c, subs.codeMessage(c, code, deps.now()), deps);
  return r.outcome === 'ok' ? null : 'BDOC could not reach that route' + (r.detail ? ' (' + r.detail + ')' : '') + '. Check it and try again.';
}

function welcome(rec, c, deps) {
  const names = rec.zones.map(z => z.name + ' (' + z.radKm + ' km)').join(', ');
  const stop = subs.offUrl(rec, c, deps.site);
  const msg = {
    title: 'BDOC radius alerts are on', severity: 'info', url: '/', ts: deps.now(), tag: 'bdoc-welcome', id: 'welcome-' + c.id,
    body: 'Watching ' + names + '. To stop: ' + stop, offUrl: stop
  };
  if (c.kind === 'sms') msg.smsBody = 'BDOC: radius alerts are on for ' + ch.gsm(rec.zones[0].name).slice(0, 40) + '. Msg & data rates may apply. Reply STOP to end, HELP for help.';
  return msg;
}

async function handle(req, deps) {
  const now = deps.now();
  const st = deps.store;
  const method = req.method;
  const qs = req.query || {};

  if (method === 'OPTIONS') return { status: 204, headers: HEADERS, body: '' };

  if (qs.off) {
    const p = subs.offParts(qs.off);
    let rec;
    try { rec = p && await io.mustRec(st, p.id); }
    catch (_) { return Object.assign(page('Try again in a minute', 'BDOC could not read this alert setup just now, so nothing was changed.'), { status: 503 }); }
    const c = rec && rec.channels.find(x => x.id === p.chId);
    if (!c || !subs.safeEq(p.token, c.offToken)) return page('Link not valid', 'This stop link is not valid or the alerts were already removed.');
    if (method === 'GET') {
      if (c.status === 'off') return page('Alerts are off', 'BDOC sends nothing more to ' + ch.maskOf(c) + '.');
      return page('Stop BDOC alerts?', 'This stops radius alerts to ' + ch.maskOf(c) + '.',
        '<form method="post"><button style="font:inherit;padding:10px 18px;border-radius:10px;border:1px solid rgba(255,255,255,.2);background:#2d72d2;color:#fff">Stop alerts</button></form>');
    }
    if (method === 'POST') {
      const done = subs.turnOff(rec, p.chId, p.token, now);
      if (done.error) return page('Link not valid', done.error);
      await io.putRec(st, done.rec);
      return page('Alerts are off', 'BDOC sends nothing more to ' + ch.maskOf(c) + '.');
    }
  }

  if (method === 'GET') {
    if (qs.config) {
      return J({ enabled: ch.enabledKinds(deps.env), costs: ch.COSTS, limits: subs.LIMITS, telegramBot: deps.env.TELEGRAM_BOT_NAME || null, ntfyServer: deps.env.NTFY_URL || 'https://ntfy.sh' });
    }
    return J({ error: 'not found' }, 404);
  }
  if (method !== 'POST') return J({ error: 'method not allowed' }, 405);

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body || '{}'); } catch (_) { return J({ error: 'bad json' }, 400); } }
  body = body || {};
  const action = String(body.action || '');
  const ip = String(req.ip || 'unknown');

  if (action === 'create') {
    if (deps.rateLimited && deps.rateLimited('alerts-create:' + ip, 10, 3600)) return J({ error: 'Too many new alert setups from here. Try again in an hour.' }, 429);
    const tier = await tierOf(req, deps);
    const made = subs.create(body, { tier, env: deps.env, rand: deps.rand, now });
    if (made.error) return J({ error: made.error }, 400);
    const { rec, manage, out } = made;
    if (out.code) {
      const fail = await sendCode(rec, out.channel, out.code, deps);
      if (fail) return J({ error: fail }, 502);
    }
    await io.putRec(st, rec);
    await io.indexAdd(st, rec.id);
    return J({ ok: true, id: rec.id, manage, channel: out.channel.id, link: out.link || null, secret: out.secret || null, stopUrl: subs.offUrl(rec, out.channel, deps.site), view: subs.publicView(rec, now) });
  }

  // Everything else acts on an existing subscription and needs its manage token.
  let rec;
  try { rec = await io.mustRec(st, body.id); }
  catch (_) { return J({ error: 'BDOC could not read your alert setup just now. Try again in a minute.' }, 503); }
  if (!rec || !subs.canManage(rec, body.manage)) return J({ error: 'Subscription not found.' }, 404);

  if (action === 'get') return J({ ok: true, view: subs.publicView(rec, now) });

  if (action === 'delete') {
    await io.deleteRec(st, rec.id);
    return J({ ok: true, deleted: true });
  }

  if (action === 'verify') {
    const r = subs.verifyCode(rec, String(body.channel || ''), body.code, now);
    if (r.rec) await io.putRec(st, r.rec);
    if (r.error) return J({ error: r.error }, 400);
    if (r.activated) await send(r.channel, welcome(r.rec, r.channel, deps), deps);
    return J({ ok: true, view: subs.publicView(r.rec, now) });
  }

  if (action === 'resend') {
    if (deps.rateLimited && deps.rateLimited('alerts-resend:' + ip, 10, 3600)) return J({ error: 'Too many codes from here. Try again in an hour.' }, 429);
    const c = rec.channels.find(x => x.id === body.channel);
    if (!c || c.kind === 'telegram' || c.status === 'active') return J({ error: 'Nothing to resend for that route.' }, 400);
    const issued = subs.issueCode(c, now, deps.rand);
    if (issued.error) return J({ error: issued.error }, 429);
    const fail = await sendCode(rec, issued.channel, issued.code, deps);
    const next = subs.replaceChannel(rec, issued.channel, now);
    await io.putRec(st, next);
    if (fail) return J({ error: fail }, 502);
    return J({ ok: true, view: subs.publicView(next, now) });
  }

  if (action === 'add') {
    const tier = await tierOf(req, deps);
    const r = Object.assign({}, rec, { tier, tierAt: now });
    const nc = subs.newChannel(r, body.channel, { tier, env: deps.env, rand: deps.rand, now });
    if (nc.error) return J({ error: nc.error }, 400);
    if (nc.code) {
      const fail = await sendCode(r, nc.channel, nc.code, deps);
      if (fail) return J({ error: fail }, 502);
    }
    const next = Object.assign({}, r, { updated: now, channels: r.channels.concat(nc.channel) });
    await io.putRec(st, next);
    return J({ ok: true, channel: nc.channel.id, link: nc.link || null, secret: nc.secret || null, stopUrl: subs.offUrl(next, nc.channel, deps.site), view: subs.publicView(next, now) });
  }

  if (action === 'remove') {
    const next = Object.assign({}, rec, { updated: now, channels: rec.channels.filter(c => c.id !== body.channel) });
    if (!next.channels.length) { await io.deleteRec(st, rec.id); return J({ ok: true, deleted: true }); }
    await io.putRec(st, next);
    return J({ ok: true, view: subs.publicView(next, now) });
  }

  if (action === 'update') {
    // Also the page's restamp on open: re-reads the plan with the caller's token.
    const tier = await tierOf(req, deps);
    const next = Object.assign({}, rec, { tier, tierAt: now, updated: now });
    if (body.zones !== undefined) {
      const z = subs.cleanZones(body.zones, tier);
      if (z.error) return J({ error: z.error }, 400);
      if (!z.length) return J({ error: 'Keep at least one area, or delete the subscription.' }, 400);
      next.zones = z;
    }
    if (body.prefs !== undefined) next.prefs = subs.cleanPrefs(body.prefs);
    await io.putRec(st, next);
    return J({ ok: true, view: subs.publicView(next, now) });
  }

  if (action === 'test') {
    const c = rec.channels.find(x => x.id === body.channel);
    if (!c || c.status !== 'active') return J({ error: 'That route is not active yet.' }, 400);
    const recent = (c.tests || []).filter(t => now - t < 3600 * 1000);
    if (recent.length >= TESTS_PER_HOUR) return J({ error: 'Three tests an hour per route. Try again later.' }, 429);
    const z = rec.zones[0];
    const stop = subs.offUrl(rec, c, deps.site);
    const r = await send(c, {
      title: 'Test: ' + z.name, body: 'This is how a BDOC radius alert looks. Real ones say what happened, how far from your zone, and the source.',
      severity: 'info', url: '/', ts: now, tag: 'bdoc-test', id: 'test-' + c.id, type: 'bdoc.test', offUrl: stop
    }, deps);
    const next = subs.replaceChannel(rec, ch.afterSend(Object.assign({}, c, { tests: recent.concat(now) }), r.outcome === 'skip' ? 'retry' : r.outcome, now, r.detail), now);
    await io.putRec(st, next);
    return r.outcome === 'ok' ? J({ ok: true, view: subs.publicView(next, now) }) : J({ error: 'The test did not arrive: ' + (r.detail || r.outcome) }, 502);
  }

  return J({ error: 'unknown action' }, 400);
}

module.exports = { handle, tierOf, HEADERS };
