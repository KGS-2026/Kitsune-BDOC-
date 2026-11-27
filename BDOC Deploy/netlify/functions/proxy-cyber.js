// proxy-cyber.js — Unified cyber threat IOC geocoder
// Sources (C2 leg):
//   Feodo Tracker botnet C2 blocklist (abuse.ch, keyless, CC0) — online rows only.
// Compromised-host leg: Emerging Threats compromised-ips.txt.
// p211: ThreatFox and C2IntelFeeds removed. abuse.ch terms 4.1: commercial use of
//   ThreatFox "may require a paid subscription, which will be managed by Spamhaus".
//   C2IntelFeeds is CC BY-NC-SA 4.0, non-commercial use only. BDOC is a paid app, so
//   neither may feed it. Re-add ThreatFox only with a written Spamhaus licence.
// Geocoding (p210): IP2Location LITE DB1, offline, country precision (_lib/ipgeo.js).
//   Was ip-api.com, whose free endpoint is non-commercial only. If the LITE data file
//   has not been built yet, sources.geo says needs_db and nothing is plotted.
// Every leg reports {status,count} in `sources` so the client can say which feed
// is down instead of reading "0 C2 servers" as "no C2 servers". (p208)

const ipgeo = require('./_lib/ipgeo');

const CACHE_TTL = 30 * 60; // seconds
const UA = 'KitsuneBDOC/8.0 (+https://kgsbdoc.netlify.app)';
const C2_CAP = 110;   // geocode budget for C2 rows (of 200 total) so ET can't crowd them out
const GEO_CAP = 200;

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }, body: '' };
  }

  const headers = {
    'Content-Type': 'application/json',
    'Netlify-Vary': 'query', 'Cache-Control': `public, max-age=${CACHE_TTL}`,
    'Access-Control-Allow-Origin': '*'
  };

  try {
    const legs = { feodo: fetchFeodo, et: fetchEmergingThreats };
    const names = Object.keys(legs);
    const settled = await Promise.allSettled(names.map(n => legs[n]()));
    const sources = {};
    const got = {};
    names.forEach((n, i) => {
      const s = settled[i];
      if (s.status === 'fulfilled' && s.value && s.value.skipped) {
        sources[n] = { status: s.value.skipped, count: 0 };
        got[n] = [];
      } else if (s.status === 'fulfilled') {
        got[n] = s.value || [];
        sources[n] = { status: 'ok', count: got[n].length };
      } else {
        got[n] = [];
        sources[n] = { status: 'error', count: 0, error: String(s.reason && s.reason.message || s.reason).slice(0, 120) };
      }
    });

    // Build IP → metadata map (C2 leg first; ET only fills gaps)
    const ipMap = new Map();
    for (const leg of ['feodo']) {
      for (const entry of got[leg]) {
        if (ipMap.has(entry.ip)) continue;
        ipMap.set(entry.ip, {
          source:      leg,
          malware:     entry.malware,
          threat_type: entry.threat_type || 'botnet_cc',
          confidence:  entry.confidence,
          port:        entry.port
        });
      }
    }
    const c2IPs = sampleEvenly([...ipMap.keys()], C2_CAP);
    const etIPs = [];
    for (const ip of got.et) {
      if (ipMap.has(ip)) continue;
      ipMap.set(ip, { source: 'emerging_threats', malware: 'Compromised Host', threat_type: 'compromised', confidence: 70, port: null });
      etIPs.push(ip);
    }
    const sampleIPs = c2IPs.concat(sampleEvenly(etIPs, GEO_CAP - c2IPs.length));

    // Geocode locally (IP2Location LITE DB1 -> country centroid)
    const geoResults = geocodeLocal(sampleIPs);
    sources.geo = ipgeo.ready()
      ? { status: 'ok', provider: 'IP2Location LITE', precision: 'country', count: geoResults.length }
      : { status: 'needs_db', provider: 'IP2Location LITE', count: 0 };

    const features = [];
    for (const geo of geoResults) {
      if (geo.status !== 'success') continue;
      if (!geo.lat || !geo.lon)    continue;
      const meta = ipMap.get(geo.query) || {};
      features.push({
        ip:          geo.query,
        lat:         geo.lat,
        lon:         geo.lon,
        country:     geo.country || '',
        city:        '',
        isp:         '',
        precision:   'country',
        source:      meta.source      || 'unknown',
        malware:     meta.malware     || '',
        threat_type: meta.threat_type || '',
        confidence:  meta.confidence  || 50,
        port:        meta.port        || null
      });
    }
    const c2Total = got.feodo.length;
    if (!features.length) headers['Cache-Control'] = 'no-store';

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        count:           features.length,
        c2_count:        c2Total,
        et_count:        got.et.length,
        sources,
        geocoded:        { requested: sampleIPs.length, ok: features.length },
        attribution:     ipgeo.ATTRIBUTION,
        features,
        updated:         new Date().toISOString()
      })
    };
  } catch (e) {
    return {
      statusCode: 502,
      headers: Object.assign({}, headers, { 'Cache-Control': 'no-store' }),
      body: JSON.stringify({ error: e.message, source: 'proxy-cyber' })
    };
  }
};

