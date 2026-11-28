// Sensor layers (p223): the pure half of proxy-sensors.js.
//
//   rivers   NOAA NWPS river gauges: stage, flow, flood category now and at the forecast crest
//   smoke    NOAA HMS smoke polygons drawn by satellite analysts (light / medium / heavy)
//   airports FAA NAS status: ground stops, ground delay programs, delays, closures
//   buoys    NOAA NDBC latest observation from every buoy and coastal station
//
// All four are U.S. Government works (public domain). Parsers take the upstream text as
// it arrives and never throw: anything they cannot read is skipped and counted.
// (c) 2026 Kitsune Global Solutions LLC

const num = (v) => { const n = typeof v === 'string' ? parseFloat(v) : v; return typeof n === 'number' && Number.isFinite(n) ? n : null; };
const r3 = (n) => Math.round(n * 1000) / 1000;
const r4 = (n) => Math.round(n * 10000) / 10000;

// what= -> paywall layer. No prototype, so what=__proto__ finds nothing (guard.js reads a
// missing layer as free, so a prototype hit would open the paywall).
const LAYERS = Object.freeze(Object.assign(Object.create(null), {
  rivers: 'rivers', smoke: 'smoke', airports: 'airports', buoys: 'buoys'
}));

// ─── Rivers (NWPS) ───────────────────────────────────────────────────────────────────
const NWPS = 'https://api.water.noaa.gov/nwps/v1/gauges';
const FLOOD_RANK = Object.freeze(Object.assign(Object.create(null), { no_flooding: 0, action: 1, minor: 2, moderate: 3, major: 4 }));
const rankOf = (cat) => (typeof cat === 'string' && cat in FLOOD_RANK ? FLOOD_RANK[cat] : -1);
const MAX_SPAN = [70, 36];      // lon x lat degrees one request may cover (CONUS is 59 x 26)
const WIDE_AREA = 600;          // square degrees past which only gauges at action stage or worse come back
const MAX_GAUGES = 4000;

// "w,s,e,n" -> whole degrees, rounded outward so nearby views share one cached answer.
function roundBbox(s) {
  const p = String(s || '').split(',').map(Number);
  if (p.length !== 4 || p.some(v => !Number.isFinite(v))) return null;
  let [w, so, e, n] = p;
  w = Math.max(-180, Math.floor(w)); e = Math.min(180, Math.ceil(e));
  so = Math.max(-90, Math.floor(so)); n = Math.min(90, Math.ceil(n));
  if (!(w < e && so < n)) return null;
  if (e - w > MAX_SPAN[0] || n - so > MAX_SPAN[1]) return null;
  return [w, so, e, n];
}

function riversUrl(b) {
  return NWPS + '?bbox.xmin=' + b[0] + '&bbox.ymin=' + b[1] + '&bbox.xmax=' + b[2] + '&bbox.ymax=' + b[3] + '&srid=EPSG_4326';
}

// NWPS writes -999 for "no value" and 0001-01-01 for "no time".
const val = (v) => { const n = num(v); return n === null || n <= -900 ? null : n; };
const when = (t) => (typeof t === 'string' && /^\d{4}-\d\d-\d\dT/.test(t) && !t.startsWith('0001') ? t : null);

function shapeRivers(json, b) {
  const list = json && Array.isArray(json.gauges) ? json.gauges : [];
  const wide = (b[2] - b[0]) * (b[3] - b[1]) > WIDE_AREA;
  const counts = { reporting: 0, action: 0, minor: 0, moderate: 0, major: 0, skipped: 0 };
  const gauges = [];
  for (const g of list) {
    const lat = num(g && g.latitude), lon = num(g && g.longitude);
    if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) { counts.skipped++; continue; }
    const st = (g.status) || {}, o = st.observed || {}, f = st.forecast || {};
    const ro = rankOf(o.floodCategory), rf = rankOf(f.floodCategory);
    const rank = Math.max(ro, rf);
    if (ro >= 0) counts.reporting++;
    if (rank >= 1) counts[['', 'action', 'minor', 'moderate', 'major'][rank]]++;
    if (wide && rank < 1) continue;
    gauges.push({
      lid: String(g.lid || '').slice(0, 8), name: String(g.name || '').trim().slice(0, 90),
      lat: r4(lat), lon: r4(lon), rank,
      obs: { cat: ro >= 0 ? o.floodCategory : (typeof o.floodCategory === 'string' ? o.floodCategory.slice(0, 24) : null),
        stage: val(o.primary), unit: String(o.primaryUnit || '').slice(0, 6) || null,
        flow: val(o.secondary), flowUnit: String(o.secondaryUnit || '').slice(0, 6) || null, time: when(o.validTime) },
      fc: rf >= 0 ? { cat: f.floodCategory, stage: val(f.primary), unit: String(f.primaryUnit || '').slice(0, 6) || null, time: when(f.validTime) } : null
    });
  }
  gauges.sort((a, b2) => b2.rank - a.rank);
  if (gauges.length > MAX_GAUGES) gauges.length = MAX_GAUGES;
  return { bbox: b, floodingOnly: wide, counts, gauges };
}

