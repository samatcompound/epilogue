create table public.epilogue_staging_submissions (like public.epilogue_submissions including all);
create table public.epilogue_staging_email_outbox (like public.epilogue_email_outbox including all);
alter table public.epilogue_staging_email_outbox add foreign key (submission_id) references public.epilogue_staging_submissions(id);
alter table public.epilogue_staging_submissions enable row level security;
alter table public.epilogue_staging_email_outbox enable row level security;
revoke all on public.epilogue_staging_submissions, public.epilogue_staging_email_outbox from anon, authenticated;
grant all on public.epilogue_staging_submissions, public.epilogue_staging_email_outbox to service_role;
create function public.epilogue_queue_details() returns trigger language plpgsql set search_path='' as $$
begin
 if new.details_submitted_at is not null and new.details is distinct from old.details then
 insert into public.epilogue_email_outbox(submission_id,event_type) values(new.id,'details_received') on conflict do nothing;
 end if; return new;
end; $$;
revoke execute on function public.epilogue_queue_details() from public,anon,authenticated;
create trigger epilogue_details_notification after update of details on public.epilogue_submissions for each row execute function public.epilogue_queue_details();
create function public.epilogue_queue_staging() returns trigger language plpgsql set search_path='' as $$
begin
 if TG_OP='INSERT' then
 insert into public.epilogue_staging_email_outbox(submission_id,event_type) values(new.id,'submission_received') on conflict do nothing;
 elsif new.details_submitted_at is not null and new.details is distinct from old.details then
 insert into public.epilogue_staging_email_outbox(submission_id,event_type) values(new.id,'details_received') on conflict do nothing;
 end if; return new;
end; $$;
revoke execute on function public.epilogue_queue_staging() from public,anon,authenticated;
create trigger epilogue_staging_notification after insert or update of details on public.epilogue_staging_submissions for each row execute function public.epilogue_queue_staging();
