# BDOC SECURITY NIGHT-SHIFT BRIEF — night of 2026-12-10 → 2026-12-11
Prepared by Hermes (CISO function) per Travon's 01:48 directive: keep hunting attack vectors, review
OUR OWN AI-authored code for gaps, assume AI-driven adversaries, full accounting by morning.
Constraint honored: every lock ships through the normal release ritual (green suite → pin → verify)
so updatability is preserved — "locked, not frozen."

═══════════════════════════════════════════════════════════
PART 1 — STATE AT SHIFT START (already shipped before 01:48)
═══════════════════════════════════════════════════════════
• RED TEAM WAVE 1 (p247, 8850b81): 4 breach crews, 33 findings, ZERO regressions in October armor.
  Classified report: BDOC Deploy/docs/SECURITY_REDTEAM_2026-12-10.md (404-served, verified).
  Shipped: FIRST ENFORCED CSP IN BDOC HISTORY (phase-1: object-src/base-uri/form-action/
  frame-ancestors — live-verified in prod headers), cf-radar-embeds.json 404, sanHTML
  strip-tags fallback, stripe generic error, desktop-release.yml 3 actions SHA-pinned.
• NATION-STATE WAVE 2 (p248, 6807c08): MitM + Credential-Harvest playbooks delivered
  (DoS/APT crews declined attack-runbooks on principle → defender synthesis folded into master plan).
  Shipped: plausible.js SELF-HOSTED (was a dead 404 vendor path AND the only un-SRI third-party
  script = substitution→token+AOI harvest; bonus: analytics revived — was silently recording
  nothing), sitrep 5 anchor URLs → safeUrl scheme gate, electron loopback Host guard (DNS-rebind kill).
• CISO GOVERNING ARTIFACT: docs/SECURITY_MASTER_PLAN_2026-12-10.md — SOC2/ISO27001 control matrix,
  ZT-0→3 roadmap, $0–20/mo detection stack spec, five horizons (Fortify→See→Certify-Ready→Prove→Crown).
  KEY: our doctrine "we store nothing" is the strongest single control — breach blast radius = email+tier.

═══════════════════════════════════════════════════════════
PART 2 — SHIPPED DURING THE NIGHT WATCH
═══════════════════════════════════════════════════════════
• p249 NIGHT WATCH CLOSES (cb0d293, prod BUILD p249 / SW v235, suite 1619/0) — the five Wave-2
  quick-kills, LIVE-VERIFIED both directions on prod:
  1. proxy-ogimage SSRF: og:image URL (page-controlled) now passes the same public-host guard as
     the caller URL; BOTH fetches redirect:'error' (blind redirect chains were the hop-around).
  2. proxy-overpass 8 KiB body cap — verified: 9,000-byte farm query → 400; legit small
     query → 200 (mirror-ban/egress-abuse play closed WITHOUT hurting real users).
  3. proxy-ip2location gated to 'incidents' tier (was anonymous) — paid-quota drain play closed.
  4. admin-export key HEADER-ONLY (query form retired) — key no longer lands in edge logs/history.
     Evolved rls-p204 tests to enforce the stricter contract (valid-query-key now 403).
  5. MFA assurance check FAILS CLOSED (auth.js was: error ⇒ skip MFA; now: error ⇒ challenge).
     Subtle hole from Wave-1 fixed: stolen aal1 token of a 2FA user previously passed everywhere
     because no server-side aal assertion existed and the client check failed open.
  Pins: auth.js p230→p249 both sides; 6 new contracts tests/nightwatch-p249.test.js.
• Launch of three background audit crews (results pending, PART 3):
  AUDIT A — adversarial regression review of OUR OWN p244–p248 diffs (AI-author blind spots:
  swallowed exceptions, plausible.js bootstrap conflicts, CSP collateral, safeUrl coverage gaps).
  SIM B — AI-vs-AI: how an LLM-driven attacker farms the function surface (param juggling, cache
  keys, rate-topology, error oracles, bot-velocity tells) → hardening sheet.
  AUDIT C — security review of CLAUDE CODE's recent feature commits (innerHTML sinks, observers,
  postMessage flows, dev backdoors, dependency provenance) + sibling-handoff notes.

