// ============================================================
// _lib/geosat.js — which geostationary pictures the globe may show, and when (p222)
// ============================================================
// Four satellites cover the planet between about 81°N and 81°S:
//   GOES-East (75.2°W) and GOES-West (137.0°W)   NOAA, public domain (17 USC 105)
//   Himawari (140.7°E)                           JMA via NASA GIBS: free to use with credit
//   Meteosat MTG-I (0°)                          EUMETSAT, see below
// GOES and Himawari come as map tiles from NASA GIBS, which the browser loads straight
// from gibs.earthdata.nasa.gov. GIBS lists a frame a little before every zoom level of it
// exists (checked 2026-11-28: GOES-West 21:50Z and 22:00Z were listed at 22:20Z and still
// 404), so frames younger than SETTLE_MIN are held back.
//
// Meteosat comes from EUMETSAT's EUMETView map service, fetched here and handed to the
// browser as one picture per frame. EUMETSAT Data Policy (last amended 25 Nov 2025),
// Article 4: "All Level 1 Hourly SEVIRI, FCI and IRS data", "All SEVIRI, FCI, IRS and LI
// Derived Products" and "All SEVIRI, FCI, IRS and LI Advanced Image Products" are Core
// data, free and unrestricted under CC BY 4.0, redistribution included (Article 5).
// Level 1 data under 1 hour old that is not hourly is Recommended data with fees
// (Article 14.2). So:
//   meteosat-ir         FCI 10.5 µm infrared, on the hour only (Hourly = Core)
//   meteosat-lightning  LI Accumulated Flash Area, every 10 min (LI Derived Product = Core)
//   meteosat-fire       FCI Fire Radiative Power, every 10 min (Derived Product = Core)
// Credit (Article 6.3): "Contains modified EUMETSAT Meteosat data <year>".
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
'use strict';

const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/';
const GIBS_TMS = 'GoogleMapsCompatible_Level6';
const EUMET = 'https://view.eumetsat.int/geoserver/mtg_fd/wms';

const SETTLE_MIN = 35;      // hold back GIBS frames younger than this
const WINDOW_H = 4;         // how far back the time list looks
const MAX_TIMES = 24;       // frames per satellite in one answer (4 h at 10 min)

// Each satellite owns the strip of longitude where it looks most nearly straight down:
// the cut is half way between neighbours. lat stops at ±81.3, past which IR is limb.
// 'alone' is the strip when Meteosat is off: each GOES keeps its west seam and runs to
// the edge of its own disk, so nothing is drawn twice and the Atlantic stays covered.
// No prototype on either table, so product=__proto__ or constructor finds nothing (and never
// reaches guard.js as "no layer", which would mean free).
const SATS = Object.freeze(Object.assign(Object.create(null), {
  'goes-east': Object.freeze({ layer: 'GOES-East_ABI_Band13_Clean_Infrared', lon: -75.2, strip: [-106.1, -37.6], alone: [-106.1, 6], full: [-156, 6], credit: 'NOAA GOES-East (GOES-19) ABI band 13 via NASA GIBS' }),
  'goes-west': Object.freeze({ layer: 'GOES-West_ABI_Band13_Clean_Infrared', lon: -137.0, strip: [-180, -106.1], alone: [-180, -106.1], full: [-180, -56], credit: 'NOAA GOES-West (GOES-18) ABI band 13 via NASA GIBS' }),
  himawari: Object.freeze({ layer: 'Himawari_AHI_Band13_Clean_Infrared', lon: 140.7, strip: [70.35, 180], alone: [62, 180], full: [62, 180], credit: 'JMA Himawari AHI band 13 via NASA GIBS' })
}));

const EUMET_PRODUCTS = Object.freeze(Object.assign(Object.create(null), {
  'meteosat-ir': Object.freeze({ layer: 'ir105_hrfi', style: 'mtg_fd_ir105_hrfi_grayscale', stepMin: 60, backH: 6, settleMin: 20, guard: 'clouds', label: 'Meteosat infrared, hourly' }),
  'meteosat-lightning': Object.freeze({ layer: 'li_afa', style: '', stepMin: 10, backH: 2, settleMin: 15, guard: 'lightning', label: 'Meteosat lightning (flash area), every 10 min' }),
  'meteosat-fire': Object.freeze({ layer: 'frp', style: '', stepMin: 10, backH: 6, settleMin: 15, guard: 'fire', label: 'Meteosat fire radiative power, every 10 min' })
}));
const EUMET_BOX = Object.freeze([-70, -70, 70, 70]);   // w, s, e, n: the 0° disk
const EUMET_PX = 1600;                                 // about 9.7 km a pixel

const STEP_RE = /^PT(\d{1,3})([MH])$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?Z)?$/;

