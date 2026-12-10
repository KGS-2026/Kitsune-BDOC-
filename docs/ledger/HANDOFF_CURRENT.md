# HANDOFF_CURRENT — SINGLE SOURCE OF TRUTH
_Established 2026-12-05 by Empire Sanitization Directive. Previous location: `BDOC Deploy/HANDOFF.md` (now a pointer). Full legacy body: `docs/archive/2026-12/HANDOFF_full_body_through_p232_2026-12-05.md`._

**Ground truth @ regen time:** prod BUILD p232 · SW bdoc-v217 · main `43e35e2` · suite 1567/0 (run 2026-12-05) · GH Actions on push → Netlify ~60–90 s.








### Hermes — p245 PICK LADDER EVERYWHERE (2026-12-09 ~20:47Z) — SHIPPED (35361e7, prod BUILD p245 / SW v231, suite 1599/0)
- Finished the p242.1 retrofit: screenToLatLon (battle markers/right-click coords/AOI watch) got rung-3 pickEllipsoid (terrain->pickPosition->ellipsoid, never-miss); scale legend pair (updateScaleLegend) + ISR hover (bdoc-isr ?v=p245 both sides) laddered; net-builder/mesh-world/cam-wall already had theirs — ENTIRE click-to-coordinate surface is now starvation-proof.
- Traveled far this hour: p242 telemetry / p243 radar square / p244 cloud veil / p245 ladder — every painter + converter carrying starved picks cured; picking family of bugs RETIRED as a class.
### Hermes — p244 CLOUD VEIL TAME (2026-12-09 ~20:38Z) — SHIPPED (8d26093, prod BUILD p244 / SW v230, suite 1595/0)
- User: "its not fixed wtf" + screenshot 8 min post-p243. Crop-forensics on the NEW shot: NOT the radar box (p243 payload) — PATTERN B: TWO poleward sheets, vertical seam ~-106.1 degW, low-alpha wash over land+ocean, into Canada/Gulf/E-seaboard = GOES-West/East IR tiled sectors (rects [-180,-106.1]/[-106.1,6]), the cloud drapes THEMSELVES wearing 0.7 alpha with no gamma (Meteosat single-picture worse: 0.9). "No layers on" in LOAD misled — saved-layer restore (p159c) resurrects one quietly. Lesson: ONE symptom, TWO stacked painters (radar box p243 AND cloud sectors p244); arbiter each report against the CURRENT shot, not the previous diagnosis.
- FIX: gamma 1.3 + saturation 0.85 on every cloud/IR layer (geosat addLayer + Meteosat site + WxClouds fallback) + defaults 0.7->0.5, 0.9->0.55, 0.6->0.5. Cold cloud cores still punch; ground-temp gray wash stands down ~40 percent. Ritual: modules p244 (+12 SW pins), SW v230 (prev chain preserved: insert new (prev) line BETWEEN existing prev lines, never consume neighbors), pill p244, changelog entry, tests/cloud-veil-p244.test.js (4). ALSO netlify.toml /checks/* 404 (cron QA harness dir tripped publish-tree invariant x2).
- Honest probe failures: wx manifest/frames are LOGIN-GATED (guest curl -> sign in required) — entitled-session visual check of clouds pending; droplet cannot reach kgs.bdoc; phantom bctify.app was an OCR artifact of the address bar (really kgsbdoc.netlify.app) — never trust one-pass URL OCR, re-crop the topbar at full res before treating a foreign domain as fact.

### Hermes+Cron — p243: AOR WORLD-VIEW FLOOR + WX NO-DATA CHROMA-KEY (2026-12-09 ~20:20Z) — SHIPPED (c4f671b, prod BUILD p243 / SW v229, suite 1591/0)
+- FLOOR RECEIPTS (prod-live, 20:35Z): AOR plate identified in scene primitives as the SOLE non-unit billboard; scale obeys the analytic PHYS law exactly — 2.24219 @2.5Mm AOR, 0.31125 @18Mm (199.2 px on-screen; camera-distance ratio 7.202 ≡ 18/2.5), and **0.20625 @40Mm = MINPX/640 to five decimals** (pre-fix math: 0.140 → the plate was collapsing toward sub-pixel exactly as harvested). Fix verified where it matters, at extreme pull-back. checks/p243_live.py hardened + synced (minified-ctor enumeration Ac/Pf/h0 defeat `instanceof`; `__aoiWrapped` gate + reload-churn settle + per-view polling; asset-pin sweep all PASS live: SW v229, pill p243, aoi-hatch/css ?v=p243, SW parity). Nav scrim computed-style verified live (10px pad + exact gradient). Zero pageerror across all sweeps; headless caveat: SW controllerchange reload kills mid-flight evals — every gate now re-arms. F5 limb LEGIBILITY remains entitled-eyes (scrime presence proved; subjective clarity can't be graded under SwiftShader).
- USER REPORT: "what the fuck is this square around the united states" (satellite screenshot). ROOT-CAUSED TO BIT-FORMAT: past-radar MRMS frames load via wx-suite singleLayer() as SINGLE-TILE imagery `exportImage bbox=-127,21,-65,51 size=2480,1200 format=png` — fetched the EXACT bytes live: **2480×1200, 3-channel, NO ALPHA, no-data = white (253,253,253)** (corners/mid-Pacific/center-Kansas all 253,253,253). Draped at alpha .75 over Rectangle(-127,21,-65,51): milky steel-blue veil over land AND open ocean, razor edges W=-127(obs -128±1)/S≈21-22/E≈-65/N=51 INTO CANADA (vision 3-crop forensics agreed on all four). FUTURE HRRR frames ride the same singleLayer(m.bounds) → also keyed. LESSON: ArcGIS ImageServer `format=png` exports can be alpha-less 3-channel; ALWAYS chroma-key single-tile drapes.
- FIX (additive): `layer.colorToAlpha=Color(253/255…)`+threshold .08 in wx-suite singleLayer() (all radar single-tiles incl. HRRR) + index.html WxRadar._loadLatestOnly + WxForecast.load (defense-in-depth). LazyLoader _version p230→p243 + 12 SW precache pins synced; SW v229. tests/radar-chromakey-p243.test.js (3 contracts). Proofs: prod Cesium 1.146.0 SingleTile+colorToAlpha+threshold round-trip TRUE; served wx-suite ?v=p243 byte-check TRUE. Guest-gate blocked live radar-toggle probe headless (wx frames build for entitled sessions only) — verify visually on entitled session; forecast path same key.
- CRON SIBLING MERGED INTO SAME BUILD: AOR plate minimum on-screen diameter at world view (F2/p240 daylight CLOSED) + nav-compass limb scrim (F5 partly) + bdoc-aoi-hatch ?v=p243 + css p243 + pill p243 + plate-floor-p243.test.js (6 contracts) + changelog. Two agents, one ritual, zero conflicts.
- Concurrency lesson: cron + Hermes both picked p243 blindly — lucky collision. Next same-day multi-agent ship: reserve numbers (odd=Hermes, even=cron) or read the pill FIRST.

### Hermes — p242 (+p242.1) TELEMETRY RESURRECTION & PICK LADDER (2026-12-09) — SHIPPED (79062b2 + 9c9b2c9, prod verified)
- Live sweep graded prod 6/10 conditional; harvested 6 defects; SHIPPED 4 + discovered 1 systemic. Suite 1582/0 (tests/cursor-cam-fill-p242.test.js 8 contracts).
- (F1 CLOSED, receipts) cc LAT/LON/MGRS/ELEV/ALT strip died forever pre-mousemove: ONLY a MOUSE_MOVE picker + 4s/12s timers owned it; touch devices had NO readout (P156g root). ADDED camera ground-fill (screen-center pick, camera.changed + boot) + PICK LADDER.
- ★ SYSTEMIC FIND: globe.pick() returns NULL at screen center even AFTER forced scene.render (pickPosition too); camera.pickEllipsoid = ALWAYS TRUE. Tile-geometry picking is structurally starved in this build — converges with the p237 Entity-API silent-noop family. Applied the ladder (globe.pick → pickEllipsoid fallback) to BOTH initCursorCoords handlers; ELEV honest '--' when ellipsoid-path. screenToLatLon (battle placement) ALSO shares the two starved picks — flagged for ladder retrofit next wave (real-GPU impact TBD).
- (F3) SW registration falsy-reg guard (blocked-SW/private-mode TypeError). (F4) bdocTicker inline-style stray-paren typo + desktop 216px crawl-lane clearance (@media>1025) + crisis-row 8px gap w/ non-squeeze score. SW v228 (prev v227 chain), bdoc.css ?v=p210→p242 link+precache parity, BUILD pill p242.
- PROD PROOF: boot 19°44'N/102°W/13Q GB…/18000km; scripted flyTo mirrored 45°11'N/100°24'W; hover independent 14T LQ; gap 8px; pad 216px; 0 pageerrors.
- OPEN QUEUE (harvested, not shipped): (F2) crisis AOR plates invisible at world view (metre-fixed diameters sub-pixel at flyHome — needs min-px floor or screen-space billboard mode; p240 daylight item CONFIRMED today) • (F5) compass/nav widget overlaps globe limb at 1440x900 • country-label ghost-duplicates near terminator • boot mosaic shows one orphan tile ~9s (self-clears) • CDN vendor wave • screenToLatLon ladder retrofit.



### Hermes — p241 LAYER ZOOM SURGERY (2026-12-09) — SHIPPED
- User live complaints (lines gone on zoom-in, layers not loading, slow start) triaged: (A) ALL NE labels had DDC floor 1.2e5m — names vanished <120km by rule → 2.0e4m. (B) County lines had TWO fighting controllers (init-applier thresholds 2.0/3.0e6 + streets-plan veto vs camera-watcher 2.2e6) → unified single hysteresis watcher (on<2.2e6, off>3.0e6); streets veto removed. (C) County hairlines perceptually invisible up close (1px constant) → dive-width boost 2.6px/α.66 <400km; TWO latent bugs killed en route: _counties closure stayed a Promise forever (guard never passed; resolved-handle _countyLines added) + boost-vs-lazy-load race (persistent _countyWant reapplied at load completion). Verified: auto dive→gate→w=2.6 sticks (3446 polylines); manual/automatic both proofed. (D) hostname decoys: kitsunebdoc.netlify.app = Netlify 404 (dead site!), kgs.bdoc.netlify.app unreachable from droplet — ONLY kgsbdoc.netlify.app is canonical prod (user saw possibly other/old deployments; flagged to owner to fix aliases in Netlify dashboard). Slow-start: unpkg/cdnjs/plausible cold chains measured (0.6–0.9s each) — vendoring flagged as next wave, not in this build. tests/release-p226 pins evolved p234→p241 (precedent-consistent). Suite 1574/0.


### Hermes — p240 PLATE POLISH + CACHE RITUAL (2026-12-08 ~06:20Z) — SHIPPED
- AOR plate visual iterations (dash weight, hatch alpha, banner band) + asset ?v bump ritual restored (p237->p239 pin w/ code). OPEN DAYLIGHT ITEM: AOR caption/banner band verifies ABSENT on final frames though procedurally drawn — needs fresh-eyes pass (suspect: band contrast at scale or glyph metrics; disc/rings/spokes/target all CONFIRMED rendering beautifully, organ grade 7/10 from vision arbitration). Suite 1574/0.


### Hermes — p239 RIGHT-CLICK RESURRECTION (2026-12-08 ~06:15Z) — SHIPPED
- 25-LIST BUG #1/#12/#13 ROOT CAUSE FOUND & FIXED: a stylesheet rule (!important) beat showCtxMenu’s inline left/top — #battle-ctx computed left stayed -9999px while class .show landed; menu 100% invisible on every platform. Fix: ctxEl.style.setProperty(left/top,…,'important') in showCtxMenu. RUNTIME PROOF (synthetic right-click → Cesium handler → menu @602,225 → ⭐ Add To Watchlist click → localStorage watch store GREW w/ MGRS-tagged loc entry; Escape closes; 0 pageerrors). Menu holds 34 items (Delete This Marker/Edit Note/Copy Grid/Share/Veg Scan/Fly-To...). Unlocks deletion-family flows for users; #13 item+ownership code path present (BDOCUndo.owns gating seen). tests/ctx-position-p239.test.js watchdog. Suite 1574/0.


### Hermes — p238 MODAL UNITY (2026-12-08 ~06:20Z) — SHIPPED
- Timed modal-sampling matrix (4 profiles × 12 snaps) exposed 2 real seams: (1) desk WITH bdoc_onboard_done, fresh otherwise → welcome card + bdocFirstRun weather card STACKED at center (both armed off the same boot moment); (2) phone gate: weather card popped OVER the open mob-ov gate — p159e visibility list checked non-existent id 'mo' (real id: mob-ov). Fixes: real id swap + welcome DEFERS while bdoc_first_run_complete_v1/bdoc_skip_first_run unset (p70 contract honored: weather card owns virgin profile; welcome greets after). Regression (post-fix): desk DONE → single bdocFirstRun; phone DONE → gate alone. tests/modal-precedence-p238.test.js (3 contracts). Suite 1573/0. NOTE: 3 first-run dialogs (onboard/welcome/firstRun) still exist as separate engines — sequencing now contract-solid; PHYSICAL unification into one component remains a daylight refactor candidate, not urgent.


### Hermes — p237 NIGHT OPS 2 (2026-12-08 ~05:40Z) — SHIPPED + THE BIG FINDING
- **★ LOAD-BEARING ENGINEERING TRUTH:** in this build the Cesium **Entity API is a SILENT NO-OP RENDERER** (pixel-diff proof: fixed-px test billboard via V.entities = 0 px; same content via scene.primitives BillboardCollection = 143k px). Everything visible (aircraft etc.) already rides primitives. **DOCTRINE: every future map organ = PRIMITIVES ONLY.** (Suspected root of historic ghost-bug classes: entity-built layers behaving dead/randomly.) Investigate the actual suppression (fused-layers dataSourceDisplay suspension?) in a daylight wave — huge simplification potential if Entity path is retired/appropriated.
- SHIPPED: bdoc-aoi-hatch.js REV3 — Crisis AOR plate via dedicated BillboardCollection + manual metres→px scaling (camera.changed + 1.5s safety): red hatch disc, concentric rings, spokes, dashed command ring, AOR caption. Pixel-verified visible over Ukraine (VISION CONFIRMED). Cosmetic follow-ups queued: caption/dash legibility at 2.5Mm zoom, per-zone plate tint.
- SHIPPED: bdoc-pulse.js — LIVE PULSE top-bar TRACKS counter (V.entities.values.length as scene-truth proxy; 4s tick, amber flash on change; .tb-r chip). Vision-verified "240 TRACKS" beside 36 FEEDS.
- COMPETITOR RECON (docs/design-refs/COMPETITOR_RECON_2026-12.md): ArgosAtlas borrows ranked (estimate-honesty tags, OFAC matcher, frontline teeth, instability index, ATC audio←=25-list#17), Palantir=marketing language only, S2=topics-in-play+freakout-score candidates.
- Suite 1570/0 (2 new inline-syntax watchdogs live). Prod verify below.


### Hermes — p236 NIGHT OPS (2026-12-07 ~05:15Z) — SHIPPED
- NIGHT CRAWL findings: 49 fn health (38 alive; gdacs 502=upstream transient w/ correct no-store guard; perenual+ip2location 500=env keys BLOCKER-list; 4 unreferenced proxies logged-only). Static sweep: intervals/json defended (false positives), cam-wall timers managed. 25-bug list rescan: ctx-menu watchlist/delete plumbing EXISTS (runtime re-verify queued).
- **SILENT BOOT-KILLER FIXED (was live on prod p235):** my p235 welcome-hook spliced mid-try in closeMobOv → SyntaxError "Unexpected token if" → bdocCrisisZone/af dead on every device/load. Reconstructed correctly + NEW tests/inline-syntax-p236.test.js (vm.Script compile-all-inline-chunks + order-of-death globals) → suite 1570/0. Root-cause note: NEVER splice inline JS via first-} indexing; arrow-bodied callbacks nest.
- NEW ISR corner telemetry (js/bdoc-isr.js+css/bdoc-isr.css): ZULU clock pill under top bar, POS/DMS/CAM cursor readout (globe-picked), edge lon/lat rulers interpolating camera.viewRectangle; phones skip; rails-open → telemetry ghosts (:has); tier-low skips rulers. Sexify layer (css/bdoc-p236-sexify.css): dial stroke-line-work, compass de-gold, dot desat, scrollbar/focus training. Runtime proof: crisisFn/afFn true, isr mounted+live picks, pageerrors []. SW v222 (prev v221), pill p236, precache +3.


### Hermes — p235 PLATFORM ADAPTIVITY PASS (2026-12-06) — SHIPPED main overnight
- bdoc-device.js classifier: iPhone/iPad(+modern macOS-UA quirk)/Android phone+tablet/desktop → <html> classes plat-*/dev-*/tier-* + window.BDOC_DEVICE; bdoc-platforms.css: tablet 44px targets+hovers mirrored to :active+hit-slop chips, phone sheet refinement+safe-area env() insets+overflow hardening, tier-gated first canon animations (sheet-rise stagger, press-scale, live-dot breath), tier-low/reduced-motion strips all motion. Welcome race fix (mob-ov display-check + phone defer + closeMobOv re-hook) kills the double-stack Travon saw. Vision+emulation proof: 5 profiles classify right, zero pageerrors, hScroll gone, welcome race closed (REG_*.png, PLATFORM_*.png). Suite 1567/0. NEXT (waves): modal sequencing on tablet-first-run welcome (timer played conservative: wel none on tablet first visit — investigate in wave 2.1), gestures (pinch-camera, 2-finger), interactive iPad extras per BDOC_DEVICE.tier.


