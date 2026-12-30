# ATLAS HOTSPOTS — top danger zones (most-connected / longest). Change with care + suite.
| # | Function | File:Line | LOC | Fan-In | Fan-Out | Why dangerous |
| - | - | - | - | - | - | - |
| 1 | `indexOf()` | BDOC Deploy/netlify/functions/_lib/fusion.js:L120 | 13 | 101 | 12 | high blast radius: many callers/results depend on it |
| 2 | `togLy()` | BDOC Deploy/index.html:L0 | 2591 | 17 | 12 | every layer toggle routes here; wipes = layer loss |
| 3 | `svgToDataUri()` | BDOC Deploy/index.html:L0 | 2450 | 6 | 12 | high blast radius: many callers/results depend on it |
| 4 | `buildEntityPopup()` | BDOC Deploy/index.html:L0 | 8764 | 5 | 12 | high blast radius: many callers/results depend on it |
| 5 | `attachMeta()` | BDOC Deploy/index.html:L0 | 8158 | 5 | 12 | high blast radius: many callers/results depend on it |
| 6 | `_cotImportText()` | BDOC Deploy/index.html:L0 | 8150 | 5 | 12 | high blast radius: many callers/results depend on it |
| 7 | `flyTo()` | BDOC Deploy/js/modules/net-builder.js:L914 | 2 | 29 | 12 | high blast radius: many callers/results depend on it |
| 8 | `showMo()` | BDOC Deploy/index.html:L0 | 2651 | 4 | 12 | high blast radius: many callers/results depend on it |
| 9 | `placeBattleUnit()` | BDOC Deploy/index.html:L0 | 7445 | 3 | 12 | high blast radius: many callers/results depend on it |
| 10 | `latLonToMGRS()` | BDOC Deploy/index.html:L0 | 7655 | 3 | 12 | high blast radius: many callers/results depend on it |

Hot FILES (size/xref pressure): index.html, bdoc-wire.js, cesium-init.js, wire-function.test.js, wire-parse.test.js