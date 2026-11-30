# Link attribution (p225)

Which tagged link brought each visitor, signup and payer.

## What is recorded

| Where | What | Written by |
|---|---|---|
| Visitor's browser, `localStorage` key `bdoc_attr_v1` | `first` (first tagged link, kept 90 days) and `last` (latest tagged link): `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`, day seen | `js/bdoc-attribution.js`, on every page that loads it (`/`, `/pricing`, `/vets`) |
| Supabase `auth.users.raw_user_meta_data` | `utm_*` (latest link) and `first_utm_*` (first link), `first_seen`, `last_seen` | `js/auth.js` at email sign-up; for Google sign-in, once, on the first session of an account less than 24 hours old |
| Stripe Checkout Session metadata and Subscription metadata | the same keys, next to `userId` | `netlify/functions/stripe-checkout.js` (keeps only the 12 known keys, values `[a-z0-9._~-]{1,64}`) |
| Plausible | events `Signup` (prop `method`) and `Checkout Complete`; Plausible files every event under the visit's own source and campaign | `js/auth.js` |

Tag values are lower-cased and stripped to letters, digits and `. _ ~ -`, at most 64 characters, in the browser and again on the server.

## Reading it

**Visits by link (no code needed):** Plausible, Sources, Campaigns tab (utm_campaign), then Content.

**Signups and checkouts in Plausible:** Plausible shows a custom event only after it is added as a goal. In the Plausible site settings, Goals, add custom-event goals named exactly `Signup`, `Checkout Complete` and `Subscribe Click` (the last one already fires on live). Then filter the dashboard by a campaign to see its goals.

**Signups by link (Supabase SQL editor):**

```sql
select coalesce(raw_user_meta_data->>'utm_campaign', '(none)') as utm_campaign,
       coalesce(raw_user_meta_data->>'utm_content',  '(none)') as utm_content,
       count(*) as signups
from auth.users
where created_at >= '2026-12-01'
group by 1, 2
order by signups desc;
```

Use `first_utm_campaign` and `first_utm_content` for the first link instead of the latest.

**Payers by link (Stripe):**

Make a restricted key in Stripe (Developers, API keys, Create restricted key) with only Checkout Sessions: Read. Paste it at the hidden prompt so it stays out of shell history:

```bash
read -rsp 'Stripe restricted key: ' STRIPE_KEY && export STRIPE_KEY && echo && node tools/attribution/report.js --since 2026-12-01; unset STRIPE_KEY
```

PowerShell 7: `$env:STRIPE_KEY = Read-Host -MaskInput 'Stripe restricted key'; node tools/attribution/report.js --since 2026-12-01; Remove-Item Env:STRIPE_KEY`

Prints `utm_campaign,utm_content,checkouts,amount`. Add `--first` for the first link. In the Stripe dashboard, a Checkout Session or Subscription shows the same keys under Metadata.

## Limits

- Same browser only. A visitor who clicks the link on a phone and signs up on a laptop arrives untagged.
- A visitor who clears site data, or blocks localStorage, loses the tags.
- Sessions and accounts from before p225 have no tags.
- `Checkout Complete` counts returns to the success page. The Stripe report is the source of truth for payers.
- Plausible may be blocked by ad blockers; Supabase and Stripe records are not affected by that.
