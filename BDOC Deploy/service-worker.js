// KGS BDOC — Service Worker
// Enables offline operation and caches all critical assets after first online load.
// Strategies: Cache-first for static assets, Stale-while-revalidate for API data.
// Cache names include version so bumping SW_VERSION forces a cache refresh on deploy.

// (prev) const SW_VERSION = 'bdoc-v227';  // p241: layer zoom surgery — label DDC 120km->20km, county gate unified w/ hysteresis, dive-width boost w/ lazy-load race fix
// (prev) const SW_VERSION = 'bdoc-v228';  // p242: cursor-coords camera ground-fill (touch/idle dead-strip), SW reg guard, ticker style typo + desktop clearance pad, crisis row gap ((prev) v227)
// (prev) const SW_VERSION = 'bdoc-v229';  // p243: AOR plate world-view floor (crisis plate no longer vanishes at flyHome), nav-widget limb scrim, aoi-hatch v=p243 + css ?v=p243
// (prev) const SW_VERSION = 'bdoc-v230';  // p244: cloud veil tame — IR cloud sectors gamma/saturation-tuned, GOES pair 0.7->0.5, Meteosat 0.9->0.55, WxClouds fallback parity; geosat & co ?v=p244 ((prev) v229)
// (prev) const SW_VERSION = 'bdoc-v231';  // p245: pick ladder everywhere — screenToLatLon rung-3 ellipsoid (battle/right-click/AOI converter), scale-legend pair + ISR hover ladder; bdoc-isr ?v=p245 ((prev) v230)
// (prev) const SW_VERSION = 'bdoc-v232';  // p246: border swell — NE country/state hairlines get the countyBoost zoom ramp (three-tier height curve), basemap+cesium-init ?v=p246, stale p156-style dup pins swept ((prev) v231)
// (prev) const SW_VERSION = 'bdoc-v233';  // p247: red team wave 1 — enforced CSP phase-1 (object-src/base-uri/form-action/frame-ancestors), cf-radar-embeds 404, sanHTML strip-tags fallback, stripe generic error, desktop-release SHA pins ((prev) v232)
// (prev) const SW_VERSION = 'bdoc-v234';  // p248: nation-state wave defenses — plausible self-hosted (dead-404 + unSRI fix), sitrep-engine safeUrl gates, electron server.js loopback Host guard ((prev) v233)
// (prev) const SW_VERSION = 'bdoc-v235';  // p249: night watch closes — ogimage img+redirect SSRF guard, overpass 8KiB cap, ip2location incidents-tier, admin-key header-only, MFA check fail-closed ((prev) v234)
// (prev) const SW_VERSION = 'bdoc-v236';  // p250: UI-attack wave seeds into cyber-incidents (9 states, multi-source, Census centroids, 45-day aging) ((prev) v235)
// (prev) const SW_VERSION = 'bdoc-v237';  // p251: square gone (USGS world z0-8 + NA hi-res, no clip), entity-event leak fixed + watchdog, borders default ON/densified+lifted, hybrid/topo/streets repaired, limb labels; basemap+cesium-init ?v=p251 ((prev) v236)
// (prev) const SW_VERSION = 'bdoc-v238';  // p252: UI bug wave — style icons single-source sync + persisted basemap boot-restore, ensureNE promise memo (no double borders), radar scrub painter-blind reset, ctx menu top-bar clamp/z; cesium-init+basemap ?v=p252 ((prev) v237)
// (prev) const SW_VERSION = 'bdoc-v239';  // p253: borders don't blink — NE+county lines gain depth-fail ghost material (buried-by-terrain stretches render faint, not gone; 1.146 drops the ctor option, assignment path), lift 20→40 m, styles never suppress borders layer, borderBoost NaN armor; basemap+cesium-init ?v=p253 ((prev) v238)
// (prev) const SW_VERSION = 'bdoc-v240';  // p254: console skin (Astra v2 audited: tokens+skin css + opt-in adapter console.js guarded by data-kgs-console, feed-health reader parses text only) — skin trio ?v=p254 ((prev) v239)
// (prev) const SW_VERSION = 'bdoc-v241';  // p255: feed truth — dead feeds read unknown not clear, NWS alerts placed by zone code and ranked, fires sampled worldwide, no double-drawn layers; js/bdoc-feed-truth.js ?v=p255 (new), modules ?v=p255 ((prev) v240)
const SW_VERSION = 'bdoc-v242';  // p256: flight route looked up per clicked aircraft (FR24 bills per flight), feed health reads only top-level markers


