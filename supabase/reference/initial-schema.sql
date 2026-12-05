-- Proposed schema; not applied. Only trusted server code may access these tables.
begin;
create table public.epilogue_submissions (
 id uuid primary key,
 created_at timestamptz not null default now(),
 email text not null,
 answers jsonb not null,
 outcome text not null check(outcome in ('prequalified','needs_review','unsupported')),
 reason_codes jsonb not null default '[]',
 rules_version text not null,
 consent_version text not null,
 availability_opt_in boolean not null default false,
 details_token_hash text not null,
 details_submitted_at timestamptz,
 details jsonb,
 status text not null default 'new'
);
create table public.epilogue_email_outbox (
 id uuid primary key default gen_random_uuid(),
 submission_id uuid not null references public.epilogue_submissions(id),
 event_type text not null,
 recipient text not null default 'sam@trycompound.com',
 state text not null default 'pending' check(state in ('pending','processing','sent','failed')),
 attempts integer not null default 0,
 next_attempt_at timestamptz not null default now(),
 locked_until timestamptz,
 provider_id text,
 last_error text,
 created_at timestamptz not null default now(),
 unique(submission_id,event_type)
);
create index epilogue_email_pending on public.epilogue_email_outbox(state,next_attempt_at);
alter table public.epilogue_submissions enable row level security;
alter table public.epilogue_email_outbox enable row level security;
revoke all on public.epilogue_submissions from anon,authenticated;
revoke all on public.epilogue_email_outbox from anon,authenticated;
-- Insert the notification in the same transaction as the saved application.
create function public.epilogue_queue_submission() returns trigger language plpgsql
set search_path = '' as $$
begin
 insert into public.epilogue_email_outbox(submission_id,event_type)
 values(new.id,'submission_received') on conflict do nothing;
 return new;
end;
$$;
create trigger epilogue_submission_notification after insert on public.epilogue_submissions
for each row execute function public.epilogue_queue_submission();
commit;
