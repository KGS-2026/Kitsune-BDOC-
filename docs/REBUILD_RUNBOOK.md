# BDOC rebuild runbook (one page, p228)

This runbook rebuilds BDOC from nothing. It assumes these still exist: GitHub (KGS-2026), the Kitsune Google account, Stripe, and the backups. Secrets are never written here; each one comes from its provider's dashboard.

## 0. Accounts you need
- **Identity:** Kitsune Google (SSO for Netlify, DO, GitHub, Stripe; 2SV on). GitHub KGS-2026.
- **Hosting:** Netlify team (site `kgsbdoc`), Supabase (project `ulgxbqhbgbyxlzoyxcus`), DigitalOcean (droplet).
- **Payments and DNS:** Stripe. Registrar / DNS (Google Cloud DNS).
- **Other:** Telegram bot, healthchecks.io.

## 1. Code
```
git clone git@github.com:KGS-2026/Kitsune-BDOC-.git
```
The app is `BDOC Deploy/`, and `main` is production. `protect-main` blocks force-push and deletion.

## 2. Database (Supabase)
1. Create a project, or restore into the existing one.
2. **From a backup:** take the newest `bdoc-supabase-<UTC>.dump` from Drive `BDOC-Backups`, check its `.sha256`, then run:
   ```
   pg_restore --no-owner --no-privileges -d "$SUPABASE_DB_URL" bdoc-supabase-<UTC>.dump
   ```
3. **Schema only:** run `supabase/migrations/001`…`005` in order in the SQL editor. 004 enables RLS everywhere and has a self-check; 005 adds `promo_redemptions`.
4. **Auth settings:**
   - Site URL `https://kgsbdoc.netlify.app`, plus the redirect `https://kgsbdoc.netlify.app/?type=recovery`.
   - Email templates from `supabase/templates/`.
   - CAPTCHA: Turnstile, once `TURNSTILE_SITE_KEY` is set (step 3).
   - JWT expiry 3600 s; refresh-token rotation on.

## 3. Netlify
1. New site from the GitHub repo. Base directory `BDOC Deploy`, publish `.`, functions `netlify/functions` (all from `netlify.toml`). Node 18.
2. Environment variables. Names are listed below; take the values from each provider.
   - **Supabase:** `SUPABASE_URL`, `supabase` (the anon/publishable key; this lower-case name is what `config.js` reads first), `SUPABASE_SERVICE_KEY`.
   - **Stripe:** `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_{OPERATOR,ANALYST,ENTERPRISE}_{MONTHLY,YEARLY}`.
   - **Our own shared secrets** (generate with `openssl rand -hex 32`): `ADMIN_EXPORT_KEY`, `BDOC_INTERNAL_SECRET`, `LAUNCH_SELFTEST_KEY`, `MESH_INGEST_KEY`, `PUSH_SEND_KEY`, `TELEGRAM_WEBHOOK_SECRET`, `WIRE_INGEST_KEY` (same value as on the droplet).
   - **Push:** `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`. The public key is in the page.
   - **Data keys:** `NASA_FIRMS_KEY`, `OWM_API_KEY`, `TOMORROW_API_KEY`, `WINDY_API_KEY`, `YOUTUBE_API_KEY`, `ESRI_API_KEY`, `IP2LOCATION_API_KEY`, `POWEROUTAGE_KEY`, `UCDP_TOKEN`, `AIRNOW_API_KEY`, `PERENUAL_API_KEY`, `PLANTID_API_KEY`.
   - **Optional:** `TURNSTILE_SITE_KEY`, `BDOC_ALLOWED_ORIGINS`, `HC_SITE_CANARY`, `NETLIFY_BLOBS_TOKEN`.
3. Deploy. Check with `curl -sI https://kgsbdoc.netlify.app/`, which must show CSP-Report-Only, X-Frame-Options DENY and HSTS. Then run `bash scripts/ci-validate.sh`.

## 4. Stripe
- Webhook endpoint: `https://kgsbdoc.netlify.app/.netlify/functions/stripe-webhook`.
- Events: `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`.
- Copy its signing secret into `STRIPE_WEBHOOK_SECRET`.
- Promo codes: `STRIPE_SECRET_KEY=... node tools/security/promo-limits.mjs --apply` sets the 200-use cap and the 2027-03-01 end date.

## 5. Droplet (Ubuntu 24.04, DigitalOcean)
1. Create the droplet from the newest **weekly DO snapshot** if there is one; that restores everything below. Otherwise build it fresh:
   - **Wire:** `tools/wire/deploy.sh` installs `/opt/bdoc-wire` and `bdoc-wire.service`. Fill in `/etc/bdoc-wire/env` (mode 600): `WIRE_TOPIC`, `WIRE_INGEST_KEY`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `AISSTREAM_API_KEY`.
   - **Alarm canary:** `bdoc-alarm-canary.service` (see its repo docs).
   - **Hermes:** install `hermes-gateway.service`, config in `/root/.hermes`. Its push key is a GitHub **deploy key** on the repo, not a personal token.
   - **Backups:** `bash tools/backup/install.sh`, then fill in `/etc/bdoc-backup/env` and the rclone Drive remote.
   - **Hardening:** fail2ban, auditd, key-only SSH.
2. Check `systemctl status bdoc-wire hermes-gateway bdoc-alarm-canary`. The wire health JSON should show `store.kind: sqlite` and `ais.ok: true`.

## 6. DNS
BDOC runs at `kgsbdoc.netlify.app`, with no custom domain. The company site is apex `A 75.2.60.5` and `www CNAME <site>.netlify.app`. See `docs/dns-p228.md`.

## 7. Done when
- The site loads, sign-in works, and a test Checkout reaches Stripe.
- `feed-health` is mostly green or idle, the wire shows realtime, and healthchecks are all up.
- The first nightly dump lands in Drive.
