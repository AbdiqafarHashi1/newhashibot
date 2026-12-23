-- Owner-only VIP trials. Preserve the three base families and the private outcome study.
begin;
set local lock_timeout='2s';
set local statement_timeout='15s';

create function hashibot_private.owner_vip_methods() returns text[]
language sql immutable set search_path='' as $fn$
 select array['LIQUIDITY_SWEEP_REVERSAL','VWAP_RECLAIM','MOMENTUM_EXPANSION','FAILED_BREAKDOWN_RECOVERY','BOOK_SUPPORTED_REVERSAL','BREAKOUT_SUSTAINED_RETEST','OPENING_RANGE_BREAKOUT','TREND_PULLBACK_CONTINUATION','LIQUIDITY_SWEEP_CONTINUATION','SESSION_MOMENTUM','DAILY_TREND_CONTINUATION','FOUR_HOUR_STRUCTURAL_REVERSAL','MULTI_DAY_RANGE_BREAKOUT','VOLATILITY_COMPRESSION_BREAKOUT','HIGHER_TIMEFRAME_SUPPORT_REJECTION','INSIDE_RANGE_BREAK','FX_OPEN_RECLAIM','GOLD_SESSION_REJECTION','SWEEP_CONFIRM_20','TREND_RESET','FX_SESSION_RETEST','GOLD_SESSION_RETEST','SWING_4H_RETEST','FX_DAY_BREAK','GOLD_4H_RECLAIM','CRYPTO_TREND_PAUSE']::text[]
$fn$;
revoke all on function hashibot_private.owner_vip_methods() from public,anon,authenticated,service_role;

create function hashibot_private.owner_vip_trial_ready(m text, sym text)
returns boolean language sql stable set search_path='' as $fn$
 select exists (
   select 1 from public.ai_opportunity_program g
   join public.telegram_audience_configuration room
     on room.audience=case m when 'crypto' then 'VIP_CRYPTO' when 'forex' then 'VIP_FOREX_GOLD' end
   join public.connected_execution_accounts a on a.customer_id=g.approved_by
   where g.id=1 and g.mode='PUBLISH' and g.strategy_gpt_enabled and g.bybit_first
    and g.source_use='{"kind":"COMMERCIAL"}'::jsonb and g.valid_until>clock_timestamp()
    and m=any(g.enabled_markets) and room.enabled and room.audience_kind='PRIVATE_CHANNEL'
    and room.bot_permission_verified_at is not null and room.chat_id is not null
    and not exists(select 1 from public.telegram_audience_configuration other
     where other.enabled and other.chat_id=room.chat_id and other.audience<>room.audience)
    and not exists(select 1 from public.telegram_memberships tm
     where upper(tm.audience)=room.audience and tm.customer_id is distinct from g.approved_by
       and upper(coalesce(tm.state::text,'')) not in ('LEFT','REVOKED','REMOVED','EXPIRED','BANNED'))
    and a.enabled and a.execution_enabled and a.monitor_enabled and a.runtime_control in('START','RESUME')
    and a.launch_archived_at is null and a.account_mode='PERSONAL'
    and ((a.provider='bybit' and a.environment='demo') or
         (m='crypto' and a.provider='binance' and a.environment='testnet'))
    and hashibot_private.ai_demo_signal_mirror_scope(a) is not null
    and public.execution_environment_permitted(a.id)
    and (sym is null or hashibot_private.ai_market_allowed(a,m,sym))
 )
