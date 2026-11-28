// ============================================================
// _lib/gkg.js — GDELT 2.0 GKG slices: parse, keep, pool, cluster.
//
// p213. Shared by gdelt-gkg-tick.mjs (writes a 24 h pool to Netlify Blobs every
// 15 minutes), proxy-gdelt.js (serves the pool, so "GDELT 24H" really is 24 hours)
// and cyber-incidents.js (reads the pool's cyber stories in place of Google News).
//
// WHY: the DOC API answers 429 / times out from datacenter IPs, and the live GKG
// fallback in proxy-gdelt only reads 1 hour of files inside a 10 s function. The
// raw files on storage.googleapis.com are not rate-limited, so a scheduled tick
// reads each 15-minute file once and keeps what matters.
//
// GDELT terms: free for any use, commercial included, with citation
// ("GDELT Project", gdeltproject.org). Checked 2026-11-27, see the source map.
// Pure functions only: no network, no Blobs.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
'use strict';

const zlib = require('zlib');

const SLOT_MS = 15 * 60 * 1000;
const POOL_HOURS = 26;          // 24 h shown, 2 h slack so a late tick never leaves a hole

// GKG V2Themes BDOC tracks. Counts of these (and only these) are kept per record.
const TRACKED = /^(ARMEDCONFLICT|MILITARY|TERROR|CYBER_ATTACK|KILL|PROTEST|NATURAL_DISASTER[A-Z_]*|MANMADE_DISASTER[A-Z_]*|POWER_OUTAGE|WB_1127_NUCLEAR|WMD|REFUGEES|FOOD_SECURITY|SECURITY_SERVICES|WB_2433_CONFLICT_AND_VIOLENCE|SEIGE|BLOCKADE|EVACUATION|HEALTH_PANDEMIC|SANCTIONS)$/;

// Category → the themes that put a record there, first match wins (order matters:
// a cyber story with MILITARY in its body is still a cyber story).
const CATEGORY = [
  ['cyber', /^CYBER_ATTACK$/],
  ['nuclear', /^(WB_1127_NUCLEAR|WMD)$/],
  ['terror', /^TERROR$/],
  ['outage', /^POWER_OUTAGE$/],
  ['disaster', /^(NATURAL_DISASTER[A-Z_]*|MANMADE_DISASTER[A-Z_]*|EVACUATION)$/],
  ['conflict', /^(ARMEDCONFLICT|MILITARY|KILL|WB_2433_CONFLICT_AND_VIOLENCE|SEIGE|BLOCKADE|SECURITY_SERVICES)$/],
  ['unrest', /^(PROTEST|REFUGEES)$/],
  ['health', /^(HEALTH_PANDEMIC|FOOD_SECURITY)$/],
  ['sanctions', /^SANCTIONS$/]
];
// Headline words that decide the category when the body themes are thin. Cyber first,
// because GKG tags few cyber stories (5 of 410 titled rows in one Nov 28 night slice).
const TITLE_CAT = [
  ['cyber', /\b(?:cyber[- ]?(?:attack\w*|incident\w*|espionage|intrusion|breach\w*)|hack(?:ed|ers?|ing)?|ransomware|data breach|breach(?:ed|es)?|ddos|malware|spyware|phishing|apt ?\d{1,3}|wiper|botnet|zero-day|cyberattaque\w*|piratage|hackeurs?)\b/i],
  ['nuclear', /\b(?:nuclear|radiation|radioactive|uranium|enrichment)\b/i],
  ['terror', /\b(?:terror\w*|suicide bomb\w*|jihadis\w*|isis|al-?qaeda|al-shabaab)\b/i],
  ['outage', /\b(?:blackout|power outage|power cut|grid failure|outage)\b/i],
  ['disaster', /\b(?:earthquake|quake|tsunami|flood\w*|wildfire|bushfire|hurricane|typhoon|cyclone|tornado|volcan\w+|landslide|eruption)\b/i],
  ['conflict', /\b(?:war|airstrikes?|air strikes?|missiles?|drones? strikes?|shelling|troops|offensive|ceasefire|military|clashes|killed|attack(?:ed|s)?|bombing|army|navy|frontline)\b/i],
  ['unrest', /\b(?:protests?|protesters|riots?|unrest|coup|demonstrat\w+)\b/i]
];
// Per-category caps on the pool. Sized from real slices so the pool blob stays ~2 MB.
const CAPS = { conflict: 2400, cyber: 900, disaster: 900, terror: 600, unrest: 500,
  nuclear: 300, outage: 300, health: 300, sanctions: 200, other: 300 };

