'use strict';
// p239: the context menu reveal must beat ANY stylesheet !important. A sheet rule
// parked #battle-ctx at left:-9999px while JS set inline 602px (inline loses to
// !important), leaving right-click 100% invisible on every platform — the real
// root cause behind the "right-click doesn't work" bug class (25-list #1/#12/#13).
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

test('showCtxMenu sets position with !important priority', () => {
  assert.ok(
    html.includes("ctxEl.style.setProperty('left',left+'px','important')"),
    'left setProperty !important missing'
  );
  assert.ok(
    html.includes("ctxEl.style.setProperty('top',top+'px','important')"),
    'top setProperty !important missing'
  );
  assert.ok(!html.includes("ctxEl.style.left=left+'px'"), 'unprotected assignment still present');
});
