// The tools this server offers. Each one is a GET against a public BDOC endpoint that
// needs no account and no key. Nothing here writes, signs in or reaches a paid feed.
'use strict';

const DEFAULT_BASE = 'https://kgsbdoc.netlify.app';
const TIMEOUT_MS = 15000;
const UA = 'bdoc-mcp/0.1.0';

const THEATERS = ['iran', 'levant', 'ukraine', 'redsea', 'sudan', 'sahel', 'myanmar'];
// Same boxes as BDOC Deploy/netlify/functions/_lib/incidents.js: [west, south, east, north].
const BOXES = {
  iran: [44, 23, 63.5, 40], levant: [34, 29, 42.5, 37.5], ukraine: [22, 44, 50, 57], redsea: [32, 10, 60, 23],
  sudan: [21.8, 8.7, 32, 23], sahel: [-17, 8, 21.8, 24], myanmar: [92, 9.5, 102, 28.6]
};
// CAMEO root codes used by GDELT.
const CAMEO = { 18: 'assault', 19: 'armed fighting', 20: 'mass violence' };

// A problem to tell the caller about in plain words.
class ToolError extends Error {}

async function getJson(ctx, path) {
  let res;
  try {
    res = await ctx.fetch(ctx.base + path, {
      method: 'GET',
      headers: { 'User-Agent': UA, Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
  } catch (e) {
    throw new ToolError('Could not reach BDOC: ' + (e && e.name === 'TimeoutError' ? 'timed out' : 'network error') + '.');
  }
  let body = null;
  try { body = await res.json(); } catch (_) { body = null; }
  if (res.status === 429) throw new ToolError('BDOC rate limit reached. Wait a minute and try again.');
  if (!res.ok) throw new ToolError((body && typeof body.error === 'string' && body.error) || 'BDOC answered HTTP ' + res.status + '.');
  if (!body || typeof body !== 'object') throw new ToolError('BDOC sent an unreadable answer.');
  return body;
}

function number(args, name, min, max) {
  const v = args[name];
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    throw new ToolError(name + ' must be a number from ' + min + ' to ' + max + '.');
  }
  return v;
}

function choice(args, name, allowed, fallback) {
  const v = args[name];
  if (v === undefined) return fallback;
  if (!allowed.includes(v)) throw new ToolError(name + ' must be one of: ' + allowed.join(', ') + '.');
  return v;
}

function count(args, fallback, max) {
  if (args.limit === undefined) return fallback;
  const v = number(args, 'limit', 1, max);
  return Math.floor(v);
}

async function countySitrep(args, ctx) {
  const lat = number(args, 'lat', -90, 90), lon = number(args, 'lon', -180, 180);
  const b = await getJson(ctx, '/.netlify/functions/county-brief?lat=' + lat + '&lon=' + lon);
  const lines = Array.isArray(b.sitrep) ? b.sitrep : typeof b.sitrep === 'string' ? [b.sitrep] : null;
  if (!lines) throw new ToolError('BDOC sent no SITREP text.');
  return lines.join('\n');
}

async function feedHealth(args, ctx) {
  const want = choice(args, 'status', ['all', 'problems', 'ok', 'stale', 'idle', 'down', 'unknown'], 'problems');
  const r = await getJson(ctx, '/.netlify/functions/feed-health');
  if (!Array.isArray(r.sources)) throw new ToolError('BDOC sent no source list.');
  if (r.ok === false) throw new ToolError('BDOC could not read its feed records, so source status is unknown right now.');
  const rows = r.sources.filter(s => want === 'all' || (want === 'problems' ? s.status === 'down' || s.status === 'stale' : s.status === want));
  const c = r.counts || {};
  const out = ['BDOC feed health, checked ' + r.checked,
    ['ok', 'stale', 'down', 'idle', 'unknown'].map(k => k + ' ' + (c[k] || 0)).join(' · '),
    'down = the last call failed; idle = last call worked but nobody has asked lately; unknown = not asked since deploy.', ''];
  if (!rows.length) out.push(want === 'problems' ? 'No source is down or stale.' : 'No source has status "' + want + '".');
  for (const s of rows) {
    out.push('- [' + s.status + '] ' + s.label + (s.layer ? ' (' + s.layer + ')' : '') +
      ', last data ' + (s.lastOk || 'never recorded') + (s.lastErr ? ', last error: ' + s.lastErr : ''));
  }
  return out.join('\n');
}

async function gpsInterference(args, ctx) {
  const min = choice(args, 'min_level', ['medium', 'high'], 'medium');
  const limit = count(args, 25, 200);
  const r = await getJson(ctx, '/.netlify/functions/gps-interference');
  if (!Array.isArray(r.cells)) throw new ToolError('BDOC sent no GPS cells.');
  if (!r.updated || !r.hours) return 'BDOC has no GPS interference samples right now. That is missing data, not a clear sky.';
  const cells = r.cells.filter(c => c.level === 'high' || (min === 'medium' && c.level === 'medium')).sort((a, b) => b.pct - a.pct);
  const out = ['GPS interference seen in aircraft reports, ' + r.hours + ' hourly samples, updated ' + r.updated,
    'Each cell is ' + r.cellDeg + ' degree; lat/lon is its south-west corner. Only sampled regions are covered.',
    cells.length + ' cell(s) at ' + min + ' or above' + (cells.length > limit ? ', showing ' + limit : '') + '.', ''];
  for (const c of cells.slice(0, limit)) out.push('- ' + c.lat + ', ' + c.lon + ': ' + c.pct + '% degraded (' + c.bad + ' of ' + c.total + ' reports) [' + c.level + ']');
  return out.join('\n');
}

function theaterOf(lat, lon) {
  return THEATERS.find(id => { const [w, s, e, n] = BOXES[id]; return lon >= w && lon <= e && lat >= s && lat <= n; }) || 'world';
}

async function recentIncidents(args, ctx) {
  const days = args.days === undefined ? 2 : Math.floor(number(args, 'days', 1, 45));
  const theater = choice(args, 'theater', ['all', ...THEATERS], 'all');
  const limit = count(args, 25, 100);
  const since = new Date(ctx.now() - (days - 1) * 864e5).toISOString().slice(0, 10).replace(/-/g, '');
  const r = await getJson(ctx, '/.netlify/functions/incidents-recent?since=' + since);
  if (!r.days || typeof r.days !== 'object') throw new ToolError('BDOC sent no incident days.');
  const rows = [];
  for (const [day, list] of Object.entries(r.days)) {
    for (const e of Array.isArray(list) ? list : []) if (theater === 'all' || theaterOf(e.lat, e.lon) === theater) rows.push({ day, ...e });
  }
  rows.sort((a, b) => b.day.localeCompare(a.day) || b.a - a.a);
  const out = ['Incident clusters machine-coded from news reports (GDELT), updated ' + (r.updated || 'unknown'),
    'Unverified: location and type come from automated reading of articles. Open the link before relying on one.',
    rows.length + ' cluster(s) in the last ' + days + ' day(s)' + (theater === 'all' ? '' : ' in ' + theater) + (rows.length > limit ? ', showing ' + limit + ' (newest, most reported first)' : '') + '.', ''];
  if (!Object.keys(r.days).length) out.push('BDOC returned no days at all, which means missing data rather than a quiet period.');
  for (const e of rows.slice(0, limit)) {
    out.push('- ' + e.day + ' ' + (CAMEO[String(e.code).slice(0, 2)] || 'event') + ' (CAMEO ' + e.code + '), ' + (e.place || e.lat + ', ' + e.lon) +
      ', ' + e.a + ' article(s)' + (e.url ? ' ' + e.url : ''));
  }
  return out.join('\n');
}

const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: true };

const TOOLS = [
  {
    name: 'county_sitrep',
    description: 'Plain-text situation report for the U.S. county under a point: NWS warnings, river gauges, tropical storms, satellite fire detections, earthquakes, open FEMA shelters and forecast. Says which sources did not answer. U.S. only.',
    inputSchema: obj({
      lat: { type: 'number', minimum: -90, maximum: 90, description: 'Latitude in decimal degrees' },
      lon: { type: 'number', minimum: -180, maximum: 180, description: 'Longitude in decimal degrees (west is negative)' }
    }, ['lat', 'lon']),
    run: countySitrep
  },
  {
    name: 'feed_health',
    description: 'When each BDOC data source last answered, and which are down or stale.',
    inputSchema: obj({ status: { type: 'string', enum: ['all', 'problems', 'ok', 'stale', 'idle', 'down', 'unknown'], description: 'Which sources to list. Default: problems (down or stale).' } }),
    run: feedHealth
  },
  {
    name: 'gps_interference',
    description: 'Places where aircraft reported degraded GPS in the last 24 hours (possible jamming), worst first.',
    inputSchema: obj({
      min_level: { type: 'string', enum: ['medium', 'high'], description: 'Default medium.' },
      limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Default 25.' }
    }),
    run: gpsInterference
  },
  {
    name: 'recent_incidents',
    description: 'Recent violent-incident clusters machine-coded from news reports (GDELT). Unverified; each carries a source link.',
    inputSchema: obj({
      days: { type: 'integer', minimum: 1, maximum: 45, description: 'How many days back, counting today. Default 2.' },
      theater: { type: 'string', enum: ['all', ...THEATERS], description: 'Default all.' },
      limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Default 25.' }
    }),
    run: recentIncidents
  }
];

function context(opts = {}) {
  return {
    base: String(opts.base || process.env.BDOC_BASE_URL || DEFAULT_BASE).replace(/\/+$/, ''),
    fetch: opts.fetch || globalThis.fetch,
    now: opts.now || Date.now
  };
}

module.exports = { TOOLS, READ_ONLY, THEATERS, BOXES, ToolError, context, theaterOf };
