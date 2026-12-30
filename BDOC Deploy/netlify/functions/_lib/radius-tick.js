// radius-tick.js — p218: one pass of radius alerts to Telegram, ntfy, email, Discord,
// Slack, webhooks, Signal and SMS. radius-alerts-tick.mjs runs it every 5 minutes.
//
//   1. read the roster (alert-io.js) and keep subscriptions with an active route
//   2. fetch each feed once for everyone: USGS quakes, the national NWS list, FIRMS per zone
//      (p165's feeds and decisions, reused from zone-alerts.js), adsb.lol emergency
//      squawks, and today's GDELT incident clusters from BDOC's own store
//   3. drop what a zone's BQL filter rejects, drop what this subscription already got,
//      and send the rest (3 per tick at most, the third a summary) to every active route
//
// Web push devices keep their own tick (zone-alerts-tick.mjs); nothing there changes.
// All IO is passed in (store, fetch, DNS, clock), so tests run it with fakes.
// (c) 2026 Kitsune Global Solutions LLC
'use strict';

const zl = require('./zone-alerts.js');
const weather = require('./zone-weather.js');
const rx = require('./radius-events.js');
const ch = require('./alert-channels.js');
const subs = require('./alert-subs.js');
const io = require('./alert-io.js');

const USGS = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson';
const ADSB_SQK = 'https://api.adsb.lol/v2/sqk/';
const UA = 'KitsuneGlobal/BDOC (kgsbdoc.netlify.app)';
const BUDGET_MS = 22000;
const NEXT = 'next_radius';  // where the next run starts, when this one ran out of time
const PENDING_KEEP_MS = 48 * 3600 * 1000;

async function getJson(fetch, url, ms) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/geo+json, application/json' }, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

async function getText(fetch, url, ms) {
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(String(r.status));
  return r.text();
}

function ymdUtc(now) { return new Date(now).toISOString().slice(0, 10).replace(/-/g, ''); }

