// p222: live geostationary satellite loop, Meteosat overlays, SatDump bridge.
// node --test tests/release-p222.test.js
//
//   NASA GIBS DescribeDomains -> proxy-wx?what=geotimes -> js/modules/geosat.js -> GIBS tiles
//   EUMETView WMS             -> proxy-wx?what=eumet    -> geosat.js (Meteosat IR / LI / FRP)
//   SatDump output folder     -> tools/satdump_bridge   -> NATS bdoc.sat.<station>.<product>
//
// No network. The domain strings are the ones GIBS answered on 2026-11-28 at about 22:20Z.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

process.env.BDOC_ALLOWED_ORIGINS = 'https://kgsbdoc.netlify.app';

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'netlify', 'functions');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const HTML = read('index.html');
const GEOJS = read('js/modules/geosat.js');
const geo = require(path.join(FN, '_lib', 'geosat.js'));
const fresh = f => { const p = path.join(FN, f + '.js'); delete require.cache[require.resolve(p)]; return require(p); };
const ev = (query) => ({ httpMethod: 'GET', headers: {}, queryStringParameters: query });
const body = r => JSON.parse(r.body);

const NOW = Date.UTC(2026, 10, 28, 22, 20, 0);
const DOMAINS = {
  'GOES-East_ABI_Band13_Clean_Infrared': '2026-11-28/2026-11-28T03:20:00Z/PT10M,2026-11-28T03:40:00Z/2026-11-28T05:50:00Z/PT10M,2026-11-28T06:10:00Z/2026-11-28T19:40:00Z/PT10M,2026-11-28T20:00:00Z/2026-11-28T21:50:00Z/PT10M',
  'GOES-West_ABI_Band13_Clean_Infrared': '2026-11-28T18:00:00Z/2026-11-28T19:30:00Z/PT10M,2026-11-28T19:50:00Z/2026-11-28T22:00:00Z/PT10M',
  'Himawari_AHI_Band13_Clean_Infrared': '2026-11-28T14:50:00Z/2026-11-28T21:40:00Z/PT10M'
};
const describeXml = d => '<?xml version="1.0"?><Domains xmlns:ows="http://www.opengis.net/ows/1.1"><SpaceDomain><BoundingBox crs="urn:ogc:def:crs:EPSG::3857"/></SpaceDomain>' +
  '<DimensionDomain><ows:Identifier>time</ows:Identifier><Domain>' + d + '</Domain><Size>4</Size></DimensionDomain></Domains>';
