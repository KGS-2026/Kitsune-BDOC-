#!/usr/bin/env bash
# p232 self-test for the Netlify deploy gate (scripts/netlify-gate.sh).
#
#   bash scripts/test-deploy-gate.sh [REF]      REF defaults to HEAD
#
# Builds throwaway git worktrees of REF, copies in this checkout's gate script, and
# runs the gate exactly the way Netlify does (from "BDOC Deploy", as the build
# command). It expects:
#   1. clean tree                          -> gate passes  (Netlify would publish)
#   2. a JS syntax error planted           -> gate blocks
#   3. a failing test planted              -> gate blocks
#   4. a production-style secret in the    -> gate passes, and a planted test proves
#      environment                            the secret never reached the test code
# Needs node + python3. For REF with the Stripe webhook tests (p228 and later) the
# runtime packages must be installed first, as Netlify and CI do:
#   (cd "BDOC Deploy" && npm ci --omit=dev --ignore-scripts)
# This checkout's node_modules is linked into each worktree. Nothing is committed,
# pushed or deployed; the worktrees are removed at the end.
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REF="${1:-HEAD}"
SITE="BDOC Deploy"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/bdoc-gate-test.XXXXXX")"
LOGS="$TMP/logs"; mkdir -p "$LOGS"
results=(); bad=0

cleanup() {
  for wt in "$TMP"/wt-*; do
    [ -d "$wt" ] && git -C "$ROOT" worktree remove --force "$wt" >/dev/null 2>&1
  done
  git -C "$ROOT" worktree prune >/dev/null 2>&1
  case "$TMP" in /tmp/bdoc-gate-test.*|"${TMPDIR:-/tmp}"/bdoc-gate-test.*) rm -rf -- "$TMP" ;; esac
}
trap cleanup EXIT

make_tree() {   # $1 = case name; prints the worktree path
  local wt="$TMP/wt-$1"
  git -C "$ROOT" worktree add --detach --quiet "$wt" "$REF" || return 1
  cp "$ROOT/scripts/netlify-gate.sh" "$wt/scripts/netlify-gate.sh"
  if [ -d "$ROOT/$SITE/node_modules" ] && [ ! -e "$wt/$SITE/node_modules" ]; then
    ln -s "$ROOT/$SITE/node_modules" "$wt/$SITE/node_modules"
  fi
  echo "$wt"
}

run_gate() {    # $1 = worktree, $2 = log file; extra env via the caller
  (cd "$1/$SITE" && bash ../scripts/netlify-gate.sh) > "$2" 2>&1
}

expect() {      # $1 = case, $2 = want (pass|block), $3 = exit code, $4 = log
  local got=pass; [ "$3" -ne 0 ] && got=block
  if [ "$got" = "$2" ]; then results+=("ok    $1: gate ${got}ed as expected")
  else results+=("FAIL  $1: wanted gate to $2, it ${got}ed (log: $4)"); bad=1; fi
}

echo "Deploy gate self-test on $(git -C "$ROOT" rev-parse --short "$REF") ($REF)"
[ -d "$ROOT/$SITE/node_modules" ] || echo "note: no $SITE/node_modules here; tests that need runtime packages will fail (see header)."

# 1. clean tree
wt=$(make_tree clean) || { echo "could not create worktree for $REF"; exit 2; }
run_gate "$wt" "$LOGS/1-clean.log"; expect "1 clean tree" pass $? "$LOGS/1-clean.log"

# 2. planted JS syntax error in a shipped module
wt=$(make_tree syntax)
target=$(cd "$wt/$SITE" && ls js/*.js | head -1)
printf '\nfunction gateSelfTest( {\n' >> "$wt/$SITE/$target"
run_gate "$wt" "$LOGS/2-syntax.log"; rc=$?
expect "2 syntax error in $target" block $rc "$LOGS/2-syntax.log"
grep -q "FAIL: $SITE/$target" "$LOGS/2-syntax.log" || { results+=("FAIL  2: log does not name $target"); bad=1; }

# 3. planted failing test
wt=$(make_tree failtest)
cat > "$wt/$SITE/tests/zz-gate-selftest.test.js" <<'JS'
'use strict';
const test = require('node:test'); const assert = require('node:assert');
test('p232 gate self-test: this test is planted to fail', () => { assert.equal(1, 2); });
JS
run_gate "$wt" "$LOGS/3-failtest.log"; expect "3 failing test" block $? "$LOGS/3-failtest.log"

# 4. secrets in the build environment never reach the checks
wt=$(make_tree secrets)
cat > "$wt/$SITE/tests/zz-gate-env.test.js" <<'JS'
'use strict';
const test = require('node:test'); const assert = require('node:assert');
test('p232 gate self-test: build secrets are scrubbed before the checks run', () => {
  for (const k of ['STRIPE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'NETLIFY_AUTH_TOKEN', 'GATE_CANARY']) {
    assert.equal(process.env[k], undefined, k + ' leaked into the test run');
  }
});
JS
( export STRIPE_SECRET_KEY="gate-canary-not-a-key" SUPABASE_SERVICE_ROLE_KEY="gate-canary-not-a-key" \
         NETLIFY_AUTH_TOKEN="gate-canary-not-a-key" GATE_CANARY=1 CONTEXT=production BRANCH=main
  run_gate "$wt" "$LOGS/4-secrets.log" ); rc=$?
expect "4 build secrets scrubbed" pass $rc "$LOGS/4-secrets.log"

echo; printf '%s\n' "${results[@]}"
if [ "$bad" -ne 0 ]; then
  echo; echo "Self-test FAILED. Logs kept in $LOGS:"; trap - EXIT
  for wt in "$TMP"/wt-*; do git -C "$ROOT" worktree remove --force "$wt" >/dev/null 2>&1; done
  git -C "$ROOT" worktree prune >/dev/null 2>&1
  exit 1
fi
echo; echo "Self-test passed: the gate publishes a clean tree and blocks broken ones."
