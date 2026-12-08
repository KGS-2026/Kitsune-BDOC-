'use strict';
// p238 MODAL PRECEDENCE — pins the two first-run fixes from the night modal matrix:
// (1) onboardVisible() must check the REAL phone-gate id 'mob-ov' ('mo' never existed,
//     so the weather card stacked on the phone gate);
// (2) maybeShowBdocWelcome() must defer while the first-run weather card lifecycle
//     is unresolved, so welcome + weather never own the stage together.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

test('onboardVisible checks the real phone gate id mob-ov', () => {
  const m = html.match(/for\(const id of\[[^\]]+\]\)/);
  assert.ok(m, 'visibility id list not found');
  assert.ok(m[0].includes('mob-ov'), 'mob-ov missing from modal visibility list');
  assert.ok(!m[0].includes("'mo',"), "stale 'mo' id still present");
});

test('welcome card defers while first-run lifecycle is unresolved', () => {
  const i = html.indexOf('function maybeShowBdocWelcome');
  assert.ok(i > 0);
  const body = html.slice(i, i + 1600);
  assert.ok(body.includes('bdoc_first_run_complete_v1'), 'completion-key guard missing');
  assert.ok(body.includes('bdoc_skip_first_run'), 'skip-key guard missing');
});

test('first-run card still writes BOTH exit keys (yes and no paths)', () => {
  const yes = html.indexOf('bdocFirstRunYes').constructor ? html.indexOf("getElementById('bdocFirstRunYes')") : -1;
  assert.ok(yes > 0);
  const region = html.slice(yes, yes + 2400);
  const sets = (region.match(/setItem\(FIRST_RUN_KEY,'1'\)/g) || []).length;
  assert.ok(sets >= 2, `expected >=2 FIRST_RUN_KEY writers in yes/no cluster, found ${sets}`);
});
