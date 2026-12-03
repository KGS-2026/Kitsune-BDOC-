# innerHTML / HTML-sink audit (p228, 2026-12-03)

Scope: every `innerHTML =`, `innerHTML +=`, `outerHTML =`, `insertAdjacentHTML(` and `document.write(` in the shipped page and its scripts (`BDOC Deploy/*.html`, `js/`, `js/modules/`, `electron/`). Vendor bundles (`js/vendor/`) are excluded. Line numbers are as of branch `claude/p228-blue-team`.

**156 sinks.** 43 static markup, 8 clears, 24 with every value escaped or numeric, 81 reviewed by hand. 8 changed today, plus 2 related non-innerHTML spots in layers-air.js.

"Attacker-controllable" = the inserted text can come from a user file, a URL parameter, another user, or an upstream API / broadcast (ADS-B, AIS, RSS, government feeds). Data the signed-in user typed for themselves (saved views, watch zone names, Net Builder labels) is counted as N (self only).

Second layer that already existed: Cesium popups (`entity.description`) pass through `sanHTML()` (DOMPurify). **Open follow-up:** `sanHTML` allows the `onclick` attribute (popup buttons need it), so it is not a backstop against a handler that reaches a description unescaped. Fixing that needs the popup buttons moved to delegated listeners.