// a real 16x16 RGBA PNG, built here so its CRCs and zlib stream are valid
const PNG = (() => {
  const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = b => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(16, 0); ihdr.writeUInt32BE(16, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', require('zlib').deflateSync(Buffer.alloc(65 * 16))), chunk('IEND', Buffer.alloc(0))]);
})();

function gibsFetch(calls, failLayer) {
  return async (url) => {
    calls.push(url);
    const layer = /LAYER=([^&]+)/.exec(url)[1];
    if (layer === failLayer) return new Response('down', { status: 503 });
    return new Response(describeXml(DOMAINS[layer]), { status: 200, headers: { 'Content-Type': 'text/xml' } });
  };
}

// ── _lib/geosat.js ───────────────────────────────────────────────────────
test('GIBS time domains expand, skip gaps, and stay inside the window', () => {
  const from = NOW - 4 * 3600e3;
  const t = geo.expandDomain(DOMAINS['GOES-East_ABI_Band13_Clean_Infrared'], from, NOW).map(geo.iso);
  assert.strictEqual(t[t.length - 1], '2026-11-28T21:50:00Z');
  assert.ok(!t.includes('2026-11-28T19:50:00Z'), 'the 19:50 gap GIBS left must not be offered (its tiles 404)');
  assert.ok(t.includes('2026-11-28T19:40:00Z') && t.includes('2026-11-28T20:00:00Z'));
  assert.ok(t.every(x => Date.parse(x) >= from));
  // date-only start means midnight; odd input is ignored, not thrown
  assert.deepStrictEqual(geo.expandDomain('2026-11-28/2026-11-28T00:20:00Z/PT10M', 0, Infinity).map(geo.iso), ['2026-11-28T00:00:00Z', '2026-11-28T00:10:00Z', '2026-11-28T00:20:00Z']);
  assert.deepStrictEqual(geo.expandDomain('garbage/x/PT10M,2026-11-28T01:00:00Z', 0, Infinity).map(geo.iso), ['2026-11-28T01:00:00Z']);
  assert.deepStrictEqual(geo.expandDomain('2026-11-28T00:00:00Z/2026-11-28T01:00:00Z/P1D', 0, Infinity), []);
  // a hostile answer cannot make it loop: one-minute steps over a decade are capped
  assert.ok(geo.expandDomain('2020-01-01T00:00:00Z/2030-01-01T00:00:00Z/PT1M', 0, Infinity, 500).length <= 500);
});

test('frames GIBS lists but has not finished tiling are held back', () => {
  // at 22:20 GOES-West listed 21:50 and 22:00 but both 404ed; 21:40 was fine
  const w = geo.settledTimes(describeXml(DOMAINS['GOES-West_ABI_Band13_Clean_Infrared']), NOW);
  assert.strictEqual(w[w.length - 1], '2026-11-28T21:40:00Z');
  assert.ok(w.length <= geo.MAX_TIMES);
  assert.strictEqual(geo.domainOf('<x>no domain</x>'), '');
  assert.deepStrictEqual(geo.settledTimes('not xml', NOW), []);
});

test('tile template and DescribeDomains address point at the 3857 GIBS service', () => {
  const tpl = geo.tileTemplate('goes-east', '2026-11-28T21:50:00Z');
  assert.strictEqual(tpl, 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/GOES-East_ABI_Band13_Clean_Infrared/default/2026-11-28T21:50:00Z/GoogleMapsCompatible_Level6/{z}/{y}/{x}.png');
  const u = geo.describeUrl('himawari', NOW);
  assert.match(u, /REQUEST=DescribeDomains/);
  assert.match(u, /TIME=2026-11-28T18:20:00Z\/2026-11-28T22:20:00Z/);      // slash, not the "--" GIBS rejects
  // seams half way between neighbours, no gaps or overlaps between the three GIBS strips
  assert.strictEqual(geo.SATS['goes-west'].strip[1], geo.SATS['goes-east'].strip[0]);
});

test('Meteosat: only EUMETSAT Core frames are on offer', () => {
  const ir = geo.eumetSlots('meteosat-ir', NOW);
  assert.ok(ir.every(t => /T\d\d:00:00Z$/.test(t)), 'infrared on the hour only (hourly Level 1 = Core)');
  assert.strictEqual(ir[ir.length - 1], '2026-11-28T22:00:00Z');
  assert.ok(geo.eumetAllowed('meteosat-ir', '2026-11-28T21:00:00Z', NOW));
  assert.ok(!geo.eumetAllowed('meteosat-ir', '2026-11-28T21:10:00Z', NOW), 'a 10-min IR frame is Recommended data (fees)');
  assert.ok(!geo.eumetAllowed('meteosat-ir', '2026-11-28T23:00:00Z', NOW), 'no future frames');
  assert.ok(!geo.eumetAllowed('meteosat-ir', '2026-11-27T22:00:00Z', NOW), 'nothing older than the window');
  const li = geo.eumetSlots('meteosat-lightning', NOW);
  assert.strictEqual(li[li.length - 1], '2026-11-28T22:00:00Z');                // settled 15 min
  assert.ok(geo.eumetAllowed('meteosat-lightning', '2026-11-28T21:50:00Z', NOW), 'LI flash area is a Derived Product (Core), 10 min is fine');
  const u = geo.eumetUrl('meteosat-ir', '2026-11-28T21:00:00Z');
  assert.match(u, /^https:\/\/view\.eumetsat\.int\/geoserver\/mtg_fd\/wms\?/);
  assert.match(u, /layers=ir105_hrfi&/);
  assert.match(u, /crs=EPSG:4326&bbox=-70,-70,70,70&/);
  assert.match(u, /format=image%2Fpng%3B%20mode%3D8bit/);
  assert.strictEqual(geo.eumetCredit('2026-11-28T21:00:00Z'), 'Contains modified EUMETSAT Meteosat data 2026');
  assert.strictEqual(geo.EUMET_PRODUCTS.__proto__, undefined);
  assert.strictEqual(geo.SATS.constructor, undefined);
  assert.deepStrictEqual(geo.eumetSlots('__proto__', NOW), []);
});

// ── proxy-wx ─────────────────────────────────────────────────────────────
test('geotimes lists settled GIBS times and Meteosat slots, and caches', async () => {
  const P = fresh('proxy-wx');
  P._cache.clear();
  const calls = [];
  const r = await P.inner(ev({ what: 'geotimes' }), { now: NOW, fetch: gibsFetch(calls) });
  assert.strictEqual(r.statusCode, 200);
  assert.match(r.headers['Cache-Control'], /public, max-age=120/);
  const b = body(r);
  assert.strictEqual(b.ok, true);
  assert.strictEqual(calls.length, 3);
  assert.strictEqual(b.sats['goes-east'].latest, '2026-11-28T21:40:00Z');      // 21:50 is younger than 35 min
  assert.strictEqual(b.sats['goes-west'].latest, '2026-11-28T21:40:00Z');
  assert.strictEqual(b.sats.himawari.latest, '2026-11-28T21:40:00Z');
  assert.match(b.sats['goes-east'].tiles, /\/default\/\{time\}\/GoogleMapsCompatible_Level6\/\{z\}\/\{y\}\/\{x\}\.png$/);
  assert.strictEqual(b.eumet['meteosat-ir'].stepMin, 60);
  assert.deepStrictEqual(b.eumet['meteosat-ir'].box, [-70, -70, 70, 70]);
  assert.match(b.eumet['meteosat-lightning'].credit, /^Contains modified EUMETSAT Meteosat data 2026$/);
  await P.inner(ev({ what: 'geotimes' }), { now: NOW + 60e3, fetch: gibsFetch(calls) });
  assert.strictEqual(calls.length, 3, 'second ask within 2 min is served from cache');
});

test('geotimes: one satellite down still answers for the others', async () => {
  const P = fresh('proxy-wx');
  P._cache.clear();
  const b = body(await P.inner(ev({ what: 'geotimes' }), { now: NOW, fetch: gibsFetch([], 'Himawari_AHI_Band13_Clean_Infrared') }));
  assert.strictEqual(b.ok, true);
  assert.deepStrictEqual(b.sats.himawari.times, []);
  assert.strictEqual(b.sats.himawari.error, 'GIBS 503');
  assert.strictEqual(b.sats.himawari.tiles, null);
  const P2 = fresh('proxy-wx');
  P2._cache.clear();
  const r = await P2.inner(ev({ what: 'geotimes' }), { now: NOW, fetch: async () => { throw new Error('offline'); } });
  assert.strictEqual(body(r).ok, false);
  assert.match(r.headers['Cache-Control'], /max-age=30/);
});

test('eumet serves Core frames only, passes on real PNGs only, and keeps them', async () => {
  const P = fresh('proxy-wx');
  P._imgCache.clear();
  const calls = [];
  const okFetch = async (url) => { calls.push(url); return new Response(PNG, { status: 200, headers: { 'Content-Type': 'image/png' } }); };
  const r = await P.inner(ev({ what: 'eumet', product: 'meteosat-ir', t: '2026-11-28T21:00:00Z' }), { now: NOW, fetch: okFetch });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(r.isBase64Encoded, true);
  assert.deepStrictEqual(Buffer.from(r.body, 'base64'), PNG);
  assert.strictEqual(r.headers['X-BDOC-Bounds'], '-70,-70,70,70');
  assert.strictEqual(r.headers['X-BDOC-Credit'], 'Contains modified EUMETSAT Meteosat data 2026');
  assert.match(calls[0], /time=2026-11-28T21:00:00Z$/);
  await P.inner(ev({ what: 'eumet', product: 'meteosat-ir', t: '2026-11-28T21:00:00Z' }), { now: NOW, fetch: okFetch });
  assert.strictEqual(calls.length, 1, 'a frame for a fixed time is fetched once per instance');

  const bad = await P.inner(ev({ what: 'eumet', product: 'meteosat-ir', t: '2026-11-28T21:10:00Z' }), { now: NOW, fetch: okFetch });
  assert.strictEqual(bad.statusCode, 400);
  assert.strictEqual((await P.inner(ev({ what: 'eumet', product: 'constructor', t: '2026-11-28T21:00:00Z' }), { now: NOW, fetch: okFetch })).statusCode, 400);
  // GeoServer reports errors as XML with status 200
  const xml = async () => new Response('<ServiceExceptionReport/>', { status: 200, headers: { 'Content-Type': 'text/xml' } });
  const e = await P.inner(ev({ what: 'eumet', product: 'meteosat-lightning', t: '2026-11-28T21:50:00Z' }), { now: NOW, fetch: xml });
  assert.strictEqual(e.statusCode, 502);
  assert.match(body(e).error, /no picture/);
  assert.strictEqual(calls.length, 1);
});

test('the satellite endpoints sit behind the right paywall layers', () => {
  const P = fresh('proxy-wx');
  const lo = q => P.layerOf(ev(q));
  assert.strictEqual(lo({ what: 'geotimes' }), 'clouds');
  assert.strictEqual(lo({ what: 'eumet', product: 'meteosat-ir' }), 'clouds');
  assert.strictEqual(lo({ what: 'eumet', product: 'meteosat-lightning' }), 'lightning');
  assert.strictEqual(lo({ what: 'eumet', product: 'meteosat-fire' }), 'fire');
  for (const p of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', '']) assert.strictEqual(lo({ what: 'eumet', product: p }), 'clouds', p);
});

// ── js/modules/geosat.js (pure) ──────────────────────────────────────────
function geoMod() {
  const p = path.join(ROOT, 'js', 'modules', 'geosat.js');
  delete require.cache[require.resolve(p)];
  delete globalThis.BDOCGeo;
  require(p);
  return globalThis.BDOCGeo;
}

test('pickAt takes the newest frame at or before t, never a stale one', () => {
  const { pickAt } = geoMod()._pure;
  const times = ['2026-11-28T21:00:00Z', '2026-11-28T21:10:00Z', '2026-11-28T21:20:00Z'];
  assert.strictEqual(pickAt(times, Date.parse('2026-11-28T21:15:00Z'), 20 * 60e3), '2026-11-28T21:10:00Z');
  assert.strictEqual(pickAt(times, Date.parse('2026-11-28T20:59:00Z'), 20 * 60e3), null);
  assert.strictEqual(pickAt(times, Date.parse('2026-11-28T22:00:00Z'), 20 * 60e3), null, '40 min old is too old to show as current');
});

test('global plan: every step has its satellites, seams move when Meteosat is off', async () => {
  const P = fresh('proxy-wx');
  P._cache.clear();
  const gt = body(await P.inner(ev({ what: 'geotimes' }), { now: NOW, fetch: gibsFetch([]) }));
  const { globalPlan, STEPS } = geoMod()._pure;
  const plan = globalPlan(gt, STEPS.global, true);
  assert.strictEqual(plan.length, STEPS.global);
  const last = plan[plan.length - 1];
  assert.deepStrictEqual(last.parts.map(p => p.id).sort(), ['goes-east', 'goes-west', 'himawari', 'meteosat-ir']);
  const east = last.parts.find(p => p.id === 'goes-east');
  assert.deepStrictEqual(east.rect, [-106.1, -81.3, -37.6, 81.3]);
  assert.strictEqual(last.parts.find(p => p.id === 'meteosat-ir').time, '2026-11-28T21:00:00Z');
  const noMet = globalPlan(gt, STEPS.global, false);
  const e2 = noMet[noMet.length - 1].parts.find(p => p.id === 'goes-east');
  assert.deepStrictEqual(e2.rect, [-106.1, -81.3, 6, 81.3], 'GOES-East spreads to its own disk edge');
  assert.ok(!noMet.some(f => f.parts.some(p => p.kind === 'eumet')));
  // steps are 10 minutes apart and ascending
  for (let i = 1; i < plan.length; i++) assert.strictEqual(plan[i].t - plan[i - 1].t, 10 * 60e3);
});

test('US plan pairs GOES-East and GOES-West CONUS frames and cuts at 106.1°W', () => {
  const { framePlan, US_CLIP, MAX_GAP } = geoMod()._pure;
  const t0 = Date.UTC(2026, 10, 28, 21, 0) / 1000;
  const mk = (layer, box) => ({ ok: true, frames: [0, 5, 10, 15].map(m => ({ id: layer + '-x' + m, valid: t0 + m * 60, bounds: box })) });
  const plan = framePlan({ 'goes19-conus': mk('goes19-conus', [-153, 14, -49, 57]), 'goes18-conus': mk('goes18-conus', [-180, 14, -89, 57]) }, 13, MAX_GAP.us, US_CLIP);
  assert.strictEqual(plan.length, 4);
  const p = plan[3].parts;
  assert.deepStrictEqual(p.find(x => x.id === 'goes19-conus').rect, [-106.1, 14, -49, 57]);
  assert.deepStrictEqual(p.find(x => x.id === 'goes18-conus').rect, [-180, 14, -106.1, 57]);
  assert.deepStrictEqual(p.find(x => x.id === 'goes19-conus').box, [-153, 14, -49, 57], 'the picture keeps its own bounds; only drawing is clipped');
  assert.deepStrictEqual(framePlan({ 'goes19-conus': { ok: false, frames: [] } }, 13, MAX_GAP.us, US_CLIP), []);
});

test('auto mode picks the 5-minute US loop only over the lower 48 with a current worker', () => {
  const { chooseMode } = geoMod()._pure;
  const fresh3 = { ok: true, _stale: false, frames: [1, 2, 3] };
  assert.strictEqual(chooseMode(-84.4, 33.7, fresh3), 'us');
  assert.strictEqual(chooseMode(-84.4, 33.7, Object.assign({}, fresh3, { _stale: true })), 'global');
  assert.strictEqual(chooseMode(2.35, 48.85, fresh3), 'global');
  assert.strictEqual(chooseMode(null, null, fresh3), 'global');
  assert.strictEqual(geoMod()._pure.ageText(NOW - 38 * 60e3, NOW), '38 min old');
});

// ── index.html wiring ────────────────────────────────────────────────────
test('the Satellite toggle runs the live loop; SSEC RealEarth is gone', () => {
  assert.ok(!/realearth\.ssec\.wisc\.edu/.test(HTML), 'SSEC RealEarth terms were never confirmed for a paid app');
  const clouds = /if\(ly==='clouds'\)\{[^\n]+/.exec(HTML)[0];
  assert.match(clouds, /BDOC\.LazyLoader\.load\('geosat'\)/);
  assert.match(clouds, /window\.BDOCGeo\.sat\.load\(\)/);
  assert.match(clouds, /WxClouds\.load\(\)/, 'one-frame fallback stays');
  assert.match(clouds, /BDOCGeo\.sat\.destroy\(\)/);
  const wc = HTML.slice(HTML.indexOf('const WxClouds={'), HTML.indexOf('function loadCloudLayer()'));
  assert.match(wc, /gibs\.earthdata\.nasa\.gov\/wmts\/epsg3857\/best\//);
  assert.match(HTML, /Satellite IR Loop \(GOES\/Himawari\/Meteosat\)/);
});

test('lightning adds Meteosat LI, fire adds Meteosat FRP, and both switch off', () => {
  const li = /if\(ly==='lightning'\)\{[^\n]+/.exec(HTML)[0];
  assert.match(li, /BDOCGeo\.li\.load\(\)/);
  assert.match(li, /BDOCGeo\.li\.destroy\(\)/);
  const fire = /if\(ly==='fire'\)\{[^\n]+/.exec(HTML)[0];
  assert.match(fire, /BDOCGeo\.frp\.load\(\)/);
  assert.match(fire, /BDOCGeo\.frp\.destroy\(\)/);
});

test('geosat.js: credit lines, no third-party keys, our pictures fetched with the token', () => {
  assert.match(GEOJS, /Contains modified EUMETSAT Meteosat data/);
  assert.match(GEOJS, /via NASA GIBS/);
  assert.ok(!/api[_-]?key|apikey|token=/i.test(GEOJS));
  // Cesium's loader sends no token, so gated pictures go through fetch -> blob URL
  assert.match(GEOJS, /URL\.createObjectURL/);
  assert.match(GEOJS, /URL\.revokeObjectURL/);
  assert.ok(!/view\.eumetsat\.int/.test(GEOJS), 'Meteosat is fetched server side, never from the browser');
});

// ── SatDump bridge + ground station doc ──────────────────────────────────
test('SatDump bridge: python tests pass (stdlib, local fake NATS)', () => {
  const r = spawnSync('python3', ['-I', '-m', 'unittest', 'discover', '-s', path.join(ROOT, 'tools', 'satdump_bridge'), '-p', 'test_*.py'], { encoding: 'utf8', timeout: 120000 });
  if (r.error && r.error.code === 'ENOENT') return;   // no python on this runner
  assert.strictEqual(r.status, 0, r.stderr.slice(-3000));
  assert.match(r.stderr, /OK/);
});

test('ground station doc: parts with prices, the GPL line, the NATS permissions', () => {
  const d = read('docs/GROUND_STATION.md');
  assert.match(d, /1694\.1 MHz/);
  assert.match(d, /137\.9 MHz/);
  assert.match(d, /\$76\.99/);
  assert.match(d, /MereAggregation/);
  assert.match(d, /bdoc\.sat\.atl01\.>/);
  const unit = read('tools/satdump_bridge/bdoc-satdump-bridge.service');
  assert.match(unit, /ReadOnlyPaths=\/srv\/satdump/);
  assert.match(unit, /EnvironmentFile=\/etc\/bdoc-satdump-bridge\.env/);
  assert.ok(!/BDOC_NATS_PASS=\S/.test(unit), 'no password in the repo');
});
