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
1. 2026-12-14: p253 BORDERS DO NOT BLINK — root cause: NE/county lines at ABSOLUTE ellipsoid
   height (lift 20m) get depth-buried where 3D terrain (auto-armed at boot) rises past them;
   fix: depth-fail ghost material on all 4429 lines (verified in-scene), styles never suppress
   borders, lift 40m, NaN armor. 1.146 drops ctor depthFailMaterial — assignment path only.
   suite 1633/0. duo pins p253, SW v239.
2. 2026-12-14: p252 UI bug wave (5 fixes: bm-icon sync+persist/boot-restore, ensureNE race memo,
   radar painter reset, ctx clamp+z, terrain-glow survival). suite 1629/0. Ritual pins p252/v238.
3. 2026-12-11: ATLAS indexer polish (call-graph filter, fan-in dedupe) — hotspots honest (togLy #1).
4. 2026-12-10: DATA_LICENCES.md full source audit (Travon list graded; TeleGeography=CC-NC; NewsAPI=$449).
5. 2026-12-10: p251 shipped (USGS world layer + minTerrainLevel hi-res, suspend-leak fix + watchdog,
   borders default-ON/liftLine, hybrid→ImageryOnly, bloom-off lights). suite 1630/0. commit bad7ac9.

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