function sampleEvenly(arr, n) {
  if (n <= 0) return [];
  if (arr.length <= n) return arr.slice();
  const out = [];
  const step = arr.length / n;
  for (let i = 0; i < n; i++) out.push(arr[Math.floor(i * step)]);
  return out;
}

function validIP(ip) {
  return /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(ip || '') &&
    !ip.startsWith('0.') && ip !== '127.0.0.1' && !ip.startsWith('10.') && !ip.startsWith('192.168.');
}

// ─── Feodo Tracker botnet C2 (keyless) ───────────────────────────────────────
async function fetchFeodo() {
  const res = await fetch('https://feodotracker.abuse.ch/downloads/ipblocklist.json', {
    signal: AbortSignal.timeout(5000), headers: { 'User-Agent': UA }
  });
  if (!res.ok) throw new Error(`Feodo HTTP ${res.status}`);
  const j = await res.json();
  if (!Array.isArray(j)) throw new Error('Feodo bad payload');
  return j.filter(r => r && r.status === 'online' && validIP(r.ip_address)).map(r => ({
    ip: r.ip_address, port: r.port != null ? String(r.port) : null,
    malware: (r.malware || 'Botnet') + ' botnet C2', threat_type: 'botnet_cc', confidence: 90
  }));
}

// ─── Emerging Threats ────────────────────────────────────────────────────────
async function fetchEmergingThreats() {
  const res = await fetch('https://rules.emergingthreats.net/blockrules/compromised-ips.txt', {
    signal:  AbortSignal.timeout(5000), // Phase 22: was 8s
    headers: { 'User-Agent': UA }
  });
  if (!res.ok) throw new Error(`Emerging Threats HTTP ${res.status}`);
  const text = await res.text();

  const ips = [];
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#') || t.startsWith(';')) continue;
    if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(t)) ips.push(t);
  }
  // Sample evenly — don't hammer geocoder with 3000 IPs
  const step = Math.max(1, Math.floor(ips.length / 280));
  return ips.filter((_, i) => i % step === 0);
}

// ─── local geocoding (p210) ──────────────────────────────────────────────────
// Same result shape the old ip-api batch call produced, so the feature builder above
// is unchanged: { status, lat, lon, country, query }.
function geocodeLocal(ips) {
  const out = [];
  for (const ip of ips) {
    const g = ipgeo.lookup(ip);
    if (!g || g.lat == null) continue;
    out.push({ status: 'success', lat: g.lat, lon: g.lon, country: g.country, query: ip });
  }
  return out;
}

// p212: server-side paywall (netlify/functions/_lib/guard.js). Threat IOC layer (Operator).
// `inner` stays exported unwrapped for tests and for layer-publish.js, which calls
// handlers in-process.
module.exports.inner = module.exports.handler;
module.exports.handler = require('./_lib/guard').wrap({ name: 'proxy-cyber', layer: 'ioc' }, module.exports.inner);
