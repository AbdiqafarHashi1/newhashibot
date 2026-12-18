-- Validate the saved paid-review allowance, then prepare existing service clocks.
-- Five-minute wakes absorb cron jitter; strict source admission keeps paid calls
-- at least the saved interval apart and checks before market data or GPT work.
-- No worker is started and no command, credential or execution schedule changes.
begin;
create or replace function public.prepare_hashibot_signal_pilot(p_actor uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare job record;actual record;result jsonb:='[]';review_seconds integer;daily_requests integer;source_version bigint;scanner_cadence text;
begin
 perform hashibot_private.assert_signal_admin(p_actor);
 perform pg_advisory_xact_lock(hashtext('HASHIBOT_SIGNAL_PILOT_SCHEDULES'));
 select min_interval_seconds,daily_generation_limit,version into review_seconds,daily_requests,source_version
 from public.ai_opportunity_program where id=1 for share;
 if review_seconds is null or review_seconds not in(900,1800,3600) or daily_requests is null
  or daily_requests<1 or daily_requests>86400/review_seconds then raise exception 'SIGNAL_DISCOVERY_CADENCE_REQUIRED';end if;
 scanner_cadence:='*/5 * * * *';
 for job in select * from (values
  ('hashibot_scheduled_market_scanner_5m',scanner_cadence),
  ('hashibot_conditional_watch_1m','* * * * *'),
  ('hashibot_reporting_1m','* * * * *')) j(name,cadence) loop
  if (select count(*) from cron.job where jobname=job.name)<>1 then raise exception 'ONE_EXISTING_JOB_PER_SIGNAL_TASK_REQUIRED';end if;
  select jobid,active into actual from cron.job where jobname=job.name;
  if actual.active then raise exception 'PAUSE_SELECTED_SIGNAL_JOBS_FIRST';end if;
  perform cron.alter_job(actual.jobid,schedule:=job.cadence,active:=false);
  result:=result||jsonb_build_array(jsonb_build_object('name',job.name,'actual_schedule',job.cadence,'active',false));
 end loop;
 insert into public.telegram_hub_audit(actor_id,action,audience,details) values(p_actor,'SIGNAL_PILOT_PREPARED_PAUSED','ADMIN',
  jsonb_build_object('jobs',result,'source_version',source_version,'review_interval_seconds',review_seconds,'worker_wake_seconds',300,'daily_generation_limit',daily_requests));
 return jsonb_build_object('state','PREPARED_PAUSED','jobs',result,'review_interval_seconds',review_seconds,'worker_wake_seconds',300);
end$$;
revoke all on function public.prepare_hashibot_signal_pilot(uuid) from public,anon,authenticated;
grant execute on function public.prepare_hashibot_signal_pilot(uuid) to service_role;
commit;
