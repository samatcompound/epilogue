begin;
do $$
declare sid uuid; nid uuid; claimed jsonb;
begin
 select id into sid from public.epilogue_staging_submissions where email='qa@example.com' limit 1;
 assert sid is not null;
 insert into public.epilogue_staging_email_outbox(submission_id,event_type,created_at) values(sid,'delivery_regression_'||gen_random_uuid(),now()+interval '1 second') returning id into nid;
 assert not has_function_privilege('anon','public.epilogue_staging_claim_notification(timestamptz)','execute');
 claimed:=public.epilogue_staging_claim_notification(now());
 assert (claimed->'notification'->>'id')::uuid=nid;
 assert claimed->'notification'->>'attempts'='1';
 assert public.epilogue_staging_claim_notification(now())->'notification'='null'::jsonb;
 perform public.epilogue_staging_finish_notification(nid,2,'sent','gmail_wrong_attempt',null);
 assert (select state='processing' from public.epilogue_staging_email_outbox where id=nid);
 perform public.epilogue_staging_finish_notification(nid,1,'sent','gmail_QA',null);
 perform public.epilogue_staging_finish_notification(nid,1,'failed',null,'stale_result');
 assert (select state='sent' and provider_id='gmail_QA' from public.epilogue_staging_email_outbox where id=nid);
end $$;
rollback;
