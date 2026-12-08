-- Staging-only release. No real purchase or fee is enabled by this migration.
create table public.epilogue_staging_closings (
 id uuid primary key default gen_random_uuid(),
 submission_id uuid not null unique references public.epilogue_staging_submissions(id),
 test_mode boolean not null default true check(test_mode),
 state text not null default 'awaiting_evidence' check(state in ('awaiting_evidence','completed')),
 snapshot jsonb not null,
 evidence jsonb not null default '{}',
 created_at timestamptz not null default now(),
 completed_at timestamptz,
 check((state='completed')=(completed_at is not null)),
 check(state<>'completed' or evidence ?& array['reviewed','signatures_completed','purchase_price_settled','transfer_completed'])
);
create table public.epilogue_staging_closing_events (
 id uuid primary key default gen_random_uuid(),
 closing_id uuid not null references public.epilogue_staging_closings(id),
 kind text not null check(kind in ('reviewed','signatures_completed','purchase_price_settled','transfer_completed')),
 source text not null check(source='test_fixture'),
 received_at timestamptz not null default now(),
 unique(closing_id,kind)
);
create table public.epilogue_staging_completion_fees (
 id uuid primary key default gen_random_uuid(),
 closing_id uuid not null unique references public.epilogue_staging_closings(id),
 submission_id uuid not null unique references public.epilogue_staging_submissions(id),
 amount_cents integer not null default 9900 check(amount_cents=9900),
 currency text not null default 'usd' check(currency='usd'),
 status text not null default 'pending' check(status in ('pending','prepared','processing','succeeded','requires_action','requires_payment_method','canceled','reconciliation_required')),
 stripe_customer_id text not null,
 stripe_payment_method_id text not null,
 stripe_payment_intent_id text unique,
 created_at timestamptz not null default now(),
 paid_at timestamptz,
 check((status='succeeded')=(paid_at is not null))
);
alter table public.epilogue_staging_closings enable row level security;
alter table public.epilogue_staging_closing_events enable row level security;
alter table public.epilogue_staging_completion_fees enable row level security;
revoke all on public.epilogue_staging_closings,public.epilogue_staging_closing_events,public.epilogue_staging_completion_fees from public,anon,authenticated;
grant select on public.epilogue_staging_closings,public.epilogue_staging_closing_events,public.epilogue_staging_completion_fees to service_role;

