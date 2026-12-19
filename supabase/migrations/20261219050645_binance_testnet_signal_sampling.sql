-- Bind every sampling approval to one provider, sandbox, owner and connection.
-- Existing approvals were exclusively Bybit demo. No Binance account is opted in.
begin;
alter table hashibot_private.ai_demo_signal_mirrors
 add column approved_provider text not null default 'bybit',
 add column approved_environment text not null default 'demo',
 add constraint approved_sampling_sandbox check (
   (approved_provider='bybit' and approved_environment='demo') or
   (approved_provider='binance' and approved_environment='testnet')
 );

CREATE OR REPLACE FUNCTION hashibot_private.ai_demo_signal_mirror_scope(a public.connected_execution_accounts)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object('schema','ai-demo-signal-mirror/v1','mode','SAMPLE_ALL_PUBLISHED',
  'accountId',a.id,'customerId',a.customer_id,'provider',upper(m.approved_provider),'environment',upper(m.approved_environment),
  'providerAccountIdentity',a.provider_account_identity,'accountPolicyVersion',a.policy_version,
  'aiSourceVersion',(a.policy_overrides#>>'{ai_execution,version}')::integer,
  'approvedBy',m.approved_by,'approvedAt',m.approved_at,'reference',m.reference)
 from hashibot_private.ai_demo_signal_mirrors m
 join public.hashibot_profiles p on p.id=m.customer_id and p.role='admin'
 where m.execution_account_id=a.id and m.customer_id=a.customer_id and m.enabled
  and m.provider_account_identity=a.provider_account_identity and m.immutable_identity=a.immutable_identity
  and m.execution_instance_id=a.execution_instance_id and m.approved_by=a.customer_id and m.approved_at<=clock_timestamp()
  and ((lower(a.provider)='bybit' and a.environment='demo') or (lower(a.provider)='binance' and a.environment='testnet')) and m.approved_provider=lower(a.provider) and m.approved_environment=a.environment and a.account_mode='PERSONAL'
  and a.launch_archived_at is null and a.enabled and a.monitor_enabled and a.credentials_verified_at is not null
  and a.policy_overrides#>>'{ai_execution,source}'='AI_ONLY' and a.policy_overrides#>>'{ai_execution,enabled}'='true'
$function$;

CREATE OR REPLACE FUNCTION public.configure_ai_demo_signal_mirror(p_actor uuid, p_account uuid, p_enabled boolean, p_expected_ai_version integer, p_reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.connected_execution_accounts;begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from public.hashibot_profiles where id=p_actor and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 select * into a from public.connected_execution_accounts where id=p_account and customer_id=p_actor for update;
 if not found or ((lower(a.provider)='bybit' and a.environment='demo') or (lower(a.provider)='binance' and a.environment='testnet')) is distinct from true or a.account_mode is distinct from 'PERSONAL'
  or a.launch_archived_at is not null or a.credentials_verified_at is null or a.execution_instance_id is null
  or nullif(a.immutable_identity,'') is null or nullif(a.provider_account_identity,'') is null
  then raise exception 'AI_DEMO_SIGNAL_MIRROR_SCOPE_REQUIRED';end if;
 if p_enabled is null or (a.policy_overrides#>>'{ai_execution,version}')::integer is distinct from p_expected_ai_version then raise exception 'AI_ACCOUNT_POLICY_VERSION_CONFLICT';end if;
 if p_reference is null or length(trim(p_reference)) not between 6 and 500 then raise exception 'AI_DEMO_SIGNAL_MIRROR_REFERENCE_REQUIRED';end if;
 if lower(a.provider)='binance' and not p_enabled and not exists(
  select 1 from hashibot_private.ai_demo_signal_mirrors m where m.execution_account_id=a.id and m.approved_provider='binance'
  and m.approved_environment='testnet' and m.execution_instance_id=a.execution_instance_id and m.immutable_identity=a.immutable_identity
  and m.provider_account_identity=a.provider_account_identity and m.approved_by=p_actor)
 then raise exception 'AI_DEMO_SIGNAL_MIRROR_SCOPE_REQUIRED';end if;
 insert into hashibot_private.ai_demo_signal_mirrors values(a.id,a.customer_id,a.provider_account_identity,a.immutable_identity,a.execution_instance_id,p_actor,clock_timestamp(),trim(p_reference),p_enabled,lower(a.provider),a.environment)
 on conflict(execution_account_id) do update set customer_id=excluded.customer_id,provider_account_identity=excluded.provider_account_identity,
  immutable_identity=excluded.immutable_identity,execution_instance_id=excluded.execution_instance_id,approved_by=excluded.approved_by,
  approved_at=excluded.approved_at,reference=excluded.reference,enabled=excluded.enabled,
  approved_provider=excluded.approved_provider,approved_environment=excluded.approved_environment;
 insert into public.phase_o_audit(actor_id,event_type,entity_type,entity_id,safe_metadata)
 values(p_actor,'AI_DEMO_SIGNAL_MIRROR_CONFIGURED','EXECUTION_ACCOUNT',a.id::text,jsonb_build_object('enabled',p_enabled,'reference',trim(p_reference),'provider',a.provider,'environment',a.environment,'mode','SAMPLE_ALL_PUBLISHED','normal_portfolio_performance',false));
 return jsonb_build_object('enabled',p_enabled,'scope',hashibot_private.ai_demo_signal_mirror_scope(a));
end$function$;

CREATE OR REPLACE FUNCTION public.admin_ai_demo_signal_mirror_status(p_actor uuid, p_account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.connected_execution_accounts;s jsonb;begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from public.hashibot_profiles where id=p_actor and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 select * into a from public.connected_execution_accounts where id=p_account;
 if not found then raise exception 'ACCOUNT_OWNERSHIP_REQUIRED';end if;
 s:=hashibot_private.ai_demo_signal_mirror_scope(a);
 return jsonb_build_object('eligible',a.customer_id=p_actor and ((lower(a.provider)='bybit' and a.environment='demo') or (lower(a.provider)='binance' and a.environment='testnet')) and a.account_mode='PERSONAL' and a.launch_archived_at is null,
  'configured',exists(select 1 from hashibot_private.ai_demo_signal_mirrors m where m.execution_account_id=a.id and m.approved_provider=lower(a.provider) and m.approved_environment=a.environment and m.enabled),
  'enabled',s is not null,'entriesRunning',s is not null and a.execution_enabled and a.runtime_control in('START','RESUME'),
  'mode','SAMPLE_ALL_PUBLISHED','normalPortfolioPerformance',false,'tracks',jsonb_build_object(
   'scalp',(select scalp_enabled from public.ai_opportunity_program where id=1),'intraday',(select intraday_enabled from public.ai_opportunity_program where id=1),'swing',(select swing_enabled from public.ai_opportunity_program where id=1)));
end$function$;

CREATE OR REPLACE FUNCTION hashibot_private.ai_demo_signal_plan_allowed(a public.connected_execution_accounts, o public.ai_opportunity_plans)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select hashibot_private.ai_demo_signal_mirror_scope(a) is not null
  and (lower(a.provider)='bybit' or (
   o.plan->>'market'='crypto' and o.plan->>'symbol'=o.plan->>'sourceSymbol'
   and o.plan->>'sourceSymbol' ~ '^[A-Z0-9]{2,20}USDT$'
   and o.created_at >= (hashibot_private.ai_demo_signal_mirror_scope(a)->>'approvedAt')::timestamptz
   and hashibot_private.ai_plan_source_use(o.id)='{"kind":"COMMERCIAL"}'::jsonb))
  and o.plan#>>'{source,source}'='BYBIT_LINEAR_KLINES' and o.plan#>>'{source,provider}'='BYBIT'
  and o.plan#>>'{source,instrumentType}'='USDT_PERPETUAL' and o.plan#>>'{decision,schema}'='bybit-decision/v1'
  and hashibot_private.forex_weekend_entry_allowed(o.plan->>'market',clock_timestamp(),o.plan->>'symbol')
  and hashibot_private.ai_standard_profile_plan_matches(o.plan,case o.plan->>'market' when 'crypto' then 'SIGNAL_CRYPTO' else 'SIGNAL_FOREX' end)
  and exists(select 1 from public.ai_opportunity_events e join public.canonical_lifecycle_events c on c.event_key='ai-opportunity:'||e.id
   where e.opportunity_id=o.id and e.plan_hash=o.plan_hash and e.event_type='ACTIVE')
  and (o.plan->>'origin'='STRATEGY_GPT' or not(select strategy_gpt_enabled from public.ai_opportunity_program where id=1))
$function$;

CREATE OR REPLACE FUNCTION public.ai_account_entry_current_before_profiles(p_account uuid, p_signal uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select exists(select 1 from connected_execution_accounts a join ai_execution_signals s on s.id=p_signal
 join ai_opportunity_plans o on o.id=s.opportunity_id and o.plan_hash=s.plan_hash
 join ai_opportunity_program g on g.id=1
 join ai_opportunity_roster r on r.market=o.plan->>'market' and r.symbol=o.plan->>'symbol' and r.source_symbol=o.plan->>'sourceSymbol'
 where a.id=p_account and a.policy_overrides#>>'{ai_execution,schema}'='ai-execution-account/v1'
 and a.policy_overrides#>>'{ai_execution,source}'='AI_ONLY' and a.policy_overrides#>>'{ai_execution,enabled}'='true' and not(a.policy_overrides?'ai_objective_stop')
 and hashibot_private.ai_market_allowed(a,o.plan->>'market',o.plan->>'symbol')
 and (a.policy_overrides#>>'{ai_execution,asset_selection,mode}'='INHERIT_SHARED'
 or (a.policy_overrides#>>'{ai_execution,asset_selection,mode}'='ALLOWLIST' and a.policy_overrides#>'{ai_execution,asset_selection,symbols}' @> jsonb_build_array(jsonb_build_object('market',o.plan->>'market','symbol',o.plan->>'symbol'))))
 and r.enabled and g.mode='PUBLISH' and g.version=o.policy_version
 and g.approved_by is not null and g.approved_at is not null and g.approved_at<=clock_timestamp() and g.valid_until>clock_timestamp()
 and o.plan->>'market'=any(g.enabled_markets) and o.plan->>'timeframe'=any(g.frames)
 and ((o.plan->>'track'='SCALP' and g.scalp_enabled) or (o.plan->>'track'='INTRADAY' and g.intraday_enabled) or (o.plan->>'track'='SWING' and g.swing_enabled and a.account_mode='PERSONAL' and (lower(a.provider)='bybit' or (lower(a.provider)='binance' and a.environment='testnet' and hashibot_private.ai_demo_signal_mirror_scope(a) is not null))))
 and (not o.plan?'decision' or (o.plan#>>'{decision,rankExpiresAt}')::timestamptz>clock_timestamp())
 and hashibot_private.ai_opportunity_source_entry_allowed(a,o)
 and o.mode='PUBLISH' and o.status='ACTIVE' and o.state->>'status'='ACTIVE'
 and o.state->>'planHash'=s.plan_hash and o.plan#>>'{provenance,planHash}'=s.plan_hash
 and o.state->>'entryObservedAt' is not null and (o.state->>'entryObservedAt')::timestamptz between clock_timestamp()-interval '90 seconds' and clock_timestamp()
 and (o.state->>'confirmedAt')::timestamptz <= (o.state->>'entryObservedAt')::timestamptz
 and (o.state->>'entryObservedAt')::timestamptz <= (o.state->>'confirmedAt')::timestamptz+(case when o.plan->>'origin'='STRATEGY_GPT'
  and hashibot_private.ai_demo_signal_mirror_scope(a) is not null
  then interval '5 minutes' else interval '90 seconds' end)
 and s.expires_at>clock_timestamp() and s.signal->>'status'='active'
 and s.signal->>'source'='ai_origin' and s.strategy_plan#>>'{provenance,ai_origin,planHash}'=s.plan_hash)
$function$;

CREATE OR REPLACE FUNCTION hashibot_private.assert_ai_demo_sampling_commit(p_evidence jsonb, p_decision jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
  or p_evidence#>>'{context,environment}' is distinct from (s->>'environment')
  or (s->>'provider'='BINANCE' and p_evidence#>>'{context,provider}' is distinct from 'BINANCE')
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
end$function$;

-- An independent Binance market receipt is required at commit and claim.
create function hashibot_private.ai_binance_testnet_reserve(p jsonb,c jsonb,t timestamptz) returns numeric
language plpgsql stable set search_path='' as $$
declare f jsonb:=c->'binanceFunding';at_time timestamptz;next_at timestamptz;ending timestamptz;
 rate numeric;cap numeric;seconds integer;begin
 if p->>'market' is distinct from 'crypto' or p#>>'{source,provider}' is distinct from 'BYBIT'
  or p#>>'{source,source}' is distinct from 'BYBIT_LINEAR_KLINES'
  or p#>>'{source,instrumentType}' is distinct from 'USDT_PERPETUAL'
  or f->>'schema' is distinct from 'binance-testnet-funding/v1' or f->>'symbol' is distinct from p->>'sourceSymbol'
  or jsonb_typeof(f->'observedAt') is distinct from 'string' or jsonb_typeof(f->'nextFundingAt') is distinct from 'string'
  or exists(select 1 from jsonb_each(jsonb_build_object('rate',f->'rate','bars',p->'maxHoldBars','cap',p#>'{decision,maxFundingBps}')) v
   where jsonb_typeof(v.value) is distinct from 'number' or v.value::text in('NaN','Infinity','-Infinity'))
 then raise exception 'AI_BINANCE_FUNDING_UNAVAILABLE';end if;
 at_time:=(f->>'observedAt')::timestamptz;next_at:=(f->>'nextFundingAt')::timestamptz;
 rate:=abs((f->>'rate')::numeric);cap:=(p#>>'{decision,maxFundingBps}')::numeric;
 seconds:=(p->>'maxHoldBars')::integer*(case p->>'timeframe' when '5m' then 300 when '15m' then 900 when '1h' then 3600 end);
 if t is null or not isfinite(t) or not isfinite(at_time) or not isfinite(next_at) or at_time>t or at_time<t-interval '30 seconds'
  or next_at<=t or next_at>at_time+interval '24 hours' or seconds is null or seconds not between 1 and 259200
  or cap not between 0 and 30 or rate>=1 then raise exception 'AI_BINANCE_FUNDING_UNAVAILABLE';end if;
 ending:=t+make_interval(secs=>seconds);
 if ending<next_at then return 0;end if;
 if (1+floor(extract(epoch from ending-next_at)/3600))*rate*10000>cap+1e-9 then raise exception 'AI_BINANCE_FUNDING_CEILING_EXCEEDED';end if;
 return cap;
end$$;
revoke all on function hashibot_private.ai_binance_testnet_reserve(jsonb,jsonb,timestamptz) from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION hashibot_private.assert_ai_native_funding_commit(p_evidence jsonb, p_decision jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare source_plan jsonb:=p_evidence#>'{ai_opportunity,plan}';native_cost jsonb:=p_evidence#>'{ai_evidence,cost}';quote jsonb:=p_evidence#>'{ai_evidence,quote}';
 capital jsonb:=p_decision#>'{aiAdmission,capital}';position_plan jsonb:=p_decision#>'{executionIntent,positionPlan}';funding numeric;venue text:=lower(p_evidence#>>'{account,provider}');required_cost numeric;qty numeric;begin
 if source_plan->>'origin' is distinct from 'STRATEGY_GPT' or source_plan#>>'{decision,schema}' is distinct from 'bybit-decision/v1' then return;end if;
 if venue='binance' then
  if p_evidence#>>'{account,environment}' is distinct from 'testnet'
   or p_evidence#>>'{ai_demo_signal_mirror,provider}' is distinct from 'BINANCE'
   or p_evidence#>>'{ai_demo_signal_mirror,environment}' is distinct from 'TESTNET'
   or p_evidence->'ai_demo_signal_source_current' is distinct from 'true'::jsonb
   or p_evidence#>>'{contract,symbol}' is distinct from source_plan->>'sourceSymbol'
   or p_decision#>'{aiAdmission,demoSignalSampling}' is distinct from p_evidence->'ai_demo_signal_mirror'
   then raise exception 'AI_BINANCE_MIRROR_REQUIRED';end if;
  funding:=hashibot_private.ai_binance_testnet_reserve(source_plan,native_cost,clock_timestamp());
 elsif venue='bybit' then
  funding:=hashibot_private.ai_bybit_native_funding_reserve(source_plan,native_cost,clock_timestamp());
 else raise exception 'AI_BYBIT_NATIVE_FUNDING_REQUIRED';end if;
 if p_evidence#>>'{contract,kind}' is distinct from 'CRYPTO'
  or p_evidence#>>'{contract,account_currency}' is distinct from 'USDT' or p_evidence#>>'{contract,quote_currency}' is distinct from 'USDT'
  or (p_evidence#>>'{contract,contract_multiplier}')::numeric is distinct from 1
  or (p_evidence#>>'{contract,quote_to_account_conversion}')::numeric is distinct from 1
  or quote->>'identity' is distinct from upper(venue)||':'||(p_evidence#>>'{account,environment}')||':'||(source_plan->>'sourceSymbol')||':USDT_PERPETUAL'
  or quote->>'instrumentType' is distinct from 'USDT_PERPETUAL' or quote->>'priceBasis' is distinct from 'BID_ASK' or quote->>'quoteCurrency' is distinct from 'USDT'
  or quote->>'observedAt' is distinct from native_cost->>'observedAt'
  or native_cost->>'source' is distinct from 'SIGNED_ACCOUNT_FEE_AND_NATIVE_BID_ASK'
  or exists(select 1 from jsonb_each(jsonb_build_object('ask',quote->'ask','nativeCost',native_cost->'costPerQuantity','capitalCost',capital->'costPerQuantity',
   'quantity',position_plan->'quantity','costReserve',position_plan->'cost_reserve_amount','risk',position_plan->'expected_risk_amount',
   'entry',position_plan->'entry_price','stop',position_plan->'stop_loss')) v
   where jsonb_typeof(v.value) is distinct from 'number' or v.value::text in('NaN','Infinity','-Infinity'))
 then raise exception 'AI_BYBIT_NATIVE_FUNDING_REQUIRED';end if;
 qty:=(position_plan->>'quantity')::numeric;
 required_cost:=(native_cost->>'costPerQuantity')::numeric+(quote->>'ask')::numeric*funding/10000;
 if qty<=0 or (quote->>'ask')::numeric<=0 or (native_cost->>'costPerQuantity')::numeric<0
  or (capital->>'costPerQuantity')::numeric+0.00000001<required_cost
  or (position_plan->>'cost_reserve_amount')::numeric+0.00000001<qty*required_cost
  or (position_plan->>'expected_risk_amount')::numeric+0.00000001<qty*(abs((position_plan->>'entry_price')::numeric-(position_plan->>'stop_loss')::numeric)+required_cost)
 then raise exception 'AI_BYBIT_NATIVE_FUNDING_RESERVE_CHANGED';end if;
end$function$;

-- The existing minute worker only observes the specific approved testnet
-- connection. Disabling sampling stops entries but preserves management
-- for the same connection while account monitoring remains switched on.
create function public.binance_sampling_monitor_accounts() returns table(customer_id uuid,account_id text,execution_account_id uuid,execution_instance_id uuid)
language sql stable security definer set search_path='' as $$
 select a.customer_id,a.account_id::text,a.id,a.execution_instance_id from public.connected_execution_accounts a
 join hashibot_private.ai_demo_signal_mirrors m on m.execution_account_id=a.id and m.customer_id=a.customer_id
  and m.approved_by=a.customer_id and m.approved_at<=clock_timestamp()
  and m.approved_provider='binance' and m.approved_environment='testnet'
  and m.execution_instance_id=a.execution_instance_id and m.immutable_identity=a.immutable_identity
  and m.provider_account_identity=a.provider_account_identity
 join public.hashibot_profiles p on p.id=a.customer_id and p.role='admin'
 where auth.role()='service_role' and a.provider='binance' and a.environment='testnet' and a.account_mode='PERSONAL'
  and a.monitor_enabled and a.enabled and a.launch_archived_at is null and a.credentials_verified_at is not null
  and nullif(trim(a.account_id::text),'') is not null
  and not exists(select 1 from public.connected_execution_accounts b where b.customer_id=a.customer_id and b.account_id=a.account_id
    and b.provider=a.provider and b.id<>a.id and b.launch_archived_at is null)
$$;
revoke all on function public.binance_sampling_monitor_accounts() from public,anon,authenticated;
grant execute on function public.binance_sampling_monitor_accounts() to service_role;

commit;