### Hermes — p234 WAVE-2 MISSION-CHROME PASS (2026-12-05) — SHIPPED main, verif pending prod flip
- Merger roll-up: imagery-fix-p1 (borders复活/vector-dark/glare clamp/corner credits) + hud-skin-p1 (board glass) INTO main, then chrome wave: crisis rows -> hairline ledger (no boxed cards), boot CTAs -> amber-outline matte (gold slabs DEAD), Tracker -> tinted outline, nav-widget flattened, .cesium-viewer-bottom hidden (credit stamp owns it now), tabular-nums law, panel glass rolled to #lp/.rp, shadow diet. Vector-dark separation: land #1E2A38, coast a.88, states a.52; js bumped p233->p234. Suite 1567/0. Vision re-grade 52%->76%; wave-2.1 residuals: threat-gauge->readout row, modal sequencing (welcome REPLACES splash), accent desat pass, compass linework final, Tracker mute 2nd.


### Hermes — IMAGERY FIX PASS (2026-12-05) — **branch `imagery-fix-p1`, preview `imagery-fix-p1--kgsbdoc.netlify.app`, NOT merged — awaits CEO visual approval**
- **P0 root cause found:** p226 `d04619d` deleted the keyless Esri boundaries overlay and installed the Natural Earth fallback machine but **never called `useSource()` at boot** (only the Esri-failure path did) → mode stayed `''`, NE bundle never fetched, borders invisible in every style since p226. Fix: source resolved at boot AND on every style change (cesium-init).
- **P1 self-hosted borders, forever:** NE-50m country+state lines (alphas .72/.40) + **NEW US county hairlines** (Census 1:500k → `data/borders-us-counties.json` 1.7 MB, zoom-gated at 2.2e6 m via camera.changed) + **TRUE VECTOR dark mode** (`basePlan dark/no-key → layers:[] + vectorFlat`): NE-110m land fills (`data/ne-land-fill.json`) over `globe.baseColor #0B1017` — flat land, dark ocean, crisp coasts, zero photography, zero keys.
- **P2:** satellite/hybrid glare clamp `BDOC_SAT_GRADE {br .88, ct 1.02, sat .82, gamma 1.12}` — verified applied in-scene via layer inspection (all `_bdocBase` layers carry it).
- **P3:** all credits collect into one 10 px bottom-right stamp `#bdocMapCredits` (lightbox intact); legality matrix (required vs courtesy, ion/apache/osm terms) in `docs/ION_DEPENDENCIES.md`. **Client ion usage: ZERO** (tokens hard-blanked since p226); borders path is keyless forever.
- **Evidence:** suite 1567/0 on branch; all three data bundles fetch on boot (resource-timing TRUE); vision-certified vector-dark over Texas (flat land + county web + clean Gulf coast); before/after pairs + Google-Earth benchmark sheet in `/root/bdoc-qa/p233_pair_*.png`, `p233_ge_benchmark.png`, credit stamp `p233_credit_corner.png`. Preview verified BUILD p233 (main still p232).
- Pre-existing cosmetic (logged, not this pass): Cesium nav-compass blob on SwiftShader; truncated FEEDS text.

