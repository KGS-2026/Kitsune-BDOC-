# DNS check: kitsuneglobalsolutions.com (p228, item 18, 2026-12-03)

Resolved with `nslookup` from the laptop. crt.sh was down (502), so subdomains come from a list of about 45 common and BDOC-related names instead.

| Record | Value | Status |
|---|---|---|
| NS | ns-cloud-a1…a4.googledomains.com | Google Cloud DNS. The registrar is Google Domains, now Squarespace Domains. |
| A @ | 75.2.60.5 | Netlify load balancer. Serves the company site ("Kitsune Global Solutions \| Security, Training & Logistics"), 200 from Netlify. **Claimed.** |
| CNAME www | subtle-conkies-a52021.netlify.app | 301 to the apex, from Netlify. **Claimed.** |
| MX @ | 1 smtp.google.com | Google Workspace. OK. |
| TXT @ | `v=spf1 include:_spf.google.com ~all` | OK. `-all` would be stricter once every sender is known. |
| TXT google._domainkey | DKIM present | OK. |
| TXT _dmarc | **none** | **Flag.** Mail can be spoofed as @kitsuneglobalsolutions.com. |
| CAA | none | Optional. Any CA may issue certificates. |
| AAAA @ | none | Fine. |

**Subdomains tried, none exist:**
bdoc, app, wire, api, status, stats, **plausible**, analytics, umami, mail, webmail, blog, shop, store, dev, staging, test, docs, help, support, admin, dashboard, portal, vets, pricing, go, link, links, cdn, assets, ftp, cpanel, autodiscover, sa, simple, mesh, tak, live, news, alerts.

- **Dangling CNAMEs: none found.** There is no `plausible.` record. BDOC loads Plausible from `plausible.io` directly, and that script now returns 404 because the account lapsed. That is an analytics problem, not a DNS one; see item 22.
- **Unclaimed Netlify records: none.** Both Netlify-pointing records are claimed by a live site.
- BDOC itself has no custom domain. It runs at `kgsbdoc.netlify.app`.

## MANUAL (Travon, at the DNS host: Google Cloud DNS / Squarespace Domains)
1. **Add a DMARC record.** Start in monitor mode, and move to `p=quarantine` after 2–4 weeks of clean reports:
   - Type: TXT
   - Name: `_dmarc`
   - Value: `v=DMARC1; p=none; rua=mailto:ceo@kitsuneglobalsolutions.com; fo=1`
2. **Optional CAA records** (Netlify issues with Let's Encrypt):
   - `CAA 0 issue "letsencrypt.org"`
   - `CAA 0 iodef "mailto:ceo@kitsuneglobalsolutions.com"`
3. Turn on registrar lock and 2FA at the registrar. This is still open from the 1b MFA audit.
