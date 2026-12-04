// PWA install prompt: one small card, offered after a minute, that the visitor can wave off.
//
// House rule: while BDOC is offline the screen shows only the "OFFLINE MODE" strip, so this card never
// appears offline and removes itself if the link drops. It also stays out of the way of the welcome
// tour, the phone gate and any open dialog, and never shows inside the installed or desktop app.
//
// Chrome, Edge and Android hand the page an install event. iPhone and iPad have none, so there the
// card says where the menu item is. "Not now" keeps it away for 30 days.
//
// Pure helpers run under plain Node for tests/install-prompt.test.js.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.BDOCInstall = api; api.boot(root); }
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const KEY = 'bdoc_install_later';
  const SNOOZE_MS = 30 * 24 * 3600 * 1000;
  const WAIT_MS = 60000, RETRY_MS = 15000;

  const COPY = {
    title: 'Install BDOC',
    body: 'Opens in its own window from your home screen or desktop. The app and map areas you have already viewed stay on this device.',
    ios: 'On iPhone or iPad: tap Share, then Add to Home Screen.',
    yes: 'Install',
    no: 'Not now'
  };

  function snoozed(stored, now) {
    const at = Number(stored);
    return Number.isFinite(at) && at > 0 && now - at < SNOOZE_MS;
  }

  function isIos(ua, touchPoints) { return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1); }

  // May the card be on screen right now?
  function allowed(s) {
    return !s.installed && !s.desktop && !s.offline && !s.busy && !s.snoozed && (s.canPrompt || s.ios);
  }

  function boot(win) {
    const doc = win.document, nav = win.navigator;
    if (!doc || !nav) return;
    let event = null, due = false, timer = null;

    const read = () => { try { return win.localStorage.getItem(KEY); } catch (_) { return null; } };
    const later = () => { try { win.localStorage.setItem(KEY, String(Date.now())); } catch (_) {} };
    const shown = el => !!el && win.getComputedStyle(el).display !== 'none';

    function state() {
      return {
        installed: nav.standalone === true || !!(win.matchMedia && win.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches && !doc.fullscreenElement),
        desktop: /Electron/.test(nav.userAgent),
        offline: nav.onLine === false || !!(win.Health && win.Health.grid === 'offline'),
        busy: ['bdocOnboard', 'mob-ov', 'moBg', 'authBg', 'paceBg'].some(id => shown(doc.getElementById(id))),
        snoozed: snoozed(read(), Date.now()),
        canPrompt: !!event,
        ios: isIos(nav.userAgent, nav.maxTouchPoints || 0)
      };
    }

    function remove() { const c = doc.getElementById('bdocInstall'); if (c) c.remove(); }

    function card(ios) {
      const box = doc.createElement('div');
      box.id = 'bdocInstall';
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-label', COPY.title);
      const el = (tag, cls, text) => { const n = doc.createElement(tag); n.className = cls; n.textContent = text; return n; };
      box.appendChild(el('div', 'bi-t', COPY.title));
      box.appendChild(el('p', 'bi-b', ios ? COPY.body + ' ' + COPY.ios : COPY.body));
      const row = el('div', 'bi-r', '');
      if (!ios) {
        const yes = el('button', 'bi-yes', COPY.yes);
        yes.type = 'button';
        yes.addEventListener('click', async () => {
          const e = event; event = null; remove();
          if (!e) return;
          try { await e.prompt(); const c = await e.userChoice; if (c && c.outcome !== 'accepted') later(); } catch (_) {}
        });
        row.appendChild(yes);
      }
      const no = el('button', 'bi-no', COPY.no);
      no.type = 'button';
      no.addEventListener('click', () => { later(); remove(); });
      row.appendChild(no);
      box.appendChild(row);
      doc.body.appendChild(box);
    }

    function tick() {
      timer = null;
      if (!due || doc.getElementById('bdocInstall')) return;
      const s = state();
      if (allowed(s)) { card(!s.canPrompt); return; }
      if (!s.installed && !s.desktop && !s.snoozed) timer = win.setTimeout(tick, RETRY_MS);
    }

    win.addEventListener('beforeinstallprompt', ev => { ev.preventDefault(); event = ev; if (due && !timer) tick(); });
    win.addEventListener('appinstalled', () => { event = null; later(); remove(); });
    win.addEventListener('offline', () => { remove(); if (due && !timer) timer = win.setTimeout(tick, RETRY_MS); });
    // The offline strip can come up with Wi-Fi still connected; take the card down if it does.
    win.setInterval(() => { if (doc.getElementById('bdocInstall') && state().offline) { remove(); if (!timer) timer = win.setTimeout(tick, RETRY_MS); } }, 5000);
    win.setTimeout(() => { due = true; tick(); }, WAIT_MS);
  }

  return { KEY, SNOOZE_MS, WAIT_MS, COPY, snoozed, isIos, allowed, boot };
});
