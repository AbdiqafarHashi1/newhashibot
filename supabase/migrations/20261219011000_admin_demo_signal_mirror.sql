-- Exact-owner Bybit DEMO subscriber sampling. No account is enabled here.
-- Live/customer/Prop policy, immutable source plans and native protections remain unchanged.
create table hashibot_private.admin_demo_signal_mirrors(
 account_id uuid primary key references public.connected_execution_accounts(id),
 customer_id uuid not null,execution_instance_id uuid not null,credential_ref text not null,
 provider_account_identity text not null,account_policy_version text not null,
 approval_id uuid not null default gen_random_uuid(),version integer not null default 1,
 approved_by uuid not null,approved_from timestamptz not null,valid_until timestamptz not null,
 enabled boolean not null,reason text not null,check(valid_until>approved_from)
);
alter table hashibot_private.admin_demo_signal_mirrors enable row level security;
revoke all on hashibot_private.admin_demo_signal_mirrors from public,anon,authenticated,service_role;

create function hashibot_private.admin_demo_mirror_receipt(a public.connected_execution_accounts) returns jsonb
language sql stable security definer set search_path=pg_catalog,public,hashibot_private as $$
 select jsonb_build_object('schema','admin-demo-signal-mirror/v1','approvalId',m.approval_id,'version',m.version,'enabled',true,
 'accountId',a.id,'customerId',a.customer_id,'executionInstanceId',a.execution_instance_id,'providerAccountIdentity',a.provider_account_identity,
 'provider','BYBIT','environment','DEMO','accountMode','PERSONAL','accountPolicyVersion',a.policy_version,
 'approvedBy',m.approved_by,'approvedFrom',m.approved_from,'validUntil',m.valid_until,'source','SUBSCRIBER_SIGNALS','discretionaryLimits','BYPASS_FOR_DEMO_SAMPLING')
 from admin_demo_signal_mirrors m where m.account_id=a.id and m.customer_id=a.customer_id and m.approved_by=a.customer_id
 and m.execution_instance_id=a.execution_instance_id and m.credential_ref=a.credential_ref::text
 and m.provider_account_identity=a.provider_account_identity and m.account_policy_version=a.policy_version
 and lower(a.provider)='bybit' and lower(a.environment)='demo' and a.account_mode='PERSONAL'
 and m.enabled and m.approved_from<=clock_timestamp() and m.valid_until>clock_timestamp()
 and exists(select 1 from public.hashibot_profiles p where p.id=m.approved_by and p.role='admin')
$$;
revoke all on function hashibot_private.admin_demo_mirror_receipt(public.connected_execution_accounts) from public,anon,authenticated,service_role;

