// Toolbar glyphs are line icons from one sprite, swapped by class name.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');
const html = read('index.html'), svg = read('assets/ui-icons.svg'), css = read('css/bdoc-icons.css'), sw = read('service-worker.js');
const bar = html.slice(html.indexOf('<div class="tb">'), html.indexOf('LEFT PANEL REOPEN'));
const ids = [...svg.matchAll(/<g id="([\w-]+)" transform="translate\((\d+) 0\)"/g)].map(m => [m[1], Number(m[2])]);

test('icons: no emoji or pictograph glyphs left in the top bar and its menus', () => {
  const entities = bar.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
  const left = entities.match(/[⌕◎☀-✒✙-➿⬀-⯿\u{1F300}-\u{1FAFF}]/gu) || [];
  assert.deepEqual(left, []);
});

test('icons: every class used has a drawing in the sprite at the position the CSS asks for', () => {
  assert.equal(new Set(ids.map(i => i[0])).size, ids.length);
  ids.forEach(([name, x], i) => {
    assert.equal(x, 24 * i, name);
    assert.ok(css.includes('.ic-' + name + '{'), 'css for ' + name);
    const pos = new RegExp('\\.ic-' + name + '\\{-webkit-mask-position:(-?[\\d.]+)(?:em)? 0').exec(css)[1];
    assert.equal(Number(pos), i ? -1.25 * i : 0, name);
  });
  for (const m of bar.matchAll(/class="ic ic-([\w-]+)"/g)) assert.ok(ids.some(i => i[0] === m[1]), m[1]);
  assert.equal((bar.match(/class="ic ic-/g) || []).length, 14);
});

test('icons: click handlers are as they were', () => {
  for (const h of ['onclick="locateMe()"', 'onclick="BDOC.DeepLink.copy()"', 'onclick="toggleSpotify()"', 'onclick="Watchlist.togglePanel();closeMenus()"', 'onclick="downloadDesktop();closeMenus()"'])
    assert.ok(bar.includes(h), h);
});

test('icons: stylesheet and sprite are loaded and precached', () => {
  assert.ok(html.includes('css/bdoc-icons.css?v=i1'));
  assert.ok(css.includes('ui-icons.svg?v=i1'));
  for (const f of ['/css/bdoc-icons.css?v=i1', '/assets/ui-icons.svg?v=i1']) assert.ok(sw.includes("'" + f + "'"), f);
});
