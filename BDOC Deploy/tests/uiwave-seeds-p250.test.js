// p250 — UNEMPLOYMENT-ATTACK TRACKER SEEDS. The AP-confirmed AI-assisted wave on state
// unemployment systems enters BDOC's cyber map through curated seeds riding the standard
// pipeline (attackish → sectorOf → locate → dedupe → confidence). Contracts:
'use strict';
const { test } = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const LIB = require('../netlify/functions/_lib/cyber-incidents.js');
const FN = fs.readFileSync(path.join(ROOT, 'netlify', 'functions', 'cyber-incidents.js'), 'utf8');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SW = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');

const NINE = ['KS', 'MD', 'MO', 'NJ', 'PA', 'SC', 'SD', 'TX', 'WI'];

test('seeds: 18 items (9 states x 2 outlets) through the REAL build() → 9 state-level groups', () => {
  const now = Date.now();
  const seeds = LIB.curatedSeeds(now);
  assert.strictEqual(seeds.length, 18);
  const built = LIB.build(seeds, now);
  assert.strictEqual(built.length, 9);
  const states = built.map(g => g.place && g.place.state).sort();
  assert.deepStrictEqual(states, [...NINE].sort());
  for (const g of built) {
    assert.strictEqual(g.place.level, 'state', 'Census state-level placement');
    assert.strictEqual(g.sector, 'government');
    assert.strictEqual(g.confidence, 'multi', 'AP + SecurityWeek merge');
    assert.strictEqual(g.reports, 2);
    assert.strictEqual(g.origin, null, 'no actor on record → no origin arc (honesty rule)');
    assert.ok(Number.isFinite(g.place.lat) && Number.isFinite(g.place.lon));
    assert.ok(/unemployment/i.test(g.title));
  }
});

test('seeds: aging gate — retire after 45 days, none before publish', () => {
  const P = Date.parse('2026-12-10T14:55:00Z');
  assert.strictEqual(LIB.curatedSeeds(P).length, 18, 'live at publish');
  assert.strictEqual(LIB.curatedSeeds(P + 46 * 86400e3).length, 0, 'aged out');
});

test('collector splice: seeds feed the item stream before build()', () => {
  assert.ok(FN.includes('items.push(...lib.curatedSeeds(now));'));
});

test('ritual: SW v236, pill p250, changelog entry, prev chain intact', () => {
  assert.match(SW, /const SW_VERSION = 'bdoc-v236';/);
  assert.ok(SW.includes("// (prev) const SW_VERSION = 'bdoc-v235';"));
  assert.ok(HTML.includes('>BUILD p250<'));
  assert.ok(/ver:'p250 \(2026-12-10\) — UNEMPLOYMENT-ATTACK TRACKER'/.test(HTML));
});
