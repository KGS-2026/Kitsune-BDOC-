// ============================================================
// front-door.js — /pricing and /vets (p216).
// Plausible init, the "launch notes" email form (Netlify Forms, name bdoc-updates),
// and plan-click counts. No keys, no third-party calls besides plausible.io.
// The same form is in index.html's phone view (js/bdoc-lite.js); fields must match:
// form-name, source, bot-field, email.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
(function () {
  'use strict';
  window.plausible = window.plausible || function () { (window.plausible.q = window.plausible.q || []).push(arguments); };
  window.plausible.init = window.plausible.init || function (i) { window.plausible.o = i || {}; };
  try { window.plausible.init(); } catch (_) {}
  const track = (name, props) => { try { window.plausible(name, props ? { props } : undefined); } catch (_) {} };

  const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/;
  const page = document.body.classList.contains('vets') ? 'vets' : 'pricing';

  function say(el, text, ok) {
    if (!el) return;
    el.textContent = text;
    el.className = 'msg ' + (ok ? 'ok' : 'bad');
  }

  // No-JS fallback lands back here with ?joined=1.
  try {
    if (new URLSearchParams(location.search).get('joined') === '1') {
      say(document.querySelector('[data-bdoc-join-msg]'), "You're on the list. Thanks.", true);
    }
  } catch (_) {}

  document.querySelectorAll('form[data-bdoc-join]').forEach((form) => {
    const msg = form.parentNode.querySelector('[data-bdoc-join-msg]');
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const email = String(form.email.value || '').trim();
      if (!EMAIL.test(email) || email.length > 254) { say(msg, 'Check the email address and try again.', false); return; }
      if (form['bot-field'] && form['bot-field'].value) return; // honeypot: say nothing
      const btn = form.querySelector('button');
      if (btn) btn.disabled = true;
      try {
        const body = new URLSearchParams(new FormData(form)).toString();
        // Netlify Forms takes the POST at "/" (the pattern in Netlify's AJAX docs).
        const r = await fetch('/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
        if (!r.ok) throw new Error(String(r.status));
        form.reset();
        say(msg, "You're on the list. Thanks.", true);
        track('Launch Notes Signup', { source: page });
      } catch (_) {
        say(msg, "That didn't go through. Try again in a minute.", false);
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  });

  // Which plan buttons get pressed, by page. Tier and billing only, nothing typed.
  document.querySelectorAll('a[href*="subscribe="]').forEach((a) => {
    a.addEventListener('click', () => {
      try {
        const q = new URL(a.href, location.href).searchParams;
        track('Front Door Plan Click', { page, tier: q.get('subscribe') || '', billing: q.get('billing') === 'annual' ? 'annual' : 'monthly' });
      } catch (_) {}
    });
  });
})();
