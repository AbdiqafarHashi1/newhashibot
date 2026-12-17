begin;

-- HashiBot preferences only. Shared profiles/Auth/Beirut and all execution,
-- payment, entitlement and credential authority remain unchanged.
alter table public.additional_account_requests add column if not exists requested_preferences jsonb;

create or replace function hashibot_private.valid_requested_execution_preferences(p_provider text,p_preferences jsonb)
returns boolean language sql immutable set search_path=pg_catalog,public,pg_temp as $fn$
 select coalesce(
  jsonb_typeof(p_preferences)='object'
  and p_preferences ?& array['version','status','provider','mode','environment','stage','firm_preset']
  and p_preferences-array['version','status','provider','mode','environment','stage','firm_preset']='{}'::jsonb
  and p_preferences->>'version'='setup-request/v1'
  and p_preferences->>'status'='REQUESTED'
  and p_preferences->>'provider'=p_provider and p_provider in('MT5','BINANCE','BYBIT')
  and (p_preferences->>'environment'='live'
    or p_provider='BINANCE' and p_preferences->>'environment'='testnet'
    or p_provider in('MT5','BYBIT') and p_preferences->>'environment'='demo')
  and (
   p_preferences->>'mode'='PERSONAL' and p_preferences->'stage'='null'::jsonb and p_preferences->'firm_preset'='null'::jsonb
   or p_preferences->>'mode'='PROP' and (
    p_provider='MT5' and p_preferences->>'firm_preset' in('FTMO_TWO_STEP','FUNDEDNEXT_STELLAR_TWO_STEP','CFT_2STEP','BRIGHT_2STEP') and p_preferences->>'stage' in('CHALLENGE','VERIFICATION','FUNDED')
    or p_provider='MT5' and p_preferences->>'firm_preset' in('FTMO_INSTANT','FUNDEDNEXT_STELLAR_INSTANT') and p_preferences->>'stage'='INSTANT'
    or p_provider='BYBIT' and p_preferences->>'firm_preset' in('CFT_BYBIT_2STEP','HYRO_BYBIT_2STEP') and p_preferences->>'stage' in('CHALLENGE','VERIFICATION','FUNDED')
   )
  ),false)
$fn$;
revoke all on function hashibot_private.valid_requested_execution_preferences(text,jsonb) from public,anon,authenticated;
grant execute on function hashibot_private.valid_requested_execution_preferences(text,jsonb) to service_role;
grant usage on schema hashibot_private to service_role;

do $constraint$
begin
 if not exists(select 1 from pg_constraint where conrelid='public.additional_account_requests'::regclass and conname='additional_account_requested_preferences_valid') then
  alter table public.additional_account_requests add constraint additional_account_requested_preferences_valid
   check(requested_preferences is null or hashibot_private.valid_requested_execution_preferences(provider,requested_preferences));
 end if;
end $constraint$;

-- Historical provider-only rows remain unchanged. Every new endpoint request
-- supplies a complete selection; one pending selection has one canonical row.
create unique index if not exists additional_account_pending_selection_unique
 on public.additional_account_requests(customer_id,requested_preferences)
 where requested_preferences is not null and state in('AWAITING_ENTITLEMENT','AWAITING_SLOT','READY_FOR_SETUP');

create or replace function public.request_hashibot_execution_setup(p_customer uuid,p_preferences jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $fn$
declare request public.additional_account_requests%rowtype; reused boolean:=false;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if not exists(select 1 from public.hashibot_profiles where id=p_customer) then raise exception 'HASHIBOT_ACCOUNT_REQUIRED';end if;
 if not hashibot_private.valid_requested_execution_preferences(p_preferences->>'provider',p_preferences) then raise exception 'INVALID_SETUP_PREFERENCES';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_customer::text||':requested-setup:'||p_preferences::text,0));
 select * into request from public.additional_account_requests
  where customer_id=p_customer and requested_preferences=p_preferences
   and state in('AWAITING_ENTITLEMENT','AWAITING_SLOT','READY_FOR_SETUP')
  order by created_at,id limit 1 for update;
 if found then reused:=true;
 else
  insert into public.additional_account_requests(customer_id,provider,requested_preferences)
   values(p_customer,p_preferences->>'provider',p_preferences) returning * into request;
 end if;
 return jsonb_build_object('id',request.id,'state',request.state,'requested_preferences',request.requested_preferences,'created_at',request.created_at,'reused',reused);
end $fn$;
revoke all on function public.request_hashibot_execution_setup(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.request_hashibot_execution_setup(uuid,jsonb) to service_role;

commit;
