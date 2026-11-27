#!/usr/bin/env node
// tools/ip2location/build-ip-country.js — compact IP2Location LITE DB1 for proxy-cyber.
//
// p210. Usage (from "BDOC Deploy/"):
//   1. Sign in at https://lite.ip2location.com (free account), open "Database Download",
//      download DB1 LITE, IPv4, CSV  ->  IP2LOCATION-LITE-DB1.CSV.ZIP, unzip it.
//   2. node tools/ip2location/build-ip-country.js /path/to/IP2LOCATION-LITE-DB1.CSV
//   3. Commit netlify/functions/_lib/ip-country.json (about 0.6 MB). Refresh monthly.
//
// Input rows: "ip_from","ip_to","country_code","country_name"  (integers, IPv4)
// Output: { source, rows, s, c } where s = comma-joined base-36 DELTAS of each range
// start, and c = the 2-letter codes concatenated ('--' = unassigned). Adjacent ranges
// with the same code are merged. Read by netlify/functions/_lib/ipgeo.js.
//
// License: IP2Location LITE is CC BY-SA 4.0. Wherever the data shows, BDOC must carry:
// "This site or product includes IP2Location LITE data available from https://lite.ip2location.com."
'use strict';
const fs = require('fs'), path = require('path');

const src = process.argv[2];
if (!src) { console.error('usage: node tools/ip2location/build-ip-country.js IP2LOCATION-LITE-DB1.CSV'); process.exit(2); }
const OUT = path.join(__dirname, '..', '..', 'netlify', 'functions', '_lib', 'ip-country.json');

const text = fs.readFileSync(src, 'utf8');
const starts = [], codes = [];
let lastEnd = -1, bad = 0;
for (const line of text.split(/\r?\n/)) {
  if (!line) continue;
  const m = /^"(\d+)","(\d+)","([A-Z-]{1,2})",/.exec(line);
  if (!m) { bad++; continue; }
  const from = Number(m[1]), to = Number(m[2]);
  let cc = m[3]; if (cc === '-') cc = '--';
  if (from > 4294967295 || to > 4294967295 || from < lastEnd) { bad++; continue; }
  if (codes.length && codes[codes.length - 1] === cc) { lastEnd = to; continue; }
  starts.push(from); codes.push(cc); lastEnd = to;
}
if (starts.length < 1000) { console.error(`only ${starts.length} ranges parsed (${bad} bad lines) — is this the DB1 LITE IPv4 CSV?`); process.exit(1); }
let prev = 0;
const s = starts.map(v => { const d = v - prev; prev = v; return d.toString(36); }).join(',');
const out = {
  _about: 'p210: IP2Location LITE DB1 (IPv4 -> country), compacted by tools/ip2location/build-ip-country.js. Data: IP2Location LITE, https://lite.ip2location.com, CC BY-SA 4.0. Required credit: \'This site or product includes IP2Location LITE data available from https://lite.ip2location.com.\'',
  source: path.basename(src) + ' built ' + new Date().toISOString().slice(0, 10),
  rows: starts.length, s, c: codes.join('')
};
fs.writeFileSync(OUT, JSON.stringify(out) + '\n');
console.log(`wrote ${path.relative(process.cwd(), OUT)}: ${starts.length} ranges, ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB (${bad} skipped lines)`);
