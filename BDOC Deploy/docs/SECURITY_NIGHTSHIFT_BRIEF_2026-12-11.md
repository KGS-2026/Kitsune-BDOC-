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
PART 3 — CREW RETURNS (filled as they land)
═══════════════════════════════════════════════════════════
[PENDING — populated below when crews report]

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
