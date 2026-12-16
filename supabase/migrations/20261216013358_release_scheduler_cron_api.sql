-- Hosted Supabase permits job changes through pg_cron's functions, not direct
-- writes to cron.job. Keep the existing service/admin boundary and install all
-- requested jobs paused; applying this definition does not run the installer.
create or replace function public.install_hashibot_release_schedules(p_actor uuid,p_project_url text,p_jobs jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare j jsonb;secret_id uuid;job_id bigint;statement text;result jsonb:='[]';begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 if p_project_url is distinct from 'https://uqiwbzfcntlcyyewawfc.supabase.co' or jsonb_typeof(p_jobs) is distinct from 'array' or jsonb_array_length(p_jobs)>16 then raise exception 'RELEASE_PROJECT_OR_JOB_SCOPE_INVALID';end if;
 if (select count(distinct value->>'name') from jsonb_array_elements(p_jobs))<>jsonb_array_length(p_jobs) then raise exception 'DUPLICATE_RELEASE_JOBS';end if;
 -- The underscore is literal: a similarly named unrelated job is not ours.
 for job_id in select jobid from cron.job where left(jobname,9)='hashibot_' order by jobid loop
  perform cron.alter_job(job_id,active:=false);
 end loop;
 for j in select value from jsonb_array_elements(p_jobs) loop
  if not exists(select 1 from (values
   ('hashibot_scheduled_market_scanner_5m','scheduled-market-scanner','*/5 * * * *','x-scanner-cron-secret'),
   ('hashibot_outcomes_5m','evaluate-signal-outcomes','1-59/5 * * * *','x-hashibot-cron-token'),
   ('hashibot_binance_monitor_1m','binance-testnet-monitor','* * * * *','x-hashibot-cron-token'),
   ('hashibot_bybit_monitor_1m','bybit-testnet-monitor','* * * * *','x-hashibot-cron-token'),
   ('hashibot_account_authorization_1m','account-signal-authorization','* * * * *','x-hashibot-internal-secret'),
   ('hashibot_account_commands_1m','phase-n-command-worker','* * * * *','x-hashibot-internal-secret'),
   ('hashibot_reporting_1m','canonical-reporting-worker','* * * * *','x-hashibot-cron-token'),
   ('hashibot_commerce_recovery_5m','commerce-reconcile','2-59/5 * * * *','x-hashibot-cron-token'),
   ('hashibot_telegram_membership_1m','telegram-membership','* * * * *','Authorization'),
   ('hashibot_agents_5m','phase-o-worker','3-59/5 * * * *','x-phase-o-worker-secret'),
   ('hashibot_conditional_watch_1m','conditional-watch','* * * * *','x-hashibot-cron-token'),
   ('hashibot_intelligence_5m','intelligence-engine','4-59/5 * * * *','x-hashibot-cron-token')
  ) expected(name,endpoint,schedule,header) where expected.name=j->>'name' and expected.endpoint=j->>'endpoint' and expected.schedule=j->>'schedule' and expected.header=j->>'header') or length(coalesce(j->>'token',''))<16 then raise exception 'RELEASE_JOB_CONFIGURATION_INVALID';end if;
  select id into secret_id from vault.secrets where name='release_'||(j->>'name');
  if secret_id is null then secret_id:=vault.create_secret(j->>'token','release_'||(j->>'name'),'HashiBot scheduled worker authorization');else perform vault.update_secret(secret_id,j->>'token');end if;
  statement:=format('select net.http_post(url := %L,headers := jsonb_build_object(''Content-Type'',''application/json'',%L,(select decrypted_secret from vault.decrypted_secrets where id=%L::uuid)),body := %L::jsonb,timeout_milliseconds := 90000);',p_project_url||'/functions/v1/'||(j->>'endpoint'),j->>'header',secret_id::text,coalesce(j->'body','{}'::jsonb)::text);
  select cron.schedule(j->>'name',j->>'schedule',statement) into job_id;perform cron.alter_job(job_id,active:=false);
  result:=result||jsonb_build_array(jsonb_build_object('name',j->>'name','job_id',job_id,'active',false));
 end loop;
 insert into phase_h_audit_events(customer_id,actor_id,event_type,safe_metadata) values(p_actor,p_actor,'RELEASE_SCHEDULES_INSTALLED_PAUSED',jsonb_build_object('jobs',result));return result;
end$$;
revoke all on function public.install_hashibot_release_schedules(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.install_hashibot_release_schedules(uuid,text,jsonb) to service_role;
