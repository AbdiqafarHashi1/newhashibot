-- Physical native positions, including outstanding entry reservations, share the
-- same account lock as authorization. Existing management is not capacity gated.
alter table public.ai_execution_reservations
 add column canonical_symbol text,
 add column provider_symbol text,
 add column position_slots integer check(position_slots in(1,2)),
 add column management_kind text check(management_kind in('FULL_TARGET','TP1_THEN_RUNNER'));

create function public.ai_required_position_slots(p_provider text,p_kind text) returns integer
language plpgsql immutable set search_path=public,pg_temp as $$begin
 if p_provider is null or p_provider not in('BINANCE','BYBIT','MT5_PERSONAL','MT5_PROP') or p_kind is null or p_kind not in('FULL_TARGET','TP1_THEN_RUNNER') then raise exception 'AI_POSITION_CAPACITY_MANAGEMENT_REQUIRED';end if;
 return case when p_provider like 'MT5_%' and p_kind='TP1_THEN_RUNNER' then 2 else 1 end;
end$$;

-- The mapping is conservative shared currency/market risk, not a statistical
-- correlation coefficient. Canonical identity comes from the observed contract.
create function public.ai_capacity_exposure_factors(p_symbol text) returns text[]
language plpgsql immutable set search_path=public,pg_temp as $$
declare s text:=regexp_replace(upper(p_symbol),'[^A-Z0-9]','','g');a text;b text;currencies text[]:=array['USD','EUR','GBP','JPY','AUD','CAD','NZD','CHF','XAU','XAG'];begin
 if s like '%USDT' then return array['CRYPTO_MARKET','USD_QUOTE','CURRENCY_USD'];end if;
 a:=substring(s,1,3);b:=substring(s,4,3);
 if a=any(currencies) and b=any(currencies) then return case when a=b then array['CURRENCY_'||a] else array['CURRENCY_'||a,'CURRENCY_'||b] end;end if;
 return array['UNCLASSIFIED'];
end$$;

create function public.ai_position_limit_integer_guard() returns trigger language plpgsql set search_path=public,pg_temp as $$
declare v jsonb:=new.policy_overrides#>'{policy_configuration,maxConcurrentPositions}';n numeric;begin
 if v is not null then
  if jsonb_typeof(v) is distinct from 'number' then raise exception 'POLICY_BOUND_VIOLATION:maxConcurrentPositions';end if;
  n:=v::text::numeric;
  if n::text in('NaN','Infinity','-Infinity') or n<=0 or n<>trunc(n) then raise exception 'POLICY_BOUND_VIOLATION:maxConcurrentPositions';end if;
 end if;return new;
end$$;
create trigger ai_position_limit_integer_guard before insert or update of policy_overrides on public.connected_execution_accounts for each row execute function public.ai_position_limit_integer_guard();

-- Older reservations are annotated only from their actual immutable artifact.
-- If that proof is absent the nullable fields deliberately hold new entries.
update public.ai_execution_reservations r set canonical_symbol=p.execution_plan#>>'{routing,canonical_symbol}',provider_symbol=p.execution_plan#>>'{routing,provider_symbol}',
 management_kind=p.execution_plan#>>'{ai_management,kind}',position_slots=public.ai_required_position_slots(upper(a.provider),p.execution_plan#>>'{ai_management,kind}')
