// p231 — DOMAIN TABS (Wave B opener): folds the 17 flat layer-panel categories
// into 6 domains — KINETIC / SKY / SEA / GRID / CYBER / SPACE — per master
// synthesis §IV (winner pattern: WorldMonitor's domain tabs over 60+ flat layers).
// NON-DESTRUCTIVE: sections are hidden/shown by walking sibling chains; the DOM,
// collapse arrows, persistence (bdoc_layers_on) and paid-tier restores untouched.
// Empty domains never render chips (no lying UI). ALL is the default view.
(function () {
  var DOMAIN_OF = {
    'CONFLICTS': 'KINETIC', 'MILITARY': 'KINETIC', 'GEOPOLITICAL': 'KINETIC', 'STRATEGIC': 'KINETIC',
    'IMINT': 'SKY', 'ENVIRONMENT': 'SKY', 'TERRAIN INTEL': 'SKY',
    'MARITIME': 'SEA',
    'INFRASTRUCTURE': 'GRID', 'COMMS / COMMUNITY': 'GRID', 'AUXILIARY': 'GRID', 'CUSTOM LAYERS': 'GRID',
    'SIGINT': 'CYBER', 'CYBER / DIGITAL': 'CYBER', 'OSINT': 'CYBER'
  };
  var PINNED = ['CRISIS HOT ZONES', 'QUICK START', 'MAP STYLE'];
  var ORDER = ['KINETIC', 'SKY', 'SEA', 'GRID', 'CYBER', 'SPACE'];
  // SPACE candidates: any section whose title or rows mention satellite/orbit/TLE.
  var SPACE_RX = /(SATELLITE|ORBIT|CELESTRAK|\bTLE\b|STARLINK|ISS\b)/;

  function norm(el) {
    // collapse-arrow spans ride inside .lg-title; take only the leading text node
    var t = (el && el.firstChild && el.firstChild.nodeType === 3) ? el.firstChild.textContent : (el && el.textContent) || '';
    return t.replace(/\s+/g, ' ').trim();
  }

  function collectSections(root) {
    var secs = [], kids = Array.prototype.slice.call(root.children), cur = null;
    for (var i = 0; i < kids.length; i++) {
      var el = kids[i];
      var isTitle = el.classList && el.classList.contains('lg-title');
      if (isTitle) { cur = { title: norm(el), head: el, body: [] }; secs.push(cur); }
      else if (cur) cur.body.push(el);
    }
    return secs.filter(function (s) { return s.head && !PINNED.includes(s.title); });
  }

  function domainFor(sec, root) {
    var t = sec.title.toUpperCase();
    if (DOMAIN_OF[t]) return DOMAIN_OF[t];
    var hay = sec.head.textContent.toUpperCase();
    sec.body.forEach(function (b) { hay += ' ' + b.textContent.toUpperCase(); });
    if (SPACE_RX.test(hay)) return 'SPACE';
    return null;
  }

  function sectionsBetween(head) {
    var out = [head], el = head.nextElementSibling;
    while (el && !(el.classList && el.classList.contains('lg-title'))) { out.push(el); el = el.nextElementSibling; }
    return out;
  }

  var seen = {};
  function buildTabRail(root, domainMap) {
    var rail = document.createElement('div');
    rail.id = 'bdocTabs'; rail.setAttribute('role', 'tablist');
    rail.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;padding:6px 4px 8px 4px;border-bottom:1px solid rgba(255,255,255,.08)';
    function chip(label, val) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'bdoc-tab'; b.dataset.domain = val; b.textContent = label;
      b.setAttribute('role', 'tab'); b.style.cssText =
        'font:inherit;font-size:10px;letter-spacing:.08em;background:transparent;color:rgba(255,255,255,.72);border:1px solid rgba(255,255,255,.18);border-radius:3px;padding:4px 7px;min-height:26px;cursor:pointer;text-transform:uppercase';
      b.onclick = function () { apply(val, root, domainMap); };
      return b;
    }
    rail.appendChild(chip('ALL', '__ALL__'));
    ORDER.forEach(function (d) { if (seen[d]) rail.appendChild(chip(d, d)); });
    var first = root.firstElementChild;
    root.insertBefore(rail, first);
  }

  function styleChip(active) {
    var rail = document.getElementById('bdocTabs'); if (!rail) return;
    Array.prototype.forEach.call(rail.children, function (b) {
      var on = b.dataset.domain === active;
      b.style.color = on ? '#E8B349' : 'rgba(255,255,255,.72)';
      b.style.borderColor = on ? 'rgba(232,179,73,.55)' : 'rgba(255,255,255,.18)';
      b.style.background = on ? 'rgba(232,179,73,.08)' : 'transparent';
    });
  }

  function apply(dom, root, domainMap) {
    Array.prototype.forEach.call(root.children, function (el) {
      if (el.id === 'bdocTabs') return;
      var heads = [];
      if (el.classList && el.classList.contains('lg-title')) heads.push(el);
      if (heads.length === 0) return;
      var head = heads[0], title = norm(head).toUpperCase();
      if (PINNED.includes(title)) { showChain(true, head); return; }
      var d = domainMap[title] || '';
      var vis = (dom === '__ALL__') || d === dom;
      showChain(vis, head);
    });
    styleChip(dom);
    root.setAttribute('data-active-domain', dom);
  }

  function showChain(vis, head) {
    var els = sectionsBetween(head);
    els.forEach(function (el) {
      if (vis) {
        if (el.dataset.bdocPrevDisp !== undefined) { el.style.display = el.dataset.bdocPrevDisp; delete el.dataset.bdocPrevDisp; }
      } else {
        if (el.dataset.bdocPrevDisp === undefined) el.dataset.bdocPrevDisp = el.style.display || '';
        el.style.display = 'none';
      }
    });
  }

  function init() {
    var roots = document.querySelectorAll('.lp-b');
    if (!roots.length) return;
    Array.prototype.forEach.call(roots, function (root) {
      if (root.querySelector('#bdocTabs')) return;
      var secs = collectSections(root);
      var domainMap = {};
      secs.forEach(function (s) {
        var d = domainFor(s, root);
        if (!d) return;
        domainMap[s.title.toUpperCase()] = d;
        seen[d] = true;
      });
      // Late-paid-tier / late-static additions may inject rows after DCL; the map
      // is consulted at filter time, so newly appearing sections fall back to ALL-visible.
      buildTabRail(root, domainMap);
      apply('__ALL__', root, domainMap);
      root.__bdocDomainMap = domainMap;
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // Panel body re-renders async after DCL (injectAllUI, paid-tier mounts) and wipes
  // the rail; re-arm on churn so tabs always come back. Insert-back is itself a
  // mutation, hence the existence check to converge (debounced, no thrash).
  var tmr = null;
  new MutationObserver(function () {
    if (tmr) return;
    tmr = setTimeout(function () {
      tmr = null;
      if (document.querySelector('.lp-b') && !document.querySelector('#bdocTabs')) init();
    }, 300);
  }).observe(document.documentElement, { childList: true, subtree: true });
})();
