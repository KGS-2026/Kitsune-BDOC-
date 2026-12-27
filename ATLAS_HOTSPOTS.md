# ATLAS HOTSPOTS — top danger zones (most-connected / longest). Change with care + suite.
| # | Function | File:Line | LOC | Fan-In | Fan-Out | Why dangerous |
| - | - | - | - | - | - | - |
| 1 | `indexOf()` | BDOC Deploy/netlify/functions/_lib/fusion.js:L120 | 13 | 100 | 12 | high blast radius: many callers/results depend on it |
| 2 | `togLy()` | BDOC Deploy/index.html:L0 | 2579 | 16 | 12 | every layer toggle routes here; wipes = layer loss |
| 3 | `svgToDataUri()` | BDOC Deploy/index.html:L0 | 2438 | 6 | 12 | high blast radius: many callers/results depend on it |
| 4 | `buildEntityPopup()` | BDOC Deploy/index.html:L0 | 8752 | 5 | 12 | high blast radius: many callers/results depend on it |
| 5 | `attachMeta()` | BDOC Deploy/index.html:L0 | 8146 | 5 | 12 | high blast radius: many callers/results depend on it |
| 6 | `_cotImportText()` | BDOC Deploy/index.html:L0 | 8138 | 5 | 12 | high blast radius: many callers/results depend on it |
| 7 | `showMo()` | BDOC Deploy/index.html:L0 | 2639 | 4 | 12 | high blast radius: many callers/results depend on it |
| 8 | `flyTo()` | BDOC Deploy/js/modules/net-builder.js:L914 | 2 | 28 | 12 | high blast radius: many callers/results depend on it |
| 9 | `placeBattleUnit()` | BDOC Deploy/index.html:L0 | 7433 | 3 | 12 | high blast radius: many callers/results depend on it |
| 10 | `latLonToMGRS()` | BDOC Deploy/index.html:L0 | 7643 | 3 | 12 | high blast radius: many callers/results depend on it |

Hot FILES (size/xref pressure): index.html, bdoc-wire.js, cesium-init.js, wire-function.test.js, wire-parse.test.js