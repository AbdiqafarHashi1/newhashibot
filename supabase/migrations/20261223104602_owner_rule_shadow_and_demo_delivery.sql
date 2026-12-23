-- Owner method approvals are deterministic. No synthetic model receipt.
-- Shared ledger keeps the existing STRATEGY_GPT envelope for native lifecycle compatibility.
begin;
set local lock_timeout='2s';
set local statement_timeout='20s';

create function hashibot_private.owner_rule_receipt_valid(p jsonb,r hashibot_private.strategy_gpt_candidates)
returns boolean language plpgsql stable set search_path='' as $rule$
declare c jsonb:=r.candidate; collab jsonb:=p->'collaboration'; a jsonb:=r.admission;
 meta jsonb:=a->'ownerRule'; v jsonb:=p->'provenance'; at_entry timestamptz;
begin
 if r.candidate_key is null or (c->>'strategyId'=any(hashibot_private.owner_vip_methods())) is distinct from true
  or hashibot_private.strategy_gpt_candidate_valid(c,r.observation) is distinct from true
  or c#>>'{evidence,ownerTrial}' is distinct from 'vip-demo/v1'
  or c#>'{evidence,stopTick}' is distinct from a#>'{evidence,quote,tickSize}'
  or a->'eligible' is distinct from 'true'::jsonb or a->'reasons' is distinct from '[]'::jsonb
  or (a->>'netRewardR')::numeric<1-0.0000000001
  or meta->>'schema' is distinct from 'owner-rule/v1' or meta->'qualified' is distinct from 'true'::jsonb
  or meta->'reasons' is distinct from '[]'::jsonb or meta->'sourceUse' is distinct from '{"kind":"COMMERCIAL"}'::jsonb
  or (c->>'market'='crypto' and c->>'track'<>'SWING' and
   (a#>'{confirmation,reasons}' is distinct from '[]'::jsonb or a#>>'{confirmation,contextDecision}' is distinct from r.context_decision))
  or p->'management' is distinct from c->'management' or p->'tp1' is distinct from c->'tp1'
  or p->'policyVersion' is distinct from meta->'policyVersion'
  or collab->>'schema' is distinct from 'owner-rule/v1' or collab->>'candidateHash' is distinct from r.candidate_hash
  or collab->>'candidateKey' is distinct from r.candidate_key
  or collab->>'contextReason' is distinct from r.context_reason
  or collab->>'contextRunId' is distinct from r.context_run_id::text
  or collab->>'contextDecision' is distinct from (case when r.context_run_id is null then 'MISSING' else r.context_decision end)
  or meta->>'gpt' is distinct from collab->>'contextDecision'
  or v->>'provider' is distinct from 'owner-rule' or v->>'promptVersion' is distinct from 'owner-rule/v1'
  or v->'generationId' is distinct from 'null'::jsonb or v->'responseId' is distinct from 'null'::jsonb
  or v->'model' is distinct from 'null'::jsonb or v->>'requestKey' is distinct from 'owner-rule:'||r.candidate_hash
  or v->>'inputHash' is distinct from r.candidate_hash or v->>'sourceHash' is distinct from r.observation_hash
  or v->>'generatedAt' is distinct from collab->>'candidateCreatedAt'
  or p#>>'{decision,rankReason}' is distinct from 'OWNER_RULE_DEMO' or p#>'{decision,rank}' is distinct from '6'::jsonb
  or jsonb_typeof(p#>'{decision,rewardR}') is distinct from 'number'
 then return false;end if;
 at_entry:=(collab->>'candidateCreatedAt')::timestamptz;
 if at_entry is null or at_entry<to_timestamp((c->>'confirmedAt')::numeric/1000)
  or at_entry>=to_timestamp((c->>'confirmedAt')::numeric/1000)+interval '90 seconds' then return false; end if;
 if not(p ?& array['schema','origin','id','policyVersion','market','symbol','sourceSymbol','timeframe','track','side','source','confirmation','decision','entry','stop','tp1','tp2','management','expiresAt','maxHoldBars','setupFamily','thesis','invalidationReason','evidenceIds','consumerProfile','collaboration','provenance'])
  or not(collab ?& array['schema','candidateKey','candidateHash','strategyId','strategyVersion','contextRunId','contextAsOf','contextExpiresAt','candidateCreatedAt','contextDecision','contextReason','confirmationBoundary','entryLow','entryHigh'])
  or p->>'schema' is distinct from 'ai-opportunity-plan/v1' or p->>'origin' is distinct from 'STRATEGY_GPT'
  or collab->>'strategyId' is distinct from c->>'strategyId' or collab->>'strategyVersion' is distinct from c->>'version'
  or collab->'confirmationBoundary' is distinct from c->'confirmationBoundary'
  or collab->'entryLow' is distinct from r.admission->'entryLow' or collab->'entryHigh' is distinct from r.admission->'entryHigh'
  or exists(select 1 from unnest(array['market','symbol','sourceSymbol','timeframe','track','side','stop','tp2','maxHoldBars','setupFamily','thesis','invalidationReason']) k where p->k is distinct from c->k)
  or hashibot_private.strategy_intraday_exit_valid(c,r.admission,p) is distinct from true or p->'evidenceIds' is distinct from jsonb_build_array(c->>'observationId')
  or p->'source' is distinct from c->'source'||jsonb_build_object('instrumentType',(case when c#>>'{source,source}' in('BYBIT_LINEAR_KLINES','BINANCE_USDM_KLINES') then 'USDT_PERPETUAL' when c->>'market'='forex' then 'FOREX_CFD' else 'SPOT' end),'observationId',c->>'observationId','closedAt',p#>>'{source,closedAt}')
  or (p#>>'{source,closedAt}')::timestamptz is distinct from to_timestamp((c->>'confirmedAt')::numeric/1000)
  or p#>>'{confirmation,kind}' is distinct from 'CLOSED_CANDLE' or p#>>'{confirmation,operator}' is distinct from (case c->>'side' when 'buy' then 'ABOVE' else 'BELOW' end)
  or p#>'{confirmation,price}' is distinct from c->'referenceEntry' or p#>'{decision,confirmedClose}' is distinct from c->'referenceEntry'
  or p#>>'{decision,entryKind}' is distinct from 'IMMEDIATE' or p#>>'{entry,kind}' is distinct from 'CURRENT_QUOTE'
  or p#>>'{decision,schema}' is distinct from (case c#>>'{source,source}' when 'BYBIT_LINEAR_KLINES' then 'bybit-decision/v1' else 'strategy-gpt-decision/v1' end)
  or (p->>'expiresAt')::timestamptz is distinct from to_timestamp((c->>'entryExpiresAt')::numeric/1000)
  or (p->>'expiresAt')::timestamptz<=(p#>>'{source,closedAt}')::timestamptz
  or p#>>'{decision,rankExpiresAt}' is distinct from p->>'expiresAt'
  or p#>>'{consumerProfile,schema}' is distinct from 'ai-consumer-profile-binding/v1'
  or p#>'{consumerProfile,profileIds}' is distinct from jsonb_build_array((case c->>'market' when 'crypto' then 'SIGNAL_CRYPTO' else 'SIGNAL_FOREX' end))
  or abs((p#>>'{decision,rewardR}')::numeric-abs(((p->>'tp1')::numeric+(p->>'tp2')::numeric)/2-(c->>'referenceEntry')::numeric)/abs((c->>'referenceEntry')::numeric-(c->>'stop')::numeric))>0.0000001
 then return false;end if;
 return true;
exception when data_exception then return false;
end
$rule$;
revoke all on function hashibot_private.owner_rule_receipt_valid(jsonb,hashibot_private.strategy_gpt_candidates)
 from public,anon,authenticated,service_role;

-- Every existing and new model-driven plan still requires its real run.
alter table public.ai_opportunity_plans add constraint ai_opportunity_plans_source_run_v2 check (
 (run_id is not null and plan#>>'{collaboration,schema}' is distinct from 'owner-rule/v1')
 or (run_id is null and (mode='PUBLISH' and free_sampled is false and plan->>'origin'='STRATEGY_GPT'
  and plan#>>'{collaboration,schema}'='owner-rule/v1' and plan#>>'{provenance,provider}'='owner-rule'
  and plan#>>'{source,source}'='BYBIT_LINEAR_KLINES' and plan#>>'{management,kind}'='FULL_TARGET'
  and plan->>'setupFamily'=plan#>>'{collaboration,strategyId}') is true));
alter table public.ai_opportunity_plans alter column run_id drop not null;

CREATE OR REPLACE FUNCTION hashibot_private.strategy_gpt_plan_receipt_valid(p jsonb, require_admitted boolean DEFAULT true)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare r hashibot_private.strategy_gpt_candidates;run public.ai_opportunity_runs;g public.ai_generation_requests;c jsonb;v jsonb;collab jsonb:=p->'collaboration';
begin
 select * into r from hashibot_private.strategy_gpt_candidates where candidate_key=collab->>'candidateKey';
 if collab->>'schema'='owner-rule/v1' then
  return r.candidate_key is not null and (not require_admitted or r.opportunity_id::text=p->>'id')
     and hashibot_private.owner_rule_receipt_valid(p,r);
 end if;
 if not found or (require_admitted and r.opportunity_id::text is distinct from p->>'id') or r.context_decision<>'APPROVE'
  or r.admission->'eligible' is distinct from 'true'::jsonb or (r.admission->>'netRewardR')::numeric<1-0.0000000001 then return false;end if;
 c:=r.candidate;
 select * into run from public.ai_opportunity_runs where id=r.context_run_id;
 select * into g from public.ai_generation_requests where id=run.generation_id;
 if not(p ?& array['schema','origin','id','policyVersion','market','symbol','sourceSymbol','timeframe','track','side','source','confirmation','decision','entry','stop','tp1','tp2','management','expiresAt','maxHoldBars','setupFamily','thesis','invalidationReason','evidenceIds','consumerProfile','collaboration','provenance'])
  or not(collab ?& array['schema','candidateKey','candidateHash','strategyId','strategyVersion','contextRunId','contextAsOf','contextExpiresAt','candidateCreatedAt','contextDecision','contextReason','confirmationBoundary','entryLow','entryHigh'])
  or run.status is distinct from 'COMPLETE' or run.input->>'schema' is distinct from 'strategy-gpt-context/v1'
  or run.input->'sourceUse' is distinct from '{"kind":"COMMERCIAL"}'::jsonb
  or g.status is distinct from 'SUCCEEDED' or g.provider is distinct from 'openai' or g.operation is distinct from 'ai_opportunity_generation'
  or g.request_key is distinct from 'ai-opportunity:'||run.input_hash or run.response->>'responseId' is distinct from g.response_id
  or p->>'schema' is distinct from 'ai-opportunity-plan/v1' or p->>'origin' is distinct from 'STRATEGY_GPT'
  or (p->>'policyVersion')::integer is distinct from run.policy_version
  or p#>>'{provenance,generationId}' is distinct from g.id::text or p#>>'{provenance,requestKey}' is distinct from g.request_key
  or p#>>'{provenance,responseId}' is distinct from g.response_id or p#>>'{provenance,provider}' is distinct from 'openai'
  or p#>>'{provenance,model}' is distinct from g.model or p#>>'{provenance,promptVersion}' is distinct from 'strategy-gpt-context/v1'
  or p#>>'{provenance,generatedAt}' is distinct from run.response->>'generatedAt'
  or p#>>'{provenance,inputHash}' is distinct from run.input_hash or p#>>'{provenance,sourceHash}' is distinct from r.observation_hash
  or collab->>'schema' is distinct from 'strategy-gpt-collaboration/v1' or collab->>'candidateHash' is distinct from r.candidate_hash
  or collab->>'strategyId' is distinct from c->>'strategyId' or collab->>'strategyVersion' is distinct from c->>'version'
  or collab->>'contextRunId' is distinct from run.id::text or collab->>'contextAsOf' is distinct from run.input->>'asOf'
  or collab->>'contextExpiresAt' is distinct from run.input->>'contextExpiresAt'
  or collab->>'contextDecision' is distinct from 'APPROVE' or collab->>'contextReason' is distinct from r.context_reason
  or collab->'confirmationBoundary' is distinct from c->'confirmationBoundary'
  or collab->'entryLow' is distinct from r.admission->'entryLow' or collab->'entryHigh' is distinct from r.admission->'entryHigh'
  or exists(select 1 from unnest(array['market','symbol','sourceSymbol','timeframe','track','side','stop','tp2','maxHoldBars','setupFamily','thesis','invalidationReason']) k where p->k is distinct from c->k)
  or hashibot_private.strategy_intraday_exit_valid(c,r.admission,p) is distinct from true or p->'evidenceIds' is distinct from jsonb_build_array(c->>'observationId')
  or p->'source' is distinct from c->'source'||jsonb_build_object('instrumentType',(case when c#>>'{source,source}' in('BYBIT_LINEAR_KLINES','BINANCE_USDM_KLINES') then 'USDT_PERPETUAL' when c->>'market'='forex' then 'FOREX_CFD' else 'SPOT' end),'observationId',c->>'observationId','closedAt',p#>>'{source,closedAt}')
  or (p#>>'{source,closedAt}')::timestamptz is distinct from to_timestamp((c->>'confirmedAt')::numeric/1000)
  or p#>>'{confirmation,kind}' is distinct from 'CLOSED_CANDLE' or p#>>'{confirmation,operator}' is distinct from (case c->>'side' when 'buy' then 'ABOVE' else 'BELOW' end)
  or p#>'{confirmation,price}' is distinct from c->'referenceEntry' or p#>'{decision,confirmedClose}' is distinct from c->'referenceEntry'
  or p#>>'{decision,entryKind}' is distinct from 'IMMEDIATE' or p#>>'{entry,kind}' is distinct from 'CURRENT_QUOTE'
  or p#>>'{decision,schema}' is distinct from (case c#>>'{source,source}' when 'BYBIT_LINEAR_KLINES' then 'bybit-decision/v1' else 'strategy-gpt-decision/v1' end)
  or (p->>'expiresAt')::timestamptz>least(to_timestamp((c->>'entryExpiresAt')::numeric/1000),(run.input->>'contextExpiresAt')::timestamptz)
  or (p->>'expiresAt')::timestamptz<=(p#>>'{source,closedAt}')::timestamptz
  or p#>>'{decision,rankExpiresAt}' is distinct from p->>'expiresAt'
  or p#>>'{consumerProfile,schema}' is distinct from 'ai-consumer-profile-binding/v1'
  or p#>'{consumerProfile,revision}' is distinct from run.input#>'{consumerCatalog,revision}'
  or p#>'{consumerProfile,profileIds}' is distinct from jsonb_build_array((case c->>'market' when 'crypto' then 'SIGNAL_CRYPTO' else 'SIGNAL_FOREX' end))
 then return false;end if;
 select x into v from jsonb_array_elements(run.response->'reviews') x where x->>'symbol'=c->>'symbol' and x->>'sourceIdentity'=c#>>'{source,identity}' and x->>'market'=c->>'market';
 if jsonb_typeof(p#>'{decision,rank}') is distinct from 'number' or (p#>>'{decision,rank}')::numeric<>least(6,greatest(1,(v->>'rank')::numeric))
  or p#>>'{decision,rankReason}' is distinct from v->>'reason' or jsonb_typeof(p#>'{decision,rewardR}') is distinct from 'number'
  or abs((p#>>'{decision,rewardR}')::numeric-abs(((p->>'tp1')::numeric+(p->>'tp2')::numeric)/2-(c->>'referenceEntry')::numeric)/abs((c->>'referenceEntry')::numeric-(c->>'stop')::numeric))>0.0000001
 then return false;end if;
 return v->>'decision'='APPROVE' and v->>'reason'=r.context_reason and v->'allowedSides' ? (c->>'side')
  and v->'allowedFamilies' ? (c->>'strategyId') and v->'allowedTracks' ? (c->>'track');
exception when invalid_text_representation or numeric_value_out_of_range then return false;
end$function$;

CREATE OR REPLACE FUNCTION public.admit_strategy_gpt_opportunity(p_candidate_key text, p_plan jsonb, p_plan_canonical text, p_state jsonb, p_event jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r hashibot_private.strategy_gpt_candidates;g public.ai_opportunity_program;run public.ai_opportunity_runs;catalog public.ai_standard_consumer_catalog;
 t timestamptz:=clock_timestamp();decision jsonb;demand jsonb;proof jsonb;id_value uuid;hash_value text;existing public.ai_opportunity_plans;
 quote_at timestamptz;profile_id text;profile jsonb;sampled boolean:=false;n bigint;reason text;
 is_rule boolean:=coalesce(p_plan#>>'{collaboration,schema}'='owner-rule/v1',false);
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 perform pg_advisory_xact_lock(hashtextextended('strategy-candidate:'||p_candidate_key,0));
 select * into r from hashibot_private.strategy_gpt_candidates where candidate_key=p_candidate_key for update;
 if not found then raise exception 'STRATEGY_CANDIDATE_RECEIPT_REQUIRED';end if;
 if r.opportunity_id is not null then
  select * into existing from public.ai_opportunity_plans where id=r.opportunity_id;
  if existing.id::text=p_plan->>'id' and existing.plan_hash=p_plan#>>'{provenance,planHash}' and existing.plan=p_plan
  then return jsonb_build_object('allowed',true,'created',false,'opportunity_id',existing.id);end if;
  return jsonb_build_object('allowed',false,'reason','STRATEGY_CANDIDATE_ALREADY_ADMITTED','opportunity_id',r.opportunity_id);
 end if;
 select * into g from public.ai_opportunity_program where id=1 for share;
 select * into run from public.ai_opportunity_runs where id=r.context_run_id;
 if not g.strategy_gpt_enabled or g.mode='OFF' or g.approved_by is null or g.valid_until<=t
  or (not is_rule and (run.policy_version is distinct from g.version or run.mode is distinct from g.mode))
  or g.source_use is distinct from '{"kind":"COMMERCIAL"}'::jsonb
 then return jsonb_build_object('allowed',false,'reason','STRATEGY_GPT_PROGRAM_INACTIVE');end if;
 if not ((r.candidate->>'track'='SCALP' and g.scalp_enabled) or (r.candidate->>'track'='INTRADAY' and g.intraday_enabled) or (r.candidate->>'track'='SWING' and g.swing_enabled))
  or not(r.candidate->>'market'=any(g.enabled_markets)) then return jsonb_build_object('allowed',false,'reason','STRATEGY_GPT_TRACK_OR_MARKET_DISABLED');end if;
 if hashibot_private.strategy_gpt_admission_valid(r.candidate,r.admission,t) is distinct from true
 then return jsonb_build_object('allowed',false,'reason','STRATEGY_CANDIDATE_ECONOMICS_NOT_CURRENT');end if;
 if is_rule then
  if g.mode<>'PUBLISH' or p_plan->'policyVersion' is distinct from to_jsonb(g.version)
   or hashibot_private.owner_vip_trial_ready(r.candidate->>'market',r.candidate->>'symbol') is distinct from true
   or not exists(select from hashibot_private.ai_market_rights where venue='BYBIT' and valid_until>t)
   or t>=to_timestamp((r.candidate->>'confirmedAt')::numeric/1000)+interval '90 seconds'
   or hashibot_private.owner_rule_receipt_valid(p_plan,r) is distinct from true
   then return jsonb_build_object('allowed',false,'reason','OWNER_RULE_SCOPE_OR_RECEIPT_REQUIRED'); end if;
 else
 -- Explicit named permission from the same completed review is essential.
 if (r.candidate->>'strategyId')=any(hashibot_private.owner_vip_methods()) then
  if hashibot_private.owner_vip_trial_ready(r.candidate->>'market',r.candidate->>'symbol') is distinct from true
   or hashibot_private.strategy_gpt_candidate_valid(r.candidate,r.observation) is distinct from true
   or t>=to_timestamp((r.candidate->>'confirmedAt')::numeric/1000)+interval '90 seconds'
   or (run.input->'strategyIds' ? (r.candidate->>'strategyId')) is distinct from true
   or p_plan->'management' is distinct from r.candidate->'management'
   or not exists(select 1 from jsonb_array_elements(run.response->'reviews') v
     cross join lateral jsonb_array_elements(run.input->'observations') chart
     where v->>'symbol'=r.candidate->>'symbol' and v->>'sourceIdentity'=r.candidate#>>'{source,identity}'
      and v->>'market'=r.candidate->>'market' and v->>'decision'='APPROVE'
      and v->'setups' ? concat_ws(':',r.candidate->>'track',r.candidate->>'strategyId',r.candidate->>'side')
      and v->'evidenceIds' ? (chart->>'id') and chart->>'sourceSymbol'=r.candidate->>'sourceSymbol'
      and chart->>'frame'=r.candidate->>'timeframe' and chart->>'identity'=r.candidate#>>'{source,identity}')
  then return jsonb_build_object('allowed',false,'reason','OWNER_DEMO_SCOPE_OR_REVIEW_REQUIRED');end if;
 end if;
 decision:=hashibot_private.strategy_gpt_context_decision(r.context_run_id,r.candidate,(r.admission->>'entryPrice')::numeric,t);
 if decision->>'decision' is distinct from 'APPROVE' or r.context_decision<>'APPROVE' then return jsonb_build_object('allowed',false,'reason',decision->>'reason');end if;
 end if;
 if p_plan_canonical is null or octet_length(p_plan_canonical)>16384 or p_plan_canonical::jsonb is distinct from jsonb_set(p_plan,'{provenance,planHash}','""')
  or encode(sha256(convert_to(p_plan_canonical,'UTF8')),'hex') is distinct from p_plan#>>'{provenance,planHash}'
  or p_plan#>>'{collaboration,candidateKey}' is distinct from r.candidate_key
  or hashibot_private.strategy_gpt_plan_receipt_valid(p_plan,false) is distinct from true
  or jsonb_typeof(p_plan#>'{collaboration,candidateCreatedAt}') is distinct from 'string'
  or (p_plan#>>'{collaboration,candidateCreatedAt}')::timestamptz not between greatest(r.created_at-interval '30 seconds',to_timestamp((r.candidate->>'confirmedAt')::numeric/1000)) and t
  or jsonb_typeof(p_plan->'expiresAt') is distinct from 'string'
  or exists(select 1 from unnest(array['maxSpreadBps','maxFundingBps']) k where jsonb_typeof(p_plan->'decision'->k) is distinct from 'number' or (p_plan->'decision'->>k)::numeric<=0)
  or (p_plan->>'expiresAt')::timestamptz<=t or (p_plan#>>'{decision,maxSpreadBps}')::numeric>10 or (p_plan#>>'{decision,maxFundingBps}')::numeric>30
 then raise exception 'STRATEGY_GPT_PLAN_BINDING_INVALID';end if;
 id_value:=(p_plan->>'id')::uuid;hash_value:=p_plan#>>'{provenance,planHash}';
 quote_at:=to_timestamp((r.admission#>>'{evidence,quote,observedAt}')::numeric/1000);
 if not(p_state ?& array['schema','opportunityId','planHash','version','status','lastClosedAt','confirmedAt','entryObservedAt','entryPrice','tp1Reached','tp1ReachedAt','closedAt','closeReason','evaluatedAt','holdReason'])
  or jsonb_typeof(p_state->'evaluatedAt') is distinct from 'string'
  or p_state->>'schema' is distinct from 'ai-opportunity-state/v1' or p_state->>'opportunityId' is distinct from id_value::text
  or p_state->>'planHash' is distinct from hash_value or p_state->'version' is distinct from '1'::jsonb or p_state->>'status' is distinct from 'ACTIVE'
  or p_state->>'lastClosedAt' is distinct from p_plan#>>'{source,closedAt}' or p_state->>'confirmedAt' is distinct from p_plan#>>'{source,closedAt}'
  or (p_state->>'entryObservedAt')::timestamptz is distinct from quote_at or p_state->'entryPrice' is distinct from r.admission->'entryPrice'
  or p_state->'tp1Reached' is distinct from 'false'::jsonb or p_state->'tp1ReachedAt' is distinct from 'null'::jsonb
  or p_state->'closedAt' is distinct from 'null'::jsonb or p_state->'closeReason' is distinct from 'null'::jsonb or p_state->'holdReason' is distinct from 'null'::jsonb
  or (p_state->>'evaluatedAt')::timestamptz not between greatest(quote_at,(p_plan#>>'{collaboration,candidateCreatedAt}')::timestamptz) and t
  or p_event->>'id' is distinct from id_value::text||':ACTIVE:'||(r.admission#>>'{evidence,quote,observedAt}')
  or p_event->>'opportunityId' is distinct from id_value::text or p_event->>'planHash' is distinct from hash_value or p_event->>'type' is distinct from 'ACTIVE'
  or p_event->'stateVersion' is distinct from '1'::jsonb or (p_event->>'at')::timestamptz is distinct from quote_at
  or p_event->'price' is distinct from r.admission->'entryPrice' or length(coalesce(p_event->>'reason','')) not between 8 and 1000
 then raise exception 'STRATEGY_GPT_ACTIVE_STATE_INVALID';end if;
 if p_plan->>'track'='SWING' and p_plan->>'market'='forex' and not hashibot_private.forex_weekend_horizon_allowed('forex',t,t+(p_plan->>'maxHoldBars')::integer*interval '1 hour',p_plan->>'symbol')
 then return jsonb_build_object('allowed',false,'reason','AI_SWING_WEEKEND_RISK');end if;
 profile_id:=(case p_plan->>'market' when 'crypto' then 'SIGNAL_CRYPTO' else 'SIGNAL_FOREX' end);
 select * into catalog from public.ai_standard_consumer_catalog where id=1;
 profile:=hashibot_private.ai_standard_profile(profile_id);
 if p_plan#>'{consumerProfile,revision}' is distinct from to_jsonb(catalog.revision)
  or (p_plan->>'track'<>'SWING' and not(profile->'allowedTracks' ? (p_plan->>'track')))
  or (p_plan->>'maxHoldBars')::numeric*(case p_plan->>'timeframe' when '5m' then 300 when '15m' then 900 else 3600 end)>
   (case p_plan->>'track' when 'SWING' then 259200 else coalesce((profile->'maximumHoldingSeconds'->>(p_plan->>'track'))::numeric,0) end)
 then return jsonb_build_object('allowed',false,'reason','STRATEGY_GPT_CONSUMER_PROFILE_NOT_CURRENT');end if;
 demand:=public.ai_consumer_profile_demand(g.mode='SHADOW');
 if not exists(select 1 from jsonb_array_elements(demand->'scopes') s where s->>'profileId'=profile_id and s->'symbols' ? (p_plan->>'symbol'))
 then return jsonb_build_object('allowed',false,'reason','STRATEGY_GPT_NO_SIGNAL_DEMAND');end if;
 perform pg_advisory_xact_lock(hashtextextended('ai-symbol:VIP_STRATEGY:'||(p_plan->>'market')||':'||(p_plan->>'symbol'),0));
 if g.mode='PUBLISH' and (hashibot_private.ai_legacy_symbol_occupied(p_plan->>'symbol') or exists(select 1 from public.ai_opportunity_plans a
  where a.mode='PUBLISH' and a.plan->>'origin'='STRATEGY_GPT' and a.status in('WATCH','ARMED','ACTIVE') and a.plan->>'market'=p_plan->>'market' and a.plan->>'symbol'=p_plan->>'symbol'))
 then return jsonb_build_object('allowed',false,'reason','AI_OPPORTUNITY_EXISTING_SIGNAL_OCCUPIES_SYMBOL');end if;
 if g.mode='PUBLISH' and g.free_sample_every>0 and not ((r.candidate->>'strategyId')=any(hashibot_private.owner_vip_methods())) then
  select count(*)+1 into n from public.ai_opportunity_plans where mode='PUBLISH'
   and not (coalesce(plan#>>'{collaboration,strategyId}','')=any(hashibot_private.owner_vip_methods())) and created_at>=date_trunc('day',t at time zone 'Africa/Nairobi') at time zone 'Africa/Nairobi';
  sampled:=mod(n,g.free_sample_every)=0;
 end if;
 begin
  insert into public.ai_opportunity_plans(id,plan_hash,plan,state,status,version,policy_version,mode,run_id,free_sampled)
   values(id_value,hash_value,p_plan,p_state,'ACTIVE',1,g.version,g.mode,case when is_rule then null else run.id end,sampled);
  insert into public.ai_opportunity_events(id,opportunity_id,plan_hash,event_type,occurred_at,version,event,state)
   values(p_event->>'id',id_value,hash_value,'ACTIVE',quote_at,1,p_event,p_state);
  update hashibot_private.strategy_gpt_candidates set opportunity_id=id_value,updated_at=t where candidate_key=r.candidate_key;
  -- Actual entry and room quota are one transaction. A held entry never leaves
  -- an occupying plan or consumes a comparison/shadow slot.
  if g.mode='PUBLISH' then
   proof:=public.ai_opportunity_publication_truth(p_event->>'id',(case p_plan->>'market' when 'crypto' then 'vip_crypto' else 'vip_forex_gold' end));
   if proof->>'allowed' is distinct from 'true' then raise exception using errcode='PZ001',message=coalesce(proof->>'reason','STRATEGY_GPT_PUBLICATION_HELD');end if;
  end if;
 exception when sqlstate 'PZ001' then
  get stacked diagnostics reason=MESSAGE_TEXT;
  return jsonb_build_object('allowed',false,'reason',reason);
 end;
 return jsonb_build_object('allowed',true,'created',true,'opportunity_id',id_value);
end$function$;

CREATE OR REPLACE FUNCTION public.ai_opportunity_publication_truth_before_weekend(p_event_id text, p_destination text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.ai_opportunity_plans;e public.ai_opportunity_events;r hashibot_private.strategy_gpt_candidates;decision jsonb;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into e from public.ai_opportunity_events where id=p_event_id;
 select * into a from public.ai_opportunity_plans where id=e.opportunity_id;
 if a.plan->>'origin'='STRATEGY_GPT' then
  if hashibot_private.strategy_gpt_plan_receipt_valid(a.plan,true) is distinct from true then return jsonb_build_object('allowed',false,'reason','STRATEGY_GPT_COLLABORATION_UNPROVED');end if;
  if e.event_type='ACTIVE' then
   if clock_timestamp()>=(a.state->>'entryObservedAt')::timestamptz+interval '90 seconds'
   then return jsonb_build_object('allowed',false,'reason','STRATEGY_GPT_PUBLICATION_QUOTE_EXPIRED');end if;
   select * into r from hashibot_private.strategy_gpt_candidates where opportunity_id=a.id;
   if a.plan#>>'{collaboration,schema}'='owner-rule/v1' then
    if a.run_id is not null or a.free_sampled is distinct from false
     or hashibot_private.owner_vip_trial_ready(a.plan->>'market',a.plan->>'symbol') is distinct from true
     then return jsonb_build_object('allowed',false,'reason','OWNER_RULE_VIP_ONLY');end if;
   else
   decision:=hashibot_private.strategy_gpt_context_decision(r.context_run_id,r.candidate,(r.admission->>'entryPrice')::numeric,clock_timestamp());
   if decision->>'decision' is distinct from 'APPROVE' then return jsonb_build_object('allowed',false,'reason',decision->>'reason');end if;
   end if;
  elsif e.event_type='WATCH' then return jsonb_build_object('allowed',false,'reason','STRATEGY_GPT_CONFIRMED_SIGNALS_ONLY');end if;
 elsif e.event_type in('WATCH','ACTIVE') and (select strategy_gpt_enabled from public.ai_opportunity_program where id=1) then
  return jsonb_build_object('allowed',false,'reason','STRATEGY_GPT_REPLACES_ORIGINAL_SIGNAL_DISCOVERY');
 end if;
 return public.ai_opportunity_publication_truth_before_strategy_gpt(p_event_id,p_destination);
end$function$;

CREATE OR REPLACE FUNCTION public.ai_opportunity_publication_truth_before_profiles(p_event_id text, p_destination text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare a public.ai_opportunity_plans;e public.ai_opportunity_events;r public.ai_opportunity_runs;g public.ai_generation_requests;p public.ai_opportunity_program;t timestamptz:=clock_timestamp();parent_type text;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into e from public.ai_opportunity_events where id=p_event_id;
 if not found then return jsonb_build_object('allowed',false,'reason','AI_OPPORTUNITY_EVENT_MISSING');end if;
 select * into a from public.ai_opportunity_plans where id=e.opportunity_id;
 select * into r from public.ai_opportunity_runs where id=a.run_id;
 select * into g from public.ai_generation_requests where id=r.generation_id;
 if a.plan#>>'{collaboration,schema}'='owner-rule/v1' then
  if a.mode is distinct from 'PUBLISH' or a.plan_hash is distinct from e.plan_hash or a.run_id is not null
   or a.free_sampled is distinct from false or p_destination='free'
   or hashibot_private.strategy_gpt_plan_receipt_valid(a.plan,true) is distinct from true
   then return jsonb_build_object('allowed',false,'reason','OWNER_RULE_SOURCE_UNPROVED');end if;
 elsif a.mode<>'PUBLISH' or r.status<>'COMPLETE' or g.operation is distinct from 'ai_opportunity_generation' or g.status is distinct from 'SUCCEEDED' or g.provider is distinct from 'openai' or g.request_key is distinct from 'ai-opportunity:'||r.input_hash or a.plan_hash is distinct from e.plan_hash or a.plan->'provenance'->>'responseId' is distinct from g.response_id then return jsonb_build_object('allowed',false,'reason','AI_OPPORTUNITY_SOURCE_UNPROVED');end if;
 if p_destination='admin' and e.event_type='DATA_GAP' then
   return jsonb_build_object('allowed',true,'plan',a.plan,'event',e.event,'state',e.state,'current_status',a.status,'free_sampled',false);
 end if;
 if p_destination not in('free','vip_crypto','vip_forex_gold') or (p_destination='free' and (not a.free_sampled or not exists(select 1 from public.vip_free_samples where setup_id='ai-opportunity:'||a.id))) or (p_destination<>'free' and p_destination is distinct from (case a.plan->>'market' when 'crypto' then 'vip_crypto' when 'forex' then 'vip_forex_gold' end)) or e.event_type in('ARMED','DATA_GAP') then return jsonb_build_object('allowed',false,'reason','AI_OPPORTUNITY_DESTINATION_INVALID');end if;
 if e.event_type in('WATCH','ACTIVE') then
  select * into p from public.ai_opportunity_program where id=1;
  if p.mode<>'PUBLISH' or p.version<>a.policy_version or p.valid_until<=t or (a.plan->>'expiresAt')::timestamptz<=t or a.status is distinct from e.event_type or (e.event_type='ACTIVE' and t>=(a.state->>'confirmedAt')::timestamptz+(case when a.plan->>'origin'='STRATEGY_GPT' then interval '5 minutes' else interval '90 seconds' end)) then return jsonb_build_object('allowed',false,'reason','AI_OPPORTUNITY_ENTRY_SUPERSEDED_OR_EXPIRED');end if;
  if hashibot_private.ai_legacy_symbol_occupied(a.plan->>'symbol') then return jsonb_build_object('allowed',false,'reason','AI_OPPORTUNITY_EXISTING_SIGNAL_OCCUPIES_SYMBOL');end if;
 else
  parent_type:=case when e.event_type in('INVALIDATED','EXPIRED') and a.state->>'entryPrice' is null then 'WATCH' else 'ACTIVE' end;
  if not exists(select 1 from public.ai_opportunity_events parent join public.canonical_lifecycle_events ce on ce.event_key='ai-opportunity:'||parent.id join public.signal_publication_work work on work.entity_id=ce.id and work.event_type='AI_OPPORTUNITY' join public.canonical_telegram_delivery_parts part on part.publication_work_id=work.id join public.telegram_audience_configuration room on room.audience=upper(work.destination) and room.chat_id=part.telegram_chat_id where parent.opportunity_id=a.id and parent.event_type=parent_type and work.destination=p_destination and room.enabled and room.bot_permission_verified_at is not null and part.state='DELIVERED' and part.telegram_message_id is not null) then return jsonb_build_object('allowed',false,'reason','AI_OPPORTUNITY_PARENT_UNDELIVERED');end if;
 end if;
 return jsonb_build_object('allowed',true,'plan',a.plan,'event',e.event,'state',e.state,'current_status',a.status,'free_sampled',a.free_sampled);
end$function$;

CREATE OR REPLACE FUNCTION hashibot_private.ai_plan_source_use(p_opportunity uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'hashibot_private'
AS $function$
 select case when o.run_id is null and o.mode='PUBLISH' and o.free_sampled is false
  and o.plan#>>'{collaboration,schema}'='owner-rule/v1'
  and hashibot_private.strategy_gpt_plan_receipt_valid(o.plan,true) is true then '{"kind":"COMMERCIAL"}'::jsonb
 when o.plan#>>'{provenance,inputHash}'=r.input_hash
  then coalesce(r.input->'sourceUse','{"kind":"COMMERCIAL"}') else '{"kind":"INVALID"}'::jsonb end
 from ai_opportunity_plans o left join ai_opportunity_runs r on r.id=o.run_id where o.id=p_opportunity
$function$;

CREATE OR REPLACE FUNCTION public.ai_market_context(p_symbols text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'hashibot_private'
AS $function$declare g ai_opportunity_program;r jsonb;begin
 r:=public.ai_market_context_before_private_source(p_symbols);select * into g from ai_opportunity_program where id=1;
 return r||jsonb_build_object('ownerVip',jsonb_build_object('schema','owner-vip-rule/v1','authority','owner-rule/v1',
  'crypto',hashibot_private.owner_vip_trial_ready('crypto',null),
  'forex',hashibot_private.owner_vip_trial_ready('forex',null)),'sourceUse',g.source_use,'privateScopeAllowed',g.mode in('SHADOW','PUBLISH') and g.bybit_first
  and g.enabled_markets=array['crypto'] and g.valid_until>clock_timestamp() and ai_private_demo_scope_current(g.source_use,null,g.mode='PUBLISH'));
end$function$;

commit;