═══════════════════════════════════════════════════════════
PART 3 — AUDIT RESULTS (crews died on Anthropic credit wall ~06:52; A/C concluded inline by
Hermes at zero extra credit, B synthesized from tonight's collected evidence)
═══════════════════════════════════════════════════════════
AUDIT A — OUR OWN p244–p248 diffs (self-adversarial):
• FIXED p249.1 (bcb19eb): overpass GET-hydration cap parity — the ?data= URL path sidestepped
  my p249 body cap (cap ran before GET-param hydration). Now both paths 400 at 8 KiB.
• VERIFIED-CLEAN: plausible.js shim-vs-bundle (bundle drains queued calls, honors currentScript
  data-domain/data-api — no double-init, no orphan queue); borderBoost collection split (countries
  added before states; _neSplit arithmetic exact); sanHTML fallback (0 call sites — inert until used,
  now safe by default); CSP phase-1 collateral (object-src/form-approve/frame-ancestors vs actual
  usage: no <object>, no cross-site form posts; Electron top-level window unaffected by
  frame-ancestors — it scopes to framing, not windowing).
• DO-NOT-LOCK (preserved deliberately): script-src stays Report-Only (inline 767KB bootstrap +
  Cesium/Knockout eval need it — enforcement needs the nonce migration, planned H2); SW skipWaiting
  kept (XR-05 note on file — fix = controlled-update UX, not removal); admin 503-vs-403 semantics kept.
SIM B — AI-vs-AI hardening sheet (synthesized from tonight's verified evidence):
  Enemy doctrine: LLM agents read the public bundle, script loops against predictable JSON shapes,
  never tire, chain error-oracles. Concrete surfaces ranked:
  1. ERROR-ORACLE ENUMERATION: functions disclose distinct failure codes (ogimage miss('bad-url')/
     'http-403', admin 403/503, overpass 400/401) — an agent can map the auth/param shape cheaply.
     → cheap fix: unify public error vocab (next build).
  2. GOTRUE DIRECT-CALL: function-level rate limits never see /auth/v1/token — stuffing goes
     straight at Supabase. → configure GoTrue limits + Turnstile key (empty today = no captcha).
  3. RATE-FLUSH WINDOW (guard.js Map.clear-on-full): 20k chaff from rotating IPs resets buckets
     → then burst. → LRU eviction (specced, pending).
  4. PILL-POLLING DEPLOY-WATCH: BUILD pN in static HTML = free deploy telemetry for timing
     attacks vs cache-flush windows. → harmless alone; matters combined w/ #3.
  5. BOT-HUMIDITY (instrumentation wishlist): log UA+no-referrer+param-order-determinism +
     inter-request intervals per endpoint; agents show machine-perfect pacing — cheap Grafana
     signal once H2 aggregation lands.
AUDIT C — CLAUDE CODE's feature commits (p216–p226): RESULT: remarkably clean for feature-speed.
  Verified armor: alert webhooks HMAC-SHA256 signed (timingSafeEqual in use); SSRF defense IN
  DEPTH on subscriber URLs (https-only/no-creds/no-IP-literals/port-443/BAD_HOST suffix denylist
  at setup + SEND-TIME DNS re-resolution with private-IP refusal + redirect:'manual' + timeout);
  verification codes hashed w/ 5-tries cap + expiry; stop-links on crypto-random 18-byte tokens;
  analyst results escH()-wrapped at sinks; geosat innerHTML = static scaffolds only; localStorage
  JSON.parse guarded; no postMessage/window.open flows; no debug backdoors; zero package.json
  additions (dependency surface untouched).
  TWO LOW-grade notes for CC's workflow (sibling-handoff):
  a) TOCTOU window between DNS resolution and connect (rebind theory) — accepted risk, https+cert
     validation narrows it; consider connect-time IP pinning later.
  b) safeEq timing-safe compare is GOOD; mirror it everywhere (secret.js sameSecret lacks the
     length-short-circuit form? — verified fine, but adopt one shared util so future code
     can't reintroduce naive compares).
  Handoff to CC: keep shipping like this; consider a CI lint banning bare `href="'+esc(` patterns
  (safeUrl is the house rule) and a shared sanitize-utils import.

═══════════════════════════════════════════════════════════
PART 4 — OPEN FRONT (unchanged doors, boss decisions)
═══════════════════════════════════════════════════════════
• P0-1 TIER LOCKDOWN: awaits YOUR 60-second SQL probe (docs/security-audit.sql §0a in Supabase
  SQL editor) → then migration 004 run if hole confirmed. Can't be closed from here: prod DB access.
• P0-2 INFOBOX BRIDGE (p250 candidate, ~70 LOC): the account-takeover amplifier — sandbox
  allow-same-origin+allow-scripts stays until the postMessage bridge replaces 400+ inline handlers.
• P0-3 ELECTRON: unsigned, no updater, Chromium 126 EOL (KEV CVE-2025-2783). 2-day upgrade +
  signing budget decision. Top external risk to the BRAND (fake-APK vacuum real, crews detailed it).
• DETECTION STACK (H2): still blind by design — aggregation/canaries/baseline spec'd, not built.
• ADMITTED NON-GOALS (updatability preserved deliberately): script-src stays Report-Only until
  nonce migration (enforcing today would break inline bootstrap + Cesium/Knockout eval);
  SW skipWaiting kept (controlled-update UX first, XR-05); no auto-session-logout drama.

═══════════════════════════════════════════════════════════
PART 5 — TREND
═══════════════════════════════════════════════════════════
Tonight: 3 security waves + CISO artifact + UX-research program launched. Suite 1567→1619 (+52
contracts). Attack surface trend: EVERY anonymous function now either requires auth or has a
byte/resource cap; script supply chain 100% pinned-or-owned; first enforced CSP directives live.
Residual risk concentrates in: Electron fleet (external), InfoBox iframe (internal, flagship fix
scoped), Supabase migration state (1 user query away from certainty), detection (spec'd).
