// No network: fetch is faked. Run with `npm test` inside bdoc-mcp/.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path');
const { handle, handleLine } = require('../lib/rpc');
const { TOOLS, BOXES, context } = require('../lib/tools');

const asked = [];
function fake(status, body) {
  return context({
    base: 'https://example.test/',
    now: () => Date.parse('2026-12-04T12:00:00Z'),
    fetch: async (url, opts) => { asked.push({ url, opts }); return { ok: status < 400, status, json: async () => body }; }
  });
}
const call = (name, args, ctx) => handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, ctx);
const textOf = r => r.result.content[0].text;

test('initialize echoes a known protocol version and offers our newest otherwise', async () => {
  const ask = v => handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: v } }, fake(200, {}));
  assert.equal((await ask('2024-11-05')).result.protocolVersion, '2024-11-05');
  assert.equal((await ask('1999-01-01')).result.protocolVersion, '2025-11-25');
});

test('protocol: notifications get no reply, bad input gets the standard error codes', async () => {
  const ctx = fake(200, {});
  assert.equal(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }, ctx), null);
  assert.equal((await handleLine('{nope', ctx)).error.code, -32700);
  assert.equal((await handle([], ctx)).error.code, -32600);
  assert.equal((await handle({ jsonrpc: '2.0', id: 2, method: 'resources/list' }, ctx)).error.code, -32601);
  assert.equal((await call('delete_everything', {}, ctx)).error.code, -32602);
});

test('every tool is declared read-only and only ever sends GET to the four public endpoints', async () => {
  const list = (await handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, fake(200, {}))).result.tools;
  assert.deepEqual(list.map(t => t.name), ['county_sitrep', 'feed_health', 'gps_interference', 'recent_incidents']);
  assert.ok(list.every(t => t.annotations.readOnlyHint === true && t.inputSchema.type === 'object'));
  asked.length = 0;
  for (const t of TOOLS) await call(t.name, t.name === 'county_sitrep' ? { lat: 27.95, lon: -82.46 } : {}, fake(200, {}));
  assert.deepEqual(asked.map(a => new URL(a.url).pathname), ['/.netlify/functions/county-brief', '/.netlify/functions/feed-health', '/.netlify/functions/gps-interference', '/.netlify/functions/incidents-recent']);
  for (const a of asked) {
    assert.equal(a.opts.method, 'GET');
    assert.deepEqual(Object.keys(a.opts.headers).sort(), ['Accept', 'User-Agent']);
  }
});

test('county_sitrep joins the SITREP lines and refuses bad coordinates before asking', async () => {
  const r = await call('county_sitrep', { lat: 27.95, lon: -82.46 }, fake(200, { sitrep: ['SITREP: A', '', 'x'] }));
  assert.equal(textOf(r), 'SITREP: A\n\nx');
  asked.length = 0;
  for (const bad of [{}, { lat: '27', lon: 0 }, { lat: 91, lon: 0 }]) assert.equal((await call('county_sitrep', bad, fake(200, {}))).result.isError, true);
  assert.equal(asked.length, 0);
});

test('failures are said plainly: server message, rate limit, no network', async () => {
  assert.equal(textOf(await call('county_sitrep', { lat: 51.5, lon: 0 }, fake(404, { error: 'No U.S. county here.' }))), 'No U.S. county here.');
  assert.match(textOf(await call('feed_health', {}, fake(429, {}))), /rate limit/);
  const down = context({ fetch: async () => { throw new TypeError('x'); } });
  const r = await call('feed_health', {}, down);
  assert.equal(r.result.isError, true);
  assert.match(textOf(r), /Could not reach BDOC/);
});

test('feed_health lists down and stale by default', async () => {
  const body = { ok: true, checked: 'now', counts: { ok: 1, down: 1 }, sources: [{ label: 'A', status: 'down', lastErr: 'HTTP 502' }, { label: 'B', status: 'ok' }] };
  const t = textOf(await call('feed_health', {}, fake(200, body)));
  assert.match(t, /\[down\] A, last data never recorded, last error: HTTP 502/);
  assert.doesNotMatch(t, /\[ok\] B/);
});

test('missing data is never reported as all clear', async () => {
  assert.match(textOf(await call('gps_interference', {}, fake(200, { updated: null, hours: 0, cells: [] }))), /missing data/);
  assert.match(textOf(await call('recent_incidents', {}, fake(200, { updated: null, days: {} }))), /missing data/);
});

test('recent_incidents filters by theater and asks from the right day', async () => {
  const days = { 20261204: [{ code: '190', lat: 48, lon: 37, place: 'In Ukraine', a: 3 }, { code: '180', lat: 40, lon: -74, place: 'Elsewhere', a: 9 }] };
  asked.length = 0;
  const t = textOf(await call('recent_incidents', { theater: 'ukraine', days: 3 }, fake(200, { updated: 'u', days })));
  assert.ok(asked[0].url.endsWith('since=20261202'));
  assert.match(t, /armed fighting .*In Ukraine/);
  assert.doesNotMatch(t, /Elsewhere/);
});

test('theater boxes match the web app', () => {
  const src = path.join(__dirname, '..', '..', 'BDOC Deploy', 'netlify', 'functions', '_lib', 'incidents.js');
  if (!fs.existsSync(src)) return;
  const app = Object.fromEntries(require(src).THEATERS.map(t => [t.id, t.box]));
  assert.deepEqual(BOXES, app);
});

test('over real stdio: one reply per request line, nothing else on stdout', async () => {
  const p = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  p.stdout.on('data', d => { out += d; });
  p.stdin.end([
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' }
  ].map(m => JSON.stringify(m)).join('\r\n') + '\n');
  const code = await new Promise(r => p.on('close', r));
  assert.equal(code, 0);
  assert.deepEqual(out.trim().split('\n').map(l => JSON.parse(l).id), [1, 2]);
});