// (prev) const SW_VERSION = 'bdoc-v214';  // p229: bug-hunt wave — imagery layer ownership renamed _bdocBase (map styles work, no more leaking stacks), honest AS OF ages, GPU tier 2 reachable, phones off 4x MSAA, offline strip sees stale/cache-only feeds, offline tier grace at cold start, 2FA hold enforced in every sign-in path, sitrep/news/outage GDELT calls proxy-first, DOC trends fast-empty; js/data.js ?v=p229, js/auth.js ?v=p229, js/cesium-init.js ?v=p229, js/bdoc-basemap.js ?v=p229, modules _version p229
// (prev) const SW_VERSION = 'bdoc-v213';  // p228: blue-team pass: per-IP limits on functions, Stripe webhook tolerance + idempotency, promo caps, feed/toast HTML sanitised, paid layers stop falling back to public sources on a guard refusal, Turnstile-ready auth; js/bdoc-captcha.js ?v=p228 (new), js/auth.js ?v=p228, js/bdoc-wire.js ?v=p228, js/modules/* ?v=p228
// (prev) const SW_VERSION = 'bdoc-v212';  // p227: feed health stops crying wolf — a source nobody has pulled lately is IDLE (last pull fine), not DOWN; only a failed pull is DOWN. js/bdoc-feed-health.js ?v=p227, css/bdoc-feed-health.css ?v=p227, _lib/feed-health.js grade + feed-health.mjs counts.idle
// (prev) const SW_VERSION = 'bdoc-v211';  // p226: map sources commercial-OK: Cesium ion token and ion assets gone, Esri keyless basemaps gone; js/bdoc-basemap.js ?v=p226 (Esri via ESRI_API_KEY, else NASA GIBS + USGS; AWS Terrain Tiles; Natural Earth borders in /data/borders-ne50m.json), cesium-init.js / filters.js / bdoc-layer-meter.js ?v=p226; Esri tile requests pass straight to the network (their URLs carry the key)
// (prev) const SW_VERSION = 'bdoc-v210';  // p225: link attribution (js/bdoc-attribution.js ?v=p225: utm_* tags kept in localStorage, sent with signup and Stripe Checkout); js/auth.js ?v=p225
// (prev) const SW_VERSION = 'bdoc-v209';  // p221-p224: weather rebuilt (proxy-wx, wx-suite), live satellite loop (geosat), U.S. sensor layers (proxy-sensors), fused county maps (proxy-fused); js/bdoc-layer-meter.js ?v=p224; modules stay p212; bdoc-v208 left for p220
// (prev) const SW_VERSION = 'bdoc-v207';  // p219: AIS behaviour events from the relay (went dark, possible ship-to-ship, impossible jump; tools/wire/lib/ais-behavior.js), cleaned in _lib/ais.js, served by proxy-ais, drawn under the vessels layer and searchable (type:event kind:dark)
// (prev) const SW_VERSION = 'bdoc-v206';  // p218: radius alerts by Telegram, ntfy, email, Discord, Slack, signed webhook (Signal and SMS when switched on): js/bdoc-alerts.js ?v=p218, TEXT ME on search results, js/bdoc-analyst.js ?v=p218.
// (prev) const SW_VERSION = 'bdoc-v205';  // p217: analyst core: BQL + plain-English queries over every live layer (js/bdoc-query.js, bdoc-ontology.js, bdoc-rules.js, bdoc-analyst.js ?v=p217), alert rules with history, case file export (GeoJSON/KML/CSV/Markdown); search bar geocodes on Enter only; kitsune-ai.js ?v=p217.
// (prev) const SW_VERSION = 'bdoc-v204';  // p216: phone view (js/bdoc-lite.js ?v=p216, css/bdoc-lite.css ?v=p216: county brief, launch-notes form, NWS alert count); /pricing and /vets pages (not precached, network-first like every page); ?subscribe= plan links
// (prev) const SW_VERSION = 'bdoc-v203';  // p214: ships worldwide through the droplet relay (proxy-ais; no AISStream key in the page); satellite mosaic layer is NASA GIBS Blue Marble instead of EOX; bdoc-layer-meter.js ?v=p214
// (prev) const SW_VERSION = 'bdoc-v202';  // p213: GDELT 24 h store (gdelt-gkg-tick.mjs) with story clustering; cyber incidents without Google News (GDELT + CERT-FR, CERT-EU, FBI IC3), state-actor and named-target rules; feed health strip (js/bdoc-feed-health.js ?v=p213, css ?v=p213, feed-health.mjs); bdoc-cyber-map.js ?v=p213; modules stay p212
// (prev) const SW_VERSION = 'bdoc-v201';  // p212: server paywall on all 42 proxies (guard.js), paid answers kept in their own -gated cache and read only for signed-in requests; Network Builder restored; no workspace or scanner names in analytics
// (prev) const SW_VERSION = 'bdoc-v200';  // p211: three free open-data layers in js/modules/layers-open.js (SPC Day 1 outlook, Safecast radiation, UCDP events via new proxy-ucdp); ThreatFox and C2IntelFeeds removed from proxy-cyber (non-commercial terms); OpenFEMA disclaimer on sources.html; modules ?v=p211, auth.js ?v=p211, bdoc-layer-meter.js ?v=p211
// (prev) const SW_VERSION = 'bdoc-v199';  // p210: licence clean-up step 1 — adsb.fi, OpenSky, NewsAPI, GNews, NewsData, WAQI, Cloudflare Radar API, TeleGeography and iNaturalist API calls removed; ip-api -> IP2Location LITE (country level); RainViewer -> NOAA MRMS; undersea cables from OpenStreetMap; wildlife and plants from GBIF CC0/CC BY; air quality and AOI weather off (Open-Meteo non-commercial); scanner audio opens broadcastify.com; aircraft photos in a free Tools > Aircraft Photo panel; Google 3D Photo off; map credit bar visible; config no longer returns a Google Maps key; LazyLoader + modules ?v=p210, data/kitsune-ai/layer-meter/cesium-init/bdoc.css ?v=p210
// (prev) const SW_VERSION = 'bdoc-v198';  // p209: auth.js ?v=p209 (js/* is immutable for a year, so a changed file needs a new ?v=); annual plans back in the plans window (Operator $99.99/yr, Analyst $299.99/yr, Command $4,999/yr); auth.js no longer forces annual to monthly; stripe-checkout checks the yearly price is active recurring/year and answers 409 annual_unavailable otherwise (client then falls back to monthly)
// (prev) const SW_VERSION = 'bdoc-v197';  // p208b: mesh-nodes answers 200 {status:'not_provisioned'} (was a 503 = red console error on every page load); mesh-globe-layer.js ?v=p208 stops polling on it
// (prev) const SW_VERSION = 'bdoc-v196';  // p208: dead-feed audit — IOC layer C2 leg back (ThreatFox needs an abuse.ch Auth-Key since 2026-10-21; now Feodo + C2IntelFeeds keyless, ThreatFox when ABUSECH_AUTH_KEY set, per-feed status in the toast); proxy-overpass races 4 mirrors with a User-Agent (was 429 on every call)
// (prev) const SW_VERSION = 'bdoc-v195';  // p206: W1.1 layer state: load meter, off-screen culling, sleeping layers, clean start + Restore last layers
// (prev) const SW_VERSION = 'bdoc-v194';  // p207: clock truth (header clock corrected to server time, LIVE shows CLOCK OFF, skew rechecked)
// (prev) const SW_VERSION = 'bdoc-v193';  // p201-p205: security baseline (old fallback keys removed, new Cesium token, Supabase-facing functions locked down, site canaries, p200 CI checks)
// (prev) const SW_VERSION = 'bdoc-v192';  // p188: saved workspace survives a late-loading paid tier (merge, not overwrite; restore re-runs on tier change); War Room no longer toggled on-then-off by boot restore + auto-arm racing (which also opted users out of War Room forever); auth.js ?v=p188
// (prev) const SW_VERSION = 'bdoc-v191';  // p187: pricing window one column on phones (inline 4-col style beat the phone rule), annual buttons hidden (yearly Stripe prices are one-time), fake aggregateRating removed from JSON-LD, plan cards list only real features, founding-member banner, veteran $4.99 line + ?vet=1 one-click discount link, plain-language title / boot line / welcome text; bdoc.css ?v=p187
// (prev) const SW_VERSION = 'bdoc-v190';  // p186: floating boxes share one stack under the alert banner (a box under a bigger panel can come forward, a dragged box stays over the boxes it crosses, top-bar menus and the sign-in / pricing dialogs open over every panel), the FEMA banner can no longer be dragged or covered, View > Reset Panel Positions; TAK import keeps callsigns as written (any alphabet), keeps emergency / stability / pre-p175 units through a round trip, is one undo step per file, skips alerts cancelled in the same file and no longer freezes on long remarks; CASEVAC goes to TAK as b-r-f-h-c; a plan file cannot put events of its own into the TAK export; five boot scripts added to the offline precache
// (prev) const SW_VERSION = 'bdoc-v189';  // p185c: upstream 'minor' is a weak cascade signal (weight 2), only major/critical or news-detected upstream = HIGH; p185b: fusion KINETIC leg filters crime/protest codes outside a theater, SYSTEMIC needs a major; p185: Causal Fusion v2 (rebased p164) — official statuspage incident text as a CYBER leg, UPSTREAM PROVIDER cascade attribution, incident-archive KINETIC leg (150 km / 48 h), SYSTEMIC fallback, corroboration lifts confidence a tier, statuspage MAJOR outages plotted + fused, GTA INFRA weighted by attributed cause
// (prev) const SW_VERSION = 'bdoc-v188';  // p185b: kinetic/systemic filters
// (prev) const SW_VERSION = 'bdoc-v187';  // p185 first cut (same content, pre-filter)
// (prev) const SW_VERSION = 'bdoc-v186';  // p184: Cyber layer draws origin lines: an arc from the country a report names as the attacker ("Iran-linked group", "Russian hackers", "Volt Typhoon") to the victim's pin, arrow at the victim; panel lists where attacks came from, with a lines on/off switch
// (prev) const SW_VERSION = 'bdoc-v185';  // p182: Cyber layer shows reported incidents where they happened (water systems by state, hospitals, blood banks, supermarkets…) from cyber news, local news and CISA, placed at county / town / state / country level; the made-up East Coast / West Coast hotspots and random arcs are gone
// (prev) const SW_VERSION = 'bdoc-v184';  // p181: FEMA national alerts and the nationwide EAS test as a banner across the top (every plan) and as Web Push (gov-alert, gov-alert-tick every minute)
// (prev) const SW_VERSION = 'bdoc-v183';  // p179: Battle Tracker undo / delete / watchlist toasts escape the item's label (a crafted .bdoc.json plan label could run script); plan files lose < > in labels and names
// (prev) const SW_VERSION = 'bdoc-v182';  // p180: links in the map info box (OPEN SOURCE →, Copernicus ↗ …) open as normal tabs; sites that send Cross-Origin-Opener-Policy (atlas.ripe.net) no longer show "refused to connect". v181 is held by p179 (toast labels)
// (prev) const SW_VERSION = 'bdoc-v180';  // p178: every floating box and pop-up drags by its title bar (mouse / pen, desktop); pressing a covered box brings it to the front in its own layer; the map info box comes out of the globe's layer
// (prev) const SW_VERSION = 'bdoc-v179';  // p177: CoT import (TAK → BDOC): OPEN TAK places ATAK / WinTAK / iTAK events as 2525C units and markers; same uid updates, TAK uid / type go back out
// (prev) const SW_VERSION = 'bdoc-v178';  // p176: military map layers: PLA Rocket Force bases draw the 2525C missile-unit symbol (was an invalid code, drawn as a question mark); Space Force bases get a valid space-track code
// (prev) const SW_VERSION = 'bdoc-v177';  // p175: Battle Tracker units are real MIL-STD-2525C / APP-6 symbols (side, status, size, HQ / task force / dummy, strength, designation, custom SIDC), edit dialog, correct TAK types
// (prev) const SW_VERSION = 'bdoc-v176';  // p174: double-click a SIT card to expand it beside the panel; live OSINT cards show place, source and time instead of the headline twice
// (prev) const SW_VERSION = 'bdoc-v175';  // p173: helicopters no longer drawn as jets (W3 + 7 more codes, wider name match); info box moves clear of the parked compass; Undo button moves under the coordinate bar, red
// (prev) const SW_VERSION = 'bdoc-v174';  // p172: fire danger forecast opens to Operator; locked layers name the plan that unlocks them (Analyst-only layers no longer say Operator)
// (prev) const SW_VERSION = 'bdoc-v173';  // p171: European open data: Meteoalarm warnings (39 countries), Copernicus EMS activations, GWIS fire danger forecast (7 days, worldwide)
// (prev) const SW_VERSION = 'bdoc-v172';  // p170: Signals layer (SIGINT group): HF radio conditions (NOAA scales), emergency squawks 7500/7600/7700 worldwide, public KiwiSDR receivers + listen
// (prev) const SW_VERSION = 'bdoc-v171';  // p169: Cam Wall regions (Middle East, Ukraine & Russia, Taiwan Strait, Korea), stationary cams only (no news / restreams), one live player, operator anomaly log
// (prev) const SW_VERSION = 'bdoc-v170p';  // p168p: stale-copy port — AOI Watch (Natanz + Hormuz), Cam Wall (Middle East), Pickaxe + Qeshm markers, Sanctions/Alliances drop hidden countries, FIRMS days ≤ 5
// (prev) const SW_VERSION = 'bdoc-v170';  // p168b: county brief names feeds that did not answer, so NORMAL never reads as all clear
// (prev) const SW_VERSION = 'bdoc-v169';  // p168: county brief for emergency managers (county-brief function, printable SITREP)
// (prev) const SW_VERSION = 'bdoc-v168';  // p167: GPS jamming layer (gps-interference-tick, every 15 min)
// (prev) const SW_VERSION = 'bdoc-v167';  // p166: local-bridge off switch, NOAA forecast rain, Sentinel-2 2016 (CC BY), Sources & Licenses page
// (prev) const SW_VERSION = 'bdoc-v166';  // p165: watch zones reach your phone with BDOC closed (zone-alerts-tick, every 5 min)
// (prev) const SW_VERSION = 'bdoc-v164s';  // p163s: layer sweep fixes — DeepState front line, cloud IR, OWM temperature, GDACS empty results, mesh polling
// (prev) const SW_VERSION = 'bdoc-v164i';  // p163i: iPad fix — Safari shims for Cesium 1.146, iPadOS gets the mobile GPU tier
// (prev) const SW_VERSION = 'bdoc-v164';  // p163: incident archive layer, Iran theater in War Room
// (prev) const SW_VERSION = 'bdoc-v163';  // p161 + p162 together: Web Push re-keys a subscription on a retired VAPID key, and function calls carry the JWT
// (prev) const SW_VERSION = 'bdoc-v162';  // p162: bdoc-auth-fetch reads window.BDOC_Auth, so function calls finally carry the JWT; networkFirst keeps it out of Cache Storage
// (prev) const SW_VERSION = 'bdoc-v160';  // p160: LIVE WIRE owner feed — boot probe, /wire page, function bypass below
// (prev) const SW_VERSION = 'bdoc-v159i';  // p159: Ferrari chrome pass 1 — 56px bar, single amber accent, neutral panels, onboarding redesign, 10px+ globe labels
// (prev) const SW_VERSION = 'bdoc-v158';  // p156g: long-press menu, copy grid / share, MGRS setting + search, no boot prompt, og-image
// (prev) const SW_VERSION = 'bdoc-v158';  // p156f: current flowing along grid lines + pipeline flow (cesium-init + layers-arcgis)
// (prev) const SW_VERSION = 'bdoc-v158';  // p156e: battle plan autosave/restore, real-shape GeoJSON/CoT export, .bdoc.json save/open
// (prev) const SW_VERSION = 'bdoc-v158';  // p156d: field-safety pass (CoT escaping, MGRS, honest link badge + 503 offline, no reload over a plan, honest saves)
// (prev) const SW_VERSION = 'bdoc-v158';  // p156c: cacheFirst tries the network before any-version cache (no old JS after a deploy)
// (prev) const SW_VERSION = 'bdoc-v158';  // p156b: sharper globe — MSAA not FXAA, natural sat grade, lighter bloom
// (prev) const SW_VERSION = 'bdoc-v158';  // p156: Skybridge (satellite data over mesh) + mesh traffic in Network Builder
// (prev) const SW_VERSION = 'bdoc-v158';  // p155: Network Builder (Packet Tracer + live Wireshark) + Meshtastic World relay router
// (prev) const SW_VERSION = 'bdoc-v158';  // p154: Travon's 25-item field list (NVG/FLIR GPU, depth, drawing, undo, aircraft ID…)
// (prev) const SW_VERSION = 'bdoc-v158';  // p153: Cesium 1.104 -> 1.146 + createOsmBuildingsAsync
// (prev) const SW_VERSION = 'bdoc-v158';  // p145 push: index blob roster — list() lags ~60s, get() does not
const STATIC_CACHE  = SW_VERSION + '-static';
const CDN_CACHE     = SW_VERSION + '-cdn';
const API_CACHE     = SW_VERSION + '-api';
// p212: paid-layer answers (the server marks them X-BDOC-Gated) live here, apart from the
// API cache, and are read back only for a signed-in request. auth.js logout() deletes it.
const GATED_CACHE   = SW_VERSION + '-gated';
const TILE_CACHE    = SW_VERSION + '-tiles';