| # | Location | Kind | Attacker-controllable | Status | Note |
|---|---|---|---|---|---|
| 1 | `index.html:162` | STATIC | N | OK | literal markup, no data |
| 2 | `index.html:247` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (SEQ[i][0], SEQ[i][1]) |
| 3 | `index.html:1582` | STATIC | N | OK | literal markup, no data |
| 4 | `index.html:2009` | STATIC | N | OK | literal markup, no data |
| 5 | `index.html:2013` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() ((it.layerCount//0), new Date(it.saved).toLocaleDateString(), it.id, it.id) |
| 6 | `index.html:2185` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 7 | `index.html:2198` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (sc.bc, sc.bg, sc.bg, sc.bc) |
| 8 | `index.html:2318` | ESC | maybe | OK | every value goes through esc()/escH()/E() or is numeric |
| 9 | `index.html:2338` | CLEAR | N | OK | clears the element |
| 10 | `index.html:2376` | CLEAR | N | OK | clears the element |
| 11 | `index.html:2393` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (_tab===1?'OPERATIONS':'CONTENT') |
| 12 | `index.html:2394` | STATIC | N | OK | literal markup, no data |
| 13 | `index.html:2405` | STATIC | N | OK | literal markup, no data |
| 14 | `index.html:2415` | ESC | maybe | OK | every value goes through esc()/escH()/E() or is numeric |
| 15 | `index.html:2420` | STATIC | N | OK | literal markup, no data |
| 16 | `index.html:2426` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (_section('Details',`<p style="margin:0">, _section('Intelligence',`<p style="margi, _section('Possible Activity',`<p style=", _section('Response Plans',rpHtml,false)) |
| 17 | `index.html:2608` | STATIC | N | OK | literal markup, no data |
| 18 | `index.html:2611` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (ts, a.lon, a.lat, (a.alt*0.3048)) |
| 19 | `index.html:2975` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 20 | `index.html:3090` | ESC | maybe | OK | every value goes through esc()/escH()/E() or is numeric |
| 21 | `index.html:3091` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (i===this._idx?c.color:'transparent', i===this._idx?'rgba(232,179,73,0.06)':'t, c.color, c.sec) |
| 22 | `index.html:3238` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 23 | `index.html:3554` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 24 | `index.html:3755` | REVIEWED | Y | FIXED | msg(): AI / system panel. Callers pass HTML built from feed and API data. **Now sanitized by `_richSafe` (DOMPurify, formatting tags only).** |
| 25 | `index.html:3764` | REVIEWED | Y | FIXED | af()/rf(): alert feed. ~110 callers, some with upstream text (e.g. ADS-B callsign in layers-air.js). **af() now sanitizes each entry with `_richSafe`.** |
| 26 | `index.html:3946` | STATIC | N | OK | literal markup, no data |
| 27 | `index.html:4007` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 28 | `index.html:4043` | ESC | maybe | OK | every value goes through esc()/escH()/E() or is numeric |
| 29 | `index.html:4507` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 30 | `index.html:4732` | STATIC | N | OK | literal markup, no data |
| 31 | `index.html:4749` | STATIC | N | OK | literal markup, no data |
| 32 | `index.html:6153` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (typeBtns, lat, lon) |
| 33 | `index.html:7447` | STATIC | N | OK | literal markup, no data |
| 34 | `index.html:7451` | ESC | maybe | OK | every value goes through esc()/escH()/E() or is numeric |
| 35 | `index.html:7462` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (colors[r.type]//'var(--t3)', icons[r.type]//'\u2022', r.type) |
| 36 | `index.html:7654` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 37 | `index.html:7657` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 38 | `index.html:7727` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 39 | `index.html:7744` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (src) |
| 40 | `index.html:8060` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (r.uri, svgToDataUri(buildNatoSVG(v,battleColor,, k===battleSelectedIcon?' active':'', v.cat) |
| 41 | `index.html:8370` | STATIC | N | OK | literal markup, no data |
| 42 | `index.html:8371` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (vis.valid?'':' · <span class="bad">not i) |
| 43 | `index.html:8372` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (window._bpSymFailed?'simple icon (standa) |
| 44 | `index.html:8476` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (typeOpts, opt(S.AFFILIATIONS,st.aff), opt(S.CONDITIONS,st.cond), opt(S.ECHELONS,st.ech,e=>e.name+(e.mark?) |
| 45 | `index.html:8496` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (v.valid?'':' · <span class="bad">not in ) |
| 46 | `index.html:8601` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() ((names[tool]//tool.toUpperCase())) |
| 47 | `index.html:10609` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (msg) |
| 48 | `index.html:10620` | CLEAR | N | OK | clears the element |
| 49 | `index.html:10639` | CLEAR | N | OK | clears the element |
| 50 | `index.html:10663` | CLEAR | N | OK | clears the element |
| 51 | `index.html:10777` | CLEAR | N | OK | clears the element |
| 52 | `index.html:10875` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 53 | `index.html:10895` | ESC | maybe | OK | every value goes through esc()/escH()/E() or is numeric |
| 54 | `index.html:11013` | STATIC | N | OK | literal markup, no data |
| 55 | `index.html:11032` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 56 | `index.html:11034` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (zoneNum) |
| 57 | `index.html:11037` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (pRes.status) |
| 58 | `index.html:11040` | ESC | maybe | OK | every value goes through esc()/escH()/E() or is numeric |
| 59 | `index.html:11173` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 60 | `index.html:11198` | STATIC | N | OK | literal markup, no data |
| 61 | `index.html:11248` | STATIC | N | OK | literal markup, no data |
| 62 | `index.html:11722` | STATIC | N | OK | literal markup, no data |
| 63 | `index.html:12049` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 64 | `index.html:12277` | STATIC | N | OK | literal markup, no data |
| 65 | `index.html:12284` | ESC | maybe | OK | every value goes through esc()/escH()/E() or is numeric |
| 66 | `index.html:12295` | ESC | maybe | OK | every value goes through esc()/escH()/E() or is numeric |
| 67 | `index.html:12323` | STATIC | N | OK | literal markup, no data |
| 68 | `index.html:12335` | STATIC | N | OK | literal markup, no data |
| 69 | `index.html:12494` | STATIC | N | OK | literal markup, no data |
| 70 | `index.html:12661` | STATIC | N | OK | literal markup, no data |
| 71 | `index.html:12682` | ESC | Y | FIXED | METAR panel: station code came from popup args unescaped. **Now esc(icao).** |
| 72 | `index.html:12687` | ESC | Y | FIXED | METAR panel: station code came from popup args unescaped. **Now esc(icao).** |
| 73 | `index.html:12699` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (icao, t?' · '+esc(t.slice(0,16))+'Z':'', fcColor, fcColor) |
| 74 | `index.html:12717` | ESC | maybe | OK | every value goes through esc()/escH()/E() or is numeric |
| 75 | `index.html:12735` | STATIC | N | OK | literal markup, no data |
| 76 | `index.html:12740` | STATIC | N | OK | literal markup, no data |
| 77 | `index.html:12742` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (isCrit?`<div style="flex-shrink:0;font-s, col) |
| 78 | `index.html:12756` | ESC | Y | FIXED | CISA KEV list (API response). dateAdded/dueDate were unescaped. **Now esc().** |
| 79 | `index.html:12778` | STATIC | N | OK | literal markup, no data |
| 80 | `index.html:12783` | STATIC | N | OK | loading message, literal markup |
| 81 | `index.html:12785` | REVIEWED | Y | FIXED | Polymarket (API response): probability went into style width and text raw. **Now clamped Number 0-100.** |
| 82 | `index.html:12815` | ESC | maybe | OK | every value goes through esc()/escH()/E() or is numeric |
| 83 | `index.html:12835` | STATIC | N | OK | literal markup, no data |
| 84 | `index.html:12845` | ESC | maybe | OK | every value goes through esc()/escH()/E() or is numeric |
| 85 | `index.html:12866` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (gCol, gScale, gCol, kp) |
| 86 | `index.html:13357` | STATIC | N | OK | literal markup, no data |
| 87 | `index.html:13706` | STATIC | N | OK | literal markup, no data |
| 88 | `index.html:13716` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 89 | `index.html:14018` | STATIC | N | OK | literal markup, no data |
| 90 | `index.html:14136` | ESC | maybe | OK | every value goes through esc()/escH()/E() or is numeric |
| 91 | `index.html:14252` | REVIEWED | Y | FIXED | Spotify playlists (API response): id inside an onclick JS string. **Now [A-Za-z0-9] only; track count Number().** |
| 92 | `index.html:14438` | STATIC | N | OK | literal markup, no data |
| 93 | `index.html:14456` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 94 | `js/aircraft-photo.js:41` | STATIC | N | OK | literal markup, no data |
| 95 | `js/aircraft-photo.js:65` | ESC | maybe | OK | every value goes through esc()/escH()/E() or is numeric |
| 96 | `js/auth.js:334` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 97 | `js/auth.js:335` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (qr) |
| 98 | `js/auth.js:363` | STATIC | N | OK | literal markup, no data |
| 99 | `js/auth.js:387` | STATIC | N | OK | literal markup, no data |
| 100 | `js/auth.js:394` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (c, c, this.tier.toUpperCase()) |
| 101 | `js/auth.js:400` | CLEAR | N | OK | clears the element |
| 102 | `js/bdoc-alerts.js:114` | ESC | maybe | OK | every value goes through esc()/escH()/E() or is numeric |
| 103 | `js/bdoc-alerts.js:182` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (x.k, IN) |
| 104 | `js/bdoc-analyst.js:216` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 105 | `js/bdoc-analyst.js:223` | STATIC | N | OK | literal markup, no data |
| 106 | `js/bdoc-analyst.js:250` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (html) |
| 107 | `js/bdoc-analyst.js:299` | STATIC | N | OK | literal markup, no data |
| 108 | `js/bdoc-atak.js:158` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (ts, mgrs, lat, lon) |
| 109 | `js/bdoc-atak.js:276` | ESC | maybe | OK | every value goes through esc()/escH()/E() or is numeric |
| 110 | `js/bdoc-layer-meter.js:328` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 111 | `js/bdoc-layer-meter.js:406` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 112 | `js/bdoc-lite.js:93` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 113 | `js/cesium-init.js:573` | STATIC | N | OK | literal markup, no data |
| 114 | `js/cesium-init.js:774` | STATIC | N | OK | literal markup, no data |
| 115 | `js/cesium-init.js:778` | STATIC | N | OK | literal markup, no data |
| 116 | `js/cesium-init.js:1321` | STATIC | N | OK | literal markup, no data |
| 117 | `js/cesium-init.js:1545` | STATIC | N | OK | literal markup, no data |
| 118 | `js/data.js:220` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 119 | `js/telemetry.js:21` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (e.ts, e.sev, e.sev.toUpperCase()) |
| 120 | `js/modules/aoi-watch.js:494` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 121 | `js/modules/cam-wall.js:448` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (regionOpts, CAM_WALL.kinds.map(k => `<option>${k}</o, this.tiles.map((_, i) => `<div class="cw, i + 1) |
| 122 | `js/modules/cam-wall.js:519` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 123 | `js/modules/cam-wall.js:527` | ESC | maybe | OK | every value goes through esc()/escH()/E() or is numeric |
| 124 | `js/modules/county-brief.js:131` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (msg) |
| 125 | `js/modules/county-brief.js:176` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 126 | `js/modules/county-brief.js:219` | STATIC | N | OK | literal markup, no data |
| 127 | `js/modules/eu-feeds.js:252` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (this.days().map((d, i) => `<button data-) |
| 128 | `js/modules/eu-feeds.js:269` | ESC | maybe | OK | every value goes through esc()/escH()/E() or is numeric |
| 129 | `js/modules/geosat.js:312` | STATIC | N | OK | literal markup, no data |
| 130 | `js/modules/geosat.js:351` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 131 | `js/modules/layers-air.js:457` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (m==='type'?'on':'', m==='alt'?'on':'') |
| 132 | `js/modules/layers-air.js:658` | ESC | maybe | OK | every value goes through esc()/escH()/E() or is numeric |
| 133 | `js/modules/layers-air.js:886` | STATIC | N | OK | literal markup, no data |
| 134 | `js/modules/layers-air.js:887` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (a.lon, a.lat, a.isVIP?'#4A9EFF':'var(--t3)') |
| 135 | `js/modules/layers-air.js:1147` | REVIEWED | Y | FIXED | Aircraft readout: TRACK button put callsign inside onclick with only ' stripped (" or > broke out). **Now hex [0-9a-f]{6}, callsign [A-Za-z0-9 _-]{12}.** |
| 136 | `js/modules/layers-gpsjam.js:86` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 137 | `js/modules/layers-incidents.js:151` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 138 | `js/modules/layers-military.js:816` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 139 | `js/modules/layers-military.js:930` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (accent, accent, accent, brLabel) |
| 140 | `js/modules/mesh-world.js:363` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (st, end(MW.from,'FROM'), pick('from'), end(MW.to,'TO')) |
| 141 | `js/modules/mesh-world.js:389` | CLEAR | N | OK | clears the element |
| 142 | `js/modules/mesh-world.js:392` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (GROUP_COL[MW.data.grp[i]]) |
| 143 | `js/modules/mesh-world.js:432` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 144 | `js/modules/net-builder.js:299` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (iconSvg(d.type,false), meta.color, d.capture?'checked':'', linkRows) |
| 145 | `js/modules/net-builder.js:316` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (Object.entries(CABLES).map(([k,c])=>`<op, k===l.cable?'selected':'', c.label, t.pkts) |
| 146 | `js/modules/net-builder.js:500` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (r.sid?` onclick="NetBuilder.flyTo('${r.s, r.sid, r.t.toTimeString().slice(0,8), PROTO_COLORS[r.proto]//'#ddd') |
| 147 | `js/modules/net-builder.js:832` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (devBtns, cabBtns, PROTO_FILTERS.map(p=>`<label><input type, p) |
| 148 | `js/modules/outage-watch.js:92` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (prebuilt html variable) |
| 149 | `js/modules/signals.js:190` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (this._where(n.r) ? ' — ' + esc(this._whe) |
| 150 | `js/modules/signals.js:224` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (SIGNALS_CFG.presets.map((x, i) => `<opti) |
| 151 | `js/modules/signals.js:275` | ESC | maybe | OK | every value goes through esc()/escH()/E() or is numeric |
| 152 | `js/modules/signals.js:281` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (this._lvl(n.r), n.r == null ? '?' : n.r, R) |
| 153 | `js/modules/signals.js:292` | ESC | maybe | OK | every value goes through esc()/escH()/E() or is numeric |
| 154 | `js/modules/signals.js:293` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (at ? ' · checked ' + at : '') |
| 155 | `js/modules/signals.js:294` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (col, a.type ? ' · ' + esc(a.type) : '', at) |
| 156 | `js/modules/skybridge.js:258` | REVIEWED | N | OK | reviewed by hand: unescaped parts are internal state, numbers, own constants or html built above with esc() (live?'#3DFFB0':'#FF6B66', live?'● RX':'NO RECEIVER', st.rf, st.chunks) |
| 157 | `js/modules/layers-air.js` | related | Y | FIXED | aircraft popup TRACK button (Cesium description, not an innerHTML sink): same callsign/hex fix |
| 158 | `js/modules/layers-air.js` | related | Y | FIXED | trackAircraft(): af('Camera locked on '+callsign) now esc(callsign) |
