// ============================================================
// cyber-incidents.js — reported cyber incidents, placed on the map (p182, p213).
//
// GET /.netlify/functions/cyber-incidents
//   -> { ok, checked, incidents: [...], advisories: [...], feeds: { id: 'ok' | error } }
// Each incident: title, link, sources[], published, sector (water, health, food, energy,
// government, education, transport, finance, telecom, retail, other), place
// ({level: county | city | state | country, name, state, cc, lat, lon}) or null, and
// confidence (official | multi | single). Rules: _lib/cyber-incidents.js.
//
// p213: the 7 Google News searches are gone (Google News RSS is for personal,
// non-commercial use, and BDOC is a paid product). In their place: GDELT's cyber stories
// (free for commercial use with citation), kept 14 days by gdelt-gkg-tick.mjs in Blobs,
// and government CERT feeds (CERT-FR/ANSSI, CERT-EU, FBI IC3) next to CISA.
// The publisher feeds stay: headline + link only, on a free layer.
// Every source's last good pull is recorded for the FEEDS panel, and the last good answer
// is kept in Blobs so one bad minute serves the previous map, marked stale, not an empty one.
// The CDN keeps one answer for 15 minutes and serves it stale for an hour while refreshing.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
'use strict';
const rl = require('./_lib/ratelimit');  // p228: per-IP limit
const lib = require('./_lib/cyber-incidents.js');
const gkg = require('./_lib/gkg.js');
const blobstore = require('./_lib/blobstore.js');
const health = require('./_lib/feed-health.js');

const UA = 'KitsuneGlobal/BDOC (kgsbdoc.netlify.app)';

const FEEDS = [
  { id: 'therecord', name: 'The Record', url: 'https://therecord.media/feed' },
  { id: 'bleeping', name: 'BleepingComputer', url: 'https://www.bleepingcomputer.com/feed/' },
  { id: 'securityweek', name: 'SecurityWeek', url: 'https://www.securityweek.com/feed/' },
  { id: 'industrialcyber', name: 'Industrial Cyber', url: 'https://industrialcyber.co/feed/' },
  { id: 'darkreading', name: 'Dark Reading', url: 'https://www.darkreading.com/rss.xml' },
  { id: 'hipaajournal', name: 'HIPAA Journal', url: 'https://www.hipaajournal.com/feed/' },
  { id: 'databreaches', name: 'DataBreaches.net', url: 'https://databreaches.net/feed/' },
  { id: 'thehackernews', name: 'The Hacker News', url: 'https://feeds.feedburner.com/TheHackersNews' },
  { id: 'cyberscoop', name: 'CyberScoop', url: 'https://cyberscoop.com/feed/' },
  { id: 'statescoop', name: 'StateScoop', url: 'https://statescoop.com/feed/' },
  { id: 'zataz', name: 'ZATAZ', url: 'https://www.zataz.com/feed/', lang: 'fr' },
  { id: 'lemagit', name: 'LeMagIT', url: 'https://www.lemagit.fr/rss/ContentSyndication.xml', lang: 'fr' },
  // Government CERTs. Official = the confidence tag says so. Their vulnerability notes are
  // also listed under advisories; only incidents and state-actor campaigns reach the map.
  { id: 'cert-fr', name: 'CERT-FR', url: 'https://cert.cyber.gouv.fr/feed/', lang: 'fr', official: true, health: 'cert-fr' },
  { id: 'cert-eu', name: 'CERT-EU', url: 'https://cert.europa.eu/publications/security-advisories-rss', official: true, health: 'cert-eu' },
  { id: 'ic3-psa', name: 'FBI IC3', url: 'https://www.ic3.gov/PSA/RSS', official: true, health: 'ic3' },
  { id: 'ic3-csa', name: 'FBI IC3', url: 'https://www.ic3.gov/CSA/RSS', official: true, health: 'ic3' }
];
const CISA = 'https://www.cisa.gov/cybersecurity-advisories/all.xml';

