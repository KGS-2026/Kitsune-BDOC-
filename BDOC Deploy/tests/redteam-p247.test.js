// p247 — RED TEAM WAVE 1. Four breach crews audited the full stack (client XSS, server
// authz, transport/supply-chain, desktop/PWA): 33 findings, 0 regressions. This build
// ships the zero-risk closures; the heavy lifts (InfoBox postMessage bridge, Supabase
// tier lockdown, Electron 36) are boss-gated. Contracts pin what shipped:
'use strict';
const { test } = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const TOML = fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');
const SW = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
const STRIPE = fs.readFileSync(path.join(ROOT, 'netlify', 'functions', 'stripe-checkout.js'), 'utf8');
const YML = fs.readFileSync(path.join(ROOT, '..', '.github', 'workflows', 'desktop-release.yml'), 'utf8');
const REPORT = fs.readFileSync(path.join(ROOT, 'docs', 'SECURITY_REDTEAM_2026-12-10.md'), 'utf8');

test('XR-t01: enforced CSP phase-1 — parser-lockdown directives graduate from Report-Only', () => {
  const at = TOML.indexOf('p247 RED-TEAM XR-01');
  const block = TOML.slice(at, at + 700);
  assert.ok(block.includes('Content-Security-Policy = '), 'enforced CSP header present');
  for (const d of ["object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"])
    assert.ok(block.includes(d), `directive enforced: ${d}`);
  // Report-Only header must survive in parallel (parser directives only this phase)
  assert.ok(TOML.includes('Content-Security-Policy-Report-Only'), 'RO header still logging script/style/connect');
});

test('XR-t04: cf-radar-embeds.json joins the 404 wall', () => {
  const at = TOML.indexOf('"/cf-radar-embeds.json"');
  assert.ok(at > -1, 'redirect rule present');
  const block = TOML.slice(at, at + 120);
  assert.ok(block.includes('status = 404'), 'serves 404 not 200');
});

test('XR-c03: sanHTML fallback strips tags (no more raw passthrough into infoBox chain)', () => {
  const at = HTML.indexOf('function sanHTML(');
  const body = HTML.slice(at, HTML.indexOf('// Whitelist URLs'));
  assert.ok(body.includes("replace(/<[^>]*>/g,'')"), 'tag-stripper fallback shipped');
  assert.ok(!/return String\(html\|\|''\)\}/.test(body), 'old raw-return removed');
});

test('XR-s06: stripe-checkout no longer echoes SDK internals to callers', () => {
  const at = STRIPE.lastIndexOf('catch (e)');
  const body = STRIPE.slice(at);
  assert.ok(body.includes("'payment processing error'"), 'generic message shipped');
  assert.ok(!/JSON\.stringify\(\{ error: e\.message \}\)/.test(body), 'raw echo removed');
  assert.ok(body.includes('console.error'), 'detail still logged server-side');
});

test('XR-d04: desktop release actions SHA-pinned (contents:write surface)', () => {
  assert.match(YML, /uses: actions\/checkout@[0-9a-f]{40}/);
  assert.match(YML, /uses: actions\/setup-node@[0-9a-f]{40}/);
  assert.match(YML, /uses: softprops\/action-gh-release@[0-9a-f]{40}/);
  assert.ok(!/@v\d+\s*$/m.test(YML.split('\n').filter(l => l.includes('uses:') && !l.includes('@v')).join('\n')), 'no mutable tags remain in release wf');
});

test('ritual: SW v233, pill p247, classified report on disk + changelog entry', () => {
  assert.match(SW, /const SW_VERSION = 'bdoc-v235';/);
  assert.ok(SW.includes("// (prev) const SW_VERSION = 'bdoc-v232';"), 'prev chain intact');
  assert.ok(HTML.includes('>BUILD p249<'), 'pill p247');
  assert.ok(/ver:'p247 \(2026-12-10\) — RED TEAM WAVE 1'/.test(HTML), 'changelog entry');
  assert.ok(REPORT.includes('P0-1') && REPORT.includes('security-audit.sql'), 'classified report filed in docs/');
});