$fn$;
revoke all on function hashibot_private.owner_vip_trial_ready(text,text) from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.ai_market_context(p_symbols text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'hashibot_private'
AS $function$declare g ai_opportunity_program;r jsonb;begin
 r:=public.ai_market_context_before_private_source(p_symbols);select * into g from ai_opportunity_program where id=1;
 return r||jsonb_build_object('ownerVip',jsonb_build_object('schema','owner-vip-rule/v1',
  'crypto',hashibot_private.owner_vip_trial_ready('crypto',null),
  'forex',hashibot_private.owner_vip_trial_ready('forex',null)),'sourceUse',g.source_use,'privateScopeAllowed',g.mode in('SHADOW','PUBLISH') and g.bybit_first
  and g.enabled_markets=array['crypto'] and g.valid_until>clock_timestamp() and ai_private_demo_scope_current(g.source_use,null,g.mode='PUBLISH'));
end$function$;

CREATE OR REPLACE FUNCTION hashibot_private.strategy_gpt_candidate_valid(c jsonb, o jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare w numeric;sgn integer;b jsonb;previous_at numeric;last_bar jsonb;begin
 if not(c ?& array['id','version','strategyId','observationId','market','symbol','sourceSymbol','timeframe','track','side','source','confirmedAt','referenceEntry','confirmationBoundary','stop','tp1','tp2','management','atr','maxHoldBars','entryExpiresAt','setupFamily','thesis','invalidationReason','evidence'])
  or exists(select 1 from unnest(array['id','version','strategyId','observationId','market','symbol','sourceSymbol','timeframe','track','side','setupFamily','thesis','invalidationReason']) k where jsonb_typeof(c->k) is distinct from 'string')
  or exists(select 1 from unnest(array['source','provider','identity','priceBasis']) k where jsonb_typeof(c->'source'->k) is distinct from 'string')
  or c->>'version'<>'1.0.0' or (c->>'strategyId' not in('TREND_PULLBACK','BREAKOUT_RETEST','FAILED_BREAKOUT')
    and not ((c->>'strategyId')=any(hashibot_private.owner_vip_methods())))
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
 if (c->>'strategyId')=any(hashibot_private.owner_vip_methods()) then
  if c#>>'{source,source}' is distinct from 'BYBIT_LINEAR_KLINES' or c#>>'{source,provider}' is distinct from 'BYBIT'
    or c#>>'{source,identity}' is distinct from 'https://api.bybit.com/v5/market/kline'
    or c#>>'{evidence,ownerTrial}' is distinct from 'vip-demo/v1'
    or c#>>'{evidence,trigger}' is distinct from c->>'strategyId'
    or c#>>'{evidence,spacingModel}' is distinct from 'lab-structure/v1'
    or (c->>'track'='SWING' and (c->>'maxHoldBars')::integer<>48)
    or not exists(select from (values
     ('LIQUIDITY_SWEEP_REVERSAL','SCALP','any'),
     ('VWAP_RECLAIM','SCALP','any'),
     ('MOMENTUM_EXPANSION','SCALP','any'),
     ('FAILED_BREAKDOWN_RECOVERY','SCALP','any'),
     ('BOOK_SUPPORTED_REVERSAL','SCALP','any'),
     ('BREAKOUT_SUSTAINED_RETEST','INTRADAY','any'),
     ('OPENING_RANGE_BREAKOUT','INTRADAY','any'),
     ('TREND_PULLBACK_CONTINUATION','INTRADAY','any'),
     ('LIQUIDITY_SWEEP_CONTINUATION','INTRADAY','any'),
     ('SESSION_MOMENTUM','INTRADAY','any'),
     ('DAILY_TREND_CONTINUATION','SWING','any'),
     ('FOUR_HOUR_STRUCTURAL_REVERSAL','SWING','any'),
     ('MULTI_DAY_RANGE_BREAKOUT','SWING','any'),
     ('VOLATILITY_COMPRESSION_BREAKOUT','SWING','any'),
     ('HIGHER_TIMEFRAME_SUPPORT_REJECTION','SWING','any'),
     ('INSIDE_RANGE_BREAK','SCALP','any'),
     ('FX_OPEN_RECLAIM','SCALP','forex'),
     ('GOLD_SESSION_REJECTION','SCALP','gold'),
     ('SWEEP_CONFIRM_20','INTRADAY','any'),
     ('TREND_RESET','INTRADAY','any'),
     ('FX_SESSION_RETEST','INTRADAY','forex'),
     ('GOLD_SESSION_RETEST','INTRADAY','gold'),
     ('SWING_4H_RETEST','SWING','any'),
     ('FX_DAY_BREAK','SWING','forex'),
     ('GOLD_4H_RECLAIM','SWING','gold'),
     ('CRYPTO_TREND_PAUSE','SWING','crypto')
    ) spec(method,track,asset)
     where spec.method=c->>'strategyId' and spec.track=c->>'track'
     and (spec.asset='any' or spec.asset=case when c->>'sourceSymbol'='XAUUSDT' then 'gold' else c->>'market' end))
   then return false;end if;
 elsif c#>'{evidence,ownerTrial}' is not null then return false;end if;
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
end$function$;

CREATE OR REPLACE FUNCTION public.begin_strategy_gpt_context(p_input_hash text, p_source_key text, p_input jsonb, p_input_canonical text, p_policy_version integer, p_source_canonical text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  or (p_input->'strategyIds' is distinct from '["TREND_PULLBACK","BREAKOUT_RETEST","FAILED_BREAKOUT"]'::jsonb
    and (p_input->'strategyIds' is distinct from ('["TREND_PULLBACK","BREAKOUT_RETEST","FAILED_BREAKOUT"]'::jsonb||to_jsonb(hashibot_private.owner_vip_methods()))
     or jsonb_typeof(p_input#>'{setupPolicy,lab}') is distinct from 'array'))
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
end$function$;

CREATE OR REPLACE FUNCTION public.ai_account_entry_current(p_account uuid, p_signal uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.connected_execution_accounts;o public.ai_opportunity_plans;begin
 select * into a from public.connected_execution_accounts where id=p_account;
 select * into o from public.ai_opportunity_plans where id=p_signal;
 if (o.plan#>>'{collaboration,strategyId}')=any(hashibot_private.owner_vip_methods()) then
  if hashibot_private.ai_demo_signal_mirror_scope(a) is null or o.free_sampled is distinct from false
    or a.customer_id is distinct from (select approved_by from public.ai_opportunity_program where id=1)
    or hashibot_private.owner_vip_trial_ready(o.plan->>'market',o.plan->>'symbol') is distinct from true
    or a.monitor_enabled is distinct from true or a.launch_archived_at is not null
    or not ((a.provider='bybit' and a.environment='demo') or
     (o.plan->>'market'='crypto' and a.provider='binance' and a.environment='testnet'))
  then return false;end if;
 end if;
 if hashibot_private.forex_weekend_entry_allowed(o.plan->>'market',clock_timestamp(),o.plan->>'symbol') is distinct from true then return false;end if;
 if hashibot_private.ai_demo_signal_mirror_scope(a) is not null then
  return hashibot_private.ai_demo_signal_plan_allowed(a,o) and public.ai_account_entry_current_before_profiles(p_account,p_signal);
 end if;
 return public.ai_account_entry_current_before_demo_mirror(p_account,p_signal);
end$function$;

CREATE OR REPLACE FUNCTION public.ai_opportunity_publication_truth(p_event_id text, p_destination text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.ai_opportunity_plans;e public.ai_opportunity_events;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into e from public.ai_opportunity_events where id=p_event_id;
 select * into a from public.ai_opportunity_plans where id=e.opportunity_id;
 if (a.plan#>>'{collaboration,strategyId}')=any(hashibot_private.owner_vip_methods()) then
  if a.free_sampled is distinct from false or p_destination='free'
    or (e.event_type='ACTIVE' and (p_destination is distinct from case a.plan->>'market' when 'crypto' then 'vip_crypto' else 'vip_forex_gold' end
     or hashibot_private.owner_vip_trial_ready(a.plan->>'market',a.plan->>'symbol') is distinct from true))
  then return jsonb_build_object('allowed',false,'reason','OWNER_DEMO_VIP_ONLY');end if;
 end if;
 if e.event_type in('WATCH','ARMED','ACTIVE') and not hashibot_private.forex_weekend_entry_allowed(a.plan->>'market',clock_timestamp(),a.plan->>'symbol')
 then return jsonb_build_object('allowed',false,'reason','AI_FOREX_WEEKEND_CLOSED');end if;
 return public.ai_opportunity_publication_truth_before_weekend(p_event_id,p_destination);
end$function$;

commit;

