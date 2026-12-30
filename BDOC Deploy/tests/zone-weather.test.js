// p255: a watch zone hears about alerts anywhere in its circle, not only at its centre,
// and is not told about the far side of a county the size of a state.
const { test } = require('node:test');
const assert = require('node:assert');
const W = require('../netlify/functions/_lib/zone-weather.js');
const Z = require('../netlify/functions/_lib/zone-alerts.js');

const BOISE = { lat: 43.615, lon: -116.2, radKm: 100 };
const BARSTOW = { lat: 34.9, lon: -117.02, radKm: 10 };     // San Bernardino County, 06071
const box = (w, s, e, n) => ({ type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] });
const alert = (id, same, extra = {}) => ({ id, geometry: extra.geometry || null, properties: { id, event: 'Tornado Warning', severity: 'Extreme', geocode: { SAME: [].concat(same) }, affectedZones: extra.zones || [] } });
const zone = (kind, ugc) => 'https://api.weather.gov/zones/' + kind + '/' + ugc;

function fake({ national = [], point = [], shapes = {} } = {}) {
  const calls = [], errors = [], blobs = new Map();
  return {
    calls, errors, blobs,
    onError: (m) => errors.push(m),
    store: { async get(k) { return blobs.get(k) || null; }, async setJSON(k, v) { blobs.set(k, v); } },
    getJson: async (url) => {
      calls.push(url);
      if (url === W.NATIONAL) { if (!national) throw new Error('503'); return { features: national }; }
      if (url.includes('?point=')) { if (!point) throw new Error('500'); return { features: point }; }
      const g = shapes[url.split('/').pop()];
      if (!g) throw new Error('404');
      return { geometry: g };
    }
  };
}
const ids = (g) => g.features.map(f => f.id);

test('an alert in another county inside the circle is found', async () => {
  // Canyon (16027) and Owyhee (16073) are within 100 km of Boise; Bonneville (16019) is not.
  const f = fake({ national: [alert('near', '016027'), alert('far', '016019')] });
  assert.deepEqual(ids(await W.create(f).forZone(BOISE)), ['near']);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(ids(await W.create(f).forZone({ ...BOISE, radKm: 5 })), [], '5 km around Boise stays in Ada County');
});

test('an alert with a polygon is judged by the polygon, not the county', async () => {
  const f = fake({ national: [
    alert('hit', '016001', { geometry: box(-116.9, 43.5, -116.7, 43.7) }),
    alert('miss', '016001', { geometry: box(-112, 43.5, -111.8, 43.7) }),
    alert('around', '016001', { geometry: box(-125, 35, -105, 50) })
  ] });
  assert.deepEqual(ids(await W.create(f).forZone({ ...BOISE, radKm: 50 })), ['hit', 'around']);
});

test('in a huge county the forecast zone decides, and its shape is fetched once', async () => {
  const shapes = { CAZ055: box(-117.3, 34.1, -116.7, 34.4), CAZ230: box(-117.6, 34.6, -116.5, 35.3) };
  const f = fake({ shapes, national: [
    alert('mountains', '006071', { zones: [zone('forecast', 'CAZ055')] }),
    alert('desert', '006071', { zones: [zone('forecast', 'CAZ230')] })
  ] });
  assert.deepEqual(ids(await W.create(f).forZone(BARSTOW)), ['desert']);
  assert.equal(f.calls.filter(u => u.includes('/zones/')).length, 2);
  assert.deepEqual(ids(await W.create(f).forZone(BARSTOW)), ['desert']);
  assert.equal(f.calls.filter(u => u.includes('/zones/')).length, 2, 'the second run reads them from the store');
});

test('when a zone shape cannot be had the county decides: never lose an alert', async () => {
  const f = fake({ national: [alert('a', '006071', { zones: [zone('forecast', 'CAZ055')] }), alert('c', '006071', { zones: [zone('county', 'CAC071')] })] });
  assert.deepEqual(ids(await W.create(f).forZone(BARSTOW)), ['a', 'c']);
  const many = Array.from({ length: 40 }, (_, i) => alert('m' + i, '006071', { zones: [zone('forecast', 'CAZ' + (100 + i))] }));
  const g = fake({ national: many });
  assert.equal((await W.create(g).forZone(BARSTOW)).features.length, 40);
  assert.equal(g.calls.filter(u => u.includes('/zones/')).length, W.MAX_SHAPES);
});

test('a whole-state code reaches every zone in that state', async () => {
  const f = fake({ national: [alert('id', '016000'), alert('tx', '048000')] });
  assert.deepEqual(ids(await W.create(f).forZone(BOISE)), ['id']);
});

test('a dead national list falls back to the centre point; both dead is null, not empty', async () => {
  const f = fake({ national: null, point: [alert('here', '016001')] });
  assert.deepEqual(ids(await W.create(f).forZone(BOISE)), ['here']);
  assert.deepEqual(f.errors, ['503']);
  assert.equal(await W.create(fake({ national: null, point: null })).forZone(BOISE), null);
});

test('a zone centred at sea also asks about its centre, without doubling', async () => {
  const both = alert('coast', '025007');   // Dukes County, MA
  const f = fake({ national: [both], point: [both, alert('marine', '073255')] });
  assert.deepEqual(ids(await W.create(f).forZone({ lat: 41, lon: -71, radKm: 100 })), ['coast', 'marine']);
});

test('the date line and the Pacific territories work', async () => {
  const f = fake({ national: [alert('aleut', '002016'), alert('guam', '066010'), alert('samoa', '060050')] });
  const w = W.create(f);
  assert.deepEqual(ids(await w.forZone({ lat: 52.9, lon: 172.9, radKm: 100 })), ['aleut']);
  assert.deepEqual(ids(await w.forZone({ lat: 13.45, lon: 144.78, radKm: 50 })), ['guam']);
  assert.deepEqual(ids(await w.forZone({ lat: -14.3, lon: -170.7, radKm: 50 })), ['samoa']);
  for (const [lat, lon] of [[52.9, 172.9], [13.45, 144.78], [15.2, 145.75], [-14.3, -170.7], [21.3, -157.8], [18.4, -66.1], [34, -118]]) assert.ok(Z.isUS({ lat, lon }), lat + ',' + lon);
  for (const [lat, lon] of [[50.45, 30.5], [35.7, 139.7], [14.6, 121], [-33.9, 151.2]]) assert.ok(!Z.isUS({ lat, lon }), lat + ',' + lon);
});

test('alerts the device would ignore cost no zone lookups', async () => {
  const f = fake({ national: [alert('a', '006071', { zones: [zone('forecast', 'CAZ055')] })] });
  assert.deepEqual(ids(await W.create(f).forZone(BARSTOW, () => false)), []);
  assert.equal(f.calls.length, 1);
});

test('the push names the area, since it may be 80 km from the zone centre', () => {
  const p = { id: 'x', event: 'Flood Warning', severity: 'Severe', areaDesc: 'Canyon, ID', headline: 'Flood Warning issued' };
  const [e] = Z.nwsEvents({ ...BOISE, id: 'h', name: 'Home' }, Z.cleanPrefs({}), { features: [{ id: 'x', properties: p }] }, 0);
  assert.equal(e.body, 'Canyon, ID · Flood Warning issued');
});
