// p255: a URL a visitor typed must never make the server talk to something private.
// Real sockets on loopback, with DNS faked, so the check at connect time is what is tested.
const { test } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const PF = require('../netlify/functions/_lib/public-fetch.js');
const { isPrivateIp } = require('../netlify/functions/_lib/alert-channels.js');
const embed = require('../netlify/functions/embed-check.js').handler;

const dnsTo = (...ips) => (host, opts, cb) => cb(null, ips.map(address => ({ address, family: address.includes(':') ? 6 : 4 })));
const priv = { code: 'EPRIVATE' };

test('IPv6 spellings of private addresses are private', () => {
  for (const ip of ['::ffff:7f00:1', '::ffff:a9fe:a9fe', '::ffff:10.0.0.1', '64:ff9b::a9fe:a9fe', '2002:7f00:1::', 'fe90::1', 'fec0::1', '::7f00:1', '192.0.0.192', '198.18.0.1']) assert.ok(isPrivateIp(ip), ip);
  for (const ip of ['2606:4700::1111', '2a00:1450:4001::1', '192.1.2.3', '198.51.100.1']) assert.ok(!isPrivateIp(ip), ip);
});

test('private hosts are refused however they are written', () => {
  for (const u of ['http://127.0.0.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://[::ffff:127.0.0.1]/', 'http://[::1]/', 'http://169.254.169.254/latest',
    'http://localhost/', 'http://localhost./', 'http://db.internal/', 'http://example.org:8080/']) assert.throws(() => PF.checkUrl(u), priv, u);
  assert.throws(() => PF.checkUrl('file:///etc/passwd'), { code: 'EPROTO' });
  assert.ok(PF.checkUrl('https://example.org/a'));
});

test('a public name whose DNS points inside is refused before any connection', async () => {
  await assert.rejects(PF.get('http://rebind.example.org/', { resolve: dnsTo('169.254.169.254') }), priv);
  await assert.rejects(PF.get('http://rebind.example.org/', { resolve: dnsTo('93.184.216.34', '10.0.0.8') }), priv, 'one private answer is enough');
});

// A server on loopback stands in for the public web: `request` sends every hop to it.
async function web(t, handler) {
  const srv = http.createServer(handler);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  t.after(() => srv.close());
  return (u, opts, cb) => http.request({ host: '127.0.0.1', port: srv.address().port, path: u.pathname, headers: { ...opts.headers, host: u.host }, signal: opts.signal, agent: false }, cb);
}

test('a redirect to a private address is refused; a public one is followed only when allowed', async (t) => {
  const seen = [];
  const request = await web(t, (req, res) => {
    seen.push(req.headers.host + req.url);
    const to = { '/in': 'http://169.254.169.254/latest/meta-data', '/on': '/page', '/loop': '/loop' }[req.url];
    if (to) { res.writeHead(302, { location: to }); return res.end(); }
    res.writeHead(200, { 'x-frame-options': 'DENY' }); res.end('hello');
  });
  await assert.rejects(PF.get('http://a.example.org/in', { request, hops: 5 }), priv);
  await assert.rejects(PF.get('http://a.example.org/on', { request }), /redirect/);
  await assert.rejects(PF.get('http://a.example.org/loop', { request, hops: 3 }), /redirect/);
  const r = await PF.get('http://a.example.org/on', { request, hops: 1, maxBytes: 100 });
  assert.deepEqual([r.status, r.url, r.body.toString(), r.headers['x-frame-options'], r.truncated], [200, 'http://a.example.org/page', 'hello', 'DENY', false]);
  assert.ok(!seen.some(s => s.startsWith('169.')));
});

test('a long body stops at the cap and says it was cut', async (t) => {
  const request = await web(t, (req, res) => { res.end(Buffer.alloc(400000, 97)); });
  const r = await PF.get('http://a.example.org/', { request, maxBytes: 1000 });
  assert.equal(r.truncated, true);
  assert.ok(r.body.length >= 1000 && r.body.length < 400000);
});

test('embed-check answers 400 private-host for addresses its old text check let through', async () => {
  for (const url of ['http://[::ffff:169.254.169.254]/', 'http://100.64.0.1/', 'http://198.18.0.1/', 'http://localhost./']) {
    const r = await embed({ queryStringParameters: { url }, headers: {} });
    assert.deepEqual([r.statusCode, JSON.parse(r.body).reason], [400, 'private-host'], url);
  }
});
