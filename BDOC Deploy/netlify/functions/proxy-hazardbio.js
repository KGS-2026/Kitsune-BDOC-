// proxy-hazardbio.js — Biological Hazard Layer + nearby plants (p210: GBIF, open licences only)
// p210: was a straight iNaturalist API proxy. iNaturalist observations carry each observer's own
// licence and many are CC BY-NC, which a paid app can't show. GBIF.org indexes the same
// iNaturalist research-grade observations (dataset 50c9509d-22c7-4a22-a47d-8c48425ef4a7, plus
// other datasets) and lets us ask for CC0 and CC BY 4.0 records only. Photos carry their OWN
// licence (a CC0 record can have a CC BY-NC photo), so a photo is passed on only when its own
// licence is CC0 or CC BY too. CC BY needs the observer credited: every record carries `by`
// (rightsHolder / recordedBy) and `license`, and the popup shows both plus "via GBIF.org".
// Viewport-driven: caller passes camera bounds (or lat/lng/radius for category=plants).
const GBIF = 'https://api.gbif.org/v1/occurrence/search';
const CATEGORIES = {
  ticks:    { names: ['Ixodida'],                        label: 'Ticks' },
  vsnakes:  { names: ['Viperidae', 'Elapidae'],          label: 'Venomous Snakes' },
  vspiders: { names: ['Latrodectus', 'Loxosceles'],      label: 'Venomous Spiders' },
  vinsects: { names: ['Vespidae', 'Solenopsis invicta'], label: 'Stinging Insects' },
  scorp:    { names: ['Scorpiones'],                     label: 'Scorpions' },
  plants:   { names: ['Plantae'],                        label: 'Plants' }
};
const LICENSE_OK = /publicdomain\/zero\/1\.0|creativecommons\.org\/licenses\/by\/4\.0|^CC0_1_0$|^CC_BY_4_0$/i;
function licName(u) {
  const s = String(u || '');
  if (/publicdomain\/zero|CC0/i.test(s)) return 'CC0';
  if (/licenses\/by\/4\.0|CC_BY_4_0/i.test(s)) return 'CC BY 4.0';
  return '';
}
const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : NaN; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }, body: '' };
  }
  const headers = {
    'Content-Type': 'application/json',
    'Netlify-Vary': 'query', 'Cache-Control': 'public, max-age=1800', // 30 min — species observations move slowly
    'Access-Control-Allow-Origin': '*'
  };
  const p = event.queryStringParameters || {};
  const catKey = p.category || 'ticks';
  const cat = CATEGORIES[catKey];
  if (!cat) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Unknown category. Allowed: ' + Object.keys(CATEGORIES).join(', ') }) };
  }
  let nelat = num(p.nelat), nelng = num(p.nelng), swlat = num(p.swlat), swlng = num(p.swlng);
  if (![nelat, nelng, swlat, swlng].every(Number.isFinite)) {
    const lat = num(p.lat), lng = num(p.lng), r = num(p.radius);
    if ([lat, lng].every(Number.isFinite)) {
      const km = Number.isFinite(r) ? clamp(r, 1, 100) : 10;
      const dLat = km / 111, dLng = km / (111 * Math.max(0.1, Math.cos(lat * Math.PI / 180)));
      nelat = lat + dLat; swlat = lat - dLat; nelng = lng + dLng; swlng = lng - dLng;
    }
  }
  if (![nelat, nelng, swlat, swlng].every(Number.isFinite)) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Missing/invalid bounds: nelat, nelng, swlat, swlng (or lat, lng, radius)' }) };
  }
  nelat = clamp(nelat, -90, 90); swlat = clamp(swlat, -90, 90); nelng = clamp(nelng, -180, 180); swlng = clamp(swlng, -180, 180);
  const perPage = Math.min(parseInt(p.limit || '200', 10) || 200, 300);
  const year = new Date().getUTCFullYear();
  const qs = new URLSearchParams();
  cat.names.forEach(n => qs.append('scientificName', n));
  qs.append('license', 'CC0_1_0');
  qs.append('license', 'CC_BY_4_0');
  qs.set('decimalLatitude', Math.min(swlat, nelat).toFixed(3) + ',' + Math.max(swlat, nelat).toFixed(3));
  qs.set('decimalLongitude', Math.min(swlng, nelng).toFixed(3) + ',' + Math.max(swlng, nelng).toFixed(3));
  qs.set('hasCoordinate', 'true');
  qs.set('hasGeospatialIssue', 'false');
  qs.set('occurrenceStatus', 'PRESENT');
  qs.set('year', (year - 2) + ',' + year);
  qs.set('limit', String(perPage));
  const url = GBIF + '?' + qs.toString();
  try {
    const res = await fetch(url, { headers: { 'Accept': 'application/json', 'User-Agent': 'KitsuneBDOC/8.0 (+https://kgsbdoc.netlify.app)' }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`GBIF ${res.status}`);
    const raw = await res.json();
    const out = (raw.results || []).filter(o => LICENSE_OK.test(String(o.license || ''))).map(o => {
      const m = (o.media || []).find(x => x && x.identifier && LICENSE_OK.test(String(x.license || '')));
      let photo = m ? String(m.identifier) : null;
      if (photo && /inaturalist-open-data\.s3\.amazonaws\.com\/photos\/\d+\/original\./.test(photo)) photo = photo.replace('/original.', '/medium.');
      if (photo && !/^https:\/\//.test(photo)) photo = null;
      return {
        id: o.key,
        lat: o.decimalLatitude, lon: o.decimalLongitude,
        sci: o.species || o.scientificName || null,
        common: o.vernacularName || null,
        kingdom: o.kingdom || null,
        date: o.eventDate ? String(o.eventDate).slice(0, 10) : null,
        by: o.rightsHolder || o.recordedBy || null,
        license: licName(o.license),
        photo,
        photo_by: m ? (m.rightsHolder || m.creator || o.rightsHolder || null) : null,
        photo_license: m ? licName(m.license) : null,
        dataset: o.datasetName || null,
        url: (typeof o.references === 'string' && /^https:\/\//.test(o.references)) ? o.references : ('https://www.gbif.org/occurrence/' + o.key)
      };
    }).filter(r => Number.isFinite(r.lat) && Number.isFinite(r.lon));
    return {
      statusCode: 200, headers,
      body: JSON.stringify({ category: catKey, label: cat.label, source: 'GBIF.org', licenses: ['CC0', 'CC BY 4.0'], _total: raw.count || 0, _returned: out.length, data: out })
    };
  } catch (e) {
    return { statusCode: 502, headers, body: JSON.stringify({ error: e.message, source: 'GBIF.org' }) };
  }
};

// p212: server-side paywall (netlify/functions/_lib/guard.js). Scan Vegetation (right-click, free) reads category=plants; the Bio Hazard layer is Operator.
// `inner` stays exported unwrapped for tests and for layer-publish.js, which calls
// handlers in-process.
module.exports.inner = module.exports.handler;
module.exports.handler = require('./_lib/guard').wrap({ name: 'proxy-hazardbio', layer: (e) => (e.queryStringParameters || {}).category === 'plants' ? null : 'hazardbio' }, module.exports.inner);
