# DESIGN_TOKENS.md — Pinterest-board-derived skin tokens
_Generated 2026-12-05 (Sanitization Directive §5). Source: Travon\'s public board AVOSRECORDS101/bdoc — 5 pins fetched full-res (URLs below), token values extracted by multimodal analysis of the actual pixels. Values are high-confidence approximations flagged per-pin. Skin implementation: `BDOC Deploy/css/bdoc-hud-tokens.css` (isolated, presentation-only)._

## Provenance (fetched 736px, 2026-12-05)
| Pin | URL | Role |
|---|---|---|
| pin1 density-heatmap (kepler.gl hexbins) | https://i.pinimg.com/736x/a1/ff/45/a1ff4521f40f65028855e68ee2628fc8.jpg | data-heat ramp + dense-rail discipline |
| pin2 cinematic sector-scan HUD | https://i.pinimg.com/736x/5c/3a/e9/5c3ae99967d0d732d5ddba7225f14bbc.jpg | reticle/ring geometry, sharp radii |
| pin3 avionics split console | https://i.pinimg.com/736x/6f/44/40/6f44400306c9a66ab0d8002b3e17cf0a.jpg | hatched zone overlays, toggle/status grammar |
| pin4 C-EVOS command dashboard ★ strongest | https://i.pinimg.com/736x/ae/f9/3c/aef93c3d47df1ede8b03eb37041a39e8.jpg | card/glass system, gauge track+fill, radius |
| pin5 big-screen command wall | https://i.pinimg.com/736x/39/48/d8/3948d8d7c7246db5f7c26ef4b6d2e74a.jpg | ranked-list anatomy, corner brackets (structure only) |

## CORE SURFACE (pin4)
- page/canvas `#0A0E12` · glass card `#11161D`–`#141A22` @ 85–92% opacity (NO blur — house rule wins over pin4 blur) · border 1px `rgba(255,255,255,.06–.08)` · radius 10–12px · shadow `0 4px 12px rgba(0,0,0,.25–.35)` · gutter rhythm 10–12px
- widget-title cyan `#4DD8E6`/`#35C4D0` (muted, small caps) · KPI numeral `#E8EDF2` heavy · sublabel `#7A8699`
- gauge: track `#232B36`; fill = threat band (kept: JS-driven green→amber→red semantics)

## DATA HEAT RAMP (pin1, kepler "Global Warming")
`#780E36 → #A41C4C → #E14B31 → #F0741F → #FFC300` (reserved: density/prism modes — NOT yet wired)

## SIGNAL COLORS (pin3)
- nominal toggle green `#3DDC84` (≈ close to existing #3FB950 — unify at token) · alert `#F4574D` (≈ #DA3633 existing) · caution `#F5C518`
- hatch overlays: friendly `#4FA8D8`@~38% 45° stripes pitch 10–12px · threat `#F4574D`@~38% (futures: zone-selection symbology)

## HUD GEOMETRY (pin2)
- ring gauges 1px hairline, tick every 6°, dash 2/3; radii 0–3px sharp; labels rgba(10,11,13,.55–.7) floats

## LIST/CLOCK STRUCTURE (pin5, structure-only)
- ranked row: 34–36px, 1px `rgba(60,130,200,.15)` separators, right-aligned colored values, no zebra
- boxless tabular clock; corner brackets: diagonal pair (TL+BR), 1.5px stroke @60%, 10–12px arms — ADOPTED on GTA card
- REJECTED as neon-decor: bloom on numerals/pins, scan-sweeps, gradient pill borders, title radial glow, colored drop-shadows

## Mapping → BDOC surfaces
| Surface | Treatment |
|---|---|
| `#gtaWidget` (radial gauge card, p232) | pin4 glass card + pin5 corner brackets (THIS PROTOTYPE) |
| `#gtaDetails` rows | 1px separators, right-aligned values, sublabel grays |
| `#gtaRing` track | `#232B36`, arc stroke remains JS threat-band |
| domain tab rail (p231) | FUTURE pass: active chip = cyan border+tint pattern |
| feed panels / news cards | FUTURE pass: same glass tokens |
| globe zone overlays | FUTURE: pin3 hatch symbology |