// All local assets to pre-cache on install
const STATIC_PRECACHE = [
  '/',
  '/index.html',
  '/manifest.json',
  // Grid-down core: these MUST be on disk or offline mode cannot start.
  '/css/bdoc-glass.css?v=p75',
  '/js/bdoc-glass-guard.js?v=p75',
  '/js/bdoc-push.js?v=p255',
  '/js/bdoc-gov-alert.js?v=p181',
  '/js/bdoc-cyber-map.js?v=p213',
  '/js/bdoc-offline-store.js?v=p75',
  '/js/bdoc-plan.js?v=p186',
  '/js/bdoc-cot-import.js?v=p186',
  '/js/vendor/hls.min.js?v=1.5.17',
  '/js/bdoc-link-manager.js?v=p156d',
  '/js/bdoc-offline-hud.js?v=p158f',
  '/js/bdoc-float.js?v=p186',
  '/js/bdoc-layer-meter.js?v=p226',
  '/js/bdoc-feed-health.js?v=p255',
  '/js/bdoc-layer-cull.js?v=p206',
  '/js/bdoc-lite.js?v=p216',
  '/css/bdoc.css?v=p243',
  '/css/bdoc-p154.css?v=p175',
  '/css/bdoc-p158f.css?v=p158f',
  '/css/bdoc-p159.css?v=p159',
  '/css/bdoc-p159d.css?v=p159d',
  '/css/bdoc-layer-meter.css?v=p206',
  '/css/bdoc-feed-health.css?v=p255',
  '/css/bdoc-lite.css?v=p216',
  '/js/telemetry.js?v=p59',
  '/js/converters.js?v=p156g',
  '/js/data.js?v=p230',
  '/data/ne-land-fill.json?v=p233',
  '/data/borders-us-counties.json?v=p233',
  '/css/bdoc-imageryfix.css?v=p233',
  '/css/bdoc-hud-tokens.css?v=p232',
  '/css/bdoc-p234-wave2.css?v=p234',
  '/css/bdoc-platforms.css?v=p235',
  '/css/bdoc-p236-sexify.css?v=p236',
  '/css/bdoc-isr.css?v=p236',
  '/js/bdoc-isr.js?v=p245',
  '/js/bdoc-pulse.js?v=p237',
  '/js/bdoc-aoi-hatch.js?v=p243',
  '/js/bdoc-device.js?v=p235',
  '/js/bdoc-tabs.js?v=p231',
  '/js/osm-cables.js?v=p212',
  '/js/aircraft-photo.js?v=p210',
  '/js/bdoc-captcha.js?v=p228',
  '/js/auth.js?v=p249',
  '/js/bdoc-attribution.js?v=p225',
  '/js/bdoc-auth-fetch.js?v=p212',
  '/js/plausible.js?v=p248',
  '/js/filters.js?v=p226',
  '/js/kitsune-ai.js?v=p217',
  '/js/bdoc-query.js?v=p217',
  '/js/bdoc-ontology.js?v=p217',
  '/js/bdoc-rules.js?v=p217',
  '/js/bdoc-analyst.js?v=p218',
  '/js/bdoc-alerts.js?v=p218',
  '/js/bdoc-atak.js?v=p186',
  '/js/bdoc-basemap.js?v=p253',
  '/js/cesium-init.js?v=p253',
  '/css/bdoc-console-tokens.css?v=p254',
  '/css/bdoc-console-skin.css?v=p254',
  '/js/bdoc-console.js?v=p254',
  '/data/borders-ne50m.json?v=p226',
  '/js/bdoc-feed-truth.js?v=p255',
  '/js/deeplink.js?v=p255',
  // p186: loaded by a <script> tag in index.html but never listed here, so the durable offline cache
  // did not hold them after an update (only the ordinary browser HTTP cache did). tests/release-p186.test.js
  // now fails when a local <script src> or stylesheet in index.html is missing from this list.
  '/js/snapshot-client.js?v=p122',
  '/js/bdoc-wire-boot.js?v=p228',
  '/js/a11y.js?v=p119',
  '/js/mesh-globe-layer.js?v=p208',
  '/js/bdoc-plugin-renderer.js?v=p166',
  '/js/modules/layers-military.js?v=p256',
  '/js/modules/layers-conflict.js?v=p256',
  '/js/modules/layers-infra.js?v=p256',
  '/js/modules/layers-air.js?v=p256',
  '/js/modules/layers-nuke.js?v=p256',
  '/js/modules/nuke-sim.js?v=p256',
  '/js/modules/layers-airfields.js?v=p256',
  '/js/modules/net-builder.js?v=p256',
  '/js/modules/mesh-world.js?v=p256',
  '/js/modules/skybridge.js?v=p256',
  '/js/modules/milsymbol-loader.js?v=p256',
  '/js/modules/battle-symbols.js?v=p256',
  '/assets/fallout-shelters-us.kml?v=p31',
  '/usa_star.svg',
  '/usaf_wings.svg',
  '/usmc_ega.svg',
  '/usn_emblem.svg',
  '/ussf_delta.svg',
  '/robots.txt',
];

