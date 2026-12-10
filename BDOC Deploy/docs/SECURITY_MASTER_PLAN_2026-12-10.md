# KGS BDOC — SECURITY MASTER PLAN (CISO GOVERNING ARTIFACT)
 Issued 2026-12-10 · Classification: INTERNAL (404 wall) · Owner: Hermes, CISO function · Approver: Travon (CEO)
 Status: DRAFT v1 — merge-point for Red Team Wave 1 (33 findings) + Nation-State Emulation Wave 2 (4 cells, in flight)

## §0 STANDING DOCTRINE (immutable, from the CEO)
1. **We store nothing.** Neither KGS nor any third party retains user data — not even marketing. Breach blast
   radius = email + subscription tier. NOTHING else. No PII/DCI ever touches our persistence layer.
2. **Defensive purpose only.** We profit off prosperity; the platform must genuinely protect end users'
   security, privacy, and money.
3. **Assume breach, design for containment.** Segmentation, least privilege, and the no-data doctrine ARE
   the containment strategy — a compromised component reaches only its own function's scope.
4. **Sales geography:** US-friendly nations (per directive); inputs to future geo-controls.
5. **Receiver doctrine (QB/WR):** customers run sensors locally; BDOC ingests. External tools never gain
   server-side trust boundaries by association.

## §1 ARCHITECTURE AS IT IS (the honest picture)
| Layer | Technology | Trust boundary |
|---|---|---|
| Edge/CDN | Netlify (static + edge) | untrusted WAN, hardened headers |
| Compute | ~40 Netlify Functions | per-function IAM-ish scope via guard.js (tier/RATE LIMIT) |
| Identity | Supabase Auth (GoTrue, JWT, TOTP 2FA) | token in localStorage — PENDING hardening |
| Data | Supabase Postgres + RLS | row-level; MIGRATION 002/004 STATUS UNKNOWN (P0-1) |
| Payments | Stripe (client SDK + webhooks) | PCI scope delegated, SAQ-A eligible |
| Desktop | Electron (unsigned, no updater) | OFF the hardened rail today (P0-3) |
| Mobile | PWA (Add-to-Home) | stale-cache risk (Wave-1) |
| Sensors | customer-run (Meshtastic bridges etc.) | DMZ-by-design: data flows IN, never out |

Where the classic stack maps — no cosplay:
- **DMZ** → Netlify edge = our DMZ. Public surface is static assets + a狭窄 function API. Nothing customer-facing
  touches the database directly except pgREST through RLS.
- **Segmentation** → Function-level: each proxy group is its own compartment (auth guard, rate bucket, upstream
  allowlist). Full segmentation maturation = §3 ZT-2.
- **802.1X port-based NAC** → has no literal equivalent serverless; its PROPERTY (no network access without
  authenticated identity) = every function demands JWT/tier (ZT-1 closes the anonymous gaps).
- **RAID/resilience** → managed by Netlify/Supabase SLAs; OUR job = multi-source feed failover (anti-ban, anti-
  disinformation) + deploy drain, not disks.

## §2 FRAMEWORK MATRIX (SOC 2 TSC ⇄ ISO 27001:2022 ⇄ BDOC control)
Ticked = shipped & verified (Red Team Wave 1 regression-clean). Gap refs = Wave-1 IDs.

