# ION_DEPENDENCIES.md — billable-map-dependency register
_Imagery-fix pass, 2026-12-05 (directive §6). Scope: every Cesium Ion asset, every billable/quota'd map dependency in CLIENT code, and the credit-legal basis. Audience: CEO + auditors._

## 1. Cesium Ion status: ZERO (removed at p226)
- The ion token that used to sit in `index.html` was removed in **p226 `d04619d`** ("Cesium ion token and ion assets gone") because **Cesium ion's free tier is personal/non-commercial only** — using it inside a paid product is a terms violation, not a savings plan.
- Hard-blanked in client so nothing can silently fall back (cesium-init.js head):
  `Cesium.Ion.defaultAccessToken=''` and `Cesium.ArcGisMapService.defaultAccessToken=''`.
- Therefore: **no ion asset list exists** — free-tier or billable — because the client performs zero `api.cesium.com` calls. Verified in-code (blanked tokens) and by the absence of ion hosts in boot resource traces (droplet probes, 2026-12-04/05).

## 2. Keys present in the client/serving path
| Key | Where | Restricted? | Billable? | Cap / status |
|---|---|---|---|---|
| `ESRI_API_KEY` (optional upgrade path) | Netlify env → served by `netlify/functions/config.js`, never bundled | Referrer-locked to `kgsbdoc.netlify.app`; PAYG turned **off** per p226 note | Only if PAYG re-enabled | App runs keyless without it (the no-key branch is the DEFAULT path) |
| ion tokens | — | n/a | n/a | **none in client** (see §1) |
| Cesium's demo tokens | blanked | — | — | removed defensively |

**Directive compliance:** "Borders must never depend on a client-held billable key again" — borders now come from `data/borders-ne50m.json`, `data/ne-land-fill.json`, `data/borders-us-counties.json` (all static, all public-domain) + zero-key tiles. No key touches borders.

## 3. Data sources actually in use (all zero-cost)
| Source | License | Billable risk | Notes |
|---|---|---|---|
| Natural Earth 1:50m boundaries, 110m land fills | Public domain | none | self-hosted JSON, `naturalearthdata.com` |
| U.S. Census Bureau county cartographic boundaries (1:500k) | Public domain | none | self-hosted compact JSON |
| NASA GIBS Blue Marble (VIIRS/BMNG) | NASA open data | none | GIBS usage policy: courteous caching, no key |
| USGS National Map Imagery/ImageryTopo/Topo/3DEP | US Gov public domain | none | fair-use tile etiquette |
| AWS Terrain Tiles (terrarium PNG) | Free/Open w/ attribution (AWS Sample dataset) | none | CREDIT: "Terrain: USGS 3DEP, SRTM … via AWS Terrain Tiles" |
| Esri basemaps | **keyed path only** | metered if PAYG on | dormant without `ESRI_API_KEY` |

## 4. CREDITS — legal minimum vs optional (the compliance record for the corner stamp)
Rules honored in the new single-line corner credit (`#bdocMapCredits`): **collect + compact + keep legible + keep the one-click "Data attribution" lightbox** — nothing deleted, nothing hidden.

LEGALLY REQUIRED (do not shrink below):
1. **CesiumJS engine** — the Apache-2.0 license does NOT mandate a UI credit; Cesium's own guidance keeps "Cesium" branding inside its default credit display, which we retain (logo + link) inside the compact container.
2. **Esri** (when the keyed path is active): Esri's terms require visible attribution "Esri, Maxar, Earthstar Geographics…" per style — this arrives through the imagery-layer credit stream into the container; NOT removable.
3. **HERE / Garmin / other via Esri Dark Gray** (keyed mini-map): same Esri attribution pipeline.
4. **Cesium ion assets** — if ever reintroduced: Ion Terms §2(c)/attribution clauses require keeping the per-asset attribution the API supplies (auto-flows into the same container). Zero ion assets today.
5. **OSM-derived** tiles (if ever added): ODbL requires "© OpenStreetMap contributors".

ATTRIBUTION EXPECTED / COURTESY (not legally coercive, kept because industry-standard + directive wants compliant stamp):
- NASA GIBS imagery credit line.
- USGS The National Map + 3DEP terrain statement.
- AWS Terrain Tiles dataset line.
- Natural Earth / U.S. Census Bureau boundary lines (public domain — credited as data provenance).

IMPLEMENTATION (this pass): every provider credit funnels into ONE container bottom-right, single visible line, 10px mono, horizontally scrollable, expand-link → full lightbox list. Border/bundle credits: "Boundaries: Natural Earth · US Census" appended server-side-agnostic via the borders slot (`CREDIT.borders`).
