begin;

-- New subscriber-only source. Deployment does not activate it. Its real GPT
-- context requests share the existing money/token ledger, but not the original
-- AI account source's cadence counter. No second fake generation is created.
alter table public.ai_opportunity_program add column strategy_gpt_enabled boolean not null default false;
alter table public.ai_opportunity_program add column strategy_gpt_forex_costs jsonb;
drop index public.ai_opportunity_one_live_symbol;
create unique index ai_opportunity_one_live_symbol on public.ai_opportunity_plans(
 ((case plan->>'origin' when 'STRATEGY_GPT' then 'VIP_STRATEGY' else 'ORIGINAL' end)),(plan->>'market'),(plan->>'symbol'))
 where mode='PUBLISH' and status in('WATCH','ARMED','ACTIVE');

create table hashibot_private.strategy_gpt_candidates(
 candidate_key text primary key check(length(candidate_key) between 1 and 700),
 candidate_hash text not null check(candidate_hash~'^[a-f0-9]{64}$'),
 candidate jsonb not null, candidate_canonical text not null,
 observation jsonb not null, observation_hash text not null check(observation_hash~'^[a-f0-9]{64}$'),observation_canonical text not null,
 baseline_admission jsonb not null,admission jsonb not null,
 baseline_context_run_id uuid references public.ai_opportunity_runs(id),
 baseline_context_decision text not null check(baseline_context_decision in('APPROVE','HOLD')),baseline_context_reason text not null,
 context_run_id uuid references public.ai_opportunity_runs(id),
 context_decision text not null check(context_decision in('APPROVE','HOLD')),context_reason text not null,
 created_at timestamptz not null default clock_timestamp(),updated_at timestamptz not null default clock_timestamp(),
 opportunity_id uuid unique references public.ai_opportunity_plans(id),
 outcome jsonb not null default '{"state":"PENDING","final":false,"basis":"REFERENCE_BARS_NOT_PROVIDER_FILLS"}',
 check(octet_length(candidate_canonical)<=24000 and octet_length(observation_canonical)<=100000),
 check(octet_length(admission::text)<=16000 and octet_length(baseline_admission::text)<=16000)
);
create index strategy_gpt_candidates_created on hashibot_private.strategy_gpt_candidates(created_at);
alter table hashibot_private.strategy_gpt_candidates enable row level security;
revoke all on hashibot_private.strategy_gpt_candidates from public,anon,authenticated,service_role;

create function hashibot_private.strategy_gpt_candidate_history() returns trigger
language plpgsql security invoker set search_path='' as $$begin
 if tg_op='DELETE' then raise exception 'STRATEGY_GPT_CANDIDATE_HISTORY_IMMUTABLE';end if;
 if (new.candidate_key,new.candidate_hash,new.candidate,new.candidate_canonical,new.observation,new.observation_hash,new.observation_canonical,new.baseline_admission,new.baseline_context_run_id,new.baseline_context_decision,new.baseline_context_reason,new.created_at)
  is distinct from (old.candidate_key,old.candidate_hash,old.candidate,old.candidate_canonical,old.observation,old.observation_hash,old.observation_canonical,old.baseline_admission,old.baseline_context_run_id,old.baseline_context_decision,old.baseline_context_reason,old.created_at)
  or (old.opportunity_id is not null and (new.opportunity_id,new.admission,new.context_run_id,new.context_decision,new.context_reason)
   is distinct from (old.opportunity_id,old.admission,old.context_run_id,old.context_decision,old.context_reason))
 then raise exception 'STRATEGY_GPT_CANDIDATE_HISTORY_IMMUTABLE';end if;
 return new;
end$$;
create trigger strategy_gpt_candidate_history before update or delete on hashibot_private.strategy_gpt_candidates
 for each row execute function hashibot_private.strategy_gpt_candidate_history();
revoke all on function hashibot_private.strategy_gpt_candidate_history() from public,anon,authenticated,service_role;

