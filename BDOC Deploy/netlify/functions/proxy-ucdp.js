// proxy-ucdp.js — UCDP organized-violence events for the conflict layer (p211)
//
// Source: Uppsala Conflict Data Program (UCDP) API, Georeferenced Event Dataset (GED)
// or the monthly Candidate Events release. Licence: CC BY 4.0, credit required.
// The API needs a free access token (request it from UCDP by email). Without one this
// function answers 503 {status:'not_configured'} and the layer says so; nothing breaks.
//
// Netlify env (set by Travon, never in code or chat):
//   UCDP_TOKEN    the access token, sent as the x-ucdp-access-token header
//   UCDP_VERSION  dataset version, e.g. 25.1 (yearly GED) or 26.0.10 (monthly candidate)
//
// GET /.netlify/functions/proxy-ucdp?days=120
//   days: how far back from today (30..730, default 120). Returns at most 3,000 events.
// Response: { status:'ok', version, count, total, credit, events:[{id,lat,lon,date,end,type,
//            best,low,high,civ,a,b,country,where,prec,src}], updated }

const API = 'https://ucdpapi.pcr.uu.se/api/gedevents/';
const PAGE = 1000;
const MAX_PAGES = 3;
const TTL = 6 * 3600; // UCDP releases monthly at most
const TYPES = { 1: 'State-based', 2: 'Non-state', 3: 'One-sided' };

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
const out = (code, obj, cache) => ({
  statusCode: code,
  headers: { ...CORS, 'Content-Type': 'application/json', 'Netlify-Vary': 'query', 'Cache-Control': cache ? `public, max-age=${TTL}` : 'no-store' },
  body: JSON.stringify(obj)
});

function credit(version) {
  const candidate = /^\d+\.0\.\d+$/.test(version);
  return candidate
    ? `UCDP Candidate Events Dataset, version ${version}. Hegre, Croicu, Eck and Högbladh (2020), Research & Politics. CC BY 4.0.`
    : `UCDP Georeferenced Event Dataset (GED), version ${version}. Sundberg and Melander (2013), Journal of Peace Research 50(4). CC BY 4.0.`;
}

function ymd(d) { return d.toISOString().slice(0, 10); }

function num(v) { const n = Number(v); return Number.isFinite(n) ? n : null; }

function trim(e) {
  const lat = num(e.latitude), lon = num(e.longitude);
  if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return {
    id: e.id != null ? String(e.id) : '',
    lat, lon,
    date: String(e.date_start || '').slice(0, 10),
    end: String(e.date_end || '').slice(0, 10),
    type: TYPES[num(e.type_of_violence)] || 'Unknown',
    best: num(e.best) || 0,
    low: num(e.low),
    high: num(e.high),
    civ: num(e.deaths_civilians),
    a: String(e.side_a || '').slice(0, 120),
    b: String(e.side_b || '').slice(0, 120),
    country: String(e.country || '').slice(0, 60),
    where: String(e.where_coordinates || '').slice(0, 120),
    prec: num(e.where_prec),
    src: String(e.source_article || '').slice(0, 240)
  };
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };

  const token = process.env.UCDP_TOKEN || '';
  const version = String(process.env.UCDP_VERSION || '').trim();
  if (!token || !/^\d+(\.\d+){1,2}$/.test(version)) {
    return out(503, {
      status: 'not_configured',
      missing: [!token && 'UCDP_TOKEN', !/^\d+(\.\d+){1,2}$/.test(version) && 'UCDP_VERSION'].filter(Boolean),
      note: 'UCDP needs a free access token. Set UCDP_TOKEN and UCDP_VERSION in Netlify env and redeploy.'
    }, false);
  }

  const q = event.queryStringParameters || {};
  let days = parseInt(q.days, 10);
  if (!Number.isFinite(days)) days = 120;
  days = Math.max(30, Math.min(730, days));
  const start = ymd(new Date(Date.now() - days * 86400000));

  const headers = { 'x-ucdp-access-token': token, 'Accept': 'application/json', 'User-Agent': 'KitsuneBDOC/8.0 (+https://kgsbdoc.netlify.app)' };
  const pageUrl = (page) => `${API}${encodeURIComponent(version)}?pagesize=${PAGE}&page=${page}&StartDate=${start}`;

  const getPage = async (page) => {
    const res = await fetch(pageUrl(page), { headers, signal: AbortSignal.timeout(7000) });
    if (res.status === 401 || res.status === 403) { const err = new Error('token rejected'); err.code = 'key_rejected'; throw err; }
    if (!res.ok) throw new Error('UCDP HTTP ' + res.status);
    const j = await res.json();
    if (!j || !Array.isArray(j.Result)) throw new Error('UCDP bad payload');
    return j;
  };

  try {
    const first = await getPage(0);
    const total = num(first.TotalCount) || first.Result.length;
    const pages = Math.min(MAX_PAGES, num(first.TotalPages) || Math.ceil(total / PAGE) || 1);
    const rest = [];
    for (let p = 1; p < pages; p++) rest.push(getPage(p));
    const more = await Promise.allSettled(rest);
    const rows = first.Result.slice();
    for (const m of more) if (m.status === 'fulfilled') rows.push(...m.value.Result);

    const events = [];
    const seen = new Set();
    for (const r of rows) {
      const t = trim(r);
      if (!t) continue;
      if (t.id && seen.has(t.id)) continue;
      if (t.id) seen.add(t.id);
      events.push(t);
    }
    return out(200, {
      status: 'ok', version, since: start, count: events.length, total,
      truncated: total > events.length,
      credit: credit(version),
      events,
      updated: new Date().toISOString()
    }, events.length > 0);
  } catch (e) {
    if (e.code === 'key_rejected') return out(503, { status: 'key_rejected', note: 'UCDP refused the access token. Check UCDP_TOKEN.' }, false);
    return out(502, { status: 'error', error: String(e.message || e).slice(0, 160) }, false);
  }
};

// p212: server-side paywall (netlify/functions/_lib/guard.js). UCDP organized violence (Operator).
// `inner` stays exported unwrapped for tests and for layer-publish.js, which calls
// handlers in-process.
module.exports.inner = module.exports.handler;
module.exports.handler = require('./_lib/guard').wrap({ name: 'proxy-ucdp', layer: 'ucdp' }, module.exports.inner);
