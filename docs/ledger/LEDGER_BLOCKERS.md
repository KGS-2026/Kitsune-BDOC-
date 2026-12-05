# LEDGER_BLOCKERS — canonical blockers list
_Single source of blockers. Supercedes scattered HANDOFF mentions. Class codes: CODE-MISSING / API-FAILING / PERMS / DESIGN-UNDEFINED / CONFIG-EXTERNAL / ACCESS-LAPTOP._

| # | Blocker | Class | Owner | Since | Unblock path | Evidence |
|---|---|---|---|---|---|---|
| 1 | Plausible analytics script 404 (index.html:195) — recording nothing | API-FAILING | Travon (Plausible dashboard) | ≥2026-11-17 | correct script URL/site-domain in Plausible, paste new snippet | curl -o /dev/null -w '%{http_code}' → 404 (2026-12-05) |
| 2 | Supabase aal2 restrictive RLS + guard aal check (server-side 2FA enforcement) | PERMS | Travon (Supabase SQL editor) | 2026-12-03 | run policy SQL in Supabase dashboard (client half shipped p229) | HANDOFF §1 p229 entry |
| 3 | Stripe yearly prices created as ONE-TIME — must be recurring | CONFIG-EXTERNAL | Travon (Stripe dashboard) | ≥2026-11 | recreate 3 yearly prices as recurring; swap STRIPE_PRICE_* env refs | mem0 + verified checkout code unaffected |
| 4 | stripe-webhook.js never live-fired (checkout.session.completed path untested E2E) | API-FAILING | Travon+Hermes joint | 2026-12-05 | Stripe CLI / dashboard webhook test-send after #3 | function deployed (GET 200); no live-fire evidence on disk |
| 5 | Laptop git identity = "Your Name <avos.records@gmail.com>" on 79 commits | ACCESS-LAPTOP | Travon (laptop terminal) | discovered 2026-12-05 | `git config --global user.name "Travon Calvin Brown"; git config --global user.email "ceo@kitsuneglobalsolutions.com"` | LEDGER_ATTRIBUTION table |
| 6 | Web-push E2E (push-send.mjs) not re-tested since ~p138 era | CODE-MISSING(test) | Hermes | 2026-12-05 | droplet E2E probe once #3/#4 closed | functions deployed; no recent test artifact |
_Retired 2026-12-04: mesh-nodes 503 (now 200 on prod)._
