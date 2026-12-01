// Builds BDOC Deploy/data/borders-ne50m.json from Natural Earth (public domain) GeoJSON.
const fs = require('fs');
const [,, dir, out] = process.argv;
const rd = f => JSON.parse(fs.readFileSync(dir + '/' + f, 'utf8'));
const MAXSEG = 0.5; // degrees: densify so straight chords never dip under the globe
const r2 = v => Math.round(v * 100) / 100;
function lines(fc) {
  const outL = [];
  for (const f of fc.features) {
    const g = f.geometry; if (!g) continue;
    const parts = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    for (const p of parts) {
      const flat = []; let last = null;
      for (let i = 0; i < p.length; i++) {
        const [lon, lat] = p[i];
        if (last) {
          const dl = lon - last[0], dp = lat - last[1];
          const n = Math.ceil(Math.max(Math.abs(dl), Math.abs(dp)) / MAXSEG);
          for (let k = 1; k < n; k++) { flat.push(r2(last[0] + dl * k / n), r2(last[1] + dp * k / n)); }
        }
        const a = r2(lon), b = r2(lat);
        if (!(flat.length && flat[flat.length - 2] === a && flat[flat.length - 1] === b)) flat.push(a, b);
        last = [lon, lat];
      }
      if (flat.length >= 4) outL.push(flat);
    }
  }
  return outL;
}
const countries = lines(rd('ne_50m_admin_0_boundary_lines_land.geojson'));
const states = lines(rd('ne_50m_admin_1_states_provinces_lines.geojson'));
const labels = [];
for (const f of rd('ne_50m_admin_0_countries.geojson').features) {
  const p = f.properties || {};
  const name = p.NAME_EN || p.NAME || p.ADMIN; const x = p.LABEL_X, y = p.LABEL_Y;
  if (!name || typeof x !== 'number' || typeof y !== 'number') continue;
  labels.push([r2(x), r2(y), String(name), Math.round(p.MIN_LABEL ?? 5)]);
}
labels.sort((a, b) => a[3] - b[3] || a[2].localeCompare(b[2]));
const doc = {
  _about: 'p226: borders and country names for the no-key map. Natural Earth 1:50m cultural vectors (naturalearthdata.com, public domain), lines densified to 0.5 degrees and rounded to 0.01 degrees. c = country boundary lines, s = state/province lines, each [lon,lat,lon,lat,...]; l = [lon, lat, name, min label zoom]. Rebuild: node tools/basemap/ne-build.js <geojson dir> data/borders-ne50m.json',
  c: countries, s: states, l: labels
};
fs.writeFileSync(out, JSON.stringify(doc));
console.log('countries', countries.length, 'states', states.length, 'labels', labels.length, 'bytes', fs.statSync(out).size);
