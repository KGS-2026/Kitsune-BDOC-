#!/usr/bin/env node
// p210: build BDOC Deploy/osm-cables.json (undersea telecom cables from OpenStreetMap).
// Run from "BDOC Deploy/":   node tools/osm-cables/build-osm-cables.js
// Needs Node 18+ (global fetch). One whole-planet Overpass query, well inside the public
// Overpass usage guidance (under 10,000 queries and 1 GB a day). Re-run monthly-ish.
// Licence: OSM data is ODbL. The output file is a database built from OSM, so it is offered
// under ODbL as well (its "license" field says so) and the app credits
// "© OpenStreetMap contributors" wherever the layer shows.
'use strict';
const fs = require('fs');
const path = require('path');
const { query, toGeo } = require('../../js/osm-cables.js');

const UA = 'KitsuneBDOC/8.0 (+https://kgsbdoc.netlify.app)';
const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter'
];
const OUT = path.join(__dirname, '..', '..', 'osm-cables.json');

(async () => {
  const q = query(null);
  let lastErr = null;
  for (const url of MIRRORS) {
    try {
      process.stdout.write('Overpass ' + new URL(url).host + ' ... ');
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA }, body: 'data=' + encodeURIComponent(q), signal: AbortSignal.timeout(240000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const txt = await r.text();
      if (txt.charAt(0) !== '{') throw new Error('non-JSON answer');
      const osm = JSON.parse(txt);
      const geo = toGeo(osm, { generated: new Date().toISOString(), osm_base: (osm.osm3s && osm.osm3s.timestamp_osm_base) || null });
      if (!geo.features.length) throw new Error('0 cable ways returned');
      fs.writeFileSync(OUT, JSON.stringify(geo));
      console.log('ok');
      console.log('Wrote ' + OUT + ': ' + geo.features.length + ' cable ways, ' + geo.landings.length + ' cable ends, ' + (fs.statSync(OUT).size / 1024).toFixed(0) + ' KB');
      return;
    } catch (e) { lastErr = e; console.log('failed (' + (e.message || e) + ')'); }
  }
  console.error('All Overpass mirrors failed: ' + (lastErr && lastErr.message));
  process.exit(1);
})();
