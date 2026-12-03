# Session handling (p228, item 14). Report only, no refactor.

## Where the tokens live
- **Library:** supabase-js **2.118.0**, loaded from jsDelivr with SRI (`index.html:1585`, `wire.html:22`). The unpkg fallback is pinned to the same version, with its own SRI (`js/bdoc-wire.js`, `SUPABASE_FALLBACK*`).
- **Client:** `window.supabase.createClient(url, anonKey)` in `js/auth.js:43` and `js/bdoc-wire.js` (`P.client`), with no options. That means the defaults apply:
  - `persistSession: true`
  - `autoRefreshToken: true`
  - `detectSessionInUrl: true`
  - `storage: window.localStorage`
- **Storage key:** `localStorage["sb-ulgxbqhbgbyxlzoyxcus-auth-token"]`. It holds JSON with `access_token` (JWT), `refresh_token`, `expires_at` and `user`.
  - Readable by any script on the origin. An XSS bug can therefore steal both tokens. This is why item 7 (innerHTML) and the CSP matter.
  - Not an HttpOnly cookie. The refactor is out of scope for this pass (DEFERRED).
- **Our own localStorage keys:**
  - `bdoc_tier_cache`: uid + tier + 30-day expiry, only for UI while the profile call fails. Not trusted by the server.
  - `bdoc_attr_sent_<uid>`
  - `bdoc_promo_applied`
  - `bdoc_dev_key` (localhost only, see below)
- **How the token reaches our functions:** `js/bdoc-auth-fetch.js` calls `getSession()` and adds `Authorization: Bearer <access_token>`. It does this only for same-origin `/.netlify/functions/*` URLs, never for third-party hosts. `_lib/guard.js` `verifyUser()` checks the JWT against Supabase on every call, so the server is the source of truth for tier.

## TTL and rotation
| Setting | Value | Evidence |
|---|---|---|
| Access-token (JWT) expiry | **3600 s (1 h)** expected | Supabase default. No `config.toml` in the repo overrides it. Confirm in Dashboard → Project Settings → JWT Keys → "Access token expiry time" = 3600 or lower. |
| Refresh-token rotation | **on** expected | Supabase default. Confirm in Dashboard → Authentication → Sessions → "Detect and revoke potentially compromised refresh tokens" = on, reuse interval 10 s. |
| Client refresh | on | supabase-js `autoRefreshToken` default. It refreshes shortly before `expires_at`. |
| Sign-out | `auth.signOut()` | Revokes the refresh token server-side and clears the storage key. |

I could not read these settings live: the Supabase dashboard needs Travon's sign-in with MFA, and the connector sign-in has expired. Both are listed under MANUAL ACTIONS.

## `?dev=` unlock: checked, local only
`js/auth.js:21-25`: `checkDevKey()` returns false and deletes `bdoc_dev_key` unless `location.hostname` is `localhost` or `127.0.0.1`. On the live site the URL key does nothing, and no server function reads it (a grep for `dev_key` in `netlify/functions` finds nothing). The old documented key `KGSBDOC-ADMIN-7X` is dead on the live site: `admin-user` answers 403 to it (2026-12-03). The admin path uses `ADMIN_EXPORT_KEY` from Netlify env, compared with `sameSecret`.
