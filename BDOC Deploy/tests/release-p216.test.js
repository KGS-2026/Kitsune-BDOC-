// p216: the front door and the phone view.
//   1. /pricing and /vets: static pages with the four plans, prices that match the app,
//      plan buttons that deep-link into checkout (?subscribe=TIER[&billing=annual]),
//      and a launch-notes email form (Netlify Forms, name bdoc-updates).
//   2. The phone view (#mob-ov + js/bdoc-lite.js): the free county brief, the same
//      email form, and an NWS alert count in place of MIL AIRCRAFT (paid since p212).
// node --test tests/release-p216.test.js
//
// No network: the brief renderer is pure and runs in a vm with no DOM.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const HTML = read('index.html');
const SW = read('service-worker.js');
const TOML = read('netlify.toml');
const PRICING = read('pricing.html');
const VETS = read('vets.html');
const LITE = read('js/bdoc-lite.js');
const FRONT = read('js/front-door.js');
const CSS = read('css/bdoc-lite.css');

const overlay = () => {
  const s = HTML.indexOf('<div id="mob-ov">');
  return HTML.slice(s, HTML.indexOf('<!-- TOPBAR -->', s));
};
const plans = page => {
  const s = page.indexOf('id="plans"');
  assert.ok(s > 0, 'no #plans section');
  return page.slice(s, page.indexOf('</section>', s));
};

// ── 1. the two pages ─────────────────────────────────────────────────────────
test('pages: /pricing and /vets exist, are standalone, and say what BDOC is', () => {
  for (const [name, page] of [['pricing', PRICING], ['vets', VETS]]) {
    assert.match(page, /^<!DOCTYPE html>/i, name);
    assert.ok(page.includes('<link rel="canonical" href="https://kgsbdoc.netlify.app/' + name + '">'), name + ' canonical');
    assert.ok(page.includes('og-image.png'), name + ' og image');
    assert.ok(page.includes('<script src="/js/front-door.js?v=p216"'), name + ' script');
    assert.ok(!/best\b/i.test(page.replace(/<[^>]+>/g, ' ')), name + ': no "best" claims');
    assert.ok(!/semper fi/i.test(page), name);
    assert.ok(page.includes('/sources.html') && page.includes('/terms.html') && page.includes('/privacy.html'), name + ' footer links');
  }
  assert.ok(PRICING.includes("Your county's watch floor."));
  assert.ok(VETS.includes('Half off, for those who served.'));
});

test('pages: every price shown is a price the app charges', () => {
  const app = new Set(HTML.match(/\$[0-9][0-9,]*(?:\.[0-9]{2})?/g));
  for (const [name, page] of [['pricing', PRICING], ['vets', VETS]]) {
    const shown = [...new Set(page.match(/\$[0-9][0-9,]*(?:\.[0-9]{2})?/g))];
    assert.ok(shown.length >= 6, name + ' shows the plan prices');
    for (const p of shown) assert.ok(app.has(p), name + ' shows ' + p + ', which index.html never charges');
  }
  for (const p of ['$9.99', '$99.99', '$29.99', '$299.99', '$499', '$4,999']) assert.ok(PRICING.includes(p), 'pricing ' + p);
  assert.ok(VETS.includes('$4.99'), 'vets page shows the veteran Operator price');
});

