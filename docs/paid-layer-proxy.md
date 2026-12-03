# Paid layers: proxy-only check (p228, item 16)

Since p212 the proxies in `netlify/functions/proxy-*.js` sit behind `_lib/guard.js`. The guard answers 401 (sign in) or 402 (plan too low), plus 403 or 429, and marks each refusal with an `X-BDOC-Guard` header. Several paid layers fell back to the public source on **any** non-OK answer. A refusal from the guard therefore still delivered the paid layer straight from the browser.

The fix is `_bdocGuardDenied(r)` in `index.html`, placed just above `_richSafe`. A guard refusal now ends the chain. An upstream error (502, or a timeout) still falls back as before. The test is in `tests/blue-team-p228.test.js`, under "item 16".

| Layer (tier) | Proxy | Public fallback | Before | After |
|---|---|---|---|---|
| hurricanes (Operator) | proxy-weather?type=hurricanes | api.weather.gov alerts | fell back after 401/402 | stops on guard refusal |
| lightning (Operator) | proxy-weather?type=lightning | api.weather.gov alerts | fell back after 401/402 | stops on guard refusal |
| vessels, metadata (Operator) | proxy-maritime?type=vessels | meri.digitraffic.fi | fell back after 401/402 | stops on guard refusal |
| vessels, positions (Operator) | proxy-maritime?type=locations | meri.digitraffic.fi | fell back after 401/402 | stops on guard refusal |
| deflock (Operator) | proxy-overpass | overpass-api.de, then overpass.kumi.systems | fell back after 401/402 | stops on guard refusal (both mirrors) |
| celltowers (Operator) | proxy-overpass | overpass-api.de, then overpass.kumi.systems | fell back after 401/402 | stops on guard refusal (both mirrors) |

## Left as they are

These were checked and deliberately not changed:

- **alerts** (`proxy-weather?type=alerts`, then NWS). This is a free (Recon) layer, so the fallback is correct.
- **outages / EIA grid** (Operator). It calls the keyless `www.eia.gov/electricity/930-api` directly, by design: the proxy timed out from AWS. It is gated in the client only. Moving it behind a proxy would need a non-AWS relay (for example the droplet). Listed as DEFERRED.
- **Free, keyless, non-layer calls**:
  - point forecast (api.weather.gov points, in index.html and wx-suite.js);
  - AMBER alerts;
  - mobile NWS count (bdoc-lite.js);
  - earthquakes (USGS);
  - geocoding (Nominatim / Photon);
  - routing (OSRM);
  - GitHub release check;
  - Spotify (the user's own OAuth);
  - warlive images (Wikimedia, a Recon layer).
- **No API key is sent from the browser** on any of these calls.
