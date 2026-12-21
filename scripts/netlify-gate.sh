#!/usr/bin/env bash
# p232 deploy gate. Netlify runs this as the build command (BDOC Deploy/netlify.toml).
#
# Netlify publishes a deploy only when the build command exits 0. Before p232 there
# was no build command, so Netlify published every push to main, even one that CI
# had failed (ff969cb, Dec 3). Now the same checks CI runs (scripts/ci-validate.sh:
# syntax, inline scripts, CSS, JSON, the full test suite, the invariants and the
# secret scan) run inside the Netlify build. If any of them fails, the build fails
# and the last good deploy stays live. Nobody has to remember anything: every push,
# from Hermes, the laptop or anyone else, goes through it.
#
# The checks run with a scrubbed environment. Netlify hands the build its secrets
# (Stripe, Supabase, ...); the tests never need them and must never see them. This
# also makes the run match GitHub CI, which has no secrets either.
#
# There is deliberately no skip switch. To put an older build back, use Netlify's
# own rollback (Deploys -> pick a good deploy -> Publish deploy); that never builds.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SHORT="${COMMIT_REF:-$(git -C "$ROOT" rev-parse HEAD 2>/dev/null || echo unknown)}"
SHORT="${SHORT:0:7}"

echo "BDOC deploy gate: commit $SHORT, context ${CONTEXT:-local}, branch ${BRANCH:-$(git -C "$ROOT" rev-parse --abbrev-ref HEAD 2>/dev/null || echo '?')}"

missing=""
command -v node >/dev/null 2>&1 || missing="$missing node"
command -v python3 >/dev/null 2>&1 || missing="$missing python3"
if [ -n "$missing" ]; then
  echo "BDOC deploy gate: BLOCKED. Missing tools:$missing. Nothing was published."
  exit 1
fi
echo "BDOC deploy gate: node $(node --version), $(python3 --version 2>&1)"

env -i \
  PATH="$PATH" \
  HOME="${HOME:-/tmp}" \
  TMPDIR="${TMPDIR:-/tmp}" \
  LANG="${LANG:-C.UTF-8}" \
  LC_ALL="${LC_ALL:-C.UTF-8}" \
  TERM="${TERM:-dumb}" \
  bash "$ROOT/scripts/ci-validate.sh"
status=$?

if [ "$status" -ne 0 ]; then
  echo
  echo "BDOC deploy gate: BLOCKED. Checks failed on $SHORT (see above)."
  echo "Netlify will not publish this commit. The last good deploy stays live."
  echo "Fix it on a new commit, or run 'bash scripts/ci-validate.sh' locally to reproduce."
  exit 1
fi

echo
echo "BDOC deploy gate: all checks passed on $SHORT. Netlify may publish."
exit 0