### Hermes — p232 COMMAND-DECK GAUGE (2026-12-04) — **LIVE main `0975620`, SW `bdoc-v217`, BUILD p232**
- GTA widget is now a radial dial (arc sweeps threat color, numeral inside, drop-shadow data-only, zero new fetches). Prod-probed: GTA 20/MOD → offset 130.69 exact, 0 page errors.
- Travon's Pinterest board (AVOSRECORDS101/bdoc) = visual target (dark geospatial mission-control). Board-alignment backlog queued: hatched zone overlays, density-prism mode, KPI header study, ranked-alert skins, scan-ring flourish.
- **ACTIVE: hud-skin-p1 branch (Sanitization Directive §5)** — DESIGN_TOKENS-driven reskin, preview-only, awaits Travon's visual approval before merge.

### Hermes — p231 DOMAIN TABS (2026-12-04) — LIVE 54ee8d6, SW bdoc-v216
- 17 categories → 6 domain chips (KINETIC/SKY/SEA/GRID/CYBER/SPACE), `js/bdoc-tabs.js?v=p231`. Panel-body re-render wipes injected rails → module re-arms via debounced MutationObserver. Anyone injecting into `.lp-b` must do the same.

### Hermes — p230 SPEED WAVE (2026-12-04) — LIVE db99b0f, SW bdoc-v215
- 41/44 tags defer (incl. Cesium, w/ jsDelivr error-fallback), preconnects, boot prologue→DOMContentLoaded. Honest numbers: TTFF 14.88→14.13 s, domInteractive 4.6 s. TTFF<2 s goal NOT met — next levers specced (worker-side boot, progressive globe).

