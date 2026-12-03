// p228 (blue-team pass, item 6) — TAK / CoT import against hostile but well-formed files.
//
// The fixtures in tests/fixtures/cot-hostile/ are committed on purpose, so this stays a regression
// test for the whole parse-and-render path:
//   entity-bomb.cot            "billion laughs" + an external entity (XXE) in a DOCTYPE
//   entity-bomb-lowercase.cot  the same trick spelled <!doctype / <!entity
//   hostile-events.cot         markup in callsigns and remarks (escaped and CDATA), bidi and C1
//                              characters, a 70 KB callsign, a 210 KB remark, a 10 KB uid, a 40-part
//                              type, NaN / Infinity / hex / out-of-range positions, '__proto__' and
//                              'constructor' uids, a 200 000-space run, a drawing, an alert + cancel.
// What must hold: DTDs are refused before the XML parser sees them; every string that reaches a label,
// popup, toast or the unit state is capped and carries no markup or invisible control characters; the
// popup HTML index.html builds from those records has no tag the file put there.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path'), vm = require('vm');
const { DOMParser } = require('./helpers/xml-dom');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const FIX = f => read(path.join('tests', 'fixtures', 'cot-hostile', f));
const HTML = read('index.html').replace(/\r\n/g, '\n');

const quiet = { log() {}, info() {}, warn() {}, error() {} };
const ctx = vm.createContext({ console: quiet, setTimeout, clearTimeout });
vm.runInContext(read('js/modules/battle-symbols.js'), ctx);
vm.runInContext(read('js/bdoc-cot-import.js'), ctx);
const S = ctx.BDOCSym, K = ctx.BDOCCot;
const parse = xml => K.parse(xml, { DOMParser, Sym: S });

// the page's own render helpers, taken from index.html as they ship
function block(start) {
  const i = HTML.indexOf(start); assert.ok(i >= 0, 'index.html still has ' + start);
  return HTML.slice(i, HTML.indexOf('\n}\n', i) + 3);
}
function line(start) {
  const i = HTML.indexOf(start); assert.ok(i >= 0, 'index.html still has ' + start);
  return HTML.slice(i, HTML.indexOf('\n', i) + 1);
}
const R = vm.createContext({ battleColor: '#E8B349' });
vm.runInContext([line('function esc(s){'), line('const _cotR=(k,v)=>'), block('function _cotMarkerSVG(s){'),
  block('function _cotMarkerMeta(r){'), block('function buildEntityPopup(opts){'),
  'this.esc=esc;this._cotMarkerSVG=_cotMarkerSVG;this._cotMarkerMeta=_cotMarkerMeta;this.buildEntityPopup=buildEntityPopup;'].join('\n'), R);