test('pages: the plans section is the same on both pages except the veteran flag', () => {
  const strip = s => s.replace(/vet=1&amp;/g, '').replace(/\/\?vet=1"/g, '/"');
  const p = plans(PRICING), v = plans(VETS);
  // The vets page may add its own price note; the plan cards and links must not differ.
  const cards = s => strip(s).match(/<a [^>]*href="\/\?[^"]*"[^>]*>/g) || [];
  assert.deepStrictEqual(cards(v), cards(p));
  assert.ok(cards(p).length >= 6);
});

test('pages: plan buttons only name tiers checkout accepts', () => {
  const links = [...(PRICING + VETS).matchAll(/href="\/\?([^"#]*)"/g)].map(m => new URLSearchParams(m[1].replace(/&amp;/g, '&')));
  const tiers = links.map(q => q.get('subscribe')).filter(Boolean);
  assert.ok(tiers.length >= 12, 'six plan buttons on each page');
  for (const t of tiers) assert.ok(['operator', 'analyst', 'enterprise'].includes(t), t);
  for (const q of links) if (q.has('billing')) assert.equal(q.get('billing'), 'annual');
  const checkout = read('netlify/functions/stripe-checkout.js');
  for (const t of ['operator', 'analyst', 'enterprise']) assert.ok(checkout.includes(t), 'stripe-checkout knows ' + t);
  // Every veteran plan link carries the flag that stores VETERAN50.
  for (const m of VETS.matchAll(/href="(\/\?[^"]*subscribe=[^"]*)"/g)) assert.ok(m[1].startsWith('/?vet=1&amp;'), m[1]);
});

// ── 2. the email form, in all three places ───────────────────────────────────
test('form: one Netlify form, same fields on /pricing, /vets and the phone view', () => {
  const forms = [['pricing', PRICING, 'pricing'], ['vets', VETS, 'vets'], ['phone', overlay(), 'phone']];
  for (const [name, html, source] of forms) {
    const f = html.slice(html.indexOf('<form'), html.indexOf('</form>') + 7);
    assert.match(f, /<form [^>]*name="bdoc-updates"/, name);
    assert.match(f, /data-netlify="true"/, name);
    assert.match(f, /netlify-honeypot="bot-field"/, name);
    assert.match(f, /method="POST"/, name);
    assert.ok(f.includes('<input type="hidden" name="form-name" value="bdoc-updates">'), name + ' form-name');
    assert.ok(f.includes('<input type="hidden" name="source" value="' + source + '">'), name + ' source');
    assert.match(f, /<input name="bot-field"/, name + ' honeypot');
    assert.match(f, /<input type="email"[^>]*name="email"[^>]*required/, name + ' email');
    const names = [...f.matchAll(/name="([^"]+)"/g)].map(m => m[1]).filter(n => n !== 'bdoc-updates').sort();
    assert.deepStrictEqual(names, ['bot-field', 'email', 'form-name', 'source'], name + ' has exactly the four fields');
  }
  // Both scripts post to "/" as urlencoded, which is how Netlify Forms takes an AJAX post.
  for (const [name, js] of [['front-door', FRONT], ['lite', LITE]]) {
    assert.ok(js.includes("fetch('/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }"), name);
    assert.ok(js.includes("form['bot-field'].value"), name + ' honours the honeypot');
  }
  assert.ok(CSS.includes('.lt-hp{position:absolute;left:-10000px'), 'phone honeypot is off-screen');
});

// ── 3. Netlify config, sitemap, privacy ──────────────────────────────────────
test('config: /pricing and /vets rewrite to their pages, before the *.md catch-all', () => {
  const at = (from, to) => {
    const m = TOML.match(new RegExp('from = "' + from + '"\\s*\\n\\s*to = "' + to + '"\\s*\\n\\s*status = 200'));
    assert.ok(m, from + ' -> ' + to);
    return m.index;
  };
  const catchAll = TOML.indexOf('from = "/*.md"');
  assert.ok(at('/pricing', '/pricing.html') < catchAll);
  assert.ok(at('/vets', '/vets.html') < catchAll);
  const site = read('sitemap.xml');
  assert.ok(site.includes('<loc>https://kgsbdoc.netlify.app/pricing</loc>'));
  assert.ok(site.includes('<loc>https://kgsbdoc.netlify.app/vets</loc>'));
  const priv = read('privacy.html');
  assert.match(priv, /Last updated: (?:November (?:2[89]|30)|December \d{1,2}), 2026/, 'privacy date is p216 or later');
  assert.ok(priv.includes('<b>Launch notes email</b>'));
  assert.ok(priv.includes('<b>Phone county brief</b>'));
  assert.ok(priv.includes('does not save it'));
});

// ── 4. the phone view ───────────────────────────────────────────────────────
test('phone: the overlay offers the county brief, plans and the full globe', () => {
  const ov = overlay();
  assert.ok(!/built for desktop/i.test(ov), 'old "built for desktop" copy is gone');
  assert.ok(ov.includes('id="liteCountyBtn"') && ov.includes('SHOW MY COUNTY'));
  assert.match(ov, /<div class="lt-brief" id="liteBrief" aria-live="polite" hidden><\/div>/);
  assert.ok(ov.includes('id="mob-nws"') && ov.includes('NWS ALERTS'));
  assert.ok(!ov.includes('mob-mil') && !HTML.includes("getElementById('mob-mil')"), 'MIL AIRCRAFT counter is gone');
  assert.ok(!HTML.includes("fetch('/.netlify/functions/proxy-adsb?mil=1',{signal:AbortSignal.timeout(15000)}).then(r=>r.ok?r.json():Promise.reject()).then(d=>{const el=document.getElementById('mob-mil')"));
  assert.ok(ov.includes('<a class="lt-plans" href="/pricing">SEE PLANS</a>'));
  assert.ok(ov.includes('onclick="closeMobOv()"'), 'can still open the full globe');
  assert.ok(ov.includes('id="liteShareBtn"'));
  assert.ok(HTML.includes("document.getElementById('liteShareBtn')||document.querySelector('.mo-bs')"));
  for (const id of ['liteCountyBtn', 'liteBrief', 'liteJoin', 'liteJoinMsg', 'mob-nws'])
    assert.ok(LITE.includes("'" + id + "'"), 'bdoc-lite.js uses #' + id);
});

test('phone: renderBrief escapes every upstream string and marks failed feeds', () => {
  const sb = { window: {}, document: undefined, console };
  vm.createContext(sb);
  vm.runInContext(LITE, sb);
  const L = sb.window.BDOCLite;
  assert.equal(typeof L.renderBrief, 'function');
  const evil = '<img src=x onerror=alert(1)>';
  const html = L.renderBrief({
    county: { name: evil, state: 'FL' },
    asOf: '2026-11-28T12:00:00Z',
    level: { level: 'ELEVATED', reasons: [evil] },
    alerts: [{ event: evil, severity: '"><script>x</script>', ends: '2026-11-28T18:00:00Z' }],
    forecast: [{ name: evil, short: evil, temp: 70, unit: 'F' }],
    gauges: { reporting: 3, flooding: [] },
    fires: { count: 2 }, quakes: [{ mag: 3.1 }], storms: [], shelters: [],
    sources: { nws_alerts: 'ok', nws_forecast: 'ok', nwps_gauges: 'ok', nasa_firms: 'ok', usgs_quakes: 'ok', nhc_storms: 'failed', fema_shelters: 'ok' }
  });
  assert.ok(!html.includes('<img'), 'no raw tag from upstream');
  assert.ok(!html.includes('<script'), 'no script tag from upstream');
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('border-left-color:#8b949e'), 'unknown severity falls back to grey');
  assert.ok(html.includes('Not checked: NHC storms'), 'failed source named');
  assert.ok(html.includes('<i>not checked</i>'), 'failed source not shown as none');
  assert.ok(html.includes('2 detections') && html.includes('largest M3.1'));
  assert.match(L.renderBrief(null), /No brief came back/);
  // A level the renderer does not know reads as NORMAL, not as a raw string.
  const odd = L.renderBrief({ county: { name: 'X', state: 'GA' }, level: { level: '<x-evil>' }, sources: {} });
  assert.ok(!odd.includes('x-evil') && odd.includes('NORMAL'));
});

test('phone: the brief call sends a rounded point once and handles 404 and errors in plain words', () => {
  assert.ok(LITE.includes("const BRIEF_URL = '/.netlify/functions/county-brief';"));
  assert.ok(LITE.includes('Math.round(pos.coords.latitude * 1000) / 1000'));
  assert.ok(LITE.includes('r.status === 404'));
  assert.ok(LITE.includes('County lookup is unavailable right now.'));
  assert.ok(!/localStorage|sessionStorage/.test(LITE), 'the phone view stores nothing');
  assert.ok(LITE.includes("fetch('https://api.weather.gov/alerts/active/count'"));
  assert.ok(LITE.includes("ov.classList.contains('show')"), 'alert count only runs when the phone view shows');
});

// ── 5. plan links into checkout ─────────────────────────────────────────────
test('checkout: ?subscribe= skips the tour, clears the phone gate and calls BDOC_Auth.subscribe', () => {
  const s = HTML.indexOf('// ═══ FRONT-DOOR PLAN LINKS ═══');
  assert.ok(s > HTML.indexOf('// ═══ ONE-CLICK VETERAN LINK ═══'), 'runs after the veteran link stores VETERAN50');
  const block = HTML.slice(s, HTML.indexOf('})();', s) + 5);
  assert.ok(block.includes("if(!['operator','analyst','enterprise'].includes(tier))return;"), 'tier whitelist');
  assert.ok(block.includes("q.get('billing')==='annual'"));
  assert.ok(block.includes('window._bdocFrontDoor=true;'));
  assert.ok(block.includes('window._bdocOnboardAfterGate=false;o.remove()'), 'phone gate removed before the sign-in modal');
  assert.ok(block.includes('A.subscribe(tier,annual)'));
  assert.ok(block.includes('history.replaceState'), 'params cleared so a reload does not reopen checkout');
  assert.ok(HTML.includes('    if(window._bdocFrontDoor)return;\n'), 'onboarding timer honours the flag');
  // Run the block with fakes: an analyst annual link on a phone.
  const calls = [];
  const ov = { removed: false, remove() { this.removed = true; } };
  const timers = [];
  const sb = {
    location: { search: '?vet=1&subscribe=analyst&billing=annual', pathname: '/', hash: '' },
    history: { replaceState: (a, b, url) => calls.push(['url', url]) },
    document: { getElementById: id => (id === 'mob-ov' && !ov.removed ? ov : null) },
    setTimeout: fn => timers.push(fn), URLSearchParams, showMo: () => calls.push(['showMo'])
  };
  sb.window = sb;
  sb.BDOC_Auth = { _initialized: true, subscribe: (t, a) => calls.push(['subscribe', t, a]) };
  vm.createContext(sb);
  vm.runInContext(block, sb);
  assert.equal(sb._bdocFrontDoor, true);
  while (timers.length) timers.shift()();
  assert.equal(ov.removed, true);
  assert.deepStrictEqual(calls, [['url', '/?vet=1'], ['subscribe', 'analyst', true]]);
  // A tier that is not on the list does nothing.
  const sb2 = { location: { search: '?subscribe=admin' }, URLSearchParams, setTimeout: () => assert.fail('no timer'), window: {} };
  vm.createContext(sb2);
  vm.runInContext(block, sb2);
  assert.equal(sb2.window._bdocFrontDoor, undefined);
});

// ── 6. versions ──────────────────────────────────────────────────────────────
test('versions: SW bdoc-v204 (v203 kept as prev), lite files precached, pill and changelog p216', () => {
  assert.match(SW, /^(?:\/\/ \(prev\) )?const SW_VERSION = 'bdoc-v204';  \/\/ p216:[^\n]*\n\/\/ \(prev\) const SW_VERSION = 'bdoc-v203';/m);
  assert.equal((SW.match(/^const SW_VERSION = /gm) || []).length, 1);
  assert.ok(HTML.includes('<script defer src="js/bdoc-lite.js?v=p216"></script>'));
  assert.ok(HTML.includes('<link rel="stylesheet" href="css/bdoc-lite.css?v=p216">'));
  assert.ok(SW.includes("'/js/bdoc-lite.js?v=p216',"));
  assert.ok(SW.includes("'/css/bdoc-lite.css?v=p216',"));
  assert.match(HTML, /_version: 'p2(?:1[2-9]|[2-9]\d)',/, 'no js/modules change in p216');  // p228: or later
  assert.match(HTML, />BUILD p2(?:1[6-9]|[2-9]\d|[3-9]\d)<\/span>/);  // p218: or later
  const start = HTML.indexOf("{ver:'p216 (2026-11-28) — ");
  assert.ok(start > 0, 'no p216 changelog entry');
  const entry = HTML.slice(start, HTML.indexOf(']}', start));
  assert.ok(!entry.includes('\\'), 'changelog entry has a backslash');
  assert.ok(start < HTML.indexOf("{ver:'p214 "), 'p216 is listed first');
});
