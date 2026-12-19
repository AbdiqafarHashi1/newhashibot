-- Explicit owner DEMO sampling: source plans, stops, provider costs, native
-- margin, duplicate protection and identity remain authoritative. Normal
-- portfolio/day/cadence selection is excluded only for this private approval.
begin;
create table hashibot_private.ai_demo_signal_mirrors(
 execution_account_id uuid primary key references public.connected_execution_accounts(id),
 customer_id uuid not null references auth.users(id),
 provider_account_identity text not null, immutable_identity text not null,
 execution_instance_id uuid not null, approved_by uuid not null references auth.users(id),
 approved_at timestamptz not null, reference text not null, enabled boolean not null default true,
 check(approved_by=customer_id),check(length(reference) between 6 and 500)
);
alter table hashibot_private.ai_demo_signal_mirrors enable row level security;
revoke all on hashibot_private.ai_demo_signal_mirrors from public,anon,authenticated,service_role;

create function hashibot_private.ai_demo_signal_mirror_scope(a public.connected_execution_accounts) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('schema','ai-demo-signal-mirror/v1','mode','SAMPLE_ALL_PUBLISHED',
  'accountId',a.id,'customerId',a.customer_id,'provider','BYBIT','environment','DEMO',
  'providerAccountIdentity',a.provider_account_identity,'accountPolicyVersion',a.policy_version,
  'aiSourceVersion',(a.policy_overrides#>>'{ai_execution,version}')::integer,
  'approvedBy',m.approved_by,'approvedAt',m.approved_at,'reference',m.reference)
 from hashibot_private.ai_demo_signal_mirrors m
 join public.hashibot_profiles p on p.id=m.customer_id and p.role='admin'
 where m.execution_account_id=a.id and m.customer_id=a.customer_id and m.enabled
  and m.provider_account_identity=a.provider_account_identity and m.immutable_identity=a.immutable_identity
  and m.execution_instance_id=a.execution_instance_id and m.approved_by=a.customer_id and m.approved_at<=clock_timestamp()
  and lower(a.provider)='bybit' and a.environment='demo' and a.account_mode='PERSONAL'
  and a.launch_archived_at is null and a.enabled and a.monitor_enabled and a.credentials_verified_at is not null
  and a.policy_overrides#>>'{ai_execution,source}'='AI_ONLY' and a.policy_overrides#>>'{ai_execution,enabled}'='true'
$$;

create function public.configure_ai_demo_signal_mirror(p_actor uuid,p_account uuid,p_enabled boolean,p_expected_ai_version integer,p_reference text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a public.connected_execution_accounts;begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from public.hashibot_profiles where id=p_actor and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 select * into a from public.connected_execution_accounts where id=p_account and customer_id=p_actor for update;
 if not found or lower(a.provider) is distinct from 'bybit' or a.environment is distinct from 'demo' or a.account_mode is distinct from 'PERSONAL'
  or a.launch_archived_at is not null or a.credentials_verified_at is null or a.execution_instance_id is null
  or nullif(a.immutable_identity,'') is null or nullif(a.provider_account_identity,'') is null
  then raise exception 'AI_DEMO_SIGNAL_MIRROR_SCOPE_REQUIRED';end if;
 if p_enabled is null or (a.policy_overrides#>>'{ai_execution,version}')::integer is distinct from p_expected_ai_version then raise exception 'AI_ACCOUNT_POLICY_VERSION_CONFLICT';end if;
 if p_reference is null or length(trim(p_reference)) not between 6 and 500 then raise exception 'AI_DEMO_SIGNAL_MIRROR_REFERENCE_REQUIRED';end if;
 insert into hashibot_private.ai_demo_signal_mirrors values(a.id,a.customer_id,a.provider_account_identity,a.immutable_identity,a.execution_instance_id,p_actor,clock_timestamp(),trim(p_reference),p_enabled)
 on conflict(execution_account_id) do update set customer_id=excluded.customer_id,provider_account_identity=excluded.provider_account_identity,
  immutable_identity=excluded.immutable_identity,execution_instance_id=excluded.execution_instance_id,approved_by=excluded.approved_by,
  approved_at=excluded.approved_at,reference=excluded.reference,enabled=excluded.enabled;
 insert into public.phase_o_audit(actor_id,event_type,entity_type,entity_id,safe_metadata)
 values(p_actor,'AI_DEMO_SIGNAL_MIRROR_CONFIGURED','EXECUTION_ACCOUNT',a.id::text,jsonb_build_object('enabled',p_enabled,'reference',trim(p_reference),'environment','demo','mode','SAMPLE_ALL_PUBLISHED','normal_portfolio_performance',false));
 return jsonb_build_object('enabled',p_enabled,'scope',hashibot_private.ai_demo_signal_mirror_scope(a));
end$$;
revoke all on function public.configure_ai_demo_signal_mirror(uuid,uuid,boolean,integer,text) from public,anon,authenticated;
grant execute on function public.configure_ai_demo_signal_mirror(uuid,uuid,boolean,integer,text) to service_role;

create function public.admin_ai_demo_signal_mirror_status(p_actor uuid,p_account uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare a public.connected_execution_accounts;s jsonb;begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from public.hashibot_profiles where id=p_actor and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 select * into a from public.connected_execution_accounts where id=p_account;
 if not found then raise exception 'ACCOUNT_OWNERSHIP_REQUIRED';end if;
 s:=hashibot_private.ai_demo_signal_mirror_scope(a);
 return jsonb_build_object('eligible',a.customer_id=p_actor and lower(a.provider)='bybit' and a.environment='demo' and a.account_mode='PERSONAL' and a.launch_archived_at is null,
  'configured',exists(select 1 from hashibot_private.ai_demo_signal_mirrors m where m.execution_account_id=a.id and m.enabled),
  'enabled',s is not null,'entriesRunning',s is not null and a.execution_enabled and a.runtime_control in('START','RESUME'),
  'mode','SAMPLE_ALL_PUBLISHED','normalPortfolioPerformance',false,'tracks',jsonb_build_object(
   'scalp',(select scalp_enabled from public.ai_opportunity_program where id=1),'intraday',(select intraday_enabled from public.ai_opportunity_program where id=1),'swing',(select swing_enabled from public.ai_opportunity_program where id=1)));
end$$;
revoke all on function public.admin_ai_demo_signal_mirror_status(uuid,uuid) from public,anon,authenticated;
grant execute on function public.admin_ai_demo_signal_mirror_status(uuid,uuid) to service_role;

create function hashibot_private.ai_demo_signal_plan_allowed(a public.connected_execution_accounts,o public.ai_opportunity_plans) returns boolean
language sql stable set search_path='' as $$
 select hashibot_private.ai_demo_signal_mirror_scope(a) is not null
  and o.plan#>>'{source,source}'='BYBIT_LINEAR_KLINES' and o.plan#>>'{source,provider}'='BYBIT'
  and o.plan#>>'{source,instrumentType}'='USDT_PERPETUAL' and o.plan#>>'{decision,schema}'='bybit-decision/v1'
  and hashibot_private.forex_weekend_entry_allowed(o.plan->>'market',clock_timestamp(),o.plan->>'symbol')
  and hashibot_private.ai_standard_profile_plan_matches(o.plan,case o.plan->>'market' when 'crypto' then 'SIGNAL_CRYPTO' else 'SIGNAL_FOREX' end)
  and exists(select 1 from public.ai_opportunity_events e join public.canonical_lifecycle_events c on c.event_key='ai-opportunity:'||e.id
   where e.opportunity_id=o.id and e.plan_hash=o.plan_hash and e.event_type='ACTIVE')
  and (o.plan->>'origin'='STRATEGY_GPT' or not(select strategy_gpt_enabled from public.ai_opportunity_program where id=1))
$$;

create function pg_temp.patch_demo_mirror(fn regprocedure,needle text,replacement text) returns void language plpgsql as $$
declare definition text:=pg_get_functiondef(fn);begin
 if position(needle in definition)=0 then raise exception 'AI_DEMO_MIRROR_PATCH_MISSING:% %',fn,needle;end if;
 execute replace(definition,needle,replacement);
end$$;

alter function public.ai_account_entry_current(uuid,uuid) rename to ai_account_entry_current_before_demo_mirror;
revoke all on function public.ai_account_entry_current_before_demo_mirror(uuid,uuid) from public,anon,authenticated,service_role;
create function public.ai_account_entry_current(p_account uuid,p_signal uuid) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare a public.connected_execution_accounts;o public.ai_opportunity_plans;begin
 select * into a from public.connected_execution_accounts where id=p_account;
 select * into o from public.ai_opportunity_plans where id=p_signal;
 if hashibot_private.forex_weekend_entry_allowed(o.plan->>'market',clock_timestamp(),o.plan->>'symbol') is distinct from true then return false;end if;
 if hashibot_private.ai_demo_signal_mirror_scope(a) is not null then
  return hashibot_private.ai_demo_signal_plan_allowed(a,o) and public.ai_account_entry_current_before_profiles(p_account,p_signal);
 end if;
 return public.ai_account_entry_current_before_demo_mirror(p_account,p_signal);
end$$;
revoke all on function public.ai_account_entry_current(uuid,uuid) from public,anon,authenticated;
grant execute on function public.ai_account_entry_current(uuid,uuid) to service_role;

-- A Strategy+GPT quote may qualify up to five minutes after its completed
-- source candle. This is separate from the immutable publication deadline:
-- the admitted quote is still at most 90 seconds old and the projected entry
-- expires at the earlier of quote+90 seconds and the source plan's expiry.
-- Only the private native demo mirror uses the strategy qualification window.
select pg_temp.patch_demo_mirror('public.ai_account_entry_current_before_profiles(uuid,uuid)',
 $s$(o.state->>'confirmedAt')::timestamptz+interval '90 seconds'$s$,
 $s$(o.state->>'confirmedAt')::timestamptz+(case when o.plan->>'origin'='STRATEGY_GPT'
  and hashibot_private.ai_demo_signal_mirror_scope(a) is not null
  then interval '5 minutes' else interval '90 seconds' end)$s$);

create or replace function public.project_ai_opportunity_for_execution(p_opportunity_id uuid,p_plan_hash text) returns integer
language plpgsql security definer set search_path='' as $$
declare o public.ai_opportunity_plans;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into o from public.ai_opportunity_plans where id=p_opportunity_id and plan_hash=p_plan_hash;
 if o.plan->>'origin'='STRATEGY_GPT' then
  if not exists(select 1 from public.connected_execution_accounts a where a.execution_enabled and a.runtime_control in('START','RESUME')
   and hashibot_private.ai_demo_signal_plan_allowed(a,o)) then return 0;end if;
  return public.project_ai_opportunity_for_execution_before_profiles(p_opportunity_id,p_plan_hash);
 end if;
 return public.project_ai_opportunity_for_execution_before_strategy_gpt(p_opportunity_id,p_plan_hash);
end$$;

select pg_temp.patch_demo_mirror('public.load_ai_execution_authorization_input(uuid,uuid,uuid)',
 $s$return result||jsonb_build_object('evidence_hash'$s$,
 $s$result:=result||jsonb_build_object('ai_demo_signal_mirror',hashibot_private.ai_demo_signal_mirror_scope(a),
  'ai_demo_signal_source_current',hashibot_private.ai_demo_signal_plan_allowed(a,(select o from public.ai_opportunity_plans o where o.id=p_signal_id)));
 return result||jsonb_build_object('evidence_hash'$s$);

select pg_temp.patch_demo_mirror('hashibot_private.assert_ai_consumer_profile_commit(jsonb,jsonb)',
 $s$profile_id:=hashibot_private.ai_account_standard_profile_id(a.account_mode,p_evidence#>>'{ai_opportunity,plan,market}');$s$,
 $s$profile_id:=case when hashibot_private.ai_demo_signal_mirror_scope(a) is not null then
  case p_evidence#>>'{ai_opportunity,plan,market}' when 'crypto' then 'SIGNAL_CRYPTO' else 'SIGNAL_FOREX' end
  else hashibot_private.ai_account_standard_profile_id(a.account_mode,p_evidence#>>'{ai_opportunity,plan,market}') end;$s$);
select pg_temp.patch_demo_mirror('hashibot_private.assert_ai_demo_account_profiles_commit(jsonb,jsonb)',
 $s$or (budget->>'portfolioRiskRemainingAmount')::numeric>greatest(0,least(eligible*.05,(p->>'hardPortfolioRiskAmount')::numeric)-reserved)+.00000001$s$,
 $s$or (hashibot_private.ai_demo_signal_mirror_scope(a) is null and (budget->>'portfolioRiskRemainingAmount')::numeric>greatest(0,least(eligible*.05,(p->>'hardPortfolioRiskAmount')::numeric)-reserved)+.00000001)$s$);
select pg_temp.patch_demo_mirror('hashibot_private.assert_ai_demo_account_profiles_commit(jsonb,jsonb)',
 $s$or (budget->>'dailyRiskRemainingAmount')::numeric>greatest(0,least(eligible*.06,(p->>'hardDailyLossAmount')::numeric)-reserved-daily_used)+.00000001$s$,
 $s$or (hashibot_private.ai_demo_signal_mirror_scope(a) is null and (budget->>'dailyRiskRemainingAmount')::numeric>greatest(0,least(eligible*.06,(p->>'hardDailyLossAmount')::numeric)-reserved-daily_used)+.00000001)$s$);
select pg_temp.patch_demo_mirror('hashibot_private.assert_ai_demo_account_profiles_commit(jsonb,jsonb)',
 $s$if a.policy_overrides#>>'{ai_execution,quality_profile}'='A_PLUS_V1' then$s$,
 $s$if a.policy_overrides#>>'{ai_execution,quality_profile}'='A_PLUS_V1' and hashibot_private.ai_demo_signal_mirror_scope(a) is null then$s$);

-- Keep native position/reservation reconciliation and same-symbol checks. The
-- sampling capacity is one additional whole setup, not a portfolio target.
select pg_temp.patch_demo_mirror('public.ai_execution_capacity_state(jsonb,text,text)',
 $s$return jsonb_build_object('schema','ai-execution-capacity/v1'$s$,
 $s$if hashibot_private.ai_demo_signal_mirror_scope(a) is not null then
  cap:=open_count+reserved_count+requested;base_max:=cap;preset_max:=cap;configured_max:=cap;
  open_limit:=(c#>>'{exposure,total_open_risk_pct}')::numeric+reserved_risk/balance_value*100+(a.policy_overrides#>>'{ai_execution,personal_capital,riskPerTradePct}')::numeric+1;
  corr_limit:=open_limit;
 end if;
 return jsonb_build_object('schema','ai-execution-capacity/v1'$s$);

-- Correlation classifications are portfolio policy, not provider capability.
-- The exact native symbol/stop/margin checks remain in admission and dispatch.
select pg_temp.patch_demo_mirror('public.ai_execution_capacity_state(jsonb,text,text)',
 $s$and 'UNCLASSIFIED'=any(factors) then raise exception$s$,
 $s$and 'UNCLASSIFIED'=any(factors) and hashibot_private.ai_demo_signal_mirror_scope(a) is null then raise exception$s$);
select pg_temp.patch_demo_mirror('public.ai_execution_capacity_state(jsonb,text,text)',
 $s$if 'UNCLASSIFIED'=any(factors) then raise exception$s$,
 $s$if 'UNCLASSIFIED'=any(factors) and hashibot_private.ai_demo_signal_mirror_scope(a) is null then raise exception$s$);

-- Reuse the full cashflow/principal reconciliation with the same raw evidence,
-- returning its eligible cash value instead of its ordinary position tier.
do $$declare definition text:=pg_get_functiondef('public.ai_personal_capacity_limit(jsonb,jsonb)'::regprocedure);begin
 if position('return least(owner_max,supported,tier)::integer;' in definition)=0 then raise exception 'AI_DEMO_CAPITAL_VALIDATOR_MISSING';end if;
 definition:=replace(definition,'public.ai_personal_capacity_limit','hashibot_private.ai_demo_eligible_capital');
 definition:=replace(definition,'RETURNS integer','RETURNS numeric');
 definition:=replace(definition,'return least(owner_max,supported,tier)::integer;','return eligible;');
 execute definition;
end$$;

create function hashibot_private.assert_ai_demo_sampling_commit(p_evidence jsonb,p_decision jsonb) returns void
language plpgsql set search_path='' as $$
declare a public.connected_execution_accounts;s jsonb;b jsonb:=p_decision#>'{aiAdmission,personalCapital,budget}';
 capital jsonb:=p_decision#>'{aiAdmission,capital}';eligible numeric;available_margin numeric;begin
 select * into a from public.connected_execution_accounts where id=(p_evidence#>>'{account,id}')::uuid;
 s:=hashibot_private.ai_demo_signal_mirror_scope(a);
 if s is null then
  if p_decision#>'{aiAdmission,demoSignalSampling}' is not null then raise exception 'AI_DEMO_SIGNAL_MIRROR_SCOPE_REQUIRED';end if;
  return;
 end if;
 if p_evidence->'ai_demo_signal_mirror' is distinct from s or p_decision#>'{aiAdmission,demoSignalSampling}' is distinct from s
  or p_evidence->'ai_demo_signal_source_current' is distinct from 'true'::jsonb
  or p_evidence#>>'{context,environment}' is distinct from 'DEMO'
  then raise exception 'AI_DEMO_SIGNAL_MIRROR_SCOPE_REQUIRED';end if;
 eligible:=hashibot_private.ai_demo_eligible_capital(a.policy_overrides#>'{ai_execution,personal_capital}',p_evidence#>'{ai_evidence,personalCapital}');
 available_margin:=(p_evidence#>>'{context,free_margin}')::numeric-(p_decision#>>'{aiAdmission,capacity,reservedMarginAmount}')::numeric;
 if b is null or capital is null or exists(select 1 from jsonb_each(jsonb_build_object(
  'eligible',b->'eligibleCapitalAmount','risk',b->'newEntryRiskAmount','margin',capital->'maximumMarginAmount','leverage',capital->'maximumLeverage')) v
  where jsonb_typeof(v.value) is distinct from 'number' or v.value::text in('NaN','Infinity','-Infinity'))
  then raise exception 'AI_DEMO_SAMPLING_NATIVE_CAPITAL_CHANGED';end if;
 if (b->>'eligibleCapitalAmount')::numeric is distinct from eligible
  or (b->>'newEntryRiskAmount')::numeric>least(eligible*(a.policy_overrides#>>'{ai_execution,personal_capital,riskPerTradePct}')::numeric/100,(a.policy_overrides#>>'{ai_execution,personal_capital,hardPerTradeRiskAmount}')::numeric)+.00000001
  or (capital->>'maximumMarginAmount')::numeric>available_margin+.00000001
  or (capital->>'maximumLeverage')::numeric>(a.policy_overrides#>>'{ai_execution,personal_capital,maximumCryptoLeverage}')::numeric
  or available_margin<=0 then raise exception 'AI_DEMO_SAMPLING_NATIVE_CAPITAL_CHANGED';end if;
end$$;
select pg_temp.patch_demo_mirror('public.assert_ai_execution_commit(jsonb,jsonb,jsonb)',
 $s$perform public.assert_ai_execution_lineage(p_evidence);$s$,
 $s$perform public.assert_ai_execution_lineage(p_evidence);perform hashibot_private.assert_ai_demo_sampling_commit(p_evidence,p_decision);$s$);

select pg_temp.patch_demo_mirror('hashibot_private.ai_entry_slot()',
 $s$if a.account_mode<>'PERSONAL' then return new;end if;$s$,
 $s$if a.account_mode<>'PERSONAL' or hashibot_private.ai_demo_signal_mirror_scope(a) is not null then return new;end if;$s$);
-- This demo consumes published signals, so it must not purchase an independent
-- GPT account stream which could create different trades or unnecessary calls.
select pg_temp.patch_demo_mirror('public.ai_consumer_profile_demand_before_private_source(boolean)',
 $s$hashibot_private.ai_market_allowed(a,r.market,r.symbol) and hashibot_private.ai_remaining(a)$s$,
 $s$hashibot_private.ai_market_allowed(a,r.market,r.symbol) and hashibot_private.ai_remaining(a)
  and hashibot_private.ai_demo_signal_mirror_scope(a) is null$s$);

select pg_temp.patch_demo_mirror('public.ai_consumer_profile_demand(boolean)',
 $s$if found and (p_shadow or ai_remaining(a)) then$s$,
 $s$if found and hashibot_private.ai_demo_signal_mirror_scope(a) is null and (p_shadow or ai_remaining(a)) then$s$);

revoke all on function hashibot_private.ai_demo_signal_mirror_scope(public.connected_execution_accounts),
 hashibot_private.ai_demo_signal_plan_allowed(public.connected_execution_accounts,public.ai_opportunity_plans),
 hashibot_private.ai_demo_eligible_capital(jsonb,jsonb),hashibot_private.assert_ai_demo_sampling_commit(jsonb,jsonb)
 from public,anon,authenticated,service_role;
commit;