| Common Criteria | ISO 27001 Annex A | BDOC control today | Gap → Horizon |
|---|---|---|---|
| CC6.1 Logical access | A.5.15, A.5.17, A.8.2 | Supabase JWT+RLS; roles recon→enterprise | ❗GW-P0-1 tier-write (run 004) — H1 |
| CC6.6 Boundary protection | A.8.20–22 | Edge headers ✔ (HSTS/CSP-ph1/COOP/CORP), 404-wall ✔ | CSP full enforcement — H2 |
| CC6.7 Transmission | A.8.24 | TLS everywhere, HSTS preload ✔, SRI 9/10 ⚠ (Plausible bare) | GW-MI SRI — H1 |
| CC6.8 Unauthorized software | A.8.19 | CI gitleaks+CodeQL (SHA-pinned) ✔; DESKTOP unsigned ❌ | Electron signer/updater — H3 |
| CC7.1 Config monitoring | A.8.16 | NONE (blind: no aggregation/alerting) | §4 Detection stack — H1 ⚡ |
| CC7.2 Anomalies → events | A.8.15 | CSP report counter only | same |
| CC7.3 Evaluate events | A.8.16 | none | same |
| CC7.4 Incident response | A.5.24–26 | security.txt + informal | IR runbook + drills — H2 |
| CC8.1 Change mgmt | A.8.32 | CI-gated deploys, test suite 1609, ritual chain ✔ | signed releases — H3 |
| CC9.2 Vendor risk | A.5.19–22 | implicit (Netlify/Supabase/Stripe DPAs) | vendor register — H4 |
| Availability (A1.1–3) | A.8.13–14 | multi-CDN implied; feeds single-source ⚠ | circuit breakers/failover — H2 |
| Confidentiality (C1.1) | A.5.7 | **DOCTRINE: store nothing** — strongest single control we own | formalize in DPA text — H4 |
| Privacy (P-series) | A.5.34 | no data stored ⇒ minimal PII surface ✔✔ | marketing-consent fix (P0-1b) — H1 |

Verdict: **SOC 2 Type I achievable in 60–90 days** once H1+H2 land (controls exist or are specified; the work
is evidence plumbing). **Type II = 6+ months of clean observation** — start the evidence clock AT H1 completion.
ISO 27001 certification: pursue AFTER SOC 2 Type II (Stage 1 audit reuses ~80% of the evidence pack). Sequence
deliberately: same controls, one evidence pipeline, two certificates.

## §3 ZERO-TRUST MATURATION (serverless translation)
- **ZT-0 (today):** perimeter-solid, interior trusting (anonymous function paths, row-writable tier, no mTLS
  between compartments — N/A but compensated by guard.js).
- **ZT-1 (Horizon 1 — "no anonymous compute"):** every function requires authenticated principal EXCEPT the
  explicit public list (landing, health). Tier sourced SERVER-SIDE from DB via service role only (never token
  claim, never body). Sessions: refresh-token rotation confirmed ON, detect reuse, shorten access TTL, step-up
  auth for billing/admin operations. Device signals logged (UA/ASN heuristics) for §4 baselines.
- **ZT-2 (Horizon 2 — "verify everything, segment harder"):** per-function upstream allowlists (already partial)
  hardened to pinsets; body caps + schema validation on ALL ingress; WebAssembly-style edge middleware
  (Netlify Edge Functions) for coarse WAF duties (geo fences, ASN throttle, burst absorb) BEFORE function burn.
  Feed double-sourcing with cross-validation = anti-disinformation segmentation.
- **ZT-3 (Horizon 3+ — "trust no runtime"):** signed workload attestations (SW cache-integrity hash manifest,
  compared on boot); Electron secure-boot chain (signed autoupdates); hardware-key optional auth for
  enterprise tier (the CEO's USB-ledger vision, realized as WebAuthn/passkeys — FIDO2 over 802.1X philosophy,
  cryptographic possession factor).

## §4 DETECTION & RESPONSE STACK (the $0–20/mo honest tier)
Blind spots mapped by Wave-2 Cell-4 merge here. Minimum viable pipeline:
1. **Aggregate:** Netlify log drains → free tier of Grafana Cloud / Axiom (functions+edge logs, 30d retention).
2. **Canaries:** honeytokens inside admin exports & docs (fake email aliases; alert if EVER queried).
3. **Baseline:** hourly function-invocation histograms; alert on ±3σ per endpoint (catches DoS ramp + LOLBin
   abuse of our own proxies).
4. **Auth signal:** Supabase auth-log stream — failed-login bursts, token-refresh anomalies, impossible travel.
5. **Deploy webhooks:** every deploy → audit trail entry (defeats "deploy churn as camouflage").
6. **Admin audit:** admin-user.js actions → append-only table (who confirmed/granted/enumerated, when).
7. **Page the human:** Telegram bot integration (already built for Sentinel) = the pager.
   Drill quarterly: red-cell one scenario from Wave-2 playbooks, exercise the runbook for real.

## §5 ROADMAP — FIVE HORIZONS
- **H1 · FORTIFY (this week):** P0-1 SQL probe + migration 004 run; p248 InfoBox postMessage bridge; SSRF/body
  caps (ogimage/overpass/ip2location); rate-limit LRU; admin-key header-only; Electron signing kickoff (cert
  procurement parallel-pathed).
