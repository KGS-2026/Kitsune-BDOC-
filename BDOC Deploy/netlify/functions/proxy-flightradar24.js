// proxy-flightradar24.js — route of ONE aircraft (origin, destination, airline) from the
// FlightRadar24 Business API.  GET ?callsign=BAW123
// Env var: FlightRadar (set in Netlify → Site configuration → Environment variables)
//
// p256: FR24 bills per flight returned (about 8 credits each on this endpoint) and the
// Explorer plan holds 30,000 a month. This used to ask for every flight in view, so one look
// at a busy sky could spend the month, after which FR24 answers 402. Never ask by bounds here.
// Phase 26 (2026-05-30) — KGS BDOC / Kitsune Global Solutions LLC

const FR24_BASE = 'https://fr24api.flightradar24.com';
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };

// FR24 said no (no credits, bad key, too fast): stop asking for a while instead of on every click.
let pause = null; // { until, status, error }

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: CORS, body: '' };
  }

  const key = process.env.FlightRadar;
  if (!key) {
    return {
      statusCode: 503,
      headers: { ...CORS, 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'FlightRadar env var not configured in Netlify', hint: 'Set variable named "FlightRadar" in Netlify → Site configuration → Environment variables' })
    };
  }

  const callsign = String((event.queryStringParameters || {}).callsign || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{2,8}$/.test(callsign)) {
    return {
      statusCode: 400,
      headers: { ...CORS, 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Required: callsign (2 to 8 letters and digits)' })
    };
  }

  if (pause && Date.now() < pause.until) {
    return {
      statusCode: pause.status,
      headers: { ...CORS, 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: pause.error, paused: true })
    };
  }

  const url = `${FR24_BASE}/api/live/flight-positions/full?callsigns=${callsign}&limit=1`;

  try {
    const res = await fetch(url, {
      headers: {
        'Authorization': `Bearer ${key}`,
        'Accept': 'application/json',
        'Accept-Version': 'v1',
        'User-Agent': 'KitsuneGlobal/BDOC-8.0'
      },
      signal: AbortSignal.timeout(8000)
    });

    if (!res.ok) {
      // Surface the FR24 error body so the operator can see quota/auth messages
      const errText = await res.text().catch(() => '');
      console.error(`[proxy-flightradar24] FR24 returned ${res.status}: ${errText.slice(0, 300)}`);
      if ([401, 402, 403, 429].includes(res.status)) {
        pause = { until: Date.now() + (res.status === 429 ? 60e3 : 3600e3), status: res.status, error: `FR24 API ${res.status}` };
      }
      return {
        statusCode: res.status,
        headers: { ...CORS, 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: `FR24 API ${res.status}`, detail: errText.slice(0, 200) })
      };
    }

    const body = await res.text();
    return {
      statusCode: 200,
      headers: {
        ...CORS,
        'Content-Type': 'application/json',
        // A route does not change in flight; every repeat costs credits.
        'Netlify-Vary': 'query', 'Cache-Control': 'public, max-age=300'
      },
      body
    };
  } catch (e) {
    console.error('[proxy-flightradar24] fetch error:', e.message);
    return {
      statusCode: 502,
      headers: { ...CORS, 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: e.message, source: 'proxy-flightradar24' })
    };
  }
};

// p212: server-side paywall (netlify/functions/_lib/guard.js). Aircraft layer (Operator). Paid FlightRadar24 key.
// `inner` stays exported unwrapped for tests and for layer-publish.js, which calls
// handlers in-process.
module.exports.inner = module.exports.handler;
module.exports._resetPause = () => { pause = null; };
module.exports.handler = require('./_lib/guard').wrap({ name: 'proxy-flightradar24', layer: 'air' }, module.exports.inner);
