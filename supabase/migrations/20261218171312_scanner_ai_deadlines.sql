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
do $$
declare job record; next_command text;
begin
 for job in select jobid,command from cron.job
  where jobname='hashibot_scheduled_market_scanner_5m'
 loop
  if position('/functions/v1/scheduled-market-scanner' in job.command)=0 then
   raise exception 'SCANNER_CRON_COMMAND_UNEXPECTED';
  end if;
  if job.command ~ 'timeout_milliseconds[[:space:]]*:=[[:space:]]*90000' then
   next_command:=regexp_replace(job.command,
    'timeout_milliseconds[[:space:]]*:=[[:space:]]*90000',
    'timeout_milliseconds := 130000');
   perform cron.alter_job(job.jobid,command:=next_command);
  elsif job.command !~ 'timeout_milliseconds[[:space:]]*:=[[:space:]]*130000' then
   raise exception 'SCANNER_CRON_TIMEOUT_UNEXPECTED';
  end if;
 end loop;
end $$;

commit;
