-- ============================================================
-- 005_promo_redemptions.sql — p228: a log of every military / veteran promo redemption
-- ============================================================
-- Written by netlify/functions/stripe-webhook.js (service role) on checkout.session.completed
-- when the session used a promotion code. Read by stripe-checkout.js (service role) to count
-- redemptions per code against MAX_REDEMPTIONS in netlify/functions/_lib/promo.js.
-- Nobody else reads or writes it: RLS on, no policies, no grants to anon / authenticated.
-- Safe to run twice.
-- ============================================================

create table if not exists public.promo_redemptions (
  id               bigint generated always as identity primary key,
  code             text        not null check (code ~ '^[A-Z0-9]{1,32}$'),
  promotion_code   text,                      -- Stripe promo_… id
  coupon           text,                      -- Stripe coupon id
  user_id          uuid,                      -- profiles.id from the session metadata
  stripe_customer  text,
  checkout_session text        not null unique,   -- one row per session: webhook retries cannot double-log
  subscription     text,
  stripe_event     text,
  amount_discount  integer,                   -- cents, from the session totals
  created_at       timestamptz not null default now()
);

create index if not exists promo_redemptions_code_idx on public.promo_redemptions (code);

alter table public.promo_redemptions enable row level security;
revoke all on public.promo_redemptions from anon, authenticated;

-- Check after running:
--   select relrowsecurity from pg_class where relname = 'promo_redemptions';      -- true
--   select count(*) from pg_policies where tablename = 'promo_redemptions';        -- 0
--   select grantee, privilege_type from information_schema.role_table_grants
--     where table_name = 'promo_redemptions' and grantee in ('anon', 'authenticated');  -- no rows
