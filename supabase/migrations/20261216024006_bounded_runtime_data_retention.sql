-- Bounded disposal of runtime caches/diagnostics, never a financial/history reset.
-- No cleanup is executed and no runtime or schedule is enabled by this migration.
-- Fixed targets/predicates deliberately ignore mutable legacy retention policies.
create schema if not exists hashibot_private;
create table hashibot_private.runtime_retention_cursors(
 target text primary key,after_key text,updated_at timestamptz not null default now()
);
alter table hashibot_private.runtime_retention_cursors enable row level security;
revoke all on hashibot_private.runtime_retention_cursors from public,anon,authenticated,service_role;

create function hashibot_private.runtime_retention_page(p_target text,p_execute boolean,p_batch integer) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,public,hashibot_private,pg_temp as $$
declare
 relation_name text;key_name text:='id';key_type text:='uuid';after_key text;next_key text;
 predicate text;sql text;clock_column text;days integer;scanned integer;matched integer;deleted integer:=0;page_limit integer;
begin
 if p_execute is null or p_batch is null or p_batch<1 or p_batch>5000 then raise exception 'RETENTION_ARGUMENT_INVALID';end if;
 page_limit:=least(p_batch,1000);
 case p_target
 when 'cron.job_run_details' then
  relation_name:='cron.job_run_details';key_name:='runid';key_type:='bigint';clock_column:='end_time';days:=7;
  predicate:=$p$t.end_time<now()-interval '7 days' and t.status in('succeeded','failed') and(
   exists(select 1 from cron.job j where j.jobid=t.jobid and left(j.jobname,9)='hashibot_' and j.command=t.command)$p$;
  if to_regclass('public.hashibot_cron_consolidation_backup') is not null then
   predicate:=predicate||$p$ or exists(select 1 from public.hashibot_cron_consolidation_backup b
    where b.jobid=t.jobid and left(b.jobname,9)='hashibot_' and b.command=t.command)$p$;
  end if;
  predicate:=predicate||')';
 when 'cron_heartbeats' then
  relation_name:='public.cron_heartbeats';clock_column:='created_at';days:=7;
  predicate:=$p$left(t.job_name,9)='hashibot_' and t.created_at<now()-interval '7 days'
   and t.created_at<(select x.created_at from public.cron_heartbeats x where x.job_name=t.job_name order by x.created_at desc limit 1)$p$;
 when 'execution_monitor_heartbeats' then
  relation_name:='public.execution_monitor_heartbeats';clock_column:='started_at';days:=7;
  predicate:=$p$t.started_at<now()-interval '7 days' and t.provider in('binance','bybit')
   and t.started_at<(select x.started_at from public.execution_monitor_heartbeats x
    where x.provider=t.provider and x.environment=t.environment
    and x.account_id is not distinct from t.account_id and x.customer_id is not distinct from t.customer_id
    and x.execution_scope_key is not distinct from t.execution_scope_key
    order by x.started_at desc limit 1)$p$;
 when 'telegram_alert_digest' then
  relation_name:='public.telegram_alert_digest';clock_column:='last_seen';days:=7;
  predicate:=$p$t.last_seen<now()-interval '7 days'
   and t.provider in('bybit-testnet-monitor','binance-testnet-monitor','trade-supervisor')$p$;
 when 'candles' then
  relation_name:='public.candles';clock_column:='open_time';days:=7;
  -- Preserve enough bars for current multi-timeframe warmup. Unknown frames stay.
  predicate:=$p$t.open_time<now()-case t.timeframe
   when '1m' then interval '7 days' when '5m' then interval '7 days' when '15m' then interval '7 days'
   when '30m' then interval '14 days' when '1h' then interval '30 days'
   when '4h' then interval '90 days' when '1d' then interval '400 days' else null end$p$;
 when 'indicator_snapshots' then
  relation_name:='public.indicator_snapshots';clock_column:='created_at';days:=7;
  predicate:=$p$t.created_at<now()-interval '7 days'$p$;
 when 'strategy_candidates' then
  relation_name:='public.strategy_candidates';clock_column:='created_at';days:=30;
  predicate:=$p$t.status='rejected' and t.created_at<now()-interval '30 days'
   and not exists(select 1 from public.signals s where s.candidate_id=t.id)$p$;
 when 'hashibot_retention_archive' then
  relation_name:='public.hashibot_retention_archive';clock_column:='archived_at';days:=30;
  predicate:=$p$t.source_table in('candles','indicator_snapshots') and t.archived_at<now()-interval '30 days'$p$;
 else raise exception 'RETENTION_TARGET_NOT_APPROVED';
 end case;
 if to_regclass(relation_name) is null then
  return jsonb_build_object('table_name',p_target,'enabled',false,'reason','TABLE_ABSENT','rows_scanned',0,'rows_matched',0,'rows_deleted',0,'rows_archived',0,'rows_estimate',0,'cycle_complete',true);
 end if;
 select c.after_key into after_key from hashibot_private.runtime_retention_cursors c where c.target=p_target;
 after_key:=coalesce(after_key,case key_type when 'bigint' then '0' else '00000000-0000-0000-0000-000000000000' end);
 -- Materialize the primary-key input page BEFORE age, lineage or ownership joins.
 -- This prevents a tiny eligible set from causing a full table scan on every run.
 -- A page with zero eligible rows still advances the cursor past protected data.
 sql:=format('with page as materialized(select %1$I as k from %2$s where %1$I>$1::%3$s order by %1$I limit $2),
  eligible as materialized(select t.%1$I as k from %2$s t join page p on p.k=t.%1$I where %4$s)',
  key_name,relation_name,key_type,predicate);
 if p_execute then
  sql:=sql||format(',removed as(delete from %1$s t using eligible e where t.%2$I=e.k and(%3$s) returning t.%2$I)
   select(select count(*) from page),(select count(*) from eligible),(select count(*) from removed),(select %4$s from page)',
   relation_name,key_name,predicate,case key_type when 'bigint' then 'max(k)::text' else 'max(k::text)' end);
  execute sql into scanned,matched,deleted,next_key using after_key,page_limit;
  insert into hashibot_private.runtime_retention_cursors(target,after_key)
   values(p_target,case when scanned<page_limit then null else next_key end)
   on conflict(target) do update set after_key=excluded.after_key,updated_at=now();
 else
  sql:=sql||format(' select(select count(*) from page),(select count(*) from eligible),(select %s from page)',
   case key_type when 'bigint' then 'max(k)::text' else 'max(k::text)' end);
  execute sql into scanned,matched,next_key using after_key,page_limit;
 end if;
 return jsonb_build_object('table_name',p_target,'timestamp_column',clock_column,'retention_days',days,
  'archive_enabled',false,'enabled',true,'cutoff_at',now()-make_interval(days=>days),
  'reason',case when p_target='candles' then 'Frame-aware cache horizon: 7/14/30/90/400 days; unknown frames preserved. ' else '' end||
   'Counts cover one bounded primary-key page, not the whole backlog. Vital history and current scope heartbeat remain.',
  'rows_scanned',scanned,'rows_estimate',matched,'rows_matched',matched,'rows_archived',0,'rows_deleted',deleted,
  'counts_limited',true,'page_limit',page_limit,'last_scanned',next_key,'cycle_complete',scanned<page_limit);
end$$;
revoke all on function hashibot_private.runtime_retention_page(text,boolean,integer) from public,anon,authenticated,service_role;

create function hashibot_private.runtime_retention_sweep(p_execute boolean,p_batch integer) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,public,hashibot_private,pg_temp as $$
declare target text;result jsonb;targets jsonb:='[]';matched integer:=0;removed integer:=0;scanned integer:=0;
begin
 if p_execute is null or p_batch is null or p_batch<1 or p_batch>5000 then raise exception 'RETENTION_ARGUMENT_INVALID';end if;
 if p_execute and not pg_try_advisory_xact_lock(hashtextextended('hashibot-resource-cleanup',0)) then
  return jsonb_build_object('mode','execute','skipped',true,'reason','CLEANUP_ALREADY_RUNNING','targets','[]'::jsonb,'totals',jsonb_build_object('matched',0,'archived',0,'deleted',0));
 end if;
 foreach target in array array['cron.job_run_details','cron_heartbeats','execution_monitor_heartbeats',
  'telegram_alert_digest','candles','indicator_snapshots','strategy_candidates','hashibot_retention_archive'] loop
  result:=hashibot_private.runtime_retention_page(target,p_execute,p_batch);
  targets:=targets||jsonb_build_array(result);
  matched:=matched+coalesce((result->>'rows_matched')::integer,0);
  removed:=removed+coalesce((result->>'rows_deleted')::integer,0);
  scanned:=scanned+coalesce((result->>'rows_scanned')::integer,0);
 end loop;
 return jsonb_build_object('mode',case when p_execute then 'execute' else 'dry_run' end,'generated_at',now(),'archive',false,
  'targets',targets,'totals',jsonb_build_object('matched',matched,'archived',0,'deleted',removed),'rows_scanned',scanned,
  'counts_limited',true,'batch_limit_per_table',least(p_batch,1000),'maximum_rows_scanned',least(p_batch,1000)*8,
  'batch_result',case when p_execute then jsonb_build_object('table_name','approved_runtime_tables','expired_before',null,
   'archived_count',0,'deleted_count',removed,'remaining_expired',null,'batch_limited',true,
   'next_recommended_action','Continue bounded sweeps as needed; a zero-delete page is not proof that every table is clean.') else null end);
end$$;
revoke all on function hashibot_private.runtime_retention_sweep(boolean,integer) from public,anon,authenticated,service_role;

-- Owner/cron-only maintenance. No public or service-role RPC access is introduced.
create or replace function public.cleanup_hashibot_resource_history(p_batch integer default 1000) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,public,hashibot_private,pg_temp
set statement_timeout='10s' set lock_timeout='1s' as $$
declare result jsonb;
begin
 result:=hashibot_private.runtime_retention_sweep(true,p_batch);
 if result->>'skipped'='true' then return result;end if;
 -- Preserve the existing 24-hour downloadable-copy cleanup introduced by the
 -- owner-review migration. Never call the older broad archive-cleanup wrapper.
 return result||hashibot_private.cleanup_owner_review_exports(least(p_batch,1000));
end
$$;
revoke all on function public.cleanup_hashibot_resource_history(integer) from public,anon,authenticated,service_role;

-- Preserve authenticated administrator compatibility; retire unrestricted dynamic
-- targets and database archive duplication. p_archive is accepted, but ignored.
-- The old two- and three-argument overloads both supplied defaults, making a
-- two-argument call ambiguous. Defaults cannot be removed with CREATE OR REPLACE.
-- RESTRICT deliberately fails if an unexpected catalog dependency has appeared.
drop function if exists public.hashibot_cleanup_noncritical(boolean,boolean,integer) restrict;
create function public.hashibot_cleanup_noncritical(p_execute boolean,p_archive boolean,p_batch_size integer)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,hashibot_private,pg_temp
set statement_timeout='10s' set lock_timeout='1s' as $$
begin
 if not coalesce(public.is_admin(),false) then raise exception 'ADMIN_REQUIRED';end if;
 return hashibot_private.runtime_retention_sweep(p_execute,p_batch_size);
end$$;
create or replace function public.hashibot_cleanup_noncritical(p_execute boolean default false,p_archive boolean default true)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,hashibot_private,pg_temp
set statement_timeout='10s' set lock_timeout='1s' as $$
begin
 if not coalesce(public.is_admin(),false) then raise exception 'ADMIN_REQUIRED';end if;
 return hashibot_private.runtime_retention_sweep(p_execute,500);
end$$;
create or replace function public.hashibot_retention_report() returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,hashibot_private,pg_temp
set statement_timeout='10s' set lock_timeout='1s' as $$
begin
 if not coalesce(public.is_admin(),false) then raise exception 'ADMIN_REQUIRED';end if;
 return hashibot_private.runtime_retention_sweep(false,500);
end$$;
revoke all on function public.hashibot_cleanup_noncritical(boolean,boolean,integer),
 public.hashibot_cleanup_noncritical(boolean,boolean),public.hashibot_retention_report() from public,anon,authenticated,service_role;
grant execute on function public.hashibot_cleanup_noncritical(boolean,boolean,integer),
 public.hashibot_cleanup_noncritical(boolean,boolean),public.hashibot_retention_report() to authenticated;

-- These rows are descriptive only; editing them cannot widen the fixed SQL scope.
update public.hashibot_retention_policies set enabled=false,archive_enabled=false,updated_at=now();
insert into public.hashibot_retention_policies(table_name,timestamp_column,retention_days,archive_enabled,enabled,reason)
values
 ('candles','open_time',7,false,true,'Derived cache only; frame-aware horizons 7/14/30/90/400 days; unknown frames preserved'),
 ('indicator_snapshots','created_at',7,false,true,'Recomputable indicators only'),
 ('strategy_candidates','created_at',30,false,true,'Rejected and unreferenced only; signal lineage and research candidates preserved'),
 ('execution_monitor_heartbeats','started_at',7,false,true,'Diagnostic observations; latest per provider/customer/account scope preserved'),
 ('cron_heartbeats','created_at',7,false,true,'HashiBot diagnostics only; latest per named job preserved'),
 ('telegram_alert_digest','last_seen',7,false,true,'Expired legacy HashiBot diagnostic digest only'),
 ('hashibot_retention_archive','archived_at',30,false,true,'Disposable candle/indicator copies only; never payment or trade archives')
on conflict(table_name) do update set timestamp_column=excluded.timestamp_column,retention_days=excluded.retention_days,
 archive_enabled=false,enabled=true,reason=excluded.reason,updated_at=now();

-- Keep the existing owner-maintenance schedule paused. The connected setup owner
-- chooses activation later; there is no automatic cleanup on upgrade.
do $$declare job_id bigint;begin
 if to_regclass('cron.job') is not null then
  for job_id in select jobid from cron.job where jobname='hashibot_resource_history_hourly' loop
   perform cron.alter_job(job_id,active:=false);
  end loop;
 end if;
end$$;
