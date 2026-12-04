// Plans dialog rebuild: "Recon = 10 live layers", amber #E8B349, IBM Plex Mono.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');
const html = read('index.html'), css = read('css/bdoc-plans.css'), auth = read('js/auth.js'), sw = read('service-worker.js');
const from = html.indexOf('<div class="mo-bg" id="moBg">');
const modal = html.slice(from, html.indexOf('<!-- COMMS', from));

test('plans: the "10 live layers" claim matches what Recon really unlocks', () => {
  const recon = /\brecon:\[([^\]]+)\]/.exec(auth)[1].split(',').map(s => s.trim().replace(/'/g, ''));
  assert.equal(recon.filter(k => k !== 'borders').length, 10, 'Recon tier changed: update the plans dialog');
  assert.match(modal, /RECON = 10 LIVE LAYERS/);
  const chips = /<ul class="pl-recon"[^>]*>(.*?)<\/ul>/.exec(modal)[1].match(/<li>/g);
  assert.equal(chips.length, 10);
});

test('plans: Operator is the recommended card, as on /pricing', () => {
  const cards = [...modal.matchAll(/<div class="(pc(?: ft)?)"><div class="pt">(\w+)<\/div>/g)].map(m => [m[2], m[1]]);
  assert.deepEqual(cards, [['RECON', 'pc'], ['OPERATOR', 'pc ft'], ['ANALYST', 'pc'], ['COMMAND', 'pc']]);
  assert.match(read('pricing.html'), /<div class="plan pick"><p class="name mono">Operator</);
});

test('plans: styles stay inside #moBg, with no blur over the globe', () => {
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@media[^{]+\{/g, '');
  for (const m of rules.matchAll(/([^{}]+)\{/g))
    for (const sel of m[1].split(',')) assert.ok(sel.trim().startsWith('#moBg'), 'unscoped selector: ' + sel.trim());
  assert.doesNotMatch(rules, /backdrop-filter:(?!none)/);
  assert.match(css, /#E8B349/);
  assert.match(css, /IBM Plex Mono/);
});

test('plans: the stylesheet and font load, and the stylesheet is precached', () => {
  assert.ok(html.indexOf('css/bdoc-plans.css?v=s1') > html.indexOf('css/bdoc-lite.css'));
  assert.match(html, /fonts\.googleapis\.com\/css2\?family=IBM\+Plex\+Mono/);
  assert.ok(sw.includes("'/css/bdoc-plans.css?v=s1'"));
});
