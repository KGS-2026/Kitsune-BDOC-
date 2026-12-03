// p228: Cloudflare Turnstile tokens for Supabase Auth CAPTCHA (sign in, sign up, password reset).
// Off until /.netlify/functions/config returns turnstile_site_key (Netlify env TURNSTILE_SITE_KEY).
// With no key, token() resolves '' at once and the auth calls go out exactly as before, so this
// file can ship before the Supabase switch is turned on. Turn the Supabase switch on only after
// the site key is live, or every sign-in fails with "captcha verification process failed".
(function () {
  'use strict';
  var SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  var loading = null;

  function load() {
    if (window.turnstile) return Promise.resolve(window.turnstile);
    if (loading) return loading;
    loading = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = SRC;
      s.async = true;
      s.onload = function () { window.turnstile ? resolve(window.turnstile) : reject(new Error('CAPTCHA did not load')); };
      s.onerror = function () { loading = null; reject(new Error('CAPTCHA blocked: allow challenges.cloudflare.com and retry')); };
      document.head.appendChild(s);
    });
    return loading;
  }

  // Tokens are single use, so each call renders a fresh widget. It stays invisible unless
  // Cloudflare wants the person to tick a box ('interaction-only').
  function token(siteKey, host) {
    if (!siteKey) return Promise.resolve('');
    return load().then(function (t) {
      host = host || document.body;
      var box = host.querySelector('.bdoc-captcha');
      if (!box) { box = document.createElement('div'); box.className = 'bdoc-captcha'; box.style.margin = '6px 0'; host.appendChild(box); }
      var old = box.getAttribute('data-wid');
      if (old) { try { t.remove(old); } catch (_) {} }
      return new Promise(function (resolve, reject) {
        var timer = setTimeout(function () { reject(new Error('CAPTCHA timed out, try again')); }, 60000);
        var id = t.render(box, {
          sitekey: siteKey, execution: 'execute', appearance: 'interaction-only', theme: 'dark',
          callback: function (tok) { clearTimeout(timer); resolve(tok); },
          'error-callback': function () { clearTimeout(timer); reject(new Error('CAPTCHA check failed, try again')); }
        });
        box.setAttribute('data-wid', id);
        t.execute(box);
      });
    });
  }

  window.BDOCCaptcha = { token: token, load: load };
})();