// ─── Smoke (HMS) ─────────────────────────────────────────────────────────────────────
const HMS = 'https://satepsanone.nesdis.noaa.gov/pub/FIRE/web/HMS/Smoke_Polygons/KML/';
const HMS_DENSITY_CODE = { 5: 'light', 16: 'medium', 27: 'heavy' };   // µg/m³ bin midpoints in some files
const MAX_PLACEMARKS = 3000, MAX_RING = 400, MAX_VERTS = 150000;

function ymd(ms) { const d = new Date(ms); return [d.getUTCFullYear(), String(d.getUTCMonth() + 1).padStart(2, '0'), String(d.getUTCDate()).padStart(2, '0')]; }
function hmsUrl(ms) { const [y, m, d] = ymd(ms); return HMS + y + '/' + m + '/hms_smoke' + y + m + d + '.kml'; }
function hmsDay(ms) { return ymd(ms).join('-'); }

// "2026281 1200" (year, day of year, HHMM UTC) -> ISO
function hmsTime(s) {
  const m = /(\d{4})(\d{3})\s*(\d{2})(\d{2})/.exec(String(s || ''));
  if (!m) return null;
  const doy = +m[2], hh = +m[3], mm = +m[4];
  if (doy < 1 || doy > 366 || hh > 23 || mm > 59) return null;
  return new Date(Date.UTC(+m[1], 0, doy, hh, mm)).toISOString().replace('.000Z', 'Z');
}

const strip = (s) => String(s || '').replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

function densityOf(text) {
  const t = String(text || '');
  const w = /\b(light|medium|heavy)\b/i.exec(t.replace(/Density\s*:\s*\d+/i, ''));
  if (w) return w[1].toLowerCase();
  const c = /Density\s*:\s*(\d+)/i.exec(t);
  return c && HMS_DENSITY_CODE[+c[1]] ? HMS_DENSITY_CODE[+c[1]] : null;
}

function ringOf(text) {
  const pts = [];
  for (const tok of String(text || '').trim().split(/\s+/)) {
    const [x, y] = tok.split(',').map(Number);
    if (Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= 180 && Math.abs(y) <= 90) pts.push([r3(x), r3(y)]);
  }
  if (pts.length > MAX_RING) {   // keep the shape, drop vertices evenly, keep the closing point
    const step = pts.length / MAX_RING, out = [];
    for (let i = 0; i < MAX_RING - 1; i++) out.push(pts[Math.floor(i * step)]);
    out.push(pts[pts.length - 1]);
    return out;
  }
  return pts;
}

