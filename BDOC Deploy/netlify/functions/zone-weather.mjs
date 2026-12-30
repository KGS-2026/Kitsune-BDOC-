// zone-weather.mjs — p255: NWS alerts anywhere in a watch zone, for the open page.
//   GET /.netlify/functions/zone-weather?lat=34.05&lon=-118.24&rad=100
//   -> { features: [{ id, key, event, severity, area, expires }] }
//
// The page used to ask NWS about the zone's centre point only. Matching a whole circle
// needs county and forecast zone shapes, so it happens here, with the same rules as the
// phone alerts (_lib/zone-weather.js). Stores forecast zone shapes, never who asked.
// A failed feed answers 502, never an empty list: the page then asks NWS itself.
import { getStore } from '@netlify/blobs';
import weather from './_lib/zone-weather.js';
import zones from './_lib/zone-alerts.js';
const _rlMod = import('./_lib/ratelimit.js').then(m => m.default || m).catch(() => null);

const UA = 'KitsuneGlobal/BDOC (kgsbdoc.netlify.app)';
const J = (obj, status, cache) => new Response(JSON.stringify(obj), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': cache, 'Netlify-Vary': 'query' }
});

// A page with ten zones asks ten times in a row; the national list is read once for all.
const HOLD_MS = 60 * 1000;
let held = null;
async function getJson(url, ms) {
  if (url === weather.NATIONAL && held && Date.now() - held.t < HOLD_MS) return held.data;
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/geo+json' }, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(String(r.status));
  const data = await r.json();
  if (url === weather.NATIONAL) held = { t: Date.now(), data };
  return data;
}

export default async (req) => {
  const _rl = (await _rlMod)?.checkRequest(req, 'zone-weather', 'data'); if (_rl) return _rl;
  const q = new URL(req.url).searchParams;
  const has = ['lat', 'lon', 'rad'].every(k => (q.get(k) || '').trim());
  const [z] = has ? zones.cleanZones([{ id: 'z', lat: q.get('lat'), lon: q.get('lon'), radKm: q.get('rad') }]) : [];
  if (!z) return J({ error: 'lat, lon and rad required' }, 400, 'no-store');
  if (!zones.isUS(z)) return J({ features: [] }, 200, 'public, max-age=300');

  let store = null;
  try { store = getStore('bdoc-nws-zones'); } catch (_) {}
  const now = Date.now();
  const geo = await weather.create({ getJson, store, now }).forZone(z, p => zones.nwsLive(p, now));
  if (!geo) return J({ error: 'NWS did not answer' }, 502, 'no-store');
  return J({
    features: geo.features.filter(f => zones.nwsLive(f.properties || {}, now)).map(f => ({
      id: f.id, key: zones.nwsKey(f.properties, f.id), event: f.properties.event, severity: f.properties.severity,
      area: String(f.properties.areaDesc || '').slice(0, 200), expires: f.properties.expires
    }))
  }, 200, 'public, max-age=60, s-maxage=120');
};

export const config = { path: '/.netlify/functions/zone-weather' };
