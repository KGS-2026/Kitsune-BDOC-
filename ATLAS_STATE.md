# ATLAS STATE — living session frontier (UPDATED by every coding session, never regenerated)

## PROJECT FRONTIER (what is in progress RIGHT NOW)
- BUILD p252 LIVE (SW bdoc-v238). UI bug wave: style-icon single-source sync + persisted basemap,
  ensureNE promise memo (no double borders), radar scrub painter-blind reset, ctx menu top-bar clamp.
- Next build wave candidates (from assets-recon synthesis, rank order): ① six-domain-tab surfacing
  exists (p231 bdoc-tabs.js) — deepen ② Continuity Archive scrubber grammar ③ perf wave A
  (static versioned layer chunks + un-gate entity-primitive + <500KB budget) ④ share-hash URLs
  ⑤ incident filter chips ⑥ daylight/terminator overlay (SunCalc math steal).
- Redesign pass (visual overhaul) QUEUED behind bug waves per CEO; 7 reference images saved at
  /root/bdoc-qa/redesign_refs_2026-12-10/ awaiting vision-credit refill (Venice 402).

## LAST 5 SESSION CHANGES (newest first)
1. 2026-12-30: p256 on branch claude/project-thread-argufy, not merged (SW v242): feed-health judge()
   reads only top-level markers (news map was healthy), FR24 route looked up per clicked aircraft.
   p255 merged the same day as c0f4873.
2. 2026-12-26: p255 FEED TRUTH (SW v241):
   js/bdoc-feed-truth.js, dead feeds read UNKNOWN, NWS alert placement and ranking, fires worldwide,
   adminClient() without WebSocket. 2026-12-27, same branch: watch zones match the whole circle
   (_lib/zone-weather.js, zone-weather.mjs), push plan from the account, _lib/public-fetch.js SSRF
   guard. 2026-12-30, same branch: share links carry layers, desktop server runs the site's own
   functions, scheduled alerts survive failed reads. Details in docs/ledger/HANDOFF_CURRENT.md.
3. 2026-12-14: p254 CONSOLE SKIN V2 live — Astra batch security-audited (zero-net, tokenized),
   tokens+skin css + opt-in console.js adapter (Source Health card reads #fdHealth text only,
   data-kgs-console guard, destroy() rollback). Ritual v240. Real-app smoke: attached, sheet OK,
   0 errors. suite 1636/0. commit 42f2950.
4. 2026-12-14: p253 BORDERS DO NOT BLINK — depth-fail ghost material all 4429 lines (terrain-
   burial fix), styles never suppress borders, lift 40m, NaN armor. suite 1633/0.
5. 2026-12-14: p252 UI bug wave (bm-icon sync+persist, ensureNE race memo, radar painter reset,
   ctx clamp+z). suite 1629/0.

## KNOWN BUGS / TODOS (open, owner-tagged)
- [CEO] Satellite imagery blur past z16 at some locations — USGS physical cap; Esri key decision PENDING CEO
  (Netlify env ESRI_API_KEY; build auto-switches when present). 5-min CEO task.
- [Hermes] Attribution strings missing: "Powered by Tomorrow.io", Windy + OpenWeatherMap credits
  (task #11 in recon synthesis) — next patch candidate.
- [CC/proposal] InfoBox iframe sandbox postMessage bridge (last XSS→ATO chain; 466 onclick deps).
- [CEO] Electron 31.7.7→36 + code-signing decision; SQL probe §0a in docs/security-audit.sql unmigrated check.
- [infra] atlas caveats: inline-index.html symbol LINE NUMBERS not resolved (shows "inline-html");
  call-graph misses e.g. `clamp` (camelCase filter) — fine for orientation, grep for micro-utils.

## NEXT STEPS
1. p252 = steals patch: attribution strings + share-hash + filter chips (+terminator if time).
2. After CEO Esri key: verify deep-zoom sharpness at 34.1287,-87.5834 on prod.
3. Redesign kickoff after visual-ref decode (blocked on vision credits).
4. Re-run `python3 atlas_index.py` after ANY structural change (hook does it on commit too).

## CONTRACT
Every agent, at session end: append dated entry under LAST 5 (drop oldest), update FRONTIER +
BUGS/NEXT, then run the indexer (`python3 atlas_index.py`). Booleans over adjectives; measure or admit.
