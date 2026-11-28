// ============================================================
// _lib/kmz.js — read the first KML out of a KMZ and turn its placemarks into GeoJSON (p221)
// ============================================================
// Used for the National Hurricane Center's forecast cone and track (CurrentStorms.json
// gives one CONE.kmz and one TRACK.kmz per storm). Node's zlib does the inflating; the
// ZIP and KML handling here is only what those files need: stored or deflated entries,
// Placemark with Point, LineString, Polygon (outer ring) or MultiGeometry of them.
// Never trusts sizes from the file without bounds checks; a broken file gives [].
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
'use strict';

const zlib = require('zlib');

const MAX_KML = 8 * 1024 * 1024;

// -> string of the first *.kml entry, or null
function firstKml(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) return null;
  // End of central directory: signature 0x06054b50, searched backwards (comment <= 64 KB).
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count && p + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) return null;
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    p += 46 + nlen + xlen + clen;
    if (!/\.kml$/i.test(name)) continue;
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) return null;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    if (start + csize > buf.length || usize > MAX_KML) return null;
    const data = buf.subarray(start, start + csize);
    try {
      if (method === 0) return data.toString('utf8');
      if (method === 8) return zlib.inflateRawSync(data, { maxOutputLength: MAX_KML }).toString('utf8');
    } catch (_) { return null; }
    return null;
  }
  return null;
}

const decode = (s) => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/<[^>]*>/g, ' ')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/<[^>]*>/g, ' ')
  .replace(/\s+/g, ' ').trim();

function tag(src, name) {
  const m = new RegExp('<(?:\\w+:)?' + name + '\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?' + name + '>', 'i').exec(src);
  return m ? m[1] : null;
}
function all(src, name) {
  const re = new RegExp('<(?:\\w+:)?' + name + '\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?' + name + '>', 'gi');
  const outv = []; let m;
  while ((m = re.exec(src))) outv.push(m[1]);
  return outv;
}
function coords(s) {
  const outv = [];
  for (const tok of String(s || '').trim().split(/\s+/)) {
    const [x, y] = tok.split(',').map(Number);
    if (Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= 360 && Math.abs(y) <= 90) outv.push([Math.round(x * 1e4) / 1e4, Math.round(y * 1e4) / 1e4]);
  }
  return outv;
}

function geometries(src) {
  const g = [];
  for (const poly of all(src, 'Polygon')) {
    const ring = coords(tag(tag(poly, 'outerBoundaryIs') || poly, 'coordinates'));
    if (ring.length >= 4) g.push({ type: 'Polygon', coordinates: [ring] });
  }
  const noPoly = src.replace(/<(?:\w+:)?Polygon\b[\s\S]*?<\/(?:\w+:)?Polygon>/gi, '');
  for (const ls of all(noPoly, 'LineString')) {
    const line = coords(tag(ls, 'coordinates'));
    if (line.length >= 2) g.push({ type: 'LineString', coordinates: line });
  }
  for (const pt of all(noPoly, 'Point')) {
    const c = coords(tag(pt, 'coordinates'));
    if (c.length) g.push({ type: 'Point', coordinates: c[0] });
  }
  return g;
}

// -> GeoJSON features [{type:'Feature', geometry, properties:{name, desc}}]
function kmlToFeatures(kml, maxFeatures = 500) {
  const feats = [];
  if (typeof kml !== 'string' || !kml) return feats;
  for (const pm of all(kml, 'Placemark')) {
    const name = decode(tag(pm, 'name')).slice(0, 120);
    const desc = decode(tag(pm, 'description')).slice(0, 400);
    const style = (decode(tag(pm, 'styleUrl')) || '').replace(/^#/, '').slice(0, 40);
    for (const geometry of geometries(pm)) {
      feats.push({ type: 'Feature', geometry, properties: { name, desc, style } });
      if (feats.length >= maxFeatures) return feats;
    }
  }
  return feats;
}

module.exports = { firstKml, kmlToFeatures, decode };