// CDN hostnames to cache when first fetched (CesiumJS, milsymbol, DOMPurify)
const CDN_HOSTS = [
  'cdnjs.cloudflare.com',
  'cdn.jsdelivr.net',
];

// Map tile hostnames to cache for offline globe rendering
const TILE_HOSTS = [
  'a.tile.openstreetmap.org',
  'b.tile.openstreetmap.org',
  'c.tile.openstreetmap.org',
  'tile.openstreetmap.org',
  'stamen-tiles.a.ssl.fastly.net',
];

// p226: Esri hosts the base map talks to with BDOC's key (see js/bdoc-basemap.js). Never cached here.
const ESRI_TILE_HOSTS = [
  'ibasemaps-api.arcgis.com',
  'static-map-tiles-api.arcgis.com',
  'basemaps-api.arcgis.com',
  'basemapstyles-api.arcgis.com',
];

// ── Install: pre-cache all static assets ────────────────────────────────────
// GRID-DOWN NOTE: cache.addAll() is atomic — a single 404 rejects the whole
// batch and the app ends up with an EMPTY offline cache. The precache list
// carries stale ?v= tags, so that was a live risk. Cache each entry
// independently so one bad URL can't wipe out grid-down capability.
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(STATIC_CACHE)
      .then(async cache => {
        const urls = STATIC_PRECACHE.filter(url => !url.includes('undefined'));
        const results = await Promise.allSettled(urls.map(u => cache.add(u)));
        const failed = results
          .map((r, i) => (r.status === 'rejected' ? urls[i] : null))
          .filter(Boolean);
        if (failed.length) console.warn('[SW] precache misses (non-fatal):', failed);
        console.log(`[SW] precached ${urls.length - failed.length}/${urls.length}`);
      })
      .then(() => self.skipWaiting())
      .catch(err => console.warn('[SW] Install cache failed:', err))
  );
});