// eslint-disable-next-line no-control-regex
const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069\uFEFF]/;
const MARKUP = /[<>&"'`\\]/;

test('a DOCTYPE with nested entities and an external entity is refused before parsing', () => {
  for (const f of ['entity-bomb.cot', 'entity-bomb-lowercase.cot']) {
    const t0 = Date.now();
    const r = parse(FIX(f));
    assert.match(String(r.error), /DOCTYPE or entities/, f);
    assert.equal(r.records.length, 0, f);
    assert.ok(Date.now() - t0 < 200, f + ' must be refused at once, not expanded');
  }
});

test('the browser parser is never handed a DTD: the check runs before DOMParser', () => {
  let called = 0;
  class Spy { parseFromString() { called++; throw new Error('should not run'); } }
  const r = K.parse(FIX('entity-bomb.cot'), { DOMParser: Spy, Sym: S });
  assert.ok(r.error);
  assert.equal(called, 0);
});

const t0 = Date.now();
const H = parse(FIX('hostile-events.cot'));
const ms = Date.now() - t0;

test('the hostile file opens cleanly and quickly', () => {
  assert.equal(H.error, null);
  assert.ok(ms < 3000, 'parse took ' + ms + ' ms');
  assert.equal(H.total, 17);
});

test('bad positions, oversized uid/type, drawings and cancelled alerts are skipped, not placed', () => {
  const uids = H.records.map(r => r.uid);
  for (const u of ['nan-1', 'hex-1', 'range-1', 'zero-1', 'drawing', 'cancel-me', 'big-type']) assert.ok(!uids.includes(u), u + ' must not be placed');
  assert.ok(!uids.some(u => u.length > 128), 'no uid over 128 characters');
  assert.equal(H.skipped.position, 4);
  assert.equal(H.skipped.type, 1);
  assert.equal(H.skipped.drawing, 1);
  assert.equal(H.skipped.cancelled, 1);
  // a 10 KB uid is not a TAK uid: the event is still placed, but carries no uid back out
  const big = H.records.find(r => r.callsign === 'big uid');
  assert.ok(big && big.uid === '');
  // '__proto__' and 'constructor' are just strings
  assert.ok(uids.includes('__proto__') && uids.includes('constructor'));
  assert.equal(Object.prototype.polluted, undefined);
});

test('every string that can reach the page is capped and inert', () => {
  assert.ok(H.records.length >= 9);
  for (const r of H.records) {
    for (const k of ['callsign', 'label', 'designation', 'higher']) {
      const v = r[k];
      if (v == null || v === '') continue;
      assert.ok(v.length <= 40, `${r.uid} ${k} is ${v.length} chars`);
      assert.doesNotMatch(v, MARKUP, `${r.uid} ${k}: ${v}`);
      assert.doesNotMatch(v, INVISIBLE, `${r.uid} ${k} has an invisible control character`);
    }
    assert.ok((r.comment || '').length <= 1000, `${r.uid} comment is ${(r.comment || '').length} chars`);
    assert.doesNotMatch(r.comment || '', INVISIBLE, `${r.uid} comment has an invisible control character`);
    assert.doesNotMatch(r.uid || '', INVISIBLE);
    if (r.kind === 'unit') {
      const st = K.unitState(r, S, null, []);
      assert.ok(st, r.uid);
      for (const k of ['name', 'designation', 'higher']) {
        assert.ok((st[k] || '').length <= 40);
        assert.doesNotMatch(st[k] || '', MARKUP, `${r.uid} unit ${k}`);
      }
      assert.match(st.custom || 'S', /^[A-Z0-9*-]*$/);
    }
  }
  const xss1 = H.records.find(r => r.uid === 'xss-1');
  assert.equal(xss1.callsign, 'img src=x onerror=alert(1)');   // shown as words, never as a tag
  const rlo = H.records.find(r => r.uid === 'rlo-1');
  assert.equal(rlo.comment.includes('line1') && rlo.comment.includes('line2'), true);
});

test('the popup HTML index.html builds from these records carries no tag from the file', () => {
  const ownTags = /^<\/?(div|b|br|span|button|svg|path|text)\b/;
  let checked = 0;
  for (const r of H.records) {
    const meta = r.kind === 'marker' ? R._cotMarkerMeta(r) : { popupTitle: r.callsign, popupSubtitle: 'unit', comment: r.comment, popupExtras: '' };
    const html = R.buildEntityPopup({ title: meta.popupTitle, subtitle: meta.popupSubtitle, lat: r.lat, lon: r.lon, comment: meta.comment, color: '#E8B349', extras: meta.popupExtras });
    const svg = r.style ? R._cotMarkerSVG(r.style) : '';
    for (const out of [html, svg]) {
      for (const tag of out.match(/<[^>]*>/g) || []) {
        assert.match(tag, ownTags, `${r.uid}: unexpected tag ${tag.slice(0, 80)}`);
        assert.doesNotMatch(tag, /alert\(|javascript:|onerror|onload/i, `${r.uid}: ${tag.slice(0, 80)}`);
      }
    }
    checked++;
  }
  assert.equal(checked, H.records.length);
});

test('event and size caps still hold (2001 events, 8 MB)', () => {
  const one = '<event version="2.0" uid="u%d" type="b-m-p-s-p-loc" time="2026-12-03T00:00:00Z"><point lat="1" lon="1"/></event>';
  const many = '<events>' + Array.from({ length: K.MAX_EVENTS + 1 }, (_, i) => one.replace('%d', i)).join('') + '</events>';
  const r = parse(many);
  assert.equal(r.records.length, K.MAX_EVENTS);
  assert.equal(r.skipped.limit, 1);
  assert.match(String(parse('<events>' + ' '.repeat(K.MAX_BYTES) + '</events>').error), /larger than 8 MB/);
});
