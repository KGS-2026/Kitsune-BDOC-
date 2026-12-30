// ============================================================
// BDOC P221 MODULE: wx-suite.js — the rebuilt weather package
// ============================================================
// Loaded lazily (BDOC.LazyLoader.load('wx-suite')) by the weather toggles in index.html.
//   radar      past 70 minutes of NOAA MRMS mosaics + the next 6 hours of HRRR future
//              radar in one loop, on the existing playbar (WxRadar keeps the controls)
//   lightning  every GOES GLM flash of the last 15 minutes, coloured by age, every 60 s
//   wind       GFS 10 m wind: speed underlay + moving particles in the camera view
//   aqi        EPA AirNow monitors (ozone, PM2.5) coloured by AQI category
//   cone       NHC forecast cone, forecast track and storm centre
//   forecast   the right-click card: now, rain in the next 2 hours (HRRR, US), 48-hour
//              chart, 7 days, alerts at the point. NWS in the US, MET Norway elsewhere.
// Data: NOAA (public domain) direct or through proxy-wx / proxy-weather; MET Norway
// (CC BY 4.0, "Based on data from MET Norway"); AirNow (preliminary).
// Pure helpers are on BDOCWx._pure so tests/release-p221.test.js can run them in Node.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
(function () {
  'use strict';
  var W = typeof window !== 'undefined' ? window : globalThis;

  var MRMS = 'https://mapservices.weather.noaa.gov/eventdriven/rest/services/radar/radar_base_reflectivity_time/ImageServer';
  var CONUS = [-127, 21, -65, 51];          // past-radar export box (w, s, e, n)
  var PAST_FRAMES = 12;                      // MRMS posts CONUS every 5-8 min: about 70 min
  var FUTURE_MAX_MIN = 360;
  var FN = '/.netlify/functions/';

  // ── pure helpers ─────────────────────────────────────────────────────────
  // ArcGIS catalog answer -> the newest n CONUS times (ms), oldest first
  function pastTimes(catalog, n) {
    var feats = (catalog && catalog.features) || [];
    var t = [];
    for (var i = 0; i < feats.length; i++) {
      var a = feats[i] && feats[i].attributes;
      if (a && a.idp_subset === 'CONUS' && typeof a.idp_validtime === 'number') t.push(a.idp_validtime);
    }
    t.sort(function (x, y) { return x - y; });
    var seen = {}, uniq = [];
    for (var j = 0; j < t.length; j++) if (!seen[t[j]]) { seen[t[j]] = 1; uniq.push(t[j]); }
    return uniq.slice(-n);
  }
  function exportUrl(timeMs, box, w, h) {
    return MRMS + '/exportImage?bbox=' + box.join(',') + '&bboxSR=4326&imageSR=4326&size=' + w + ',' + h +
      '&format=png&f=image&time=' + timeMs;
  }
  // future manifest -> frames after `afterMs`, at most FUTURE_MAX_MIN ahead of it
  function futureFrames(manifest, afterMs, nowMs) {
    if (!manifest || !manifest.ok || !Array.isArray(manifest.frames)) return [];
    var lim = (afterMs || nowMs) + FUTURE_MAX_MIN * 60e3;
    return manifest.frames.filter(function (f) {
      var t = Date.parse(f.valid);
      return t > afterMs && t <= lim;
    });
  }
  // playbar label for a frame, relative to the newest observed frame
  function frameLabel(f, nowSec) {
    var d = Math.round((f.time - nowSec) / 60);
    if (!f.future && Math.abs(d) < 3) return 'NOW';
    var s = d < 0 ? '-' : '+', a = Math.abs(d);
    var txt = a >= 60 ? (Math.floor(a / 60) + 'h' + (a % 60 ? String(a % 60).padStart(2, '0') : '')) : (a + 'm');
    return s + txt + (f.future ? ' FCST' : '');
  }
  // pixel RGBA of a future-radar PNG -> dBZ bin (lower edge), or 0 for no echo
  function pixelDbz(rgba, palette) {
    if (!rgba || rgba[3] === 0 || !palette) return 0;
    var best = -1, bd = 1e9;
    for (var i = 0; i < palette.colors.length; i++) {
      var c = palette.colors[i];
      var d = Math.abs(c[0] - rgba[0]) + Math.abs(c[1] - rgba[1]) + Math.abs(c[2] - rgba[2]);
      if (d < bd) { bd = d; best = i; }
    }
    return best >= 0 && bd < 24 ? palette.bins[best] : 0;
  }
  function rainWord(dbz) {
    if (dbz < 20) return dbz >= 5 ? 'drizzle or flurries' : '';
    if (dbz < 30) return 'light';
    if (dbz < 40) return 'moderate';
    if (dbz < 50) return 'heavy';
    return 'very heavy, storms likely';
  }
  // [{t: ms, dbz}] for the next 2 h -> {cells:[...], text}
  function rainSummary(steps, fmtTime) {
    var cells = steps.map(function (s) { return { t: s.t, dbz: s.dbz, word: rainWord(s.dbz) }; });
    var wet = cells.filter(function (c) { return c.dbz >= 20; });
    var text;
    if (!cells.length) text = '';
    else if (!wet.length) text = 'No rain or snow expected in the next 2 hours.';
    else if (cells[0].dbz >= 20) {
      var stop = null;
      for (var i = 0; i < cells.length; i++) if (cells[i].dbz < 20) { stop = cells[i]; break; }
      text = 'Precipitation now (' + cells[0].word + ')' + (stop ? ', easing around ' + fmtTime(stop.t) + '.' : ', lasting the next 2 hours.');
    } else {
      var peak = wet.reduce(function (a, b) { return b.dbz > a.dbz ? b : a; });
      text = 'Starting around ' + fmtTime(wet[0].t) + ' (' + wet[0].word + (peak.dbz > wet[0].dbz ? ', up to ' + peak.word : '') + ').';
    }
    return { cells: cells, text: text };
  }
  function cToF(c) { return c == null ? null : c * 9 / 5 + 32; }
  function fToC(f) { return f == null ? null : (f - 32) * 5 / 9; }
  // NWS periods give °F as a number, or {unitCode:'wmoUnit:degC', value} under its newer format
  function nwsTempF(p) {
    var t = p && p.temperature;
    if (t && typeof t === 'object') return t.value == null ? null : /degC/.test(t.unitCode || '') ? cToF(t.value) : t.value;
    if (typeof t !== 'number') return null;
    return p.temperatureUnit === 'C' ? cToF(t) : t;
  }
  function nwsWind(p) {
    var w = p && p.windSpeed;
    if (w && typeof w === 'object') {
      var v = w.maxValue != null ? w.maxValue : w.value;
      if (v == null) return '';
      return Math.round(/km_h/.test(w.unitCode || '') ? v / 1.609 : v) + ' mph';
    }
    return typeof w === 'string' ? w : '';
  }
  // MET Norway rows -> {hourly:[{t,temp,precip,pop:null,wind,sym}], daily:[{date,min,max,precip,sym}]}, temps °C
  function metnoSeries(rows, tzOffsetMin) {
    var hourly = [], days = {}, order = [];
    for (var i = 0; i < (rows || []).length; i++) {
      var r = rows[i], t = Date.parse(r[0]);
      if (!isFinite(t)) continue;
      if (r[8] === 1) hourly.push({ t: t, temp: r[1], precip: r[6], wind: r[2], dir: r[3], sym: r[7] });
      var local = new Date(t - (tzOffsetMin || 0) * 60e3);
      var key = local.toISOString().slice(0, 10);
      if (!days[key]) { days[key] = { date: key, min: null, max: null, precip: 0, sym: null, symHour: 99 }; order.push(key); }
      var d = days[key];
      if (r[1] != null) { d.min = d.min == null ? r[1] : Math.min(d.min, r[1]); d.max = d.max == null ? r[1] : Math.max(d.max, r[1]); }
      if (r[6] != null) d.precip += r[6];
      var hr = local.getUTCHours();
      if (r[7] && Math.abs(hr - 12) < Math.abs(d.symHour - 12)) { d.sym = r[7]; d.symHour = hr; }
    }
    return {
      hourly: hourly.slice(0, 48),
      daily: order.map(function (k) { var d = days[k]; return { date: d.date, min: d.min, max: d.max, precip: Math.round(d.precip * 10) / 10, sym: d.sym }; }).slice(0, 9)
    };
  }
  function symText(sym) {
    if (!sym) return '';
    return String(sym).replace(/_(day|night|polartwilight)$/, '').replace(/andthunder/, ' and thunder').replace(/^light/, 'light ')
      .replace(/^heavy/, 'heavy ').replace(/showers/, ' showers').replace(/clearsky/, 'clear').replace(/partlycloudy/, 'partly cloudy').replace(/\s+/g, ' ').trim();
  }
  // 48-hour SVG: temperature line over precipitation bars. vals: [{t, temp, bar (0-1)}]
  function chartSvg(vals, unit) {
    var Wd = 300, H = 92, top = 10, bot = 74;
    var temps = vals.map(function (v) { return v.temp; }).filter(function (v) { return v != null; });
    if (temps.length < 2) return '';
    var lo = Math.min.apply(null, temps), hi = Math.max.apply(null, temps);
    if (hi - lo < 4) { hi += 2; lo -= 2; }
    var n = vals.length, dx = Wd / Math.max(1, n - 1);
    var y = function (t) { return bot - (t - lo) / (hi - lo) * (bot - top); };
    var bars = '', pts = [];
    for (var i = 0; i < n; i++) {
      var v = vals[i];
      if (v.bar) bars += '<rect x="' + (i * dx - dx / 2 + 0.5).toFixed(1) + '" y="' + (bot - v.bar * 40).toFixed(1) + '" width="' + Math.max(1, dx - 1).toFixed(1) + '" height="' + (v.bar * 40).toFixed(1) + '" fill="#2D72D2" opacity="0.55"/>';
      if (v.temp != null) pts.push((i * dx).toFixed(1) + ',' + y(v.temp).toFixed(1));
    }
    var ticks = '';
    for (var k = 0; k < n; k += 6) {
      var h = new Date(vals[k].t).getHours();
      ticks += '<text x="' + (k * dx).toFixed(1) + '" y="88" font-size="7" fill="#8b949e" text-anchor="middle">' + (h === 0 ? 'mid' : h === 12 ? 'noon' : ((h % 12) + (h < 12 ? 'a' : 'p'))) + '</text>';
    }
    return '<svg viewBox="0 0 ' + Wd + ' ' + H + '" width="100%" height="' + H + '" role="img" aria-label="Temperature and precipitation, next 48 hours">' +
      bars + '<polyline points="' + pts.join(' ') + '" fill="none" stroke="#E8B339" stroke-width="1.6"/>' +
      '<text x="2" y="9" font-size="7" fill="#E8B339">' + Math.round(hi) + '°' + unit + '</text>' +
      '<text x="2" y="' + (bot - 2) + '" font-size="7" fill="#E8B339">' + Math.round(lo) + '°' + unit + '</text>' + ticks + '</svg>';
  }
  function aqiColor(aqi) {
    return aqi <= 50 ? '#00e400' : aqi <= 100 ? '#ffff00' : aqi <= 150 ? '#ff7e00' : aqi <= 200 ? '#ff0000' : aqi <= 300 ? '#8f3f97' : '#7e0023';
  }
  function aqiWord(aqi) {
    return aqi <= 50 ? 'Good' : aqi <= 100 ? 'Moderate' : aqi <= 150 ? 'Unhealthy for sensitive groups' : aqi <= 200 ? 'Unhealthy' : aqi <= 300 ? 'Very unhealthy' : 'Hazardous';
  }
  // flash age (s) -> [css colour, pixel size]
  function flashStyle(ageS) {
    if (ageS < 60) return ['#ffffff', 7];
    if (ageS < 300) return ['#ffee00', 5];
    if (ageS < 600) return ['#ff9900', 4];
    return ['#ff3300', 3];
  }
  // bilinear u, v (m/s) at lat, lon from the GFS grid the worker posts (la1 90, lo1 0, dx 1)
  function windAt(g, lat, lon) {
    if (!g || !g.u) return null;
    var x = (((lon - g.lo1) % 360) + 360) % 360 / g.dx, yy = (g.la1 - lat) / g.dy;
    if (yy < 0 || yy > g.ny - 1) return null;
    var x0 = Math.floor(x), y0 = Math.floor(yy), x1 = (x0 + 1) % g.nx, y1 = Math.min(y0 + 1, g.ny - 1);
    var fx = x - x0, fy = yy - y0, s = g.scale || 0.1;
    var at = function (arr, xi, yi) { return arr[yi * g.nx + (xi % g.nx)] * s; };
    var lerp = function (arr) {
      return (at(arr, x0, y0) * (1 - fx) + at(arr, x1, y0) * fx) * (1 - fy) + (at(arr, x0, y1) * (1 - fx) + at(arr, x1, y1) * fx) * fy;
    };
    return [lerp(g.u), lerp(g.v)];
  }
  function windColor(ms) {
    return ms < 3 ? [40, 90, 160] : ms < 6 ? [40, 150, 190] : ms < 9 ? [60, 190, 120] : ms < 12 ? [200, 210, 60] : ms < 16 ? [235, 150, 40] : ms < 21 ? [225, 70, 40] : [190, 40, 160];
  }

  var pure = { pastTimes: pastTimes, exportUrl: exportUrl, futureFrames: futureFrames, frameLabel: frameLabel, pixelDbz: pixelDbz,
    rainWord: rainWord, rainSummary: rainSummary, metnoSeries: metnoSeries, symText: symText, chartSvg: chartSvg,
    aqiColor: aqiColor, aqiWord: aqiWord, flashStyle: flashStyle, windAt: windAt, windColor: windColor, cToF: cToF, fToC: fToC,
    nwsTempF: nwsTempF, nwsWind: nwsWind };

  // ── browser side ─────────────────────────────────────────────────────────
  var C = function () { return W.Cesium; };
  var viewer = function () { return W.V; };
  var esc = function (s) { return W.esc ? W.esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var toast = function (c, t) { try { if (W.af) W.af(c, t); } catch (_) { } };
  var logInfo = function (t) { try { if (W.EventLog) W.EventLog.add('info', t); } catch (_) { } };
  var fmtTime = function (ms) { return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };
  var useF = function () { return /^en-us$/i.test((W.navigator && W.navigator.language) || 'en-US'); };

  async function getJson(url, ms) {
    var r = await fetch(url, { signal: AbortSignal.timeout(ms || 12000) });
    if (!r.ok) { var e = new Error(url.split('?')[0].split('/').pop() + ' ' + r.status); e.status = r.status; throw e; }
    return r.json();
  }
  // Our frames sit behind the paywall, and Cesium's own image loader sends no token, so a
  // frame is fetched here (bdoc-auth-fetch.js adds the token) and handed to Cesium as a blob URL.
  async function blobUrl(url) {
    var r = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error('frame ' + r.status);
    return URL.createObjectURL(await r.blob());
  }
  async function singleLayer(url, box) {
    var Cs = C();
    var prov = await Cs.SingleTileImageryProvider.fromUrl(url, { rectangle: Cs.Rectangle.fromDegrees(box[0], box[1], box[2], box[3]) });
    var layer = viewer().imageryLayers.addImageryProvider(prov);
    layer.alpha = 0; layer._isBDOCWeather = true;
    // p243 NO-DATA CHROMA-KEY: past-radar frames export as OPAQUE 3-channel pngs whose
    // no-data is near-white (253,253,253) — draping one of those over the CONUS box at
    // 0.75 alpha milked the entire rectangle (edges -127W/-65E over open ocean, 21-51N
    // into Canada): the "square around the United States". Key the white out.
    try{
      layer.colorToAlpha = new Cs.Color(253/255, 253/255, 253/255, 1);
      layer.colorToAlphaThreshold = 0.08;
    }catch(_){}
    return layer;
  }

  // future-radar frames kept decoded for the rain strip: id -> {img: ImageData, bounds}
  var futureCache = { manifest: null, at: 0, pixels: {} };
  async function futureManifest() {
    if (futureCache.manifest && Date.now() - futureCache.at < 5 * 60e3) return futureCache.manifest;
    var m = await getJson(FN + 'proxy-wx?what=manifest&layer=future');
    futureCache.manifest = m; futureCache.at = Date.now();
    return m;
  }

  var radar = {
    _urls: [],
    // Fills WxRadar.frames with past + future frames. WxRadar keeps play, seek, speed, opacity.
    async fill(R) {
      var V = viewer(), Cs = C();
      if (!V || !Cs) throw new Error('globe not ready');
      var catalog = await getJson(MRMS + '/query?where=' + encodeURIComponent("idp_subset='CONUS'") +
        '&outFields=idp_validtime,idp_subset&returnGeometry=false&orderByFields=idp_validtime&f=json');
      var times = pastTimes(catalog, PAST_FRAMES);
      if (!times.length) throw new Error('no MRMS frames listed');
      var past = await Promise.allSettled(times.map(function (t, i) {
        // the newest frame stays tiled (full resolution when zoomed in); older ones are one CONUS image each
        if (i === times.length - 1) {
          var layer = V.imageryLayers.addImageryProvider(new Cs.UrlTemplateImageryProvider({
            url: MRMS + '/exportImage?bbox={westDegrees},{southDegrees},{eastDegrees},{northDegrees}&bboxSR=4326&imageSR=4326&size=256,256&format=png&f=image&time=' + t,
            tilingScheme: new Cs.GeographicTilingScheme(), rectangle: Cs.Rectangle.fromDegrees(-180, 10, -60, 72), maximumLevel: 9,
            credit: 'NOAA/NWS MRMS radar'
          }));
          layer.alpha = 0; layer._isBDOCWeather = true;
          return Promise.resolve(layer);
        }
        return singleLayer(exportUrl(t, CONUS, 2480, 1200), CONUS);
      }));
      var frames = [];
      past.forEach(function (p, i) { if (p.status === 'fulfilled') frames.push({ time: times[i] / 1000, path: 'mrms', layer: p.value, future: false }); });
      if (!frames.length) throw new Error('no MRMS frame loaded');
      var nowIdx = frames.length - 1;
      var lastPast = times[times.length - 1];
      var futureNote = '';
      try {
        var m = await futureManifest();
        var fut = futureFrames(m, lastPast, Date.now());
        var done = await Promise.allSettled(fut.map(async function (f) {
          var u = await blobUrl(FN + 'proxy-wx?what=frame&layer=future&id=' + encodeURIComponent(f.id));
          radar._urls.push(u);
          return { f: f, layer: await singleLayer(u, m.bounds) };
        }));
        done.forEach(function (d) { if (d.status === 'fulfilled') frames.push({ time: Date.parse(d.value.f.valid) / 1000, path: 'hrrr', layer: d.value.layer, future: true }); });
        if (m._stale) futureNote = ' (future radar is from an older model run)';
      } catch (e) {
        futureNote = e.status === 401 || e.status === 402 ? ' (future radar needs Operator)' : ' (future radar unavailable)';
      }
      R.frames = frames;
      R.current = Math.max(0, nowIdx);
      R._nowSec = lastPast / 1000;
      R._nowIdx = R.current;
      if (R.frames[R.current]) R.frames[R.current].layer.alpha = R.opacity;
      var futN = frames.filter(function (f) { return f.future; }).length;
      return { past: nowIdx + 1, future: futN, note: futureNote };
    },
    release() {
      this._urls.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (_) { } });
      this._urls = [];
    },
    label: function (f, R) { return frameLabel(f, (R && R._nowSec) || f.time); }
  };

  // ── lightning ─────────────────────────────────────────────────────────────
  var lightning = {
    coll: null, timer: null,
    async load() {
      var V = viewer(), Cs = C();
      if (!V) return;
      this.destroy();
      this.coll = V.scene.primitives.add(new Cs.PointPrimitiveCollection());
      // false when the GLM feed has not answered (worker not running yet): the caller then
      // shows the NWS storm warnings it used before
      if (!(await this.refresh(true))) { this.destroy(); return false; }
      var self = this;
      this.timer = setInterval(function () { self.refresh().catch(function () { }); }, 60e3);
      return true;
    },
    async refresh(first) {
      if (!this.coll) return false;
      var Cs = C();
      var d;
      try { d = await getJson(FN + 'proxy-wx?what=lightning&limit=10000'); }
      catch (e) {
        if (e.status === 401 || e.status === 402) toast('var(--yl)', 'Lightning needs the Operator plan');
        else if (!first) toast('var(--yl)', 'Lightning: GOES feed did not answer, showing the last flashes');
        return false;
      }
      if (first && (!d.ok || d._stale && d.ageS > 1800)) return false;
      if (!this.coll) return false;
      this.coll.removeAll();
      var ageNow = d.ageS || 0;
      for (var i = 0; i < d.flashes.length; i++) {
        var f = d.flashes[i], st = flashStyle(f[2] + ageNow);
        this.coll.add({ position: Cs.Cartesian3.fromDegrees(f[1], f[0], 2000), color: Cs.Color.fromCssColorString(st[0]), pixelSize: st[1],
          outlineColor: Cs.Color.BLACK.withAlpha(0.6), outlineWidth: 1, disableDepthTestDistance: 5e6 });
      }
      var newest = d.flashes.length ? d.flashes[0][2] + ageNow : null;
      toast(d._stale ? 'var(--yl)' : 'var(--gn)', 'Lightning: ' + d.total.toLocaleString() + ' flashes in the last 15 min (GOES GLM)' +
        (newest != null ? ', newest ' + newest + ' s ago' : '') + (d._stale ? ' (feed is late)' : ''));
      return true;
    },
    destroy() {
      if (this.timer) { clearInterval(this.timer); this.timer = null; }
      if (this.coll && viewer()) { try { viewer().scene.primitives.remove(this.coll); } catch (_) { } }
      this.coll = null;
    }
  };

  // ── wind: speed underlay + particles in view ─────────────────────────────
  var wind = {
    grid: null, layer: null, pts: null, parts: [], timer: null,
    async load() {
      var V = viewer(), Cs = C();
      if (!V) return false;
      this.destroy();
      var g = await getJson(FN + 'proxy-wx?what=wind');
      if (!g.ok) throw new Error('wind field not posted yet');
      this.grid = g;
      // underlay: 720x360 canvas coloured by speed, as one equirectangular image
      var cv = document.createElement('canvas'); cv.width = 720; cv.height = 360;
      var cx = cv.getContext('2d'), img = cx.createImageData(720, 360);
      for (var y = 0; y < 360; y++) for (var x = 0; x < 720; x++) {
        var uv = windAt(g, 90 - (y + 0.5) / 2, -180 + (x + 0.5) / 2), sp = uv ? Math.hypot(uv[0], uv[1]) : 0, c = windColor(sp), k = (y * 720 + x) * 4;
        img.data[k] = c[0]; img.data[k + 1] = c[1]; img.data[k + 2] = c[2]; img.data[k + 3] = 150;
      }
      cx.putImageData(img, 0, 0);
      var prov = await Cs.SingleTileImageryProvider.fromUrl(cv.toDataURL('image/png'), { rectangle: Cs.Rectangle.fromDegrees(-180, -90, 180, 90), credit: 'NOAA GFS' });
      this.layer = V.imageryLayers.addImageryProvider(prov);
      this.layer.alpha = 0.45; this.layer._isBDOCWeather = true;
      this.pts = V.scene.primitives.add(new Cs.PointPrimitiveCollection());
      var self = this;
      this.timer = setInterval(function () { self.step(); }, 60);
      toast(g._stale ? 'var(--yl)' : 'var(--gn)', 'Wind: NOAA GFS 10 m wind, model run ' + String(g.run || '').slice(11, 16) + ' UTC ' +
        String(g.run || '').slice(5, 10) + (g._stale ? ' (older than 8 hours)' : ''));
      logInfo('Wind: GFS 10 m, run ' + g.run);
      return true;
    },
    spawn(rect) {
      var lat = rect[1] + Math.random() * (rect[3] - rect[1]);
      var w = rect[0], e = rect[2] < rect[0] ? rect[2] + 360 : rect[2];
      var lon = w + Math.random() * (e - w); if (lon > 180) lon -= 360;
      return { lat: lat, lon: lon, age: Math.floor(Math.random() * 80) };
    },
    step() {
      var V = viewer(), Cs = C();
      if (!V || !this.pts || !this.grid) return;
      var r = V.camera.computeViewRectangle(V.scene.globe.ellipsoid);
      var rect = r ? [Cs.Math.toDegrees(r.west), Cs.Math.toDegrees(r.south), Cs.Math.toDegrees(r.east), Cs.Math.toDegrees(r.north)] : [-180, -80, 180, 80];
      var span = Math.max(1, Math.min(360, (rect[2] < rect[0] ? rect[2] + 360 : rect[2]) - rect[0]));
      var N = 2500;
      while (this.parts.length < N) { var p = this.spawn(rect); p.pt = this.pts.add({ pixelSize: 2, color: Cs.Color.WHITE.withAlpha(0.8) }); this.parts.push(p); }
      var k = span / 360 * 0.06;   // degrees per tick per m/s, scaled to the view so motion reads at every zoom
      for (var i = 0; i < this.parts.length; i++) {
        var q = this.parts[i], uv = windAt(this.grid, q.lat, q.lon);
        q.age++;
        if (!uv || q.age > 100 || q.lat < rect[1] || q.lat > rect[3]) { var n = this.spawn(rect); q.lat = n.lat; q.lon = n.lon; q.age = 0; continue; }
        q.lon += uv[0] * k / Math.max(0.2, Math.cos(q.lat * Math.PI / 180));
        q.lat += uv[1] * k;
        if (q.lon > 180) q.lon -= 360; if (q.lon < -180) q.lon += 360;
        q.pt.position = Cs.Cartesian3.fromDegrees(q.lon, q.lat, 1500);
        var sp = Math.hypot(uv[0], uv[1]);
        q.pt.color = Cs.Color.WHITE.withAlpha(Math.min(0.95, 0.35 + sp / 20) * (q.age < 10 ? q.age / 10 : 1));
      }
    },
    destroy() {
      if (this.timer) { clearInterval(this.timer); this.timer = null; }
      var V = viewer();
      if (V && this.pts) { try { V.scene.primitives.remove(this.pts); } catch (_) { } }
      if (V && this.layer) { try { V.imageryLayers.remove(this.layer); } catch (_) { } }
      this.pts = null; this.layer = null; this.parts = []; this.grid = null;
    }
  };

  // ── air quality ───────────────────────────────────────────────────────────
  var aqi = {
    ents: [], timer: null, gen: 0,  // gen: destroy() retires a load still in flight
    async load() {
      var V = viewer(), Cs = C();
      if (!V) return;
      this.destroy();
      var gen = this.gen;
      var r = V.camera.computeViewRectangle(V.scene.globe.ellipsoid);
      var box = r ? [Cs.Math.toDegrees(r.west), Cs.Math.toDegrees(r.south), Cs.Math.toDegrees(r.east), Cs.Math.toDegrees(r.north)] : [-125, 24, -66, 50];
      if (box[2] < box[0] || box[2] - box[0] > 70) box = [-125, 24, -66, 50];   // AirNow is North America: default to the lower 48
      var d;
      try { d = await getJson(FN + 'proxy-wx?what=aqi&bbox=' + box.map(function (v) { return v.toFixed(2); }).join(',')); }
      catch (e) {
        toast('var(--yl)', e.status === 503 ? 'Air quality: waiting for the AirNow key (AIRNOW_API_KEY) in Netlify' : e.status === 401 || e.status === 402 ? 'Air quality needs the Operator plan' : 'Air quality: AirNow unavailable');
        return;
      }
      if (this.gen !== gen) return;
      for (var i = 0; i < d.rows.length; i++) {
        var s = d.rows[i], col = aqiColor(s[2]);
        var per = Object.keys(s[7] || {}).map(function (k) { return esc(k) + ' ' + s[7][k]; }).join(' · ');
        this.ents.push(V.entities.add({
          position: Cs.Cartesian3.fromDegrees(s[1], s[0]),
          point: { pixelSize: 9, color: Cs.Color.fromCssColorString(col), outlineColor: Cs.Color.BLACK, outlineWidth: 1, disableDepthTestDistance: 5e6 },
          label: { text: String(s[2]), font: '10px JetBrains Mono', fillColor: Cs.Color.WHITE, outlineColor: Cs.Color.BLACK, outlineWidth: 2, style: Cs.LabelStyle.FILL_AND_OUTLINE,
            pixelOffset: new Cs.Cartesian2(0, -12), distanceDisplayCondition: new Cs.DistanceDisplayCondition(0, 1.5e6) },
          description: '<div style="font-family:monospace;font-size:12px"><b style="color:' + col + '">AQI ' + s[2] + ' · ' + esc(aqiWord(s[2])) + '</b><br>' +
            esc(s[4] || 'Monitor') + (s[5] ? ' (' + esc(s[5]) + ')' : '') + '<br>' + per + '<br><span style="color:#8b949e">' + esc(s[6]) + ' UTC · ' + esc(d.credit) + '</span></div>'
        }));
      }
      toast('var(--gn)', 'Air quality: ' + d.n + ' AirNow monitors in view (preliminary data)');
      logInfo('AQI: ' + d.n + ' AirNow monitors');
      var self = this;
      this.timer = setTimeout(function () { if (W.layers && W.layers.airquality) self.load(); }, 20 * 60e3);
    },
    destroy() {
      this.gen++;
      if (this.timer) { clearTimeout(this.timer); this.timer = null; }
      var V = viewer();
      this.ents.forEach(function (e) { try { V.entities.remove(e); } catch (_) { } });
      this.ents = [];
    }
  };

  // ── hurricane cone ────────────────────────────────────────────────────────
  var cone = {
    // -> entities added (the caller keeps them in hurricaneEnts so its cleanup removes them)
    async load() {
      var V = viewer(), Cs = C(), out = [];
      if (!V) return out;
      var fc = await getJson(FN + 'proxy-weather?type=cone', 20000);
      (fc.features || []).forEach(function (f) {
        var p = f.properties || {}, g = f.geometry;
        var title = (p.classification ? p.classification + ' ' : '') + (p.name || p.storm);
        var desc = '<div style="font-family:monospace;font-size:12px"><b>' + esc(title) + '</b> · advisory ' + esc(p.advisory) + '<br>' +
          (p.intensityKt ? esc(p.intensityKt) + ' kt' : '') + (p.pressureMb ? ' · ' + esc(p.pressureMb) + ' mb' : '') + '<br>' + esc(p.desc || p.label || '') +
          '<br><span style="color:#8b949e">National Hurricane Center</span></div>';
        if (p.part === 'cone' && g.type === 'Polygon') {
          out.push(V.entities.add({ name: title + ' forecast cone', description: desc, polygon: {
            hierarchy: Cs.Cartesian3.fromDegreesArray([].concat.apply([], g.coordinates[0])), material: Cs.Color.WHITE.withAlpha(0.18),
            outline: true, outlineColor: Cs.Color.WHITE.withAlpha(0.8), height: 0 } }));
        } else if (p.part === 'track' && g.type === 'LineString') {
          out.push(V.entities.add({ name: title + ' forecast track', description: desc, polyline: {
            positions: Cs.Cartesian3.fromDegreesArray([].concat.apply([], g.coordinates)), width: 2, material: new Cs.PolylineDashMaterialProperty({ color: Cs.Color.WHITE }), clampToGround: true } }));
        } else if (p.part === 'track' && g.type === 'Point') {
          out.push(V.entities.add({ name: title, description: desc, position: Cs.Cartesian3.fromDegrees(g.coordinates[0], g.coordinates[1]),
            point: { pixelSize: 6, color: Cs.Color.WHITE, outlineColor: Cs.Color.BLACK, outlineWidth: 1, disableDepthTestDistance: 5e6 },
            label: { text: (p.label || '').slice(0, 24), font: '9px JetBrains Mono', pixelOffset: new Cs.Cartesian2(0, 12), fillColor: Cs.Color.WHITE, style: Cs.LabelStyle.FILL_AND_OUTLINE, outlineWidth: 2,
              distanceDisplayCondition: new Cs.DistanceDisplayCondition(0, 4e6) } }));
        }
      });
      toast('var(--gn)', 'Hurricane cones: ' + (fc.storms || 0) + ' active storm' + (fc.storms === 1 ? '' : 's') + ' (NHC)');
      return out;
    }
  };

  // ── forecast card ─────────────────────────────────────────────────────────
  async function rainNext2h(lat, lon) {
    var m = await futureManifest();
    if (!m || !m.ok || !m.bounds || !m.palette) return null;
    var b = m.bounds;
    if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) return null;
    var now = Date.now();
    var frames = m.frames.filter(function (f) { var t = Date.parse(f.valid); return t >= now - 10 * 60e3 && t <= now + 125 * 60e3; }).slice(0, 9);
    var steps = await Promise.all(frames.map(async function (f) {
      var px = futureCache.pixels[f.id];
      if (!px) {
        var r = await fetch(FN + 'proxy-wx?what=frame&layer=future&id=' + encodeURIComponent(f.id), { signal: AbortSignal.timeout(15000) });
        if (!r.ok) throw new Error('frame ' + r.status);
        var bmp = await createImageBitmap(await r.blob());
        var cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height;
        var cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(bmp, 0, 0);
        px = futureCache.pixels[f.id] = { cx: cx, w: bmp.width, h: bmp.height };
      }
      var x = Math.min(px.w - 1, Math.max(0, Math.floor((lon - b[0]) / (b[2] - b[0]) * px.w)));
      var y = Math.min(px.h - 1, Math.max(0, Math.floor((b[3] - lat) / (b[3] - b[1]) * px.h)));
      // worst echo within ~3 km so a pixel-wide gap does not read as dry
      var data = px.cx.getImageData(Math.max(0, x - 1), Math.max(0, y - 1), 3, 3).data, best = 0;
      for (var k = 0; k < data.length; k += 4) best = Math.max(best, pixelDbz([data[k], data[k + 1], data[k + 2], data[k + 3]], m.palette));
      return { t: Date.parse(f.valid), dbz: best };
    }));
    return rainSummary(steps, fmtTime);
  }

  function rainStripHtml(rs, palette) {
    if (!rs || !rs.cells.length) return '';
    var cells = rs.cells.map(function (c) {
      var col = 'rgba(255,255,255,0.06)';
      if (c.dbz && palette) { var i = palette.bins.indexOf(c.dbz); if (i >= 0) { var p = palette.colors[i]; col = 'rgb(' + p[0] + ',' + p[1] + ',' + p[2] + ')'; } }
      return '<div title="' + esc(fmtTime(c.t) + (c.word ? ': ' + c.word : ': dry')) + '" style="flex:1;height:10px;background:' + col + ';border-radius:1px"></div>';
    }).join('');
    return '<div style="margin:6px 0 8px"><div style="font-size:8px;letter-spacing:1px;color:var(--t2);font-weight:600">NEXT 2 HOURS (HRRR MODEL)</div>' +
      '<div style="display:flex;gap:2px;margin:3px 0">' + cells + '</div><div style="font-size:9px;color:#c8ccd6">' + esc(rs.text) + '</div></div>';
  }

  async function nwsForecast(lat, lon) {
    var h = { Accept: 'application/geo+json' };
    var pt = await fetch('https://api.weather.gov/points/' + lat.toFixed(4) + ',' + lon.toFixed(4), { headers: h, signal: AbortSignal.timeout(10000) });
    if (!pt.ok) { var e = new Error('NWS points ' + pt.status); e.status = pt.status; throw e; }
    var p = (await pt.json()).properties || {};
    var rl = (p.relativeLocation && p.relativeLocation.properties) || {};
    var res = await Promise.allSettled([
      fetch(p.forecastHourly, { headers: h, signal: AbortSignal.timeout(10000) }).then(function (r) { if (!r.ok) throw new Error('hourly ' + r.status); return r.json(); }),
      fetch(p.forecast, { headers: h, signal: AbortSignal.timeout(10000) }).then(function (r) { if (!r.ok) throw new Error('7-day ' + r.status); return r.json(); }),
      fetch('https://api.weather.gov/alerts/active?point=' + lat.toFixed(4) + ',' + lon.toFixed(4), { headers: h, signal: AbortSignal.timeout(10000) }).then(function (r) { return r.ok ? r.json() : { features: [] }; })
    ]);
    if (res[0].status !== 'fulfilled' && res[1].status !== 'fulfilled') throw new Error('NWS forecast unavailable');
    var hourly = res[0].status === 'fulfilled' ? (res[0].value.properties.periods || []) : [];
    var daily = res[1].status === 'fulfilled' ? (res[1].value.properties.periods || []) : [];
    var alerts = res[2].status === 'fulfilled' ? (res[2].value.features || []) : [];
    return { place: rl.city && rl.state ? rl.city + ', ' + rl.state : null, hourly: hourly, daily: daily, alerts: alerts, source: 'National Weather Service' };
  }

  async function forecast(lat, lon) {
    toast('var(--bl)', 'Forecast for ' + lat.toFixed(3) + '°, ' + lon.toFixed(3) + '°...');
    var F = useF(), unit = F ? 'F' : 'C';
    var rainP = rainNext2h(lat, lon).catch(function () { return null; });
    var html = '', head = '', now = '', chart = [], days = '', alerts = '', src = '';
    try {
      var n = await nwsForecast(lat, lon);
      head = n.place || (lat.toFixed(3) + '°, ' + lon.toFixed(3) + '°');
      var h0 = n.hourly[0] || n.daily[0];
      if (h0) {
        var tf = nwsTempF(h0), t0 = tf == null ? '--' : Math.round(F ? tf : fToC(tf));
        now = '<div style="font-size:20px;font-weight:600;color:#E8B339">' + esc(t0) + '°' + unit + '</div><div style="font-size:10px;color:#c8ccd6">' + esc(h0.shortForecast || '') +
          ' · wind ' + esc(nwsWind(h0) || '--') + ' ' + esc(h0.windDirection || '') + (h0.relativeHumidity && h0.relativeHumidity.value != null ? ' · humidity ' + h0.relativeHumidity.value + '%' : '') + '</div>';
      }
      chart = n.hourly.slice(0, 48).map(function (p) {
        var t = nwsTempF(p); if (!F) t = fToC(t);
        var pop = p.probabilityOfPrecipitation && p.probabilityOfPrecipitation.value;
        return { t: Date.parse(p.startTime), temp: t, bar: pop ? pop / 100 : 0 };
      });
      days = n.daily.slice(0, 14).map(function (p) {
        var tf = nwsTempF(p), t = tf == null ? '--' : Math.round(F ? tf : fToC(tf));
        var pop = p.probabilityOfPrecipitation && p.probabilityOfPrecipitation.value;
        return '<div style="display:flex;gap:6px;font-size:9px;padding:2px 0;border-bottom:1px solid rgba(255,255,255,0.04)"><span style="min-width:78px;color:' + (p.isDaytime ? '#c8ccd6' : '#8b949e') + '">' + esc(p.name) +
          '</span><b style="min-width:30px;color:' + (p.isDaytime ? '#E8B339' : '#7aa7e0') + '">' + esc(t) + '°</b><span style="min-width:28px;color:#2D72D2">' + (pop ? pop + '%' : '') + '</span><span style="color:#c8ccd6">' + esc(p.shortForecast || '') + '</span></div>';
      }).join('');
      alerts = n.alerts.slice(0, 4).map(function (a) {
        var pr = a.properties || {};
        return '<div style="font-size:9px;padding:4px 6px;margin:2px 0;background:rgba(218,54,51,0.12);border-left:2px solid #DA3633"><b>' + esc(pr.event) + '</b> until ' + esc(pr.ends || pr.expires ? new Date(pr.ends || pr.expires).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : '--') + '</div>';
      }).join('');
      src = 'National Weather Service (api.weather.gov)';
    } catch (e) {
      // outside NWS coverage (404) or NWS down: MET Norway, worldwide
      var m = await getJson(FN + 'proxy-wx?what=forecast&lat=' + lat.toFixed(4) + '&lon=' + lon.toFixed(4)).catch(function (x) { return { ok: false, error: x.message }; });
      if (!m.ok) { toast('var(--yl)', 'Forecast unavailable here: ' + esc(m.error || 'no source answered')); return; }
      var ser = metnoSeries(m.rows, new Date().getTimezoneOffset());
      var cv = function (c) { return c == null ? null : F ? cToF(c) : c; };
      head = lat.toFixed(3) + '°, ' + lon.toFixed(3) + '°';
      var r0 = ser.hourly[0];
      if (r0) now = '<div style="font-size:20px;font-weight:600;color:#E8B339">' + (r0.temp == null ? '--' : Math.round(cv(r0.temp))) + '°' + unit + '</div><div style="font-size:10px;color:#c8ccd6">' + esc(symText(r0.sym)) +
        ' · wind ' + (r0.wind != null ? Math.round(F ? r0.wind * 2.237 : r0.wind * 3.6) + (F ? ' mph' : ' km/h') : '--') + '</div>';
      chart = ser.hourly.map(function (r) { return { t: r.t, temp: cv(r.temp), bar: r.precip ? Math.min(1, r.precip / 4) : 0 }; });
      days = ser.daily.map(function (d) {
        var day = new Date(d.date + 'T12:00:00Z').toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
        return '<div style="display:flex;gap:6px;font-size:9px;padding:2px 0;border-bottom:1px solid rgba(255,255,255,0.04)"><span style="min-width:78px;color:#c8ccd6">' + esc(day) + '</span><b style="min-width:58px;color:#E8B339">' +
          (d.max != null ? Math.round(cv(d.max)) : '--') + '° / <span style="color:#7aa7e0">' + (d.min != null ? Math.round(cv(d.min)) : '--') + '°</span></b><span style="min-width:38px;color:#2D72D2">' + (d.precip ? d.precip + ' mm' : '') +
          '</span><span style="color:#c8ccd6">' + esc(symText(d.sym)) + '</span></div>';
      }).join('');
      src = esc(m.credit) + ' (CC BY 4.0)';
    }
    var rs = await rainP;
    html = '<b style="color:var(--bl)">FORECAST · ' + esc(head) + '</b><div style="margin:6px 0">' + now + '</div>' + alerts +
      rainStripHtml(rs, futureCache.manifest && futureCache.manifest.palette) +
      (chart.length > 1 ? '<div style="font-size:8px;letter-spacing:1px;color:var(--t2);font-weight:600;margin-top:6px">NEXT 48 HOURS · temperature (line), precipitation (bars)</div>' + chartSvg(chart, unit) : '') +
      '<div style="font-size:8px;letter-spacing:1px;color:var(--t2);font-weight:600;margin:6px 0 2px">DAYS AHEAD</div>' + days +
      '<div style="font-size:7px;color:var(--t3);margin-top:6px;border-top:1px solid var(--bdr);padding-top:4px">Source: ' + src + (rs ? ' · next 2 hours: NOAA HRRR model' : '') + '</div>';
    if (W.msg) W.msg('sy', html);
    toast('var(--gn)', 'Forecast loaded: ' + esc(head));
    logInfo('Weather forecast: ' + head);
  }

  W.BDOCWx = { radar: radar, lightning: lightning, wind: wind, aqi: aqi, cone: cone, forecast: forecast, _pure: pure, _future: futureCache };
})();
