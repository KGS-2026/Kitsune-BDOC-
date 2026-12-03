# Analytics: options (p228, item 22). Nothing changed. Travon picks.

## What is live today (checked 2026-12-03)
- **Plausible:** the page loads `plausible.io/js/pa-E-tvb2Sx_aDQGdqkqF1Lh.js`, which returns **404**. The account or site has lapsed.
  - The page still calls `plausible('…')` for **20 custom events**, including Signup, Subscribe Click, Checkout Complete, Paywall Shown, Front Door Checkout and Onboarding. The calls are stubbed, so nothing breaks, but nothing is recorded.
- **Simple Analytics is already running.** Netlify's edge function `sa_plugin_inject-script` (a Netlify extension) injects:
  - `scripts.simpleanalyticscdn.com/latest.js`
  - `scripts.simpleanalyticscdn.com/auto-events.js`

  These were the only two CSP report-only violations on page load. p228 adds the host to `script-src`.
  - So pageviews are probably being counted in a Simple Analytics account. The custom events above are not sent there.
- Nothing in DNS points at Plausible (no `plausible.` CNAME), so there is nothing dangling.

## Options

### A. Renew Plausible (hosted)
- **Cost:** Plausible's lowest paid tier, about $9/mo at the time of writing. Check the current price on plausible.io.
- **Work:** about 5 min, by Travon. Reactivate the subscription for site `kgsbdoc.netlify.app`, then load the page and check that the script answers 200. No code change: all 20 events start recording again.
- **Also:** turn off the Simple Analytics Netlify extension so visits are not counted twice. This needs a CSP tidy later.

### B. Self-host Umami on the droplet
- **Cost:** $0 extra. The droplet has 3.9 GB RAM with about 2.4 GB available, and 2 vCPU. Nothing listens on :80 or :443 today. Docker is not installed.
- **Exact steps** (root on the droplet):
  ```bash
  curl -fsSL https://get.docker.com | sh
  mkdir -p /opt/umami && cd /opt/umami
  cat > docker-compose.yml <<'EOF'
  services:
    umami:
      image: ghcr.io/umami-software/umami:postgresql-latest
      environment:
        DATABASE_URL: postgresql://umami:${UMAMI_DB_PASS}@db:5432/umami
        APP_SECRET: ${UMAMI_APP_SECRET}
      ports: ["127.0.0.1:3000:3000"]
      depends_on: [db]
      restart: unless-stopped
    db:
      image: postgres:16-alpine
      environment: { POSTGRES_DB: umami, POSTGRES_USER: umami, POSTGRES_PASSWORD: "${UMAMI_DB_PASS}" }
      volumes: ["umami-db:/var/lib/postgresql/data"]
      restart: unless-stopped
  volumes: { umami-db: {} }
  EOF
  printf 'UMAMI_DB_PASS=%s\nUMAMI_APP_SECRET=%s\n' "$(openssl rand -hex 24)" "$(openssl rand -hex 32)" > .env && chmod 600 .env
  docker compose up -d
  apt-get install -y caddy
  echo 'stats.kitsuneglobalsolutions.com { reverse_proxy 127.0.0.1:3000 }' > /etc/caddy/Caddyfile && systemctl reload caddy
  ufw allow 80,443/tcp   # only if ufw is active
  ```
- **DNS:** add `A stats.kitsuneglobalsolutions.com → 67.205.141.74`.
- **Umami setup:** log in at `https://stats.kitsuneglobalsolutions.com` with `admin` / `umami`, **change the password at once**, and add the website `kgsbdoc.netlify.app`.
- **Code** (one small BDOC release):
  - Swap the Plausible tag for `<script defer src="https://stats.kitsuneglobalsolutions.com/script.js" data-website-id="<id>"></script>`.
  - Add one shim, `window.plausible=(n,o)=>window.umami&&umami.track(n,o&&o.props)`, so all 20 events keep working.
  - CSP: add the stats host to `script-src`.
- **Costs to weigh:**
  - The droplet becomes a public web server; today it exposes only SSH.
  - Add Umami's DB to the nightly backup.
  - Upkeep is ours (`docker compose pull` monthly).

### C. Stay on the hosted alternative that is already injected (Simple Analytics)
- **Cost:** whatever the existing Simple Analytics plan is. Travon should check the account and the Netlify extension's billing.
- **Work:**
  - Code: replace the `plausible('X', …)` calls with Simple Analytics events through a one-line shim, `window.plausible=(n)=>window.sa_event&&sa_event(n.toLowerCase().replace(/\s+/g,'_'))`.
  - Remove the dead Plausible tag.
  - The CSP host is already added in p228.
- **Gains:** nothing to host, and it is already counting pageviews.

## Recommendation
**C if the Simple Analytics plan is already paid for. Otherwise A.** Both are hosted, so no new attack surface on the droplet. Pick B only if the monthly fee matters more than running a public web service on the box that also runs Hermes and the wire.
