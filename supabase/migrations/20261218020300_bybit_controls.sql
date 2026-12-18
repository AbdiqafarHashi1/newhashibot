-- No changes to source mode, paid permissions, connected credentials or scheduling.
-- Generic profiles from other applications do not confer HashiBot access.
create function public.my_bybit_watchlist(p_account uuid,p_scope text default null,p_symbols text[] default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,hashibot_private as $$
declare a connected_execution_accounts;pref ai_bybit_preferences;d date:=ai_day();actor uuid:=auth.uid();
begin
 if actor is null or public.is_hashibot_member() is not true then raise exception 'HASHIBOT_ACCOUNT_REQUIRED';end if;
 select * into strict a from connected_execution_accounts where id=p_account and customer_id=actor
  and account_mode='PERSONAL' and lower(provider)='bybit' for update;
 if p_scope is not null or p_symbols is not null then
  if a.runtime_control in('START','RESUME') then raise exception 'PAUSE_BEFORE_WATCHLIST_CHANGE';end if;
  if p_scope is null or p_scope not in('CRYPTO','FOREX_GOLD','ALL') or p_symbols is null or cardinality(p_symbols) not between 1 and 40
   or cardinality(p_symbols)<>(select count(distinct x) from unnest(p_symbols)x)
   or exists(select 1 from unnest(p_symbols)x where not exists(select 1 from ai_opportunity_roster r where r.enabled and r.symbol=x
    and ((r.market='crypto' and p_scope in('CRYPTO','ALL')) or (r.market='forex' and p_scope in('FOREX_GOLD','ALL')
      and x in('XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT')))))
   then raise exception 'BYBIT_WATCHLIST_INVALID';end if;
  insert into ai_bybit_preferences(account_id,customer_id,watchlist,symbols) values(a.id,actor,p_scope,p_symbols)
   on conflict(account_id) do update set watchlist=excluded.watchlist,symbols=excluded.symbols,updated_at=clock_timestamp()
    where ai_bybit_preferences.customer_id=actor;
 end if;
 select * into pref from ai_bybit_preferences where account_id=a.id and customer_id=actor;
 return jsonb_build_object('scope',coalesce(pref.watchlist,'CRYPTO'),'symbols',pref.symbols,
  'roster',(select coalesce(jsonb_agg(jsonb_build_object('symbol',r.symbol,'market',r.market,'native',r.source_symbol,
   'permission',case when r.market='forex' and not exists(select 1 from ai_bybit_permissions v where v.account_id=a.id and v.customer_id=actor
    and v.instance_id=a.execution_instance_id and v.environment=a.environment and v.symbol=r.symbol and v.valid_until>clock_timestamp())
    then 'Agreement and region unverified' else 'Subject to account checks' end) order by r.position),'[]'::jsonb)
    from ai_opportunity_roster r where r.enabled and (r.market='crypto' or r.symbol in('XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT'))),
  'used',ai_slots(a.id::text,d),'day',d,'confirmed',(select count(*) from ai_daily_admissions where consumer=a.id::text and day=d and state='CONFIRMED'),
  'bonus',coalesce(pref.bonus,false),'bonusReady',ai_bonus_ready(a) and ai_slots(a.id::text,d)=3,
  'net',ai_day_net(a),'lastSync',a.last_synchronized_at,'providerHealth',a.provider_health,
  'paused',coalesce(a.runtime_control not in('START','RESUME'),true),
  'considered',(select coalesce(jsonb_agg(q),'[]'::jsonb) from (select o.plan->>'symbol' symbol,r.review->>'decision' decision,
    r.review->'reasonCodes' reasons,r.observed_at from ai_account_objective_reviews r join ai_opportunity_plans o on o.id=r.signal_id
    where r.execution_account_id=a.id and r.customer_id=actor order by r.observed_at desc limit 5)q));
end$$;
revoke all on function public.my_bybit_watchlist(uuid,text,text[]) from public,anon;
grant execute on function public.my_bybit_watchlist(uuid,text,text[]) to authenticated;

-- Manual owner verification is intentionally separate from customer preferences,
-- scoped to this provider instance and time limited. No key or agreement data here.
create function public.admin_bybit_policy(p_account uuid,p_bonus boolean,p_symbol text default null,p_reference text default null)
returns void language plpgsql security definer set search_path=pg_catalog,public,hashibot_private as $$
declare a connected_execution_accounts;
begin
 if public.is_hashibot_admin() is not true or auth.uid() is null then raise exception 'HASHIBOT_ADMIN_REQUIRED';end if;
 select * into strict a from connected_execution_accounts where id=p_account and lower(provider)='bybit' and account_mode='PERSONAL' for update;
 if a.runtime_control in('START','RESUME') then raise exception 'PAUSE_BEFORE_POLICY_CHANGE';end if;
 if p_symbol is not null then
  if p_symbol not in('XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT') then raise exception 'BYBIT_SYMBOL_INVALID';end if;
  if p_reference is null then
   delete from ai_bybit_permissions where account_id=a.id and symbol=p_symbol;
  else
   if p_reference!~'^[a-zA-Z0-9._:-]{6,100}$' or a.credentials_verified_at is null or lower(a.provider_health) is distinct from 'healthy'
     or (a.last_synchronized_at between clock_timestamp()-interval '5 minutes' and clock_timestamp()) is not true
    then raise exception 'CURRENT_BYBIT_PERMISSION_EVIDENCE_REQUIRED';end if;
   insert into ai_bybit_permissions values(a.id,a.customer_id,a.execution_instance_id,p_symbol,a.environment,auth.uid(),p_reference,clock_timestamp()+interval '7 days')
    on conflict(account_id,symbol) do update set instance_id=excluded.instance_id,verified_by=excluded.verified_by,
     environment=excluded.environment,evidence_ref=excluded.evidence_ref,valid_until=excluded.valid_until,customer_id=excluded.customer_id;
  end if;
 else
  insert into ai_bybit_preferences(account_id,customer_id,bonus) values(a.id,a.customer_id,p_bonus)
   on conflict(account_id) do update set bonus=excluded.bonus,updated_at=clock_timestamp() where ai_bybit_preferences.customer_id=a.customer_id;
 end if;
end$$;
revoke all on function public.admin_bybit_policy(uuid,boolean,text,text) from public,anon;
grant execute on function public.admin_bybit_policy(uuid,boolean,text,text) to authenticated;

create function public.admin_original_policy(p_version integer,p_swing boolean,p_cooldown integer)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if public.is_hashibot_admin() is not true or auth.uid() is null then raise exception 'HASHIBOT_ADMIN_REQUIRED';end if;
 update ai_opportunity_program set version=version+1,swing_enabled=p_swing,event_cooldown_seconds=p_cooldown,updated_at=clock_timestamp()
  where id=1 and version=p_version and mode='OFF' and bybit_first;
 if not found then raise exception 'PAUSED_CURRENT_SOURCE_REQUIRED';end if;
end$$;
revoke all on function public.admin_original_policy(integer,boolean,integer) from public,anon;
grant execute on function public.admin_original_policy(integer,boolean,integer) to authenticated;

create table hashibot_private.ai_worker_status(
 worker text primary key check(worker in('watcher','discovery')), observed_at timestamptz not null,
 status text not null,reason text, skipped bigint not null default 0
);
alter table hashibot_private.ai_worker_status enable row level security;
revoke all on hashibot_private.ai_worker_status from public,anon,authenticated,service_role;
create function public.record_ai_pass(p_worker text,p_status text,p_reason text) returns void language plpgsql
security definer set search_path=pg_catalog,hashibot_private as $$
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 insert into ai_worker_status(worker,observed_at,status,reason,skipped)
 values(p_worker,clock_timestamp(),left(p_status,60),left(p_reason,160),case when p_status in('CACHED','HELD','OFF') then 1 else 0 end)
 on conflict(worker) do update set observed_at=excluded.observed_at,status=excluded.status,reason=excluded.reason,
  skipped=ai_worker_status.skipped+excluded.skipped;
end$$;
revoke all on function public.record_ai_pass(text,text,text) from public,anon,authenticated;
grant execute on function public.record_ai_pass(text,text,text) to service_role;

create function public.admin_original_status() returns jsonb language plpgsql security definer set search_path=pg_catalog,public,hashibot_private as $$
declare d date:=ai_day();b ai_generation_budget_policy;usage_value jsonb;day_cost bigint;day_units bigint;
begin
 if public.is_hashibot_admin() is not true or auth.uid() is null then raise exception 'HASHIBOT_ADMIN_REQUIRED';end if;
 select * into b from ai_generation_budget_policy where id=1;
 -- Match the reservation gate. Changing credit periods during the Nairobi
 -- day must not make today's usage disappear from the remaining allowance.
 select coalesce(sum(charged_cost_microusd),0),coalesce(sum(charged_units),0)
 into day_cost,day_units from ai_generation_requests where created_at>=d::timestamp at time zone 'Africa/Nairobi';
 select jsonb_build_object('calls',count(*) filter(where status='SUCCEEDED'),'unsettled',count(*) filter(where status in('UNKNOWN','RESERVED')),
  'input',coalesce(sum(input_tokens),0),'output',coalesce(sum(output_tokens),0),'cached',coalesce(sum(cached_input_tokens),0),
  'settled',coalesce(sum(charged_cost_microusd) filter(where status='SUCCEEDED'),0),
  'remaining',greatest(0,b.period_cost_cap_microusd-coalesce(sum(charged_cost_microusd),0)),
  'todayRemaining',greatest(0,b.daily_cost_cap_microusd-day_cost),
  'todayTokens',greatest(0,b.daily_token_cap-day_units),
  'periodTokens',greatest(0,b.period_token_cap-coalesce(sum(charged_units),0)),
  'end',b.credit_period_end,'enabled',b.enabled and clock_timestamp()>=b.credit_period_start and clock_timestamp()<b.credit_period_end)
 into usage_value from ai_generation_requests where credit_period_start=b.credit_period_start and credit_period_end=b.credit_period_end;
 return jsonb_build_object('day',d,'crypto',ai_slots('vip_crypto',d),'forex',ai_slots('vip_forex_gold',d),'usage',usage_value,
  'workers',(select jsonb_object_agg(worker,to_jsonb(w)) from ai_worker_status w),
  'accounts',(select coalesce(jsonb_agg(q),'[]'::jsonb) from
    (select a.id,a.account_mode,a.provider,a.environment,a.provider_health,a.last_synchronized_at,a.runtime_control,
      a.policy_overrides?'ai_objective_stop' as locked,ai_slots(a.id::text,d) used,coalesce(p.bonus,false) bonus,
      (ai_slots(a.id::text,d)=3 and ai_bonus_ready(a)) as "bonusReady",
      (select count(*) from ai_execution_reservations r where r.execution_account_id=a.id and r.state='UNCERTAIN') uncertain,
      (select count(*) from ai_execution_reservations r where r.execution_account_id=a.id and r.state<>'RELEASED') occupied,
      (select jsonb_object_agg(symbol,valid_until) from ai_bybit_permissions v where v.account_id=a.id and v.customer_id=a.customer_id
       and v.instance_id=a.execution_instance_id and v.environment=a.environment and v.valid_until>clock_timestamp()) permissions
    from connected_execution_accounts a join hashibot_profiles h on h.id=a.customer_id
    left join ai_bybit_preferences p on p.account_id=a.id and p.customer_id=a.customer_id order by a.id limit 200)q));
end$$;
revoke all on function public.admin_original_status() from public,anon;
grant execute on function public.admin_original_status() to authenticated;

-- A reconnection cannot reuse an older agreement attestation or bonus authorization.
create function hashibot_private.invalidate_bybit_permission() returns trigger
language plpgsql security definer set search_path=pg_catalog,hashibot_private as $$
begin
 delete from ai_bybit_permissions where account_id=old.id;
 update ai_bybit_preferences set bonus=false where account_id=old.id and bonus;
 return new;
end$$;
revoke all on function hashibot_private.invalidate_bybit_permission() from public,anon,authenticated,service_role;
create trigger reset_bybit_permission after update on public.connected_execution_accounts for each row
 when ((old.execution_instance_id,old.customer_id,old.credential_ref,old.provider_account_identity,old.environment,old.provider)
 is distinct from (new.execution_instance_id,new.customer_id,new.credential_ref,new.provider_account_identity,new.environment,new.provider))
 execute function hashibot_private.invalidate_bybit_permission();
