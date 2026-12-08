-- Read/write regression inside a rolled-back transaction. No provider calls.
begin;
do $$
declare sid uuid; result jsonb; fee_id uuid; original_paid timestamptz; step text;
begin
 select s.id into sid from public.epilogue_staging_submissions s join public.epilogue_staging_billing_setups b on b.submission_id=s.id
 where s.email='qa@example.com' and s.outcome='prequalified' and b.status='ready'
 and not exists(select 1 from public.epilogue_staging_closings c where c.submission_id=s.id) limit 1;
 assert sid is not null,'Requires one ready synthetic submission without a closing.';
 assert not has_function_privilege('anon','public.epilogue_staging_closing_command(text,uuid,text,uuid,text,text)','execute');
 assert not has_function_privilege('authenticated','public.epilogue_staging_closing_command(text,uuid,text,uuid,text,text)','execute');
 assert not has_table_privilege('service_role','public.epilogue_staging_completion_fees','insert');
 perform public.epilogue_staging_closing_command('prepare',sid);
 begin
  update public.epilogue_staging_submissions set details='{}' where id=sid;
  assert false,'Frozen details were mutable.';
 exception when raise_exception then assert sqlerrm='Transaction details are frozen for this closing.'; end;
 begin
  perform public.epilogue_staging_closing_command('test_event',sid,'transfer_completed');
  assert false,'Out-of-order completion was accepted.';
 exception when raise_exception then assert sqlerrm='Prior closing evidence is missing.'; end;
 foreach step in array array['reviewed','signatures_completed','purchase_price_settled'] loop
  perform public.epilogue_staging_closing_command('test_event',sid,step);
  begin
   perform public.epilogue_staging_closing_command('fee_begin',sid);
   assert false,'Fee was permitted before completed purchase.';
  exception when raise_exception then assert sqlerrm='The purchase must be complete before its $99 fee can be collected.'; end;
 end loop;
 assert not exists(select 1 from public.epilogue_staging_completion_fees where submission_id=sid);
 perform public.epilogue_staging_closing_command('test_event',sid,'transfer_completed');
 perform public.epilogue_staging_closing_command('test_event',sid,'transfer_completed');
 assert (select count(*) from public.epilogue_staging_closing_events e join public.epilogue_staging_closings c on c.id=e.closing_id where c.submission_id=sid)=4;
 result:=public.epilogue_staging_closing_command('fee_begin',sid);
 fee_id:=(result->'fee'->>'id')::uuid;
 assert result->'fee'->>'amount_cents'='9900';
 assert (public.epilogue_staging_closing_command('fee_begin',sid)->'fee'->>'id')::uuid=fee_id;
 perform public.epilogue_staging_closing_command('fee_save',sid,null,fee_id,'pi_QAdatabaseonly','prepared');
 begin
  perform public.epilogue_staging_closing_command('fee_save',sid,null,fee_id,'pi_DIFFERENT','prepared');
  assert false,'The payment identifier was replaced.';
 exception when raise_exception then assert sqlerrm='Payment intent cannot be replaced.'; end;
 perform public.epilogue_staging_closing_command('fee_save',sid,null,fee_id,'pi_QAdatabaseonly','succeeded');
 select paid_at into original_paid from public.epilogue_staging_completion_fees where id=fee_id;
 perform public.epilogue_staging_closing_command('fee_save',sid,null,fee_id,'pi_QAdatabaseonly','processing');
 assert (select status='succeeded' and paid_at=original_paid from public.epilogue_staging_completion_fees where id=fee_id);
end $$;
rollback;
