// Standalone mini globe for embed.html: four preset views, made to sit in an <iframe> on other sites.
// Map only. It loads no feeds, stores nothing in the visitor's browser and never signs anyone in.
// The basemap is the no-key plan from js/bdoc-basemap.js (NASA + USGS + Natural Earth), so frames on
// other sites never spend BDOC's Esri tile quota.
//
// URL: /embed.html?view=global|ukraine|taiwan|hormuz
//
// The pure helpers run under plain Node for tests/embed-page.test.js.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.BDOCEmbed = api; api.boot(root); }
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const CDN_FALLBACK = 'https://cdn.jsdelivr.net/npm/cesium@1.146.0/Build/Cesium/';
  const JS_SRI = 'sha384-1lWK5deN/B+lLaUw4lk6xKp/L19ii/98SZLk6K8YthDskgvc+GbdixLzbCnSS2Wn';
  const CSS_SRI = 'sha384-ghEeMdcWWzRv/BPeUcX835vcKDGrxvROXisl/Btpv3GeekBUXTSPVcFJpI1Tcrgp';

  // Camera straight down over a point; height in metres.
  const PRESETS = {
    global: { lon: 30, lat: 25, height: 22000000 },
    ukraine: { lon: 31.4, lat: 48.6, height: 2300000 },
    taiwan: { lon: 120.2, lat: 24.2, height: 1300000 },
    hormuz: { lon: 56.4, lat: 26.4, height: 750000 }
  };

  function pickView(search) {
    let v = '';
    try { v = String(new URLSearchParams(search || '').get('view') || '').toLowerCase(); } catch (_) {}
    return Object.prototype.hasOwnProperty.call(PRESETS, v) ? v : 'global';
  }

  // Opens the full app on the same view, using the deep-link hash that js/deeplink.js reads.
  function appUrl(view) {
    const p = PRESETS[view] || PRESETS.global;
    return '/?utm_source=embed&utm_medium=iframe&utm_campaign=' + (PRESETS[view] ? view : 'global') +
      '#v=1&c=' + p.lon.toFixed(3) + ',' + p.lat.toFixed(3) + ',' + p.height + '&h=0,-90';
  }

  function boot(win) {
    const doc = win.document;
    const msg = doc.getElementById('msg');
    const say = text => { msg.textContent = text; msg.hidden = !text; };
    let current = pickView(win.location.search);
    let viewer = null;

    function mark(view) {
      current = view;
      for (const b of doc.querySelectorAll('#presets button')) b.setAttribute('aria-pressed', String(b.dataset.view === view));
      doc.getElementById('openApp').href = appUrl(view);
    }

    function go(view, animate) {
      mark(view);
      if (!viewer) return;
      const C = win.Cesium, p = PRESETS[view];
      const still = win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const dest = { destination: C.Cartesian3.fromDegrees(p.lon, p.lat, p.height) };
      if (animate && !still) viewer.camera.flyTo(Object.assign({ duration: 1.4 }, dest));
      else viewer.camera.setView(dest);
      viewer.scene.requestRender();
    }

    function start() {
      if (viewer || !win.Cesium || !win.BDOCBasemap) return;
      const C = win.Cesium, BM = win.BDOCBasemap;
      try {
        C.Ion.defaultAccessToken = '';
        viewer = new C.Viewer('globe', {
          animation: false, baseLayerPicker: false, fullscreenButton: false, vrButton: false, geocoder: false,
          homeButton: false, infoBox: false, sceneModePicker: false, selectionIndicator: false, timeline: false,
          navigationHelpButton: false, requestRenderMode: true, maximumRenderTimeChange: Infinity,
          baseLayer: new C.ImageryLayer(new C.UrlTemplateImageryProvider({ url: BM.GIBS_BMNG, maximumLevel: 8 }))
        });
        BM.setCredit(C, viewer, 'base', BM.CREDIT.nasa);
        BM.createBorders(C, viewer).useSource(null)
          .then(() => viewer.scene.requestRender())
          .catch(e => console.warn('[BDOC embed] borders', e));
        say('');
        go(current, false);
      } catch (e) {
        viewer = null;
        console.warn('[BDOC embed] globe', e);
        say('This browser cannot draw the 3D globe');
      }
    }

    // A dead cdnjs must not leave an empty frame: same pinned build from jsDelivr.
    function fallback() {
      if (win.__bdocEmbedFb) return;
      win.__bdocEmbedFb = true;
      const l = doc.createElement('link');
      l.rel = 'stylesheet'; l.href = CDN_FALLBACK + 'Widgets/widgets.css'; l.integrity = CSS_SRI; l.crossOrigin = 'anonymous';
      doc.head.appendChild(l);
      const s = doc.createElement('script');
      s.src = CDN_FALLBACK + 'Cesium.js'; s.integrity = JS_SRI; s.crossOrigin = 'anonymous';
      s.onload = start;
      s.onerror = () => say('The map engine did not load');
      doc.head.appendChild(s);
    }

    doc.getElementById('presets').addEventListener('click', ev => {
      const b = ev.target.closest('button[data-view]');
      if (b) go(b.dataset.view, true);
    });
    mark(current);
    // Deferred scripts run in order, so Cesium has either arrived or failed by now.
    if (win.Cesium) start(); else fallback();
  }

  return { PRESETS, pickView, appUrl, boot, JS_SRI, CSS_SRI };
});