- **H2 · SEE (weeks 2–4):** §4 detection stack live + baselined; CSP full enforcement (connect-src allowlist,
  then script-src+SRI, nonces last); IR runbook + first tabletop; feed circuit-breakers/failover; deploy drain.
- **H3 · CERTIFY-READY (months 2–3):** Electron 36 + signed OTA releases + SHA256SUMS page; /official-app
  anti-phish; passkeys/WebAuthn for paid tiers; vendor register; SSP finalized → SOC 2 Type I exam; evidence
  clock starts (Type II).
- **H4 · PROVE (months 4–9):** Type II observation window; ISO 27001 Stage 1/2 reusing the pack; marketplace
  security-vertical positioning earned by OUR OWN posture ("we run what we sell" — the purple-team credibility).
- **H5 · CROWN (year 1+):** hardware-key enterprise tier; customer-facing trust center (public controls summary);
  SOC-for-hiring-managers marketing line; annual third-party pentest paid from Marketplace profits.

## §5½ ZERO-DAY DOCTRINE (added 2026-12-11, CEO prioritization: "the big one is zero day attacks")
You cannot patch a zero-day — you can only make it *not matter*. Our posture against the unknown:
• STRUCTURAL DAMPENERS (what a 0-day lands on when it lands HERE):
  – Store-nothing (§0): a 0-day RCE in any function exfiltrates config + an email. No PII vault, no
    DB treasure trove, no lateral pivot inside the app — the 0-day payoff curve is deliberately flat.
  – Managed runtimes (Netlify/Supabase): platform-level 0-days are the vendors' patch clock, not ours.
  – Browser sandbox (front-end): Cesium/ Knockout 0-days die inside Chromium's renderer jail.
• CHAIN-BREAKERS (deny the 0-day a second hop — attacks are chains, singles rarely profit):
  – No third-party script slots (p248 self-hosted plausible) → a vendor 0-day can't ride into us.
  – Enforced CSP phase-1 (p247) + safeUrl scheme gates → injected markup can't pivot to fetch/init.
  – Header-only admin keys, incidents-tier rate caps, byte caps → even an RCE burns slowly, loudly.
  – Fail-closed MFA (p249) → session-class 0-days don't become account-class on a mercy default.
• THE HONEST ZERO-DAY CENSUS (our unknown-surface, biggest first):
  1. **Electron/Chromium 126** — oldest code we ship, runs on customer PCs *outside* any sandbox we
     control, KEV-heavy. = **THE zero-day colossus.** H3 upgrade is zero-day hardening, not hygiene.
  2. **Our own custom code** — statistically the likeliest "0-day" is a bug WE haven't met yet. Waves
     1–2 are active hunts; every build keeps the ritual (adversarial tests + prod verification).
  3. **Custom lib MIME/image parsers** (ogimage/KMZ/cyber-feeds) — we parse hostile input by design;
     guards + caps are the blast pistons.
  4. **Cesium/leaf vendored JS** — broad but jailed (client, sandboxed, CSP'd); freshness via pins.
• DETECTION = CATCHING THE UNKNOWN IN THE ACT (H2): 0-day *exploitation* has fingerprints the vendor
  advisory doesn't — impossible verbs per endpoint, error-oracle sweeps, machine-perfect pacing.
  Bot-humidity logging + canary tokens + per-function baselines convert "unknown vuln" into "known
  anomaly in minutes." Speed of detection substitutes for speed of patching.
• CADENCE COMMITMENT: quarterly dependency-freshness sweep (H3 vendor register) + emergent-CVE TTX
  clock (time from KEV/NVD entry to ours-patched, logged in ledger) — because yesterday's 0-day
  becomes today's KEV, and KEV speed is measurable.

## §6 MERGE CONTRACT
Wave-2 cells (DoS / MitM / CredHarvest / APT) deliver playbooks + fix ledgers → CISO merges into H1/H2 backlog
with SEV×EFFORT scoring, dedupes against Wave-1, publishes SECURITY_MASTER_PLAN v2 with the ENTRY PLAYBOOK.
Nothing ships to prod from a finding until it carries: reproducing chain → fix sketch → LOC → test contract.
