create table public.epilogue_billing_setups (
 submission_id uuid primary key references public.epilogue_submissions(id),
 request_id uuid not null unique,
 started_at timestamptz not null default now(),
 consent_version text not null,
 consent_at timestamptz not null default now(),
 status text not null default 'pending' check(status in ('pending','ready')),
 stripe_customer_id text,
 stripe_session_id text unique,
 stripe_setup_intent_id text unique,
 stripe_payment_method_id text,
 confirmed_at timestamptz
);
alter table public.epilogue_billing_setups enable row level security;
revoke all on public.epilogue_billing_setups from public, anon, authenticated;
grant select,insert,update on public.epilogue_billing_setups to service_role;

create table public.epilogue_staging_billing_setups (
 submission_id uuid primary key references public.epilogue_staging_submissions(id),
 request_id uuid not null unique,
 started_at timestamptz not null default now(),
 consent_version text not null,
 consent_at timestamptz not null default now(),
 status text not null default 'pending' check(status in ('pending','ready')),
 stripe_customer_id text,
 stripe_session_id text unique,
 stripe_setup_intent_id text unique,
 stripe_payment_method_id text,
 confirmed_at timestamptz
);
alter table public.epilogue_staging_billing_setups enable row level security;
revoke all on public.epilogue_staging_billing_setups from public, anon, authenticated;
grant select,insert,update on public.epilogue_staging_billing_setups to service_role;
