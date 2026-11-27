// _lib/ipgeo.js — IPv4 -> country, offline, from IP2Location LITE DB1.
//
// p210: replaces the ip-api.com batch geocoder in proxy-cyber.js. ip-api's free
// endpoint is "strictly limited for a non-commercial purpose", and BDOC is a paid
// product. IP2Location LITE is CC BY-SA 4.0: free for commercial use WITH the
// credit line below shown where the data appears (the cyber layer popup and
// sources.html carry it).
//
// Data file: ./ip-country.json, built by tools/ip2location/build-ip-country.js
// from IP2LOCATION-LITE-DB1.CSV (download needs a free lite.ip2location.com
// account; refresh monthly). Until it is built the file is an empty placeholder,
// ready() is false, and callers must say "geo database not installed" instead of
// plotting nothing silently.
//
// Precision is COUNTRY. lookup() returns the country's centroid plus a small
// deterministic per-IP offset so many IPs in one country don't stack on one dot.
'use strict';

const ATTRIBUTION = 'This site or product includes IP2Location LITE data available from https://lite.ip2location.com.';
const CENTROIDS = require('./country-centroids.json').c;

let DB = null; // null = not loaded yet, false = no data, else { starts:Uint32Array, cc:string }

function load() {
  if (DB !== null) return DB;
  DB = false;
  let raw;
  try { raw = require('./ip-country.json'); } catch (_) { return DB; }
  if (!raw || typeof raw.s !== 'string' || typeof raw.c !== 'string' || !raw.s) return DB;
  const parts = raw.s.split(',');
  if (parts.length * 2 !== raw.c.length) return DB;
  const starts = new Uint32Array(parts.length);
  let acc = 0;
  for (let i = 0; i < parts.length; i++) { acc += parseInt(parts[i], 36); starts[i] = acc >>> 0; }
  DB = { starts, cc: raw.c, source: raw.source || null, rows: parts.length };
  return DB;
}

function ipToInt(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip || '').trim());
  if (!m) return null;
  const o = m.slice(1).map(Number);
  if (o.some(n => n > 255)) return null;
  return ((o[0] * 16777216) + (o[1] * 65536) + (o[2] * 256) + o[3]) >>> 0;
}

// Index of the last range whose start <= n.
function find(starts, n) {
  let lo = 0, hi = starts.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (starts[mid] <= n) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

function jitter(n, salt) {
  // deterministic, roughly +-1.2 degrees
  let h = (n ^ salt) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
  return ((h % 2401) - 1200) / 1000;
}

function lookup(ip) {
  const db = load();
  if (!db) return null;
  const n = ipToInt(ip);
  if (n === null) return null;
  const i = find(db.starts, n);
  if (i < 0) return null;
  const code = db.cc.slice(i * 2, i * 2 + 2);
  if (!code || code === '--') return null;
  const c = CENTROIDS[code];
  if (!c) return { country_code: code, country: code, lat: null, lon: null, precision: 'country' };
  const lat = Math.max(-85, Math.min(85, c[0] + jitter(n, 0x9e3779b9)));
  const lon = c[1] + jitter(n, 0x7f4a7c15);
  return { country_code: code, country: c[2], lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100, precision: 'country' };
}

function ready() { return !!load(); }
function info() { const db = load(); return db ? { ready: true, rows: db.rows, source: db.source } : { ready: false }; }
function _reset() { DB = null; } // tests
// tests: load a dataset in the build script's format without touching the file
function _setData(raw) { DB = null; const keep = require.cache[require.resolve('./ip-country.json')]; try { require.cache[require.resolve('./ip-country.json')] = { id: 'x', filename: 'x', loaded: true, exports: raw }; load(); } finally { if (keep) require.cache[require.resolve('./ip-country.json')] = keep; else delete require.cache[require.resolve('./ip-country.json')]; } }

module.exports = { lookup, ready, info, ipToInt, ATTRIBUTION, _reset, _setData };