function parseHms(kml) {
  const src = String(kml || '');
  const polys = [];
  const counts = { light: 0, medium: 0, heavy: 0, unknown: 0, skipped: 0 };
  let verts = 0, seen = 0;
  // Density can also sit on the enclosing Folder's name ("Smoke (Heavy)"), so walk folders first.
  const folders = [];
  const fre = /<Folder\b[^>]*>([\s\S]*?)<\/Folder>/g;
  let fm;
  while ((fm = fre.exec(src))) folders.push({ start: fm.index, end: fm.index + fm[0].length, name: strip((/<name>([\s\S]*?)<\/name>/.exec(fm[1]) || [])[1]) });
  const pre = /<Placemark\b[^>]*>([\s\S]*?)<\/Placemark>/g;
  let pm;
  while ((pm = pre.exec(src))) {
    if (++seen > MAX_PLACEMARKS) { counts.skipped++; continue; }
    const body = pm[1];
    const desc = strip((/<description>([\s\S]*?)<\/description>/.exec(body) || [])[1]);
    const name = strip((/<name>([\s\S]*?)<\/name>/.exec(body) || [])[1]);
    const style = strip((/<styleUrl>([\s\S]*?)<\/styleUrl>/.exec(body) || [])[1]);
    const folder = folders.find(f => pm.index > f.start && pm.index < f.end);
    const density = densityOf(desc) || densityOf(name) || densityOf(style) || densityOf(folder && folder.name);
    const rings = [];
    const pgre = /<Polygon\b[^>]*>([\s\S]*?)<\/Polygon>/g;
    let pg;
    while ((pg = pgre.exec(body))) {
      const outer = ringOf((/<outerBoundaryIs>[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>/.exec(pg[1]) || [])[1]);
      if (outer.length < 4) continue;
      const holes = [];
      const hre = /<innerBoundaryIs>[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>/g;
      let h;
      while ((h = hre.exec(pg[1]))) { const r = ringOf(h[1]); if (r.length >= 4) holes.push(r); }
      rings.push([outer].concat(holes));
    }
    const n = rings.reduce((a, p) => a + p.reduce((b, r) => b + r.length, 0), 0);
    if (!rings.length || verts + n > MAX_VERTS) { counts.skipped++; continue; }
    verts += n;
    counts[density || 'unknown']++;
    polys.push({
      density: density || 'unknown',
      start: hmsTime((/Start\s*Time\s*:?\s*([\d\s]+)/i.exec(desc) || [])[1]),
      end: hmsTime((/End\s*Time\s*:?\s*([\d\s]+)/i.exec(desc) || [])[1]),
      sat: ((/Satellite\s*:?\s*([A-Za-z0-9 \-]+?)(?:\s+(?:Start|End|Density)\b|$)/i.exec(desc) || [])[1] || '').trim().slice(0, 24) || null,
      polygons: rings
    });
  }
  // heaviest drawn last so it sits on top
  const order = { unknown: 0, light: 1, medium: 2, heavy: 3 };
  polys.sort((a, b) => order[a.density] - order[b.density]);
  return { polys, counts, vertices: verts };
}

// ─── Airports (FAA NAS status) ──────────────────────────────────────────────────────
const NAS = 'https://nasstatus.faa.gov/api/airport-status-information';
const STATIONINFO = 'https://aviationweather.gov/api/data/stationinfo';

const tag = (body, name) => { const m = new RegExp('<' + name + '\\b[^>]*>([\\s\\S]*?)</' + name + '>').exec(body); return m ? strip(m[1]).slice(0, 300) : null; };

// A NOTAM that closes the field to one class of traffic (transient GA, VTOL) is not a closure
// for an airline passenger. Those come back as 'restriction', not 'closure'.
const PARTIAL = /\bCLSD\s+TO\s+(?:NON\s*SKED|TRANSIENT|GA\b|.*\bVTOL\b|.*\bTRANSIENT\b|.*\bPPR\b)/i;

function parseNas(xml) {
  const src = String(xml || '');
  const updated = tag(src, 'Update_Time');
  const items = [];
  const dre = /<Delay_type\b[^>]*>([\s\S]*?)<\/Delay_type>/g;
  let d;
  while ((d = dre.exec(src))) {
    const group = (tag(d[1], 'Name') || '').toLowerCase();
    const rre = /<(Ground_Delay|Program|Airport|Delay)\b[^>]*>([\s\S]*?)<\/\1>/g;
    let r;
    while ((r = rre.exec(d[1]))) {
      const b = r[2];
      const arpt = (tag(b, 'ARPT') || '').toUpperCase();
      if (!/^[A-Z0-9]{3,4}$/.test(arpt)) continue;
      const reason = tag(b, 'Reason');
      let it;
      if (r[1] === 'Ground_Delay' || /ground delay/.test(group)) it = { kind: 'ground_delay', avg: tag(b, 'Avg'), max: tag(b, 'Max') };
      else if (/ground stop/.test(group) || r[1] === 'Program') it = { kind: 'ground_stop', end: tag(b, 'End_Time') };
      else if (/closure/.test(group) || r[1] === 'Airport') it = { kind: PARTIAL.test(reason || '') ? 'restriction' : 'closure', start: tag(b, 'Start'), reopen: tag(b, 'Reopen') };
      else {
        const ad = /<Arrival_Departure\b([^>]*)>([\s\S]*?)<\/Arrival_Departure>/.exec(b);
        const dir = ad ? ((/Type\s*=\s*"([^"]*)"/.exec(ad[1]) || [])[1] || '').toLowerCase() : '';
        it = { kind: 'delay', dir: dir || null, min: ad ? tag(ad[2], 'Min') : null, max: ad ? tag(ad[2], 'Max') : tag(b, 'Max'), trend: ad ? tag(ad[2], 'Trend') : null };
      }
      it.arpt = arpt; it.reason = reason;
      items.push(it);
    }
  }
  return { updated, items };
}

// FAA three-letter id -> ICAO, for the station lookup. Most U.S. fields add K; Alaska,
// Hawaii and the Pacific use P, Puerto Rico and the Virgin Islands T.
const ICAO_EXCEPT = Object.freeze(Object.assign(Object.create(null), {
  HNL: 'PHNL', OGG: 'PHOG', KOA: 'PHKO', LIH: 'PHLI', ITO: 'PHTO', ANC: 'PANC', FAI: 'PAFA', JNU: 'PAJN',
  GUM: 'PGUM', SJU: 'TJSJ', BQN: 'TJBQ', STT: 'TIST', STX: 'TISX'
}));
function icaoOf(faa) {
  const f = String(faa || '').toUpperCase();
  if (/^[A-Z]{4}$/.test(f)) return f;
  if (!/^[A-Z0-9]{3}$/.test(f)) return null;
  return ICAO_EXCEPT[f] || 'K' + f;
}

function stationUrl(icaos) { return STATIONINFO + '?ids=' + icaos.join(',') + '&format=json'; }

// stationinfo JSON -> { FAA id: [lat, lon, name] }
function stationsOf(json) {
  const out = Object.create(null);
  for (const s of Array.isArray(json) ? json : []) {
    const lat = num(s && s.lat), lon = num(s && s.lon);
    if (lat === null || lon === null) continue;
    const name = String(s.site || '').slice(0, 60);
    for (const k of [s.faaId, s.iataId, s.icaoId]) if (typeof k === 'string' && /^[A-Z0-9]{3,4}$/.test(k)) out[k] = [r4(lat), r4(lon), name];
  }
  return out;
}

// One marker per airport, with every item for it, worst first.
const SEVERITY = { ground_stop: 4, closure: 3, ground_delay: 2, delay: 1, restriction: 0 };
function byAirport(items, coords) {
  const m = new Map();
  for (const it of items) {
    if (!m.has(it.arpt)) m.set(it.arpt, { arpt: it.arpt, items: [] });
    m.get(it.arpt).items.push(it);
  }
  const out = [];
  for (const a of m.values()) {
    a.items.sort((x, y) => SEVERITY[y.kind] - SEVERITY[x.kind]);
    a.worst = a.items[0].kind;
    const c = coords[a.arpt];
    if (c) { a.lat = c[0]; a.lon = c[1]; a.name = c[2]; } else { a.lat = null; a.lon = null; a.name = null; }
    out.push(a);
  }
  out.sort((x, y) => SEVERITY[y.worst] - SEVERITY[x.worst]);
  return out;
}

// ─── Buoys (NDBC latest_obs) ────────────────────────────────────────────────────────
const NDBC = 'https://www.ndbc.noaa.gov/data/latest_obs/latest_obs.txt';
const BUOY_STALE_MS = 6 * 3600e3;
const BUOY_FIELDS = ['WDIR', 'WSPD', 'GST', 'WVHT', 'DPD', 'APD', 'MWD', 'PRES', 'PTDY', 'ATMP', 'WTMP', 'DEWP', 'VIS', 'TIDE'];

function parseNdbc(txt, now) {
  const lines = String(txt || '').split(/\r?\n/);
  const head = (lines.find(l => /^#\s*STN\b/.test(l)) || '').replace(/^#\s*/, '').trim().split(/\s+/);
  const col = Object.create(null);
  head.forEach((h, i) => { col[h] = i; });
  const need = ['STN', 'LAT', 'LON', 'YYYY', 'MM', 'DD', 'hh', 'mm'];
  if (!need.every(k => k in col)) return { buoys: [], skipped: lines.length, stale: 0 };
  const buoys = [];
  let skipped = 0, stale = 0;
  for (const line of lines) {
    if (!line.trim() || line.startsWith('#')) continue;
    const p = line.trim().split(/\s+/);
    if (p.length < head.length - 2) { skipped++; continue; }
    const id = p[col.STN];
    const lat = num(p[col.LAT]), lon = num(p[col.LON]);
    const t = Date.UTC(+p[col.YYYY], +p[col.MM] - 1, +p[col.DD], +p[col.hh], +p[col.mm]);
    if (!/^[A-Z0-9]{4,6}$/i.test(id || '') || lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180 || !Number.isFinite(t)) { skipped++; continue; }
    if (now - t > BUOY_STALE_MS || t - now > 3600e3) { stale++; continue; }
    const b = { id: id.toUpperCase(), lat: r3(lat), lon: r3(lon), time: new Date(t).toISOString().replace('.000Z', 'Z') };
    let any = false;
    for (const f of BUOY_FIELDS) {
      if (!(f in col)) continue;
      const v = p[col[f]];
      const n = v === undefined || v === 'MM' ? null : num(v);
      b[f.toLowerCase()] = n;
      if (n !== null && f !== 'VIS') any = true;
    }
    if (!any) { skipped++; continue; }
    buoys.push(b);
  }
  return { buoys, skipped, stale };
}

module.exports = {
  LAYERS, FLOOD_RANK, rankOf, roundBbox, riversUrl, shapeRivers, WIDE_AREA, MAX_SPAN,
  hmsUrl, hmsDay, hmsTime, parseHms, densityOf,
  NAS, parseNas, icaoOf, stationUrl, stationsOf, byAirport, SEVERITY,
  NDBC, parseNdbc, BUOY_STALE_MS
};
