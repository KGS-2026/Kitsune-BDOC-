// p256: two rows in the live FEEDS panel read "down" (2026-12-30). The news map was healthy
// but misjudged; FlightRadar24 answered 402 because every flight in view was asked for.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const health = require('../netlify/functions/_lib/feed-health.js');
const fr24 = require('../netlify/functions/proxy-flightradar24.js');
const AIR = fs.readFileSync(path.join(ROOT, 'js/modules/layers-air.js'), 'utf8');
const judge = body => health.judge({ statusCode: 200, body: typeof body === 'string' ? body : JSON.stringify(body) });

test('one dead outlet does not mark the whole news map down', () => {
  const news = _status => ({ type: 'FeatureCollection', _status,
    _sources: [{ id: 'bbc', ok: true, n: 27 }, { id: 'guardian', ok: false, n: 0, err: 'HTTP 403' }], features: [{}, {}] });
  assert.deepStrictEqual(judge(news('partial')), { ok: true, n: 2 });
  assert.equal(judge(news('stale')).ok, false);
  assert.equal(judge(news('down')).ok, false);
  assert.equal(judge({ countries: [{ cc: 'AT', ok: false }], features: [] }).ok, true);
});

test('the answer\'s own markers still count, wherever they sit and however big the answer', () => {
  for (const b of [{ ok: false }, { _stale: true, features: [] }, { features: [1], _stale: true }, { status: 'down' }, { _gdelt_status: 'down', features: [] }]) {
    assert.equal(judge(b).ok, false, JSON.stringify(b));
  }
  const big = 'x'.repeat(3.1e6);
  assert.equal(judge({ ok: false, big }).ok, false);
  assert.equal(judge({ big, _stale: true }).ok, false);
  assert.equal(judge({ sources: [{ ok: false }], big }).ok, true);
});

let calls, answer;
const realFetch = globalThis.fetch, realErr = console.error;
beforeEach(() => {
  calls = []; process.env.FlightRadar = 'test'; fr24._resetPause(); console.error = () => {};
  globalThis.fetch = async u => { calls.push(String(u)); return new Response(JSON.stringify(answer.body), { status: answer.status }); };
});
afterEach(() => { globalThis.fetch = realFetch; console.error = realErr; delete process.env.FlightRadar; });
const ask = q => fr24.inner({ httpMethod: 'GET', queryStringParameters: q });

test('FR24 is asked for one flight, never for an area', async () => {
  answer = { status: 200, body: { data: [] } };
  assert.equal((await ask({ lamin: '20', lomin: '-120', lamax: '50', lomax: '-60' })).statusCode, 400);
  assert.equal((await ask({ callsign: 'BAW1&bounds=1' })).statusCode, 400);
  assert.equal(calls.length, 0);
  assert.equal((await ask({ callsign: ' baw123 ' })).statusCode, 200);
  assert.equal(calls.length, 1);
  const u = new URL(calls[0]);
  assert.deepStrictEqual([...u.searchParams], [['callsigns', 'BAW123'], ['limit', '1']]);
});

test('after "payment required" FR24 is left alone for an hour, and the answer stays 402', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 });
  answer = { status: 402, body: {} };
  assert.equal((await ask({ callsign: 'BAW1' })).statusCode, 402);
  assert.equal((await ask({ callsign: 'BAW2' })).statusCode, 402);
  assert.equal(calls.length, 1);
  t.mock.timers.setTime(1e12 + 3601e3);
  answer = { status: 200, body: { data: [] } };
  assert.equal((await ask({ callsign: 'BAW2' })).statusCode, 200);
  assert.equal(calls.length, 2);
});

function client(reply) {
  const a = AIR.indexOf('const _fr24Routes'), b = AIR.indexOf('// Convert adsb.lol aircraft object');
  const seen = [];
  const box = { Map, Date, AbortSignal, console: { warn() {} }, fetch: async u => { seen.push(u); return new Response(JSON.stringify(reply.body), { status: reply.status }); } };
  vm.runInNewContext(AIR.slice(a, b) + ';this.go=fetchFlightRoute;this.apply=applyFlightRoute', box);
  return { ...box, seen };
}

test('clicking an aircraft writes its route once, and the next flight of that airframe does not inherit it', async () => {
  const c = client({ status: 200, body: { data: [{ hex: 'ABC123', orig_iata: 'atl', dest_iata: 'LHR', operating_as: 'DAL' }] } });
  const a = { hex: 'abc123', cs: 'DAL30 ' };
  assert.equal(await c.go(a), true);
  assert.deepStrictEqual([a.orig, a.dest, a.airline], ['ATL', 'LHR', 'DAL']);
  assert.equal(await c.go({ hex: 'abc123', cs: 'DAL30' }), true);
  assert.equal(c.seen.length, 1);
  const next = { hex: 'abc123', cs: 'DAL31' };
  assert.equal(c.apply(next), false);
  assert.equal(next.orig, undefined);
  assert.equal(await c.go({ hex: 'abc999', cs: '' }), false, 'no callsign, no request');
  assert.equal(await c.go({ hex: 'fff999', cs: 'DAL30' }), false, 'another airframe with that callsign gets no route');
});

test('a failed route lookup pauses, and polling aircraft never asks FR24', async () => {
  const c = client({ status: 402, body: {} });
  assert.equal(await c.go({ hex: 'a1', cs: 'DAL1' }), false);
  assert.equal(await c.go({ hex: 'a2', cs: 'DAL2' }), false);
  assert.equal(c.seen.length, 1);
  const load = AIR.slice(AIR.indexOf('async function loadAircraft('), AIR.indexOf('async function loadAircraft(') + 9000);
  assert.ok(!/flightradar24|fetchFlightRoute/.test(load));
});
