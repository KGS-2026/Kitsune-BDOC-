// ============================================================
// bdoc-lite.js — the phone view (p216).
// Replaces the old "BDOC is built for desktop" screen with something a phone can use:
//   - SHOW MY COUNTY: the phone's location goes once to /.netlify/functions/county-brief
//     (free, no key, U.S. government data) and the brief is drawn here, compact.
//     Nothing about the location is stored by this script.
//   - Launch notes: an email form (Netlify Forms, name bdoc-updates, source "phone").
//     Same fields as /pricing and /vets (js/front-door.js).
//   - NWS ALERTS counter (api.weather.gov, CORS-open) in place of MIL AIRCRAFT, which
//     reads "—" for every guest since p212 put proxy-adsb behind the paywall.
// Every upstream string is escaped before it reaches innerHTML (renderBrief is pure and
// tested in tests/release-p216.test.js).
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
(function () {
  'use strict';
  const BRIEF_URL = '/.netlify/functions/county-brief';
  const LEVEL = {
    SEVERE: { color: '#DA3633', note: 'Act now: a severe hazard is in or near the county.' },
    ELEVATED: { color: '#E8B339', note: 'Watch closely: something is building.' },
    NORMAL: { color: '#3FB950', note: 'Nothing active in the feeds BDOC checks.' }
  };
  // Same words as SOURCE_NAMES in js/modules/county-brief.js and netlify/functions/_lib/county-brief.js.
  const SOURCE_NAMES = {
    nws_alerts: 'NWS warnings', nwps_gauges: 'river gauges', nhc_storms: 'NHC storms', nasa_firms: 'NASA fire detections',
    usgs_quakes: 'USGS earthquakes', fema_shelters: 'FEMA shelters', nws_forecast: 'NWS forecast'
  };
  const SEV_COLOR = { Extreme: '#B37FEB', Severe: '#DA3633', Moderate: '#E8B339', Minor: '#58A6FF', Unknown: '#8b949e' };
  const MAX_ALERTS = 5;

  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hhmm = (iso) => { const t = Date.parse(iso); return Number.isFinite(t) ? new Date(t).toISOString().slice(11, 16) + 'Z' : ''; };
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : (many || one + 's'));
  const safeColor = (c) => (/^#[0-9A-Fa-f]{6}$/.test(c) ? c : '#8b949e');

  // Pure: brief object in, HTML string out. No DOM, no globals, so it runs in a test.
  function renderBrief(b) {
    if (!b || !b.county) return '<div class="lt-err">No brief came back. Try again in a minute.</div>';
    const c = b.county;
    const lvKey = b.level && LEVEL[b.level.level] ? b.level.level : 'NORMAL';
    const lv = LEVEL[lvKey];
    const reasons = (b.level && Array.isArray(b.level.reasons)) ? b.level.reasons : [];
    const src = b.sources || {};
    const ok = (k) => src[k] === 'ok';
    const failed = Object.keys(src).filter((k) => src[k] !== 'ok').map((k) => SOURCE_NAMES[k] || k);
    const note = failed.length && lvKey === 'NORMAL' ? 'Nothing active in the feeds that answered.' : lv.note;

    const line = (label, srcKey, text) => '<div class="lt-ln"><span>' + esc(label) + '</span><b>' +
      (ok(srcKey) ? esc(text) : '<i>not checked</i>') + '</b></div>';

    const alerts = Array.isArray(b.alerts) ? b.alerts : [];
    let warn;
    if (!ok('nws_alerts')) warn = '<div class="lt-dim">NWS warnings not checked. Refresh in a minute.</div>';
    else if (!alerts.length) warn = '<div class="lt-dim">No NWS warnings, watches or advisories in effect.</div>';
    else {
      warn = alerts.slice(0, MAX_ALERTS).map((a) => '<div class="lt-al" style="border-left-color:' + safeColor(SEV_COLOR[a.severity] || '#8b949e') + '">' +
        esc(a.event) + (a.ends ? ' <span class="lt-dim">until ' + esc(hhmm(a.ends)) + '</span>' : '') + '</div>').join('') +
        (alerts.length > MAX_ALERTS ? '<div class="lt-dim">+' + esc(alerts.length - MAX_ALERTS) + ' more on the full globe</div>' : '');
    }

    const fc = ok('nws_forecast') && Array.isArray(b.forecast) && b.forecast.length
      ? b.forecast.slice(0, 2).map((f) => '<div class="lt-ln"><span>' + esc(f.name) + '</span><b>' + esc(f.short) +
          (f.temp !== null && f.temp !== undefined ? ', ' + esc(f.temp) + '°' + esc(f.unit) : '') + '</b></div>').join('')
      : '';

    const g = b.gauges;
    const fires = b.fires;
    const quakes = Array.isArray(b.quakes) ? b.quakes : [];
    const shelters = Array.isArray(b.shelters) ? b.shelters : [];
    const storms = Array.isArray(b.storms) ? b.storms : [];

    return '<div class="lt-hd"><div class="lt-cty">' + esc(c.name) + ', ' + esc(c.state) + '</div>' +
      '<div class="lt-dim">as of ' + esc(hhmm(b.asOf)) + '</div></div>' +
      '<div class="lt-lv" style="border-color:' + lv.color + ';background:' + lv.color + '1f">' +
        '<div class="lt-lvk" style="color:' + lv.color + '">' + esc(lvKey) + '</div>' +
        '<div>' + esc(note) + '</div>' +
        (reasons.length ? '<ul>' + reasons.slice(0, 4).map((r) => '<li>' + esc(r) + '</li>').join('') + '</ul>' : '') +
        (failed.length ? '<div class="lt-warn">Not checked: ' + esc(failed.join(', ')) + (lvKey !== 'SEVERE' ? '. The level may be higher.' : '.') + '</div>' : '') +
      '</div>' +
      '<div class="lt-sec">WARNINGS · NWS</div>' + warn +
      (fc ? '<div class="lt-sec">FORECAST · NWS</div>' + fc : '') +
      '<div class="lt-sec">LAST 24 HOURS</div>' +
      line('Fires (NASA)', 'nasa_firms', fires && fires.count ? plural(fires.count, 'detection') : 'none') +
      line('Quakes M2.5+', 'usgs_quakes', quakes.length ? plural(quakes.length, 'quake') + ', largest M' + Math.max.apply(null, quakes.map((q) => Number(q.mag) || 0)) : 'none') +
      line('Rivers (NOAA)', 'nwps_gauges', g && Array.isArray(g.flooding) && g.flooding.length ? plural(g.flooding.length, 'gauge') + ' at action stage or above' : 'none at action stage') +
      line('Storms (NHC)', 'nhc_storms', storms.length ? plural(storms.length, 'storm') + ' within 1,500 km' : 'none within 1,500 km') +
      line('Open shelters (FEMA)', 'fema_shelters', shelters.length ? String(shelters.length) : 'none') +
      '<div class="lt-src">U.S. government data: NWS, NOAA, NHC, NASA, USGS, FEMA, Census. Verify before acting. ' +
      'Watch zones with alerts, the map and the printable SITREP are on the full globe.</div>';
  }

  function brief() { return document.getElementById('liteBrief'); }
  function show(html) { const el = brief(); if (!el) return; el.hidden = false; el.innerHTML = html; }
  const msgHtml = (text, cls) => '<div class="' + (cls || 'lt-dim') + '">' + esc(text) + '</div>';

  let busy = false;
  function showCounty() {
    if (busy) return;
    const btn = document.getElementById('liteCountyBtn');
    if (!('geolocation' in navigator)) { show(msgHtml('This browser has no location. Open BDOC on a computer to pick any county.', 'lt-err')); return; }
    busy = true;
    if (btn) btn.disabled = true;
    show(msgHtml('Finding your county…'));
    const done = () => { busy = false; if (btn) { btn.disabled = false; btn.textContent = 'REFRESH MY COUNTY'; } };
    navigator.geolocation.getCurrentPosition(async (pos) => {
      const lat = Math.round(pos.coords.latitude * 1000) / 1000, lon = Math.round(pos.coords.longitude * 1000) / 1000;
      show(msgHtml('Checking NWS, NOAA, NASA, USGS and FEMA for your county…'));
      try {
        const r = await fetch(BRIEF_URL + '?lat=' + lat + '&lon=' + lon, { signal: AbortSignal.timeout(20000) });
        let data = null; try { data = await r.json(); } catch (_) {}
        if (r.status === 404) show(msgHtml('No U.S. county here. The phone brief covers the 50 states, DC and territories.', 'lt-err'));
        else if (!r.ok || !data) show(msgHtml('County lookup is unavailable right now. Try again in a minute.', 'lt-err'));
        else {
          show(renderBrief(data));
          try { if (typeof plausible === 'function') plausible('Phone County Brief', { props: { level: (data.level && data.level.level) || 'unknown' } }); } catch (_) {}
        }
      } catch (_) {
        show(msgHtml('County lookup is unavailable right now. Try again in a minute.', 'lt-err'));
      }
      done();
    }, (err) => {
      show(msgHtml(err && err.code === 1
        ? 'Location is off for this site. Turn it on in your browser settings and tap again, or open BDOC on a computer to pick any county.'
        : "Couldn't get your location. Step outside or near a window and tap again.", 'lt-err'));
      done();
    }, { enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 });
  }

  const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/;
  async function submitJoin(ev) {
    ev.preventDefault();
    const form = ev.target;
    const out = document.getElementById('liteJoinMsg');
    const say = (t, good) => { if (out) { out.textContent = t; out.className = 'lt-msg ' + (good ? 'ok' : 'bad'); } };
    const email = String(form.email.value || '').trim();
    if (!EMAIL.test(email) || email.length > 254) { say('Check the email address and try again.', false); return; }
    if (form['bot-field'] && form['bot-field'].value) return;
    const btn = form.querySelector('button');
    if (btn) btn.disabled = true;
    try {
      const body = new URLSearchParams(new FormData(form)).toString();
      const r = await fetch('/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
      if (!r.ok) throw new Error(String(r.status));
      form.reset();
      say("You're on the list. Thanks.", true);
      try { if (typeof plausible === 'function') plausible('Launch Notes Signup', { props: { source: 'phone' } }); } catch (_) {}
    } catch (_) {
      say("That didn't go through. Try again in a minute.", false);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function nwsCount() {
    const el = document.getElementById('mob-nws');
    if (!el) return;
    fetch('https://api.weather.gov/alerts/active/count', { headers: { Accept: 'application/geo+json' }, signal: AbortSignal.timeout(15000) })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => { const n = Number(d && d.total); el.textContent = Number.isFinite(n) && n > 0 ? n.toLocaleString() : '—'; })
      .catch(() => {});
  }

  function wire() {
    const btn = document.getElementById('liteCountyBtn');
    if (btn && !btn._bdocLite) { btn._bdocLite = true; btn.addEventListener('click', showCounty); }
    const form = document.getElementById('liteJoin');
    if (form && !form._bdocLite) { form._bdocLite = true; form.addEventListener('submit', submitJoin); }
    const ov = document.getElementById('mob-ov');
    if (ov && ov.classList.contains('show') && !ov._bdocLiteCount) { ov._bdocLiteCount = true; nwsCount(); }
  }

  window.BDOCLite = { renderBrief, esc, showCounty, nwsCount, wire, SOURCE_NAMES };
  if (typeof document !== 'undefined' && document.getElementById) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();
  }
})();
