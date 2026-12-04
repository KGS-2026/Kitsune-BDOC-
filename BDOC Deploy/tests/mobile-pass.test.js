// Phone thumb-zone pass: bottom tool dock, swipe-down to close, 44 px targets.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const M = require('../js/bdoc-mobile');
const css = read('css/bdoc-mobile.css'), html = read('index.html'), sw = read('service-worker.js');

test('mobile: only a quick, mostly downward flick counts as swipe-to-close', () => {
  assert.equal(M.isSwipeDown(0, 120, 250), true);
  assert.equal(M.isSwipeDown(0, 40, 250), false, 'too short');
  assert.equal(M.isSwipeDown(100, 110, 250), false, 'diagonal');
  assert.equal(M.isSwipeDown(0, -150, 250), false, 'upward');
  assert.equal(M.isSwipeDown(0, 150, 2000), false, 'slow drag');
});

test('mobile: every dock button presses a control that exists in the page', () => {
  for (const item of M.DOCK.filter(d => d.press)) {
    if (item.press.startsWith('#')) assert.ok(html.includes('id="' + item.press.slice(1) + '"'), item.press);
    else assert.match(html, /<div class="tb-c">\s*<button class="nb a"/);
  }
  assert.match(html, /function togR\(\)/);
});

test('mobile: the layers panel is not styled and never swiped', () => {
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(rules, /#lp\b|\.lp\b|\.ly[-\s,{.]/);
  assert.doesNotMatch(M.SWIPE_PANELS, /#lp\b|\.lp\b/);
  assert.match(read('js/bdoc-mobile.js'), /panel\.querySelector\('\.lp-b'\)\) return/);
});

test('mobile: nothing applies at 768 px and up except hiding the dock', () => {
  const outside = css.replace(/\/\*[\s\S]*?\*\//g, '').split('@media')[0].trim();
  assert.equal(outside, '#bdocDock{display:none}');
  assert.equal((css.match(/@media/g) || []).length, 1);
  assert.match(css, /@media \(max-width:767px\)/);
});

test('mobile: both files load after what they override and are precached', () => {
  assert.ok(html.indexOf('css/bdoc-mobile.css?v=m1') > html.indexOf('css/bdoc-lite.css'));
  assert.ok(html.indexOf('js/bdoc-mobile.js?v=m1') > html.indexOf('js/bdoc-float.js'));
  for (const f of ['/css/bdoc-mobile.css?v=m1', '/js/bdoc-mobile.js?v=m1']) assert.ok(sw.includes("'" + f + "'"), f);
});
