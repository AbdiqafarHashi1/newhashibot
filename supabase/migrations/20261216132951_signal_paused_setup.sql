begin;

-- Permission discovery is read-only at Telegram. Save the proof without opening
-- a publishing route; enabling delivery remains a separate visible action.
create function public.verify_hashibot_signal_room(p_actor uuid,p_audience text,p_expected text,p_verified text,p_at timestamptz,p_bot_revision integer)
returns boolean language plpgsql security definer set search_path='' as $$
declare actual_revision integer; actual_verified integer;
begin
 perform hashibot_private.assert_signal_admin(p_actor);
 perform pg_advisory_xact_lock(hashtext('HASHIBOT_SIGNAL_CONNECTION:TELEGRAM'));
 select revision,verified_revision into actual_revision,actual_verified from hashibot_private.signal_service_connections where service='TELEGRAM';
 if coalesce(actual_revision,0) is distinct from p_bot_revision or actual_revision is not null and actual_verified is distinct from actual_revision then
  raise exception 'SIGNAL_CONNECTION_CHANGED_RELOAD_REQUIRED';end if;
 if public.verify_release1_telegram_channel(p_actor,p_audience,p_expected,p_verified,p_at) is distinct from true then return false;end if;
 update public.telegram_audience_configuration set enabled=false,updated_at=now() where audience=p_audience and chat_id=p_verified;
 return found;
end$$;
revoke all on function public.verify_hashibot_signal_room(uuid,text,text,text,timestamptz,integer) from public,anon,authenticated;
grant execute on function public.verify_hashibot_signal_room(uuid,text,text,text,timestamptz,integer) to service_role;

-- Reuse three existing, unique, paused jobs. Do not touch execution monitors,
-- commerce, optional briefs or unrelated cron commands and credentials.
create function public.prepare_hashibot_signal_pilot(p_actor uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare job record; actual record; result jsonb:='[]';
begin
 perform hashibot_private.assert_signal_admin(p_actor);
 perform pg_advisory_xact_lock(hashtext('HASHIBOT_SIGNAL_PILOT_SCHEDULES'));
 for job in select * from (values
  ('hashibot_scheduled_market_scanner_5m','0 * * * *'),
  ('hashibot_conditional_watch_1m','* * * * *'),
  ('hashibot_reporting_1m','* * * * *')) j(name,cadence) loop
  if (select count(*) from cron.job where jobname=job.name)<>1 then raise exception 'ONE_EXISTING_JOB_PER_SIGNAL_TASK_REQUIRED';end if;
  select jobid,active into actual from cron.job where jobname=job.name;
  if actual.active then raise exception 'PAUSE_SELECTED_SIGNAL_JOBS_FIRST';end if;
  perform cron.alter_job(actual.jobid,schedule:=job.cadence,active:=false);
  result:=result||jsonb_build_array(jsonb_build_object('name',job.name,'actual_schedule',job.cadence,'active',false));
 end loop;
 insert into public.telegram_hub_audit(actor_id,action,audience,details) values(p_actor,'SIGNAL_PILOT_PREPARED_PAUSED','ADMIN',jsonb_build_object('jobs',result));
 return jsonb_build_object('state','PREPARED_PAUSED','jobs',result);
end$$;
revoke all on function public.prepare_hashibot_signal_pilot(uuid) from public,anon,authenticated;
grant execute on function public.prepare_hashibot_signal_pilot(uuid) to service_role;
commit;