-- All mutations are serialized through this service-role-only command boundary.
create function public.epilogue_staging_closing_command(p_action text,p_submission_id uuid,p_kind text default null,p_fee_id uuid default null,p_intent_id text default null,p_status text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.epilogue_staging_submissions; b public.epilogue_staging_billing_setups;
 c public.epilogue_staging_closings; f public.epilogue_staging_completion_fees; event_id uuid;
begin
 select * into a from public.epilogue_staging_submissions where id=p_submission_id for update;
 if not found or a.email<>'qa@example.com' or a.outcome<>'prequalified' or a.details_submitted_at is null then
  raise exception using errcode='P0001',message='A prequalified synthetic QA submission with saved details is required.';
 end if;
 select * into b from public.epilogue_staging_billing_setups where submission_id=a.id;
 select * into c from public.epilogue_staging_closings where submission_id=a.id for update;
 if p_action='prepare' and c.id is null then
  if b.status is distinct from 'ready' then raise exception 'Complete test card setup first.'; end if;
  insert into public.epilogue_staging_closings(submission_id,snapshot) values(a.id,jsonb_build_object('version','2026-12-08.test','answers',a.answers,'details',a.details,'purchasePriceCents',100,'completionFeeCents',9900,'currency','usd','buyer','Compound Finance, Inc.','billingCustomer',b.stripe_customer_id,'billingPaymentMethod',b.stripe_payment_method_id)) returning * into c;
 end if;
 if p_action='context' or p_action='prepare' then
  select * into f from public.epilogue_staging_completion_fees where submission_id=a.id;
  return jsonb_build_object('closing',case when c.id is not null then to_jsonb(c) end,'fee',case when f.id is not null then to_jsonb(f) end);
 end if;
 if c.id is null then raise exception 'Prepare the synthetic closing first.'; end if;
 if p_action='test_event' then
  if p_kind not in ('reviewed','signatures_completed','purchase_price_settled','transfer_completed') or p_kind is null then raise exception 'Invalid closing event.'; end if;
  if p_kind='signatures_completed' and not c.evidence ? 'reviewed' or p_kind='purchase_price_settled' and not c.evidence ? 'signatures_completed' or p_kind='transfer_completed' and not c.evidence ? 'purchase_price_settled' then raise exception 'Prior closing evidence is missing.'; end if;
  insert into public.epilogue_staging_closing_events(closing_id,kind,source) values(c.id,p_kind,'test_fixture') on conflict(closing_id,kind) do nothing;
  select id into event_id from public.epilogue_staging_closing_events where closing_id=c.id and kind=p_kind;
  if not c.evidence ? p_kind then
   update public.epilogue_staging_closings set evidence=evidence||jsonb_build_object(p_kind,event_id),state=case when p_kind='transfer_completed' then 'completed' else state end,completed_at=case when p_kind='transfer_completed' then now() else completed_at end where id=c.id returning * into c;
  end if;
  return jsonb_build_object('closing',to_jsonb(c));
 end if;
 if c.state<>'completed' or c.completed_at is null or not c.evidence ?& array['reviewed','signatures_completed','purchase_price_settled','transfer_completed'] then raise exception 'The purchase must be complete before its $99 fee can be collected.'; end if;
 if p_action='fee_begin' then
  if b.status is distinct from 'ready' or b.stripe_customer_id is distinct from c.snapshot->>'billingCustomer' or b.stripe_payment_method_id is distinct from c.snapshot->>'billingPaymentMethod' then raise exception 'The saved card changed after closing preparation.'; end if;
  insert into public.epilogue_staging_completion_fees(closing_id,submission_id,stripe_customer_id,stripe_payment_method_id) values(c.id,a.id,b.stripe_customer_id,b.stripe_payment_method_id) on conflict(submission_id) do nothing;
 elsif p_action<>'fee_save' then raise exception 'Invalid closing command.';
 end if;
 select * into f from public.epilogue_staging_completion_fees where submission_id=a.id for update;
 if p_action='fee_save' then
  if f.id is null or f.id is distinct from p_fee_id then raise exception 'Fee attempt does not match.'; end if;
  if p_intent_id is not null and (p_intent_id !~ '^pi_[a-zA-Z0-9]+$' or (f.stripe_payment_intent_id is not null and f.stripe_payment_intent_id<>p_intent_id)) then raise exception 'Payment intent cannot be replaced.'; end if;
  if f.status<>'succeeded' then
   if p_status not in ('prepared','processing','succeeded','requires_action','requires_payment_method','canceled','reconciliation_required') or p_status is null then raise exception 'Invalid fee status.'; end if;
   if p_status<>'reconciliation_required' and coalesce(p_intent_id,f.stripe_payment_intent_id) is null then raise exception 'A persisted payment intent is required.'; end if;
   update public.epilogue_staging_completion_fees set stripe_payment_intent_id=coalesce(stripe_payment_intent_id,p_intent_id),status=p_status,paid_at=case when p_status='succeeded' then now() else null end where id=f.id returning * into f;
  end if;
 end if;
 return jsonb_build_object('closing',to_jsonb(c),'fee',to_jsonb(f));
end $$;
revoke all on function public.epilogue_staging_closing_command(text,uuid,text,uuid,text,text) from public,anon,authenticated;
grant execute on function public.epilogue_staging_closing_command(text,uuid,text,uuid,text,text) to service_role;

create function public.epilogue_staging_freeze_closing_details() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.epilogue_staging_closings where submission_id=old.id) and (new.details is distinct from old.details or new.answers is distinct from old.answers or new.email is distinct from old.email or new.outcome is distinct from old.outcome) then raise exception 'Transaction details are frozen for this closing.'; end if;
 return new;
end $$;
revoke all on function public.epilogue_staging_freeze_closing_details() from public,anon,authenticated;
create trigger freeze_closing_details before update on public.epilogue_staging_submissions for each row execute function public.epilogue_staging_freeze_closing_details();