// ── Activate: delete old caches ──────────────────────────────────────────────
self.addEventListener('activate', event => {
  const validCaches = [STATIC_CACHE, CDN_CACHE, API_CACHE, TILE_CACHE, GATED_CACHE];
  event.waitUntil(
    caches.keys()
      .then(async keys => {
        const old = keys.filter(k => k.startsWith('bdoc-') && !validCaches.includes(k));
        await carryPinnedCdn(old.filter(k => k.endsWith('-cdn')));
        return Promise.all(old.map(k => caches.delete(k)));
      })
      .then(() => self.clients.claim())
  );
});

// p175: the Battle Tracker's standard unit symbols come from milsymbol on the CDN. Every deploy
// used to delete the old -cdn cache, so a field laptop that went offline after an update lost the
// symbols it had already downloaded. A version-pinned URL never changes, so copy it into the new
// cache before the old one goes. Add a prefix here only for exact-version (immutable) URLs.
const CARRY_CDN_PREFIXES = [
  'https://cdn.jsdelivr.net/npm/milsymbol@2.2.0/',
];
async function carryPinnedCdn(oldCdnCaches) {
  if (!oldCdnCaches.length) return;
  try {
    const dest = await caches.open(CDN_CACHE);
    for (const name of oldCdnCaches) {
      const src = await caches.open(name);
      for (const req of await src.keys()) {
        if (!CARRY_CDN_PREFIXES.some(p => req.url.startsWith(p))) continue;
        if (await dest.match(req)) continue;
        const res = await src.match(req);
        if (res && res.ok) await dest.put(req, res);
      }
    }
  } catch (e) {
    console.warn('[SW] pinned CDN carry-over skipped:', e);
  }
}