function unzipFirst(buf) {
  if (buf.length < 30 || buf.readUInt32LE(0) !== 0x04034b50) throw new Error('not a zip');
  const method = buf.readUInt16LE(8);
  const compSize = buf.readUInt32LE(18);
  const nameLen = buf.readUInt16LE(26), extraLen = buf.readUInt16LE(28);
  const start = 30 + nameLen + extraLen;
  const data = buf.slice(start, start + compSize);
  return method === 8 ? zlib.inflateRawSync(data) : data;
}

function stampOf(ms) {
  const d = new Date(ms - (ms % SLOT_MS));
  const p = (x) => String(x).padStart(2, '0');
  return '' + d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) + p(d.getUTCHours()) + p(d.getUTCMinutes()) + '00';
}
function msOf(stamp) {
  const s = String(stamp);
  return Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12), +s.slice(12, 14) || 0);
}
// The n newest 15-minute stamps GDELT has probably published (it runs ~15–25 min behind).
function recentStamps(n, now = Date.now(), lagMin = 20) {
  const top = msOf(stampOf(now - lagMin * 60 * 1000));
  return Array.from({ length: n }, (_, i) => stampOf(top - i * SLOT_MS));
}
function sliceUrl(stamp) {
  return `https://storage.googleapis.com/data.gdeltproject.org/gdeltv2/${stamp}.gkg.csv.zip`;
}

// V2Locations (col 10): type#name#cc#adm1#adm2#lat#lon#fid#offset;… type 1=country 2=US state/ADM1 3+=city
// The article's main country is the one most of its places are in (ties: named first);
// within it the most exact place, named earliest. One stray "Kremlin" in a story about
// the UK no longer moves the dot to Moscow.
function bestLoc(v2) {
  const locs = [];
  for (const l of String(v2 || '').split(';')) {
    const p = l.split('#'); if (p.length < 9) continue;
    const t = parseInt(p[0], 10) || 0, lat = parseFloat(p[5]), lon = parseFloat(p[6]);
    if (!isFinite(lat) || !isFinite(lon)) continue;
    locs.push({ score: t >= 3 ? 3 : t, name: p[1], cc: p[2], adm1: p[3] || '', lat, lon, off: parseInt(p[8], 10) || 0 });
  }
  if (!locs.length) return null;
  const n = {}, first = {};
  for (const l of locs) { n[l.cc] = (n[l.cc] || 0) + 1; if (!(l.cc in first) || l.off < first[l.cc]) first[l.cc] = l.off; }
  const main = Object.keys(n).sort((a, b) => n[b] - n[a] || first[a] - first[b])[0];
  const best = locs.filter(l => l.cc === main).sort((a, b) => b.score - a.score || a.off - b.off)[0];
  const { off, ...out } = best;
  return out;
}

// V2Themes "THEME,offset;THEME,offset;…" → { THEME: count } for tracked themes only.
function themeCounts(v2themes) {
  const out = {};
  for (const part of String(v2themes || '').split(';')) {
    const name = part.split(',')[0];
    if (name && TRACKED.test(name)) out[name] = (out[name] || 0) + 1;
  }
  return out;
}

// "breach" alone is cyber only when it is not a blockade, a ceasefire or a levee.
const NOT_CYBER_BREACH = /\bbreach\w*\b[^.]{0,40}\b(?:blockade|ceasefire|truce|levee|dam|dyke|border|lines?|contract|agreement|deal|duty|trust|rules|protocol|wall|perimeter)\b|\b(?:blockade|ceasefire|truce|levee|dam|border|contract)\b[^.]{0,30}\bbreach/i;
const CYBER_STRONG = /\b(?:cyber[- ]?(?:attack\w*|incident\w*|espionage|intrusion)|hack(?:ed|ers?|ing)?|ransomware|data breach|ddos|malware|spyware|phishing|apt ?\d{1,3}|wiper|botnet|zero-day|cyberattaque\w*|piratage|hackeurs?)\b/i;
const NOT_NEWS = /\b(?:cyber ?monday|black friday|deals?|sale|coupons?|discount|review:|best \w+ (?:to buy|of 20\d\d)|horoscope|recipe)\b/i;
function categoryOf(title, tc) {
  if (NOT_NEWS.test(title)) return null;
  for (const [cat, re] of TITLE_CAT) if (re.test(title)) {
    // a headline word alone is enough for cyber (GKG under-tags it); the others need
    // at least one matching body theme or two of any tracked theme
    if (cat === 'cyber') { if (CYBER_STRONG.test(title) || !NOT_CYBER_BREACH.test(title)) return cat; continue; }
    const themed = Object.keys(tc).some(k => (CATEGORY.find(c => c[0] === cat) || [, /^$/])[1].test(k));
    if (themed || Object.values(tc).reduce((a, b) => a + b, 0) >= 2) return cat;
  }
  let best = null, bestN = 0;
  for (const [cat, re] of CATEGORY) {
    let n = 0; for (const [k, v] of Object.entries(tc)) if (re.test(k)) n += v;
    if (n >= 3 && n > bestN) { best = cat; bestN = n; }
  }
  return best;
}

