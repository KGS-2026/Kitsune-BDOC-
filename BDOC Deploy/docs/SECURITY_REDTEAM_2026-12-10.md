# BDOC RED TEAM REPORT — 2026-12-10 (XR wave, build p246 baseline)
Classification: INTERNAL (served 404 via /docs/* rule). Four parallel breach crews (client-XSS, server/authz,
transport/supply-chain, desktop/PWA) + personal verification of every P0/P1 claim. 33 findings, 0 regressions.

## REGRESSION GUARDS HELD (October armor intact)
404-leak wall 24/24 paths · HSTS preload · COOP/CORP · SRI 9 hashes · esc() field coverage (situations,
AIS popups, ticker, gov-alerts) · COT import caps · DOMPurify SRI pin · service-role key not client-reachable ·
no sk_live/plaintext creds in tree · CI gitleaks+CodeQL SHA-pinned · nodeIntegration=false/contextIsolation=true/
webSecurity=true · setWindowOpenHandler deny+openExternal · JWT kept out of Cache Storage keys.

## P0 — ACT THIS WEEK
### P0-1 · profiles.tier SELF-ESCALATION (XR-server-01/07) [PERSONALLY VERIFIED: 001 policy has no column restriction]
Any signed-in user can PATCH own tier→enterprise via anon key IF migrations 002/004 never ran in prod.
004 header itself records 003 was absent 2026-11-19 ⇒ 002 status unconfirmed. Consent timestamp backdating same hole.
ACTION (user, 60s): paste docs/security-audit.sql §0a query into Supabase SQL Editor → expect ONLY display_name
writable; tier/stripe_customer_id/is_admin rows = hole open ⇒ run supabase/migrations/004_security_baseline.sql.
Stop-gap one-liner: REVOKE UPDATE (marketing_consent_at) ON public.profiles FROM authenticated;

### P0-2 · InfoBox iframe = XSS→ACCOUNT-TAKEOVER AMPLIFIER (XR-client-01/02/04) [VERIFIED: sandbox line]
js/cesium-init.js:178 sets sandbox "allow-same-origin allow-scripts ..." ⇒ any HTML reaching entity.description
(KML import CDATA, future DB-backed situations, DOMPurify-before-load race) executes in FULL parent origin and
reads window.parent.localStorage ⇒ Supabase session theft. CSP Report-Only ⇒ no backstop.
FIX (flagship, ~70 LOC): drop allow-scripts; postMessage bridge ({type:'zoom'|'select',...}) listening in parent;
sanHTML fallback is currently raw String() passthrough (lie in comment) — interim strip-tags shipped p247.
Interim hardening shipped p247: sanHTML strip-tags fallback.

### P0-3 · ELECTRON 31.7.7 = Chromium 126 EOL (XR-desk-01) [VERIFIED: lockfile]
CVE-2025-2783 CISA-KERV Windows sandbox escape + 46 advisories; no auto-updater, no code-signing ⇒ 100% of
desktop users stranded on vulnerable builds; unsigned binaries train SmartScreen-bypass habit (trojan-APK analog).
FIX PATH: preload sendSync/require(net/os) blockers → IPC invoke wrappers (~1d) → electron@^36 → tag desktop-v8.4.0;
buy EV cert + Apple ID + electron-updater (boss procurement decision).

## P1 — ENFORCED-BACKSTOP + QUICK CLOSES
- CSP STUCK REPORT-ONLY SINCE p158 (88 builds): connect-src https: wildcard + unsafe-eval live; frame-ancestors
  unenforced (XFO covers). p247 ships Phase-1 enforced split (object-src/base-uri/form-action/frame-ancestors —
  zero-breaking). Roadmap: connect-src allowlist → SRI-on-Plausible → nonces via edge fn → eval never (Knockout).
- Plausible script loads WITHOUT SRI (only unprotected 3rd-party script) — supply-chain pivot into every page.
- ws≤8.22.2 GHSA-37g9-w4hg-h9qr memory-DoS (via mqtt, mesh listener) — npm audit fix.
- cross-spawn 7.0.6 CRIT + tar 6.2.1 CRIT+24HIGH (electron-builder toolchain; CI Windows cmd-injection, tar
  traversal) — electron-builder ^26 bump.
- proxy-ogimage second-fetch SSRF (og:image → 169.254.169.254, IMDSv2-dependent) — apply private-IP guard to img
  + redirect:'error' (~8 LOC, queued).
- proxy-overpass ?for=cable: RECON-gated ⇒ anonymous arbitrary 900s Overpass QL → mirror-ban/e DoS on cable
  layer — 8KiB body cap (queued).
- proxy-ip2location layer:null ⇒ anonymous drain of paid IP2LOCATION quota — gate to incidents tier (queued).

## P2/P3 — BACKLOG (details in crew transcripts /root/.hermes/cache/delegation/live/deleg_d662210c/task-*.log)
admin-user ?key= in query logs (header-only) · stripe-checkout raw SDK error echo (generic msg shipped p247) ·
SituationManager DB-migration = stored-XSS-by-construction (bridge kills amplifier) · sitrep-engine esc→safeUrl
for article URLs · bdoc-plan sanitizeSpec leaves popupTitle/Subtitle/comment/warning unwrapped · watchlist
onclick regex misses ;() → addEventListener refactor · guard.js Map.clear()-on-full rate-limit flush → LRU ·
desktop-release.yml mutable action tags → SHA pins (shipped p247) · cf-radar-embeds.json public (404 rule shipped
p247) · robotx.txt discloses /kgs-ops-console/ · COEP credentialless · function responses lack security headers
(_lib/security-headers.js) · toolsOnly IPC string-compare → URL-parse · PWA stale-users: UPDATE-READY toast +
no-cache SW + /official-app anti-phish page (user-facing, boss go) · unofficial-APK vacuum → future signed
APK/TWA (QB/WR receiver doctrine vehicle).

## DECISIONS FOR TRAVON
1. Paste the §0a SQL probe (60s) — tells us which universe we live in; then run 004 if hole confirmed.
2. Green-light p248 = InfoBox postMessage bridge (kills the ATO amplifier class).
3. Green-light Electron 36 upgrade branch (2 dev-days) + code-signing budget (EV cert + Apple $99/yr).
4. Optional nightly cron tightening (currently weekly autonomy + 5-min sentinel).
