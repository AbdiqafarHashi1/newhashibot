-- The Strategy+GPT funding ceiling is a safety limit. Charge current native
-- funding only for settlements covered by the immutable maximum holding time.
-- No source plan, stop/target, authority, or historical receipt is rewritten.
begin;

create function hashibot_private.ai_bybit_native_funding_reserve(p_plan jsonb,p_cost jsonb,p_at timestamptz) returns numeric
language plpgsql stable set search_path='' as $$
declare f jsonb:=p_cost->'funding';observed timestamptz;next_at timestamptz;interval_ms numeric;horizon_ms numeric;settlements numeric;reserve numeric;begin
 if p_plan->>'origin' is distinct from 'STRATEGY_GPT' or p_plan#>>'{decision,schema}' is distinct from 'bybit-decision/v1' then
  return coalesce((p_plan#>>'{decision,maxFundingBps}')::numeric,0);
 end if;
 if p_plan#>>'{source,provider}' is distinct from 'BYBIT' or p_plan#>>'{source,source}' is distinct from 'BYBIT_LINEAR_KLINES'
  or p_plan#>>'{source,instrumentType}' is distinct from 'USDT_PERPETUAL'
  or f->>'schema' is distinct from 'bybit-native-funding/v1' or f->>'symbol' is distinct from p_plan->>'sourceSymbol'
  or jsonb_typeof(f->'observedAt') is distinct from 'string' or f->>'observedAt' is distinct from p_cost->>'observedAt'
  or jsonb_typeof(f->'nextFundingAt') is distinct from 'string' or p_at is null
  or exists(select 1 from jsonb_each(jsonb_build_object('rate',f->'rate','interval',f->'intervalMinutes','bars',p_plan->'maxHoldBars','ceiling',p_plan#>'{decision,maxFundingBps}')) v
   where jsonb_typeof(v.value) is distinct from 'number' or v.value::text in('NaN','Infinity','-Infinity'))
  or abs((f->>'rate')::numeric)>=1 or (f->>'intervalMinutes')::numeric not between 60 and 1440
  or trunc((f->>'intervalMinutes')::numeric)<>(f->>'intervalMinutes')::numeric
  or (p_plan#>>'{decision,maxFundingBps}')::numeric not between 0 and 30
 then raise exception 'AI_BYBIT_NATIVE_FUNDING_REQUIRED';end if;
 observed:=(f->>'observedAt')::timestamptz;next_at:=(f->>'nextFundingAt')::timestamptz;
 interval_ms:=(f->>'intervalMinutes')::numeric*60000;
 horizon_ms:=(p_plan->>'maxHoldBars')::numeric*(case p_plan->>'timeframe' when '1m' then 60000 when '5m' then 300000 when '15m' then 900000 when '1h' then 3600000 end);
 if not isfinite(observed) or not isfinite(next_at) or not isfinite(p_at) or observed>p_at or observed<p_at-interval '30 seconds'
  or next_at<=p_at or extract(epoch from next_at-observed)*1000>interval_ms
  or horizon_ms is null or horizon_ms not between 1 and 259200000 or trunc(horizon_ms)<>horizon_ms
 then raise exception 'AI_BYBIT_NATIVE_FUNDING_REQUIRED';end if;
 settlements:=case when p_at+horizon_ms*interval '1 millisecond'<next_at then 0
  else 1+floor((extract(epoch from p_at-next_at)*1000+horizon_ms)/interval_ms) end;
 reserve:=settlements*abs((f->>'rate')::numeric)*10000;
 if reserve>(p_plan#>>'{decision,maxFundingBps}')::numeric+0.000000001 then raise exception 'AI_BYBIT_FUNDING_CEILING_EXCEEDED';end if;
 return reserve;
exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format or numeric_value_out_of_range then
 raise exception 'AI_BYBIT_NATIVE_FUNDING_REQUIRED';
end$$;

create function hashibot_private.assert_ai_native_funding_commit(p_evidence jsonb,p_decision jsonb) returns void
language plpgsql volatile set search_path='' as $$
declare source_plan jsonb:=p_evidence#>'{ai_opportunity,plan}';native_cost jsonb:=p_evidence#>'{ai_evidence,cost}';quote jsonb:=p_evidence#>'{ai_evidence,quote}';
 capital jsonb:=p_decision#>'{aiAdmission,capital}';position_plan jsonb:=p_decision#>'{executionIntent,positionPlan}';funding numeric;required_cost numeric;qty numeric;begin
 if source_plan->>'origin' is distinct from 'STRATEGY_GPT' or source_plan#>>'{decision,schema}' is distinct from 'bybit-decision/v1' then return;end if;
 funding:=hashibot_private.ai_bybit_native_funding_reserve(source_plan,native_cost,clock_timestamp());
 if lower(p_evidence#>>'{account,provider}') is distinct from 'bybit' or p_evidence#>>'{contract,kind}' is distinct from 'CRYPTO'
  or p_evidence#>>'{contract,account_currency}' is distinct from 'USDT' or p_evidence#>>'{contract,quote_currency}' is distinct from 'USDT'
  or (p_evidence#>>'{contract,contract_multiplier}')::numeric is distinct from 1
  or (p_evidence#>>'{contract,quote_to_account_conversion}')::numeric is distinct from 1
  or quote->>'identity' is distinct from 'BYBIT:'||(p_evidence#>>'{account,environment}')||':'||(source_plan->>'sourceSymbol')||':USDT_PERPETUAL'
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
end$$;

do $$declare definition text:=pg_get_functiondef('public.assert_ai_execution_commit(jsonb,jsonb,jsonb)'::regprocedure);
 target text:='perform public.assert_ai_execution_lineage(p_evidence);';begin
 if position(target in definition)=0 then raise exception 'AI_NATIVE_FUNDING_COMMIT_PATCH_REQUIRED';end if;
 execute replace(definition,target,target||'perform hashibot_private.assert_ai_native_funding_commit(p_evidence,p_decision);');
end$$;

-- A final native claim rechecks the fixed quantity and cost reserve using the
-- current scoped evidence. Changed costs cannot silently enlarge approved risk.
alter function public.ai_certified_entry_current(text,text) rename to ai_certified_entry_current_before_native_funding;
revoke all on function public.ai_certified_entry_current_before_native_funding(text,text) from public,anon,authenticated,service_role;
create function public.ai_certified_entry_current(p_plan text,p_account text) returns boolean
language plpgsql volatile security definer set search_path='' as $$
declare d public.execution_account_policy_decisions;evidence jsonb;begin
 if public.ai_certified_entry_current_before_native_funding(p_plan,p_account) is distinct from true then return false;end if;
 select decision.* into d from public.certified_runtime_artifacts artifact join public.execution_account_policy_decisions decision
  on decision.id=artifact.execution_plan#>>'{risk_decision,decision_id}' and decision.execution_account_id::text=artifact.account_id
  where artifact.execution_plan->>'execution_plan_id'=p_plan and artifact.account_id=p_account;
 if not found then return false;end if;
 if exists(select 1 from public.ai_opportunity_plans o where o.id=d.signal_id and o.plan->>'origin'='STRATEGY_GPT' and o.plan#>>'{decision,schema}'='bybit-decision/v1') then
  evidence:=public.load_ai_execution_authorization_input(d.customer_id,d.execution_account_id,d.signal_id);
  perform hashibot_private.assert_ai_native_funding_commit(evidence,d.decision_evidence);
 end if;
 return true;
exception when others then return false;
end$$;
revoke all on function public.ai_certified_entry_current(text,text) from public,anon,authenticated;
grant execute on function public.ai_certified_entry_current(text,text) to service_role;
revoke all on function hashibot_private.ai_bybit_native_funding_reserve(jsonb,jsonb,timestamptz),hashibot_private.assert_ai_native_funding_commit(jsonb,jsonb)
 from public,anon,authenticated,service_role;
commit;
