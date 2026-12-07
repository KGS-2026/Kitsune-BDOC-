# DESIGN_ORGANS_CANON — extracted vocabulary (Hermes, sources = 21 refs + 3 video clips, 2026-12-05/07)

Format: ORGAN — definition · source · Cesium/CSS implementation path · WAVE.
Waves: W1 = shipped/branched · W2 = next skin wave (post-verdict) · W3 = feature-scale · BACKLOG.

## Structural organs (12)
1. **RADIAL COMMAND DIAL** — threat gauge w/ data-colored arc. src pin-aef93c3d + C-EVOS family. path: shipped p232 (gtaRing/gtaArc). **W1 DONE.**
2. **GLASS CARD SYSTEM** — rgba(15,17,21,.72), 1px white-10%, 14px radius, no backdrop-blur on globe. path: css/bdoc-hud-tokens.css on hud-skin-p1. **W1 PENDING VERDICT.**
3. **CORNER BRACKETS** — TL+BR 1.5px accent ornaments. src pin-3948d8d7 (structure-only). in hud-skin-p1. **W1 PENDING VERDICT.**
4. **HATCHED ZONE FILLS** — 45° lines, 2–3px @ 8–10px pitch, ~60% coverage, hard clip; red #C8202E–#D42B33 hostile, blue/purple friendly. src Tet/drone refs. path: Cesium Material fromType('Grid')+rotation or fabric hatch; clip to polygon. **W2.**
5. **BEACON STATION MARKERS** — letter-tag pin + vertical beam cylinder/billboard + station panel (elev/temp/...). src terrain ref. **W2.**
6. **DASHED FOCUS RINGS** — 2px white dash 8-10/6, frosted interior, FIXED GEOGRAPHIC radius. src bio-GIS. **W2 (hot-zones upgrade).**
7. **GLOW-SCALAR DOTS** — radial halo, yellow #F2C230→orange #E8862B→red #C43A22, radius∝value, additive in clusters. src bio-GIS. **W2/W3 (water/air-quality scalars).**
8. **FILL-TEXTURE THEME ENCODING** — classes by solid/stipple/hatch, not hue stacking; legend swatches replicate the exact encodings. src bio-GIS. **W3 (habitat/hazard layers incl. travon's species-hazard directive).**
9. **ISR FIXED-CORNER GRAMMAR** — UTC block TL, coords/MGRS/ALT BL (mono, scrim), mode tag TR; EDGE COORDINATE RULERS as measuring instrument. src Bosphorus ISR. path: absolutely-positioned corner divs + cursor-move handler; Cesium scene.edgePrims/custom canvas rulers. **W2 (cheap, composes w/ everything).**
10. **CROSSHAIR + TICK LADDER RETICLE** — target-lock bind to tracked entity. src ISR refs. **W2/W3 (track mode).**
11. **TIMELINE SCRUBBER** — tick ruler + SEGMENT chapter blocks (clickable phases) + amber playhead; PAIRS WITH progressive path draw-on. src mission-playback + STEM drone clip. **W3 (replay/mission skeleton).**
12. **VERTEX-HANDLE ZONE EDITING** — draggable node squares on drawn zones; repairs 25-list #9/#10/#13/#14 in one mechanism. src SilentHammer. **W3.**
13. **EVENT-LOG ↔ ENTITY LINKAGE** — log row hover/click spotlights its map entity. src factory-twin. **W2 (cheap: existing EventLog + entityId).**
14. **HYPSOMETRIC TERRAIN SHADER** — elev ramp (blue→red) + draped contours + glowing 3D boundary parapets (perimeter layers). src GIS-table + highway-net. **W3 (rides p226 AWS terrain provider).**
15. **PROGRESSIVE PATH DRAW-ON** — route reveals segment-by-segment w/ persistent trail nodes. src STEM clip. **W2/W3.**
16. **X-RAY HOLOGRAM PANELS** — translucent ~35–50% tinted model, brighter at self-occlusion, 1px rounded frame, dimmed photo behind (no glow filters). src SAT-UPLINK. **W2 (system status cards: sat/satcom/receiver).**
17. **KEY:VALUE TELEMETRY ROWS, DIVIDER-FREE** — icon + uppercase tracked label … right-aligned value; enums as pills with 3 states: filled-green nominal / filled-orange degraded / outlined informational. src SAT-UPLINK. **W2 (status cards).**
18. **AOI INSET RAIL** — captioned thumb stack = narrative chapter list; click → flyTo. src PO-RIVER. **W3.**
19. **FAILURE-ONLY SATURATION NETWORKS** — healthy net de-emphasized; ONLY degraded segments saturate+thicken (red) — zero legend. src highway-net. **W3 (roads/utilities/pipes).**
20. **EXTRUDED FOOTPRINT-AS-DENSITY** — building outlines extruded, height=Metric, replacing heat blobs where truth matters. src HT-LOGISTICS. **W3 (revisit density-prism backlog).**
21. **POINT-CLOUD SENSOR SCATTER** — thousands of 1–2px dots, density=truth, no glyphs. src sensors-stack. **W3 (mesh-node/AQ-sensor layers).**
22. **VERTICAL SENSOR-LADDER** — tier-color coded descent lines (space red / air orange / ground cream) onto terrain; cup terminators; annotation blocks (name→desc→altitude right). src sensors-stack. **W3 — THE guardian-mesh diagram (sat→mesh→ground→users).**

## Motion vocabulary (9 — anime.js v4 vendored; stagger 40ms; cubic-bezier(.2,.8,.2,1) 300–450ms)
A1 PROGRESSIVE DRAW-ON (see 15) · A2 PAD RIPPLE (expanding rings on select/AOI feedback) · A3 IDLE DRIFT (ambient slow orbit; MUST run inside render-governor refcount) · A4 PANEL STAGGER (sequential entrances ~120ms apart) · A5 CONDITIONAL MISSION CLOCK (mounts only when mission active) · A6 THERMAL BREATHING (emissive patches oscillate intensity — fire zones) · A7 KEYPAD+SUBMIT command organ (square-cell grid → drop coords w/o dialog) · A8 LIVE TOGGLE-ROW METERS (continuous bar fills) · A9 BANKING GLYPH (vehicle icons orient to heading, scale-up in motion, white reserved).

## Palette consolidated (house = data-carries-color, chrome matte)
accent #E8B349 (≈ refs' #E8A33D/#F0B450) · threat ramp #3FB950→#F5C518→#DA3633/#C8202E · cyan systems #4DD8E6/#35B8C4 · heat ramp #780E36→#FFC300 · bio #C77B3A · olive #4A5D3A · navy material #0E1B33/#16233F (monochrome discipline: luminance-only til accent needed) · bg floor #050505–#0A0F16.

## REJECTED (anti-canon, standing)
neon bloom decor, arcade scan-sweeps on idle, quarter-screen credit banners, colored drop-shadows on chrome, video-game radar spins, hue-stacked classifications.