// ── Fetch: route requests to appropriate strategy ────────────────────────────
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);

  // Skip non-GET, chrome-extension, and websocket requests
  if (event.request.method !== 'GET') return;
  if (!url.protocol.startsWith('http')) return;
  // P156d (field audit S1): the link probe must reach the real network. No respondWith,
  // so the browser fetches it directly and a dead uplink fails instead of hitting a cache.
  if (url.origin === self.location.origin && url.pathname === '/.netlify/functions/ping') return;
  // p160: owner-only intel feed, same bare return. The network-first path below writes every
  // 200 to Cache Storage, which ignores no-store, and that would leave the owner's snapshot and
  // secret Realtime topic on disk. /api/wire is the same function via the /api/* rewrite.
  if (url.origin === self.location.origin &&
      (url.pathname === '/.netlify/functions/wire' || url.pathname === '/api/wire')) return;
  // p226: Esri basemap tiles carry BDOC's Esri key in the URL. A bare return keeps them out of Cache
  // Storage (no key on disk, and no stored copies of Esri's tiles), so the browser fetches them as usual.
  if (ESRI_TILE_HOSTS.includes(url.hostname)) return;

  // HTML / navigation — NETWORK-FIRST so a new deploy is seen immediately
  // (cache-first on index.html was why fresh deploys required 2 reloads / never showed).
  if (url.origin === self.location.origin &&
      (event.request.mode === 'navigate' || url.pathname === '/' || url.pathname.endsWith('.html'))) {
    event.respondWith(networkFirst(event.request, STATIC_CACHE));
    return;
  }
  // Other static local assets (versioned JS/CSS/SVG) — Cache-first
  if (url.origin === self.location.origin &&
      !url.pathname.startsWith('/.netlify/') &&
      !url.pathname.startsWith('/api/')) {
    event.respondWith(cacheFirst(event.request, STATIC_CACHE));
    return;
  }

  // CDN resources (CesiumJS, milsymbol, etc.) — Cache-first after first load
  if (CDN_HOSTS.some(h => url.hostname.includes(h))) {
    event.respondWith(cacheFirst(event.request, CDN_CACHE));
    return;
  }

  // Map tiles — Cache-first with large tile cache
  if (TILE_HOSTS.some(h => url.hostname.includes(h)) ||
      url.pathname.startsWith('/elevation-tiles-prod/terrarium/') ||   // p226: AWS Terrain Tiles (fixed elevation tiles)
      url.pathname.match(/\/tile\/\d+\/\d+\/\d+\.(png|jpg|jpeg|webp)/)) {
    event.respondWith(cacheFirst(event.request, TILE_CACHE));
    return;
  }

  // Netlify Functions / API proxies — NETWORK-FIRST (p159f).
  // Was stale-while-revalidate: the page always got the PREVIOUS poll's bytes, so every
  // "live" layer ran one full refresh interval behind the world. Live data must be fresh;
  // the cache exists only so the globe still has a picture when the grid is down.
  if (url.pathname.startsWith('/.netlify/functions/') ||
      url.pathname.startsWith('/api/')) {
    event.respondWith(networkFirstApi(event.request));
    return;
  }

  // Everything else — Network-first with cache fallback
  event.respondWith(networkFirst(event.request, STATIC_CACHE));
});