from public.certified_runtime_artifacts p,public.connected_execution_accounts a
where r.execution_account_id=a.id and r.customer_id=a.customer_id and p.account_id=a.id::text and p.execution_plan->>'execution_plan_id'=r.execution_plan_id
 and p.execution_plan#>>'{risk_decision,decision_id}'=r.decision_id and p.execution_plan#>>'{ai_management,kind}' in('FULL_TARGET','TP1_THEN_RUNNER')
 and nullif(p.execution_plan#>>'{routing,canonical_symbol}','') is not null and nullif(p.execution_plan#>>'{routing,provider_symbol}','') is not null;

create function public.ai_reservation_capacity_identity() returns trigger language plpgsql set search_path=public,pg_temp as $$
declare a connected_execution_accounts;p jsonb;required integer;begin
 if tg_op='UPDATE' then
  if (to_jsonb(new)-array['state','observed_evidence_id','updated_at']) is distinct from (to_jsonb(old)-array['state','observed_evidence_id','updated_at']) then raise exception 'AI_RESERVATION_CAPACITY_IMMUTABLE';end if;
  return new;
 end if;
 select * into a from connected_execution_accounts where id=new.execution_account_id and customer_id=new.customer_id for update;
 select execution_plan into strict p from certified_runtime_artifacts where account_id=a.id::text and execution_plan->>'execution_plan_id'=new.execution_plan_id and execution_plan#>>'{risk_decision,decision_id}'=new.decision_id;
 required:=public.ai_required_position_slots(upper(a.provider),p#>>'{ai_management,kind}');
 if p#>>'{ai_management,opportunityId}' is distinct from new.signal_id::text or p#>>'{routing,account_id}' is distinct from a.id::text
  or nullif(p#>>'{routing,canonical_symbol}','') is null or nullif(p#>>'{routing,provider_symbol}','') is null
  or (select count(*) from jsonb_array_elements(p->'orders') o where o->>'role' in('ENTRY','ENTRY_TP1','ENTRY_TP2') and (o->>'quantity')::numeric>0)<>required
 then raise exception 'AI_RESERVATION_CAPACITY_ARTIFACT_REQUIRED';end if;
 new.canonical_symbol:=p#>>'{routing,canonical_symbol}';new.provider_symbol:=p#>>'{routing,provider_symbol}';new.position_slots:=required;new.management_kind:=p#>>'{ai_management,kind}';
 return new;
end$$;
create trigger ai_reservation_capacity_identity before insert or update on public.ai_execution_reservations for each row execute function public.ai_reservation_capacity_identity();

-- Independent Personal tier calculation from the saved approval and the current
-- native capital evidence. A submitted receipt cannot inflate the capital tier.
create function public.ai_personal_capacity_limit(p_approval jsonb,p_native jsonb) returns integer
language plpgsql immutable set search_path=public,pg_temp as $$
declare s jsonb:=p_native->'snapshot';p jsonb:=p_native->'settledProfit';principal jsonb:=p_native#>'{snapshot,principalEvidence}';scope jsonb:=p_native->'scope';
 retained numeric;principal_amount numeric;reinvested numeric:=0;eligible numeric;usd numeric;owner_max numeric;supported numeric;tier integer;begin
 if p_approval is null or scope is null or p_approval->'scope' is distinct from scope or s->'scope' is distinct from scope
  or exists(select 1 from jsonb_each(jsonb_build_object('principal',p_approval->'approvedPrincipalAmount','maximum',p_approval->'maximumTradingCapitalAmount','reinvestment',p_approval->'profitReinvestmentFraction','ownerMax',p_approval->'maximumConcurrentPositions','supportedMax',s->'supportedMaximumPositions','balance',s->'balance','equity',s->'equity','balanceCredit',s->'balanceCreditAmount','equityCredit',s->'equityCreditAmount','rate',s->'accountToUsdRate')) j where jsonb_typeof(j.value) is distinct from 'number' or j.value::text in('NaN','Infinity','-Infinity'))
 then raise exception 'AI_PERSONAL_POSITION_CAPACITY_REQUIRED';end if;
 owner_max:=(p_approval->>'maximumConcurrentPositions')::numeric;supported:=(s->>'supportedMaximumPositions')::numeric;
 if owner_max<=0 or owner_max>20 or owner_max<>trunc(owner_max) or supported<=0 or supported>20 or supported<>trunc(supported)
  or (p_approval->>'profitReinvestmentFraction')::numeric not between 0 and 1 or (s->>'accountToUsdRate')::numeric<=0
  or (s->>'balanceCreditAmount')::numeric<0 or (s->>'equityCreditAmount')::numeric<0
  or nullif(s->>'conversionEvidenceId','') is null or (scope->>'accountCurrency'='USD' and (s->>'accountToUsdRate')::numeric<>1)
 then raise exception 'AI_PERSONAL_POSITION_CAPACITY_REQUIRED';end if;
 if p->'scope'=scope and p->>'baselineId'=p_approval->>'baselineId' and (p->>'baselineAt')::timestamptz=(p_approval->>'baselineAt')::timestamptz and (p->>'through')::timestamptz=(s->>'observedAt')::timestamptz
  and p->>'complete'='true' and p->>'cashflowsReconciled'='true' and p->>'feesIncluded'='true' and p->>'fundingAndSwapIncluded'='true' and nullif(p->>'receiptId','') is not null
  and not exists(select 1 from jsonb_each(jsonb_build_object('baselineCash',p_approval->'baselineCashBalanceAmount','pnl',p->'netTradingPnlAmount','deposits',p->'depositsAmount','withdrawals',p->'withdrawalsAmount','adjustments',p->'nonTradingAdjustmentsAmount')) j where jsonb_typeof(j.value) is distinct from 'number' or j.value::text in('NaN','Infinity','-Infinity'))
  and (p->>'depositsAmount')::numeric>=0 and (p->>'withdrawalsAmount')::numeric>=0
  and abs((p_approval->>'baselineCashBalanceAmount')::numeric+(p->>'netTradingPnlAmount')::numeric+(p->>'depositsAmount')::numeric-(p->>'withdrawalsAmount')::numeric+(p->>'nonTradingAdjustmentsAmount')::numeric-((s->>'balance')::numeric-(s->>'balanceCreditAmount')::numeric))<=.01 then
   retained:=(p->>'netTradingPnlAmount')::numeric-(p->>'withdrawalsAmount')::numeric-greatest(0,-(p->>'nonTradingAdjustmentsAmount')::numeric);
   principal_amount:=greatest(0,(p_approval->>'approvedPrincipalAmount')::numeric+least(retained,0));
   reinvested:=greatest(0,retained)*(p_approval->>'profitReinvestmentFraction')::numeric;
 elsif principal->'scope'=scope and principal->>'baselineId'=p_approval->>'baselineId' and (principal->>'baselineAt')::timestamptz=(p_approval->>'baselineAt')::timestamptz
  and principal->>'snapshotId'=s->>'snapshotId' and (principal->>'observedAt')::timestamptz=(s->>'observedAt')::timestamptz and principal->>'cashflowsReconciled'='true'
  and nullif(principal->>'evidenceId','') is not null and jsonb_typeof(principal->'principalCapAmount')='number' and (principal->>'principalCapAmount')::numeric between 0 and (p_approval->>'approvedPrincipalAmount')::numeric then
   principal_amount:=(principal->>'principalCapAmount')::numeric;
 else raise exception 'AI_PERSONAL_CAPITAL_RECONCILIATION_REQUIRED';end if;
 eligible:=floor(greatest(0,least(principal_amount+reinvested,(s->>'balance')::numeric-(s->>'balanceCreditAmount')::numeric,(s->>'equity')::numeric-(s->>'equityCreditAmount')::numeric,(p_approval->>'maximumTradingCapitalAmount')::numeric))*100)/100;
 usd:=eligible*(s->>'accountToUsdRate')::numeric;
 if usd<=0 then raise exception 'AI_PERSONAL_POSITION_CAPACITY_REQUIRED';end if;
 tier:=case when usd<=250 then 1 when usd<=500 then 2 when usd<=1000 then 3 else 4 end;
 return least(owner_max,supported,tier)::integer;
end$$;

create function public.ai_execution_capacity_state(p_evidence jsonb,p_kind text,p_exclude_decision text default null) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare a connected_execution_accounts;e account_policy_evidence;c jsonb;config jsonb;base jsonb;pos jsonb;r ai_execution_reservations;cap numeric;base_max numeric;preset_max numeric;configured_max numeric;symbol_max numeric;open_limit numeric;corr_limit numeric;balance_value numeric;
 requested integer;open_count integer;reserved_count integer:=0;same_symbol integer:=0;symbol text;provider_symbol text;canonical text;factor text;factors text[];factor_amounts jsonb:='{}';risk numeric;open_risk numeric:=0;reserved_risk numeric:=0;reserved_margin numeric:=0;reserved_notional numeric:=0;correlated numeric:=0;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=(p_evidence#>>'{account,id}')::uuid and customer_id=(p_evidence#>>'{account,customer_id}')::uuid for update;
 if not found then raise exception 'ACCOUNT_OWNERSHIP_REQUIRED';end if;
 select * into e from account_policy_evidence where id=(p_evidence->>'provider_evidence_id')::uuid and execution_account_id=a.id and customer_id=a.customer_id and provider=upper(a.provider) and execution_instance_id=a.execution_instance_id and credential_ref=a.credential_ref;
 if not found or e.observed_at>clock_timestamp() or e.observed_at<clock_timestamp()-interval '60 seconds' or e.account_context is distinct from p_evidence->'context' or e.ai_evidence is distinct from p_evidence->'ai_evidence' or p_evidence->'policy' is distinct from a.policy_overrides->'base_policy' then raise exception 'AI_CURRENT_CAPACITY_EVIDENCE_REQUIRED';end if;
 c:=e.account_context;config:=jsonb_build_object('preset',a.policy_preset)||coalesce(a.policy_overrides->'policy_configuration','{}');base:=a.policy_overrides->'base_policy';
 requested:=public.ai_required_position_slots(upper(a.provider),p_kind);symbol:=p_evidence#>>'{signal,symbol}';provider_symbol:=e.capabilities->>'provider_symbol';
 if nullif(symbol,'') is null or nullif(provider_symbol,'') is null or c->>'account_id' is distinct from a.id::text or c->>'user_id' is distinct from a.customer_id::text or c->>'provider' is distinct from upper(a.provider)
  or c->>'account_type' is distinct from a.account_mode or c->>'environment' is distinct from upper(a.environment) or jsonb_typeof(c->'open_positions') is distinct from 'array'
  or e.ai_evidence->>'pendingEntryOrders' is distinct from '0' or e.ai_evidence->>'unrecognizedOrders' is distinct from '0'
 then raise exception 'AI_ACCOUNT_CAPACITY_EVIDENCE_REQUIRED';end if;
 base_max:=(base->>'max_open_positions_total')::numeric;symbol_max:=(base->>'max_open_positions_per_symbol')::numeric;
 preset_max:=case when a.account_mode='PROP_INSTANT' then 2 when config->>'preset'='CONSERVATIVE' then 2 when config->>'preset'='BALANCED' then 4 when config->>'preset'='GROWTH' then 6 when config->>'preset'='PROP_SAFE' then 3 else null end;
 configured_max:=coalesce((config->>'maxConcurrentPositions')::numeric,case when config->>'preset'='PROP_SAFE' then 2 else preset_max end);
 if base_max is null or base_max<=0 or base_max<>trunc(base_max) or symbol_max is null or symbol_max<=0 or symbol_max<>trunc(symbol_max) or preset_max is null or configured_max is null or configured_max<=0 or configured_max<>trunc(configured_max) or configured_max>preset_max or (a.account_mode<>'PERSONAL' and config->>'preset' is distinct from 'PROP_SAFE') then raise exception 'POLICY_BOUND_VIOLATION:maxConcurrentPositions';end if;
 cap:=least(base_max,preset_max,configured_max);
 if a.account_mode='PERSONAL' then
  if e.ai_evidence#>>'{personalCapital,scope,accountId}' is distinct from a.id::text or e.ai_evidence#>>'{personalCapital,scope,customerId}' is distinct from a.customer_id::text
   or e.ai_evidence#>>'{personalCapital,scope,provider}' is distinct from upper(a.provider) or e.ai_evidence#>>'{personalCapital,scope,environment}' is distinct from upper(a.environment)
   or e.ai_evidence#>>'{personalCapital,scope,accountPolicyVersion}' is distinct from a.policy_version or (e.ai_evidence#>>'{personalCapital,snapshot,observedAt}')::timestamptz is distinct from e.observed_at then raise exception 'AI_PERSONAL_POSITION_CAPACITY_REQUIRED';end if;
  cap:=least(cap,public.ai_personal_capacity_limit(a.policy_overrides#>'{ai_execution,personal_capital}',e.ai_evidence->'personalCapital'));
 end if;
 open_limit:=case when a.account_mode='PROP_INSTANT' then .7 when config->>'preset'='CONSERVATIVE' then 2 when config->>'preset'='BALANCED' then 3 when config->>'preset'='GROWTH' then 6 else 1.5 end;
 if (config ? 'maxOpenRiskPct' and ((config->>'maxOpenRiskPct')::numeric<=0 or (config->>'maxOpenRiskPct')::numeric>open_limit)) then raise exception 'AI_POSITION_CAPACITY_RISK_POLICY_REQUIRED';end if;
 open_limit:=least((base->>'max_portfolio_risk_pct')::numeric,coalesce((config->>'maxOpenRiskPct')::numeric,open_limit));
 corr_limit:=least(open_limit,coalesce((config->>'maxCorrelatedRiskPct')::numeric,open_limit));balance_value:=(c->>'balance')::numeric;
 if open_limit is null or open_limit<=0 or corr_limit is null or corr_limit<=0 or balance_value is null or balance_value<=0 then raise exception 'AI_POSITION_CAPACITY_RISK_POLICY_REQUIRED';end if;
 open_count:=jsonb_array_length(c->'open_positions');
 if open_count is distinct from (c#>>'{exposure,active_position_count}')::integer or (select count(distinct p->>'ticket_or_id') from jsonb_array_elements(c->'open_positions') p)<>open_count then raise exception 'AI_NATIVE_POSITION_CAPACITY_EVIDENCE_REQUIRED';end if;
 for pos in select value from jsonb_array_elements(c->'open_positions') loop
  canonical:=coalesce(nullif(pos->>'canonical_symbol',''),case when pos->>'symbol'=provider_symbol then symbol else pos->>'symbol' end);
  if nullif(canonical,'') is null or nullif(pos->>'ticket_or_id','') is null or jsonb_typeof(pos->'open_risk_amount') is distinct from 'number' or (pos->>'open_risk_amount')::numeric<0 then raise exception 'AI_NATIVE_POSITION_CAPACITY_EVIDENCE_REQUIRED';end if;
  risk:=(pos->>'open_risk_amount')::numeric;open_risk:=open_risk+risk;
  if canonical=symbol or pos->>'symbol'=provider_symbol then same_symbol:=same_symbol+1;end if;
  factors:=public.ai_capacity_exposure_factors(canonical);if risk>0 and 'UNCLASSIFIED'=any(factors) then raise exception 'CORRELATION_EVIDENCE_UNAVAILABLE';end if;
  foreach factor in array factors loop factor_amounts:=jsonb_set(factor_amounts,array[factor],to_jsonb(coalesce((factor_amounts->>factor)::numeric,0)+risk));end loop;
 end loop;
 for r in select * from ai_execution_reservations where execution_account_id=a.id and customer_id=a.customer_id and state<>'RELEASED' and (p_exclude_decision is null or decision_id<>p_exclude_decision) loop
  if r.state='UNCERTAIN' then raise exception 'AI_ACCOUNT_SUBMISSION_RECONCILIATION_REQUIRED';end if;
  if nullif(r.canonical_symbol,'') is null or nullif(r.provider_symbol,'') is null or r.position_slots is distinct from public.ai_required_position_slots(upper(a.provider),r.management_kind) then raise exception 'AI_ACCOUNT_RESERVATION_EVIDENCE_REQUIRED';end if;
  if r.state='OBSERVED' and r.observed_evidence_id=e.id then continue;end if;
  reserved_count:=reserved_count+r.position_slots;reserved_risk:=reserved_risk+r.risk_amount;reserved_margin:=reserved_margin+r.margin_amount;reserved_notional:=reserved_notional+r.notional_amount;
  if r.canonical_symbol=symbol or r.provider_symbol=provider_symbol then same_symbol:=same_symbol+1;end if;
  factors:=public.ai_capacity_exposure_factors(r.canonical_symbol);if 'UNCLASSIFIED'=any(factors) then raise exception 'CORRELATION_EVIDENCE_UNAVAILABLE';end if;
  foreach factor in array factors loop factor_amounts:=jsonb_set(factor_amounts,array[factor],to_jsonb(coalesce((factor_amounts->>factor)::numeric,0)+r.risk_amount));end loop;
 end loop;
 factors:=public.ai_capacity_exposure_factors(symbol);if 'UNCLASSIFIED'=any(factors) then raise exception 'CORRELATION_EVIDENCE_UNAVAILABLE';end if;
 foreach factor in array factors loop correlated:=greatest(correlated,coalesce((factor_amounts->>factor)::numeric,0));end loop;
 return jsonb_build_object('schema','ai-execution-capacity/v1','accountId',a.id,'customerId',a.customer_id,'provider',upper(a.provider),'providerEvidenceId',e.id,'symbol',symbol,'logicalSetupsRequested',1,'physicalPositionsRequired',requested,'openPhysicalPositions',open_count,'reservedPhysicalPositions',reserved_count,'baseMaximum',base_max,'presetMaximum',preset_max,'configuredMaximum',configured_max,'maximumPositions',cap,'maximumPerSymbol',symbol_max,'sameSymbolOccupied',same_symbol,'availablePhysicalPositions',greatest(0,cap-open_count-reserved_count),'reservedRiskAmount',reserved_risk,'reservedMarginAmount',reserved_margin,'reservedNotionalAmount',reserved_notional,'portfolioRiskPct',open_limit,'correlatedRiskPct',corr_limit,'correlatedOpenRiskAmount',correlated,'totalOpenRiskAmount',open_risk,'portfolioRiskAmount',balance_value*open_limit/100,'correlatedRiskAmount',balance_value*corr_limit/100);
end$$;

create function public.assert_ai_execution_capacity(p_evidence jsonb,p_decision jsonb,p_plan jsonb) returns void
language plpgsql security invoker set search_path=public,pg_temp as $$
declare state jsonb;receipt jsonb:=p_decision#>'{aiAdmission,capacity}';risk numeric:=(p_decision#>>'{executionIntent,positionPlan,expected_risk_amount}')::numeric;k text;v jsonb;begin
 if p_plan#>>'{ai_management,kind}' is distinct from p_evidence#>>'{ai_opportunity,plan,management,kind}' then raise exception 'AI_WHOLE_PLAN_POSITION_CAPACITY_REQUIRED';end if;
 state:=public.ai_execution_capacity_state(p_evidence,p_plan#>>'{ai_management,kind}');
 if receipt is null or receipt->>'schema' is distinct from 'ai-execution-capacity/v1' or receipt->>'executionAuthorized' is distinct from 'false' or receipt->>'existingManagementAffected' is distinct from 'false' then raise exception 'AI_ACCOUNT_CAPACITY_RECEIPT_REQUIRED';end if;
 for k,v in select key,value from jsonb_each(state) where key not in('totalOpenRiskAmount','portfolioRiskAmount','correlatedRiskAmount') loop
  if jsonb_typeof(v)='number' then
   if jsonb_typeof(receipt->k) is distinct from 'number' or abs((receipt->>k)::numeric-v::text::numeric)>0.00000001 then raise exception 'AI_ACCOUNT_CAPACITY_CHANGED:%',k;end if;
  elsif receipt->k is distinct from v then raise exception 'AI_ACCOUNT_CAPACITY_CHANGED:%',k;end if;
 end loop;
 if (state->>'openPhysicalPositions')::numeric+(state->>'reservedPhysicalPositions')::numeric+(state->>'physicalPositionsRequired')::numeric>(state->>'maximumPositions')::numeric then raise exception 'AI_PHYSICAL_POSITION_CAPACITY_REACHED';end if;
 if (state->>'sameSymbolOccupied')::numeric>=(state->>'maximumPerSymbol')::numeric then raise exception 'AI_SYMBOL_POSITION_CAPACITY_REACHED';end if;
 if (state->>'totalOpenRiskAmount')::numeric+(state->>'reservedRiskAmount')::numeric+risk>(state->>'portfolioRiskAmount')::numeric+0.00000001 then raise exception 'PORTFOLIO_RISK_CAPACITY_EXCEEDED';end if;
 if (state->>'correlatedOpenRiskAmount')::numeric+risk>(state->>'correlatedRiskAmount')::numeric+0.00000001 then raise exception 'CORRELATED_RISK_CAPACITY_EXCEEDED';end if;
 if p_plan#>>'{routing,canonical_symbol}' is distinct from state->>'symbol' or p_plan#>>'{routing,provider_symbol}' is distinct from p_evidence#>>'{capabilities,provider_symbol}' or jsonb_typeof(p_plan->'orders') is distinct from 'array'
  or (select count(*) from jsonb_array_elements(p_plan->'orders') o where o->>'role' in('ENTRY','ENTRY_TP1','ENTRY_TP2') and (o->>'quantity')::numeric>0)<>(state->>'physicalPositionsRequired')::integer
 then raise exception 'AI_WHOLE_PLAN_POSITION_CAPACITY_REQUIRED';end if;
end$$;

do $patch$ declare definition text;target text;begin
 definition:=pg_get_functiondef('public.assert_ai_execution_commit(jsonb,jsonb,jsonb)'::regprocedure);
 target:='perform public.assert_ai_execution_lineage(p_evidence);';
 if position(target in definition)=0 then raise exception 'AI_CAPACITY_COMMIT_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,target||' perform public.assert_ai_execution_capacity(p_evidence,p_decision,p_plan);');execute definition;
end $patch$;

create function public.assert_ai_reserved_entry_capacity(p_account uuid,p_plan text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare a connected_execution_accounts;r ai_execution_reservations;d execution_account_policy_decisions;x jsonb;s jsonb;artifact jsonb;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account for update;
 select * into r from ai_execution_reservations where execution_account_id=a.id and customer_id=a.customer_id and execution_plan_id=p_plan;
 if not found or r.state not in('RESERVED','SUBMITTED') then raise exception 'AI_CURRENT_ENTRY_RESERVATION_REQUIRED';end if;
 select * into d from execution_account_policy_decisions where id=r.decision_id and execution_account_id=a.id and customer_id=a.customer_id;
 select execution_plan into artifact from certified_runtime_artifacts where account_id=a.id::text and execution_plan->>'execution_plan_id'=p_plan and execution_plan#>>'{risk_decision,decision_id}'=d.id;
 if artifact is null or a.enabled is distinct from true or a.execution_enabled is distinct from true or a.runtime_control not in('START','RESUME') or d.policy_version is distinct from a.policy_version
  or d.decision not in('ALLOW','REDUCE') or r.ai_source_version is distinct from (a.policy_overrides#>>'{ai_execution,version}')::integer
  or public.ai_account_entry_current(a.id,r.signal_id) is distinct from true then raise exception 'AI_CERTIFIED_ENTRY_NO_LONGER_ADMISSIBLE';end if;
 x:=public.load_ai_execution_authorization_input(a.customer_id,a.id,r.signal_id);
 -- Exclude this reservation only after its exact immutable account/plan binding.
 s:=public.ai_execution_capacity_state(x,artifact#>>'{ai_management,kind}',r.decision_id);
 if (s->>'openPhysicalPositions')::integer+(s->>'reservedPhysicalPositions')::integer+r.position_slots>(s->>'maximumPositions')::integer then raise exception 'AI_PHYSICAL_POSITION_CAPACITY_REACHED';end if;
 if (s->>'sameSymbolOccupied')::integer>=(s->>'maximumPerSymbol')::integer then raise exception 'AI_SYMBOL_POSITION_CAPACITY_REACHED';end if;
 if (s->>'totalOpenRiskAmount')::numeric+(s->>'reservedRiskAmount')::numeric+r.risk_amount>(s->>'portfolioRiskAmount')::numeric+.00000001 then raise exception 'PORTFOLIO_RISK_CAPACITY_EXCEEDED';end if;
 if (s->>'correlatedOpenRiskAmount')::numeric+r.risk_amount>(s->>'correlatedRiskAmount')::numeric+.00000001 then raise exception 'CORRELATED_RISK_CAPACITY_EXCEEDED';end if;
 return s||jsonb_build_object('schema','ai-native-entry-capacity/v1','executionPlanId',p_plan,'decisionId',d.id,'nativeAccountId',case when upper(a.provider) like 'MT5_%' then a.provider_account_identity else a.account_id end,'environment',upper(a.environment),'providerSymbol',r.provider_symbol,
  'expectedPositions',x#>'{context,open_positions}','observedAt',x->>'observed_at','issuedAt',clock_timestamp(),
  'expiresAt',least(clock_timestamp()+interval '30 seconds',(x->>'observed_at')::timestamptz+interval '60 seconds',(x#>>'{signal,expires_at}')::timestamptz));
end$$;

-- Attach a service-derived receipt to the exact entry command. Existing retries
-- reuse their original immutable receipt; expiry is never extended by retrying.
do $patch$ declare definition text;target text;begin
 definition:=pg_get_functiondef('public.enqueue_phase_e_mt5_intent(text,text,uuid,text,text,jsonb)'::regprocedure);
 target:='if exists(select 1 from public.mt5_commands where account_id=a.id and idempotency_key=p_idempotency_key';
 if position(target in definition)=0 then raise exception 'AI_CAPACITY_NATIVE_COMMAND_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,$body$
 if p_payload ? 'ai_management' then
  select * into c from public.mt5_commands where account_id=a.id and idempotency_key=p_idempotency_key;
  if found then p_payload:=p_payload||jsonb_build_object('ai_capacity',c.payload->'ai_capacity');
  else p_payload:=p_payload||jsonb_build_object('ai_capacity',public.assert_ai_reserved_entry_capacity(e.id,p_execution_plan_id));end if;
 end if;
 $body$||target);execute definition;
end $patch$;

create function public.ai_reserved_capacity_current(p_account text,p_plan text) returns boolean
language plpgsql volatile security definer set search_path=public,pg_temp as $$begin
 perform public.assert_ai_reserved_entry_capacity(p_account::uuid,p_plan);return true;
exception when others then return false;end$$;
do $patch$ declare definition text;target text;begin
 definition:=pg_get_functiondef('public.ai_certified_entry_current(text,text)'::regprocedure);
 target:='and public.execution_environment_permitted(a.id)';
 if position(target in definition)=0 then raise exception 'AI_CAPACITY_CLAIM_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,'and public.ai_reserved_capacity_current(a.id::text,p_plan) '||target);
 definition:=regexp_replace(definition,'\mSTABLE\M','VOLATILE','i');execute definition;
end $patch$;

revoke all on function public.ai_required_position_slots(text,text),public.ai_capacity_exposure_factors(text),public.ai_position_limit_integer_guard(),public.ai_reservation_capacity_identity(),public.ai_personal_capacity_limit(jsonb,jsonb),public.ai_execution_capacity_state(jsonb,text,text),public.assert_ai_execution_capacity(jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ai_required_position_slots(text,text),public.ai_capacity_exposure_factors(text),public.ai_personal_capacity_limit(jsonb,jsonb),public.ai_execution_capacity_state(jsonb,text,text),public.assert_ai_execution_capacity(jsonb,jsonb,jsonb) to service_role;
revoke all on function public.assert_ai_reserved_entry_capacity(uuid,text) from public,anon,authenticated;
grant execute on function public.assert_ai_reserved_entry_capacity(uuid,text) to service_role;
revoke all on function public.ai_reserved_capacity_current(text,text) from public,anon,authenticated;
grant execute on function public.ai_reserved_capacity_current(text,text) to service_role;