async function getText(url, ms, fetchImpl) {
  const r = await fetchImpl(url, { headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/xml, text/xml, */*' }, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.text();
}
const why = (e) => String((e && e.message) || e || 'error').slice(0, 60);

// GDELT cyber stories from the tick's store: 14-day 'cyber' key, else the 26 h pool.
async function gdeltCyber(store, ms = 3000) {
  if (!store) return { recs: null, why: 'no store' };
  const read = async () => {
    const c = await store.get('cyber', { type: 'json' }).catch(() => null);
    if (c && Array.isArray(c.recs) && c.recs.length) return { recs: c.recs, updated: c.updated };
    const p = await store.get('pool', { type: 'json' }).catch(() => null);
    if (p && Array.isArray(p.recs)) return { recs: p.recs.filter(r => r.c === 'cyber'), updated: p.updated };
    return { recs: null, why: 'empty store' };
  };
  return Promise.race([read(), new Promise(r => setTimeout(() => r({ recs: null, why: 'store timeout' }), ms))]);
}
function gdeltItems(recs) {
  return (recs || []).filter(r => r && r.t && r.u).map(r => ({
    title: lib.plain(r.t).slice(0, 240), link: r.u, summary: '', published: gkg.msOf(String(r.s)),
    source: r.d || 'GDELT', feed: 'gdelt', lang: 'en', official: false
  })).filter(it => Number.isFinite(it.published));
}

async function collect({ now = Date.now(), fetchImpl = globalThis.fetch, feeds = FEEDS, gkgStore = null, healthStore = null } = {}) {
  const status = {};
  const items = [];
  const official = [];
  const [results, cisa, gd] = await Promise.all([
    Promise.allSettled(feeds.map(f => getText(f.url, 6500, fetchImpl).then(xml => ({ f, xml })))),
    getText(CISA, 6500, fetchImpl).then(x => lib.advisories(x), e => { status.cisa = why(e); return []; }),
    gdeltCyber(gkgStore)
  ]);
  const tally = {};   // health id -> { ok, n, err }
  const mark = (id, ok, n, err) => {
    const t = tally[id] || (tally[id] = { ok: false, n: 0, err: '' });
    if (ok) { t.ok = true; t.n += n; } else if (!t.err) t.err = err;
  };
  results.forEach((r, i) => {
    const f = feeds[i];
    const hid = f.health || 'cyber-publishers';
    if (r.status !== 'fulfilled') { status[f.id] = why(r.reason); mark(hid, false, 0, f.id + ': ' + status[f.id]); return; }
    try {
      const got = lib.parseFeed(r.value.xml, f);
      items.push(...got);
      if (f.official) official.push(...got);
      status[f.id] = 'ok';
      mark(hid, true, got.length);
    } catch (e) { status[f.id] = 'parse: ' + why(e); mark(hid, false, 0, f.id + ': ' + status[f.id]); }
  });
  if (!status.cisa) status.cisa = 'ok';
  mark('cisa', status.cisa === 'ok', cisa.length, status.cisa);
  if (gd.recs) {
    const g = gdeltItems(gd.recs);
    items.push(...g);
    status.gdelt = 'ok';
    mark('cyber-gkg', g.length > 0, g.length, 'no cyber stories in store');
  } else if (gkgStore) {
    status.gdelt = gd.why;
    mark('cyber-gkg', false, 0, gd.why);
  }
  // p250: curated seed incidents ride the same pipeline (see _lib comment).
  items.push(...lib.curatedSeeds(now));
  const okCount = Object.values(status).filter(v => v === 'ok').length;
  // Advisories: CISA first as before, then the newest official CERT notes, newest first.
  const certNotes = official.sort((a, b) => b.published - a.published).slice(0, 8)
    .map(a => ({ title: a.title, link: a.link, published: new Date(a.published).toISOString(), source: a.source }));
  const advisories = [...cisa.map(a => ({ ...a, source: a.source || 'CISA' })), ...certNotes]
    .sort((a, b) => Date.parse(b.published) - Date.parse(a.published))
    .filter((a, i, all) => all.findIndex(x => x.title === a.title) === i).slice(0, 12);
  if (healthStore) {
    await Promise.race([
      Promise.all(Object.entries(tally).map(([id, t]) => health.record(healthStore, id, { ok: t.ok, n: t.n, err: t.err }, now))),
      new Promise(r => setTimeout(r, 400))
    ]).catch(() => {});
  }
  return {
    ok: okCount > 0,
    checked: new Date(now).toISOString(),
    incidents: lib.build(items, now),
    advisories,
    feeds: status
  };
}

exports.collect = collect;
exports.FEEDS = FEEDS;

// Last good answer, so a bad minute (every feed timing out at once) shows the previous map
// marked stale instead of an empty one. Written at most every 10 minutes per container.
const LAST = { store: 'cyber-incidents', key: 'last', everyMs: 10 * 60 * 1000 };
let lastWrite = 0;
async function keepLast(store, out, now) {
  if (!store || !out.ok || !out.incidents.length || now - lastWrite < LAST.everyMs) return;
  lastWrite = now;
  await Promise.race([store.setJSON(LAST.key, out), new Promise(r => setTimeout(r, 400))]).catch(() => {});
}
async function readLast(store) {
  if (!store) return null;
  return Promise.race([store.get(LAST.key, { type: 'json' }).catch(() => null), new Promise(r => setTimeout(() => r(null), 1500))]);
}

exports.handler = async (event) => {
  const _rl = rl.check(event, 'cyber-incidents', 'data'); if (_rl) return _rl;
  const json = { 'Content-Type': 'application/json; charset=utf-8' };
  if (event && event.httpMethod && event.httpMethod !== 'GET') {
    return { statusCode: 405, headers: json, body: JSON.stringify({ error: 'GET only' }) };
  }
  const now = Date.now();
  const lastStore = blobstore.store(LAST.store, event);
  const fresh = (body) => ({
    statusCode: 200,
    headers: { ...json, 'Cache-Control': 'public, max-age=300', 'Netlify-CDN-Cache-Control': 'public, durable, s-maxage=900, stale-while-revalidate=3600' },
    body: JSON.stringify(body)
  });
  const stale = async (err) => {
    const last = await readLast(lastStore);
    if (last && Array.isArray(last.incidents) && last.incidents.length) {
      return { statusCode: 200, headers: { ...json, 'Cache-Control': 'public, max-age=60', 'Netlify-CDN-Cache-Control': 'public, s-maxage=120' },
        body: JSON.stringify({ ...last, _stale: true, _stale_reason: err, _served: new Date(now).toISOString() }) };
    }
    return null;
  };
  try {
    const out = await collect({
      now,
      gkgStore: blobstore.store('gdelt-gkg', event),
      healthStore: blobstore.store(health.STORE, event)
    });
    if (out.ok && out.incidents.length) { await keepLast(lastStore, out, now); return fresh(out); }
    const old = await stale(out.ok ? 'no incidents' : 'all feeds failed');
    if (old) return old;
    return {
      statusCode: out.ok ? 200 : 502,
      headers: { ...json, 'Cache-Control': 'public, max-age=300', 'Netlify-CDN-Cache-Control': out.ok ? 'public, durable, s-maxage=900, stale-while-revalidate=3600' : 'public, s-maxage=60' },
      body: JSON.stringify(out)
    };
  } catch (e) {
    const old = await stale(why(e));
    if (old) return old;
    return { statusCode: 502, headers: { ...json, 'Cache-Control': 'no-store' }, body: JSON.stringify({ ok: false, error: why(e), incidents: [], advisories: [] }) };
  }
};
