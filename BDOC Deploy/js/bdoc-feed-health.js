// p213: feed health. "Flying blind" meant a source had died and nothing on screen said so.
//
// A strip under the LOAD meter at the top of the layer list: FEEDS n live · n stale · n down.
// Tap it for each source: when it last gave data, how many items, and the last error.
// Data: /.netlify/functions/feed-health (rows written by the proxies, the GDELT tick and the
// cyber collector). Polls every 2 minutes while the page is visible. It only reads.
(function () {
  'use strict';
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  var URL_ = '/.netlify/functions/feed-health';
  var POLL_MS = 2 * 60 * 1000;
  var root = null, open = false, last = null, timer = null;

  function ago(min) {
    if (min == null) return 'never since deploy';
    if (min < 1) return 'just now';
    if (min < 90) return min + ' min ago';
    if (min < 48 * 60) return Math.round(min / 60) + ' h ago';
    return Math.round(min / 1440) + ' d ago';
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = String(text);
    return e;
  }
  function level(c) {
    if (!c) return 'unknown';
    if (c.down) return 'down';
    if (c.stale) return 'stale';
    if (c.idle) return 'idle';
    return c.ok ? 'ok' : 'unknown';
  }
  function summary(d) {
    if (!d || !d.counts) return 'checking…';
    var c = d.counts, parts = [c.ok + ' live'];
    if (c.stale) parts.push(c.stale + ' stale');
    if (c.down) parts.push(c.down + ' down');
    if (c.idle) parts.push(c.idle + ' idle');
    if (c.unknown) parts.push(c.unknown + ' not pulled yet');
    return parts.join(' · ');
  }

  function mount() {
    if (root && document.contains(root)) return root;
    var lpB = document.querySelector('.lp-b');
    if (!lpB) return null;
    root = document.getElementById('fdHealth');
    if (!root) {
      root = el('div', 'fdh');
      root.id = 'fdHealth';
      var strip = el('button', 'fdh-strip');
      strip.type = 'button';
      strip.setAttribute('aria-expanded', 'false');
      strip.setAttribute('aria-controls', 'fdhList');
      strip.title = 'When each data source last gave BDOC data. Tap for each source.';
      strip.appendChild(el('span', 'fdh-dot'));
      strip.appendChild(el('span', 'fdh-lbl', 'FEEDS'));
      strip.appendChild(el('span', 'fdh-txt', 'checking…'));
      var list = el('div', 'fdh-list');
      list.id = 'fdhList';
      list.hidden = true;
      root.appendChild(strip);
      root.appendChild(list);
      var meter = document.getElementById('lyMeter');
      if (meter && meter.parentNode === lpB) lpB.insertBefore(root, meter.nextSibling);
      else lpB.insertBefore(root, lpB.firstChild);
      strip.addEventListener('click', function () {
        open = !open;
        strip.setAttribute('aria-expanded', String(open));
        list.hidden = !open;
        render();
        if (open) pull();
      });
    }
    return root;
  }

  // Header chip: sources whose last pull worked, out of the ones anybody has pulled.
  // It used to start at a made-up 35 and add one per layer opened, working or not.
  function header(d) {
    var n = document.getElementById('srcN'), dot = document.getElementById('srcDot');
    var c = d && d.counts;
    if (n) n.textContent = c ? String((c.ok || 0) + (c.idle || 0)) : '--';
    if (dot) dot.className = 'dt' + (c && level(c) !== 'unknown' ? (c.down || c.stale ? ' dt-y' : ' dt-g') : '');
  }

  function render() {
    header(last);
    var r = mount();
    if (!r) return;
    var d = last;
    r.setAttribute('data-level', d ? level(d.counts) : 'unknown');
    r.querySelector('.fdh-txt').textContent = d ? summary(d) : (d === false ? 'feed status unavailable' : 'checking…');
    var list = r.querySelector('.fdh-list');
    if (!open) return;
    list.textContent = '';
    if (!d || !d.sources) { list.appendChild(el('div', 'fdh-sum', d === false ? 'Could not read feed status just now.' : 'Checking…')); return; }
    list.appendChild(el('div', 'fdh-sum', 'Last good pull per source, checked ' + new Date(d.checked).toLocaleTimeString() + '.' +
      (d.counts && d.counts.idle ? ' Idle = nobody has pulled it lately (most layers need a sign-in); the last pull was fine.' : '')));
    d.sources.forEach(function (s) {
      var row = el('div', 'fdh-row');
      row.setAttribute('data-status', s.status);
      row.appendChild(el('span', 'fdh-dot'));
      var main = el('div', 'fdh-main');
      main.appendChild(el('div', 'fdh-n', s.label));
      var sub = (s.layer ? s.layer + ' · ' : '') + 'last data ' + ago(s.okAgeMin) + (s.n != null ? ' · ' + s.n + ' items' : '');
      // p227: idle means nobody has asked for the source lately, not that it failed
      if (s.status === 'idle') sub += ' · last asked ' + ago(s.tryAgeMin) + ', no errors';
      main.appendChild(el('div', 'fdh-sub', sub));
      if (s.lastErr) main.appendChild(el('div', 'fdh-err', s.lastErr));
      row.appendChild(main);
      list.appendChild(row);
    });
  }

  function pull() {
    if (document.hidden) return;
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var t = ctl ? setTimeout(function () { ctl.abort(); }, 8000) : null;
    fetch(URL_, { cache: 'no-store', signal: ctl ? ctl.signal : undefined })
      .then(function (r) { return r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status)); })
      .then(function (j) { last = j && j.counts ? j : false; })
      .catch(function () { if (!last) last = false; })
      .then(function () { if (t) clearTimeout(t); render(); });
  }

  function start() {
    mount();
    render();
    pull();
    timer = setInterval(pull, POLL_MS);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) pull(); });
  }

  window.BDOCFeedHealth = { pull: pull, render: render, _test: { header: header, ago: ago, level: level, summary: summary } };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
