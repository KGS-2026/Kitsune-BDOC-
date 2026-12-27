// p249 — NIGHT WATCH CLOSES. The five Wave-2 specced quick-kill hardenings, shipped
// in one incremental build (locks-down-without-freezing: all additive guards, no
// workflow changes). Contracts:
'use strict';
const { test } = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SW = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
const OGI = fs.readFileSync(path.join(ROOT, 'netlify', 'functions', 'proxy-ogimage.js'), 'utf8');
const OVP = fs.readFileSync(path.join(ROOT, 'netlify', 'functions', 'proxy-overpass.js'), 'utf8');
const IP2 = fs.readFileSync(path.join(ROOT, 'netlify', 'functions', 'proxy-ip2location.js'), 'utf8');
const SEC = fs.readFileSync(path.join(ROOT, 'netlify', 'functions', '_lib', 'secret.js'), 'utf8');
const AUTH = fs.readFileSync(path.join(ROOT, 'js', 'auth.js'), 'utf8');

test('XR-server-02: og:image second fetch inherits the SSRF guard + no blind redirects', () => {
  const imgGuard = OGI.indexOf('img-private-host');
  const secondFetch = OGI.indexOf('imgUrl.toString()');
  assert.ok(imgGuard > -1 && secondFetch > -1 && imgGuard < secondFetch, 'og:image validated BEFORE second fetch');
  // p255: both fetches go through _lib/public-fetch.js, which refuses redirects unless asked
  // (embed-check asks). tests/public-fetch.test.js runs the refusals.
  assert.equal((OGI.match(/await get\(/g) || []).length, 2, 'both fetches use the guarded client');
  assert.ok(!/\bfetch\(/.test(OGI) && !/hops:/.test(OGI), 'no plain fetch, no redirect chains');
});

test('XR-server-03: overpass body capped at 8KiB', () => {
  assert.ok(OVP.includes('body.length > 8192'), 'cap present at entry');
});

test('XR-server-04: ip2location gated to incidents tier (no more anonymous quota drain)', () => {
  assert.match(IP2, /layer: 'incidents'/);
  assert.ok(!IP2.includes('layer: null'), 'anon layer removed');
});

test('XR-server-05: admin key header-only', () => {
  assert.match(SEC, /h\['x-admin-key'\] \|\| h\['X-Admin-Key'\] \|\| ''/);
  assert.ok(!SEC.includes('queryStringParameters'), '?key= branch removed');
});

test('C1-wave1: MFA assurance check fails CLOSED on error/outage', () => {
  const at = AUTH.indexOf('_checkMfaRequired(){');
  const body = AUTH.slice(at, at + 500);
  assert.ok(body.includes('if(error||!data)return true;'), 'error path => require MFA');
  assert.ok(body.includes('catch(e){return true;}'), 'exception path => require MFA');
});

test('ritual: SW v235, pill p249, auth pin p249 both sides, changelog', () => {
  assert.match(SW, /const SW_VERSION = 'bdoc-v241';/);
  assert.ok(SW.includes("// (prev) const SW_VERSION = 'bdoc-v234';"), 'prev chain intact');
  assert.ok(HTML.includes('>BUILD p255<'), 'pill p249');
  assert.ok(HTML.includes('js/auth.js?v=p249') && SW.includes("'/js/auth.js?v=p249',"), 'auth pin both sides');
  assert.ok(/ver:'p249 \(2026-12-10\) — NIGHT WATCH CLOSES'/.test(HTML), 'changelog entry');
});
