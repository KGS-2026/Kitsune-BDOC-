# BDOC → ASTRA WORK ORDER (2026-12-14)
From: Hermes (resident engineer). For: ChatGPT Astra 6.3.
Repo area you may touch: `BDOC Deploy/` client code ONLY (index.html, js/, css/, tests/, data/).
Deliverables: per-issue diffs/patches + a one-paragraph fix note each. Do NOT touch:
netlify/functions server logic, auth, Stripe, service-worker internals beyond pins noted,
Electron packaging, any key/env — those stay with Hermes. NEVER delete features or history;
all changes additive and labeled. Every changed shipped file gets `?v=p<build>` in
index.html AND service-worker.js precache (ask Travon for the current build number at handoff).
Inject any HTML through `esc()`/DOMPurify. No new runtime libraries without a licence row
in `docs/DATA_LICENCES.md`. Tests live in `tests/*.test.js` (node:test) — one contract per fix.

Legend: [V]=visual  [P]=performance  [Q]=quality/integrity. Priority order given.

---

## A. VISUAL / UI (highest value — this is your lane)

**A1 [V·P1] Stray cyan place label over continental zooms**
Symptom: lone cyan (~#29B6F6) mono-uppercase label "AUSTRALIA" floating over central
Virginia at ALT 2000 km (screenshot 2026-12-14, 38°20′N 78°37′W). Suspect: a second label
system besides the Natural Earth borders labels (which are white w/ black outline) — zone
plates / landmark seeds / grid ticks painting raw dataset names without zoom gating.
Where: grep label creators in `js/` (NOT js/bdoc-basemap.js NE pool — that one is innocent);
likely `geosat.js` or tabs/plates path.
Fix intent: dataset hygiene or a DistanceDisplayCondition floor so hamlet-scale names never
render at country altitude. Do NOT re-break the p241 lesson (labels must still SHOW when the
user zooms IN to 20 km).
Accept: at 2000 km over Virginia no lone minor-locality labels; majors unaffected.

**A2 [V·P1] Compass smears on software-GL machines**
Logged since p233: compass-rose renders as a blob on SwiftShader/iGPU. Detect
(WebGL renderer string / software-GL flag) → degrade to crisp 2D DOM compass, skip the fancy one.
Accept: no smear artifact; compass stays legible on weak GPUs.

**A3 [V·P1] Day/night terminator overlay**
Add sunlit/shadow gradient band on the globe (SunCalc math, no dependency or CC-licensed
snippet only per licences file). Toggle in layer drawer, default OFF.
Accept: terminator visibly moves over a 24 h timelapse; zero perf hit when off.

**A4 [V·P2] Incident filter chips**
Incident Archive panel needs per-category chips (filters the existing 116-item list). Matches
existing console style (see `.bm-btn` chips, bdoc-tabs.js domain rail as pattern).

**A5 [V·P2] Six-domain tab rail — deepen**
p231 `bdoc-tabs.js` filters drawer sections; extend coverage to ALL drawer sections and add
keyboard nav (←/→), remember last tab.

**A6 [V·P2] Boss bug-list survivors — verify then fix**
Boss's original 25-list items believed still open — REPRODUCE each first, then fix:
#2 NVG too dim/unrealistic (phosphor grain + gain curve; day-bloom warning must stay),
#8 right-click notes lettering contrast on dark glass,
#16 rotating head tool must shrink + park top-corner when AI tab opens,
#17 live audio on PD broadcast click,
#18 live video feed,
#19 population density needs its OWN opacity scale (currently fights global layer alpha),
#21 don't crowd screen on small devices (HUD de-cluster breakpoints; panels stack/collapse),
Each: note VERIFY-RESULT even if already fixed.

**A7 [V·P3] FEEDS strip truncation**
Long feed names clip mid-word in the status strip. Spec: ellipsis at fixed cell width,
tooltip full text, wrap forbidden.

## B. PERFORMANCE / REQUEST HYGIENE (measure like the p233 audit: PerformanceObserver +
resource-timing dump, cold cache, 2-min window)

**B1 [P·P1] Kill the direct GDELT client call**
`index.html` ~L4579 builds `https://api.gdeltproject.org/...` directly (observed 15.0 s stall;
proxy-first law violation). Route through `proxy-gdelt` with timeout; no direct host calls
outside the imagery allowlist.
Accept: resource audit shows zero api.gdeltproject.org.

**B2 [P·P2] Status-page double polling**
Every status host fired 2× in the 2-min window (audit table "Each status page: 2").
Single scheduler; dedupe overlapping fetches.
Accept: exactly 1 per host per window.

**B3 [P·P2] Boot imagery-stack invariant**
Historic bug (6 stacked base layers). Now guarded informally — make it a CONTRACT:
`tests/` assertion that exactly ONE imagery layer has show=true after boot, plus audit script
in a comment (methodology: `/root/bdoc-qa` p233 probe pattern; replicate the Playwright harness).

**B4 [P·P3] Initial-JS diet**
Initial parsed JS ≳500 KB target with deferred/split non-critical chunks (LazyLoader exists —
move more organs onto it). Incremental; measure before/after (decoded bytes + script count).

## C. QUALITY / INTEGRITY

**C1 [Q·P1] Painter-reset law everywhere**
p252 gave radar a "exactly one lit painter" scrub reset. Apply the same law to satellite
loop players (geosat) and any multi-frame player: fast seek/flip must zero stale frame alphas.
Contract test per player.

**C2 [Q·P2] Synthetic-data honesty stamps**
Any procedurally-generated demo/simulation visual in the app gets a small "SYNTHETIC" corner
tag (Boss's law: never let modeled data masquerade as live intel).

**C3 [Q·P2] Undo coverage beyond markers**
BDOCUndo owns entity add/delete. Extend one-step undo to: battle drawings (FSCL/phase lines),
layer-style changes, zoom-preset jumps. One API shape, one toast pattern.

**C4 [Q·P3] Versioned-static layer chunks**
Layer raster/icon packs load as one blob each (recon finding); split into static versioned
chunks served with the ?v= pin discipline.

## NOT-YOURS (context, do not attempt)
Server functions + secrets, auth/paywall tiers, Stripe, MFA, ogimage SSRF guards,
Electron packaging/update flow,Supabase schema/RLS — Hermes owns these; flag anything you
notice, don't patch.

## WHEN YOU SHIP
Per issue: patch + note + (where feasible) test file. Bundle per build, observe the pin ritual
described at top. Travon runs `npm test` before any push; your bundles must keep 1633 passing.
Report format: issue ID → FIXED/VERIFY-ONLY/PARTIAL + one-line evidence (measured numbers).
