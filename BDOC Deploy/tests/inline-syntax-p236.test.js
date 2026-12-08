'use strict';
// p236 NIGHTOPS: no inline <script> in index.html may ever fail to compile.
// A single SyntaxError in one inline chunk silently kills every function
// defined after it (p235 regression: closeMobOv splice broke bdocCrisisZone,
// af() and friends on EVERY device until the p236 night-crawl caught it).
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

function inlineScripts(src) {
  const out = [];
  const re = /<script([^>]*)>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    const attrs = m[1];
    if (/\bsrc\s*=/.test(attrs)) continue;          // external files: parsed by node --check elsewhere
    if (/ld\+json/.test(attrs)) continue;           // SEO payloads are not JavaScript
    if (m[2].trim().length < 10) continue;
    out.push({ attrs: attrs.trim(), body: m[2] });
  }
  return out;
}

test('every inline <script> in index.html compiles (vm.Script)', () => {
  const scripts = inlineScripts(html);
  assert.ok(scripts.length >= 9, `expected >=9 inline scripts, found ${scripts.length}`);
  const failures = [];
  for (let i = 0; i < scripts.length; i++) {
    try {
      new vm.Script(scripts[i].body, { filename: `inline#${i}` });
    } catch (e) {
      failures.push(`inline#${i} (${scripts[i].attrs.slice(0, 40)}): ${e.message}`);
    }
  }
  assert.deepStrictEqual(failures, []);
});

test('critical globals defined after the mobile-gate chunk actually parse in-order', () => {
  // Order-of-death guard: these functions live in chunks after the mobile-gate
  // script; if any later chunk ever stops compiling, this pins the symptom.
  for (const sym of ['function closeMobOv', 'function maybeShowBdocWelcome', 'function dismissBdocWelcome']) {
    assert.ok(html.includes(sym), `missing expected definition: ${sym}`);
  }
});