create function public.admin_set_demo_signal_mirror(p_actor uuid,p_account uuid,p_expected_instance uuid,p_expected_source_version integer,p_enabled boolean,p_valid_until timestamptz,p_reference text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,hashibot_private as $$
declare a connected_execution_accounts;m admin_demo_signal_mirrors;begin
 if (auth.role() is distinct from 'service_role' and auth.uid() is distinct from p_actor)
 or not exists(select 1 from hashibot_profiles where id=p_actor and role='admin') then raise exception 'ADMIN_OWNER_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account and customer_id=p_actor for update;
 if not found or lower(a.provider)<>'bybit' or lower(a.environment)<>'demo' or a.account_mode<>'PERSONAL'
 or a.execution_instance_id is distinct from p_expected_instance or (a.policy_overrides#>>'{ai_execution,version}')::integer is distinct from p_expected_source_version
 or a.policy_overrides#>>'{ai_execution,enabled}' is distinct from 'true' or a.credential_ref is null or nullif(a.provider_account_identity,'') is null
 or p_enabled is null or p_valid_until is null or p_valid_until<=clock_timestamp() or p_valid_until>clock_timestamp()+interval '31 days'
 or p_reference is null or length(btrim(p_reference)) not between 12 and 1000 then raise exception 'CURRENT_OWNER_BYBIT_DEMO_SCOPE_REQUIRED';end if;
 insert into admin_demo_signal_mirrors(account_id,customer_id,execution_instance_id,credential_ref,provider_account_identity,account_policy_version,approved_by,approved_from,valid_until,enabled,reason)
 values(a.id,a.customer_id,a.execution_instance_id,a.credential_ref::text,a.provider_account_identity,a.policy_version,p_actor,clock_timestamp(),p_valid_until,p_enabled,p_reference)
 on conflict(account_id) do update set customer_id=excluded.customer_id,execution_instance_id=excluded.execution_instance_id,credential_ref=excluded.credential_ref,
 provider_account_identity=excluded.provider_account_identity,account_policy_version=excluded.account_policy_version,approval_id=gen_random_uuid(),version=admin_demo_signal_mirrors.version+1,
 approved_by=excluded.approved_by,approved_from=excluded.approved_from,valid_until=excluded.valid_until,enabled=excluded.enabled,reason=excluded.reason returning * into m;
 insert into phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata)
 values(a.customer_id,a.id,p_actor,'ADMIN_DEMO_SUBSCRIBER_MIRROR_SAVED',jsonb_build_object('approvalId',m.approval_id,'version',m.version,'enabled',m.enabled,
 'futureSignalsOnly',true,'source','SUBSCRIBER_SIGNALS','discretionaryLimits','BYPASS_FOR_DEMO_SAMPLING','providerBackoffPreserved',true,'nativeProtectionPreserved',true,'reference',p_reference));
 return jsonb_build_object('enabled',p_enabled,'accountId',a.id,'approvalId',m.approval_id,'receipt',hashibot_private.admin_demo_mirror_receipt(a));
end$$;
revoke all on function public.admin_set_demo_signal_mirror(uuid,uuid,uuid,integer,boolean,timestamptz,text) from public,anon;
grant execute on function public.admin_set_demo_signal_mirror(uuid,uuid,uuid,integer,boolean,timestamptz,text) to authenticated,service_role;

create function hashibot_private.demo_mirror_source_admitted(o public.ai_opportunity_plans) returns boolean
language sql stable security definer set search_path=pg_catalog,public,hashibot_private as $$
 select exists(select 1 from ai_daily_admissions d where d.opportunity=o.id and d.state<>'VOID'
 and d.consumer=case o.plan->>'market' when 'crypto' then 'vip_crypto' else 'vip_forex_gold' end)
$$;
revoke all on function hashibot_private.demo_mirror_source_admitted(public.ai_opportunity_plans) from public,anon,authenticated,service_role;

-- An opted-in mirror consumes public plans. It does not also fund a duplicate
-- PERSONAL AI-only discovery stream for the same account.
create function pg_temp.patch_demo_mirror(fn regprocedure,needle text,replacement text) returns void language plpgsql as $$
declare def text:=pg_get_functiondef(fn);begin
 if position(needle in def)=0 then raise exception 'DEMO_MIRROR_PATCH_MISSING: % %',fn,needle;end if;
 execute replace(def,needle,replacement);
end$$;
select pg_temp.patch_demo_mirror('hashibot_private.ai_remaining(public.connected_execution_accounts)',
 'select a.monitor_enabled','select hashibot_private.admin_demo_mirror_receipt(a) is null and a.monitor_enabled');
select pg_temp.patch_demo_mirror('hashibot_private.ai_entry_slot()',
 $s$if a.account_mode<>'PERSONAL' then return new;end if;$s$,
 $s$if a.account_mode<>'PERSONAL' or hashibot_private.admin_demo_mirror_receipt(a) is not null then return new;end if;$s$);

alter function public.ai_account_entry_current(uuid,uuid) rename to ai_account_entry_current_before_demo_mirror;
revoke all on function public.ai_account_entry_current_before_demo_mirror(uuid,uuid) from public,anon,authenticated,service_role;
create function public.ai_account_entry_current(p_account uuid,p_signal uuid) returns boolean
language plpgsql stable security definer set search_path=pg_catalog,public,hashibot_private as $$
declare a connected_execution_accounts;s ai_execution_signals;o ai_opportunity_plans;g ai_opportunity_program;m jsonb;begin
 select * into a from connected_execution_accounts where id=p_account;
 select * into s from ai_execution_signals where id=p_signal;
 select * into o from ai_opportunity_plans where id=s.opportunity_id and plan_hash=s.plan_hash;
 if not found or not public.forex_market_entry_allowed(o.plan->>'market',clock_timestamp()) then return false;end if;
 m:=hashibot_private.admin_demo_mirror_receipt(a);
 if m is null then
  if o.plan->>'origin'='STRATEGY_GPT' then return false;end if;
  return public.ai_account_entry_current_before_demo_mirror(p_account,p_signal);
 end if;
 select * into g from ai_opportunity_program where id=1;
 return coalesce(a.enabled and a.execution_enabled and a.runtime_control in('START','RESUME') and a.monitor_enabled
 and a.policy_overrides#>>'{ai_execution,enabled}'='true' and a.policy_overrides#>>'{ai_execution,source}'='AI_ONLY'
 and g.mode='PUBLISH' and g.version=o.policy_version and g.approved_by is not null and g.approved_at<=clock_timestamp() and g.valid_until>clock_timestamp()
 and g.source_use='{"kind":"COMMERCIAL"}'::jsonb and o.plan->>'market'=any(g.enabled_markets) and o.plan->>'timeframe'=any(g.frames)
 and ((o.plan->>'track'='SCALP' and g.scalp_enabled) or (o.plan->>'track'='INTRADAY' and g.intraday_enabled) or (o.plan->>'track'='SWING' and g.swing_enabled))
 and o.mode='PUBLISH' and o.status='ACTIVE' and o.state->>'status'='ACTIVE' and o.state->>'holdReason' is null
 and coalesce((o.state->>'tp1Reached')::boolean,false)=false and o.state->>'planHash'=s.plan_hash and o.plan#>>'{provenance,planHash}'=s.plan_hash
 and (case o.plan->>'origin' when 'STRATEGY_GPT' then o.plan#>>'{collaboration,candidateCreatedAt}' else o.plan#>>'{provenance,generatedAt}' end)::timestamptz>=(m->>'approvedFrom')::timestamptz
 and (o.state->>'entryObservedAt')::timestamptz between greatest((m->>'approvedFrom')::timestamptz,clock_timestamp()-(case o.plan->>'origin' when 'STRATEGY_GPT' then interval '5 minutes' else interval '90 seconds' end)) and clock_timestamp()
 and (o.state->>'confirmedAt')::timestamptz<=(o.state->>'entryObservedAt')::timestamptz
 and (o.plan->>'expiresAt')::timestamptz>clock_timestamp() and (o.plan#>>'{decision,rankExpiresAt}')::timestamptz>clock_timestamp()
 and s.expires_at>clock_timestamp() and s.signal->>'status'='active'
 and s.signal->>'source'=case o.plan->>'origin' when 'STRATEGY_GPT' then 'strategy_gpt' else 'ai_origin' end
 and o.plan#>>'{source,source}'='BYBIT_LINEAR_KLINES' and o.plan#>>'{source,provider}'='BYBIT' and o.plan#>>'{source,instrumentType}'='USDT_PERPETUAL'
 and exists(select 1 from ai_opportunity_roster r where r.enabled and r.market=o.plan->>'market' and r.symbol=o.plan->>'symbol' and r.source_symbol=o.plan->>'sourceSymbol')
 and (a.policy_overrides#>>'{ai_execution,asset_selection,mode}'='INHERIT_SHARED' or a.policy_overrides#>'{ai_execution,asset_selection,symbols}' @> jsonb_build_array(jsonb_build_object('market',o.plan->>'market','symbol',o.plan->>'symbol')))
 and exists(select 1 from ai_bybit_preferences p where p.account_id=a.id and p.customer_id=a.customer_id and p.watchlist in('ALL',case o.plan->>'market' when 'crypto' then 'CRYPTO' else 'FOREX_GOLD' end) and (p.symbols is null or o.plan->>'symbol'=any(p.symbols)))
 and hashibot_private.demo_mirror_source_admitted(o)
 and hashibot_private.ai_standard_profile_plan_matches(o.plan,case o.plan->>'market' when 'crypto' then 'SIGNAL_CRYPTO' else 'SIGNAL_FOREX' end)
 and (o.plan->>'origin'<>'STRATEGY_GPT' or hashibot_private.strategy_gpt_plan_receipt_valid(o.plan,true)),false);
end$$;
revoke all on function public.ai_account_entry_current(uuid,uuid) from public,anon,authenticated;
grant execute on function public.ai_account_entry_current(uuid,uuid) to service_role;

-- Keep the complete original source plan and its true origin. ai_origin is the
-- legacy envelope key consumed by the existing protected-order manager.
select pg_temp.patch_demo_mirror('public.project_ai_opportunity_for_execution_before_profiles(uuid,text)',
 $s$'source','ai_origin'$s$,$s$'source',case p->>'origin' when 'STRATEGY_GPT' then 'strategy_gpt' else 'ai_origin' end$s$);
select pg_temp.patch_demo_mirror('public.project_ai_opportunity_for_execution_before_profiles(uuid,text)',
 $s$'strategy_id','ai.origin.'||(p->>'market')$s$,$s$'strategy_id',case p->>'origin' when 'STRATEGY_GPT' then 'strategy.gpt.'||(p->>'setupFamily') else 'ai.origin.'||(p->>'market') end$s$);
select pg_temp.patch_demo_mirror('public.project_ai_opportunity_for_execution_before_profiles(uuid,text)',
 $s$expiry:=least(created+interval '90 seconds',(p->>'expiresAt')::timestamptz);$s$,
 $s$expiry:=least(created+(case p->>'origin' when 'STRATEGY_GPT' then interval '5 minutes' else interval '90 seconds' end),(p->>'expiresAt')::timestamptz);$s$);
create or replace function public.project_ai_opportunity_for_execution(p_opportunity_id uuid,p_plan_hash text) returns integer
language plpgsql security definer set search_path=pg_catalog,public,hashibot_private as $$
declare o ai_opportunity_plans;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into o from ai_opportunity_plans where id=p_opportunity_id and plan_hash=p_plan_hash;
 if not found or not public.forex_market_entry_allowed(o.plan->>'market',clock_timestamp()) then return 0;end if;
 if o.plan->>'origin'='STRATEGY_GPT' then
  if hashibot_private.demo_mirror_source_admitted(o) is distinct from true or hashibot_private.strategy_gpt_plan_receipt_valid(o.plan,true) is distinct from true
   or not exists(select 1 from connected_execution_accounts a where hashibot_private.admin_demo_mirror_receipt(a) is not null)
  then return 0;end if;
  return public.project_ai_opportunity_for_execution_before_profiles(p_opportunity_id,p_plan_hash);
 end if;
 return public.project_ai_opportunity_for_execution_before_strategy_gpt(p_opportunity_id,p_plan_hash);
end$$;

alter function public.load_ai_execution_authorization_input(uuid,uuid,uuid) rename to load_ai_execution_authorization_input_before_demo_mirror;
revoke all on function public.load_ai_execution_authorization_input_before_demo_mirror(uuid,uuid,uuid) from public,anon,authenticated,service_role;
create function public.load_ai_execution_authorization_input(p_customer_id uuid,p_account_id uuid,p_signal_id uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,hashibot_private as $$
declare x jsonb;a connected_execution_accounts;o ai_opportunity_plans;m jsonb;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 x:=public.load_ai_execution_authorization_input_before_demo_mirror(p_customer_id,p_account_id,p_signal_id);
 select * into a from connected_execution_accounts where id=p_account_id and customer_id=p_customer_id;
 select * into o from ai_opportunity_plans where id=p_signal_id;
 m:=hashibot_private.admin_demo_mirror_receipt(a);
 x:=(x-'evidence_hash')||jsonb_build_object('admission',case o.plan->>'origin' when 'STRATEGY_GPT' then 'STRATEGY_GPT' else 'AI_ORIGIN' end,
 'admin_demo_mirror',m,'admin_demo_source_admitted',m is not null and hashibot_private.demo_mirror_source_admitted(o));
 return x||jsonb_build_object('evidence_hash',encode(sha256(convert_to(x::text,'UTF8')),'hex'));
end$$;
revoke all on function public.load_ai_execution_authorization_input(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.load_ai_execution_authorization_input(uuid,uuid,uuid) to service_role;

select pg_temp.patch_demo_mirror('public.assert_ai_execution_lineage(jsonb)',
 $s$p_evidence->>'admission' is distinct from 'AI_ORIGIN'$s$,
 $s$p_evidence->>'admission' is distinct from (case o.plan->>'origin' when 'STRATEGY_GPT' then 'STRATEGY_GPT' else 'AI_ORIGIN' end)$s$);
select pg_temp.patch_demo_mirror('public.commit_production_account_authorization(uuid,uuid,uuid,text,text,jsonb,jsonb)',
 $s$fresh->>'admission'='AI_ORIGIN'$s$,$s$fresh->>'admission' in('AI_ORIGIN','STRATEGY_GPT')$s$);
-- All new-entry modes obey the same market calendar, including legacy/manual
-- strategies. Existing protection and closing never call this admission gate.
select pg_temp.patch_demo_mirror('public.commit_production_account_authorization(uuid,uuid,uuid,text,text,jsonb,jsonb)',
 $s$perform assert_measured_execution_lineage(fresh);$s$,
 $s$if not public.forex_market_entry_allowed(case when coalesce(fresh#>>'{ai_opportunity,plan,market}',fresh#>>'{signal,market_type}') in('forex','metal')
  or fresh#>>'{strategy_plan,identity,asset_class}' in('FOREX','GOLD','METAL') then 'forex' else 'crypto' end,clock_timestamp()) then raise exception 'FOREX_WEEKEND_MARKET_CLOSED';end if;
 perform assert_measured_execution_lineage(fresh);$s$);

-- A service-derived exact approval replaces only the secondary account profile
-- ranking and trading-frequency/loss caps. Native cash/size/source/protection
-- evidence is still checked by the unchanged commit and adapter authorities.
create function hashibot_private.admin_demo_approved_capital(a public.connected_execution_accounts,x jsonb) returns numeric
language plpgsql stable security invoker set search_path=pg_catalog,public,hashibot_private as $$
declare p jsonb:=a.policy_overrides#>'{ai_execution,personal_capital}';c jsonb:=x#>'{ai_evidence,personalCapital}';s jsonb:=c->'snapshot';
 l jsonb:=c->'settledProfit';r jsonb:=s->'principalEvidence';scope jsonb:=c->'scope';retained numeric;principal numeric;growth numeric:=0;observed timestamptz;begin
 if p is null or c is null or c->'approval' is distinct from p or p->'scope' is distinct from scope or s->'scope' is distinct from scope
 or scope->>'accountId' is distinct from a.id::text or scope->>'customerId' is distinct from a.customer_id::text
 or scope->>'provider' is distinct from 'BYBIT' or scope->>'environment' is distinct from 'DEMO' or scope->>'accountType' is distinct from 'PERSONAL'
 or scope->>'accountPolicyVersion' is distinct from a.policy_version or nullif(s->>'snapshotId','') is null
 or exists(select 1 from jsonb_each(jsonb_build_object('principal',p->'approvedPrincipalAmount','baseline',p->'baselineCashBalanceAmount','fraction',p->'profitReinvestmentFraction',
  'maximum',p->'maximumTradingCapitalAmount','balance',s->'balance','equity',s->'equity','balanceCredit',s->'balanceCreditAmount','equityCredit',s->'equityCreditAmount'))v
  where jsonb_typeof(v.value) is distinct from 'number' or v.value::text in('NaN','Infinity','-Infinity'))
 then raise exception 'ADMIN_DEMO_APPROVED_CAPITAL_EVIDENCE_REQUIRED';end if;
 observed:=(s->>'observedAt')::timestamptz;
 if observed is null or observed>clock_timestamp() or observed<clock_timestamp()-interval '60 seconds' or p->>'approvedAt' is null or p->>'baselineAt' is null
 or (p->>'baselineAt')::timestamptz>(p->>'approvedAt')::timestamptz or (p->>'approvedAt')::timestamptz>observed
 or (s->>'balance')::numeric is distinct from (x#>>'{context,balance}')::numeric or (s->>'equity')::numeric is distinct from (x#>>'{context,equity}')::numeric
 or (p->>'approvedPrincipalAmount')::numeric<=0 or (p->>'approvedPrincipalAmount')::numeric>(p->>'baselineCashBalanceAmount')::numeric
 or (p->>'profitReinvestmentFraction')::numeric not between 0 and 1 or (p->>'maximumTradingCapitalAmount')::numeric<=0
 or (s->>'balanceCreditAmount')::numeric<0 or (s->>'equityCreditAmount')::numeric<0
 then raise exception 'ADMIN_DEMO_APPROVED_CAPITAL_EVIDENCE_REQUIRED';end if;
 if coalesce(l->'scope'=scope and l->>'baselineId'=p->>'baselineId' and (l->>'baselineAt')::timestamptz=(p->>'baselineAt')::timestamptz
 and (l->>'through')::timestamptz=observed and nullif(l->>'receiptId','') is not null
 and l->>'complete'='true' and l->>'cashflowsReconciled'='true' and l->>'feesIncluded'='true' and l->>'fundingAndSwapIncluded'='true',false)
 and not exists(select 1 from jsonb_each(jsonb_build_object('pnl',l->'netTradingPnlAmount','deposits',l->'depositsAmount','withdrawals',l->'withdrawalsAmount','adjustments',l->'nonTradingAdjustmentsAmount'))v
 where jsonb_typeof(v.value) is distinct from 'number' or v.value::text in('NaN','Infinity','-Infinity')) then
  if (l->>'depositsAmount')::numeric<0 or (l->>'withdrawalsAmount')::numeric<0
  or abs((p->>'baselineCashBalanceAmount')::numeric+(l->>'netTradingPnlAmount')::numeric+(l->>'depositsAmount')::numeric-(l->>'withdrawalsAmount')::numeric+(l->>'nonTradingAdjustmentsAmount')::numeric-((s->>'balance')::numeric-(s->>'balanceCreditAmount')::numeric))>.01
  then raise exception 'ADMIN_DEMO_APPROVED_CAPITAL_EVIDENCE_REQUIRED';end if;
  retained:=(l->>'netTradingPnlAmount')::numeric-(l->>'withdrawalsAmount')::numeric-greatest(0,-(l->>'nonTradingAdjustmentsAmount')::numeric);
  principal:=greatest(0,(p->>'approvedPrincipalAmount')::numeric+least(retained,0));growth:=greatest(0,retained)*(p->>'profitReinvestmentFraction')::numeric;
 elsif coalesce(r->'scope'=scope and r->>'baselineId'=p->>'baselineId' and (r->>'baselineAt')::timestamptz=(p->>'baselineAt')::timestamptz
 and r->>'snapshotId'=s->>'snapshotId' and (r->>'observedAt')::timestamptz=observed and r->>'cashflowsReconciled'='true' and nullif(r->>'evidenceId','') is not null
 and jsonb_typeof(r->'principalCapAmount')='number' and (r->>'principalCapAmount')::numeric between 0 and (p->>'approvedPrincipalAmount')::numeric,false) then
  principal:=(r->>'principalCapAmount')::numeric;
 else raise exception 'ADMIN_DEMO_APPROVED_CAPITAL_EVIDENCE_REQUIRED';end if;
 return greatest(0,floor(least(principal+growth,(s->>'balance')::numeric-(s->>'balanceCreditAmount')::numeric,(s->>'equity')::numeric-(s->>'equityCreditAmount')::numeric,(p->>'maximumTradingCapitalAmount')::numeric)*100)/100);
end$$;
revoke all on function hashibot_private.admin_demo_approved_capital(public.connected_execution_accounts,jsonb) from public,anon,authenticated,service_role;
create function hashibot_private.assert_demo_mirror_commit(p_evidence jsonb,p_decision jsonb) returns void
language plpgsql security invoker set search_path=pg_catalog,public,hashibot_private as $$
declare a connected_execution_accounts;m jsonb;pos jsonb:=p_decision#>'{executionIntent,positionPlan}';cap jsonb:=p_decision#>'{aiAdmission,capital}';risk_pct numeric;allocated numeric;begin
 select * into a from connected_execution_accounts where id=(p_evidence#>>'{account,id}')::uuid for update;
 m:=hashibot_private.admin_demo_mirror_receipt(a);
 if m is null or m is distinct from p_evidence->'admin_demo_mirror' or m is distinct from p_decision#>'{aiAdmission,demoMirror}'
 or p_evidence->>'admin_demo_source_admitted' is distinct from 'true' or p_evidence#>>'{context,environment}' is distinct from 'DEMO'
 or p_decision#>>'{aiAdmission,sourceOrigin}' is distinct from p_evidence#>>'{ai_opportunity,plan,origin}'
 then raise exception 'CURRENT_ADMIN_DEMO_MIRROR_APPROVAL_REQUIRED';end if;
 if exists(select 1 from jsonb_each(jsonb_build_object(
  'authorizedPct',p_decision->'authorizedRiskPct','risk',pos->'expected_risk_amount','margin',pos->'required_margin','leverage',pos->'leverage','quantity',pos->'quantity',
  'notional',pos->'expected_notional','costReserve',coalesce(pos->'cost_reserve_amount','0'::jsonb),
  'maximumRisk',cap->'maximumRiskAmount','maximumNotional',cap->'maximumNotionalAmount','maximumLeverage',cap->'maximumLeverage',
  'maximumMargin',cap->'maximumMarginAmount','reservedMargin',p_decision#>'{aiAdmission,capacity,reservedMarginAmount}',
  'balance',p_evidence#>'{context,balance}','equity',p_evidence#>'{context,equity}','freeMargin',p_evidence#>'{context,free_margin}',
  'baseRisk',a.policy_overrides#>'{base_policy,max_risk_per_trade_pct}','approvalRisk',a.policy_overrides#>'{ai_execution,personal_capital,riskPerTradePct}',
  'maximumCapital',a.policy_overrides#>'{ai_execution,personal_capital,maximumTradingCapitalAmount}','hardPerTrade',a.policy_overrides#>'{ai_execution,personal_capital,hardPerTradeRiskAmount}',
  'preference',p_evidence#>'{assignment,risk_preference}','baseLeverage',a.policy_overrides#>'{base_policy,max_leverage_allowed}',
  'contractLeverage',p_evidence#>'{contract,maximum_leverage}','approvalLeverage',a.policy_overrides#>'{ai_execution,personal_capital,maximumCryptoLeverage}')) v
  where jsonb_typeof(v.value) is distinct from 'number' or v.value::text in('NaN','Infinity','-Infinity'))
 then raise exception 'ADMIN_DEMO_FINITE_NATIVE_CAPITAL_REQUIRED';end if;
 allocated:=hashibot_private.admin_demo_approved_capital(a,p_evidence);
 risk_pct:=least((a.policy_overrides#>>'{base_policy,max_risk_per_trade_pct}')::numeric,(a.policy_overrides#>>'{ai_execution,personal_capital,riskPerTradePct}')::numeric,(p_evidence#>>'{assignment,risk_preference}')::numeric);
 if risk_pct is null or risk_pct<=0 or (p_decision->>'authorizedRiskPct')::numeric<=0 or (pos->>'expected_risk_amount')::numeric<=0
 or (pos->>'required_margin')::numeric<0 or (pos->>'leverage')::numeric<=0 or (pos->>'quantity')::numeric<=0 or (pos->>'expected_notional')::numeric<=0
 or coalesce((pos->>'cost_reserve_amount')::numeric,0)<0 or (cap->>'maximumMarginAmount')::numeric<=0 or (cap->>'maximumRiskAmount')::numeric<=0
 or (cap->>'maximumNotionalAmount')::numeric<=0 or (cap->>'maximumLeverage')::numeric<=0
 or (p_evidence#>>'{context,balance}')::numeric<=0 or (p_evidence#>>'{context,equity}')::numeric<=0
 or (a.policy_overrides#>>'{ai_execution,personal_capital,maximumTradingCapitalAmount}')::numeric<=0 or (a.policy_overrides#>>'{ai_execution,personal_capital,hardPerTradeRiskAmount}')::numeric<=0
 or (p_decision#>>'{aiAdmission,capacity,reservedMarginAmount}')::numeric<0
 or (p_decision->>'authorizedRiskPct')::numeric>risk_pct+.00000001
 or allocated<=0 or (cap->>'maximumRiskAmount')::numeric>least(allocated*risk_pct/100,(a.policy_overrides#>>'{ai_execution,personal_capital,hardPerTradeRiskAmount}')::numeric)+.00000001
 or (pos->>'expected_risk_amount')::numeric>(cap->>'maximumRiskAmount')::numeric+.00000001
 or (pos->>'expected_notional')::numeric>(cap->>'maximumNotionalAmount')::numeric+.00000001
 or (pos->>'required_margin')::numeric+coalesce((pos->>'cost_reserve_amount')::numeric,0)>(cap->>'maximumMarginAmount')::numeric+.00000001
 or (cap->>'maximumMarginAmount')::numeric>(p_evidence#>>'{context,free_margin}')::numeric-(p_decision#>>'{aiAdmission,capacity,reservedMarginAmount}')::numeric+.00000001
 or (cap->>'maximumLeverage')::numeric>least((a.policy_overrides#>>'{base_policy,max_leverage_allowed}')::numeric,(p_evidence#>>'{contract,maximum_leverage}')::numeric,(a.policy_overrides#>>'{ai_execution,personal_capital,maximumCryptoLeverage}')::numeric)
 or (pos->>'leverage')::numeric>(cap->>'maximumLeverage')::numeric
 then raise exception 'ADMIN_DEMO_NATIVE_RISK_OR_MARGIN_CHANGED';end if;
end$$;
revoke all on function hashibot_private.assert_demo_mirror_commit(jsonb,jsonb) from public,anon,authenticated;
grant execute on function hashibot_private.assert_demo_mirror_commit(jsonb,jsonb) to service_role;
select pg_temp.patch_demo_mirror('hashibot_private.assert_ai_demo_account_profiles_commit(jsonb,jsonb)',
 $s$if a.policy_overrides#>>'{ai_execution,risk_profile}'='DEMO_AGGRESSIVE_COMPOUND_V1' then$s$,
 $s$if hashibot_private.admin_demo_mirror_receipt(a) is not null then perform hashibot_private.assert_demo_mirror_commit(p_evidence,p_decision);return;end if;
 if a.policy_overrides#>>'{ai_execution,risk_profile}'='DEMO_AGGRESSIVE_COMPOUND_V1' then$s$);
select pg_temp.patch_demo_mirror('hashibot_private.assert_ai_consumer_profile_commit(jsonb,jsonb)',
 $s$profile_id:=hashibot_private.ai_account_standard_profile_id(a.account_mode,p_evidence#>>'{ai_opportunity,plan,market}');$s$,
 $s$profile_id:=case when hashibot_private.admin_demo_mirror_receipt(a) is not null then case p_evidence#>>'{ai_opportunity,plan,market}' when 'crypto' then 'SIGNAL_CRYPTO' else 'SIGNAL_FOREX' end else hashibot_private.ai_account_standard_profile_id(a.account_mode,p_evidence#>>'{ai_opportunity,plan,market}') end;$s$);
select pg_temp.patch_demo_mirror('hashibot_private.assert_ai_consumer_profile_commit(jsonb,jsonb)',
 $s$(p_decision#>>'{aiAdmission,objective,plannedNetRewardToRisk}')::numeric+0.0000000001<(c.entry_quality->>'minimumNetRewardR')::numeric$s$,
 $s$(case when hashibot_private.admin_demo_mirror_receipt(a) is not null then (p_decision#>>'{aiAdmission,objective,plannedNetRewardToRisk}')::numeric<=0 else (p_decision#>>'{aiAdmission,objective,plannedNetRewardToRisk}')::numeric+0.0000000001<(c.entry_quality->>'minimumNetRewardR')::numeric end)$s$);

select pg_temp.patch_demo_mirror('public.ai_execution_capacity_state(jsonb,text,text)',
 $s$if a.account_mode='PERSONAL' then$s$,$s$if a.account_mode='PERSONAL' and hashibot_private.admin_demo_mirror_receipt(a) is null then$s$);
select pg_temp.patch_demo_mirror('public.ai_execution_capacity_state(jsonb,text,text)',
 $s$open_count:=jsonb_array_length(c->'open_positions');$s$,
 $s$if hashibot_private.admin_demo_mirror_receipt(a) is not null then
  base_max:=1000000;preset_max:=1000000;configured_max:=1000000;cap:=1000000;symbol_max:=1;open_limit:=1000000;corr_limit:=1000000;
 end if;
 open_count:=jsonb_array_length(c->'open_positions');$s$);
select pg_temp.patch_demo_mirror('public.assert_ai_reserved_entry_capacity(uuid,text)',
 $s$select execution_plan into artifact from certified_runtime_artifacts$s$,
 $s$if d.decision_evidence#>'{aiAdmission,demoMirror}' is not null
  and d.decision_evidence#>'{aiAdmission,demoMirror}' is distinct from hashibot_private.admin_demo_mirror_receipt(a)
  then raise exception 'ADMIN_DEMO_MIRROR_APPROVAL_NO_LONGER_CURRENT';end if;
 select execution_plan into artifact from certified_runtime_artifacts$s$);
select pg_temp.patch_demo_mirror('public.assert_ai_reserved_entry_capacity(uuid,text)',
 $s$(x#>>'{signal,expires_at}')::timestamptz));$s$,
 $s$(x#>>'{signal,expires_at}')::timestamptz,(hashibot_private.admin_demo_mirror_receipt(a)->>'validUntil')::timestamptz));$s$);

-- Preserve the existing administrator authentication. Status exposes only the
-- effective on/off state and expiry; the private approval and credential binding
-- remain server-only and there is no additional editable bypass control.
select pg_temp.patch_demo_mirror('public.admin_original_status_before_private_source()',
 $s$a.policy_overrides?'ai_objective_stop' as locked,$s$,
 $s$jsonb_build_object('enabled',hashibot_private.admin_demo_mirror_receipt(a) is not null,'validUntil',hashibot_private.admin_demo_mirror_receipt(a)->>'validUntil') as "demoMirror",
      a.policy_overrides?'ai_objective_stop' as locked,$s$);

-- The regular loader still proves native evidence, finite entitlement, current
-- policy, per-symbol netting conflicts and reservation identity at every retry.
revoke all on function public.project_ai_opportunity_for_execution(uuid,text) from public,anon,authenticated;
grant execute on function public.project_ai_opportunity_for_execution(uuid,text) to service_role;
