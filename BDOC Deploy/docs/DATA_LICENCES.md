# DATA LICENCES — SOURCES AUDIT 2026-12-10 (p251+)

Internal engineering doc (public site 404s /docs/*). Purpose: every external feed BDOC ships or
plans must be licensed for OUR use model (a paid, commercial intelligence product) before ingest.
Verdict scale: GREEN (ship freely + credit) / YELLOW (conditions: attribution, paid tier, embed-only)
/ RED (inspect-fence: inspiration + link-outs only, never copy/harvest). Owner: Hermes (CISO).

## 1. LIVE PIPES ALREADY SHIPPING (audited against prod proxies 2026-12-10)

| Source | Transport | Verdict | Conditions |
| --- | --- | --- | --- |
| api.weather.gov / nhc.noaa.gov / NWS radar + Iowa State IEM nexrad tiles | proxy-weather, wx-ingest | GREEN | U.S. Gov public domain. Etiquette: no endorsement implied. |
| NASA GIBS, FIRMS, Earthdata, SWPC | proxy-firms, base maps | GREEN | Open; credit "NASA EOSDIS FIRMS / GIBS". |
| USGS earthquakes + NGMDB national geology | quake layers | GREEN | Public domain. |
| GDELT Project (GKG/export/timeline) | proxy-gdelt(+events), warlive, carrier-outages | GREEN | Free incl. commercial; courtesy credit "The GDELT Project". |
| Wikimedia REST pageviews API | warlive | GREEN | Open API; derived text follows CC BY-SA. |
| OpenStreetMap (Overpass) | proxy-overpass | GREEN | ODbL — every rendered derivative keeps "© OpenStreetMap contributors". |
| Digitraffic Finland AIS | proxy-maritime | GREEN | CC BY 4.0. |
| AISStream websocket | ais-ingest | GREEN* | Free tier; keep attribution per their docs — verify on next ingest change. |
| Flightradar24 | proxy-flightradar24 → fr24api.flightradar24.com | GREEN* | Official API only; requires active API subscription. NEVER scrape www.flightradar24.com. |
| Tomorrow.io v4 tiles | proxy-tomorrow | YELLOW | FREE key = evaluation only; commercial use requires paid plan (their Terms §1.5). Cache 10 min to stretch 500 req/day. TODO p252: "Powered by Tomorrow.io" + link near forecast-radar UI. |
| OpenWeatherMap tiles | proxy-owm (signed 302, key server-side) | YELLOW | Attribution + hyperlink required at every display; at revenue scale move to paid plan. |
| Windy webcams API | proxy-cams | YELLOW* | Keep "Powered by Windy" credit near cam overlays; volume tier at growth. |
| Caltrans/NYCDOT public cams, YouTube embeds | proxy-cams/mecams | GREEN | Embedded per publisher intent; no stream lifting. |
| Cesium ion incl. Google Photorealistic 3D | cesium-init | GREEN | Covered by our ion commercial entitlement (costs on our bill). |
| Copernicus Data Space (Sentinel) | planned imagery | GREEN | Free/open with attribution (ESA Copernicus licence). |
| EAGLE-I (ORNL/DOE) outage infrastructure | candidate for outages | GREEN | Public domain — the commercial-safe backbone for power data. |
| HIFLD grids/pipes/plants, FCC ASR | gridinfra, pipelines, celltowers | GREEN | Public domain (U.S. Gov). |
| Abuse.ch/CISA/CELESTRAK/Polymarket/ip2location | dedicated proxies | GREEN* | Per-service terms; free tiers; no repackaging as "our data". |

## 2. TRAVON'S REFERENCE LIST — VERDICTS (checked 2026-12-10 against owner terms)

### GREEN — use as data or embed without fear
- earthquake.usgs.gov, radar.weather.gov, api.weather.gov, firms.modaps.eosdis.nasa.gov, goes.noaa.gov sector images, ngmdb.usgs.gov — public domain.
- browser.dataspace.copernicus.eu — open Sentinel imagery, attribution on.
- meshtastic.org — open-source stack; public RF. (Firmware LGPL/Apache classes: ship OUR code, not theirs.)
- overpass-turbo.eu — ODbL + credit.
- github.com/mapbox/maki — openly licensed icon set; credit Mapbox (safe aircraft/POI glyph source).
- poweroutage.us — SAFE PATH = their FREE official embeddable map (script/iframe, account-free per Products page). Everything deeper, see YELLOW.
- huggingface.co — platform fine; EVERY model we ship gets an SPDX tag in ledger (model licences vary: Llama-family ≠ Apache).
- digitalattackmap.com — ships an OFFICIAL embed code; embed > harvest (underlying Arbor data ©).

### YELLOW — usable with conditions (condition is load-bearing)
- submarinecablemap.com (TeleGeography) — map data is CC BY-NC-SA 3.0: ATTRIBUTION + NON-COMMERCIAL + SHARE-ALIKE. Linking/citing = fine. Rendering their cables inside PAID BDOC tiers = needs TeleGeography commercial licence. Do NOT ingest the GeoJSON without that licence. Repo check: nothing ingests it today. ✔
- poweroutage.us (FE Bluefire) — site ToS = personal NON-commercial; summaries-for-redistribution rights go to NEWS MEDIA only (we are not); API ToS even forbids public re-display/competing products, 30-day cache cap, and NO AI training on their content. = Free embed above, paid/licensing talk via their Alliance program before we build deeper. Until then cite EAGLE-I (public domain) for outage truth.
- newsapi.org — Developer (free) plan is DEV-ENVIRONMENT-ONLY ("cannot be used in production, including internally"). Production = Business $449/mo. Our newsgeo = GDELT (free) — keep it that way; NewsAPI only if/when we pay.
- openweathermap.org / home.openweathermap.org — attribution + visible link mandatory; paid plan for serious commercial volume.
- tomorrow.io / app.tomorrow.io — paid plan before commercial use of forecast tiles; attribution string mandatory. See §1.
- windy.com — personal/gallery browsing fine; their data layers/API beyond webcams licence-managed. Attribution etiquette everywhere.
- zoom.earth — no public API; their mosaics = composites of gov feeds we can pull DIRECTLY (NOAA/NASA/EUMETSAT). Replicate the look from PD sources; never scrape zoom.earth.
- marinetraffic.com, vesselfinder.com — proprietary crowdsourced AIS; scraping banned; their paid APIs exist. We already run Digitraffic+AISStream = fine; theirs = link-outs only.
- flightaware.com — PiAware build guide = DIY feeder (great: our OWN receiver = our OWN data, zero licence). Their public pages/APIs = don't scrape; official AeroAPI is paid.
- globe.adsbexchange.com — viewer scraping banned; we hold their official API contract — stay on it.
- cellmapper.net — crowd DB, anti-scrape ToS. Tower truth = FCC ASR (PD) + OpenCelliD (paid attribution licence at scale). Don't lift their rendered tiles.
- downdetector.com (Ookla) — proprietary; their API/enterprise programme for data. Our outage layer stands on GDELT+EAGLE-I instead. Inspo only.
- securitytrails.com — API licence required; no scraping; passive-DNS domain recon if/when we buy the tier.
- he.net/3d-map — gorgeous, copyrighted HE artwork; link/embed their published widget only, no repainting.
- webcamtaxi.com / tw.live — cam DIRECTORY players are embeddable; cam-owner rights respected; no archival recording of streams. tw.live has its own API terms — read before integrating their feeds directly.
- flightradar24/flightradar site, usdebtclock.org, solarham.com — site content copyrighted: cite-and-link, no framing/scraping. Solarham's charts derive NOAA/SWPC — pull those from SWPC (PD) directly.
- Sketchfab / Tripo / 3D Warehouse / Flaticon / Icons8 — PER-ASSET licences. House rule: CC0-filter or buy seats; record asset→licence in ledger. Airline liveries (Delta search) need brand permission for commercial display — use generic MC-130/airliner silhouettes instead.

### RED — inspect-fence: inspiration + link-outs ONLY (established fences stand)
- intelx.io — do NOT copy JS/CSS, embedded API key, layout, or leak-category ontology (recorded fence). Ideas only.
- radio.garden — endpoints, station DB, trademarks, fonts: fenced (recorded).
- atoc.io — marks "A.T.O.C./VECTOR", logo, marker art, bundle JS, Supabase endpoints, price IDs, marketing copy: fenced (recorded).
- weather.com api.weather.com tiler — proprietary; never call. Our radar = IEM + NOAA MRMS (recorded).
- kaspersky cybermap, bitdefender, fortinet, imperva, radware, sonicwall, talos ebc, checkpoint, haxorai, ipqualityscore maps — vendor-marketing theatre: STEAL THE UI PATTERNS, NEVER the data (2026-12-04 recon doctrine). Embed only where vendor publishes one (DigitalAttackMap).
- war.liveuamap.com, liveuamap — "reuse of data prohibited" class; our warlive layer = GDELT/Wikimedia (clean). Deep-link their stories, don't mirror.
- guerillamap.com, pizzint.watch, worldtensionwatch.com, aviarlabs.com, lidaratlas.com (portal.lidaratlas), datawalk.com, horizonx.so, fleets (fleetmon war-map), usoutage.com, georgiapower.com outagemap (EagleView-style proprietary), map.httpcs.com — treat ALL as watch-and-link; unknown or restrictive licences; not one line of ingest without an owner's written OK or a PD substitute.
- google.com/maps + earth.google.com — never scrape Google tiles; our 3D Earth runs through Cesium ion's licensed Google Photorealistic feed (§1). Personal My Maps layers = manual re-entry, not sync.

### PROCUREMENT / REFERENCE (no licence surface for BDOC's website)
Nooelec NESDR, krakenrf, amcrest PTZ, Ubiquiti NanoBeam 5AC / Rocket Prism, Yaesu FT-891, Icom IC-7100, Barrett PRC-2090 (fact sheets citable — Army Recognition reproduction NOT repostable), DX Engineering, Voltera Alta, flux.ai schematics, SatDump + iNav (GPL: fine to USE; never fold their code into BDOC's shipped JS), Billionair-websites list (await specifics from Travon), Kitsune Global Solutions (our own).
NOTE: tomorrow.io OAuth URL Travon pasted contained a one-time auth code — codes expire in minutes; no exposure, but stop pasting authenticated app URLs into chats.

## 3. HOUSE RULES (carry into every new layer PR)
1. Government/public-domain first: if NOAA/NASA/USGS/DOE/EU-Copernicus serve it, we never take a private wrapper's copy.
2. Embed > scrape > rebuild — in that order. A link-out risks nothing; a scraped tile-stream risks everything.
3. Server-proxy holds every non-browser-safe key; pk-scope only in the client; referrer locks at issuer.
4. Attribution ledger: every layer registers its credit string + link in code (LAYER_META.credit) and renders it when visible. Missing credit string = failing test (planned p252: pin Tomorrow.io/Windy/OpenWeatherMap strings).
5. New source → add one row here BEFORE wiring the proxy. No row, no proxy.
6. Non-commercial licence (ANY -NC) never enters a paid tier without owner sign-off; carve-outs isolate them so ripping them out later is one-folder deletable.