function weightOf(title, tc, cat) {
  let w = 0; for (const v of Object.values(tc)) w += v;
  w = Math.min(w, 30);
  if (cat && (TITLE_CAT.find(c => c[0] === cat) || [, /^$/])[1].test(title)) w += 10;
  return w;
}

const clean = (s) => String(s || '')
  .replace(/&#x([0-9a-f]{1,6});/gi, (m, h) => { const n = parseInt(h, 16); return n > 31 && n < 0x110000 ? String.fromCodePoint(n) : ' '; })
  .replace(/&#(\d{1,7});/g, (m, d) => { const n = +d; return n > 31 && n < 0x110000 ? String.fromCodePoint(n) : ' '; })
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
// strip tracking parameters so the same story under two query strings is one URL
const cleanUrl = (u) => { const s = String(u || ''); const q = s.indexOf('?'); return (q > 0 && /utm_|fbclid|ocid|cmpid/i.test(s.slice(q)) ? s.slice(0, q) : s).slice(0, 400); };

function titleKey(t) {
  return String(t).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 70);
}

// One GKG file (tab-separated text) → compact records worth keeping.
// { t title, u url, d domain, s seen stamp, la, lo, n place, cc, a adm1, p precision 1–3,
//   tc theme counts, tn tone, c category, w weight, k copies }
function parseSlice(text, opts = {}) {
  const keepAll = !!opts.keepAll;
  const out = [];
  for (const line of String(text).split('\n')) {
    const c = line.split('\t'); if (c.length < 27) continue;
    const m = (c[26] || '').match(/<PAGE_TITLE>([^<]*)<\/PAGE_TITLE>/);
    const title = clean(m ? m[1] : ''); if (title.length < 12) continue;
    const loc = bestLoc(c[10]); if (!loc) continue;
    const tc = themeCounts(c[8]);
    const cat = categoryOf(title, tc);
    if (!cat && !keepAll) continue;
    out.push({
      t: title.slice(0, 220), u: cleanUrl(c[4]), d: String(c[3] || '').slice(0, 60), s: String(c[1] || '').slice(0, 14),
      la: Math.round(loc.lat * 1e4) / 1e4, lo: Math.round(loc.lon * 1e4) / 1e4, n: loc.name.slice(0, 80), cc: loc.cc, a: loc.adm1, p: loc.score,
      tc, tn: Math.round((parseFloat(String(c[15] || '').split(',')[0]) || 0) * 10) / 10,
      c: cat || 'other', w: weightOf(title, tc, cat), k: 1
    });
  }
  return out;
}

// Merge fresh records into the pool: drop what is older than POOL_HOURS, fold copies
// (same headline) into one record, cap each category by weight. Returns a new array.
function mergePool(pool, fresh, now = Date.now(), hours = POOL_HOURS, caps = CAPS) {
  const floor = stampOf(now - hours * 3600e3);
  const byKey = new Map();
  for (const r of [...(pool || []), ...(fresh || [])]) {
    if (!r || !r.t || String(r.s) < floor) continue;
    const k = titleKey(r.t);
    const ex = byKey.get(k);
    if (!ex) { byKey.set(k, { ...r, k: r.k || 1 }); continue; }
    ex.k += r.k || 1;
    if (r.p > ex.p) { ex.la = r.la; ex.lo = r.lo; ex.n = r.n; ex.cc = r.cc; ex.a = r.a; ex.p = r.p; }
    if (String(r.s) > String(ex.ls || ex.s)) ex.ls = r.s;   // latest copy seen
    ex.w = Math.max(ex.w, r.w);
  }
  const byCat = {};
  for (const r of byKey.values()) (byCat[r.c] = byCat[r.c] || []).push(r);
  const out = [];
  for (const [cat, list] of Object.entries(byCat)) {
    const cap = caps[cat] != null ? caps[cat] : (caps.other || 0);
    if (list.length > cap) list.sort((a, b) => (b.w + 4 * Math.log2(1 + b.k)) - (a.w + 4 * Math.log2(1 + a.k)) || (String(b.s) > String(a.s) ? 1 : -1));
    out.push(...list.slice(0, cap));
  }
  return out;
}

// ── story clustering for display ─────────────────────────────
const STOP = new Set(('the a an of in on at to for and or as by from with after over into amid says say said is are was were be has ' +
  'have new its it this that will not but more than up out about who what how why when live news latest update updates video ' +
  'de la le les des du et en un une el los las del y que por para con il di da').split(' '));
function words(t) {
  const toks = titleKey(t).replace(/\bu s\b/g, 'us').split(' ').filter(w => w.length > 1 && !STOP.has(w));
  const out = new Set(toks.filter(w => w.length > 2 || /^[a-z]{2}$/.test(w) && w !== 'us'));
  // pairs of neighbours ("air force", "cloud one") are what tell two stories apart
  for (let i = 0; i + 1 < toks.length; i++) out.add(toks[i] + '_' + toks[i + 1]);
  return [...out];
}
// Word rarity across a set of headlines (pass the whole pool, so "cyber" is common and
// "DWP" is rare even when only cyber stories are being clustered).
function docFreq(recs) {
  const df = new Map();
  for (const r of recs) for (const w of words(r.t)) df.set(w, (df.get(w) || 0) + 1);
  return { df, N: Math.max(1, recs.length) };
}
// Greedy clustering with a token index and IDF weights: a record joins the cluster of the
// same category whose shared words carry at least `min` of the lighter side's weight,
// with at least one shared rare word ("DWP", "air force"), within `hours` of it.
function cluster(recs, opts = {}) {
  const min = opts.min || 0.3, hours = opts.hours || 36;
  const docs = recs.map(r => words(r.t));
  const { df, N } = opts.freq || docFreq(recs);
  const idf = (w) => Math.log((N + 1) / ((df.get(w) || 0) + 0.5));
  const rare = Math.log((N + 1) / (Math.max(2, N * 0.02) + 0.5));   // in fewer than ~2% of headlines
  const wt = (w) => (w.includes('_') ? 0.5 : 1) * idf(w);
  const uni = (ws) => ws.reduce((a, w) => a + (w.includes('_') ? 0 : idf(w)), 0);
  const overlap = (ws, set, base) => {
    let shared = 0, hasRare = false;
    for (const w of ws) if (set.has(w)) { shared += wt(w); if (idf(w) >= rare) hasRare = true; }
    return hasRare ? shared / Math.max(1e-9, base) : 0;
  };
  const clusters = [];
  const index = new Map();          // word → cluster ids
  const order = recs.map((r, i) => i).sort((a, b) => (recs[b].w + Math.log2(1 + recs[b].k)) - (recs[a].w + Math.log2(1 + recs[a].k)));
  for (const i of order) {
    const r = recs[i], ws = docs[i];
    const mine = uni(ws);
    const cand = new Set();
    for (const w of ws) for (const id of (index.get(w) || [])) cand.add(id);
    let joined = null, bestScore = 0;
    for (const id of cand) {
      const c = clusters[id];
      if (c.cat !== r.c) continue;
      if (Math.abs(msOf(c.lead.s) - msOf(r.s)) > hours * 3600e3) continue;
      const score = overlap(ws, c.words, Math.min(mine, c.weight));
      if (score >= min && score > bestScore) { joined = c; bestScore = score; }
    }
    if (joined) {
      joined.items.push(r); joined.copies += r.k || 1;
      if (!joined.domains.includes(r.d) && joined.domains.length < 30) joined.domains.push(r.d);
      if (String(r.s) < joined.first) joined.first = String(r.s);
      if (String(r.ls || r.s) > joined.last) joined.last = String(r.ls || r.s);
      if (r.p > joined.lead.p && r.w >= joined.lead.w - 5) joined.lead = r;
      joined.members.push(ws);
      continue;
    }
    const id = clusters.length;
    const c = { id, cat: r.c, lead: r, items: [r], copies: r.k || 1, domains: [r.d], first: String(r.s), last: String(r.ls || r.s), words: new Set(ws), weight: mine, members: [ws] };
    clusters.push(c);
    for (const w of ws) { if (!index.has(w)) index.set(w, []); index.get(w).push(id); }
  }
  // Second pass: a small cluster whose own words match a bigger one folds into it
  // (the first pass only compares one headline at a time). Candidates come from a word
  // index, so this stays near-linear on a few thousand clusters.
  const live = clusters.slice().sort((a, b) => b.items.length - a.items.length);
  const rank = new Map(live.map((c, i) => [c.id, i]));
  // A cluster of 3+ headlines is matched on words that at least two of them use; a
  // smaller one on its lead's words. (Learning every joined word drifted: one AP news
  // summary swallowed 2,381 headlines in a test on real data.)
  for (const c of live) {
    if (c.members.length < 3) { c.all = c.words; continue; }
    const n = new Map(); for (const ws of c.members) for (const w of ws) n.set(w, (n.get(w) || 0) + 1);
    c.all = new Set([...c.words, ...[...n].filter(([, k]) => k >= 2).map(([w]) => w)]);
  }
  const byWord = new Map();
  for (const c of live) for (const w of c.all) if (idf(w) >= rare) { if (!byWord.has(w)) byWord.set(w, []); byWord.get(w).push(c); }
  const gone = new Set();
  for (let i = live.length - 1; i > 0; i--) {
    const small = live[i];
    const ws = [...small.words];
    const seen = new Set();
    let target = null, best = 0;
    for (const w of ws) for (const big of (byWord.get(w) || [])) {
      if (big === small || seen.has(big.id) || gone.has(big.id) || rank.get(big.id) >= i || big.cat !== small.cat) continue;
      seen.add(big.id);
      if (Math.abs(msOf(big.lead.s) - msOf(small.lead.s)) > hours * 3600e3) continue;
      const sc = overlap(ws, big.all, Math.min(uni(ws), big.weight));
      if (sc >= min + 0.05 && sc > best) { best = sc; target = big; }
    }
    if (!target) continue;
    target.items.push(...small.items); target.copies += small.copies;
    for (const d of small.domains) if (!target.domains.includes(d) && target.domains.length < 30) target.domains.push(d);
    if (small.first < target.first) target.first = small.first;
    if (small.last > target.last) target.last = small.last;
    gone.add(small.id);
  }
  // The headline shown for a cluster is its most typical one (the words most of its
  // headlines share), not the first or loudest: a junk headline that happened to be
  // heaviest no longer fronts a 27-outlet story.
  return live.filter(c => !gone.has(c.id)).map(c => {
    if (c.items.length >= 3) {
      const n = new Map();
      const per = c.items.map(r => words(r.t).filter(w => !w.includes('_')));
      for (const ws of per) for (const w of ws) n.set(w, (n.get(w) || 0) + 1);
      let best = -1;
      c.items.forEach((r, i) => {
        const ws = per[i]; if (!ws.length) return;
        const sc = ws.reduce((a, w) => a + n.get(w), 0) / Math.sqrt(ws.length) + 0.5 * r.p;
        if (sc > best) { best = sc; c.lead = r; }
      });
    }
    delete c.members; delete c.all; return c;
  });
}

// Biggest stories of the window first: more outlets, heavier themes, fresher.
function rankClusters(clusters, now = Date.now()) {
  for (const c of clusters) {
    const ageH = Math.max(0, (now - msOf(c.last)) / 3600e3);
    const sources = new Set(c.domains).size;
    c.sources = sources;
    c.score = 3 * Math.log2(1 + sources) + Math.log2(1 + c.copies) + Math.log2(1 + c.lead.w) + 3 * Math.exp(-ageH / 8);
  }
  return clusters.sort((a, b) => b.score - a.score);
}

// Hours the pool really covers, from its oldest to its newest stamp (rounded down),
// so a label never claims 24 h while the store is still filling.
function windowHours(stamps) {
  if (!stamps || !stamps.length) return 0;
  const sorted = [...stamps].sort();
  return Math.floor((msOf(sorted[sorted.length - 1]) + SLOT_MS - msOf(sorted[0])) / 3600e3);
}
// Hours of the last 24 the pool really holds, counted back from its newest slice, so
// gaps do not count and a label never says 24 h while the store is still filling.
function coveredHours(stamps, hours = 24) {
  if (!stamps || !stamps.length) return 0;
  const newest = [...stamps].sort().pop();
  const floor = stampOf(msOf(newest) - hours * 3600e3 + SLOT_MS);
  return Math.floor(new Set(stamps.filter(s => s >= floor && s <= newest)).size / 4);
}

// p213: cyber stories are kept longer than the 26 h pool, because a breach is still news a week on.
const CYBER_DAYS = 14;
const CYBER_CAP = 3000;
function mergeCyber(archive, fresh, now = Date.now()) {
  return mergePool(archive, (fresh || []).filter(r => r && r.c === 'cyber'), now, CYBER_DAYS * 24, { cyber: CYBER_CAP });
}

module.exports = { SLOT_MS, POOL_HOURS, CAPS, CYBER_DAYS, CYBER_CAP, mergeCyber, unzipFirst, stampOf, msOf, recentStamps, sliceUrl, bestLoc,
  themeCounts, categoryOf, weightOf, titleKey, parseSlice, mergePool, words, docFreq, cluster, rankClusters,
  windowHours, coveredHours };
