/* ═══════════════════════════════════════════════════════════════════
   BDOC LIVE PULSE (p237) — borrowed from competitor recon, rebuilt in
   board grammar: one honest top-bar chip proving the organism is ALIVE.
   TRACKS = entities currently plotted in the scene (global truth, no
   fragile per-module registries). Zero new network calls.
   ═══════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  function mount() {
    var tb = document.querySelector('.tb-r') || document.querySelector('.tb');
    if (!tb || document.getElementById('bdocPulse')) return false;
    var chip = document.createElement('div');
    chip.className = 'st';
    chip.id = 'bdocPulse';
    chip.title = 'Objects currently plotted on the battlespace';
    chip.innerHTML = '<span id="pulseTrackN" style="color:#E8B349;font-variant-numeric:tabular-nums">—</span>' +
                     '<span style="color:var(--t3)"> TRACKS</span>';
    // sit right after the FEEDS chip INSIDE the .tb-r status cluster
    var srcWrap = document.getElementById('srcN');
    srcWrap = srcWrap && srcWrap.closest('.st');
    if (srcWrap && srcWrap.parentElement) srcWrap.insertAdjacentElement('afterend', chip);
    else tb.appendChild(chip);
    return true;
  }
  function update() {
    if (document.hidden) return;
    var elN = document.getElementById('pulseTrackN');
    if (!elN) return;
    try {
      if (window.V && V.entities && V.entities.values) {
        var n = V.entities.values.length;
        if (n !== last) { last = n; elN.textContent = n.toLocaleString(); flash(elN); }
      }
    } catch (e) {}
  }
  var last = -1;
  function flash(el) {
    el.style.transition = 'none';
    el.style.textShadow = '0 0 8px rgba(232,179,73,0.55)';
    setTimeout(function () {
      el.style.transition = 'text-shadow 1.2s ease-out';
      el.style.textShadow = 'none';
    }, 60);
  }
  var tries = 0;
  (function boot() {
    if (mount() || ++tries > 40) { setInterval(update, 4000); update(); }
    else setTimeout(boot, 800);
  })();
})();
