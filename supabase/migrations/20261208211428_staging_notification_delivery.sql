create function public.epilogue_staging_claim_notification(p_start_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare item public.epilogue_staging_email_outbox;
begin
 if p_start_at is null then raise exception 'An explicit activation time is required.'; end if;
 select * into item from public.epilogue_staging_email_outbox where state='pending' and created_at>=p_start_at and next_attempt_at<=now() and recipient='sam@trycompound.com' order by created_at for update skip locked limit 1;
 if not found then return jsonb_build_object('notification',null); end if;
 update public.epilogue_staging_email_outbox set state='processing',attempts=attempts+1,locked_until=now()+interval '5 minutes' where id=item.id returning * into item;
 return jsonb_build_object('notification',to_jsonb(item));
end $$;
create function public.epilogue_staging_finish_notification(p_id uuid,p_attempt integer,p_status text,p_provider_id text default null,p_error text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if p_status not in ('pending','sent','failed') or p_status is null then raise exception 'Invalid delivery state.'; end if;
 if p_status='sent' and (p_provider_id is null or p_provider_id !~ '^[a-zA-Z0-9_-]{1,200}$') then raise exception 'A Gmail message identifier is required.'; end if;
 update public.epilogue_staging_email_outbox set state=case when p_status='pending' and attempts>=5 then 'failed' else p_status end,provider_id=p_provider_id,last_error=p_error,locked_until=null,next_attempt_at=now()+interval '5 minutes' where id=p_id and state='processing' and attempts=p_attempt;
 return jsonb_build_object('saved',found);
end $$;
revoke all on function public.epilogue_staging_claim_notification(timestamptz),public.epilogue_staging_finish_notification(uuid,integer,text,text,text) from public,anon,authenticated;
grant execute on function public.epilogue_staging_claim_notification(timestamptz),public.epilogue_staging_finish_notification(uuid,integer,text,text,text) to service_role;

create function public.epilogue_staging_closing_notification() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='epilogue_staging_closings' then
  if new.state='completed' and old.state<>'completed' then insert into public.epilogue_staging_email_outbox(submission_id,event_type) values(new.submission_id,'purchase_completed') on conflict do nothing; end if;
 else
  if new.status='succeeded' and old.status<>'succeeded' then insert into public.epilogue_staging_email_outbox(submission_id,event_type) values(new.submission_id,'completion_fee_paid') on conflict do nothing; end if;
 end if;
 return new;
end $$;
revoke all on function public.epilogue_staging_closing_notification() from public,anon,authenticated;
create trigger closing_notification after update on public.epilogue_staging_closings for each row execute function public.epilogue_staging_closing_notification();
create trigger fee_notification after update on public.epilogue_staging_completion_fees for each row execute function public.epilogue_staging_closing_notification();
