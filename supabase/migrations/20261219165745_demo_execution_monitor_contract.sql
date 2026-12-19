-- Some restored projects have the strict phase 3 order status check.
-- The certified demo worker also journals the native management lifecycle.
-- Keep the existing vocabulary unchanged for unrelated orders. No backfill.
set local lock_timeout='3s';

alter table public.execution_orders
  add column if not exists trailing_active boolean,
  add column if not exists close_reason text;

create or replace function hashibot_private.guard_demo_monitor_receipt()
returns trigger language plpgsql security definer set search_path='' as $guard$
declare
  raw jsonb := new.raw_exchange_response;
  monitor jsonb := raw->'ai_monitor';
  observed text := monitor#>>'{entry_fill,observed_at}';
  first_binding boolean := true;
begin
  if tg_op='UPDATE' then
    first_binding := old.status is null or old.status not in
      ('pending_submit','entry_submitted','pending_protection','protected_native','partially_closed','synced_closed');
    if not first_binding and
      (old.raw_exchange_response->>'certified_execution_account_id',old.raw_exchange_response->>'certified_execution_plan_id',
       old.raw_exchange_response->'ai_management',old.symbol,old.environment,old.exchange)
      is distinct from
      (raw->>'certified_execution_account_id',raw->>'certified_execution_plan_id',raw->'ai_management',new.symbol,new.environment,new.exchange)
    then raise exception 'DEMO_MONITOR_BINDING_CHANGED'; end if;
  end if;

  -- Validate the immutable artifact at the first write. Later protection
  -- and exits must keep working even if new entries have been disabled.
  if first_binding then
    if new.status not in ('pending_submit','entry_submitted') or not exists (
      select 1 from public.connected_execution_accounts a
      join public.certified_runtime_artifacts r on r.account_id=a.id::text
      where a.id::text=raw->>'certified_execution_account_id'
        and a.customer_id=new.customer_id and a.account_id=new.account_id
        and a.execution_instance_id=new.execution_instance_id and a.credential_ref=new.credential_ref
        and a.environment=new.environment and a.provider=new.execution_provider
        and hashibot_private.ai_demo_signal_mirror_scope(a)->>'mode'='SAMPLE_ALL_PUBLISHED'
        and r.execution_plan->>'execution_plan_id'=raw->>'certified_execution_plan_id'
        and r.execution_plan#>>'{routing,account_id}'=r.account_id
        and r.execution_plan#>>'{routing,provider_symbol}'=new.symbol
        and r.execution_plan->>'provider'=upper(new.execution_provider)
        and r.execution_plan#>>'{routing,environment}'=upper(new.environment)
        and r.execution_plan->'ai_management'=raw->'ai_management'
        and nullif(raw#>>'{ai_management,opportunityId}','') is not null
    ) then raise exception 'CERTIFIED_DEMO_MONITOR_BINDING_REQUIRED'; end if;
  end if;

  if tg_op='UPDATE' then
    -- Use the exchange's fill receipt. The monitor's loop start is not
    -- evidence of when it read back both protective orders.
    new.entry_filled_at:=old.entry_filled_at;
    new.protected_at:=old.protected_at;
    new.protection_verified_at:=old.protection_verified_at;
    if new.entry_filled_at is null and monitor#>>'{entry_fill,status}'='FILLED'
       and nullif(monitor#>>'{entry_fill,order_id}','')=new.entry_order_id
       and observed ~ '^\d{4}-\d\d-\d\dT' then
      new.entry_filled_at:=observed::timestamptz;
    end if;
    if new.protected_at is null and new.native_protection_verified and new.position_confirmed
       and new.sl_confirmed and new.tp2_confirmed and new.status in ('protected_native','partially_closed')
       and nullif(new.sl_order_id,'') is not null and nullif(new.tp2_order_id,'') is not null
       and monitor#>>'{commands,sl,state}'='VERIFIED' and monitor#>>'{commands,tp2,state}'='VERIFIED'
       and (raw#>>'{ai_management,kind}'='FULL_TARGET' or
         (new.tp1_confirmed and monitor#>>'{commands,tp1,state}'='VERIFIED')) then
      new.protected_at:=clock_timestamp();
      new.protection_verified_at:=new.protected_at;
    end if;
  end if;
  return new;
end
$guard$;
revoke all on function hashibot_private.guard_demo_monitor_receipt() from public,anon,authenticated;

do $install$
declare old_rule text;
begin
  select pg_get_expr(conbin,conrelid) into old_rule from pg_constraint
   where conrelid='public.execution_orders'::regclass and conname='execution_orders_status_phase3_check' and contype='c';
  if old_rule is null or position('entry_submitted' in old_rule)>0 then return;end if;
  -- On the strict schema all existing rows already satisfy old_rule.
  execute format($ddl$alter table public.execution_orders
    drop constraint execution_orders_status_phase3_check,
    add constraint execution_orders_status_phase3_check check (
      (%s) or coalesce((
        status in ('pending_submit','entry_submitted','pending_protection','protected_native','partially_closed','synced_closed')
        and ((execution_provider='bybit' and environment='demo' and exchange='bybit_usdt_demo')
          or (execution_provider='binance' and environment='testnet' and exchange='binance_usdm_testnet'))
        and jsonb_typeof(raw_exchange_response->'ai_management')='object'
        and nullif(raw_exchange_response->>'certified_execution_plan_id','') is not null
        and nullif(raw_exchange_response->>'certified_execution_account_id','') is not null
      ),false))$ddl$,old_rule);
  create trigger execution_orders_demo_monitor_guard
    before insert or update on public.execution_orders for each row
    when (new.status in ('pending_submit','entry_submitted','pending_protection','protected_native','partially_closed','synced_closed'))
    execute function hashibot_private.guard_demo_monitor_receipt();
end
$install$;
