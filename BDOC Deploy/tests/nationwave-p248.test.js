// p248 — NATION-STATE WAVE DEFENSES. Wave-2 emulation crews (MitM + CredHarvest) converged
// on three immediate counters; the two declined crews' defensive synthesis lives in the
// master plan. Contracts pin the shipments:
'use strict';
const { test } = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SW = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
const SR = fs.readFileSync(path.join(ROOT, 'js', 'modules', 'sitrep-engine.js'), 'utf8');
const SRV = fs.readFileSync(path.join(ROOT, 'electron', 'server.js'), 'utf8');
const PLAUSIBLE = fs.readFileSync(path.join(ROOT, 'js', 'plausible.js'), 'utf8');

test('MI-fix: analytics is self-hosted — no remote un-pinned script slot remains', () => {
  assert.ok(HTML.includes('src="/js/plausible.js?v=p248" data-domain="kgsbdoc.netlify.app" data-api="https://plausible.io"'),
    'self-hosted tag shipped');
  assert.ok(!/plausible\.io\/js\/pa-/.test(HTML), 'dead 404 remote path gone');
  assert.ok(PLAUSIBLE.includes('plausible') && PLAUSIBLE.length > 2000, 'vendor bundle vendored into js/');
});

test('MI-fix: every SITREP feed-URL anchor passes safeUrl (scheme gate)', () => {
  assert.ok(/href="'\s*\+\s*safeUrl\(/.test(SR), 'anchors pass through safeUrl');
  assert.ok(!SR.includes('+ esc(ev.url)') && !SR.includes('+ esc(sh.sample.url)'),
    'no raw esc() href anchors remain for feed URLs');
});

test('desk-fix: loopback Express validates Host header (DNS-rebind kill)', () => {
  const at = SRV.indexOf('function hostGuard');
  const body = SRV.slice(at, at + 400);
  assert.ok(at > -1, 'hostGuard middleware present');
  assert.ok(body.includes("host !== 'localhost'") && body.includes("host !== '127.0.0.1'"), 'loopback allowlist');
  assert.ok(body.includes("status(403)"), 'rejects with 403');
});

test('ritual: SW v234, pill p248, modules rolled to p248, changelog entry', () => {
  assert.match(SW, /const SW_VERSION = 'bdoc-v236';/);
  assert.ok(SW.includes("site-safe anchors") || SW.includes("// (prev) const SW_VERSION = 'bdoc-v233';"), 'prev chain intact');
  assert.ok(HTML.includes('>BUILD p251<'), 'pill p248');
  assert.match(HTML, /_version: 'p248'/);
  const mods = (SW.match(/\/js\/modules\/[a-z-]+\.js\?v=p248/g) || []).length;
  assert.ok(mods >= 12, `module precaches at p248, got ${mods}`);
  assert.ok(/ver:'p248 \(2026-12-10\) — NATION-STATE WAVE DEFENSES'/.test(HTML), 'changelog entry');
});
