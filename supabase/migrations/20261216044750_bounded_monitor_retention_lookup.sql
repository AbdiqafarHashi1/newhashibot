-- Forward repair for bounded diagnostic retention. No cleanup or activation runs.
-- The input page and latest-row lookups are bounded independently. Null and empty
-- ownership fields remain distinct; no financial, trade or runtime-proof row moves.

-- Refuse to replace a locally modified predecessor. Its other target branches
-- are carried forward exactly; the API name, signature and function OID survive.
do $$begin
 if not exists(select 1 from pg_proc p where p.oid=to_regprocedure('hashibot_private.runtime_retention_page(text,boolean,integer)')
  and md5(p.prosrc)='716770e99bf5377d4b70f49e2e316dd0') then
  raise exception 'RETENTION_PREDECESSOR_SOURCE_MISMATCH';
 end if;
end$$;

do $$begin
 if to_regclass('public.execution_monitor_heartbeats') is not null then
  create index if not exists execution_monitor_heartbeats_retention_scope_idx
   on public.execution_monitor_heartbeats(provider,environment,
    (account_id is null),(coalesce(account_id,'')),(coalesce(customer_id::text,'')),
    (execution_scope_key is null),(coalesce(execution_scope_key,'')),started_at desc)
   where provider in('binance','bybit');
 end if;
end$$;

create function hashibot_private.runtime_monitor_retention_page(p_execute boolean,p_batch integer) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,public,hashibot_private,pg_temp as $$
declare
 after_key text;next_key text;sql text;scanned integer;matched integer;deleted integer:=0;
 page_limit integer;scope_lookups integer;
begin
 if p_execute is null or p_batch is null or p_batch<1 or p_batch>5000 then raise exception 'RETENTION_ARGUMENT_INVALID';end if;
 page_limit:=least(p_batch,1000);
 if to_regclass('public.execution_monitor_heartbeats') is null then
  return jsonb_build_object('table_name','execution_monitor_heartbeats','enabled',false,'reason','TABLE_ABSENT',
   'rows_scanned',0,'rows_matched',0,'rows_deleted',0,'rows_archived',0,'rows_estimate',0,'cycle_complete',true);
 end if;
 select c.after_key into after_key from hashibot_private.runtime_retention_cursors c where c.target='execution_monitor_heartbeats';
 after_key:=coalesce(after_key,'00000000-0000-0000-0000-000000000000');
 -- Capture the complete primary-key page first, including immutable comparisons
 -- for the eventual delete. A protected-only page still advances the cursor.
 sql:=$query$with page as materialized(
   select ctid row_tid,id,provider,environment,account_id,customer_id,execution_scope_key,started_at
    from public.execution_monitor_heartbeats where id>$1::uuid order by id limit $2
  ),candidates as materialized(
   select p.*,(account_id is null) account_null,coalesce(account_id,'') account_key,
    coalesce(customer_id::text,'') customer_key,(execution_scope_key is null) scope_null,
    coalesce(execution_scope_key,'') scope_key
   from page p where provider in('binance','bybit') and started_at<now()-interval '7 days'
  ),scopes as materialized(
   select distinct provider,environment,account_null,account_key,customer_key,scope_null,scope_key from candidates
  ),newest as materialized(
   select s.*,latest.started_at latest_started_at from scopes s cross join lateral(
    select x.started_at from public.execution_monitor_heartbeats x
     where x.provider in('binance','bybit') and x.provider=s.provider and x.environment=s.environment
      and (x.account_id is null)=s.account_null and coalesce(x.account_id,'')=s.account_key
      and coalesce(x.customer_id::text,'')=s.customer_key
      and (x.execution_scope_key is null)=s.scope_null and coalesce(x.execution_scope_key,'')=s.scope_key
     order by x.started_at desc limit 1
   ) latest
  ),eligible as materialized(
   select c.* from candidates c join newest n on n.provider=c.provider and n.environment=c.environment
    and n.account_null=c.account_null and n.account_key=c.account_key and n.customer_key=c.customer_key
    and n.scope_null=c.scope_null and n.scope_key=c.scope_key
   where c.started_at<n.latest_started_at
  )$query$;
 if p_execute then
  -- Each captured ID is checked against its captured timestamp and exact scope.
  -- This avoids recomputing latest-per-scope for every deleted row and preserves
  -- a concurrently changed row. Equal latest timestamps remain protected.
  sql:=sql||$query$,removed as(
   delete from public.execution_monitor_heartbeats t using eligible e where t.ctid=e.row_tid and t.id=e.id
    and t.started_at=e.started_at and t.provider=e.provider and t.environment=e.environment
    and t.account_id is not distinct from e.account_id and t.customer_id is not distinct from e.customer_id
    and t.execution_scope_key is not distinct from e.execution_scope_key returning t.id
  ) select(select count(*) from page),(select count(*) from eligible),(select count(*) from removed),
   (select max(id::text) from page),(select count(*) from scopes)$query$;
  execute sql into scanned,matched,deleted,next_key,scope_lookups using after_key,page_limit;
  insert into hashibot_private.runtime_retention_cursors(target,after_key)
   values('execution_monitor_heartbeats',case when scanned<page_limit then null else next_key end)
   on conflict(target) do update set after_key=excluded.after_key,updated_at=now();
 else
  sql:=sql||$query$ select(select count(*) from page),(select count(*) from eligible),
   (select max(id::text) from page),(select count(*) from scopes)$query$;
  execute sql into scanned,matched,next_key,scope_lookups using after_key,page_limit;
 end if;
 return jsonb_build_object('table_name','execution_monitor_heartbeats','timestamp_column','started_at','retention_days',7,
  'archive_enabled',false,'enabled',true,'cutoff_at',now()-interval '7 days',
  'reason','One bounded primary-key page; one indexed latest lookup per exact scope. Latest ties and vital history remain.',
  'rows_scanned',scanned,'rows_estimate',matched,'rows_matched',matched,'rows_archived',0,'rows_deleted',deleted,
  'counts_limited',true,'page_limit',page_limit,'last_scanned',next_key,'cycle_complete',scanned<page_limit,
  'latest_scope_lookups',scope_lookups,'maximum_latest_scope_lookups',page_limit);
end$$;
revoke all on function hashibot_private.runtime_monitor_retention_page(boolean,integer) from public,anon,authenticated,service_role;


create or replace function hashibot_private.runtime_retention_page(p_target text,p_execute boolean,p_batch integer) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,public,hashibot_private,pg_temp as $$
declare
 relation_name text;key_name text:='id';key_type text:='uuid';after_key text;next_key text;
 predicate text;sql text;clock_column text;days integer;scanned integer;matched integer;deleted integer:=0;page_limit integer;
begin
 if p_execute is null or p_batch is null or p_batch<1 or p_batch>5000 then raise exception 'RETENTION_ARGUMENT_INVALID';end if;
 if p_target='execution_monitor_heartbeats' then return hashibot_private.runtime_monitor_retention_page(p_execute,p_batch);end if;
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