// deps: { store, incidents (Blobs store or null), env, site, now (number), clock (fn),
//         fetch, lookup }
async function run(deps) {
  const now = deps.now;
  const clock = deps.clock || Date.now;
  const t0 = clock();
  const st = deps.store;
  const out = { subscriptions: 0, routes: 0, events: 0, sent: 0, failed: 0, skipped: 0, turnedOff: 0, removed: 0, feedErrors: [] };

  const subsList = [];
  for (const id of await io.readIndex(st)) {
    let rec;
    try { rec = await io.mustRec(st, id); } catch (_) { out.unread = (out.unread || 0) + 1; continue; }
    if (!rec) { await io.indexRemove(st, id); continue; }
    const eff = subs.effective(rec, now);
    if (!eff.channels.length) {
      // Never confirmed, or every route stopped, for two days: nothing will ever be sent.
      const stillPending = rec.channels.some(c => c.status === 'pending' && now - (c.created || 0) < PENDING_KEEP_MS);
      if (!stillPending && now - (rec.updated || rec.created || 0) > PENDING_KEEP_MS) { await io.deleteRec(st, id); out.removed++; }
      continue;
    }
    subsList.push({ rec, eff });
  }
  out.subscriptions = subsList.length;
  if (!subsList.length) return out;

  const want = (k) => subsList.some(s => s.eff.prefs[k]);
  const fetch = deps.fetch;

  let quakes = null;
  if (want('quake')) { try { quakes = await getJson(fetch, USGS, 8000); } catch (e) { out.feedErrors.push('usgs ' + e.message); } }

  let squawks = null;
  if (want('air')) {
    squawks = {};
    const codes = subsList.some(s => s.eff.prefs.air && s.eff.prefs.level === 'all') ? ['7500', '7700', '7600'] : ['7500', '7700'];
    await Promise.all(codes.map(async code => {
      try { squawks[code] = await getJson(fetch, ADSB_SQK + code, 6000); } catch (e) { out.feedErrors.push('adsb.lol ' + code + ' ' + e.message); }
    }));
  }

  let incidents = null;
  const day = ymdUtc(now);
  if (want('conflict') && deps.incidents) {
    try { incidents = (await deps.incidents.get('day-' + day, { type: 'json' })) || []; } catch (e) { out.feedErrors.push('incidents ' + e.message); }
  }

  const fireCache = new Map();
  const wx = weather.create({ getJson: (url, ms) => getJson(fetch, url, ms), store: st, now, onError: m => out.feedErrors.push('nws ' + m) });
  const nws = (z, prefs) => wx.forZone(z, p => zl.nwsWanted(p, prefs, now));
  const fires = (z) => {
    const area = zl.bbox(z).map(n => n.toFixed(3)).join(',');
    if (!fireCache.has(area)) {
      fireCache.set(area, getText(fetch, deps.site + '/.netlify/functions/proxy-firms?mode=area&area=' + area + '&days=1', 8000)
        .catch(e => { out.feedErrors.push('firms ' + e.message); return null; }));
    }
    return fireCache.get(area);
  };

  const ioDeps = { env: deps.env, site: deps.site, fetch, lookup: deps.lookup };
  const today = new Date(now).toISOString().slice(0, 10);

  const from = await st.get(NEXT, { type: 'json', consistency: 'strong' }).catch(() => null);
  let next = null;
  for (const { rec, eff } of zl.startFrom(subsList, s => s.rec.id, from)) {
    if (clock() - t0 > BUDGET_MS) { out.outOfTime = true; next = rec.id; break; }
    const { zones, prefs } = eff;
    out.routes += eff.channels.length;

    let events = zl.quakeEvents(zones, prefs, quakes, now).map(e => Object.assign(e, { zoneId: rx.quakeZone(e, zones) }));
    for (const z of zones) {
      if (prefs.weather && zl.isUS(z)) events.push(...rx.tagZone(zl.nwsEvents(z, prefs, await nws(z, prefs), now), z.id));
      if (prefs.fire) { const f = zl.fireEvent(z, prefs, await fires(z)); if (f) events.push(...rx.tagZone([f], z.id)); }
    }
    events.push(...rx.squawkEvents(zones, prefs, squawks, now));
    events.push(...rx.incidentEvents(zones, prefs, incidents, day, now));
    events = rx.applyFilters(events, zones, now);
    out.events += events.length;
    if (!events.length) continue;

    const seenKey = 'seen_' + rec.id;
    // Not knowing what was sent is not the same as nothing sent: wait for the next run.
    let seen;
    try { seen = (await io.read(st, seenKey)) || {}; } catch (_) { out.unread = (out.unread || 0) + 1; continue; }
    seen = zl.pruneSeen(seen, now);
    const msgs = zl.selectToSend(events, seen, now);

    const chans = new Map(rec.channels.map(c => [c.id, c]));
    for (const m of msgs) {
      let delivered = 0;
      for (const c0 of eff.channels) {
        let c = chans.get(c0.id);
        if (!c || c.status !== 'active') continue;
        if (c.kind === 'sms') {
          const n = (c.smsDay && c.smsDay.d === today) ? c.smsDay.n : 0;
          if (n >= ch.SMS_PER_CHANNEL_DAY) { out.skipped++; continue; }
        }
        if (ch.DAILY_BUDGET[c.kind] && !(await io.budgetTake(st, c.kind, ch.DAILY_BUDGET[c.kind], now))) { out.skipped++; continue; }
        const msg = Object.assign({}, m, { ts: now, id: m.key, offUrl: subs.offUrl(rec, c, deps.site), data: m.obj ? { object: m.obj, zone: m.zoneId || null } : null });
        delete msg.obj;
        const r = await ch.deliver(c, msg, ioDeps);
        if (r.outcome === 'skip') { out.skipped++; continue; }
        c = ch.afterSend(c, r.outcome, now, r.detail);
        if (r.outcome === 'ok') {
          delivered++; out.sent++;
          if (c.kind === 'sms') c.smsDay = { d: today, n: ((c.smsDay && c.smsDay.d === today) ? c.smsDay.n : 0) + 1 };
        } else {
          out.failed++;
          if (c.status === 'off') out.turnedOff++;
        }
        chans.set(c.id, c);
      }
      // Reached nobody: not seen, so the next tick tries again.
      if (!delivered) for (const k of (m.covers || [m.key])) delete seen[k];
    }

    const changed = rec.channels.filter(c => JSON.stringify(chans.get(c.id)) !== JSON.stringify(c));
    if (changed.length) {
      // Re-read and touch only delivery fields, so a code someone typed during this tick,
      // or a route they removed, is not overwritten by the copy read at the start.
      const fresh = await io.getRec(st, rec.id);
      if (fresh) {
        const merged = fresh.channels.map(c => {
          const mine = chans.get(c.id);
          if (!mine || !changed.some(x => x.id === c.id) || c.status !== 'active') return c;
          const next = Object.assign({}, c, { fails: mine.fails, lastOk: mine.lastOk, lastErr: mine.lastErr, smsDay: mine.smsDay, status: mine.status });
          if (!mine.lastErr) delete next.lastErr;
          return next;
        });
        try { await io.putRec(st, Object.assign({}, fresh, { channels: merged })); } catch (_) {}
      }
    }
    // Losing this write sends the same texts again in 5 minutes, so it gets a second try.
    try { await st.setJSON(seenKey, seen); } catch (_) { try { await st.setJSON(seenKey, seen); } catch (_) {} }
  }
  if (next !== from) { try { await st.setJSON(NEXT, next); } catch (_) {} }
  return out;
}

module.exports = { run, USGS, ADSB_SQK, BUDGET_MS };
