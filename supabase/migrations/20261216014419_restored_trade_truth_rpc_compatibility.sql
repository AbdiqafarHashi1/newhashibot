-- The restored database contains the original side/qty table but RPCs that
-- write direction/quantity, plus overlapping RPC defaults. Repair forward;
-- retain existing ledger identities, historical rows and ownership triggers.
alter table public.trade_management_truth
 add column if not exists direction text,
 add column if not exists quantity numeric,
 add column if not exists leverage numeric,
 add column if not exists sl_price numeric,
 add column if not exists tp1_price numeric,
 add column if not exists tp2_price numeric,
 add column if not exists monitor_run_id text,
 add column if not exists notes text,
 add column if not exists failed_stage text;

-- One active position is scoped to its owning execution account. NULL scopes
-- remain historical and are not guessed or assigned to an account here.
drop index if exists public.idx_hashibot_one_active_trade_per_provider_symbol;
create unique index if not exists trade_management_truth_active_scope_uidx
 on public.trade_management_truth(execution_scope_key,provider,environment,symbol)
 where status not in ('closed','closed_tp','closed_sl','closed_breakeven','cancelled','failed','archived')
 and protection_status is distinct from 'closed';

-- PostgREST's on_conflict column list cannot infer the old partial index.
-- A full unique index retains the same protection for non-NULL scopes while
-- continuing to allow multiple historical NULL scopes.
drop index if exists public.trade_management_truth_owned_position_uidx;
create unique index trade_management_truth_owned_position_uidx
 on public.trade_management_truth(execution_scope_key,provider,environment,symbol,side);

-- The 24-argument contract also accepts every existing 10..23 argument call.
-- Keep optional failed_stage support, and enforce ownership for both forms.
create or replace function public.upsert_trade_management_truth(
 p_execution_order_id uuid,p_provider text,p_environment text,p_symbol text,p_direction text,
 p_status text,p_protection_status text,p_sl_present boolean,p_tp1_present boolean,p_tp2_present boolean,
 p_entry_price numeric default null,p_mark_price numeric default null,p_unrealized_pnl numeric default null,
 p_quantity numeric default null,p_leverage numeric default null,p_sl_price numeric default null,
 p_tp1_price numeric default null,p_tp2_price numeric default null,p_monitor_run_id text default null,
 p_repair_attempts integer default 0,p_recovery_status text default 'healthy',p_latest_error text default null,
 p_last_action_taken text default null,p_failed_stage text default null
) returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare owned public.execution_orders%rowtype;normalized_side text;written_id uuid;
begin
 select * into owned from public.execution_orders where id=p_execution_order_id;
 if owned.id is null or owned.customer_id is null or nullif(owned.account_id,'') is null
  or owned.execution_instance_id is null or nullif(owned.credential_ref,'') is null
  or nullif(owned.execution_scope_key,'') is null
  or owned.execution_provider is distinct from p_provider
  or owned.environment is distinct from p_environment
  or upper(owned.symbol) is distinct from upper(p_symbol)
 then raise exception 'owned execution order required for trade truth';end if;
 normalized_side:=case lower(trim(p_direction)) when 'buy' then 'long' when 'long' then 'long'
  when 'sell' then 'short' when 'short' then 'short' else null end;
 if normalized_side is null or nullif(trim(p_status),'') is null
  or normalized_side is distinct from (case lower(trim(owned.direction)) when 'buy' then 'long' when 'long' then 'long'
   when 'sell' then 'short' when 'short' then 'short' else null end)
 then raise exception 'trade truth identity or status invalid';end if;
 insert into public.trade_management_truth as current_truth (
  execution_order_id,provider,environment,symbol,side,direction,status,protection_status,
  sl_present,tp1_present,tp2_present,entry_price,mark_price,unrealized_pnl,qty,quantity,leverage,
  sl_price,tp1_price,tp2_price,latest_sync_at,monitor_run_id,repair_attempts,recovery_status,
  latest_error,last_action_taken,failed_stage,customer_id,account_id,execution_instance_id,credential_ref,execution_scope_key
 ) values (
  owned.id,p_provider,p_environment,owned.symbol,normalized_side,normalized_side,p_status,p_protection_status,
  p_sl_present,p_tp1_present,p_tp2_present,p_entry_price,p_mark_price,p_unrealized_pnl,coalesce(p_quantity,0),p_quantity,p_leverage,
  p_sl_price,p_tp1_price,p_tp2_price,now(),p_monitor_run_id,coalesce(p_repair_attempts,0),coalesce(p_recovery_status,'healthy'),
  p_latest_error,p_last_action_taken,p_failed_stage,owned.customer_id,owned.account_id,owned.execution_instance_id,owned.credential_ref,owned.execution_scope_key
 ) on conflict(execution_scope_key,provider,environment,symbol,side) do update set
  execution_order_id=excluded.execution_order_id,direction=excluded.direction,status=excluded.status,
  protection_status=excluded.protection_status,sl_present=excluded.sl_present,tp1_present=excluded.tp1_present,
  tp2_present=excluded.tp2_present,entry_price=excluded.entry_price,mark_price=excluded.mark_price,
  unrealized_pnl=excluded.unrealized_pnl,qty=excluded.qty,quantity=excluded.quantity,leverage=excluded.leverage,
  sl_price=excluded.sl_price,tp1_price=excluded.tp1_price,tp2_price=excluded.tp2_price,
  latest_sync_at=now(),monitor_run_id=excluded.monitor_run_id,repair_attempts=excluded.repair_attempts,
  recovery_status=excluded.recovery_status,latest_error=excluded.latest_error,last_action_taken=excluded.last_action_taken,
  failed_stage=case when current_truth.execution_order_id=excluded.execution_order_id
   then coalesce(excluded.failed_stage,current_truth.failed_stage) else excluded.failed_stage end,updated_at=now()
 where current_truth.execution_order_id=excluded.execution_order_id
  or current_truth.status in ('closed','closed_tp','closed_sl','closed_breakeven','cancelled','failed','archived')
  or current_truth.protection_status='closed'
 returning id into written_id;
 if written_id is null then raise exception 'another active or untracked order owns trade truth position';end if;
