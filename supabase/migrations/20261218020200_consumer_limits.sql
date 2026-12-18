-- Receipts are independent of position state. Only an undispatched expired intent
-- can be refunded. Confirmed, partial and ambiguous submissions keep their slots.
create table hashibot_private.ai_daily_admissions(
 consumer text not null, opportunity uuid not null, day date not null, slot smallint not null,
 state text not null check(state in('RESERVED','CONFIRMED','VOID')), decision_id text unique,
 primary key(consumer,opportunity),
 check(slot between 1 and case when consumer in ('vip_crypto','vip_forex_gold') then 5 else 4 end)
);
create unique index ai_daily_slot on hashibot_private.ai_daily_admissions(consumer,day,slot) where state<>'VOID';
create table hashibot_private.ai_bybit_preferences(
 account_id uuid primary key references public.connected_execution_accounts(id), customer_id uuid not null,
 watchlist text not null default 'CRYPTO' check(watchlist in('CRYPTO','FOREX_GOLD','ALL')),
 symbols text[], bonus boolean not null default false, updated_at timestamptz not null default now()
);
create table hashibot_private.ai_bybit_permissions(
 account_id uuid references public.connected_execution_accounts(id),customer_id uuid not null,
 instance_id uuid not null,symbol text not null,environment text not null,verified_by uuid not null,
 evidence_ref text not null,valid_until timestamptz not null,primary key(account_id,symbol)
);
alter table hashibot_private.ai_daily_admissions enable row level security;
alter table hashibot_private.ai_bybit_preferences enable row level security;
alter table hashibot_private.ai_bybit_permissions enable row level security;
revoke all on hashibot_private.ai_daily_admissions,hashibot_private.ai_bybit_preferences,hashibot_private.ai_bybit_permissions from public,anon,authenticated,service_role;

create function hashibot_private.ai_day() returns date language sql stable set search_path=pg_catalog as $$
 select (clock_timestamp() at time zone 'Africa/Nairobi')::date
$$;
create function hashibot_private.ai_slots(k text,d date) returns integer language sql stable
set search_path=pg_catalog,hashibot_private as $$
 select count(*)::integer from ai_daily_admissions where consumer=k and day=d and state<>'VOID'
$$;
create function hashibot_private.ai_take_slot(k text,opp uuid,decision text,bonus_allowed boolean)
returns boolean language plpgsql set search_path=pg_catalog,hashibot_private as $$
declare d date;existing ai_daily_admissions;lim integer;available integer;
begin
 perform pg_advisory_xact_lock(hashtextextended('ai-slot:'||k,0));d:=ai_day();
 select * into existing from ai_daily_admissions where consumer=k and opportunity=opp;
 if found then return existing.state<>'VOID' and existing.decision_id is not distinct from decision and existing.day=d;end if;
 lim:=case when k in('vip_crypto','vip_forex_gold') then 5 when decision is not null then 3 else 0 end;
 select min(n) into available from generate_series(1,lim)n where not exists(
  select 1 from ai_daily_admissions where consumer=k and day=d and slot=n and state<>'VOID');
 if available is null and lim=3 and bonus_allowed and
   (select count(*) from ai_daily_admissions where consumer=k and day=d and slot<=3 and state='CONFIRMED')=3
   and ai_slots(k,d)=3 then available:=4;end if;
 if available is null then return false;end if;
 insert into ai_daily_admissions values(k,opp,d,available,'RESERVED',decision);
 return true;
end$$;

