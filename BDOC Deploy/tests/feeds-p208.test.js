// p208: dead-feed audit — IOC C2 leg and Overpass mirrors.
// Runs the shipped handlers with fetch stubbed (no network).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

function stubFetch(routes) {
  return async (url, opts) => {
    const u = String(url);
    for (const [frag, fn] of routes) if (u.includes(frag)) return fn(u, opts || {});
    throw new Error('unexpected fetch ' + u);
  };
}
const resp = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => JSON.parse(body), text: async () => body });

test('proxy-cyber (p211): C2 from Feodo only, ThreatFox and C2IntelFeeds are never called', async () => {
  const saved = global.fetch;
  process.env.ABUSECH_AUTH_KEY = 'k-test'; // even with a key set, ThreatFox stays off (licence)
  global.fetch = stubFetch([
    ['threatfox', () => { throw new Error('p211: ThreatFox must never be called'); }],
    ['C2IntelFeeds', () => { throw new Error('p211: C2IntelFeeds must never be called'); }],
    ['feodotracker', () => resp(200, JSON.stringify([
      { ip_address: '50.16.16.211', port: 443, status: 'online', malware: 'QakBot' },
      { ip_address: '1.2.3.4', port: 443, status: 'offline', malware: 'Emotet' }]))],
    ['emergingthreats', () => resp(200, '# x\n8.8.4.4\n')],
    ['ip-api.com', () => { throw new Error('p210: ip-api must never be called'); }]
  ]);
  try {
    require('../netlify/functions/_lib/ipgeo.js')._setData({ s: '0', c: 'US' }); // p210: offline LITE data, every IP -> US
    delete require.cache[require.resolve('../netlify/functions/proxy-cyber.js')];
    const r = await require('../netlify/functions/proxy-cyber.js').inner({ httpMethod: 'GET' });
    const j = JSON.parse(r.body);
    assert.strictEqual(r.statusCode, 200);
    assert.deepStrictEqual(Object.keys(j.sources).filter(k => k !== 'geo').sort(), ['et', 'feodo']);
    assert.strictEqual(j.sources.feodo.count, 1, 'offline Feodo rows dropped');
    assert.strictEqual(j.c2_count, 1);
    assert.ok(!('threatfox_count' in j));
    const bySrc = Object.fromEntries(j.features.map(f => [f.ip, f.source]));
    assert.deepStrictEqual(bySrc, { '50.16.16.211': 'feodo', '8.8.4.4': 'emerging_threats' });
  } finally { global.fetch = saved; delete process.env.ABUSECH_AUTH_KEY; }
});

test('proxy-cyber (p211): a down Feodo leg is reported, ET still plots', async () => {
  const saved = global.fetch;
  global.fetch = stubFetch([
    ['feodotracker', () => resp(500, '')],
    ['emergingthreats', () => resp(200, '9.9.9.9\n')],
    ['ip-api.com', () => { throw new Error('p210: ip-api must never be called'); }]
  ]);
  try {
    require('../netlify/functions/_lib/ipgeo.js')._setData({ s: '0', c: 'US' });
    delete require.cache[require.resolve('../netlify/functions/proxy-cyber.js')];
    const j = JSON.parse((await require('../netlify/functions/proxy-cyber.js').inner({ httpMethod: 'GET' })).body);
    assert.strictEqual(j.sources.feodo.status, 'error');
    assert.strictEqual(j.features[0].source, 'emerging_threats');
  } finally { global.fetch = saved; }
});

test('proxy-overpass: first good mirror wins; all-fail 502 names every mirror and is not cached', async () => {
  const saved = global.fetch;
  global.fetch = async (u) => {
    if (u.includes('mail.ru')) return resp(200, '{"elements":[]}');
    return resp(429, 'rate');
  };
  try {
    delete require.cache[require.resolve('../netlify/functions/proxy-overpass.js')];
    const h = require('../netlify/functions/proxy-overpass.js').inner; // p212: inside the paywall wrap
    const ok = await h({ httpMethod: 'POST', body: 'data=x' });
    assert.strictEqual(ok.statusCode, 200);
    assert.strictEqual(ok.headers['X-Overpass-Endpoint'], 'maps.mail.ru');
    global.fetch = async () => resp(429, 'rate');
    const bad = await h({ httpMethod: 'POST', body: 'data=x' });
    assert.strictEqual(bad.statusCode, 502);
    assert.strictEqual(bad.headers['Cache-Control'], 'no-store');
    assert.strictEqual(Object.keys(JSON.parse(bad.body).mirrors).length, 4);
  } finally { global.fetch = saved; }
});

test('IOC layer counts every C2 source as C2 and names offline feeds', () => {
  assert.match(HTML, /const isC2=f\.source!=='emerging_threats'&&f\.threat_type!=='compromised';/);
  assert.match(HTML, /feodo:'Feodo Tracker \(abuse\.ch\)'/);
  assert.match(HTML, /' · offline: '\+esc\(_down\.join/);
});

test('SW v196 ships p208', () => {
  const SW = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
  assert.match(SW, /\/\/ \(prev\) const SW_VERSION = 'bdoc-v196';  \/\/ p208:/);
  assert.match(SW, /const SW_VERSION = 'bdoc-v197';  \/\/ p208b:/);
  assert.ok(SW.includes("'/js/mesh-globe-layer.js?v=p208'"));
});