function isoMs(s) {
  if (typeof s !== 'string' || !ISO_RE.test(s)) return NaN;
  return Date.parse(s.length === 10 ? s + 'T00:00:00Z' : s);
}
const iso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');

// A WMTS DescribeDomains time domain ("start/end/PT10M,start/end/PT10M,single,...") ->
// every time in [fromMs, toMs], ascending, as ms. Never expands more than `cap` steps, so a
// hostile or odd answer cannot make the function loop for long.
function expandDomain(domain, fromMs, toMs, cap) {
  cap = cap || 2000;
  const outMs = new Set();
  if (typeof domain !== 'string' || domain.length > 50000) return [];
  for (const part of domain.split(',')) {
    const bits = part.trim().split('/');
    if (bits.length === 1) {
      const t = isoMs(bits[0]);
      if (Number.isFinite(t) && t >= fromMs && t <= toMs) outMs.add(t);
      continue;
    }
    if (bits.length !== 3) continue;
    const a = isoMs(bits[0]), b = isoMs(bits[1]);
    const m = STEP_RE.exec(bits[2]);
    if (!Number.isFinite(a) || !Number.isFinite(b) || !m || b < a) continue;
    const step = +m[1] * (m[2] === 'H' ? 3600e3 : 60e3);
    if (!step) continue;
    // first step at or after fromMs
    let t = a < fromMs ? a + Math.ceil((fromMs - a) / step) * step : a;
    for (let n = 0; t <= b && t <= toMs && n < cap; t += step, n++) outMs.add(t);
  }
  return Array.from(outMs).sort((x, y) => x - y);
}

// The <Domain> of the time dimension in a DescribeDomains answer, or ''.
function domainOf(xml) {
  if (typeof xml !== 'string') return '';
  const dim = /<ows:Identifier>\s*time\s*<\/ows:Identifier>\s*<Domain>([^<]{1,50000})<\/Domain>/i.exec(xml);
  return dim ? dim[1].trim() : '';
}

function describeUrl(sat, nowMs) {
  const S = SATS[sat];
  return GIBS + 'wmts.cgi?SERVICE=WMTS&REQUEST=DescribeDomains&VERSION=1.0.0&LAYER=' + S.layer +
    '&TILEMATRIXSET=' + GIBS_TMS + '&TIME=' + iso(nowMs - WINDOW_H * 3600e3) + '/' + iso(nowMs);
}

// GIBS times for one satellite -> the ones old enough to have every tile, newest MAX_TIMES.
function settledTimes(xml, nowMs, settleMin) {
  const all = expandDomain(domainOf(xml), nowMs - WINDOW_H * 3600e3, nowMs);
  const cut = nowMs - (settleMin == null ? SETTLE_MIN : settleMin) * 60e3;
  const ok = all.filter(t => t <= cut);
  return ok.slice(-MAX_TIMES).map(iso);
}

// The tile address the browser uses, with Cesium's {z}/{y}/{x} left in.
function tileTemplate(sat, isoTime) {
  return GIBS + SATS[sat].layer + '/default/' + isoTime + '/' + GIBS_TMS + '/{z}/{y}/{x}.png';
}

// Meteosat frames a product may serve right now: on its step, settled, inside its window.
function eumetSlots(product, nowMs) {
  const P = EUMET_PRODUCTS[product];
  if (!P) return [];
  const step = P.stepMin * 60e3;
  const newest = Math.floor((nowMs - P.settleMin * 60e3) / step) * step;
  const outT = [];
  for (let t = newest; t > nowMs - P.backH * 3600e3; t -= step) outT.unshift(iso(t));
  return outT;
}
function eumetAllowed(product, isoTime, nowMs) {
  return eumetSlots(product, nowMs).indexOf(isoTime) !== -1;
}
function eumetUrl(product, isoTime) {
  const P = EUMET_PRODUCTS[product];
  const b = EUMET_BOX;
  // WMS 1.3.0 with EPSG:4326 takes the box as lat,lon
  return EUMET + '?service=WMS&version=1.3.0&request=GetMap&layers=' + P.layer + '&styles=' + P.style +
    '&format=' + encodeURIComponent('image/png; mode=8bit') + '&transparent=true&crs=EPSG:4326&bbox=' +
    [b[1], b[0], b[3], b[2]].join(',') + '&width=' + EUMET_PX + '&height=' + EUMET_PX + '&time=' + isoTime;
}
function eumetCredit(isoTime) { return 'Contains modified EUMETSAT Meteosat data ' + String(isoTime).slice(0, 4); }

module.exports = {
  GIBS, GIBS_TMS, EUMET, SATS, EUMET_PRODUCTS, EUMET_BOX, EUMET_PX, SETTLE_MIN, MAX_TIMES,
  expandDomain, domainOf, describeUrl, settledTimes, tileTemplate,
  eumetSlots, eumetAllowed, eumetUrl, eumetCredit, iso
};
