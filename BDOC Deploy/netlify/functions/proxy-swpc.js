// Proxy for NOAA Space Weather Prediction Center (SWPC)
// Fetches planetary Kp index (geomagnetic storm level) + GOES X-ray flux (solar flares)
// No API key required. CORS not reliably set on SWPC CDN.
// Phase 19c (2026-05-15)
exports.handler = async (event) => {
  const headers = {
    'Content-Type': 'application/json',
    'Netlify-Vary': 'query', 'Cache-Control': 'public, max-age=900', // 15 min — SWPC updates ~hourly
    'Access-Control-Allow-Origin': '*'
  };

  try {
    const [kpRes, xrayRes] = await Promise.allSettled([
      fetch('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json', {
        signal: AbortSignal.timeout(8000),
        headers: { 'Accept': 'application/json', 'User-Agent': 'KitsuneGlobal/BDOC-8.0' }
      }).then(r => { if (!r.ok) throw new Error('Kp ' + r.status); return r.json(); }),
      fetch('https://services.swpc.noaa.gov/json/goes/primary/xrays-6-hour.json', {
        signal: AbortSignal.timeout(8000),
        headers: { 'Accept': 'application/json', 'User-Agent': 'KitsuneGlobal/BDOC-8.0' }
      }).then(r => { if (!r.ok) throw new Error('Xray ' + r.status); return r.json(); })
    ]);

    // Kp index: NEW format (2026) = array of objects [{time_tag, Kp, a_running, station_count}, ...]
    // Legacy format = array of arrays [[time_tag, kp, observed, noaa_scale], ...] w/ header row.
    // Handle both — NOAA changed this without notice (broke prod: kp:null forever).
    let currentKp = null, gScale = null; // p255: null = no reading, not a quiet one
    if (kpRes.status === 'fulfilled' && Array.isArray(kpRes.value) && kpRes.value.length > 1) {
      let vals;
      if (Array.isArray(kpRes.value[0])) {
        // legacy array-of-arrays
        const rows = kpRes.value.slice(1);
        vals = rows.slice(-4).map(r => parseFloat(r[1])).filter(v => !isNaN(v));
      } else {
        // object format
        vals = kpRes.value.slice(-4).map(r => parseFloat(r.Kp ?? r.kp ?? r.kp_index)).filter(v => !isNaN(v));
      }
      currentKp = vals.length ? Math.max(...vals) : null;
      if (currentKp !== null) {
        if (currentKp >= 9)      gScale = 'G5';
        else if (currentKp >= 8) gScale = 'G4';
        else if (currentKp >= 7) gScale = 'G3';
        else if (currentKp >= 6) gScale = 'G2';
        else if (currentKp >= 5) gScale = 'G1';
        else                     gScale = 'G0';
      }
    }

    // X-ray flux: [{time_tag, energy, flux}, ...] — use long channel (0.1-0.8nm) for flare class
    let xrayFlux = null, flareClass = null;
    if (xrayRes.status === 'fulfilled' && Array.isArray(xrayRes.value) && xrayRes.value.length > 0) {
      const longCh = xrayRes.value.filter(r => r.energy && r.energy.includes('0.8'));
      const latest = longCh.length ? longCh[longCh.length - 1] : xrayRes.value[xrayRes.value.length - 1];
      xrayFlux = parseFloat(latest.flux);
      if (!isNaN(xrayFlux)) {
        if      (xrayFlux >= 1e-4) flareClass = 'X' + (xrayFlux / 1e-4).toFixed(1);
        else if (xrayFlux >= 1e-5) flareClass = 'M' + (xrayFlux / 1e-5).toFixed(1);
        else if (xrayFlux >= 1e-6) flareClass = 'C' + (xrayFlux / 1e-6).toFixed(1);
        else if (xrayFlux >= 1e-7) flareClass = 'B' + (xrayFlux / 1e-7).toFixed(1);
        else                       flareClass = 'A' + (xrayFlux / 1e-8).toFixed(1);
      }
    }

    if (currentKp === null && !flareClass) throw new Error('Kp and X-ray feeds both unavailable');
    // A half answer is worth showing but not worth keeping for 15 minutes.
    if (currentKp === null || !flareClass) headers['Cache-Control'] = 'public, max-age=60';

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({ kp: currentKp, gScale, flareClass, xrayFlux, updated: new Date().toISOString() })
    };
  } catch (e) {
    return {
      statusCode: 502,
      headers: { ...headers, 'Cache-Control': 'no-store' },
      body: JSON.stringify({ error: e.message, source: 'NOAA-SWPC' })
    };
  }
};

// p212: server-side paywall (netlify/functions/_lib/guard.js). Space weather panel is free (Recon).
// `inner` stays exported unwrapped for tests and for layer-publish.js, which calls
// handlers in-process.
module.exports.inner = module.exports.handler;
module.exports.handler = require('./_lib/guard').wrap({ name: 'proxy-swpc', layer: 'spaceweather' }, module.exports.inner);
