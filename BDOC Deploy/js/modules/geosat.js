// ============================================================
// BDOC P222 MODULE: geosat.js — live geostationary satellite loop
// ============================================================
// Replaces the single SSEC RealEarth picture behind "Cloud Cover (IR Sat)". Three views:
//   global  GOES-East, GOES-West and Himawari every 10 min from NASA GIBS tiles, plus
//           Meteosat (0°) on the hour from EUMETSAT. Each satellite fills the strip of the
//           globe it sees most squarely, so the seams sit half way between them.
//   us      GOES-East + GOES-West CONUS every 5 min, built by tools/wx/wx_worker.py from
//           NOAA's AWS buckets (proxy-wx manifest/frame). Fresher than GIBS by ~25 min.
//   storm   the two GOES-East 1-minute mesoscale sectors NOAA points at active weather.
// Also two Meteosat overlays other toggles use: LI lightning flash area (Europe, Africa,
// Atlantic, where GOES GLM does not see) and FCI fire radiative power.
// Times and terms live server side in netlify/functions/_lib/geosat.js.
// Pure helpers are on BDOCGeo._pure for tests/release-p222.test.js.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
(function () {
  'use strict';
  var W = typeof window !== 'undefined' ? window : globalThis;
  var FN = '/.netlify/functions/';
  var LAT = 81.3;                 // past this the IR picture is all limb
  var CONUS = [-127, 21, -65, 51];
  var STEPS = { global: 9, us: 13, storm: 30 };
  var MAX_GAP = { global: 20 * 60e3, meteo: 70 * 60e3, us: 6 * 60e3, storm: 2.5 * 60e3 };
  var REFRESH_MS = 5 * 60e3;

  // ── pure helpers ─────────────────────────────────────────────────────────
  var ms = function (s) { return typeof s === 'number' ? s : Date.parse(s); };

  // newest entry of an ascending time list at or before t, if no older than maxGap
  function pickAt(times, t, maxGap) {
    var best = null;
    for (var i = 0; i < (times || []).length; i++) {
      var v = ms(times[i]);
      if (v <= t) best = times[i]; else break;
    }
    if (best == null || t - ms(best) > maxGap) return null;
    return best;
  }

  // last n distinct times out of several ascending lists, as ms, ascending
  function unionTail(lists, n) {
    var seen = Object.create(null), all = [];
    lists.forEach(function (l) {
      (l || []).forEach(function (s) { var v = ms(s); if (Number.isFinite(v) && !seen[v]) { seen[v] = 1; all.push(v); } });
    });
    all.sort(function (a, b) { return a - b; });
    return all.slice(-n);
  }

  // [w, e] a satellite draws between. With Meteosat on, GOES-East and Himawari stop at
  // the Meteosat seams; without it they spread to the edge of their own disks.
  function strip(info, withMeteo) {
    return withMeteo ? info.strip : (info.alone || info.strip);
  }

  // geotimes answer -> [{t, parts:[{key, kind, id, time, rect}]}] for the global view
  function globalPlan(gt, n, withMeteo) {
    var sats = (gt && gt.sats) || {};
    var names = Object.keys(sats).filter(function (k) { return sats[k] && sats[k].times && sats[k].times.length; });
    var steps = unionTail(names.map(function (k) { return sats[k].times; }), n);
    var met = withMeteo && gt.eumet && gt.eumet['meteosat-ir'] ? gt.eumet['meteosat-ir'] : null;
    return steps.map(function (t) {
      var parts = [];
      names.forEach(function (k) {
        var at = pickAt(sats[k].times, t, MAX_GAP.global);
        if (!at) return;
        var s = strip(sats[k], !!met);
        parts.push({ key: k + '@' + at, kind: 'gibs', id: k, time: at, rect: [s[0], -LAT, s[1], LAT] });
      });
      if (met) {
        var mt = pickAt(met.times, t, MAX_GAP.meteo);
        if (mt) parts.push({ key: 'meteosat-ir@' + mt, kind: 'eumet', id: 'meteosat-ir', time: mt, rect: [-37.6, -70, 70.35, 70] });
      }
      return { t: t, parts: parts };
    }).filter(function (f) { return f.parts.length; });
  }

  // worker manifests {layer: manifest} -> plan; frames carry their own bounds
  function framePlan(manifests, n, gap, clip) {
    var lists = {}, names = [];
    Object.keys(manifests || {}).forEach(function (k) {
      var m = manifests[k];
      if (!m || !m.ok || !Array.isArray(m.frames) || !m.frames.length) return;
      lists[k] = m.frames.slice().sort(function (a, b) { return a.valid - b.valid; });
      names.push(k);
    });
    var steps = unionTail(names.map(function (k) { return lists[k].map(function (f) { return f.valid * 1000; }); }), n);
    return steps.map(function (t) {
      var parts = [];
      names.forEach(function (k) {
        var times = lists[k].map(function (f) { return f.valid * 1000; });
        var at = pickAt(times, t, gap);
        if (at == null) return;
        var f = lists[k][times.indexOf(at)];
        var b = f.bounds.slice();
        if (clip && clip[k]) { b[0] = Math.max(b[0], clip[k][0]); b[2] = Math.min(b[2], clip[k][1]); }
        if (b[0] < b[2]) parts.push({ key: k + '@' + f.id, kind: 'frame', id: k, frame: f.id, time: at, rect: b, box: f.bounds });
      });
      return { t: t, parts: parts };
    }).filter(function (f) { return f.parts.length; });
  }
  var US_CLIP = { 'goes19-conus': [-106.1, 180], 'goes18-conus': [-180, -106.1] };

  function ageText(t, now) {
    var m = Math.max(0, Math.round((now - t) / 60e3));
    return m < 90 ? m + ' min old' : (Math.round(m / 6) / 10) + ' h old';
  }
  function inBox(lon, lat, b) { return lon >= b[0] && lon <= b[2] && lat >= b[1] && lat <= b[3]; }

  // auto: the 5-minute US loop when the camera looks at the lower 48 and the worker is current
  function chooseMode(lon, lat, usManifest) {
    if (lon == null || !inBox(lon, lat, CONUS)) return 'global';
    return usManifest && usManifest.ok && !usManifest._stale && (usManifest.frames || []).length >= 3 ? 'us' : 'global';
  }

  var pure = { pickAt: pickAt, unionTail: unionTail, strip: strip, globalPlan: globalPlan, framePlan: framePlan,
    ageText: ageText, chooseMode: chooseMode, US_CLIP: US_CLIP, STEPS: STEPS, MAX_GAP: MAX_GAP };

  // ── browser side ─────────────────────────────────────────────────────────
  var C = function () { return W.Cesium; };
  var viewer = function () { return W.V; };
  var esc = function (s) { return W.esc ? W.esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var toast = function (c, t) { try { if (W.af) W.af(c, t); } catch (_) { } };
  var logInfo = function (t) { try { if (W.EventLog) W.EventLog.add('info', t); } catch (_) { } };
  var clock = function (t) { return new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };

  async function getJson(url) {
    var r = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (!r.ok) { var e = new Error(url.split('?')[0].split('/').pop() + ' ' + r.status); e.status = r.status; throw e; }
    return r.json();
  }
  // our pictures sit behind the paywall; Cesium's loader sends no token, so fetch here
  async function blobUrl(url) {
    var r = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) { var e = new Error('picture ' + r.status); e.status = r.status; throw e; }
    return URL.createObjectURL(await r.blob());
  }
  function camLonLat() {
    try {
      var V = viewer(), Cs = C();
      var c = V.camera.positionCartographic;
      return [Cs.Math.toDegrees(c.longitude), Cs.Math.toDegrees(c.latitude)];
    } catch (_) { return [null, null]; }
  }
  function addLayer(prov, rect) {
    var Cs = C(), V = viewer();
    var layer = new Cs.ImageryLayer(prov, { rectangle: Cs.Rectangle.fromDegrees(rect[0], rect[1], rect[2], rect[3]), alpha: 0 });
    layer._isBDOCWeather = true;
    // p244 CLOUD-VEIL TAME: the IR cloud sectors compositing at face value turned the
    // whole hemisphere into pale sheets (user: "two panels with a seam at -106" —
    // GOES-W/E rects at 0.7 alpha). Lift gamma so only the COLD bright cores (real
    // high clouds) punch through, desaturate the blue-gray cast. Wash ↓ ~40%.
    try { layer.gamma = 1.3; layer.saturation = 0.85; } catch (_) {}
    V.imageryLayers.add(layer);
    return layer;
  }

  var sat = {
    mode: 'auto', shown: 'global', plan: [], layers: Object.create(null), urls: [], current: -1, active: false,
    opacity: 0.5, playing: false, speed: 1, timer: null, refresh: null, gt: null, note: '',

    _gen: 0, _busy: null,
    // one load at a time: a mode click during a load waits for it, then replaces it
    load(mode) {
      var self = this;
      var p = (this._busy || Promise.resolve()).catch(function () { }).then(function () { return self._load(mode); });
      this._busy = p;
      return p;
    },
    async _load(mode) {
      if (!viewer() || !C()) throw new Error('globe not ready');
      if (mode) this.mode = mode;
      var keepPlaying = this.playing || this.current < 0;
      this.clear();
      var gen = ++this._gen;
      this.active = true; this.note = '';
      var want = this.mode, us = null;
      if (want === 'auto' || want === 'us') {
        us = await getJson(FN + 'proxy-wx?what=manifest&layer=goes19-conus').catch(function () { return null; });
        if (want === 'auto') { var ll = camLonLat(); want = chooseMode(ll[0], ll[1], us); }
      }
      if (want === 'us') await this._frames({ 'goes19-conus': us, 'goes18-conus': await getJson(FN + 'proxy-wx?what=manifest&layer=goes18-conus').catch(function () { return null; }) }, STEPS.us, MAX_GAP.us, US_CLIP, 'us');
      else if (want === 'storm') await this._frames({
        'goes19-meso1': await getJson(FN + 'proxy-wx?what=manifest&layer=goes19-meso1').catch(function () { return null; }),
        'goes19-meso2': await getJson(FN + 'proxy-wx?what=manifest&layer=goes19-meso2').catch(function () { return null; })
      }, STEPS.storm, MAX_GAP.storm, null, 'storm');
      if (!this.plan.length) { if (want !== 'global') this.note = (want === 'us' ? 'US 5-minute loop' : 'storm sectors') + ' not available, showing the global loop'; await this._global(); }
      if (gen !== this._gen) { this.clear(); return { cancelled: true }; }   // switched off meanwhile
      if (!this.plan.length) throw new Error('no satellite frames');
      this.bar();
      this.show(this.plan.length - 1);
      if (keepPlaying) this.play();
      var self = this;
      this.refresh = setTimeout(function () { self.refresh = null; if (self.active) self.load().catch(function (e) { console.warn('[geosat] refresh', e); }); }, REFRESH_MS);
      return { mode: this.shown, frames: this.plan.length, newest: this.plan[this.plan.length - 1].t, note: this.note };
    },

    async _global() {
      var gt = this.gt = await getJson(FN + 'proxy-wx?what=geotimes');
      // Meteosat comes through our function as one picture per hour; GIBS tiles load direct
      var plan = globalPlan(gt, STEPS.global, true);
      var self = this, Cs = C();
      var metFail = false;
      for (var i = 0; i < plan.length; i++) {
        for (var j = 0; j < plan[i].parts.length; j++) {
          var p = plan[i].parts[j];
          if (this.layers[p.key]) continue;
          if (p.kind === 'gibs') {
            var info = gt.sats[p.id];
            var prov = new Cs.UrlTemplateImageryProvider({ url: info.tiles.replace('{time}', p.time), maximumLevel: info.maxZoom || 6, credit: info.credit });
            prov.errorEvent.addEventListener(function () { });   // a missing edge tile is not news
            this.layers[p.key] = addLayer(prov, p.rect);
          } else if (!metFail) {
            try {
              var u = await blobUrl(FN + 'proxy-wx?what=eumet&product=meteosat-ir&t=' + encodeURIComponent(p.time));
              self.urls.push(u);
              var b = gt.eumet['meteosat-ir'].box;
              var sp = await Cs.SingleTileImageryProvider.fromUrl(u, { rectangle: Cs.Rectangle.fromDegrees(b[0], b[1], b[2], b[3]), credit: gt.eumet['meteosat-ir'].credit });
              this.layers[p.key] = addLayer(sp, p.rect);
            } catch (e) { metFail = true; console.warn('[geosat] Meteosat', e); }
          }
        }
      }
      // without Meteosat the neighbours spread back over Europe and Africa
      if (metFail) { this.clear(); plan = globalPlan(gt, STEPS.global, false); return this._gibsOnly(plan, gt); }
      this.plan = plan.map(function (f) { return { t: f.t, keys: f.parts.map(function (p) { return p.key; }).filter(function (k) { return self.layers[k]; }) }; });
      this.shown = 'global';
    },
    _gibsOnly(plan, gt) {
      var Cs = C(), self = this;
      plan.forEach(function (f) {
        f.parts.forEach(function (p) {
          if (p.kind !== 'gibs' || self.layers[p.key]) return;
          var info = gt.sats[p.id];
          var prov = new Cs.UrlTemplateImageryProvider({ url: info.tiles.replace('{time}', p.time), maximumLevel: info.maxZoom || 6, credit: info.credit });
          prov.errorEvent.addEventListener(function () { });
          self.layers[p.key] = addLayer(prov, p.rect);
        });
      });
      this.plan = plan.map(function (f) { return { t: f.t, keys: f.parts.filter(function (p) { return p.kind === 'gibs'; }).map(function (p) { return p.key; }) }; })
        .filter(function (f) { return f.keys.length; });
      this.shown = 'global';
      this.note = (this.note ? this.note + '; ' : '') + 'Meteosat unavailable';
    },

    async _frames(manifests, n, gap, clip, name) {
      var plan = framePlan(manifests, n, gap, clip);
      var Cs = C(), self = this;
      var jobs = [];
      plan.forEach(function (f) {
        f.parts.forEach(function (p) {
          if (self.layers[p.key] !== undefined) return;
          self.layers[p.key] = null;
          jobs.push((async function () {
            var u = await blobUrl(FN + 'proxy-wx?what=frame&layer=' + encodeURIComponent(p.id) + '&id=' + encodeURIComponent(p.frame));
            self.urls.push(u);
            var sp = await Cs.SingleTileImageryProvider.fromUrl(u, { rectangle: Cs.Rectangle.fromDegrees(p.box[0], p.box[1], p.box[2], p.box[3]), credit: 'NOAA GOES ABI band 13' });
            self.layers[p.key] = addLayer(sp, p.rect);
          })().catch(function (e) { delete self.layers[p.key]; console.warn('[geosat] frame', p.key, e); }));
        });
      });
      await Promise.all(jobs);
      this.plan = plan.map(function (f) { return { t: f.t, keys: f.parts.map(function (p) { return p.key; }).filter(function (k) { return self.layers[k]; }) }; })
        .filter(function (f) { return f.keys.length; });
      if (this.plan.length < 2) { this.clear(); return; }
      this.shown = name;
    },

    show(i) {
      if (i < 0 || i >= this.plan.length) return;
      var on = Object.create(null);
      this.plan[i].keys.forEach(function (k) { on[k] = 1; });
      for (var k in this.layers) if (this.layers[k]) this.layers[k].alpha = on[k] ? this.opacity : 0;
      this.current = i;
      this.label();
    },
    play() {
      if (this.plan.length < 2) return;
      this.stop(); this.playing = true;
      var self = this;
      var tick = function () {
        var next = self.current + 1 >= self.plan.length ? 0 : self.current + 1;
        self.show(next);
        self.timer = setTimeout(tick, (next === self.plan.length - 1 ? 2200 : 550) / self.speed);
      };
      this.timer = setTimeout(tick, 400);
      this.label();
    },
    stop() { this.playing = false; if (this.timer) { clearTimeout(this.timer); this.timer = null; } this.label(); },
    toggle() { if (this.playing) this.stop(); else this.play(); },
    setOpacity(v) { this.opacity = Math.max(0.15, Math.min(1, v)); this.show(this.current); },

    clear() {
      this.stop();
      var V = viewer();
      for (var k in this.layers) { var l = this.layers[k]; if (l && V) try { V.imageryLayers.remove(l); } catch (_) { } }
      this.layers = Object.create(null);
      this.urls.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (_) { } });
      this.urls = []; this.plan = []; this.current = -1;
    },
    destroy() {
      if (this.refresh) { clearTimeout(this.refresh); this.refresh = null; }
      this.active = false; this._gen++;
      this.clear(); this.note = ''; this.mode = 'auto';
      var b = document.getElementById('satBar'); if (b) b.style.display = 'none';
    },

    // small control strip above the radar playbar
    bar() {
      if (typeof document === 'undefined') return;
      var b = document.getElementById('satBar');
      if (!b) {
        b = document.createElement('div');
        b.id = 'satBar';
        b.style.cssText = 'position:fixed;bottom:156px;left:50%;transform:translateX(-50%);z-index:91;background:rgba(9,13,22,0.94);border:1px solid rgba(91,164,207,0.28);border-radius:5px;padding:6px 10px;font-family:var(--m);font-size:9px;color:#9fb3c8;user-select:none;min-width:340px;max-width:92vw';
        b.innerHTML = '<div style="display:flex;align-items:center;gap:7px">' +
          '<button data-sb="play" style="background:none;border:1px solid rgba(91,164,207,0.35);color:#5BA4CF;font-family:var(--m);font-size:10px;padding:1px 8px;border-radius:3px;cursor:pointer;min-width:30px"></button>' +
          '<span data-sb="time" style="color:#cfe3f3;font-weight:600;min-width:118px"></span>' +
          '<input data-sb="seek" type="range" min="0" value="0" style="flex:1;accent-color:#5BA4CF;height:3px;cursor:pointer">' +
          '<input data-sb="op" type="range" min="15" max="100" title="opacity" style="width:52px;accent-color:#5BA4CF;height:3px">' +
          '</div><div style="display:flex;gap:4px;margin-top:5px;align-items:center">' +
          ['auto:AUTO', 'global:GLOBAL 10-MIN', 'us:US 5-MIN', 'storm:STORM 1-MIN'].map(function (s) {
            var p = s.split(':');
            return '<button data-sb="mode" data-m="' + p[0] + '" style="background:none;border:1px solid #1e2436;color:#8b949e;font-family:var(--m);font-size:7px;letter-spacing:.5px;padding:1px 5px;border-radius:2px;cursor:pointer">' + p[1] + '</button>';
          }).join('') + '<span data-sb="src" style="margin-left:auto;font-size:7px;color:#5f6b7a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:46%"></span></div>';
        document.body.appendChild(b);
        var self = this;
        b.querySelector('[data-sb="play"]').onclick = function () { self.toggle(); };
        b.querySelector('[data-sb="seek"]').oninput = function () { self.stop(); self.show(+this.value); };
        b.querySelector('[data-sb="op"]').oninput = function () { self.setOpacity(this.value / 100); };
        Array.prototype.forEach.call(b.querySelectorAll('[data-sb="mode"]'), function (el) {
          el.onclick = function () {
            var m = el.getAttribute('data-m');
            self.load(m).then(function (r) { if (!r.cancelled) announce(r); }).catch(function (e) { toast('var(--yl)', 'Satellite: ' + esc(e.message)); });
          };
        });
      }
      b.style.display = 'block';
      var seek = b.querySelector('[data-sb="seek"]');
      seek.max = Math.max(0, this.plan.length - 1);
      b.querySelector('[data-sb="op"]').value = Math.round(this.opacity * 100);
      var mode = this.mode;
      Array.prototype.forEach.call(b.querySelectorAll('[data-sb="mode"]'), function (el) {
        var on = el.getAttribute('data-m') === mode;
        el.style.color = on ? '#5BA4CF' : '#8b949e';
        el.style.borderColor = on ? 'rgba(91,164,207,0.45)' : '#1e2436';
      });
      b.querySelector('[data-sb="src"]').textContent = sourceLine(this.shown);
    },
    label() {
      if (typeof document === 'undefined') return;
      var b = document.getElementById('satBar');
      if (!b) return;
      var f = this.plan[this.current];
      b.querySelector('[data-sb="play"]').innerHTML = this.playing ? '&#10074;&#10074;' : '&#9654;';
      if (f) {
        b.querySelector('[data-sb="time"]').textContent = clock(f.t) + ' · ' + ageText(f.t, Date.now());
        b.querySelector('[data-sb="seek"]').value = this.current;
      }
    }
  };

  function sourceLine(mode) {
    if (mode === 'us') return 'NOAA GOES-19/18 band 13 · every 5 min';
    if (mode === 'storm') return 'NOAA GOES-19 mesoscale sectors · every 1 min';
    return 'NOAA GOES-19/18 · JMA Himawari via NASA GIBS · Contains modified EUMETSAT Meteosat data';
  }
  function announce(r) {
    var what = r.mode === 'us' ? 'GOES East + West over the US every 5 minutes' : r.mode === 'storm' ? 'GOES-East 1-minute storm sectors' :
      'GOES East + West and Himawari every 10 minutes, Meteosat hourly';
    var msg = 'Satellite: ' + what + ', newest frame ' + ageText(r.newest, Date.now()) + (r.note ? ' (' + r.note + ')' : '');
    toast('var(--bl)', esc(msg));
    logInfo(msg);
  }

  // ── Meteosat overlays for other toggles ──────────────────────────────────
  // one picture, the newest offered, refreshed every 10 minutes
  function overlay(product, rect) {
    return {
      layer: null, url: null, timer: null, gen: 0,
      async load() {
        var g = ++this.gen;
        var gt = await getJson(FN + 'proxy-wx?what=geotimes');
        var e = gt.eumet && gt.eumet[product];
        if (!e || !e.times.length) return false;
        var t = e.times[e.times.length - 1];
        var u = await blobUrl(FN + 'proxy-wx?what=eumet&product=' + product + '&t=' + encodeURIComponent(t));
        var Cs = C();
        var sp = await Cs.SingleTileImageryProvider.fromUrl(u, { rectangle: Cs.Rectangle.fromDegrees(e.box[0], e.box[1], e.box[2], e.box[3]), credit: e.credit });
        if (g !== this.gen) { URL.revokeObjectURL(u); return false; }   // switched off meanwhile
        this.drop();
        this.url = u;
        this.layer = addLayer(sp, rect || e.box);
        // p244 CLOUD-VEIL TAME: Meteosat single-picture wore 0.9 — halve it and tame
        // like the GIBS sectors (gamma lifts ground grays away, keeps cold cores).
        this.layer.alpha = 0.55;
        try { this.layer.gamma = 1.3; this.layer.saturation = 0.85; } catch (_) {}
        var self = this;
        this.timer = setTimeout(function () { self.timer = null; self.load().catch(function () { }); }, 10 * 60e3);
        return { t: t, label: e.label };
      },
      drop() {
        if (this.layer && viewer()) try { viewer().imageryLayers.remove(this.layer); } catch (_) { }
        if (this.url) try { URL.revokeObjectURL(this.url); } catch (_) { }
        this.layer = null; this.url = null;
      },
      destroy() { this.gen++; if (this.timer) { clearTimeout(this.timer); this.timer = null; } this.drop(); }
    };
  }
  // GLM covers the Americas to about 16°W; Meteosat LI fills from there east
  var li = overlay('meteosat-lightning', [-16, -70, 70, 70]);
  var frp = overlay('meteosat-fire');

  W.BDOCGeo = { sat: sat, li: li, frp: frp, announce: announce, _pure: pure };
})();