end$$;
-- No CASCADE: an unexpected database dependency must be reviewed, not removed.
drop function if exists public.upsert_trade_management_truth(uuid,text,text,text,text,text,text,boolean,boolean,boolean,numeric,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,integer,text,text,text);
revoke all on function public.upsert_trade_management_truth(uuid,text,text,text,text,text,text,boolean,boolean,boolean,numeric,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,integer,text,text,text,text) from public,anon,authenticated;
grant execute on function public.upsert_trade_management_truth(uuid,text,text,text,text,text,text,boolean,boolean,boolean,numeric,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,integer,text,text,text,text) to service_role;

-- Preserve the legacy symbol-first 2/3-argument call and the current
-- provider-first metadata-bearing 4/5/6-argument call. Requiring metadata on
-- the longer signature removes overlap without changing its parameter names.
drop function if exists public.record_symbol_failure(text,text,text,jsonb);
drop function if exists public.record_symbol_failure(text,text,text,jsonb,integer,integer);
create function public.record_symbol_failure(
 p_provider text,p_symbol text,p_reason text,p_metadata jsonb,
 p_threshold integer default 3,p_cooldown_minutes integer default 240
) returns public.problem_symbol_quarantine language plpgsql security definer set search_path=public,pg_temp as $$
declare v_reason text:=case when p_reason in (
 'EXCHANGE_MAX_QTY_EXCEEDED','MIN_NOTIONAL_NOT_MET','INVALID_TRIGGER_DIRECTION','UNSUPPORTED_CONDITIONAL_ORDER',
 'PROTECTION_VERIFICATION_FAILED','PRECISION_RULE_VIOLATION','STALE_ORDER_LOOP','REPEATED_REPAIR_FAILURE',
 'EXCHANGE_REJECT','UNKNOWN_PROVIDER_FAILURE'
) then p_reason else 'UNKNOWN_PROVIDER_FAILURE' end;
v_row public.problem_symbol_quarantine;
begin
 insert into public.problem_symbol_quarantine(provider,symbol,reason,metadata,recommended_action,occurrence_count)
 values(lower(p_provider),upper(p_symbol),v_reason,coalesce(p_metadata,'{}'::jsonb),'watch symbol; auto quarantine after repeated failures',1)
 on conflict(provider,symbol,reason) do update set
  last_seen=now(),failure_count=public.problem_symbol_quarantine.failure_count+1,
  occurrence_count=greatest(public.problem_symbol_quarantine.occurrence_count,public.problem_symbol_quarantine.failure_count)+1,
  metadata=public.problem_symbol_quarantine.metadata||coalesce(p_metadata,'{}'::jsonb),
  resolved=false,resolved_at=null,updated_at=now()
 returning * into v_row;
 if v_row.failure_count>=greatest(1,p_threshold) then
  update public.problem_symbol_quarantine set disabled_for_execution=true,disabled_for_repair=true,
   cooldown_until=now()+make_interval(mins=>greatest(5,p_cooldown_minutes)),
   recommended_action=case v_reason
    when 'INVALID_TRIGGER_DIRECTION' then 'skip execution/repair until signal prices and mark-price trigger direction are verified'
    when 'PROTECTION_VERIFICATION_FAILED' then 'inspect exchange conditional-order support and precision before retry'
    when 'REPEATED_REPAIR_FAILURE' then 'manual review required before repair retry'
    when 'MIN_NOTIONAL_NOT_MET' then 'sync provider symbol filters and skip too-small sizing'
    when 'EXCHANGE_MAX_QTY_EXCEEDED' then 'sync max quantity limits and reduce sizing before retry'
    else 'manual review required before retry' end,updated_at=now()
  where id=v_row.id returning * into v_row;
 end if;
 return v_row;
end$$;
create or replace function public.record_symbol_failure(p_symbol text,p_provider text,p_reason text default null)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
 perform public.record_symbol_failure(p_provider,p_symbol,p_reason,'{}'::jsonb,3,240);
end$$;
revoke all on function public.record_symbol_failure(text,text,text) from public,anon,authenticated;
revoke all on function public.record_symbol_failure(text,text,text,jsonb,integer,integer) from public,anon,authenticated;
grant execute on function public.record_symbol_failure(text,text,text) to service_role;
grant execute on function public.record_symbol_failure(text,text,text,jsonb,integer,integer) to service_role;
