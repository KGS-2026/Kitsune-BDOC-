# LEDGER_TIMELINE — how BDOC grew, 385 commits, phase-collapsed

Generated 2026-12-05 from `git log --reverse` (evidence: every bullet traces to commit subjects in the era range; investment narrative — what each dollar bought).

## ERA 0 — GENESIS: SHELL & GLOBE
2026-03-23 → 2026-06-27 · 53 commits · THEME: Cesium shell, boot, first layers

- `4899459` 2026-06-09 — feat(payments): wire subscribe() to Stripe Checkout w/ userId metadata; diagnose verifyMilitary; palantir gap 
- `919975c` 2026-06-11 — fix(cache): bump asset cache-bust p33->p34 + SW bdoc-v31->v32
- `6024c9e` 2026-06-17 — fix(cache): bump LazyLoader _version p33->p42 — was masking ALL lazy-module updates
- `c2c57a3` 2026-06-26 — fix(task1): proxy-outages graceful-degrade 502->200-empty (poweroutage.us migrated/paywalled, upstream 401/404
- `4645b7e` 2026-06-26 — fix: deep-link params wiped by auth.init replaceState — snapshot location.search into window.__BDOC_DEEPLINK a
- `29b1cd2` 2026-06-26 — fix(stripe): fire payment-confirmation modal on real checkout return (session_id, not stripe_success) + correc
- `3a284a2` 2026-06-26 — fix(stripe): read secret key from Stripe_s_key env var as fallback (matches Netlify-configured name) — unblock
- `daa251b` 2026-06-27 — chore: trigger branch redeploy to pick up new Stripe env vars

## ERA 1 — FEATURE SPRINT
2026-03-23 → 2026-08-31 · 162 commits · THEME: Layer explosion, panel systems, telemetry (heavy Jul: 70 commits)

- `4899459` 2026-06-09 — feat(payments): wire subscribe() to Stripe Checkout w/ userId metadata; diagnose verifyMilitary; palantir gap 
- `919975c` 2026-06-11 — fix(cache): bump asset cache-bust p33->p34 + SW bdoc-v31->v32
- `6024c9e` 2026-06-17 — fix(cache): bump LazyLoader _version p33->p42 — was masking ALL lazy-module updates
- `c2c57a3` 2026-06-26 — fix(task1): proxy-outages graceful-degrade 502->200-empty (poweroutage.us migrated/paywalled, upstream 401/404
- `4645b7e` 2026-06-26 — fix: deep-link params wiped by auth.init replaceState — snapshot location.search into window.__BDOC_DEEPLINK a
- `29b1cd2` 2026-06-26 — fix(stripe): fire payment-confirmation modal on real checkout return (session_id, not stripe_success) + correc
- `3a284a2` 2026-06-26 — fix(stripe): read secret key from Stripe_s_key env var as fallback (matches Netlify-configured name) — unblock
- `daa251b` 2026-06-27 — chore: trigger branch redeploy to pick up new Stripe env vars
- `0550081` 2026-07-02 — feat(promo): military promo code now actually applies at checkout — client forwards bdoc_promo_applied, server
- `a251c88` 2026-07-02 — feat(hazardbio): Hazardous Species layer — live research-grade iNaturalist observations (ticks/venomous snakes

## ERA 2 — AUTONOMY & WAR ROOM
2026-03-23 → 2026-10-16 · 221 commits · THEME: Agent-led pace, war-room/auto-arm, tickers, probes

- `4899459` 2026-06-09 — feat(payments): wire subscribe() to Stripe Checkout w/ userId metadata; diagnose verifyMilitary; palantir gap 
- `919975c` 2026-06-11 — fix(cache): bump asset cache-bust p33->p34 + SW bdoc-v31->v32
- `6024c9e` 2026-06-17 — fix(cache): bump LazyLoader _version p33->p42 — was masking ALL lazy-module updates
- `c2c57a3` 2026-06-26 — fix(task1): proxy-outages graceful-degrade 502->200-empty (poweroutage.us migrated/paywalled, upstream 401/404
- `4645b7e` 2026-06-26 — fix: deep-link params wiped by auth.init replaceState — snapshot location.search into window.__BDOC_DEEPLINK a
- `29b1cd2` 2026-06-26 — fix(stripe): fire payment-confirmation modal on real checkout return (session_id, not stripe_success) + correc
- `3a284a2` 2026-06-26 — fix(stripe): read secret key from Stripe_s_key env var as fallback (matches Netlify-configured name) — unblock
- `daa251b` 2026-06-27 — chore: trigger branch redeploy to pick up new Stripe env vars
- `0550081` 2026-07-02 — feat(promo): military promo code now actually applies at checkout — client forwards bdoc_promo_applied, server
- `a251c88` 2026-07-02 — feat(hazardbio): Hazardous Species layer — live research-grade iNaturalist observations (ticks/venomous snakes

## ERA 3 — SECURITY HARDENING
2026-03-23 → 2026-11-04 · 269 commits · THEME: p152→p158d: IDOR/SRF fixes, SRI pinning, CSP/COOP, ipc lockdown, mobile pass

- `4899459` 2026-06-09 — feat(payments): wire subscribe() to Stripe Checkout w/ userId metadata; diagnose verifyMilitary; palantir gap 
- `919975c` 2026-06-11 — fix(cache): bump asset cache-bust p33->p34 + SW bdoc-v31->v32
- `6024c9e` 2026-06-17 — fix(cache): bump LazyLoader _version p33->p42 — was masking ALL lazy-module updates
- `c2c57a3` 2026-06-26 — fix(task1): proxy-outages graceful-degrade 502->200-empty (poweroutage.us migrated/paywalled, upstream 401/404
- `4645b7e` 2026-06-26 — fix: deep-link params wiped by auth.init replaceState — snapshot location.search into window.__BDOC_DEEPLINK a
- `29b1cd2` 2026-06-26 — fix(stripe): fire payment-confirmation modal on real checkout return (session_id, not stripe_success) + correc
- `3a284a2` 2026-06-26 — fix(stripe): read secret key from Stripe_s_key env var as fallback (matches Netlify-configured name) — unblock
- `daa251b` 2026-06-27 — chore: trigger branch redeploy to pick up new Stripe env vars
- `0550081` 2026-07-02 — feat(promo): military promo code now actually applies at checkout — client forwards bdoc_promo_applied, server
- `a251c88` 2026-07-02 — feat(hazardbio): Hazardous Species layer — live research-grade iNaturalist observations (ticks/venomous snakes

## ERA 4 — CLAUDE SOLO MARATHON + MERGEBACK
2026-03-23 → 2026-11-19 · 339 commits · THEME: p159i→p187 (78 commits), p188 revival fixes, tier-restore race

- `4899459` 2026-06-09 — feat(payments): wire subscribe() to Stripe Checkout w/ userId metadata; diagnose verifyMilitary; palantir gap 
- `919975c` 2026-06-11 — fix(cache): bump asset cache-bust p33->p34 + SW bdoc-v31->v32
- `6024c9e` 2026-06-17 — fix(cache): bump LazyLoader _version p33->p42 — was masking ALL lazy-module updates
- `c2c57a3` 2026-06-26 — fix(task1): proxy-outages graceful-degrade 502->200-empty (poweroutage.us migrated/paywalled, upstream 401/404
- `4645b7e` 2026-06-26 — fix: deep-link params wiped by auth.init replaceState — snapshot location.search into window.__BDOC_DEEPLINK a
- `29b1cd2` 2026-06-26 — fix(stripe): fire payment-confirmation modal on real checkout return (session_id, not stripe_success) + correc
- `3a284a2` 2026-06-26 — fix(stripe): read secret key from Stripe_s_key env var as fallback (matches Netlify-configured name) — unblock
- `daa251b` 2026-06-27 — chore: trigger branch redeploy to pick up new Stripe env vars
- `0550081` 2026-07-02 — feat(promo): military promo code now actually applies at checkout — client forwards bdoc_promo_applied, server
- `a251c88` 2026-07-02 — feat(hazardbio): Hazardous Species layer — live research-grade iNaturalist observations (ticks/venomous snakes

## ERA 5 — QUALITY REGIME
2026-03-23 → 2026-11-30 · 370 commits · THEME: Suite expansion to 1567+, perf telemetry, pill/SW discipline, CI gates

- `4899459` 2026-06-09 — feat(payments): wire subscribe() to Stripe Checkout w/ userId metadata; diagnose verifyMilitary; palantir gap 
- `919975c` 2026-06-11 — fix(cache): bump asset cache-bust p33->p34 + SW bdoc-v31->v32
- `6024c9e` 2026-06-17 — fix(cache): bump LazyLoader _version p33->p42 — was masking ALL lazy-module updates
- `c2c57a3` 2026-06-26 — fix(task1): proxy-outages graceful-degrade 502->200-empty (poweroutage.us migrated/paywalled, upstream 401/404
- `4645b7e` 2026-06-26 — fix: deep-link params wiped by auth.init replaceState — snapshot location.search into window.__BDOC_DEEPLINK a
- `29b1cd2` 2026-06-26 — fix(stripe): fire payment-confirmation modal on real checkout return (session_id, not stripe_success) + correc
- `3a284a2` 2026-06-26 — fix(stripe): read secret key from Stripe_s_key env var as fallback (matches Netlify-configured name) — unblock
- `daa251b` 2026-06-27 — chore: trigger branch redeploy to pick up new Stripe env vars
- `0550081` 2026-07-02 — feat(promo): military promo code now actually applies at checkout — client forwards bdoc_promo_applied, server
- `a251c88` 2026-07-02 — feat(hazardbio): Hazardous Species layer — live research-grade iNaturalist observations (ticks/venomous snakes

## ERA 6 — BATTLE RHYTHM (DEC)
2026-03-23 → 2026-12-04 · 385 commits · THEME: p229 31-fix wave, p230 speed wave, p231 domain tabs, p232 command-deck gauge

- `4899459` 2026-06-09 — feat(payments): wire subscribe() to Stripe Checkout w/ userId metadata; diagnose verifyMilitary; palantir gap 
- `919975c` 2026-06-11 — fix(cache): bump asset cache-bust p33->p34 + SW bdoc-v31->v32
- `6024c9e` 2026-06-17 — fix(cache): bump LazyLoader _version p33->p42 — was masking ALL lazy-module updates
- `c2c57a3` 2026-06-26 — fix(task1): proxy-outages graceful-degrade 502->200-empty (poweroutage.us migrated/paywalled, upstream 401/404
- `4645b7e` 2026-06-26 — fix: deep-link params wiped by auth.init replaceState — snapshot location.search into window.__BDOC_DEEPLINK a
- `29b1cd2` 2026-06-26 — fix(stripe): fire payment-confirmation modal on real checkout return (session_id, not stripe_success) + correc
- `3a284a2` 2026-06-26 — fix(stripe): read secret key from Stripe_s_key env var as fallback (matches Netlify-configured name) — unblock
- `daa251b` 2026-06-27 — chore: trigger branch redeploy to pick up new Stripe env vars
- `0550081` 2026-07-02 — feat(promo): military promo code now actually applies at checkout — client forwards bdoc_promo_applied, server
- `a251c88` 2026-07-02 — feat(hazardbio): Hazardous Species layer — live research-grade iNaturalist observations (ticks/venomous snakes


Tags (see `git tag`): era-p158d security regime · era-p187 claude marathon · era-p188 hermes revival · era-p229 31-fix wave · era-p232 board-alignment begins.