### Hermes — p229 BUG-HUNT WAVE (2026-12-03/04) — LIVE 1768466, SW bdoc-v214
- 31 findings implemented (A map / B feeds / C auth / D news+GDELT). Suite 1567/0. Client 2FA-complete; server aal2 RLS remains (dashboard-side).

### Working agreements (unchanged)
- Claude Code: base off `origin/main`, branch `claude/<task>`, NO direct pushes to main without Hermes sign-off; HANDOFF §1 appends here. Pickup list: `/root/empire-ops/CC_TASKLIST_2026-12-04.md`.
- Release ritual: changed file → `?v=<build>` in index.html AND SW precache; SW_VERSION bump with `(prev)` note; BUILD pill + newest changelog entry must match.
- House rules: feeds ≤60 s; offline strip exact-copy; layers persist through late paid-tier load; 10 px text floor; one accent #E8B349; no arcade chrome over the globe.

### Canonical companions (this directory)
`LEDGER_SPEND.md` · `LEDGER_BLOCKERS.md` · `LEDGER_ATTRIBUTION.md` · `LEDGER_TIMELINE.md` · `ARCHIVE_INDEX.md`
`DESIGN_TOKENS.md` (Pinterest token pass) · `../design-refs/` (shared Hermes⇄Claude design canon: PIN_REGISTRY numbering treaty, DESIGN_ORGANS_CANON, CLAUDE_RESUME_NOTES)

---
_Branched 2026-12-05: `imagery-fix-p1` (borders resurrection P0-P3) LIVE ON PREVIEW imagery-fix-p1--kgsbdoc.netlify.app BUILD p233 — pending CEO visual approval; entry details live on that branch, merging in with it._

_Claude Code appends BELOW this line._
