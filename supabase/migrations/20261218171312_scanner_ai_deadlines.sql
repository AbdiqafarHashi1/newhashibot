begin;

-- Fourteen-market opportunity reviews sometimes reached the old 30s deadline.
-- The adapter grants the longer limit only to ai_opportunity_generation and
-- still takes the lower of the program and CONTENT_PROOF role settings.
alter table public.ai_opportunity_program
 drop constraint ai_opportunity_program_timeout_ms_check;
alter table public.ai_opportunity_program
 add constraint ai_opportunity_program_timeout_ms_check
 check(timeout_ms between 1000 and 60000);
alter table public.phase_o_agent_configurations
 drop constraint phase_o_agent_configurations_timeout_ms_check;
alter table public.phase_o_agent_configurations
 add constraint phase_o_agent_configurations_timeout_ms_check
 check(timeout_ms between 1000 and case when role='CONTENT_PROOF' then 60000 else 30000 end);

-- Repair the existing 30s settings without enabling a paused program or role,
-- changing its cadence, widening its market scope, or extending its approval.
update public.phase_o_agent_configurations
 set timeout_ms=60000,updated_at=clock_timestamp()
 where role='CONTENT_PROOF' and timeout_ms=30000;
update public.ai_opportunity_program
 set timeout_ms=60000,version=version+1,updated_at=clock_timestamp()
 where id=1 and bybit_first and timeout_ms=30000;

-- Keep the scheduled caller outside the 60s model budget and market fetches.
-- Preserve the exact existing URL, authorization expression, body and schedule.
-- Production applied the original 90s-to-130s branch on 2026-12-18 at 17:13 UTC.
-- Fresh-database portability amendment: migration 036 registers the legacy job
-- without an explicit timeout. Accept that exact historical SQL shape too.
-- Already-applied production history is not rewritten; its 130s job is unchanged.
do $scanner_deadline$
declare job record; next_command text;
 timeout_suffix text := $pattern$timeout_milliseconds[[:space:]]*:=[[:space:]]*(90000|130000)([[:space:]]*\)[[:space:]]*(AS[[:space:]]+request_id)?[[:space:]]*;[[:space:]]*)$$pattern$;
 legacy_shape text := $pattern$^[[:space:]]*SELECT[[:space:]]+net\.http_post\([[:space:]]*url[[:space:]]*:=[[:space:]]*'https://[a-z0-9.-]+/functions/v1/scheduled-market-scanner',[[:space:]]*headers[[:space:]]*:=[[:space:]]*jsonb_build_object\([[:space:]]*'Content-Type',[[:space:]]*'application/json',[[:space:]]*'Authorization',[[:space:]]*'Bearer '[[:space:]]*\|\|[[:space:]]*\(SELECT[[:space:]]+cron_pg_token[[:space:]]+FROM[[:space:]]+public\.scanner_config[[:space:]]+WHERE[[:space:]]+id[[:space:]]*=[[:space:]]*1\)[[:space:]]*\),[[:space:]]*body[[:space:]]*:=[[:space:]]*'\{"source":"pg_cron","run_type":"scheduled","market_mode":"crypto_only"\}'::jsonb[[:space:]]*\)[[:space:]]+AS[[:space:]]+request_id;[[:space:]]*$$pattern$;
begin
 for job in select jobid,command from cron.job
  where jobname='hashibot_scheduled_market_scanner_5m'
 loop
  if job.command !~* '^[[:space:]]*select[[:space:]]+net\.http_post\('
   or job.command !~* $pattern$url[[:space:]]*:=[[:space:]]*'https://[a-z0-9.-]+/functions/v1/scheduled-market-scanner'$pattern$ then
   raise exception 'SCANNER_CRON_COMMAND_UNEXPECTED';
  end if;
  if regexp_count(job.command,'timeout_milliseconds',1,'i')=1
   and job.command ~* timeout_suffix then
   next_command:=case when (regexp_match(job.command,timeout_suffix,'i'))[1]='130000'
    then job.command else regexp_replace(job.command,timeout_suffix,
     'timeout_milliseconds := 130000\2','i') end;
  elsif job.command ~* legacy_shape then
   -- Append only at the final http_post close, keeping its AS request_id alias.
   next_command:=regexp_replace(job.command,
    $pattern$(::jsonb)([[:space:]]*\)[[:space:]]+AS[[:space:]]+request_id;[[:space:]]*)$$pattern$,
    '\1, timeout_milliseconds := 130000\2','i');
  else
   raise exception 'SCANNER_CRON_TIMEOUT_UNEXPECTED';
  end if;
  if next_command is distinct from job.command then
   perform cron.alter_job(job.jobid,command:=next_command);
  end if;
 end loop;
end $scanner_deadline$;

commit;
