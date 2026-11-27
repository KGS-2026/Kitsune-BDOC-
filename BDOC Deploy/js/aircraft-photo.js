// p210: free Aircraft Photo lookup (Planespotters.net), open to every visitor, signed in or not.
// Planespotters' photo API terms (planespotters.net/photo/api): photos "cannot be an exclusive paid,
// premium or member-only feature"; every area showing photos must be publicly and freely available,
// with the same thumbnail size at every access level; the photographer is credited next to the
// image; the thumbnail links to the photo's Planespotters page as a plain anchor (no nofollow);
// images load straight from the returned URLs, unchanged, and are not stored or re-hosted.
// So BDOC shows aircraft photos ONLY here. The paid aircraft readout links to this panel instead of
// embedding the photo.
(function () {
  'use strict';
  var API = 'https://api.planespotters.net/pub/photos/';
  var cache = new Map();   // query -> {at, photo|null}; JSON may be cached up to 24 h, we keep 6 h
  var TTL = 6 * 3600 * 1000;
  function clean(q) { return String(q || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12); }
  function isHex(q) { return /^[0-9A-F]{6}$/.test(q); }
  function escH(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function okUrl(u) { return typeof u === 'string' && /^https:\/\/([a-z0-9-]+\.)*planespotters\.net\//i.test(u); }
  async function lookup(q) {
    var hit = cache.get(q);
    if (hit && Date.now() - hit.at < TTL) return hit.photo;
    var r = await fetch(API + (isHex(q) ? 'hex/' : 'reg/') + encodeURIComponent(q), { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error('Planespotters ' + r.status);
    var j = await r.json();
    var p = j && Array.isArray(j.photos) && j.photos[0];
    var photo = null;
    if (p) {
      var src = (p.thumbnail_large && p.thumbnail_large.src) || '';
      if (okUrl(src) && okUrl(p.link)) photo = { src: src, link: p.link, by: String(p.photographer || '') };
    }
    cache.set(q, { at: Date.now(), photo: photo });
    return photo;
  }
  function panel() {
    var el = document.getElementById('bdocAcPhotoPanel');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'bdocAcPhotoPanel';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Aircraft photo lookup');
    el.style.cssText = 'position:fixed;left:50%;top:84px;transform:translateX(-50%);width:min(360px,92vw);z-index:9100;background:#0a0e14;border:1px solid #1e2436;border-radius:3px;padding:12px;font-family:JetBrains Mono,monospace;color:#c8ccd6;box-shadow:0 8px 32px rgba(0,0,0,.6)';
    el.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">' +
      '<b style="font-size:11px;letter-spacing:1px;color:#00d4ff">AIRCRAFT PHOTO</b>' +
      '<button type="button" id="bdocAcPhotoClose" aria-label="Close" style="background:none;border:1px solid #30363d;color:#c8ccd6;cursor:pointer;font-size:11px;padding:1px 7px">×</button></div>' +
      '<form id="bdocAcPhotoForm" style="display:flex;gap:6px;margin-bottom:8px"><input id="bdocAcPhotoQ" aria-label="Registration or ICAO hex" placeholder="Registration (N123AB) or ICAO hex" autocomplete="off" style="flex:1;background:#0d1117;border:1px solid #30363d;color:#c8ccd6;padding:5px 7px;font-family:inherit;font-size:11px">' +
      '<button type="submit" style="background:#0d2a33;border:1px solid #00d4ff55;color:#00d4ff;cursor:pointer;font-family:inherit;font-size:10px;padding:4px 10px">LOOK UP</button></form>' +
      '<div id="bdocAcPhotoOut" style="font-size:10px;color:#8b949e;min-height:20px">Free for everyone. Photos come from Planespotters.net photographers.</div>';
    document.body.appendChild(el);
    el.querySelector('#bdocAcPhotoClose').onclick = function () { el.style.display = 'none'; };
    el.querySelector('#bdocAcPhotoForm').onsubmit = function (ev) { ev.preventDefault(); show(el.querySelector('#bdocAcPhotoQ').value); };
    return el;
  }
  async function show(raw) {
    var el = panel();
    el.style.display = 'block';
    var q = clean(raw);
    var input = el.querySelector('#bdocAcPhotoQ');
    var out = el.querySelector('#bdocAcPhotoOut');
    if (raw != null) input.value = q;
    if (!q) { try { input.focus(); } catch (_) {} return; }
    out.textContent = 'Looking up ' + q + '…';
    try {
      var p = await lookup(q);
      if (clean(input.value) !== q) return;   // user typed something else meanwhile
      if (!p) { out.textContent = 'No photo on Planespotters.net for ' + q + '.'; return; }
      out.innerHTML = '<a href="' + escH(p.link) + '" target="_blank" rel="noopener" style="display:block">' +
        '<img src="' + escH(p.src) + '" alt="Photo of aircraft ' + escH(q) + '" style="display:block;width:100%;height:auto;border-radius:2px"></a>' +
        '<div style="margin-top:4px;font-size:9px;color:#8b949e">© ' + escH(p.by || 'photographer') + ' · <a href="' + escH(p.link) + '" target="_blank" rel="noopener" style="color:#00d4ff">Planespotters.net</a></div>';
    } catch (e) {
      out.textContent = 'Planespotters.net did not answer. Try again in a minute.';
    }
  }
  window.bdocAcPhoto = show;
})();