create function public.begin_strategy_gpt_context(p_input_hash text,p_source_key text,p_input jsonb,p_input_canonical text,p_policy_version integer,p_source_canonical text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare g public.ai_opportunity_program;r public.ai_opportunity_runs;c public.ai_standard_consumer_catalog;
 t timestamptz:=clock_timestamp();d jsonb;s jsonb;o jsonb;b jsonb;last_at numeric;observed_market text;start_at timestamptz;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into g from public.ai_opportunity_program where id=1 for update;
 if not g.strategy_gpt_enabled or g.mode='OFF' or g.approved_by is null or g.valid_until<=t or g.version is distinct from p_policy_version
 then return jsonb_build_object('state','HELD','reason','STRATEGY_GPT_PROGRAM_INACTIVE');end if;
 if g.source_use is distinct from '{"kind":"COMMERCIAL"}'::jsonb or p_input->'sourceUse' is distinct from g.source_use
 then raise exception 'STRATEGY_GPT_COMMERCIAL_SOURCE_REQUIRED';end if;
 if not(p_input ?& array['schema','sourceUse','asOf','expiresAt','contextExpiresAt','policyVersion','consumerScopes','consumerCatalog','observations','enabledTracks','strategyIds'])
  or p_input_hash is null or p_input_hash!~'^[a-f0-9]{64}$' or p_source_key is distinct from p_input_hash
  or p_input_canonical is null or octet_length(p_input_canonical)>131072 or p_input_canonical::jsonb is distinct from p_input
  or encode(sha256(convert_to(p_input_canonical,'UTF8')),'hex') is distinct from p_input_hash or p_source_canonical is distinct from p_input_canonical
  or p_input->>'schema' is distinct from 'strategy-gpt-context/v1' or (p_input->>'policyVersion')::integer is distinct from g.version
 then raise exception 'STRATEGY_GPT_CONTEXT_INPUT_INVALID';end if;
 if (p_input->>'asOf')::timestamptz not between t-interval '60 seconds' and t+interval '5 seconds'
  or (p_input->>'expiresAt')::timestamptz<=t or (p_input->>'expiresAt')::timestamptz>(p_input->>'asOf')::timestamptz+interval '5 minutes'
  or (p_input->>'contextExpiresAt')::timestamptz is distinct from (p_input->>'asOf')::timestamptz+interval '45 minutes'
  or (p_input->>'asOf') is null or (p_input->>'expiresAt') is null or (p_input->>'contextExpiresAt') is null
 then raise exception 'STRATEGY_GPT_CONTEXT_CLOCK_INVALID';end if;
 select * into c from public.ai_standard_consumer_catalog where id=1;
 if p_input->'consumerCatalog' is distinct from jsonb_build_object('revision',c.revision,'profiles',c.profiles)
  or jsonb_typeof(p_input->'consumerScopes') is distinct from 'array' or jsonb_array_length(p_input->'consumerScopes') not between 1 and 2
  or jsonb_typeof(p_input->'observations') is distinct from 'array' or jsonb_array_length(p_input->'observations') not between 1 and 120
  or jsonb_typeof(p_input->'enabledTracks') is distinct from 'array' or jsonb_array_length(p_input->'enabledTracks') not between 1 and 3
  or exists(select 1 from jsonb_array_elements_text(p_input->'enabledTracks') track where
   not ((track='SCALP' and g.scalp_enabled) or (track='INTRADAY' and g.intraday_enabled) or (track='SWING' and g.swing_enabled)))
  or p_input->'strategyIds' is distinct from '["TREND_PULLBACK","BREAKOUT_RETEST","FAILED_BREAKOUT"]'::jsonb
 then raise exception 'STRATEGY_GPT_CONTEXT_SCOPE_INVALID';end if;
 d:=public.ai_consumer_profile_demand(g.mode='SHADOW');
 for s in select * from jsonb_array_elements(p_input->'consumerScopes') loop
  if not(s ?& array['profileId','symbols']) or s->>'profileId' not in('SIGNAL_CRYPTO','SIGNAL_FOREX') or jsonb_typeof(s->'symbols') is distinct from 'array'
   or jsonb_array_length(s->'symbols') not between 1 and 40 then raise exception 'STRATEGY_GPT_SIGNAL_SCOPE_REQUIRED';end if;
  if exists(select 1 from jsonb_array_elements_text(s->'symbols') symbol where not exists(
   select 1 from jsonb_array_elements(d->'scopes') current_scope where current_scope->>'profileId'=s->>'profileId' and current_scope->'symbols' ? symbol))
  then return jsonb_build_object('state','HELD','reason','STRATEGY_GPT_CONSUMER_NOT_CURRENT');end if;
 end loop;
 for o in select * from jsonb_array_elements(p_input->'observations') loop
  observed_market:=(case o->>'channel' when 'vip_crypto' then 'crypto' when 'vip_forex_gold' then 'forex' end);
  if not(o ?& array['id','symbol','sourceSymbol','channel','frame','source','provider','identity','priceBasis','closedAt','facts','bars'])
   or observed_market is null or not(observed_market=any(g.enabled_markets)) or not exists(select 1 from public.ai_opportunity_roster roster
    where roster.enabled and roster.market=observed_market and roster.symbol=o->>'symbol' and roster.source_symbol=o->>'sourceSymbol')
   or not exists(select 1 from jsonb_array_elements(p_input->'consumerScopes') scope
    where scope->>'profileId'=(case observed_market when 'crypto' then 'SIGNAL_CRYPTO' else 'SIGNAL_FOREX' end) and scope->'symbols' ? (o->>'symbol'))
   or coalesce(o->>'id','')='' or coalesce(o->>'identity','')='' or coalesce(o->>'provider','')='' or coalesce(o->>'priceBasis','')=''
   or o->>'source' not in('BYBIT_LINEAR_KLINES','BINANCE_SPOT_KLINES','BINANCE_USDM_KLINES','SIGNAL_FOREX_READER')
   or o->>'frame' not in('5m','15m','1h','4h') or jsonb_typeof(o->'closedAt') is distinct from 'number'
   or (o->>'closedAt')::numeric>extract(epoch from t)*1000 or (o->>'closedAt')::numeric<extract(epoch from t-interval '4 hours 5 minutes')*1000
   or jsonb_typeof(o->'bars') is distinct from 'array' or jsonb_array_length(o->'bars')<>4
  then raise exception 'STRATEGY_GPT_CONTEXT_OBSERVATION_INVALID';end if;
  last_at:=null;
  for b in select * from jsonb_array_elements(o->'bars') loop
   if exists(select 1 from unnest(array['at','open','high','low','close','volume']) k where jsonb_typeof(b->k) is distinct from 'number')
    or (b->>'low')::numeric<=0 or (b->>'volume')::numeric<0 or (b->>'high')::numeric<greatest((b->>'open')::numeric,(b->>'close')::numeric)
    or (b->>'low')::numeric>least((b->>'open')::numeric,(b->>'close')::numeric) or (b->>'at')::numeric>(o->>'closedAt')::numeric
    or (last_at is not null and (b->>'at')::numeric<=last_at) then raise exception 'STRATEGY_GPT_CONTEXT_BARS_INVALID';end if;
   last_at:=(b->>'at')::numeric;
  end loop;
  if last_at is distinct from (o->>'closedAt')::numeric then raise exception 'STRATEGY_GPT_CONTEXT_BARS_INVALID';end if;
 end loop;
 select * into r from public.ai_opportunity_runs where input_hash=p_input_hash;
 if found then return jsonb_build_object('state','CACHED','run',to_jsonb(r)-'claim_token'-'input_canonical');end if;
 start_at:=date_trunc('day',t at time zone 'Africa/Nairobi') at time zone 'Africa/Nairobi';
 if (select count(*) from public.ai_opportunity_runs where input->>'schema'='strategy-gpt-context/v1' and created_at>=start_at)>=48
 then return jsonb_build_object('state','HELD','reason','STRATEGY_GPT_CONTEXT_DAILY_LIMIT');end if;
 if exists(select 1 from public.ai_opportunity_runs where input->>'schema'='strategy-gpt-context/v1' and created_at>t-interval '30 minutes')
 then return jsonb_build_object('state','HELD','reason','STRATEGY_GPT_CONTEXT_MIN_INTERVAL');end if;
 insert into public.ai_opportunity_runs(input_hash,source_key,policy_version,mode,input,input_canonical,expires_at,created_at)
 values(p_input_hash,p_source_key,g.version,g.mode,p_input,p_input_canonical,(p_input->>'expiresAt')::timestamptz,t) returning * into r;
 return jsonb_build_object('state','CLAIMED','run',to_jsonb(r));
end$$;

create function public.finish_strategy_gpt_context(p_run_id uuid,p_claim_token uuid,p_generation_id uuid,p_response jsonb,p_reason text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.ai_opportunity_runs;g public.ai_generation_requests;p public.ai_opportunity_program;t timestamptz:=clock_timestamp();v jsonb;anchor jsonb;bound_name text;bound numeric;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into r from public.ai_opportunity_runs where id=p_run_id for update;
 if not found or r.claim_token is distinct from p_claim_token or r.input->>'schema' is distinct from 'strategy-gpt-context/v1'
 then raise exception 'STRATEGY_GPT_CONTEXT_CLAIM_INVALID';end if;
 if r.status<>'PENDING' then return jsonb_build_object('state','CACHED','run_id',r.id);end if;
 if p_reason is not null then
  update public.ai_opportunity_runs set status='HELD',reason=left(p_reason,500),finished_at=t where id=r.id;
  return jsonb_build_object('state','HELD','reason',left(p_reason,500),'run_id',r.id);
 end if;
 select * into p from public.ai_opportunity_program where id=1;
 select * into g from public.ai_generation_requests where id=p_generation_id;
 if not p.strategy_gpt_enabled or p.mode<>r.mode or p.version<>r.policy_version or p.valid_until<=t or r.expires_at<=t
  or p.source_use is distinct from r.input->'sourceUse' or p.source_use is distinct from '{"kind":"COMMERCIAL"}'::jsonb
 then raise exception 'STRATEGY_GPT_CONTEXT_NOT_CURRENT';end if;
 if g.status is distinct from 'SUCCEEDED' or g.provider is distinct from 'openai' or g.operation is distinct from 'ai_opportunity_generation'
  or g.request_key is distinct from 'ai-opportunity:'||r.input_hash or p_response->>'requestKey' is distinct from g.request_key
  or p_response->>'generationId' is distinct from g.id::text or p_response->>'responseId' is distinct from g.response_id
  or p_response->>'inputHash' is distinct from r.input_hash or p_response->>'model' is distinct from g.model
  or p_response->>'promptVersion' is distinct from 'strategy-gpt-context/v1'
  or (p_response->>'generatedAt')::timestamptz not between r.created_at-interval '60 seconds' and t+interval '5 seconds'
  or p_response->>'generatedAt' is null then raise exception 'STRATEGY_GPT_PAID_RECEIPT_REQUIRED';end if;
 if jsonb_typeof(p_response->'reviews') is distinct from 'array' or jsonb_array_length(p_response->'reviews') not between 0 and 40
  or (select count(distinct (x->>'symbol',x->>'sourceIdentity')) from jsonb_array_elements(p_response->'reviews') x)<>jsonb_array_length(p_response->'reviews')
 then raise exception 'STRATEGY_GPT_CONTEXT_REVIEW_INVALID';end if;
 for v in select * from jsonb_array_elements(p_response->'reviews') loop
  if not(v ?& array['symbol','sourceIdentity','market','regime','decision','allowedSides','allowedFamilies','allowedTracks','rank','reason','evidenceIds','invalidateBelow','invalidateAbove'])
   or v->>'decision' not in('APPROVE','HOLD') or v->>'regime' not in('TREND_UP','TREND_DOWN','RANGE','DISORDERLY')
   or v->>'market' not in('crypto','forex') or exists(select 1 from unnest(array['symbol','sourceIdentity','market','regime','decision','reason']) k where jsonb_typeof(v->k) is distinct from 'string')
   or length(coalesce(v->>'reason','')) not between 8 and 600 or jsonb_typeof(v->'rank') is distinct from 'number'
   or (v->>'rank')::numeric not between 1 and 40 or (v->>'rank')::numeric<>trunc((v->>'rank')::numeric)
   or jsonb_typeof(v->'allowedSides') is distinct from 'array' or jsonb_typeof(v->'allowedFamilies') is distinct from 'array'
   or jsonb_typeof(v->'allowedTracks') is distinct from 'array' or jsonb_typeof(v->'evidenceIds') is distinct from 'array'
   or jsonb_array_length(v->'evidenceIds') not between 1 and 12
   or exists(select 1 from jsonb_array_elements_text(v->'allowedSides') x where x not in('buy','sell'))
   or exists(select 1 from jsonb_array_elements_text(v->'allowedFamilies') x where not(r.input->'strategyIds' ? x))
   or exists(select 1 from jsonb_array_elements_text(v->'allowedTracks') x where not(r.input->'enabledTracks' ? x))
   or (v->>'decision'='APPROVE' and (jsonb_array_length(v->'allowedSides')=0 or jsonb_array_length(v->'allowedFamilies')=0 or jsonb_array_length(v->'allowedTracks')=0))
   or exists(select 1 from jsonb_array_elements_text(v->'evidenceIds') eid where not exists(
    select 1 from jsonb_array_elements(r.input->'observations') o where o->>'id'=eid and o->>'symbol'=v->>'symbol' and o->>'identity'=v->>'sourceIdentity'
     and v->>'market'=(case o->>'channel' when 'vip_crypto' then 'crypto' when 'vip_forex_gold' then 'forex' end)))
   or not(v?'invalidateBelow' and v?'invalidateAbove')
   or exists(select 1 from unnest(array['invalidateBelow','invalidateAbove']) k where jsonb_typeof(v->k) not in('null','number') or (jsonb_typeof(v->k)='number' and (v->>k)::numeric<=0))
   or (jsonb_typeof(v->'invalidateBelow')='number' and jsonb_typeof(v->'invalidateAbove')='number' and (v->>'invalidateBelow')::numeric>=(v->>'invalidateAbove')::numeric)
  then raise exception 'STRATEGY_GPT_CONTEXT_REVIEW_INVALID';end if;
  select o into anchor from jsonb_array_elements(r.input->'observations') o where v->'evidenceIds' ? (o->>'id')
   order by (o->>'closedAt')::numeric desc,(case o->>'frame' when '5m' then 300000 when '15m' then 900000 when '1h' then 3600000 else 14400000 end) limit 1;
  foreach bound_name in array array['invalidateBelow','invalidateAbove'] loop
   if jsonb_typeof(v->bound_name)='number' then
    bound:=(v->>bound_name)::numeric;
    if (bound_name='invalidateBelow' and bound>=(anchor#>>'{facts,lastClose}')::numeric)
     or (bound_name='invalidateAbove' and bound<=(anchor#>>'{facts,lastClose}')::numeric)
     or not exists(select 1 from jsonb_array_elements(r.input->'observations') o cross join lateral
      (select b->>k price from jsonb_array_elements(o->'bars') b cross join unnest(array['open','high','low','close']) k
       union all select o->'facts'->>k from unnest(array['rangeHigh','rangeLow']) k) actual
      where v->'evidenceIds' ? (o->>'id') and abs(actual.price::numeric-bound)<=greatest(1,abs(bound))*0.0000000001)
    then raise exception 'STRATEGY_GPT_CONTEXT_INVALIDATION_UNOBSERVED';end if;
   end if;
  end loop;
 end loop;
 update public.ai_opportunity_runs set status='COMPLETE',generation_id=g.id,response=p_response,finished_at=t where id=r.id;
 return jsonb_build_object('state','COMPLETE','run_id',r.id,'context_expires_at',r.input->>'contextExpiresAt');
end$$;

-- Returns a concrete decision against the original real GPT response. Missing
-- context is a recorded HOLD, not a fabricated model approval or a paid retry.
create function hashibot_private.strategy_gpt_context_decision(context_id uuid,candidate jsonb,entry numeric,at_time timestamptz)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare r public.ai_opportunity_runs;g public.ai_generation_requests;p public.ai_opportunity_program;v jsonb;anchor jsonb;supplied jsonb;
begin
 select * into r from public.ai_opportunity_runs where id=context_id;
 if not found then return jsonb_build_object('decision','HOLD','reason','STRATEGY_GPT_CONTEXT_UNAVAILABLE');end if;
 select * into g from public.ai_generation_requests where id=r.generation_id;
 select * into p from public.ai_opportunity_program where id=1;
 if r.status<>'COMPLETE' or r.input->>'schema' is distinct from 'strategy-gpt-context/v1' or r.input->'sourceUse' is distinct from '{"kind":"COMMERCIAL"}'::jsonb
  or r.policy_version<>p.version or r.mode<>p.mode or not p.strategy_gpt_enabled or p.valid_until<=at_time or p.source_use is distinct from r.input->'sourceUse'
  or r.input->'consumerCatalog' is distinct from (select jsonb_build_object('revision',revision,'profiles',profiles) from public.ai_standard_consumer_catalog where id=1)
  or (r.input->>'contextExpiresAt')::timestamptz<=at_time or (r.input->>'asOf')::timestamptz>at_time
  or g.status is distinct from 'SUCCEEDED' or g.provider is distinct from 'openai' or g.operation is distinct from 'ai_opportunity_generation'
  or g.request_key is distinct from 'ai-opportunity:'||r.input_hash or r.response->>'responseId' is distinct from g.response_id
 then return jsonb_build_object('decision','HOLD','reason','STRATEGY_GPT_CONTEXT_NOT_CURRENT');end if;
 select x into v from jsonb_array_elements(r.response->'reviews') x where x->>'symbol'=candidate->>'symbol'
  and x->>'sourceIdentity'=candidate#>>'{source,identity}' and x->>'market'=candidate->>'market';
 if v is null then return jsonb_build_object('decision','HOLD','reason','STRATEGY_GPT_CONTEXT_SCOPE_MISSING');end if;
 select coalesce(jsonb_agg(o),'[]') into supplied from jsonb_array_elements(r.input->'observations') o where o->>'symbol'=candidate->>'symbol'
  and o->>'channel'=(case candidate->>'market' when 'crypto' then 'vip_crypto' else 'vip_forex_gold' end)
  and o->>'sourceSymbol'=candidate->>'sourceSymbol' and o->>'source'=candidate#>>'{source,source}'
  and o->>'provider'=candidate#>>'{source,provider}' and o->>'identity'=candidate#>>'{source,identity}' and o->>'priceBasis'=candidate#>>'{source,priceBasis}';
 if jsonb_array_length(supplied)=0 or exists(select 1 from jsonb_array_elements_text(v->'evidenceIds') eid where not exists(select 1 from jsonb_array_elements(supplied) o where o->>'id'=eid))
 then return jsonb_build_object('decision','HOLD','reason','STRATEGY_CONTEXT_SOURCE_MISMATCH');end if;
 select o into anchor from jsonb_array_elements(supplied) o where o->>'frame' in('1h','15m') order by (o->>'frame'='1h') desc,(o->>'closedAt')::numeric desc limit 1;
 if anchor is null or jsonb_typeof(anchor#>'{facts,lastClose}') is distinct from 'number' or jsonb_typeof(anchor#>'{facts,atr14}') is distinct from 'number' or (anchor#>>'{facts,atr14}')::numeric<=0
 then return jsonb_build_object('decision','HOLD','reason','STRATEGY_CONTEXT_REGIME_FRAME_REQUIRED');end if;
 if (candidate->>'confirmedAt')::numeric<(anchor->>'closedAt')::numeric then return jsonb_build_object('decision','HOLD','reason','STRATEGY_CONTEXT_CANDIDATE_PRECEDES_EVIDENCE');end if;
 if entry is not null and abs(entry-(anchor#>>'{facts,lastClose}')::numeric)>=2*(anchor#>>'{facts,atr14}')::numeric
 then return jsonb_build_object('decision','HOLD','reason','STRATEGY_CONTEXT_PRICE_DRIFT');end if;
 if v->>'decision' is distinct from 'APPROVE' or (v->'allowedSides' ? (candidate->>'side')) is distinct from true or (v->'allowedFamilies' ? (candidate->>'strategyId')) is distinct from true
  or (v->'allowedTracks' ? (candidate->>'track')) is distinct from true then return jsonb_build_object('decision','HOLD','reason',v->>'reason','review',v);end if;
 if entry is null or (jsonb_typeof(v->'invalidateBelow')='number' and entry<=(v->>'invalidateBelow')::numeric)
  or (jsonb_typeof(v->'invalidateAbove')='number' and entry>=(v->>'invalidateAbove')::numeric)
 then return jsonb_build_object('decision','HOLD','reason','STRATEGY_GPT_CONTEXT_INVALIDATED','review',v);end if;
 return jsonb_build_object('decision','APPROVE','reason',v->>'reason','review',v);
end$$;
revoke all on function hashibot_private.strategy_gpt_context_decision(uuid,jsonb,numeric,timestamptz) from public,anon,authenticated,service_role;

-- Independent, immutable strategy evidence. This validates the original source
-- bars and binds all prices; it never treats a context review as price creation.
create function hashibot_private.strategy_gpt_scheduled_closed(symbol text,at_ms numeric) returns boolean
language sql stable security invoker set search_path='' as $$
 select d=6 or (d=5 and h>=17) or (d=0 and h<(case symbol when 'XAUUSD' then 18 else 17 end)) or (symbol='XAUUSD' and d<>0 and h=17)
 from (select extract(dow from ny) d,extract(hour from ny) h from (select to_timestamp(at_ms/1000) at time zone 'America/New_York' ny) t) t;
$$;
create function hashibot_private.strategy_gpt_consecutive(c jsonb,previous_at numeric,next_at numeric,width_ms numeric) returns boolean
language plpgsql stable security invoker set search_path='' as $$declare missing numeric;sample numeric;begin
 if next_at<=previous_at or next_at-previous_at>345600000 or mod(next_at-previous_at,width_ms)<>0 then return false;end if;
 if next_at=previous_at+width_ms then return true;end if;
 if c->>'market'<>'forex' or c#>>'{source,source}'<>'SIGNAL_FOREX_READER' then return false;end if;
 missing:=previous_at;
 while missing<next_at-width_ms loop
  if not hashibot_private.strategy_gpt_scheduled_closed(c->>'symbol',missing) or not hashibot_private.strategy_gpt_scheduled_closed(c->>'symbol',missing+width_ms-1) then return false;end if;
  sample:=missing+3600000;
  while sample<missing+width_ms loop
   if not hashibot_private.strategy_gpt_scheduled_closed(c->>'symbol',sample) then return false;end if;
   sample:=sample+3600000;
  end loop;
  missing:=missing+width_ms;
 end loop;
 return true;
end$$;
create function hashibot_private.strategy_gpt_candidate_valid(c jsonb,o jsonb) returns boolean
language plpgsql stable security invoker set search_path='' as $$
declare w numeric;sgn integer;b jsonb;previous_at numeric;last_bar jsonb;begin
 if not(c ?& array['id','version','strategyId','observationId','market','symbol','sourceSymbol','timeframe','track','side','source','confirmedAt','referenceEntry','confirmationBoundary','stop','tp1','tp2','management','atr','maxHoldBars','entryExpiresAt','setupFamily','thesis','invalidationReason','evidence'])
  or exists(select 1 from unnest(array['id','version','strategyId','observationId','market','symbol','sourceSymbol','timeframe','track','side','setupFamily','thesis','invalidationReason']) k where jsonb_typeof(c->k) is distinct from 'string')
  or exists(select 1 from unnest(array['source','provider','identity','priceBasis']) k where jsonb_typeof(c->'source'->k) is distinct from 'string')
  or c->>'version'<>'1.0.0' or c->>'strategyId' not in('TREND_PULLBACK','BREAKOUT_RETEST','FAILED_BREAKOUT')
  or c->>'id' is distinct from concat_ws(':','strategy-gpt',c->>'version',c->>'strategyId',c->>'observationId',c->>'side',c->>'track')
  or c->>'setupFamily' is distinct from c->>'strategyId' or c->>'side' not in('buy','sell')
  or c->>'market' not in('crypto','forex') or c->>'timeframe' not in('5m','15m','1h')
  or c->>'track' is distinct from (case c->>'timeframe' when '5m' then 'SCALP' when '15m' then 'INTRADAY' when '1h' then 'SWING' end)
  or exists(select 1 from unnest(array['confirmedAt','referenceEntry','confirmationBoundary','stop','tp1','tp2','atr','maxHoldBars','entryExpiresAt']) k
   where jsonb_typeof(c->k) is distinct from 'number' or (c->>k)::numeric<=0 or (c->>k)::numeric>1000000000000000000)
  or c->'management' is distinct from '{"kind":"FULL_TARGET","tp1Fraction":1,"breakEvenAfterTp1":false}'::jsonb
  or c->'tp1' is distinct from c->'tp2' or c#>'{evidence,levelsChangedForEligibility}' is distinct from 'false'::jsonb
  or c#>'{evidence,sourceClose}' is distinct from c->'confirmedAt' or c#>'{evidence,atr}' is distinct from c->'atr'
  or length(coalesce(c->>'thesis','')) not between 8 and 2000 or length(coalesce(c->>'invalidationReason','')) not between 8 and 1000
 then return false;end if;
 w:=(case c->>'timeframe' when '5m' then 300000 when '15m' then 900000 else 3600000 end);
 sgn:=(case c->>'side' when 'buy' then 1 else -1 end);
 if mod((c->>'confirmedAt')::numeric,w)<>0 or (c->>'entryExpiresAt')::numeric<>(c->>'confirmedAt')::numeric+300000
  or (c->>'maxHoldBars')::numeric<>trunc((c->>'maxHoldBars')::numeric)
  or (c->>'track'='SCALP' and (c->>'maxHoldBars')::integer<>12)
  or (c->>'track'='INTRADAY' and (c->>'maxHoldBars')::integer<>16)
  or (c->>'track'='SWING' and (c->>'maxHoldBars')::integer not in(48,72))
  or sgn*((c->>'referenceEntry')::numeric-(c->>'confirmationBoundary')::numeric)<=0
  or sgn*((c->>'referenceEntry')::numeric-(c->>'stop')::numeric)<=0
  or sgn*((c->>'tp1')::numeric-(c->>'referenceEntry')::numeric)<=0 then return false;end if;
 if not(o ?& array['id','symbol','sourceSymbol','channel','frame','source','provider','identity','priceBasis','closedAt','bars'])
  or o->>'id' is distinct from c->>'observationId' or o->>'symbol' is distinct from c->>'symbol'
  or o->>'sourceSymbol' is distinct from c->>'sourceSymbol' or o->>'frame' is distinct from c->>'timeframe'
  or o->>'channel' is distinct from (case c->>'market' when 'crypto' then 'vip_crypto' else 'vip_forex_gold' end)
  or o->'closedAt' is distinct from c->'confirmedAt'
  or c->'source' is distinct from jsonb_build_object('source',o->'source','provider',o->'provider','identity',o->'identity','priceBasis',o->'priceBasis')
  or o->>'source' not in('BYBIT_LINEAR_KLINES','BINANCE_SPOT_KLINES','BINANCE_USDM_KLINES','SIGNAL_FOREX_READER')
  or length(coalesce(o->>'identity','')) not between 1 and 400 or length(coalesce(o->>'provider','')) not between 1 and 80
  or length(coalesce(o->>'priceBasis','')) not between 1 and 80 or jsonb_typeof(o->'bars') is distinct from 'array'
  or jsonb_array_length(o->'bars') not between 25 and 120 then return false;end if;
 previous_at:=null;
 for b in select * from jsonb_array_elements(o->'bars') loop
  if exists(select 1 from unnest(array['at','open','high','low','close','volume']) k where jsonb_typeof(b->k) is distinct from 'number')
   or (b->>'low')::numeric<=0 or (b->>'volume')::numeric<0 or (b->>'high')::numeric<greatest((b->>'open')::numeric,(b->>'close')::numeric)
   or (b->>'low')::numeric>least((b->>'open')::numeric,(b->>'close')::numeric) or mod((b->>'at')::numeric,w)<>0
   or (previous_at is not null and hashibot_private.strategy_gpt_consecutive(c,previous_at,(b->>'at')::numeric,w) is distinct from true) then return false;end if;
  previous_at:=(b->>'at')::numeric;last_bar:=b;
 end loop;
 return previous_at=(c->>'confirmedAt')::numeric and last_bar->'close'=c->'referenceEntry';
exception when invalid_text_representation or numeric_value_out_of_range then return false;
end$$;

-- Recompute actual quote economics. Caller-supplied eligibility, ratios, or
-- widened zones cannot replace the frozen brackets and explicit source costs.
create function hashibot_private.strategy_gpt_admission_valid(c jsonb,a jsonb,at_time timestamptz) returns boolean
language plpgsql stable security invoker set search_path='' as $$
declare e jsonb:=a->'evidence';q jsonb:=e->'quote';p jsonb:=e->'policy';book jsonb:=a->'marketEvidence';saved jsonb;
 sgn integer;entry numeric;risk numeric;reward numeric;cost numeric;spread numeric;reserve_fraction numeric;net numeric;gross numeric;
 low_bound numeric;high_bound numeric;worst numeric;worst_cost numeric;tol numeric;age numeric;funding numeric;settlements numeric;horizon numeric;
begin
 if a->'eligible' is distinct from 'true'::jsonb or a->'reasons' is distinct from '[]'::jsonb
  or e->>'schema' is distinct from 'strategy-candidate-admission/v1' or e->>'candidateId' is distinct from c->>'id'
  or e->>'observationId' is distinct from c->>'observationId' or e->'source' is distinct from c->'source'
  or e->'levelsChangedForEligibility' is distinct from 'false'::jsonb
  or q->>'sourceSymbol' is distinct from c->>'sourceSymbol' or q->>'provider' is distinct from c#>>'{source,provider}'
  or q->>'identity' is distinct from c#>>'{source,identity}' or q->>'priceBasis' is distinct from c#>>'{source,priceBasis}'
  or exists(select 1 from unnest(array['observedAt','bid','ask','tickSize']) k where jsonb_typeof(q->k) is distinct from 'number' or (q->>k)::numeric<=0)
  or exists(select 1 from unnest(array['roundTripFeeBps','slippageBps','fundingBps']) k where jsonb_typeof(p->k) is distinct from 'number' or (p->>k)::numeric not between 0 and 1000)
  or exists(select 1 from unnest(array['spreadReserveFraction','minimumNetRewardR','maximumSpreadBps','maximumAdverseAtr','quoteMaxAgeMs']) k where jsonb_typeof(p->k) is distinct from 'number')
  or (p->>'spreadReserveFraction')::numeric not between 0 and 1 or (p->>'minimumNetRewardR')::numeric not between 1 and 10
  or (p->>'maximumSpreadBps')::numeric not between 0.0000001 and 10 or (p->>'maximumAdverseAtr')::numeric not between 0.0000001 and 0.5
  or (p->>'quoteMaxAgeMs')::numeric not between 1 and 30000 or (p->>'fundingBps')::numeric>30
  or length(coalesce(p->>'costEvidenceId','')) not between 1 and 240 or a->>'costEvidenceId' is distinct from p->>'costEvidenceId'
  or jsonb_typeof(e->'evaluatedAt') is distinct from 'number'
  or (e->>'evaluatedAt')::numeric>extract(epoch from at_time)*1000 or (e->>'evaluatedAt')::numeric<(q->>'observedAt')::numeric
  or (q->>'observedAt')::numeric<(c->>'confirmedAt')::numeric or (c->>'entryExpiresAt')::numeric<=extract(epoch from at_time)*1000
 then return false;end if;
 age:=extract(epoch from at_time)*1000-(q->>'observedAt')::numeric;
 if age<0 or age>(p->>'quoteMaxAgeMs')::numeric or (q->>'ask')::numeric<(q->>'bid')::numeric then return false;end if;
 sgn:=(case c->>'side' when 'buy' then 1 else -1 end);entry:=(q->>(case sgn when 1 then 'ask' else 'bid' end))::numeric;
 if c#>>'{source,source}'='BYBIT_LINEAR_KLINES' then
  if book is null or book='null'::jsonb or book->>'symbol' is distinct from c->>'sourceSymbol'
   or book->'at' is distinct from q->'observedAt' or book->'bid' is distinct from q->'bid' or book->'ask' is distinct from q->'ask'
   or book->'tick' is distinct from q->'tickSize' or age>15000
   or p->>'costEvidenceId'<>'BYBIT_REFERENCE_11BP_FEES_5BP_SLIPPAGE_V1' or (p->>'roundTripFeeBps')::numeric<>11
   or (p->>'slippageBps')::numeric<>5 or (p->>'spreadReserveFraction')::numeric<>1
   or exists(select 1 from unnest(array['askSize','bidSize','turnover','openInterest','fundingMinutes','minQty','minValue','mark','nextFunding']) k where jsonb_typeof(book->k) is distinct from 'number' or (book->>k)::numeric<=0)
   or jsonb_typeof(book->'fundingRate') is distinct from 'number' or (book->>'nextFunding')::numeric<=extract(epoch from at_time)*1000
   or (book->>(case sgn when 1 then 'askSize' else 'bidSize' end))::numeric<(book->>'minQty')::numeric
   or (book->>(case sgn when 1 then 'askSize' else 'bidSize' end))::numeric*entry<(book->>'minValue')::numeric
   or abs((book->>'mark')::numeric-entry)/entry>0.005 then return false;end if;
  horizon:=(c->>'maxHoldBars')::numeric*(case c->>'timeframe' when '5m' then 300000 when '15m' then 900000 else 3600000 end);
  settlements:=(case when (e->>'evaluatedAt')::numeric+horizon<(book->>'nextFunding')::numeric then 0
   else 1+floor(((e->>'evaluatedAt')::numeric+horizon-(book->>'nextFunding')::numeric)/((book->>'fundingMinutes')::numeric*60000)) end);
  funding:=settlements*abs((book->>'fundingRate')::numeric)*10000;
  if abs(funding-(p->>'fundingBps')::numeric)>0.000000001 then return false;end if;
 elsif c#>>'{source,source}'='SIGNAL_FOREX_READER' and c->>'market'='forex' then
  select strategy_gpt_forex_costs into saved from public.ai_opportunity_program where id=1;
  if saved is null or exists(select 1 from unnest(array['roundTripFeeBps','slippageBps','fundingBps','costEvidenceId']) k where p->k is distinct from saved->k)
   or (p->>'spreadReserveFraction')::numeric<>(case sgn when 1 then 0 else 1 end) then return false;end if;
 else return false;end if;
 if exists(select 1 from unnest(array['entryPrice','entryLow','entryHigh','grossRewardR','netRewardR','spreadBps','modeledCostPerUnit']) k where jsonb_typeof(a->k) is distinct from 'number') then return false;end if;
 low_bound:=(a->>'entryLow')::numeric;high_bound:=(a->>'entryHigh')::numeric;tol:=greatest(1,abs(entry))*0.0000000001;
 spread:=(q->>'ask')::numeric-(q->>'bid')::numeric;reserve_fraction:=((p->>'roundTripFeeBps')::numeric+(p->>'slippageBps')::numeric+(p->>'fundingBps')::numeric)/10000;
 cost:=spread*(p->>'spreadReserveFraction')::numeric+entry*reserve_fraction;
 risk:=sgn*(entry-(c->>'stop')::numeric);reward:=sgn*((c->>'tp1')::numeric-entry);
 if risk<=0 or reward<=0 or low_bound>high_bound or entry<low_bound-tol or entry>high_bound+tol
  or sgn*(entry-(c->>'confirmationBoundary')::numeric)<=0 or spread/(q->>'bid')::numeric*10000>(p->>'maximumSpreadBps')::numeric
  or sgn*(entry-(c->>'referenceEntry')::numeric)>(p->>'maximumAdverseAtr')::numeric*(c->>'atr')::numeric+tol then return false;end if;
 net:=(reward-cost)/(risk+cost);gross:=reward/risk;
 if net+0.0000000001<(p->>'minimumNetRewardR')::numeric or abs((a->>'entryPrice')::numeric-entry)>tol
  or abs((a->>'modeledCostPerUnit')::numeric-cost)>tol or abs((a->>'netRewardR')::numeric-net)>0.0000001
  or abs((a->>'grossRewardR')::numeric-gross)>0.0000001 or abs((a->>'spreadBps')::numeric-spread/(q->>'bid')::numeric*10000)>0.0000001 then return false;end if;
 -- Both ends must retain original bracket/confirmation and the adverse end must
 -- independently satisfy the same cost equation. An arbitrary widened zone fails.
 if sgn*(low_bound-(c->>'confirmationBoundary')::numeric)<=0 and sgn=1
  or sgn*(high_bound-(c->>'confirmationBoundary')::numeric)<=0 and sgn=-1
  or least(low_bound,high_bound)<=least((c->>'stop')::numeric,(c->>'tp1')::numeric)
  or greatest(low_bound,high_bound)>=greatest((c->>'stop')::numeric,(c->>'tp1')::numeric) then return false;end if;
 worst:=(case sgn when 1 then high_bound else low_bound end);worst_cost:=spread*(p->>'spreadReserveFraction')::numeric+worst*reserve_fraction;
 return sgn*(worst-(c->>'referenceEntry')::numeric)<=(p->>'maximumAdverseAtr')::numeric*(c->>'atr')::numeric+tol
  and (sgn*((c->>'tp1')::numeric-worst)-worst_cost)/(sgn*(worst-(c->>'stop')::numeric)+worst_cost)+0.0000000001>=(p->>'minimumNetRewardR')::numeric;
exception when invalid_text_representation or numeric_value_out_of_range or division_by_zero then return false;
end$$;

create function public.record_strategy_gpt_candidate(p_candidate_key text,p_candidate_hash text,p_candidate jsonb,p_candidate_canonical text,
 p_observation jsonb,p_observation_canonical text,p_admission jsonb,p_context_run_id uuid,p_context_decision text,p_context_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r hashibot_private.strategy_gpt_candidates;g public.ai_opportunity_program;decision jsonb;t timestamptz:=clock_timestamp();entry numeric;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if p_candidate_key is distinct from p_candidate->>'id' or p_candidate_hash is null or p_candidate_hash!~'^[a-f0-9]{64}$'
  or p_candidate_canonical is null or p_candidate_canonical::jsonb is distinct from p_candidate
  or encode(sha256(convert_to(p_candidate_canonical,'UTF8')),'hex') is distinct from p_candidate_hash
  or p_observation_canonical is null or p_observation_canonical::jsonb is distinct from p_observation
  or hashibot_private.strategy_gpt_candidate_valid(p_candidate,p_observation) is distinct from true
  or (p_candidate->>'confirmedAt')::numeric>extract(epoch from t)*1000 then raise exception 'STRATEGY_CANDIDATE_SOURCE_INVALID';end if;
 select * into g from public.ai_opportunity_program where id=1;
 if not g.strategy_gpt_enabled or g.mode='OFF' or g.source_use is distinct from '{"kind":"COMMERCIAL"}'::jsonb
 then raise exception 'STRATEGY_GPT_PROGRAM_INACTIVE';end if;
 if not exists(select 1 from public.ai_opportunity_roster where enabled and market=p_candidate->>'market' and symbol=p_candidate->>'symbol' and source_symbol=p_candidate->>'sourceSymbol')
 then raise exception 'STRATEGY_CANDIDATE_ROSTER_INVALID';end if;
 if jsonb_typeof(p_admission->'eligible') is distinct from 'boolean' or jsonb_typeof(p_admission->'reasons') is distinct from 'array'
  or (p_admission->'eligible'='false'::jsonb and jsonb_array_length(p_admission->'reasons')=0)
  or p_context_decision is null or p_context_decision not in('APPROVE','HOLD') or length(coalesce(p_context_reason,'')) not between 1 and 1000
 then raise exception 'STRATEGY_CANDIDATE_DECISION_INVALID';end if;
 if p_admission->'eligible'='true'::jsonb and hashibot_private.strategy_gpt_admission_valid(p_candidate,p_admission,t) is distinct from true
 then raise exception 'STRATEGY_CANDIDATE_ECONOMICS_INVALID';end if;
 entry:=(case when jsonb_typeof(p_admission->'entryPrice')='number' then (p_admission->>'entryPrice')::numeric else (p_candidate->>'referenceEntry')::numeric end);
 decision:=hashibot_private.strategy_gpt_context_decision(p_context_run_id,p_candidate,entry,t);
 if p_context_decision='APPROVE' and (decision->>'decision' is distinct from 'APPROVE' or p_context_reason is distinct from decision->>'reason')
 then raise exception 'STRATEGY_CONTEXT_APPROVAL_UNPROVED';end if;
 perform pg_advisory_xact_lock(hashtextextended('strategy-candidate:'||p_candidate_key,0));
 select * into r from hashibot_private.strategy_gpt_candidates where candidate_key=p_candidate_key for update;
 if found then
  if (r.candidate_hash,r.candidate,r.observation) is distinct from (p_candidate_hash,p_candidate,p_observation)
  then raise exception 'STRATEGY_CANDIDATE_HISTORY_IMMUTABLE';end if;
  if r.opportunity_id is null then
   update hashibot_private.strategy_gpt_candidates set admission=p_admission,context_run_id=p_context_run_id,context_decision=p_context_decision,
    context_reason=p_context_reason,updated_at=t where candidate_key=p_candidate_key returning * into r;
  end if;
 else
  insert into hashibot_private.strategy_gpt_candidates(candidate_key,candidate_hash,candidate,candidate_canonical,observation,observation_hash,observation_canonical,baseline_admission,admission,baseline_context_run_id,baseline_context_decision,baseline_context_reason,context_run_id,context_decision,context_reason,created_at,updated_at)
   values(p_candidate_key,p_candidate_hash,p_candidate,p_candidate_canonical,p_observation,encode(sha256(convert_to(p_observation_canonical,'UTF8')),'hex'),p_observation_canonical,p_admission,p_admission,p_context_run_id,p_context_decision,p_context_reason,p_context_run_id,p_context_decision,p_context_reason,t,t) returning * into r;
 end if;
 return jsonb_build_object('candidate_key',r.candidate_key,'candidate_hash',r.candidate_hash,'context_decision',r.context_decision,'context_reason',r.context_reason,'opportunity_id',r.opportunity_id);
end$$;
revoke all on function hashibot_private.strategy_gpt_scheduled_closed(text,numeric),hashibot_private.strategy_gpt_consecutive(jsonb,numeric,numeric,numeric),hashibot_private.strategy_gpt_candidate_valid(jsonb,jsonb),hashibot_private.strategy_gpt_admission_valid(jsonb,jsonb,timestamptz) from public,anon,authenticated,service_role;

create function hashibot_private.strategy_gpt_plan_receipt_valid(p jsonb,require_admitted boolean default true) returns boolean
language plpgsql stable security invoker set search_path='' as $$
declare r hashibot_private.strategy_gpt_candidates;run public.ai_opportunity_runs;g public.ai_generation_requests;c jsonb;v jsonb;collab jsonb:=p->'collaboration';
begin
 select * into r from hashibot_private.strategy_gpt_candidates where candidate_key=collab->>'candidateKey';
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
  or exists(select 1 from unnest(array['market','symbol','sourceSymbol','timeframe','track','side','stop','tp1','tp2','management','maxHoldBars','setupFamily','thesis','invalidationReason']) k where p->k is distinct from c->k)
  or p->'evidenceIds' is distinct from jsonb_build_array(c->>'observationId')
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
  or abs((p#>>'{decision,rewardR}')::numeric-abs((c->>'tp1')::numeric-(c->>'referenceEntry')::numeric)/abs((c->>'referenceEntry')::numeric-(c->>'stop')::numeric))>0.0000001
 then return false;end if;
 return v->>'decision'='APPROVE' and v->>'reason'=r.context_reason and v->'allowedSides' ? (c->>'side')
  and v->'allowedFamilies' ? (c->>'strategyId') and v->'allowedTracks' ? (c->>'track');
exception when invalid_text_representation or numeric_value_out_of_range then return false;
end$$;
revoke all on function hashibot_private.strategy_gpt_plan_receipt_valid(jsonb,boolean) from public,anon,authenticated,service_role;

create function public.admit_strategy_gpt_opportunity(p_candidate_key text,p_plan jsonb,p_plan_canonical text,p_state jsonb,p_event jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r hashibot_private.strategy_gpt_candidates;g public.ai_opportunity_program;run public.ai_opportunity_runs;catalog public.ai_standard_consumer_catalog;
 t timestamptz:=clock_timestamp();decision jsonb;demand jsonb;proof jsonb;id_value uuid;hash_value text;existing public.ai_opportunity_plans;
 quote_at timestamptz;profile_id text;profile jsonb;sampled boolean:=false;n bigint;reason text;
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
 if not g.strategy_gpt_enabled or g.mode='OFF' or g.approved_by is null or g.valid_until<=t or run.policy_version is distinct from g.version
  or run.mode is distinct from g.mode or g.source_use is distinct from '{"kind":"COMMERCIAL"}'::jsonb
 then return jsonb_build_object('allowed',false,'reason','STRATEGY_GPT_PROGRAM_INACTIVE');end if;
 if not ((r.candidate->>'track'='SCALP' and g.scalp_enabled) or (r.candidate->>'track'='INTRADAY' and g.intraday_enabled) or (r.candidate->>'track'='SWING' and g.swing_enabled))
  or not(r.candidate->>'market'=any(g.enabled_markets)) then return jsonb_build_object('allowed',false,'reason','STRATEGY_GPT_TRACK_OR_MARKET_DISABLED');end if;
 if hashibot_private.strategy_gpt_admission_valid(r.candidate,r.admission,t) is distinct from true
 then return jsonb_build_object('allowed',false,'reason','STRATEGY_CANDIDATE_ECONOMICS_NOT_CURRENT');end if;
 decision:=hashibot_private.strategy_gpt_context_decision(r.context_run_id,r.candidate,(r.admission->>'entryPrice')::numeric,t);
 if decision->>'decision' is distinct from 'APPROVE' or r.context_decision<>'APPROVE' then return jsonb_build_object('allowed',false,'reason',decision->>'reason');end if;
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
 if p_plan->>'track'='SWING' and p_plan->>'market'='forex' and exists(select 1 from generate_series(t,t+(p_plan->>'maxHoldBars')::integer*interval '1 hour',interval '1 hour') at_time
  where extract(isodow from at_time at time zone 'UTC') in(6,7) or (extract(isodow from at_time at time zone 'UTC')=5 and extract(hour from at_time at time zone 'UTC')>=20))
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
 if g.mode='PUBLISH' and g.free_sample_every>0 then
  select count(*)+1 into n from public.ai_opportunity_plans where mode='PUBLISH' and created_at>=date_trunc('day',t at time zone 'Africa/Nairobi') at time zone 'Africa/Nairobi';
  sampled:=mod(n,g.free_sample_every)=0;
 end if;
 begin
  insert into public.ai_opportunity_plans(id,plan_hash,plan,state,status,version,policy_version,mode,run_id,free_sampled)
   values(id_value,hash_value,p_plan,p_state,'ACTIVE',1,g.version,g.mode,run.id,sampled);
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
end$$;

-- Only this separate signal source uses its immutable cost-aware entry zone.
-- Existing original-source profiles and every account profile keep their gates.
alter function hashibot_private.ai_standard_profile_plan_matches(jsonb,text) rename to ai_standard_profile_plan_matches_before_strategy_gpt;
revoke all on function hashibot_private.ai_standard_profile_plan_matches_before_strategy_gpt(jsonb,text) from public,anon,authenticated,service_role;
create function hashibot_private.ai_standard_profile_plan_matches(p_plan jsonb,p_id text) returns boolean
language plpgsql stable security invoker set search_path='' as $$declare profile jsonb;begin
 if p_plan->>'origin' is distinct from 'STRATEGY_GPT' then return hashibot_private.ai_standard_profile_plan_matches_before_strategy_gpt(p_plan,p_id);end if;
 if p_id not in('SIGNAL_CRYPTO','SIGNAL_FOREX') or hashibot_private.ai_profile_binding_current(p_plan) is distinct from true
  or hashibot_private.strategy_gpt_plan_receipt_valid(p_plan,true) is distinct from true then return false;end if;
 profile:=hashibot_private.ai_standard_profile(p_id);
 return profile->>'market'=p_plan->>'market' and p_plan#>'{consumerProfile,profileIds}' ? p_id
  and (p_plan->>'maxHoldBars')::numeric*(case p_plan->>'timeframe' when '5m' then 300 when '15m' then 900 else 3600 end)<=
   (case p_plan->>'track' when 'SWING' then 259200 else coalesce((profile->'maximumHoldingSeconds'->>(p_plan->>'track'))::numeric,0) end)
  and ((p_plan->>'track'='SWING' and (select swing_enabled from public.ai_opportunity_program where id=1))
   or profile->'allowedTracks' ? (p_plan->>'track'));
end$$;
revoke all on function hashibot_private.ai_standard_profile_plan_matches(jsonb,text) from public,anon,authenticated,service_role;

alter function public.ai_opportunity_publication_truth(text,text) rename to ai_opportunity_publication_truth_before_strategy_gpt;
revoke all on function public.ai_opportunity_publication_truth_before_strategy_gpt(text,text) from public,anon,authenticated,service_role;
create function public.ai_opportunity_publication_truth(p_event_id text,p_destination text) returns jsonb
language plpgsql security definer set search_path='' as $$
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
   decision:=hashibot_private.strategy_gpt_context_decision(r.context_run_id,r.candidate,(r.admission->>'entryPrice')::numeric,clock_timestamp());
   if decision->>'decision' is distinct from 'APPROVE' then return jsonb_build_object('allowed',false,'reason',decision->>'reason');end if;
  elsif e.event_type='WATCH' then return jsonb_build_object('allowed',false,'reason','STRATEGY_GPT_CONFIRMED_SIGNALS_ONLY');end if;
 elsif e.event_type in('WATCH','ACTIVE') and (select strategy_gpt_enabled from public.ai_opportunity_program where id=1) then
  return jsonb_build_object('allowed',false,'reason','STRATEGY_GPT_REPLACES_ORIGINAL_SIGNAL_DISCOVERY');
 end if;
 return public.ai_opportunity_publication_truth_before_strategy_gpt(p_event_id,p_destination);
end$$;

alter function public.project_ai_opportunity_for_execution(uuid,text) rename to project_ai_opportunity_for_execution_before_strategy_gpt;
revoke all on function public.project_ai_opportunity_for_execution_before_strategy_gpt(uuid,text) from public,anon,authenticated,service_role;
create function public.project_ai_opportunity_for_execution(p_opportunity_id uuid,p_plan_hash text) returns integer
language plpgsql security definer set search_path='' as $$begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if exists(select 1 from public.ai_opportunity_plans where id=p_opportunity_id and plan_hash=p_plan_hash and plan->>'origin'='STRATEGY_GPT') then return 0;end if;
 return public.project_ai_opportunity_for_execution_before_strategy_gpt(p_opportunity_id,p_plan_hash);
end$$;

create function pg_temp.patch_strategy_gpt(fn regprocedure,needle text,replacement text) returns void
language plpgsql as $$declare definition text:=pg_get_functiondef(fn);begin
 if position(needle in definition)=0 then raise exception 'STRATEGY_GPT_AUTHORITY_PATCH_MISSING: % %',fn,needle;end if;
 execute replace(definition,needle,replacement);
end$$;
select pg_temp.patch_strategy_gpt('public.begin_ai_opportunity_generation_before_profiles(text,text,jsonb,text,integer,text)',
 'from public.ai_opportunity_runs where created_at>=day_at',
 $s$from public.ai_opportunity_runs where input->>'schema' is distinct from 'strategy-gpt-context/v1' and created_at>=day_at$s$);
select pg_temp.patch_strategy_gpt('public.begin_ai_opportunity_generation_before_profiles(text,text,jsonb,text,integer,text)',
 'from public.ai_opportunity_runs where created_at>t-',
 $s$from public.ai_opportunity_runs where input->>'schema' is distinct from 'strategy-gpt-context/v1' and created_at>t-$s$);
select pg_temp.patch_strategy_gpt('hashibot_private.ai_claim_market_observations()',
 'insert into public.ai_opportunity_observation_claims',
 $s$if new.input->>'schema'='strategy-gpt-context/v1' then return new;end if;
 insert into public.ai_opportunity_observation_claims$s$);
select pg_temp.patch_strategy_gpt('hashibot_private.ai_paid_demand_guard()',
 $s$elsif g.bybit_first and$s$,
 $s$elsif g.bybit_first and (r.input->>'schema' is distinct from 'strategy-gpt-context/v1' or exists(
   select 1 from jsonb_array_elements(r.input->'observations') observation where observation->>'source'='BYBIT_LINEAR_KLINES')) and$s$);
select pg_temp.patch_strategy_gpt('public.reserve_ai_generation(text,text,text,text,text,text,text,integer,integer,uuid,uuid)',
 $s$p_model_tier=case when program.bybit_first then 'routine' else 'deep' end$s$,
 $s$p_model_tier=case when claim.input->>'schema'='strategy-gpt-context/v1' then 'deep' when program.bybit_first then 'routine' else 'deep' end
   and (claim.input->>'schema' is distinct from 'strategy-gpt-context/v1' or program.strategy_gpt_enabled)$s$);
select pg_temp.patch_strategy_gpt('public.ai_opportunity_publication_truth_before_profiles(text,text)',
 $s$(a.state->>'confirmedAt')::timestamptz+interval '90 seconds'$s$,
 $s$(a.state->>'confirmedAt')::timestamptz+(case when a.plan->>'origin'='STRATEGY_GPT' then interval '5 minutes' else interval '90 seconds' end)$s$);
select pg_temp.patch_strategy_gpt('public.publish_ai_opportunity_events_before_private_source(uuid)',
 $s$'source','AI_ORIGIN','opportunity_id'$s$,
 $s$'source',case a.plan->>'origin' when 'STRATEGY_GPT' then 'STRATEGY_GPT' else 'AI_ORIGIN' end,'opportunity_id'$s$);

create function public.save_strategy_gpt_configuration(p_actor uuid,p_expected_version integer,p_enabled boolean,p_forex_costs jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$declare g public.ai_opportunity_program;begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from public.hashibot_profiles where id=p_actor and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 select * into g from public.ai_opportunity_program where id=1 for update;
 if g.version is distinct from p_expected_version then raise exception 'AI_OPPORTUNITY_VERSION_CONFLICT';end if;
 if p_enabled is null then raise exception 'STRATEGY_GPT_ENABLED_REQUIRED';end if;
 if p_forex_costs is not null and (jsonb_typeof(p_forex_costs) is distinct from 'object'
  or (select count(*) from jsonb_object_keys(p_forex_costs))<>4
  or not(p_forex_costs ?& array['roundTripFeeBps','slippageBps','fundingBps','costEvidenceId'])
  or exists(select 1 from unnest(array['roundTripFeeBps','slippageBps','fundingBps']) k where jsonb_typeof(p_forex_costs->k) is distinct from 'number' or (p_forex_costs->>k)::numeric not between 0 and 1000)
  or jsonb_typeof(p_forex_costs->'costEvidenceId') is distinct from 'string' or length(btrim(coalesce(p_forex_costs->>'costEvidenceId',''))) not between 1 and 240
  or p_forex_costs->>'costEvidenceId' ~ '[<>[:cntrl:]]') then raise exception 'STRATEGY_FOREX_COST_POLICY_INVALID';end if;
 -- OFF remains usable regardless of feed, context, paid allowance, or rights.
 if p_enabled and g.source_use is distinct from '{"kind":"COMMERCIAL"}'::jsonb then raise exception 'STRATEGY_GPT_COMMERCIAL_SOURCE_REQUIRED';end if;
 update public.ai_opportunity_program set strategy_gpt_enabled=p_enabled,strategy_gpt_forex_costs=coalesce(p_forex_costs,strategy_gpt_forex_costs),version=version+1,updated_at=clock_timestamp() where id=1;
 return jsonb_build_object('program',(select to_jsonb(p) from public.ai_opportunity_program p where id=1),'roster',(select coalesce(jsonb_agg(to_jsonb(r) order by position),'[]') from public.ai_opportunity_roster r));
end$$;

create function public.list_strategy_gpt_comparison_candidates(p_limit integer default 100) returns jsonb
language plpgsql stable security definer set search_path='' as $$begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if p_limit is null or p_limit not between 1 and 100 then raise exception 'STRATEGY_COMPARISON_LIMIT_INVALID';end if;
 return (select coalesce(jsonb_agg(to_jsonb(r)-'candidate_canonical'-'observation_canonical'),'[]') from
  (select * from hashibot_private.strategy_gpt_candidates where baseline_admission->'eligible'='true'::jsonb and outcome->'final' is distinct from 'true'::jsonb
   order by coalesce((outcome->>'evaluatedAt')::numeric,0),created_at,candidate_key limit p_limit) r);
end$$;

create function public.record_strategy_gpt_outcome(p_candidate_key text,p_outcome jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r hashibot_private.strategy_gpt_candidates;c jsonb;a jsonb;sgn integer;entry numeric;cost numeric;risk numeric;gross numeric;exit_price numeric;t timestamptz:=clock_timestamp();
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into r from hashibot_private.strategy_gpt_candidates where candidate_key=p_candidate_key for update;
 if not found then raise exception 'STRATEGY_CANDIDATE_RECEIPT_REQUIRED';end if;
 if r.outcome->'final'='true'::jsonb then
  if r.outcome is distinct from p_outcome then raise exception 'STRATEGY_COMPARISON_FINAL_IMMUTABLE';end if;
  return r.outcome;
 end if;
 c:=r.candidate;a:=r.baseline_admission;
 if not(p_outcome ?& array['schema','basis','candidateKey','observationId','state','final','entryAt','exitAt','entryPrice','exitPrice','grossR','netR','modeledCostPerUnit','grossRiskPerUnit','netRiskPerUnit','grossReturnPerUnit','netReturnPerUnit','reason','lastObservedAt','evaluatedAt','expectedExitAt','barsObserved','partialEntryBarCloseOnly','ambiguousStopFirst','binding'])
  or octet_length(p_outcome::text)>16000 or p_outcome->>'schema' is distinct from 'strategy-comparison-outcome/v1'
  or p_outcome->>'basis' is distinct from 'REFERENCE_BARS_NOT_PROVIDER_FILLS' or p_outcome->>'candidateKey' is distinct from r.candidate_key
  or p_outcome->>'observationId' is distinct from c->>'observationId' or jsonb_typeof(p_outcome->'state') is distinct from 'string' or p_outcome->>'state' not in('PENDING','TP','SL','TIME','CENSORED')
  or jsonb_typeof(p_outcome->'final') is distinct from 'boolean' or jsonb_typeof(p_outcome->'evaluatedAt') is distinct from 'number'
  or (p_outcome->>'evaluatedAt')::numeric>extract(epoch from t)*1000 or (p_outcome->>'evaluatedAt')::numeric<coalesce((r.outcome->>'evaluatedAt')::numeric,0)
  or p_outcome->'entryAt' is distinct from coalesce(a#>'{evidence,quote,observedAt}','null'::jsonb)
  or p_outcome->'entryPrice' is distinct from a->'entryPrice' or p_outcome->'modeledCostPerUnit' is distinct from a->'modeledCostPerUnit'
  or p_outcome#>'{binding,source}' is distinct from c->'source' or p_outcome#>'{binding,stop}' is distinct from c->'stop' or p_outcome#>'{binding,target}' is distinct from c->'tp1'
  or exists(select 1 from unnest(array['strategyId','version','side','sourceSymbol','timeframe']) k where p_outcome->'binding'->k is distinct from c->k)
  or p_outcome#>'{binding,entryAt}' is distinct from p_outcome->'entryAt' or p_outcome#>'{binding,entryPrice}' is distinct from p_outcome->'entryPrice'
  or p_outcome#>'{binding,modeledCostPerUnit}' is distinct from p_outcome->'modeledCostPerUnit' or p_outcome#>'{binding,costEvidenceId}' is distinct from a->'costEvidenceId'
  or jsonb_typeof(p_outcome->'expectedExitAt') is distinct from 'number'
  or (p_outcome->>'expectedExitAt')::numeric<>(c->>'confirmedAt')::numeric+(c->>'maxHoldBars')::numeric*(case c->>'timeframe' when '5m' then 300000 when '15m' then 900000 else 3600000 end)
  or length(coalesce(p_outcome->>'reason','')) not between 1 and 1000 then raise exception 'STRATEGY_COMPARISON_OUTCOME_INVALID';end if;
 if p_outcome->>'state' in('PENDING','CENSORED') then
  if exists(select 1 from unnest(array['exitAt','exitPrice','grossR','netR','grossReturnPerUnit','netReturnPerUnit']) k where p_outcome->k is distinct from 'null'::jsonb)
   or (p_outcome->>'state'='PENDING' and p_outcome->'final'<>'false'::jsonb) then raise exception 'STRATEGY_COMPARISON_UNOBSERVED_RESULT';end if;
 else
  if a->'eligible' is distinct from 'true'::jsonb or p_outcome->'final' is distinct from 'true'::jsonb
   or exists(select 1 from unnest(array['exitAt','exitPrice','grossR','netR','grossRiskPerUnit','netRiskPerUnit','grossReturnPerUnit','netReturnPerUnit']) k where jsonb_typeof(p_outcome->k) is distinct from 'number')
   or (p_outcome->>'exitAt')::numeric<(p_outcome->>'entryAt')::numeric or (p_outcome->>'exitAt')::numeric>(p_outcome->>'evaluatedAt')::numeric
  then raise exception 'STRATEGY_COMPARISON_OUTCOME_INVALID';end if;
  sgn:=case c->>'side' when 'buy' then 1 else -1 end;entry:=(a->>'entryPrice')::numeric;cost:=(a->>'modeledCostPerUnit')::numeric;
  risk:=sgn*(entry-(c->>'stop')::numeric);exit_price:=(p_outcome->>'exitPrice')::numeric;gross:=sgn*(exit_price-entry);
  if risk<=0 or cost<0 or (p_outcome->>'state'='TP' and exit_price<>(c->>'tp1')::numeric)
   or (p_outcome->>'state'='SL' and sgn*(exit_price-(c->>'stop')::numeric)>0)
   or (p_outcome->>'state'='TIME' and (p_outcome->>'exitAt')::numeric<(p_outcome->>'expectedExitAt')::numeric)
   or abs((p_outcome->>'grossR')::numeric-gross/risk)>0.0000001
   or abs((p_outcome->>'netR')::numeric-(gross-cost)/(risk+cost))>0.0000001
   or abs((p_outcome->>'grossRiskPerUnit')::numeric-risk)>0.0000001
   or abs((p_outcome->>'netRiskPerUnit')::numeric-risk-cost)>0.0000001
   or abs((p_outcome->>'grossReturnPerUnit')::numeric-gross)>0.0000001
   or abs((p_outcome->>'netReturnPerUnit')::numeric-gross+cost)>0.0000001
  then raise exception 'STRATEGY_COMPARISON_COST_RESULT_INVALID';end if;
 end if;
 update hashibot_private.strategy_gpt_candidates set outcome=p_outcome,updated_at=t where candidate_key=p_candidate_key;
 return p_outcome;
end$$;

create function public.strategy_gpt_comparison_summary(p_since timestamptz default(now()-interval '7 days')) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare t timestamptz:=clock_timestamp();result jsonb;
begin
 if auth.role() is distinct from 'service_role' and public.is_hashibot_admin() is distinct from true then raise exception 'ADMIN_REQUIRED';end if;
 if p_since is null or p_since<t-interval '30 days' or p_since>t then raise exception 'STRATEGY_COMPARISON_WINDOW_INVALID';end if;
 with receipts as (
  select c.candidate->>'market' market,c.candidate->>'track' track,c.candidate->>'strategyId' family,
   c.baseline_admission->'eligible'='true'::jsonb eligible,c.baseline_context_decision='APPROVE' approved,
   coalesce(a.mode='PUBLISH',false) live,
   coalesce(c.baseline_admission->'eligible'='true'::jsonb and c.outcome->'final'='true'::jsonb
    and c.outcome->>'state' in('TP','SL','TIME') and jsonb_typeof(c.outcome->'netR')='number',false) completed,
   c.outcome->>'state'='CENSORED' censored,
   (case when jsonb_typeof(c.outcome->'netR')='number' then (c.outcome->>'netR')::numeric end) net
  from hashibot_private.strategy_gpt_candidates c left join public.ai_opportunity_plans a on a.id=c.opportunity_id
  where c.created_at>=p_since and c.created_at<=t
 ),statistics as (
  select market,track,family,grouping(market,track,family) level,
   count(*)::integer "candidateCount",count(*) filter(where eligible)::integer "baselineEligible",
   count(*) filter(where approved)::integer "gptApprovedAtFirstQuote",count(*) filter(where live)::integer "liveAdmissions",
   count(*) filter(where completed)::integer completed,count(*) filter(where eligible and not completed and not censored)::integer pending,
   count(*) filter(where eligible and censored)::integer censored,
   avg(net) filter(where completed) "baselineNetExpectancy",
   (sum(greatest(net,0)) filter(where completed))/nullif(sum(greatest(-net,0)) filter(where completed),0) "baselineProfitFactor",
   count(*) filter(where eligible and approved)::integer "gptMatchedEligible",
   count(*) filter(where completed and approved)::integer "gptMatchedCompleted",
   count(*) filter(where eligible and approved and not completed and not censored)::integer "gptMatchedPending",
   count(*) filter(where eligible and approved and censored)::integer "gptMatchedCensored",
   avg(net) filter(where completed and approved) "gptMatchedNetExpectancy",
   (sum(greatest(net,0)) filter(where completed and approved))/nullif(sum(greatest(-net,0)) filter(where completed and approved),0) "gptMatchedProfitFactor"
  from receipts group by grouping sets((market,track,family),())
 )
 select jsonb_build_object('schema','strategy-gpt-comparison-summary/v1','since',p_since,'asOf',t,
  'basis','REFERENCE_BARS_NOT_PROVIDER_FILLS','performanceEstablished',false,
  'pairedComparison','SAME_FIRST_QUOTE_AND_FROZEN_COSTS','approvalLabel','BASELINE_CONTEXT_AT_FIRST_QUOTE',
  'totals',(select to_jsonb(s)-'level'-'market'-'track'-'family' from statistics s where level=7),
  'groups',(select coalesce(jsonb_agg(to_jsonb(s)-'level' order by market,track,family),'[]') from statistics s where level=0),
  'originalAi',(select jsonb_build_object('basis','SEPARATE_UNMATCHED_REFERENCE','plans',count(*),
   'active',count(*) filter(where status='ACTIVE'),'closed',count(*) filter(where status='CLOSED'),
   'expiredOrInvalidated',count(*) filter(where status in('EXPIRED','INVALIDATED')))
   from public.ai_opportunity_plans where plan->>'origin'='AI_ORIGIN' and created_at>=p_since and created_at<=t)) into result;
 return result;
end$$;
revoke all on function public.strategy_gpt_comparison_summary(timestamptz) from public,anon;
grant execute on function public.strategy_gpt_comparison_summary(timestamptz) to authenticated,service_role;

revoke all on function public.begin_strategy_gpt_context(text,text,jsonb,text,integer,text),public.finish_strategy_gpt_context(uuid,uuid,uuid,jsonb,text),
 public.record_strategy_gpt_candidate(text,text,jsonb,text,jsonb,text,jsonb,uuid,text,text),public.admit_strategy_gpt_opportunity(text,jsonb,text,jsonb,jsonb),
 public.save_strategy_gpt_configuration(uuid,integer,boolean,jsonb),public.list_strategy_gpt_comparison_candidates(integer),public.record_strategy_gpt_outcome(text,jsonb),
 public.ai_opportunity_publication_truth(text,text),public.project_ai_opportunity_for_execution(uuid,text) from public,anon,authenticated;
grant execute on function public.begin_strategy_gpt_context(text,text,jsonb,text,integer,text),public.finish_strategy_gpt_context(uuid,uuid,uuid,jsonb,text),
 public.record_strategy_gpt_candidate(text,text,jsonb,text,jsonb,text,jsonb,uuid,text,text),public.admit_strategy_gpt_opportunity(text,jsonb,text,jsonb,jsonb),
 public.save_strategy_gpt_configuration(uuid,integer,boolean,jsonb),public.list_strategy_gpt_comparison_candidates(integer),public.record_strategy_gpt_outcome(text,jsonb),
 public.ai_opportunity_publication_truth(text,text),public.project_ai_opportunity_for_execution(uuid,text) to service_role;

comment on table hashibot_private.strategy_gpt_candidates is 'Forward same-candidate comparison receipts. Rules-only baseline is frozen before the GPT selection; all modeled outcomes are source observations, never provider fills or account PnL.';

-- BEGIN_PUBLIC_CONDITIONAL_OFF_REPAIR
-- Persist the owner's current choice after the older WATCH restoration. An
-- already-OFF production room is unchanged; only changed public rooms receive a
-- new policy version and discard cutoff. Admin controls remain independent.
with changed as (
 update public.telegram_channel_content_policy set content=jsonb_set(content,'{conditional_setups}','false'::jsonb),
  version=version+1,updated_at=clock_timestamp()
 where audience in('FREE','VIP_CRYPTO','VIP_FOREX_GOLD') and content->'conditional_setups' is distinct from 'false'::jsonb
 returning audience,updated_at
),cutoffs as (
 insert into hashibot_private.telegram_content_discard_before as prior(audience,category,discarded_at)
 select audience,'conditional_setups',updated_at from changed
 on conflict(audience,category) do update set discarded_at=greatest(prior.discarded_at,excluded.discarded_at)
 returning audience
)
update public.signal_publication_work w set status=status
 where upper(w.destination) in(select audience from cutoffs) and w.status in('pending','failed','processing')
 and not exists(select 1 from public.canonical_telegram_delivery_parts d where d.publication_work_id=w.id and d.state='RESERVED' and d.dispatch_authorized_at is not null);
-- END_PUBLIC_CONDITIONAL_OFF_REPAIR
commit;