// ── Strategies ───────────────────────────────────────────────────────────────

async function cacheFirst(request, cacheName) {
  // GRID-DOWN FIX: cache keys include the ?v= cache-buster. Precaching
  // '/js/auth.js?v=p158' never matched a live request for '?v=p136', so the app
  // failed offline even though the bytes were on disk — hence the
  // search-insensitive fallback below.
  // P156c: that fallback ran BEFORE the network, so on the first load after a
  // deploy the old SW answered 'cesium-init.js?v=p156b' with its cached ?v=p154
  // copy (new HTML + old JS until a second reload). Exact match → network →
  // any-version copy only when the network is actually unreachable.
  const cached = await caches.match(request, { ignoreSearch: false });
  if (cached) return cached;
  try {
    const response = await fetch(request, { signal: AbortSignal.timeout(10000) });
    if (response.ok) {
      const cache = await caches.open(cacheName);
      cache.put(request, response.clone());
    }
    return response;
  } catch (e) {
    if (new URL(request.url).origin === self.location.origin) {
      const anyVersion = await caches.match(request, { ignoreSearch: true });
      if (anyVersion) return anyVersion;
    }
    // Truly offline and not cached
    return offlineFallback(request);
  }
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  // Fire network request in background
  const networkPromise = fetch(request, { signal: AbortSignal.timeout(8000) })
    .then(response => {
      if (response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => null);
  // Return cached immediately if available, else wait for network
  return cached || (await networkPromise) || offlineFallback(request);
}

async function networkFirst(request, cacheName, timeoutMs) {
  try {
    const response = await fetch(request, { signal: AbortSignal.timeout(timeoutMs || 8000) });
    if (response.ok) {
      const cache = await caches.open(cacheName);
      // p162: Cache Storage keeps the request's headers on disk, readable through
      // cache.keys(), so a signed-in call would leave a live JWT there past logout.
      // A bare URL key stores the same bytes and still answers caches.match(request).
      cache.put(request.headers.has('Authorization') ? request.url : request, response.clone());
    }
    return response;
  } catch (e) {
    let cached = await caches.match(request);
    if (!cached && new URL(request.url).origin === self.location.origin) {
      cached = await caches.match(request, { ignoreSearch: true });
    }
    return cached || offlineFallback(request);
  }
}

// p229: cached function answers must be distinguishable from live ones. We clone
// the cached Response with an extra header; js/data.js sniffs X-BDOC-From-Cache and
// records the feed as failing-with-stale-data instead of healthy. Same-origin
// function calls only — cross-origin pass-throughs are untouched.
async function markFromCache(resp) {
  try {
    if (!resp || resp.headers.has('X-BDOC-From-Cache')) return resp;
    const h = new Headers(resp.headers);
    h.set('X-BDOC-From-Cache', '1');
    const buf = await resp.arrayBuffer();
    return new Response(buf, { status: resp.status, statusText: resp.statusText, headers: h });
  } catch (e) { return resp; }
}

// p212: networkFirst for our functions, with the server paywall in mind. A paid answer
// (X-BDOC-Gated: 1) is written to GATED_CACHE only, never API_CACHE, and the offline
// fallback reads GATED_CACHE only when the request carries a token (bdoc-auth-fetch adds
// it for a signed-in user). A guest, or anyone after sign-out, never gets a paid answer
// off this device's disk, and a paying user who loses signal still keeps the last picture.
async function networkFirstApi(request) {
  const signedIn = request.headers.has('Authorization');
  try {
    const response = await fetch(request, { signal: AbortSignal.timeout(15000) });
    if (response.ok) {
      const gated = response.headers.get('X-BDOC-Gated') === '1';
      const cache = await caches.open(gated ? GATED_CACHE : API_CACHE);
      // Bare URL key when signed in: Cache Storage keeps request headers (p162, JWT).
      cache.put(signedIn ? request.url : request, response.clone());
    }
    return response;
  } catch (e) {
    let cached = await matchOutsideGated(request, {});
    if (!cached && new URL(request.url).origin === self.location.origin) {
      cached = await matchOutsideGated(request, { ignoreSearch: true });
    }
    if (!cached && signedIn) {
      cached = await (await caches.open(GATED_CACHE)).match(request.url);
    }
    if (cached) cached = await markFromCache(cached); // p229: see markFromCache
    return cached || offlineFallback(request);
  }
}

// caches.match() across every cache except the paid-layer ones.
async function matchOutsideGated(request, opts) {
  for (const name of await caches.keys()) {
    if (name.endsWith('-gated')) continue;
    const hit = await (await caches.open(name)).match(request, opts);
    if (hit) return hit;
  }
  return undefined;
}

function offlineFallback(request) {
  const url = new URL(request.url);
  // Return offline shell for navigation requests
  if (request.mode === 'navigate') {
    return caches.match('/index.html');
  }
  // API requests: same JSON body as before, but P156d (field audit S11) answers 503 +
  // X-BDOC-Offline instead of 200, so a caller that only checks res.ok no longer takes
  // "no data, we're offline" for a valid empty answer.
  if (url.pathname.includes('/.netlify/') || url.pathname.includes('/api/')) {
    return new Response(JSON.stringify({
      error: 'OFFLINE — No cached data available. Last data shown is from your previous session.',
      offline: true,
      timestamp: Date.now()
    }), {
      status: 503,
      headers: { 'Content-Type': 'application/json', 'X-BDOC-Offline': '1' }
    });
  }
  return new Response('', { status: 408 });
}

// ── Background Sync: queue failed API requests ───────────────────────────────
self.addEventListener('sync', event => {
  if (event.tag === 'bdoc-sync') {
    event.waitUntil(syncCachedData());
  }
});

async function syncCachedData() {
  // When back online, notify the app
  const clients = await self.clients.matchAll();
  clients.forEach(client => client.postMessage({ type: 'SYNC_COMPLETE', timestamp: Date.now() }));
}

// ── Message handler: allow app to control SW ─────────────────────────────────
self.addEventListener('message', event => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
  if (event.data === 'CLEAR_CACHE') {
    caches.keys().then(keys => Promise.all(keys.map(k => caches.delete(k))));
  }
});

// ── Web Push (p140) ──────────────────────────────────────────────────────────
// This is the only path that reaches a user whose BDOC tab is closed. The
// in-page Notification() calls in outage-watch.js require an open tab; a phone
// in a pocket during a grid event does not have one.
self.addEventListener('push', event => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; }
  catch (_) { d = { title: 'BDOC ALERT', body: (event.data && event.data.text()) || '' }; }

  const sev = d.severity || 'info';
  const title = d.title || 'BDOC ALERT';
  const opts = {
    body: d.body || '',
    icon: '/android-chrome-192x192.png',
    badge: '/android-chrome-192x192.png',
    // Tag collapses repeat alerts for the same incident instead of stacking
    // twenty notifications for one outage.
    tag: d.tag || 'bdoc-alert',
    renotify: sev === 'critical',
    requireInteraction: sev === 'critical',
    timestamp: d.ts || Date.now(),
    data: { url: d.url || '/', severity: sev },
    actions: [{ action: 'open', title: 'OPEN BDOC' }]
  };
  // Vibration is Android-only and throws nowhere, but guard anyway.
  if (sev === 'critical') opts.vibrate = [200, 100, 200, 100, 200];

  event.waitUntil(self.registration.showNotification(title, opts));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // Reuse an existing BDOC tab if one is open — never spawn duplicates.
    for (const c of all) {
      if (c.url.indexOf(self.location.origin) === 0) {
        try { await c.focus(); } catch (_) {}
        try { c.postMessage({ type: 'PUSH_NAV', url: url }); } catch (_) {}
        return;
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(url);
  })());
});

// Some push services rotate subscriptions; without this the user goes silently
// dark and neither side knows it.
self.addEventListener('pushsubscriptionchange', event => {
  event.waitUntil((async () => {
    try {
      const old = event.oldSubscription || {};
      const nu = event.newSubscription || await self.registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: (old.options && old.options.applicationServerKey) || undefined
      });
      if (old.endpoint) {
        await fetch('/.netlify/functions/push-subscribe', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ unsubscribe: true, endpoint: old.endpoint })
        });
      }
      // Same report bdoc-push.js sends: without it the server reads this as a
      // subscription on the p140 key and drops it at the next send.
      const key = nu.options && nu.options.applicationServerKey;
      const vapid = key
        ? btoa(String.fromCharCode(...new Uint8Array(key))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
        : undefined;
      await fetch('/.netlify/functions/push-subscribe', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: nu.toJSON ? nu.toJSON() : nu, vapid })
      });
    } catch (_) {}
  })());
});