-- Nairobi trading cashflows only. No deposits, unrealized marks or stale archive.
create function hashibot_private.ai_day_net(a public.connected_execution_accounts) returns numeric language sql stable
set search_path=pg_catalog,public,hashibot_private as $$
 select sum(e.amount) from ai_native_ledger_archives h join ai_native_ledger_events e on e.archive_id=h.id
 where h.customer_id=a.customer_id and h.execution_account_id=a.id and h.execution_instance_id=a.execution_instance_id
 and h.credential_ref=a.credential_ref and h.provider_account_id=a.account_id
 and h.provider_account_identity=a.provider_account_identity and h.provider='BYBIT' and h.environment=upper(a.environment)
 and h.baseline_id='personal:'||(a.policy_overrides#>>'{ai_execution,personal_capital,baselineId}')
 and h.baseline_at=(a.policy_overrides#>>'{ai_execution,personal_capital,baselineAt}')::timestamptz
 and h.baseline_at<=ai_day()::timestamp at time zone 'Africa/Nairobi'
 and not h.reconciliation_required and h.reconciled_through=h.covered_through and h.high_water_through=h.covered_through
 and h.reconciled_through between clock_timestamp()-interval '5 minutes' and clock_timestamp()
 and e.occurred_at>=ai_day()::timestamp at time zone 'Africa/Nairobi' and e.occurred_at<=h.reconciled_through
 and e.kind='CASH' and e.classification='TRADING' having count(distinct h.id)=1
$$;
create function hashibot_private.ai_bonus_ready(a public.connected_execution_accounts,inserting text default null) returns boolean language sql stable
set search_path=pg_catalog,public,hashibot_private as $$
 select coalesce(a.account_mode='PERSONAL' and lower(a.provider)='bybit' and lower(a.provider_health)='healthy'
 and a.last_synchronized_at between clock_timestamp()-interval '5 minutes' and clock_timestamp()
 and exists(select 1 from ai_bybit_preferences where account_id=a.id and customer_id=a.customer_id and bonus)
 and (select count(*) from ai_daily_admissions where consumer=a.id::text and day=ai_day() and state='CONFIRMED' and slot<=3)=3
 -- AFTER INSERT sees its own row. Only that single RESERVED intent
 -- is excluded. Prior unresolved submissions always hold the bonus.
 and not exists(select 1 from ai_execution_reservations where execution_account_id=a.id
   and (state in('UNCERTAIN','SUBMITTED') or (state='RESERVED' and decision_id is distinct from inserting)))
 and ai_day_net(a)>0,false)
$$;
create function hashibot_private.ai_entry_slot() returns trigger language plpgsql security definer
set search_path=pg_catalog,public,hashibot_private as $$
declare a connected_execution_accounts;plan_value jsonb;objective jsonb;bonus_ok boolean:=false;
begin
 select * into strict a from connected_execution_accounts where id=new.execution_account_id and customer_id=new.customer_id for update;
 if a.account_mode<>'PERSONAL' then return new;end if;
 if tg_op='INSERT' then
  if new.state='RESERVED' and ai_slots(a.id::text,ai_day())=3 and ai_bonus_ready(a,new.decision_id) then
   select plan into plan_value from ai_opportunity_plans where id=new.signal_id and status='ACTIVE' and mode='PUBLISH'
    and plan#>>'{decision,schema}'='bybit-decision/v1';
   select decision_evidence#>'{aiAdmission,objective}' into objective from execution_account_policy_decisions
    where id=new.decision_id and execution_account_id=a.id and customer_id=a.customer_id and signal_id=new.signal_id and decision='ALLOW';
   bonus_ok:=(objective->>'plannedNetRewardToRisk')::numeric>=2
     and (objective->>'riskHeadroomAmount')::numeric>=2*new.risk_amount
     and (objective->>'authorizedRiskAmount')::numeric>=new.risk_amount
     and (objective->>'expiresAt')::timestamptz>clock_timestamp()
     and plan_value#>>'{decision,rank}'='1' and (plan_value#>>'{decision,rewardR}')::numeric>=2.5
     and (plan_value#>>'{decision,maxSpreadBps}')::numeric<=5
     and (plan_value#>>'{decision,rankExpiresAt}')::timestamptz>clock_timestamp();
  end if;
  if not ai_take_slot(a.id::text,new.signal_id,new.decision_id,bonus_ok) then raise exception 'AI_PERSONAL_DAILY_LIMIT_OR_REPLAY';end if;
 elsif new.state in('OBSERVED','RELEASED') then
  update ai_daily_admissions set state=case
    when new.state='OBSERVED' or exists(select 1 from crypto_account_execution_truth t where t.execution_account_id=a.id
      and t.customer_id=a.customer_id and t.execution_plan_id=new.execution_plan_id and t.lifecycle_state='CLOSED') then 'CONFIRMED'
    when old.state='RESERVED' and exists(select 1 from account_signal_authorization_jobs j where j.decision_id=new.decision_id
       and j.dispatch_state='EXPIRED' and j.dispatch_claimed_at is null) then 'VOID'
    else state end where decision_id=new.decision_id and consumer=a.id::text and state='RESERVED';
 end if;
 return new;
end$$;
create trigger ai_personal_daily_limit after insert or update of state on public.ai_execution_reservations
 for each row execute function hashibot_private.ai_entry_slot();

-- Enforce the room limit only after canonical audience, paid receipt and content checks.
-- Delivered conditional parents keep their same-room confirmations after midnight.
alter function public.ai_opportunity_publication_truth(text,text) rename to ai_opportunity_truth_before_daily;
revoke all on function public.ai_opportunity_truth_before_daily(text,text) from public,anon,authenticated,service_role;
create function public.ai_opportunity_publication_truth(p_event_id text,p_destination text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,hashibot_private as $$
declare r jsonb;opp uuid;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 r:=public.ai_opportunity_truth_before_daily(p_event_id,p_destination);
 if r->>'allowed' is distinct from 'true' or p_destination='free' or r#>>'{event,type}' not in('WATCH','ACTIVE') then return r;end if;
 opp:=(r#>>'{plan,id}')::uuid;
 if r#>>'{event,type}'='ACTIVE' and exists(
  select 1 from ai_opportunity_events e join canonical_lifecycle_events c on c.event_key='ai-opportunity:'||e.id
  join signal_publication_work w on w.entity_id=c.id and w.destination=p_destination
  join canonical_telegram_delivery_parts d on d.publication_work_id=w.id
  join telegram_audience_configuration room on room.audience=upper(w.destination) and room.chat_id=d.telegram_chat_id
  where e.opportunity_id=opp and e.event_type='WATCH' and d.state='DELIVERED' and d.telegram_message_id is not null)
 then return r;end if;
 if not ai_take_slot(p_destination,opp,null,false) then return jsonb_build_object('allowed',false,'reason','AI_VIP_DAILY_LIMIT');end if;
 return r;
end$$;
revoke all on function public.ai_opportunity_publication_truth(text,text) from public,anon,authenticated;
grant execute on function public.ai_opportunity_publication_truth(text,text) to service_role;

-- Watchlists only narrow owner policy. A public instrument never proves account eligibility.
create function hashibot_private.ai_market_allowed(a public.connected_execution_accounts,m text,s text)
returns boolean language plpgsql stable set search_path=pg_catalog,public,hashibot_private as $$
declare pref ai_bybit_preferences;
begin
 if lower(a.provider)<>'bybit' or a.account_mode<>'PERSONAL' then return a.policy_overrides#>>'{ai_execution,market}'=m;end if;
 select * into pref from ai_bybit_preferences where account_id=a.id and customer_id=a.customer_id;
 if pref.symbols is not null and not(s=any(pref.symbols)) then return false;end if;
 if m='crypto' then return coalesce(pref.watchlist,'CRYPTO') in('CRYPTO','ALL');end if;
 return coalesce(pref.watchlist,'CRYPTO') in('FOREX_GOLD','ALL') and m='forex' and s in('XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT')
 and exists(select 1 from ai_bybit_permissions p where p.account_id=a.id and p.customer_id=a.customer_id and p.instance_id=a.execution_instance_id
  and p.environment=a.environment and p.symbol=s and p.valid_until>clock_timestamp());
end$$;
-- Reuse the ledger's account/credential/phase baseline verification. A bad
-- connection can remove only its own demand, never another customer's.
create function hashibot_private.ai_baseline_ready(a public.connected_execution_accounts) returns boolean
 language plpgsql stable set search_path=pg_catalog,public as $$
begin
 if lower(a.provider)<>'bybit' then return true;end if;
 if not exists(select 1 from risk_acknowledgements k where k.customer_id=a.customer_id and k.execution_account_id=a.id) then return false;end if;
 perform public.ai_native_ledger_scope(a.id,a.customer_id);
 return true;
exception when others then return false;
end$$;
revoke all on function hashibot_private.ai_baseline_ready(public.connected_execution_accounts) from public,anon,authenticated,service_role;
create function hashibot_private.ai_remaining(a public.connected_execution_accounts) returns boolean language sql stable
set search_path=pg_catalog,public,hashibot_private as $$
 select a.monitor_enabled and ai_baseline_ready(a) and a.last_synchronized_at<=clock_timestamp()
 and not exists(select 1 from ai_execution_reservations where execution_account_id=a.id and state='UNCERTAIN')
 and (select coalesce(sum(position_slots),0) from ai_execution_reservations where execution_account_id=a.id and state<>'RELEASED')
 < least(coalesce((a.policy_overrides#>>'{policy_configuration,maxConcurrentPositions}')::int,1),
          (a.policy_overrides#>>'{base_policy,max_open_positions_total}')::int)
 and (a.account_mode<>'PERSONAL' or ai_slots(a.id::text,ai_day())<3 or (ai_slots(a.id::text,ai_day())=3 and ai_bonus_ready(a)))
 and exists(select 1 from execution_entitlement_bindings b join phase_h_entitlements h on h.id=b.entitlement_id and h.customer_id=b.customer_id
  where b.execution_account_id=a.id and b.customer_id=a.customer_id and b.state='ACTIVE' and h.state in('ACTIVE','TRIAL','GRACE')
  and h.source<>'NOT_CONFIGURED' and (h.valid_until is null or h.valid_until>clock_timestamp()))
$$;
revoke all on function hashibot_private.ai_market_allowed(public.connected_execution_accounts,text,text),
 hashibot_private.ai_remaining(public.connected_execution_accounts),hashibot_private.ai_day_net(public.connected_execution_accounts),
 hashibot_private.ai_bonus_ready(public.connected_execution_accounts,text),hashibot_private.ai_day(),hashibot_private.ai_slots(text,date),
 hashibot_private.ai_take_slot(text,uuid,text,boolean),hashibot_private.ai_entry_slot() from public,anon,authenticated,service_role;

create or replace function pg_temp.patch_original(fn regprocedure,needle text,replacement text) returns void
language plpgsql as $$
declare def text:=pg_get_functiondef(fn);
begin
 if position(needle in def)=0 then raise exception 'BYBIT_PATCH_MISSING: % %',fn,needle;end if;
 execute replace(def,needle,replacement);
end$$;
select pg_temp.patch_original('public.ai_consumer_profile_demand(boolean)',
 'if p_shadow then','if p_shadow and not g.bybit_first then');
select pg_temp.patch_original('public.ai_consumer_profile_demand(boolean)',
 $s$d.audience in('VIP_CRYPTO','VIP_FOREX_GOLD','FREE')$s$,
 $s$d.audience in('VIP_CRYPTO','VIP_FOREX_GOLD') and hashibot_private.ai_slots(lower(d.audience),hashibot_private.ai_day())<5$s$);
select pg_temp.patch_original('public.ai_consumer_profile_demand(boolean)',
 $s$r.market=a.policy_overrides#>>'{ai_execution,market}'$s$,
 $s$hashibot_private.ai_market_allowed(a,r.market,r.symbol) and hashibot_private.ai_remaining(a)
  and (not g.bybit_first or (lower(a.provider)='bybit' and a.policy_overrides#>>'{ai_execution,market}'='crypto'))$s$);
select pg_temp.patch_original('public.ai_consumer_profile_demand(boolean)',
 $s$ai_account_standard_profile_id(a.account_mode,a.policy_overrides#>>'{ai_execution,market}')$s$,
 $s$ai_account_standard_profile_id(a.account_mode,r.market)$s$);
select pg_temp.patch_original('public.ai_account_entry_current_before_profiles(uuid,uuid)',
 $s$a.policy_overrides#>>'{ai_execution,market}'=o.plan->>'market'$s$,
 $s$hashibot_private.ai_market_allowed(a,o.plan->>'market',o.plan->>'symbol')$s$);
select pg_temp.patch_original('public.ai_account_entry_current(uuid,uuid)',
 $s$ai_account_standard_profile_id(a.account_mode,a.policy_overrides#>>'{ai_execution,market}')$s$,
 $s$ai_account_standard_profile_id(a.account_mode,o.plan->>'market')$s$);
select pg_temp.patch_original('hashibot_private.assert_ai_consumer_profile_commit(jsonb,jsonb)',
 $s$ai_account_standard_profile_id(a.account_mode,a.policy_overrides#>>'{ai_execution,market}')$s$,
 $s$ai_account_standard_profile_id(a.account_mode,p_evidence#>>'{ai_opportunity,plan,market}')$s$);
select pg_temp.patch_original('public.ai_account_price_projection(jsonb)',
 $s$when p->>'market'='crypto' then 'USDT'$s$,
 $s$when p->>'market'='crypto' or p#>>'{source,instrumentType}'='USDT_PERPETUAL' then 'USDT'$s$);

-- Recheck the precise requested scopes inside the same transaction that reserves
-- model spend. A full or disabled room must not fund discovery for a dormant user.
create function hashibot_private.ai_paid_demand_guard() returns trigger language plpgsql security definer
set search_path=pg_catalog,public,hashibot_private as $$
declare r ai_opportunity_runs;d jsonb;
begin
 if new.operation<>'ai_opportunity_generation' then return new;end if;
 select * into strict r from ai_opportunity_runs where input_hash=substr(new.request_key,length('ai-opportunity:')+1) and status='PENDING';
 d:=public.ai_consumer_profile_demand(r.mode='SHADOW');
 if not exists(select 1 from jsonb_array_elements(d->'scopes') x join jsonb_array_elements(r.input->'consumerScopes') y
  on x->>'profileId'=y->>'profileId' where exists(select 1 from jsonb_array_elements_text(y->'symbols')s where x->'symbols' ? s))
 then raise exception 'AI_NO_ENABLED_CONSUMERS';end if;
 return new;
end$$;
revoke all on function hashibot_private.ai_paid_demand_guard() from public,anon,authenticated,service_role;
create trigger ai_paid_demand_guard before insert on public.ai_generation_requests for each row execute function hashibot_private.ai_paid_demand_guard();

-- Optional volatility wake-up. Requires a fresh 5m move of at least two
-- observed ATRs. Existing deduplication, daily counts and cost caps still run.
select pg_temp.patch_original('public.begin_ai_opportunity_generation_before_profiles(text,text,jsonb,text,integer,text)',
 $s$t-p.min_interval_seconds*interval '1 second'$s$,
 $s$t-(case when p.bybit_first and p.event_cooldown_seconds is not null and exists(
   select 1 from jsonb_array_elements(p_input->'observations') ob where ob->>'frame'='5m'
    and ob->>'source'='BYBIT_LINEAR_KLINES' and (ob#>>'{facts,atr14}')::numeric>0
    and abs((ob#>>'{facts,lastClose}')::numeric-(ob#>>'{facts,previousClose}')::numeric)>=2*(ob#>>'{facts,atr14}')::numeric)
 then least(p.event_cooldown_seconds,p.min_interval_seconds) else p.min_interval_seconds end)*interval '1 second'$s$);
