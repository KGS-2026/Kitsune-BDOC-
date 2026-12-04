// Phone thumb-zone pass: a tool dock at the bottom of the screen and swipe-down to close panels.
// It adds no behaviour of its own. Every dock button presses a control the page already has, and a
// swipe presses the panel's own close button (or togR for the AI sheet).
//
// The layers panel is deliberately left alone: no swipe on #lp, and none on #sitPanel while it is
// showing the layer list.
//
// Desktop and tablets (768 px and up) are untouched. Pure helpers run under plain Node for
// tests/mobile-pass.test.js.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.BDOCMobile = api; api.boot(root); }
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const PHONE = '(max-width: 767px)';
  const HEAD_PX = 56;          // the top strip of a panel that starts a swipe
  const MIN_DY = 70, MAX_MS = 800;

  // A downward flick: far enough, mostly vertical, and quick.
  function isSwipeDown(dx, dy, ms) { return dy >= MIN_DY && dy > Math.abs(dx) * 1.5 && ms <= MAX_MS; }

  const DOCK = [
    { key: 'layers', label: 'Layers', press: '#lpReopen' },
    { key: 'ai', label: 'AI' },
    { key: 'globe', label: 'Globe', press: '.tb-c .nb' },
    { key: 'locate', label: 'Locate', press: '#locateMeBtn' },
    { key: 'nav', label: 'Nav', press: '#navBtn' },
    { key: 'account', label: 'Login', press: '#loginBtn' }
  ];

  const SWIPE_PANELS = '#rp, #sitPanel, #watchlistPanel, #presetsPanel, #coaPanel, #navPanel, #vegPanel, #cyberHud, .cesium-infoBox';

  // The control that closes a panel, or null when it has none.
  function closer(panel) {
    const named = panel.querySelector('.cesium-infoBox-close, .sp-x');
    if (named) return named;
    for (const b of panel.querySelectorAll('button')) {
      if (/^[\u00d7\u2715\u2716]$/.test((b.textContent || '').trim())) return b;
    }
    return null;
  }

  function boot(win) {
    const doc = win.document;
    if (!doc || !win.matchMedia) return;
    const mq = win.matchMedia(PHONE);

    const aiOpen = () => { const rp = doc.getElementById('rp'); return !!rp && !rp.classList.contains('shut'); };
    const toggleAi = () => { if (typeof win.togR === 'function') win.togR(); };

    function build() {
      if (doc.getElementById('bdocDock')) return;
      const nav = doc.createElement('nav');
      nav.id = 'bdocDock';
      nav.setAttribute('aria-label', 'Tools');
      for (const item of DOCK) {
        const b = doc.createElement('button');
        b.type = 'button';
        b.dataset.dock = item.key;
        b.textContent = item.label;
        b.addEventListener('click', ev => {
          ev.stopPropagation();
          if (item.key === 'ai') {
            toggleAi();
            const rp = doc.getElementById('rp');
            if (aiOpen() && rp.classList.contains('mini') && typeof win.togAiSize === 'function') win.togAiSize();
            return;
          }
          if (item.key === 'layers' && aiOpen()) toggleAi();
          const target = doc.querySelector(item.press);
          if (target) target.click();
        });
        nav.appendChild(b);
      }
      doc.body.appendChild(nav);
      // The account button says LOGIN or the signed-in state; mirror it.
      const login = doc.getElementById('loginBtn');
      const mine = nav.querySelector('[data-dock="account"]');
      if (login && win.MutationObserver) {
        const sync = () => { mine.textContent = /^log ?in$/i.test(login.textContent.trim()) ? 'Login' : 'Account'; };
        new win.MutationObserver(sync).observe(login, { childList: true, characterData: true, subtree: true });
        sync();
      }
    }

    let start = null;
    doc.addEventListener('touchstart', ev => {
      start = null;
      if (!mq.matches || ev.touches.length !== 1 || !ev.target.closest) return;
      if (ev.target.closest('button, a, input, select, textarea')) return;
      const panel = ev.target.closest(SWIPE_PANELS);
      if (!panel || panel.querySelector('.lp-b')) return;
      const t = ev.touches[0];
      if (t.clientY - panel.getBoundingClientRect().top > HEAD_PX) return;
      start = { x: t.clientX, y: t.clientY, at: Date.now(), panel };
    }, { passive: true });

    doc.addEventListener('touchend', ev => {
      const s = start; start = null;
      if (!s || !ev.changedTouches.length) return;
      const t = ev.changedTouches[0];
      if (!isSwipeDown(t.clientX - s.x, t.clientY - s.y, Date.now() - s.at)) return;
      if (s.panel.id === 'rp') { if (aiOpen()) toggleAi(); return; }
      const c = closer(s.panel);
      if (c) c.click();
    }, { passive: true });

    function ready() {
      if (!mq.matches) return;
      build();
      // On a phone the AI sheet would cover the globe and the layers; it opens from the dock instead.
      if (aiOpen()) toggleAi();
    }
    if (doc.readyState === 'complete') ready(); else win.addEventListener('load', ready, { once: true });
    if (mq.addEventListener) mq.addEventListener('change', () => { if (mq.matches) build(); });
  }

  return { PHONE, HEAD_PX, DOCK, SWIPE_PANELS, isSwipeDown, closer, boot };
});
