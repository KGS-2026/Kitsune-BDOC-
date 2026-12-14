// p226: map sources BDOC may use in a paid product, with no Cesium ion and no keyless Esri.
//
// Why: the globe ran its terrain, 3D buildings and NVG night lights on Cesium ion's free Community
// plan ("personal and non-commercial use", cesium.com terms) with a token hard-coded in index.html,
// and every basemap on Esri's old keyless server.arcgisonline.com endpoints, which Esri licenses
// only through an ArcGIS account and an access token. This file replaces both.
//
//  Terrain   AWS Terrain Tiles (registry.opendata.aws/terrain-tiles): free, no key, commercial use
//            allowed with the source credits below. Terrarium PNG tiles, decoded and resampled here
//            into Cesium heightmaps. If the tiles stop arriving, the globe drops back to the smooth
//            ellipsoid (same as switching 3D Terrain off).
//  Basemaps  Esri ArcGIS Location Platform when the ESRI_API_KEY environment variable is set in
//            Netlify (config.js hands it to the page; it is a public, referrer-restricted key).
//            Free tier: 2,000,000 basemap tiles a month; pay-as-you-go stays off unless switched on.
//            Without a key, or if Esri's tiles fail, the map uses public-domain sources instead:
//            NASA Blue Marble (GIBS) worldwide and USGS The National Map imagery/topo over the U.S.
//  Borders   Esri labels with the key; otherwise Natural Earth (public domain), data/borders-ne50m.json.
//  Hillshade Drawn in the browser from the same AWS terrain tiles (no Esri hillshade service).
//  Night     NVG city lights from NASA GIBS (VIIRS Black Marble) instead of ion asset 3812.
//
// Pure helpers (tile maths, terrarium decoding, layer plans) run under plain Node for
// tests/release-p226.test.js; nothing touches the DOM or Cesium until a create* function is called.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BDOCBasemap = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  // ── Sources ────────────────────────────────────────────────────────────────────────────────
  const TERRAIN_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
  const TERRAIN_MAX_Z = 15;        // deepest terrarium zoom on AWS
  const TERRAIN_GRID = 65;         // heightmap samples per side, Cesium's usual size
  const TERRAIN_MAX_LEVEL = 14;    // geographic level; ~19 m between samples. Deeper levels upsample.
  const TERRAIN_MAX_TILES = 6;     // terrarium tiles one heightmap may read before dropping a zoom
  const TERRAIN_MAX_ACTIVE = 12;   // heightmaps built at once; more are deferred to the next frame
  const MERC_MAX_LAT = 85.0511287798066;
  // Terrarium tiles carry ocean depths (to -11 km). The globe draws everything below sea level at
  // sea level, so the sea surface stays where ships and coastlines are drawn (no sunken oceans).
  // Cost: the few dry places below sea level (Dead Sea -430 m, Death Valley -86 m) draw at 0 m.
  const SEA_LEVEL_FLOOR = 0;

  const ESRI_STATIC = 'https://static-map-tiles-api.arcgis.com/arcgis/rest/services/static-basemap-tiles-service/v1/';
  const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/';
  const GIBS_BMNG = GIBS + 'BlueMarble_NextGeneration/default/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpg';
  const USGS = 'https://basemap.nationalmap.gov/arcgis/rest/services/';
  // p226 clipped USGS National Map tiles to these U.S. boxes, believing the services were U.S.-only.
  // They are not: they answer worldwide through z8 (probed 2026-12-10: Paris, Tokyo, mid-Pacific 200),
  // so the clip painted a differently graded USGS rectangle over the NASA globe: the user's "giant
  // pixelated square" (minimumLevel 6 inside it also left a NASA/USGS checkerboard while loading).
  // Kept for reference and tests; since p251 nothing clips to it.
  const US_RECTS = [[-125, 24, -66.5, 49.6], [-170, 51, -129, 71.6], [-160.6, 18.6, -154.5, 22.6], [-67.5, 17.6, -64.5, 18.6]];
  // p251: where USGS keeps hi-res tiles (z9-16): North America incl. Canada, Mexico, Hawaii, Puerto Rico.
  // Outside it the world layer's z8 is the ceiling (NASA Blue Marble's ceiling too), so no 404 storms.
  const USGS_HIRES_RECT = [-170, 14, -50, 72];
  // p251: border and county chords sank under the globe. A polyline segment is a straight 3-D chord
  // between its vertices and sags below the curved surface (20 km ~ 8 m, 70 km ~ 100 m); with
  // depthTestAgainstTerrain the ground hid the middle of every long segment, so surveyed borders
  // (Kansas-Oklahoma, Kentucky-Tennessee...) broke into dashes while dense river borders survived.
  // Split segments longer than ~15 km (sag <= 4.4 m) and lift lines 20 m: never under the ground.
  const LINE_LIFT_M = 40, LINE_MAX_SEG_DEG = 0.135;
  function liftLine(flat) {
    const out = [];
    for (let i = 0; i + 1 < flat.length; i += 2) {
      const lon = flat[i], lat = flat[i + 1];
      if (i >= 2) {
        const plon = flat[i - 2], plat = flat[i - 1], dlon = lon - plon, dlat = lat - plat;
        if (Math.abs(dlon) < 180) {
          const n = Math.ceil(Math.max(Math.abs(dlon) * Math.cos(lat * Math.PI / 180), Math.abs(dlat)) / LINE_MAX_SEG_DEG);
          for (let k = 1; k < n; k++) out.push(plon + dlon * k / n, plat + dlat * k / n, LINE_LIFT_M);
        }
      }
      out.push(lon, lat, LINE_LIFT_M);
    }
    return out;
  }
  const NIGHT_CANDIDATES = [
    GIBS + 'VIIRS_Black_Marble/default/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png',
    GIBS + 'VIIRS_CityLights_2012/default/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpg'
  ];
  // Esri's own docs spell some style paths two ways; the first that serves a tile is used.
  const ESRI_STYLE_CANDIDATES = {
    labels: ['arcgis/imagery/labels', 'arcgis/imagery-labels'],
    dark: ['arcgis/dark-gray'],
    streets: ['arcgis/streets', 'arcgis/navigation'],
    topo: ['arcgis/topographic', 'arcgis/outdoor'],
    outdoor: ['arcgis/outdoor', 'arcgis/topographic']
  };

  // ── Credits (on screen while the source is in use) ─────────────────────────────────────────
  const A = (href, text) => '<a href="' + href + '" target="_blank" rel="noopener">' + text + '</a>';
  const CREDIT = {
    esriImagery: 'Powered by ' + A('https://www.esri.com/', 'Esri') + ' · Imagery: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
    esriVector: 'Powered by ' + A('https://www.esri.com/', 'Esri') + ' · Esri, TomTom, Garmin, FAO, NOAA, USGS, © ' + A('https://www.openstreetmap.org/copyright', 'OpenStreetMap contributors') + ', and the GIS User Community',
    nasa: 'Imagery: NASA Blue Marble via ' + A('https://www.earthdata.nasa.gov/gibs', 'NASA GIBS'),
    usgs: 'U.S. imagery and topo: ' + A('https://www.usgs.gov/programs/national-geospatial-program/national-map', 'USGS The National Map'),
    terrain: 'Terrain: USGS 3DEP, SRTM and GMTED2010, NOAA ETOPO1, Copernicus EU-DEM and ' + A('/sources.html#terrain', 'others') + ', via AWS Terrain Tiles',
    hillshade: 'Hillshade drawn from AWS Terrain Tiles (' + A('/sources.html#terrain', 'sources') + ')',
    borders: 'Borders: ' + A('https://www.naturalearthdata.com/', 'Natural Earth'),
    night: 'Night lights: NASA Black Marble via ' + A('https://www.earthdata.nasa.gov/gibs', 'NASA GIBS')
  };

  // ── Tile maths (pure) ──────────────────────────────────────────────────────────────────────
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  // Cesium's GeographicTilingScheme: level L has 2^(L+1) x 2^L tiles of 180/2^L degrees, y=0 at the north.
  function geoTileRect(x, y, level) {
    const w = 180 / Math.pow(2, level);
    return { west: -180 + x * w, east: -180 + (x + 1) * w, north: 90 - y * w, south: 90 - (y + 1) * w };
  }
  // Global Web Mercator pixel coordinates at zoom z (256 px tiles), as terrarium tiles use.
  function mercPx(lon, z) { return (lon + 180) / 360 * 256 * Math.pow(2, z); }
  function mercPy(lat, z) {
    const p = clamp(lat, -MERC_MAX_LAT, MERC_MAX_LAT) * Math.PI / 180;
    return (1 - Math.log(Math.tan(p) + 1 / Math.cos(p)) / Math.PI) / 2 * 256 * Math.pow(2, z);
  }
  // Terrarium tiles a heightmap needs, padded one pixel each side for bilinear sampling.
  function mercTileRange(rect, z) {
    const n = Math.pow(2, z), size = 256 * n;
    const px0 = mercPx(rect.west, z) - 1, px1 = mercPx(rect.east, z) + 1;
    const py0 = clamp(mercPy(rect.north, z) - 1, 0, size - 1), py1 = clamp(mercPy(rect.south, z) + 1, 0, size - 1);
    return {
      x0: Math.floor(px0 / 256), x1: Math.floor(px1 / 256),
      y0: Math.floor(py0 / 256), y1: Math.floor(py1 / 256), n: n
    };
  }
  function rangeCount(r) { return (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1); }
  // Terrarium zoom whose pixel spacing matches a 65-sample heightmap at this level (z = L - 1),
  // stepped down near the poles where one geographic tile spans many Mercator tiles.
  function pickMercZoom(level, rect) {
    let z = clamp(level - 1, 0, TERRAIN_MAX_Z);
    while (z > 0 && rangeCount(mercTileRange(rect, z)) > TERRAIN_MAX_TILES) z--;
    return z;
  }
  // Terrarium encoding: metres = (R * 256 + G + B / 256) - 32768.
  function decodeTerrarium(rgba, count) {
    const n = count || (rgba.length >> 2);
    const out = new Float32Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) out[i] = rgba[j] * 256 + rgba[j + 1] + rgba[j + 2] / 256 - 32768;
    return out;
  }
  // Sample a grid x grid heightmap (row 0 = north edge) for a geographic rect at terrarium zoom z.
  // tileAt(tx, ty) returns a decoded 256x256 Float32Array or null (missing tiles read as 0 m).
  function sampleHeights(rect, z, grid, tileAt) {
    const out = new Float32Array(grid * grid);
    const n = Math.pow(2, z), size = 256 * n;
    const h = (gx, gy) => {
      gx = ((gx % size) + size) % size;               // wrap across the antimeridian
      gy = gy < 0 ? 0 : gy >= size ? size - 1 : gy;   // clamp at the Mercator poles
      const t = tileAt(Math.floor(gx / 256), Math.floor(gy / 256));
      return t ? t[(gy & 255) * 256 + (gx & 255)] : 0;
    };
    for (let j = 0; j < grid; j++) {
      const lat = rect.north - (rect.north - rect.south) * j / (grid - 1);
      const py = mercPy(lat, z) - 0.5;
      const y0 = Math.floor(py), fy = py - y0;
      for (let i = 0; i < grid; i++) {
        const lon = rect.west + (rect.east - rect.west) * i / (grid - 1);
        const px = mercPx(lon, z) - 0.5;
        const x0 = Math.floor(px), fx = px - x0;
        const a = h(x0, y0), b = h(x0 + 1, y0), c = h(x0, y0 + 1), d = h(x0 + 1, y0 + 1);
        out[j * grid + i] = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
      }
    }
    return out;
  }
  // Horn hillshade of one 256x256 Web Mercator tile. Returns RGBA bytes (grey, opaque).
  function hillshadeRGBA(heights, z, ty) {
    const out = new Uint8ClampedArray(256 * 256 * 4);
    const latC = Math.atan(Math.sinh(Math.PI * (1 - 2 * (ty + 0.5) / Math.pow(2, z)))) ;
    const res = 40075016.686 * Math.cos(latC) / (256 * Math.pow(2, z)); // metres per pixel
    const zf = Math.max(1, Math.pow(2, (12 - z) * 0.5));                  // exaggerate when zoomed out
    const zen = (90 - 45) * Math.PI / 180, az = (360 - 315 + 90) * Math.PI / 180;
    const H = (x, y) => Math.max(SEA_LEVEL_FLOOR, heights[clamp(y, 0, 255) * 256 + clamp(x, 0, 255)]);
    for (let y = 0; y < 256; y++) {
      for (let x = 0; x < 256; x++) {
        const a = H(x - 1, y - 1), b = H(x, y - 1), c = H(x + 1, y - 1);
        const d = H(x - 1, y), f = H(x + 1, y);
        const g = H(x - 1, y + 1), hh = H(x, y + 1), k = H(x + 1, y + 1);
        const dzdx = ((c + 2 * f + k) - (a + 2 * d + g)) / (8 * res);
        const dzdy = ((g + 2 * hh + k) - (a + 2 * b + c)) / (8 * res);
        const slope = Math.atan(zf * Math.sqrt(dzdx * dzdx + dzdy * dzdy));
        let aspect = Math.atan2(dzdy, -dzdx);
        if (aspect < 0) aspect += 2 * Math.PI;
        const v = Math.cos(zen) * Math.cos(slope) + Math.sin(zen) * Math.sin(slope) * Math.cos(az - aspect);
        const o = (y * 256 + x) * 4, g8 = Math.round(clamp(v, 0, 1) * 255);
        out[o] = g8; out[o + 1] = g8; out[o + 2] = g8; out[o + 3] = 255;
      }
    }
    return out;
  }
  function fill(tpl, z, x, y) { return tpl.replace('{z}', z).replace('{x}', x).replace('{y}', y); }

  // ── Basemap plans (pure): which layers each map style uses, with or without the Esri key ────
  // esri = { key, styles: { dark: 'arcgis/dark-gray', ... } } once probed, or null for the no-key map.
  const DARK_GRADE = { brightness: 0.42, contrast: 1.25, saturation: 0.35, gamma: 1.0 };
  function basePlan(name, esri) {
    const st = (esri && esri.styles) || {};
    const keyed = !!(esri && esri.key);
    const nasa = { kind: 'url', url: GIBS_BMNG, maximumLevel: 8, credit: 'nasa' };
    // p251: ONE source per style across the whole planet: USGS world tiles z0-8 everywhere, plus its
    // hi-res tiles over North America from terrain level 8 down. Same pyramid on both, so no colour
    // seam anywhere (the old U.S.-clipped layer WAS the square). NASA stays underneath as the outage net.
    const usgsWorld = svc => ({ kind: 'usgs', world: true, url: USGS + svc + '/MapServer/tile/{z}/{y}/{x}', maximumLevel: 8, credit: 'usgs' });
    const usgsHi = svc => ({ kind: 'usgs', url: USGS + svc + '/MapServer/tile/{z}/{y}/{x}', maximumLevel: 16, minTerrainLevel: 8, credit: 'usgs' });
    const usgs = svc => [usgsWorld(svc), usgsHi(svc)];
    const esriStatic = (style, extra) => Object.assign({ kind: 'url', url: ESRI_STATIC + style + '/static/tile/{z}/{y}/{x}', tile: 512, maximumLevel: 19, credit: 'esriVector', esri: true }, extra || {});
    switch (name) {
      case 'satellite':
        return keyed ? { layers: [{ kind: 'esri-imagery', credit: 'esriImagery', esri: true }], labels: false }
                     : { layers: [nasa, ...usgs('USGSImageryOnly')], labels: false };
      case 'hybrid':
        return keyed && st.labels ? { layers: [{ kind: 'esri-imagery', credit: 'esriImagery', esri: true }, esriStatic(st.labels, { overlay: true })], labels: true }
                     : keyed ? { layers: [{ kind: 'esri-imagery', credit: 'esriImagery', esri: true }], labels: false, forceBorders: true }
                     : /* USGSImageryTopo was retired upstream (404, gone from the catalog) */ { layers: [nasa, ...usgs('USGSImageryOnly')], labels: false, forceBorders: true };
      case 'dark':
        // imagery-fix-p1: no-key dark is a TRUE vector style (Weather-Channel-dark target):
        // flat land fill + globe baseColor + hairline borders, no photographic base under it.
        return keyed && st.dark ? { layers: [esriStatic(st.dark)], labels: false, isDark: true }
                                : { layers: [], labels: false, isDark: true, vectorFlat: true };
      case 'streets':
        return keyed && st.streets ? { layers: [esriStatic(st.streets)], labels: true, isLight: true }
                                   : { layers: [nasa, ...usgs('USGSTopo')], labels: false, isLight: true };
      case 'topo':
        return keyed && st.topo ? { layers: [esriStatic(st.topo)], labels: true, isLight: true }
                                : { layers: [nasa, ...usgs('USGSTopo')], labels: false, isLight: true };
      case 'terrain':
        return keyed && st.outdoor ? { layers: [esriStatic(st.outdoor)], labels: true, isLight: true, hillshade: true }
                                   : { layers: [nasa, ...usgs('USGSTopo')], labels: false, isLight: true, hillshade: true };
      default:
        return null;
    }
  }
  function miniMapUrl(z, x, y, esri) {
    if (esri && esri.key && esri.styles && esri.styles.dark) {
      return ESRI_STATIC + esri.styles.dark + '/static/tile/' + z + '/' + y + '/' + x + '?token=' + encodeURIComponent(esri.key);
    }
    return fill(GIBS_BMNG, Math.min(z, 8), x, y);
  }

  // ── Runtime state (browser) ────────────────────────────────────────────────────────────────
  const state = { key: '', styles: {}, failed: false, ready: null, notes: [] };
  function esriState() { return state.key && !state.failed ? { key: state.key, styles: state.styles } : null; }
  function toast(color, msg) { try { if (typeof window !== 'undefined' && typeof window.af === 'function') window.af(color, msg); } catch (_) {} }

  async function probeStyle(candidates, key) {
    for (const s of candidates) {
      try {
        const r = await fetch(ESRI_STATIC + s + '/static/tile/0/0/0?token=' + encodeURIComponent(key), { credentials: 'omit', signal: AbortSignal.timeout(8000) });
        if (r.ok && /^image\//.test(r.headers.get('content-type') || '')) return s;
      } catch (_) {}
    }
    return '';
  }
  // Reads ESRI_API_KEY (if any) from the site's config endpoint, then finds the Esri styles it can
  // use. Resolves either way; the no-key map is used until (and unless) this finds a working key.
  function ready() {
    if (state.ready) return state.ready;
    state.ready = (async () => {
      try {
        const r = await fetch('/.netlify/functions/config', { signal: AbortSignal.timeout(6000) });
        const cfg = r.ok ? await r.json() : {};
        const k = typeof cfg.esri_api_key === 'string' ? cfg.esri_api_key.trim() : '';
        if (!/^[A-Za-z0-9._\-]{20,600}$/.test(k)) return esriState();
        const names = Object.keys(ESRI_STYLE_CANDIDATES);
        const found = await Promise.all(names.map(n => probeStyle(ESRI_STYLE_CANDIDATES[n], k)));
        names.forEach((n, i) => { if (found[i]) state.styles[n] = found[i]; });
        if (!found.some(Boolean)) { state.notes.push('esri key set but no static style answered'); }
        state.key = k;
        try { if (typeof Cesium !== 'undefined' && Cesium.ArcGisMapService) Cesium.ArcGisMapService.defaultAccessToken = k; } catch (_) {}
      } catch (e) { state.notes.push('config: ' + (e && e.message)); }
      return esriState();
    })();
    return state.ready;
  }
  // Called when Esri tiles keep failing: the rest of this visit uses the no-key map.
  function markEsriFailed() { state.failed = true; }

  // Counts tile errors on a provider; calls onTrip once when `limit` errors land within `windowMs`.
  function watchErrors(provider, limit, windowMs, onTrip) {
    let hits = [], tripped = false;
    try {
      provider.errorEvent.addEventListener(function () {
        if (tripped) return;
        const now = Date.now();
        hits.push(now); hits = hits.filter(t => now - t < windowMs);
        if (hits.length >= limit) { tripped = true; try { onTrip(); } catch (e) { console.warn('[BDOC basemap] failover', e); } }
      });
    } catch (_) {}
  }

  function rectFrom(Cesium, r) { return Cesium.Rectangle.fromDegrees(r[0], r[1], r[2], r[3]); }

  // Builds the Cesium imagery providers for one plan entry. Returns [{provider, spec}].
  async function providersFor(Cesium, spec) {
    if (spec.kind === 'esri-imagery') {
      const p = await Cesium.ArcGisMapServerImageryProvider.fromBasemapType(Cesium.ArcGisBaseMapType.SATELLITE, { token: state.key });
      return [{ provider: p, spec: spec }];
    }
    const common = { maximumLevel: spec.maximumLevel || 19, minimumLevel: spec.minimumLevel || 0 };
    if (spec.tile === 512) { common.tileWidth = 512; common.tileHeight = 512; }
    const url = spec.esri ? spec.url + '?token=' + encodeURIComponent(state.key) : spec.url;
    if (spec.kind === 'usgs') {
      // p251: the world layer is unclipped; the hi-res layer is boxed to North America.
      const p = new Cesium.UrlTemplateImageryProvider(Object.assign({ url: url }, spec.world ? {} : { rectangle: rectFrom(Cesium, USGS_HIRES_RECT) }, common));
      // Open-ocean and out-of-coverage tiles 404 by design and Cesium then draws the parent tile;
      // a listener keeps those expected misses out of the console (no listener = one log line each).
      try { p.errorEvent.addEventListener(function () {}); } catch (_) {}
      return [{ provider: p, spec: spec }];
    }
    return [{ provider: new Cesium.UrlTemplateImageryProvider(Object.assign({ url: url }, common)), spec: spec }];
  }

  // Adds a plan's layers at the bottom of the stack, tagged _bdocBase (overlays tagged
  // _isLabelsOverlay). Returns the layers and an on-screen credit line for them.
  async function addBaseLayers(Cesium, V, plan, onEsriFail) {
    const built = [];
    for (const spec of plan.layers) {
      const ps = await providersFor(Cesium, spec);
      ps.forEach(x => built.push(x));
    }
    const layers = [];
    // Bottom-most first: add in plan order, then lower each base layer under the previous ones.
    const bases = built.filter(b => !b.spec.overlay), overlays = built.filter(b => b.spec.overlay);
    for (let i = bases.length - 1; i >= 0; i--) {
      // p251: hi-res USGS joins only from terrain level 8 down; minimumTerrainLevel is a constructor
      // option of ImageryLayer, so those layers are built explicitly.
      let l;
      if (bases[i].spec.minTerrainLevel != null) {
        l = new Cesium.ImageryLayer(bases[i].provider, { minimumTerrainLevel: bases[i].spec.minTerrainLevel });
        V.imageryLayers.add(l);
      } else l = V.imageryLayers.addImageryProvider(bases[i].provider);
      V.imageryLayers.lowerToBottom(l);
      l._bdocBase = true; // p229 A1: renamed from _isBaseLayer — Cesium owns that name on ImageryLayer and rewrites it (lowest shown layer only) on every collection change, which is why map-style swaps never removed old layers and every style click leaked a stack.
      if (bases[i].spec.grade) { Object.assign(l, bases[i].spec.grade); l._bdocGraded = true; }
      layers.push(l);
    }
    for (const o of overlays) {
      const l = V.imageryLayers.addImageryProvider(o.provider);
      l._isLabelsOverlay = true; l.alpha = 0.9;
      layers.push(l);
    }
    for (const b of built) if (b.spec.esri && onEsriFail) watchErrors(b.provider, 8, 30000, onEsriFail);
    const keys = [];
    for (const b of built) if (keys.indexOf(b.spec.credit) < 0) keys.push(b.spec.credit);
    return { layers: layers, credit: keys.map(k => CREDIT[k]).filter(Boolean).join(' · ') };
  }

  // One on-screen credit per slot ('base', 'terrain', 'borders', 'hillshade'), swapped as maps change.
  const _credits = {};
  function setCredit(Cesium, V, slot, html) {
    try {
      const cd = V.creditDisplay;
      const add = cd.addStaticCredit || cd.addDefaultCredit, rm = cd.removeStaticCredit || cd.removeDefaultCredit;
      if (_credits[slot]) { rm.call(cd, _credits[slot]); delete _credits[slot]; }
      if (html) { _credits[slot] = new Cesium.Credit(html, true); add.call(cd, _credits[slot]); }
    } catch (e) { console.warn('[BDOC basemap] credit', e); }
  }

  // ── Terrain provider on AWS Terrain Tiles ──────────────────────────────────────────────────
  function canvas2d(w, h) {
    let c = null;
    try { c = new OffscreenCanvas(w, h); } catch (_) { c = null; } // the iPad shim's OffscreenCanvas throws
    if (!c) { c = document.createElement('canvas'); c.width = w; c.height = h; }
    return c;
  }
  async function blobToRGBA(blob) {
    let src = null;
    if (typeof createImageBitmap === 'function') {
      try { src = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }); }
      catch (_) { try { src = await createImageBitmap(blob); } catch (__) { src = null; } }
    }
    if (!src) {
      const url = URL.createObjectURL(blob);
      try {
        src = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = url; });
      } finally { setTimeout(() => URL.revokeObjectURL(url), 0); }
    }
    const c = canvas2d(256, 256), ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(src, 0, 0, 256, 256);
    try { if (src.close) src.close(); } catch (_) {}
    return ctx.getImageData(0, 0, 256, 256).data;
  }
  async function fetchTerrarium(z, x, y) {
    const r = await fetch(fill(TERRAIN_URL, z, x, y), { mode: 'cors', credentials: 'omit', signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error('terrain tile HTTP ' + r.status);
    return decodeTerrarium(await blobToRGBA(await r.blob()), 65536);
  }
  // Small shared cache of decoded terrarium tiles (terrain and hillshade read the same tiles).
  const _tiles = new Map(), _inflight = new Map(), CACHE_MAX = 128;
  function terrariumTile(z, x, y, fetcher) {
    const k = z + '/' + x + '/' + y;
    if (_tiles.has(k)) { const v = _tiles.get(k); _tiles.delete(k); _tiles.set(k, v); return Promise.resolve(v); }
    if (_inflight.has(k)) return _inflight.get(k);
    const p = (fetcher || fetchTerrarium)(z, x, y).then(v => {
      _tiles.set(k, v);
      while (_tiles.size > CACHE_MAX) _tiles.delete(_tiles.keys().next().value);
      return v;
    }).finally(() => _inflight.delete(k));
    _inflight.set(k, p);
    return p;
  }

  function createTerrainProvider(Cesium, opts) {
    opts = opts || {};
    const fetcher = opts.fetchTile || null;
    const grid = TERRAIN_GRID, maxLevel = opts.maximumLevel || TERRAIN_MAX_LEVEL;
    const tilingScheme = new Cesium.GeographicTilingScheme();
    const levelZeroError = Cesium.TerrainProvider.getEstimatedLevelZeroGeometricErrorForAHeightmap(
      tilingScheme.ellipsoid, grid, tilingScheme.getNumberOfXTilesAtLevel(0));
    const errorEvent = new Cesium.Event();
    const credit = new Cesium.Credit(CREDIT.terrain, true);
    const stats = { ok: 0, failed: 0, active: 0 };
    const flat = () => new Cesium.HeightmapTerrainData({ buffer: new Float32Array(grid * grid), width: grid, height: grid });
    async function heights(x, y, level) {
      const rect = geoTileRect(x, y, level);
      const z = pickMercZoom(level, rect);
      const r = mercTileRange(rect, z);
      const jobs = [], got = {};
      for (let ty = r.y0; ty <= r.y1; ty++) for (let tx = r.x0; tx <= r.x1; tx++) {
        const wx = ((tx % r.n) + r.n) % r.n;
        jobs.push(terrariumTile(z, wx, ty, fetcher).then(t => { got[wx + ',' + ty] = t; }));
      }
      await Promise.all(jobs);
      const out = sampleHeights(rect, z, grid, (tx, ty) => got[tx + ',' + ty] || null);
      for (let i = 0; i < out.length; i++) if (out[i] < SEA_LEVEL_FLOOR) out[i] = SEA_LEVEL_FLOOR;
      return out;
    }
    return {
      get errorEvent() { return errorEvent; },
      get credit() { return credit; },
      get tilingScheme() { return tilingScheme; },
      get hasWaterMask() { return false; },
      get hasVertexNormals() { return false; },
      get availability() { return undefined; },
      stats: stats,
      bdocSource: 'aws-terrain-tiles',
      requestTileGeometry(x, y, level) {
        if (stats.active >= TERRAIN_MAX_ACTIVE) return undefined; // deferred; Cesium asks again
        stats.active++;
        return heights(x, y, level).then(buf => {
          stats.ok++;
          return new Cesium.HeightmapTerrainData({ buffer: buf, width: grid, height: grid, childTileMask: level >= maxLevel ? 0 : 15 });
        }, err => {
          stats.failed++;
          if (level <= 1) return flat();   // no parent to borrow from at the top levels
          throw err;                       // Cesium reports it and upsamples the parent tile
        }).finally(() => { stats.active--; });
      },
      getLevelMaximumGeometricError(level) { return levelZeroError / (1 << level); },
      getTileDataAvailable(x, y, level) { return level <= maxLevel; },
      loadTileDataAvailability() { return undefined; }
    };
  }

  // ── Hillshade imagery provider (drawn from the terrain tiles) ──────────────────────────────
  function createHillshadeProvider(Cesium) {
    const tilingScheme = new Cesium.WebMercatorTilingScheme();
    const errorEvent = new Cesium.Event();
    const credit = new Cesium.Credit(CREDIT.hillshade, true);
    let active = 0;
    return {
      get tilingScheme() { return tilingScheme; },
      get rectangle() { return tilingScheme.rectangle; },
      get tileWidth() { return 256; }, get tileHeight() { return 256; },
      get minimumLevel() { return 0; }, get maximumLevel() { return TERRAIN_MAX_Z; },
      get tileDiscardPolicy() { return undefined; },
      get errorEvent() { return errorEvent; },
      get credit() { return credit; },
      get proxy() { return undefined; },
      get hasAlphaChannel() { return false; },
      getTileCredits() { return undefined; },
      pickFeatures() { return undefined; },
      requestImage(x, y, level) {
        if (active >= 8) return undefined;
        active++;
        return terrariumTile(level, x, y).then(h => {
          const c = canvas2d(256, 256), ctx = c.getContext('2d');
          ctx.putImageData(new ImageData(hillshadeRGBA(h, level, y), 256, 256), 0, 0);
          return c;
        }).finally(() => { active--; });
      }
    };
  }

  // ── Natural Earth borders + country names (no-key fallback for the borders layer) ──────────
  let _ne = null;
  function loadNaturalEarth(Cesium, V) {
    if (_ne) return _ne;
    _ne = fetch('/data/borders-ne50m.json?v=p226', { signal: AbortSignal.timeout(20000) })
      .then(r => { if (!r.ok) throw new Error('borders HTTP ' + r.status); return r.json(); })
      .then(d => {
        const lines = new Cesium.PolylineCollection(), labels = new Cesium.LabelCollection();
        const add = (arr, color, width) => {
          for (const flat of arr) {
            const ln = lines.add({ positions: Cesium.Cartesian3.fromDegreesArrayHeights(liftLine(flat)), width: width, material: Cesium.Material.fromType('Color', { color: color }) });
            // p253 GHOST-THROUGH-TERRAIN: heights are ABSOLUTE (above ellipsoid), so where 3D terrain
            // rises past them (Appalachians/Rockies — terrain auto-arms at boot) the depth test buries
            // whole state lines — "borders disappearing". Buried stretches now render faint instead of
            // nothing. NOTE: 1.146 silently DROPS depthFailMaterial passed in the ctor — assignment
            // after add() is the supported path (verified in-scene this build).
            ln.depthFailMaterial = Cesium.Material.fromType('Color', { color: color.withAlpha(color.alpha * 0.35) });
          }
        };
        add(d.c || [], Cesium.Color.WHITE.withAlpha(_neWant.ca), _neWant.cw);
        add(d.s || [], Cesium.Color.WHITE.withAlpha(_neWant.sa), _neWant.sw);
        _neLines = lines; _neSplit = (d.c || []).length;
        /* p246: seed created strokes from persisted zoom targets (lazy-load race guard, countyBoost pattern) */
        for (const l of d.l || []) {
          const far = clamp(4.0e7 / Math.pow(2, Math.max(0, l[3] - 2)), 3.0e6, 4.0e7);
          labels.add({
            position: Cesium.Cartesian3.fromDegrees(l[0], l[1]), text: l[2],
            font: '11px "JetBrains Mono", monospace', fillColor: Cesium.Color.WHITE.withAlpha(0.85),
            outlineColor: Cesium.Color.BLACK.withAlpha(0.8), outlineWidth: 2, style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            horizontalOrigin: Cesium.HorizontalOrigin.CENTER, verticalOrigin: Cesium.VerticalOrigin.CENTER,
            distanceDisplayCondition: new Cesium.DistanceDisplayCondition(2.0e4, far)
          });
        }
        V.scene.primitives.add(lines); V.scene.primitives.add(labels);
        _neLabels = labels;   // p251: limb fade (labelHorizon)
        try { labelHorizon(Cesium, V); } catch (_) {}   // p251: first pass at load, before any camera move
        return { lines: lines, labels: labels };
      })
      .catch(e => { console.warn('[BDOC basemap] Natural Earth borders', e); _ne = null; return null; });
    return _ne;
  }

  // ── imagery-fix-p1: self-hosted vector supports ───────────────────────────
  // Land-fill polygons (vector-dark ground) + US county hairlines (lazy, zoom-gated).
  let _landFill = null, _counties = null, _countyLines = null, _countyWant = { w: 1.0, a: 0.5 }, _landWant = false;
  // p246 BORDER SWELL: country/state hairlines were minted once (1.4px/.88, 1.1px/.52)
  // and never re-styled — as the camera dives, geometry stretches while the stroke stays
  // 1px, so borders "fade away" over bright satellite textures (user report, third time
  // the p241 perceptual law bites a different organ). Three-tier zoom ramp per the GE
  // reference: width interpolates log-ish with zoom, states sit below countries, capped ~3px.
  let _neLabels = null, _neLines = null, _neSplit = 0, _neWant = { cw: 1.6, ca: 0.90, sw: 1.3, sa: 0.62 };
  function borderBoost(height) {
    const t = height < 3.0e5 ? { cw: 2.6, ca: 0.95, sw: 2.2, sa: 0.85 }
            : height < 1.2e6 ? { cw: 2.0, ca: 0.92, sw: 1.6, sa: 0.75 }
            :                  { cw: 1.6, ca: 0.90, sw: 1.3, sa: 0.62 };
    if (t.cw === _neWant.cw && t.ca === _neWant.ca && t.sw === _neWant.sw && t.sa === _neWant.sa) return;
    _neWant = t;   // persists across the lazy-load race
    if (!_neLines) return;
    try {
      for (let i = 0; i < _neLines.length; i++) {
        const l = _neLines.get(i), isC = i < _neSplit;
        // p253: NaN armor — a non-finite width would zero the primitive for the rest of the session
        const w = isC ? t.cw : t.sw, a = isC ? t.ca : t.sa;
        if (Number.isFinite(w)) l.width = w;
        if (Number.isFinite(a)) { try { l.material.uniforms.color = Cesium.Color.fromAlpha(l.material.uniforms.color, a); } catch (_) {} }
      }
    } catch (_) {}
  }
  function loadLandFill(Cesium, V) {
    if (_landFill) return _landFill;
    _landFill = fetch('/data/ne-land-fill.json?v=p233', { signal: AbortSignal.timeout(20000) })
      .then(r => { if (!r.ok) throw new Error('landfill HTTP ' + r.status); return r.json(); })
      .then(d => {
        const ents = V.entities;
        const col = Cesium.Color.fromCssColorString('#1E2A38');
        // p251: balanced batch window. The old setLandFillShow paused entity events and never resumed,
        // so nothing added afterwards was ever drawn (aircraft, ships, quakes, alerts, cyber pins).
        ents.suspendEvents();
        try {
        for (const flat of (d.f || [])) {
          try {
            const en = ents.add({
              polygon: {
                hierarchy: Cesium.Cartesian3.fromDegreesArray(flat),
                material: col,
                classificationType: Cesium.ClassificationType.TERRAIN,
                arcType: Cesium.ArcType.GEODESIC
              },
              show: _landWant
            });
            en._bdocLandFill = true;
          } catch (_) {}
        }
        } finally { ents.resumeEvents(); }
        return { entities: ents, count: (d.f || []).length };
      })
      .catch(e => { console.warn('[BDOC basemap] land-fill', e); _landFill = null; return null; });
    return _landFill;
  }
  function loadCounties(Cesium, V) {
    if (_counties) return _counties;
    _counties = fetch('/data/borders-us-counties.json?v=p233', { signal: AbortSignal.timeout(30000) })
      .then(r => { if (!r.ok) throw new Error('counties HTTP ' + r.status); return r.json(); })
      .then(d => {
        const lines = new Cesium.PolylineCollection();
        for (const flat of (d.d || [])) {
          const ln = lines.add({ positions: Cesium.Cartesian3.fromDegreesArrayHeights(liftLine(flat)), width: 1.0, material: Cesium.Material.fromType('Color', { color: Cesium.Color.WHITE.withAlpha(0.50) }) });
          ln.depthFailMaterial = Cesium.Material.fromType('Color', { color: Cesium.Color.WHITE.withAlpha(0.18) }); // p253 ghost-through-terrain
        }
        lines.show = false;
        V.scene.primitives.add(lines);
        _countyLines = lines;   /* p241: resolved handle — _counties stays a Promise forever (closure bug; boost guard never passed before) */
        try{ for(let i=0;i<lines.length;i++){ const l=lines.get(i); if(_countyWant.w!==1.0) l.width=_countyWant.w; if(_countyWant.a!==0.5){ try{ l.material.uniforms.color=Cesium.Color.fromAlpha(l.material.uniforms.color,_countyWant.a);}catch(_){} } } }catch(_){ }
        return { lines: lines };
      })
      .catch(e => { console.warn('[BDOC basemap] counties', e); _counties = null; return null; });
    return _counties;
  }
  function setLandFillShow(Cesium, V, on) {
    // p251: the old body paused the whole entity collection's events and never resumed them (every
    // entity added afterwards was never drawn), and swept show flags before the fill existed. Now:
    // remember the wish, sweep what exists, sweep again once the fill has loaded.
    _landWant = !!on;
    const sweep = () => {
      try {
        const es = V.entities.values;
        for (let i = 0; i < es.length; i++) { const en = es[i]; if (en._bdocLandFill) en.show = _landWant; }
      } catch (_) {}
    };
    sweep();
    loadLandFill(Cesium, V).then(lf => { if (lf) sweep(); }).catch(() => {});
  }
  function setCountiesShow(Cesium, V, on) {
    loadCounties(Cesium, V).then(ct => { if (ct) ct.lines.show = !!on; }).catch(() => {});
  }
  function countiesLoaded() { return !!(_counties && _counties.status === undefined) && _counties instanceof Promise ? true : !!(_counties && typeof _counties.then !== 'function'); }
 // p241: hairlines perceptually vanish at close range (geometry stretches, stroke stays 1px).
 // Width/alpha boost as the camera dives — cheap one-time sweeps on gate crossings only.
 function countyBoost(width, alpha) {
   _countyWant.w = width; _countyWant.a = alpha;   // persists across the lazy-load race
   if (!_countyLines) return;
   try {
     const ls = _countyLines;
     for (let i = 0; i < ls.length; i++) {
       const l = ls.get(i);
       l.width = width;
       try { l.material.uniforms.color = Cesium.Color.fromAlpha(l.material.uniforms.color, alpha); } catch (_) {}
     }
   } catch (_) {}
 }

  // p251: country names on the limb spilled past the globe's edge into space. Hide a label once its
  // spot faces the camera at less than ~7 degrees (surface normal . view direction < 0.12).
  let _lhN = null, _lhV = null;
  function labelHorizon(Cesium, V) {
    if (!_neLabels) return;
    try {
      if (!_lhN) { _lhN = new Cesium.Cartesian3(); _lhV = new Cesium.Cartesian3(); }
      const cam = V.camera.positionWC, ell = Cesium.Ellipsoid.WGS84;
      for (let i = 0; i < _neLabels.length; i++) {
        const l = _neLabels.get(i), p = l.position;
        ell.geodeticSurfaceNormal(p, _lhN);
        Cesium.Cartesian3.normalize(Cesium.Cartesian3.subtract(cam, p, _lhV), _lhV);
        const up = Cesium.Cartesian3.dot(_lhN, _lhV) > 0.12;
        if (l.show !== up) l.show = up;
      }
    } catch (_) {}
  }

  // The page's _bordersLayer: one object with .show, whichever source is behind it.
  // Keyed: Esri's imagery labels (borders + place names). No key: Natural Earth lines + country names.
  function createBorders(Cesium, V) {
    let show = true, esriLayer = null, ne = null, suppressed = false, mode = '';
    function apply() {
      const on = show && !suppressed;
      if (esriLayer) esriLayer.show = on && mode === 'esri';
      if (ne) { ne.lines.show = on && mode === 'ne'; ne.labels.show = on && mode === 'ne'; }
      setCredit(Cesium, V, 'borders', on && mode === 'ne' ? CREDIT.borders : '');
      try { if (window.BDOCRender) window.BDOCRender.kick(); } catch (_) {}
    }
    async function useSource(esri) {
      if (esri && esri.styles && esri.styles.labels) {
        if (!esriLayer) {
          const p = new Cesium.UrlTemplateImageryProvider({ url: ESRI_STATIC + esri.styles.labels + '/static/tile/{z}/{y}/{x}?token=' + encodeURIComponent(esri.key), tileWidth: 512, tileHeight: 512, maximumLevel: 19 });
          esriLayer = V.imageryLayers.addImageryProvider(p);
          esriLayer._isBordersOverlay = true;
          watchErrors(p, 8, 30000, () => { mode = 'ne'; ensureNE(); apply(); });
        }
        mode = 'esri';
      } else {
        mode = 'ne';
        await ensureNE();
      }
      apply();
    }
    async function ensureNE() {
      // p252: memoise the PROMISE, not the result — two racers (boot init + show-setter /
      // useSource) both saw !ne across the await gap and could double-build borders
      // (duplicate, doubled-width lines). One in-flight load now serves everyone; cleared
      // on settle so a failed fetch can retry.
      if (ne) return;
      if (!ensureNE._p) ensureNE._p = loadNaturalEarth(Cesium, V)
        .then(r => { ne = r; })
        .catch(() => {})
        .finally(() => { ensureNE._p = null; });
      await ensureNE._p;
    }
    return {
      get show() { return show; },
      set show(v) { show = !!v; if (show && mode === 'ne' && !ne) ensureNE().then(apply); apply(); },
      // setBasemap hides the borders layer when the map style already carries labels.
      suppress(v) { suppressed = !!v; apply(); },
      useSource: useSource,
      get mode() { return mode; }
    };
  }

  // Place-name overlay for Settings > "Show road/place name labels".
  function createLabelsOverlay(Cesium, V) {
    let layer = null;
    return {
      async set(on) {
        if (on && !layer) {
          const esri = await ready();
          if (esri && esri.styles.labels) {
            layer = V.imageryLayers.addImageryProvider(new Cesium.UrlTemplateImageryProvider({ url: ESRI_STATIC + esri.styles.labels + '/static/tile/{z}/{y}/{x}?token=' + encodeURIComponent(esri.key), tileWidth: 512, tileHeight: 512, maximumLevel: 19 }));
            layer.alpha = 0.85; layer._isBdocLabels = true;
            return 'esri';
          }
          return 'none';
        } else if (!on && layer) {
          try { V.imageryLayers.remove(layer); } catch (_) {}
          layer = null;
        }
        return on ? 'esri' : 'off';
      }
    };
  }

  // NVG night lights: first NASA GIBS candidate that serves a tile, or null (NVG still works without).
  async function createNightProvider(Cesium) {
    for (const tpl of NIGHT_CANDIDATES) {
      try {
        const r = await fetch(fill(tpl, 0, 0, 0), { credentials: 'omit', signal: AbortSignal.timeout(8000) });
        if (r.ok && /^image\//.test(r.headers.get('content-type') || '')) {
          return new Cesium.UrlTemplateImageryProvider({ url: tpl, maximumLevel: 8, credit: new Cesium.Credit(CREDIT.night, false) });
        }
      } catch (_) {}
    }
    return null;
  }

  return {
    // constants (tests and sources page)
    TERRAIN_URL, ESRI_STATIC, GIBS_BMNG, USGS, US_RECTS, USGS_HIRES_RECT, LINE_LIFT_M, LINE_MAX_SEG_DEG, NIGHT_CANDIDATES, ESRI_STYLE_CANDIDATES, CREDIT,
    TERRAIN_GRID, TERRAIN_MAX_LEVEL, TERRAIN_MAX_Z, SEA_LEVEL_FLOOR,
    // pure helpers
    geoTileRect, mercPx, mercPy, mercTileRange, pickMercZoom, decodeTerrarium, sampleHeights, hillshadeRGBA,
    basePlan, miniMapUrl, liftLine,
    // runtime
    ready, esriState, markEsriFailed, watchErrors, addBaseLayers, setCredit, toast,
    createTerrainProvider, createHillshadeProvider, createBorders, createLabelsOverlay, createNightProvider, loadLandFill, loadCounties, setLandFillShow, setCountiesShow, countyBoost, borderBoost, labelHorizon,
    _state: state
  };
});
