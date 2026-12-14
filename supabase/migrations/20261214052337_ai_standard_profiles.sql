-- One code-owned trading profile per product mode. This migration does not enable
-- generation, Telegram destinations, accounts, schedules or provider execution.
-- Existing immutable position management and delivered-plan follow-ups continue.
create table public.ai_standard_consumer_catalog (
 id integer primary key check(id=1),revision integer not null check(revision>0),
 profiles jsonb not null check(jsonb_typeof(profiles)='array' and jsonb_array_length(profiles) between 1 and 50),
 entry_quality jsonb not null check(jsonb_typeof(entry_quality)='object'),
 decision_policy jsonb not null check(jsonb_typeof(decision_policy)='object')
);
-- Generated from ai-consumer-profiles.ts and the generation decision contract.
-- The focused database regression compares every field with those exports.
insert into public.ai_standard_consumer_catalog(id,revision,profiles,entry_quality,decision_policy)
values(1,1,'[{"id":"EVALUATION_CRYPTO","revision":1,"market":"crypto","mode":"EVALUATION","label":"Crypto evaluation standard","purpose":"Bounded intraday opportunities compatible with evaluation execution. The account brain independently controls official phase terms, remaining target, trading days and loss limits.","allowedTracks":["INTRADAY"],"maximumHoldingSeconds":{"SCALP":null,"INTRADAY":43200},"preferredManagement":"TP1_THEN_RUNNER"},{"id":"EVALUATION_FOREX","revision":1,"market":"forex","mode":"EVALUATION","label":"Forex and Gold evaluation standard","purpose":"Bounded intraday opportunities compatible with evaluation execution. Respect observed market conditions; the account brain independently enforces purchased rules, phase progress and loss limits.","allowedTracks":["INTRADAY"],"maximumHoldingSeconds":{"SCALP":null,"INTRADAY":21600},"preferredManagement":"TP1_THEN_RUNNER"},{"id":"FUNDED_CRYPTO","revision":1,"market":"crypto","mode":"FUNDED","label":"Crypto funded standard","purpose":"Bounded intraday opportunities with explicit profit-taking and protection. The account brain owns cycle preservation, available risk and its harvest stop; no trade is required to complete a cycle.","allowedTracks":["INTRADAY"],"maximumHoldingSeconds":{"SCALP":null,"INTRADAY":28800},"preferredManagement":"TP1_THEN_RUNNER"},{"id":"FUNDED_FOREX","revision":1,"market":"forex","mode":"FUNDED","label":"Forex and Gold funded standard","purpose":"Shorter bounded intraday opportunities with explicit profit-taking and protection. The account brain owns purchased restrictions, cycle preservation and its harvest stop.","allowedTracks":["INTRADAY"],"maximumHoldingSeconds":{"SCALP":null,"INTRADAY":14400},"preferredManagement":"TP1_THEN_RUNNER"},{"id":"INSTANT_CRYPTO","revision":1,"market":"crypto","mode":"INSTANT","label":"Crypto instant standard","purpose":"Short bounded intraday opportunities compatible with the actual instant account. Preserve optionality when evidence is weak; the account brain independently enforces the current loss cushion and harvest objective.","allowedTracks":["INTRADAY"],"maximumHoldingSeconds":{"SCALP":null,"INTRADAY":14400},"preferredManagement":"TP1_THEN_RUNNER"},{"id":"INSTANT_FOREX","revision":1,"market":"forex","mode":"INSTANT","label":"Forex and Gold instant standard","purpose":"Short bounded intraday opportunities compatible with the actual instant account. The account brain enforces purchased restrictions, the current loss cushion and harvest objective.","allowedTracks":["INTRADAY"],"maximumHoldingSeconds":{"SCALP":null,"INTRADAY":14400},"preferredManagement":"TP1_THEN_RUNNER"},{"id":"PERSONAL_CRYPTO","revision":1,"market":"crypto","mode":"PERSONAL","label":"Crypto personal standard","purpose":"Scalp or intraday opportunities with explicit invalidation and a bounded holding period. Preserve useful continuation when structure supports it; the account brain determines affordable size and total exposure.","allowedTracks":["SCALP","INTRADAY"],"maximumHoldingSeconds":{"SCALP":7200,"INTRADAY":43200},"preferredManagement":"TP1_THEN_RUNNER"},{"id":"PERSONAL_FOREX","revision":1,"market":"forex","mode":"PERSONAL","label":"Forex and Gold personal standard","purpose":"Scalp or intraday opportunities with explicit invalidation and a bounded holding period. Use observed market structure; the account brain independently enforces account capital, provider support and exposure.","allowedTracks":["SCALP","INTRADAY"],"maximumHoldingSeconds":{"SCALP":3600,"INTRADAY":21600},"preferredManagement":"TP1_THEN_RUNNER"},{"id":"SIGNAL_CRYPTO","revision":1,"market":"crypto","mode":"SIGNAL","label":"Crypto VIP standard","purpose":"Subscriber-ready conditional scalp or intraday opportunities with clear confirmation, invalidation, holding limit and original lifecycle updates. An empty result is preferable to a marginal or unsupported setup.","allowedTracks":["SCALP","INTRADAY"],"maximumHoldingSeconds":{"SCALP":3600,"INTRADAY":28800},"preferredManagement":"TP1_THEN_RUNNER"},{"id":"SIGNAL_FOREX","revision":1,"market":"forex","mode":"SIGNAL","label":"Forex and Gold VIP standard","purpose":"Subscriber-ready conditional scalp or intraday opportunities with clear confirmation, invalidation, holding limit and relevant observed session/news context. Never fill a posting quota with a marginal setup.","allowedTracks":["SCALP","INTRADAY"],"maximumHoldingSeconds":{"SCALP":3600,"INTRADAY":21600},"preferredManagement":"TP1_THEN_RUNNER"}]'::jsonb,'{"minimumWeightedRewardR":1.5,"minimumTp1RewardR":1,"minimumRunnerTp2RewardR":2,"maximumChaseR":0.25,"minimumStopAtr":0.5,"maximumStopAtr":4,"maximumTargetAtr":12,"minimumNetRewardR":1}'::jsonb,
 '{"minimumPlans":0,"defaultDecision":"NO_OPPORTUNITY","noOpportunityIsSuccess":true,"missingEvidence":"ABSTAIN","conflictingEvidence":"ABSTAIN","retryForTrade":false}'::jsonb);
alter table public.ai_standard_consumer_catalog enable row level security;
revoke all on public.ai_standard_consumer_catalog from public,anon,authenticated,service_role;
grant select on public.ai_standard_consumer_catalog to service_role;

create function public.ai_consumer_profile_catalog() returns jsonb
language plpgsql stable security invoker set search_path=pg_catalog,public,pg_temp as $$begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 return (select profiles from public.ai_standard_consumer_catalog where id=1);
end$$;

create function hashibot_private.ai_standard_profile(p_id text) returns jsonb
language sql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
 select p from public.ai_standard_consumer_catalog c cross join lateral jsonb_array_elements(c.profiles)p
 where c.id=1 and p->>'id'=p_id and (p->>'revision')::integer=c.revision
$$;

create function hashibot_private.ai_account_standard_profile_id(p_mode text,p_market text) returns text
language sql immutable set search_path='' as $$
 select case when p_market in('crypto','forex') then
  case p_mode when 'PERSONAL' then 'PERSONAL' when 'PROP_EVALUATION' then 'EVALUATION'
   when 'PROP_FUNDED' then 'FUNDED' when 'PROP_INSTANT' then 'INSTANT' end||'_'||upper(p_market) end
$$;

create function hashibot_private.ai_profile_binding_current(p_plan jsonb) returns boolean
language plpgsql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
declare c public.ai_standard_consumer_catalog;b jsonb:=p_plan->'consumerProfile';ids jsonb;begin
 select * into c from public.ai_standard_consumer_catalog where id=1;
 if not found or jsonb_typeof(b) is distinct from 'object' or (select count(*) from jsonb_object_keys(b))<>3
  or b->>'schema' is distinct from 'ai-consumer-profile-binding/v1' or b->'revision' is distinct from to_jsonb(c.revision)
  or jsonb_typeof(b->'profileIds') is distinct from 'array' then return false;end if;
 ids:=b->'profileIds';
 if jsonb_array_length(ids) not between 1 and 10
  or exists(select 1 from jsonb_array_elements(ids)x where jsonb_typeof(x) is distinct from 'string')
  or ids is distinct from (select jsonb_agg(id order by id) from(select distinct jsonb_array_elements_text(ids)id)s)
  or exists(select 1 from jsonb_array_elements_text(ids)id where hashibot_private.ai_standard_profile(id) is null) then return false;end if;
 return true;
end$$;

-- This checks suitability, not order authority or a probability of success.
create function hashibot_private.ai_standard_profile_plan_matches(p_plan jsonb,p_id text) returns boolean
language plpgsql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
declare p jsonb;q jsonb;w integer;h numeric;limit_seconds numeric;m jsonb;r numeric;r1 numeric;r2 numeric;f numeric;sgn integer;begin
 if hashibot_private.ai_profile_binding_current(p_plan) is distinct from true then return false;end if;
 p:=hashibot_private.ai_standard_profile(p_id);select entry_quality into q from public.ai_standard_consumer_catalog where id=1;
 if p is null or not(p_plan#>'{consumerProfile,profileIds}' ? p_id) or p_plan->>'market' is distinct from p->>'market'
  or not(p->'allowedTracks' ? coalesce(p_plan->>'track','')) then return false;end if;
 w:=case p_plan->>'timeframe' when '5m' then 300 when '15m' then 900 when '1h' then 3600 end;
 if w is null or (p_plan->>'track'='SCALP' and w not in(300,900)) or (p_plan->>'track'='INTRADAY' and w not in(900,3600))
  or jsonb_typeof(p_plan->'maxHoldBars') is distinct from 'number' then return false;end if;
 h:=(p_plan->>'maxHoldBars')::numeric;limit_seconds:=(p->'maximumHoldingSeconds'->>(p_plan->>'track'))::numeric;
 if h<1 or h<>trunc(h) or limit_seconds is null or h*w>limit_seconds then return false;end if;
 m:=p_plan->'management';
 if jsonb_typeof(m) is distinct from 'object' or jsonb_typeof(m->'tp1Fraction') is distinct from 'number'
  or jsonb_typeof(m->'breakEvenAfterTp1') is distinct from 'boolean' then return false;end if;
 f:=(m->>'tp1Fraction')::numeric;
 if m->>'kind'='FULL_TARGET' then
  if f<>1 or m->'breakEvenAfterTp1'<>'false'::jsonb or p_plan->'tp1' is distinct from p_plan->'tp2' then return false;end if;
 elsif m->>'kind'='TP1_THEN_RUNNER' then
  if f<>0.5 or m->'breakEvenAfterTp1'<>'true'::jsonb or p_plan->'tp1'=p_plan->'tp2' then return false;end if;
 else return false;end if;
 if jsonb_typeof(p_plan#>'{entry,maxChaseR}') is distinct from 'number'
  or (p_plan#>>'{entry,maxChaseR}')::numeric<=0 or (p_plan#>>'{entry,maxChaseR}')::numeric>(q->>'maximumChaseR')::numeric
  or jsonb_typeof(p_plan#>'{confirmation,price}') is distinct from 'number'
  or exists(select 1 from unnest(array['stop','tp1','tp2'])k where jsonb_typeof(p_plan->k) is distinct from 'number' or (p_plan->>k)::numeric<=0)
  or (p_plan#>>'{confirmation,price}')::numeric<=0 then return false;end if;
 sgn:=case p_plan->>'side' when 'buy' then 1 when 'sell' then -1 end;
 r:=sgn*((p_plan#>>'{confirmation,price}')::numeric-(p_plan->>'stop')::numeric);
 r1:=sgn*((p_plan->>'tp1')::numeric-(p_plan#>>'{confirmation,price}')::numeric);
 r2:=sgn*((p_plan->>'tp2')::numeric-(p_plan#>>'{confirmation,price}')::numeric);
 if (r>0 and r1>0 and r2>=r1) is distinct from true then return false;end if;
 return ((f*r1+(1-f)*r2)/r+0.0000000001>=(q->>'minimumWeightedRewardR')::numeric
  and (m->>'kind'<>'TP1_THEN_RUNNER' or (r1/r+0.0000000001>=(q->>'minimumTp1RewardR')::numeric
   and r2/r+0.0000000001>=(q->>'minimumRunnerTp2RewardR')::numeric))) is true;
exception when invalid_text_representation or numeric_value_out_of_range then return false;
end$$;

create function public.ai_consumer_profile_demand(p_shadow boolean default false) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare g public.ai_opportunity_program;c public.ai_standard_consumer_catalog;scopes jsonb:='[]';t timestamptz:=clock_timestamp();begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if p_shadow is null then raise exception 'AI_PROFILE_DEMAND_MODE_REQUIRED';end if;
 select * into c from public.ai_standard_consumer_catalog where id=1;
 if not found then raise exception 'AI_CONSUMER_PROFILE_CATALOG_REQUIRED';end if;
 select * into g from public.ai_opportunity_program where id=1;
 if not found or g.mode='OFF' or g.approved_by is null or g.approved_at is null or g.approved_at>t or g.valid_until is null or g.valid_until<=t then
  return jsonb_build_object('revision',c.revision,'shadow',p_shadow,'scopes',scopes);end if;
 if p_shadow and g.mode<>'SHADOW' then raise exception 'AI_PROFILE_SHADOW_MODE_REQUIRED';end if;
 if p_shadow then
  select coalesce(jsonb_agg(jsonb_build_object('profileId',x.id,'symbols',x.symbols,'consumerCount',0,'audienceCount',0,'accountCount',0)order by x.id),'[]'::jsonb)into scopes
  from(select p->>'id' id,jsonb_agg(r.symbol order by r.symbol) symbols
   from jsonb_array_elements(c.profiles)p join public.ai_opportunity_roster r on r.market=p->>'market' and r.enabled
   where r.market=any(g.enabled_markets) and exists(select 1 from jsonb_array_elements_text(p->'allowedTracks')track where (track='SCALP' and g.scalp_enabled and g.frames&&array['5m','15m']) or (track='INTRADAY' and g.intraday_enabled and g.frames&&array['15m','1h']))
   group by p->>'id')x;
 else
  with room_consumers as (
   select 'SIGNAL_'||upper(r.market) profile_id,'audience:'||d.audience consumer_key,r.market,r.symbol,true is_audience
   from public.telegram_audience_configuration d join public.telegram_channel_content_policy p using(audience)
   cross join public.ai_opportunity_roster r
   where d.audience in('VIP_CRYPTO','VIP_FOREX_GOLD','FREE') and d.enabled and d.chat_id is not null and d.bot_permission_verified_at is not null
    and p.enabled and (p.content->'new_signals'='true'::jsonb or p.content->'conditional_setups'='true'::jsonb)
    and r.enabled and r.market=any(g.enabled_markets)
    and (d.audience='FREE' or d.audience=case r.market when 'crypto' then 'VIP_CRYPTO' else 'VIP_FOREX_GOLD' end)
  ),account_consumers as (
   select hashibot_private.ai_account_standard_profile_id(a.account_mode,a.policy_overrides#>>'{ai_execution,market}') profile_id,
    'account:'||a.id consumer_key,r.market,r.symbol,false is_audience
   from public.connected_execution_accounts a join public.ai_opportunity_roster r on r.market=a.policy_overrides#>>'{ai_execution,market}' and r.enabled
   where a.enabled and a.execution_enabled and a.runtime_control in('START','RESUME')
    and a.policy_overrides#>>'{ai_execution,schema}'='ai-execution-account/v1' and a.policy_overrides#>>'{ai_execution,source}'='AI_ONLY'
    and a.policy_overrides#>>'{ai_execution,enabled}'='true' and not(a.policy_overrides?'ai_objective_stop')
    and a.credentials_verified_at is not null and lower(a.provider_health)='healthy' and a.last_synchronized_at>t-interval '5 minutes'
    and public.execution_environment_permitted(a.id) and r.market=any(g.enabled_markets)
    and (a.policy_overrides#>>'{ai_execution,asset_selection,mode}'='INHERIT_SHARED'
     or (a.policy_overrides#>>'{ai_execution,asset_selection,mode}'='ALLOWLIST' and a.policy_overrides#>'{ai_execution,asset_selection,symbols}' @> jsonb_build_array(jsonb_build_object('market',r.market,'symbol',r.symbol))))
  ),consumers as (select * from room_consumers union all select * from account_consumers),admitted as (
   select x.* from consumers x join lateral(select hashibot_private.ai_standard_profile(x.profile_id)profile)p on p.profile is not null
   where exists(select 1 from jsonb_array_elements_text(p.profile->'allowedTracks')track where (track='SCALP' and g.scalp_enabled and g.frames&&array['5m','15m']) or (track='INTRADAY' and g.intraday_enabled and g.frames&&array['15m','1h']))
  )select coalesce(jsonb_agg(jsonb_build_object('profileId',x.profile_id,'symbols',x.symbols,'consumerCount',x.total,'audienceCount',x.audiences,'accountCount',x.accounts)order by x.profile_id),'[]'::jsonb)into scopes
   from(select profile_id,jsonb_agg(distinct symbol order by symbol)symbols,count(distinct consumer_key)total,
    count(distinct consumer_key)filter(where is_audience)audiences,count(distinct consumer_key)filter(where not is_audience)accounts
    from admitted group by profile_id)x;
 end if;
 return jsonb_build_object('revision',c.revision,'shadow',p_shadow,'scopes',scopes);
end$$;

-- The identity deliberately excludes request time, profile choices, policy version
-- and prompt revisions. An empty/held result cannot be retried into a trade by
-- changing those controls while supplying exactly the same market candles.
create function hashibot_private.ai_market_evidence_key(p_input jsonb) returns text
language sql immutable set search_path=pg_catalog,public,pg_temp as $$
 select case when jsonb_typeof(p_input->'observations')='array' then encode(sha256(convert_to(
  (select jsonb_agg(jsonb_build_object('id',o->'id','identity',o->'identity','bars',o->'bars')order by o->>'id')from jsonb_array_elements(p_input->'observations')o)::text,'UTF8')),'hex')end
$$;
create function hashibot_private.ai_observation_evidence_key(p_observation jsonb) returns text
language sql immutable set search_path=pg_catalog,public,pg_temp as $$
 select case when jsonb_typeof(p_observation)='object' and jsonb_typeof(p_observation->'id')='string'
  and length(p_observation->>'id') between 1 and 240 and jsonb_typeof(p_observation->'identity')='string'
  and length(p_observation->>'identity') between 1 and 500 and jsonb_typeof(p_observation->'bars')='array'
  and jsonb_array_length(p_observation->'bars')=32 then encode(sha256(convert_to(
   jsonb_build_object('id',p_observation->'id','identity',p_observation->'identity','bars',p_observation->'bars')::text,'UTF8')),'hex')end
$$;
alter table public.ai_opportunity_runs add column market_evidence_key text check(market_evidence_key is null or market_evidence_key~'^[a-f0-9]{64}$');
create unique index ai_opportunity_unique_market_evidence on public.ai_opportunity_runs(market_evidence_key)where market_evidence_key is not null;
-- Compact references only: the original candles remain in their one run input.
-- Per-observation uniqueness also prevents [BTC,ETH] then [BTC] from re-reviewing
-- the same BTC candles after a roster, consumer or batching change.
create table public.ai_opportunity_observation_claims(
 evidence_key text primary key check(evidence_key~'^[a-f0-9]{64}$'),
 run_id uuid not null references public.ai_opportunity_runs(id) on delete cascade,
 observation_id text not null check(length(observation_id) between 1 and 240)
);
create index ai_opportunity_observation_claims_run on public.ai_opportunity_observation_claims(run_id);
alter table public.ai_opportunity_observation_claims enable row level security;
revoke all on public.ai_opportunity_observation_claims from public,anon,authenticated,service_role;
grant select on public.ai_opportunity_observation_claims to service_role;
-- Older history can remain archived unchanged; only still-relevant recent claims
-- need adoption. Repeated historical observations resolve to their first receipt.
insert into public.ai_opportunity_observation_claims(evidence_key,run_id,observation_id)
select distinct on(x.key) x.key,x.id,x.observation_id from(
 select hashibot_private.ai_observation_evidence_key(o)key,r.id,o->>'id' observation_id,r.created_at
 from public.ai_opportunity_runs r cross join lateral jsonb_array_elements(
  case when jsonb_typeof(r.input->'observations')='array' then r.input->'observations' else '[]'::jsonb end)o
 where r.created_at>=clock_timestamp()-interval '1 day')x
where x.key is not null order by x.key,x.created_at,x.id;
create function hashibot_private.ai_market_evidence_identity() returns trigger
language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$begin
 if tg_op='UPDATE' then
  if new.market_evidence_key is distinct from old.market_evidence_key or new.input is distinct from old.input then raise exception 'AI_MARKET_EVIDENCE_IDENTITY_IMMUTABLE';end if;
 else new.market_evidence_key:=hashibot_private.ai_market_evidence_key(new.input);
  if new.market_evidence_key is null then raise exception 'AI_MARKET_EVIDENCE_REQUIRED';end if;
 end if;return new;
end$$;
create trigger ai_market_evidence_identity before insert or update of market_evidence_key,input on public.ai_opportunity_runs for each row execute function hashibot_private.ai_market_evidence_identity();
create function hashibot_private.ai_claim_market_observations() returns trigger
language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$begin
 insert into public.ai_opportunity_observation_claims(evidence_key,run_id,observation_id)
  select hashibot_private.ai_observation_evidence_key(o),new.id,o->>'id' from jsonb_array_elements(new.input->'observations')o;
 return new;
end$$;
create trigger ai_claim_market_observations after insert on public.ai_opportunity_runs for each row execute function hashibot_private.ai_claim_market_observations();
create function public.ai_unreviewed_opportunity_observations(p_observations jsonb) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if jsonb_typeof(p_observations) is distinct from 'array' or jsonb_array_length(p_observations)>12
  or exists(select 1 from jsonb_array_elements(p_observations)o where hashibot_private.ai_observation_evidence_key(o) is null)
  or (select count(distinct o->>'id')from jsonb_array_elements(p_observations)o)<>jsonb_array_length(p_observations)
  then raise exception 'AI_MARKET_OBSERVATION_INPUT_INVALID';end if;
 return(select coalesce(jsonb_agg(o->'id' order by o->>'id'),'[]'::jsonb)from jsonb_array_elements(p_observations)o
  where not exists(select 1 from public.ai_opportunity_observation_claims c where c.evidence_key=hashibot_private.ai_observation_evidence_key(o)));
end$$;

alter function public.begin_ai_opportunity_generation(text,text,jsonb,text,integer,text) rename to begin_ai_opportunity_generation_before_profiles;
-- Extend the predecessor's exact canonical-source proof; no alternative hash or
-- legacy source payload is substituted for the actual new input.
do $patch$ declare definition text;target text;begin
 definition:=pg_get_functiondef('public.begin_ai_opportunity_generation_before_profiles(text,text,jsonb,text,integer,text)'::regprocedure);
 target:='jsonb_build_object(''policyVersion'',p.version,''observations'',(select jsonb_agg';
 if position(target in definition)=0 then raise exception 'AI_PROFILE_SOURCE_SCOPE_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'jsonb_build_object(''policyVersion'',p.version,''consumerProfileRevision'',p_input->''consumerProfileRevision'',''consumerScopes'',p_input->''consumerScopes'',''observations'',(select jsonb_agg');
 target:='jsonb_agg(jsonb_build_object(''id'',o->''id'',''identity'',o->''identity'',''bars'',o->''bars''))';
 if position(target in definition)=0 then raise exception 'AI_PROFILE_SOURCE_ORDER_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'jsonb_agg(jsonb_build_object(''id'',o->''id'',''identity'',o->''identity'',''bars'',o->''bars'')order by o->>''id'')');
 target:='select * into r from public.ai_opportunity_runs where input_hash=p_input_hash';
 if position(target in definition)=0 then raise exception 'AI_PROFILE_DEDUPE_PATCH_REQUIRED';end if;
 -- Keep every existing canonical hash, source, roster and expiry validation ahead
 -- of cache lookup. Cached identity is never a bypass for malformed input.
 definition:=replace(definition,target,
  'perform pg_advisory_xact_lock(hashtextextended(''ai-market-evidence:''||hashibot_private.ai_market_evidence_key(p_input),0));
   select * into r from public.ai_opportunity_runs where market_evidence_key=hashibot_private.ai_market_evidence_key(p_input);
   if found then return jsonb_build_object(''state'',''CACHED'',''reason'',''AI_MARKET_EVIDENCE_ALREADY_REVIEWED'',''run'',to_jsonb(r)-''claim_token''-''input_canonical'');end if;
   select prior.* into r from public.ai_opportunity_runs prior join public.ai_opportunity_observation_claims claim on claim.run_id=prior.id
    where exists(select 1 from jsonb_array_elements(p_input->''observations'')o where claim.evidence_key=hashibot_private.ai_observation_evidence_key(o))
    order by prior.created_at,prior.id limit 1;
   if found then return jsonb_build_object(''state'',''CACHED'',''reason'',''AI_MARKET_OBSERVATION_ALREADY_REVIEWED'',''run'',to_jsonb(r)-''claim_token''-''input_canonical'');end if;
   '||target);execute definition;
end $patch$;

create function public.begin_ai_opportunity_generation(p_input_hash text,p_source_key text,p_input jsonb,p_input_canonical text,p_policy_version integer,p_source_canonical text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare c public.ai_standard_consumer_catalog;g public.ai_opportunity_program;d jsonb;s jsonb;p jsonb;sym text;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into c from public.ai_standard_consumer_catalog where id=1;select * into g from public.ai_opportunity_program where id=1;
 if c.id is null or p_input->'consumerProfileRevision' is distinct from to_jsonb(c.revision)
  or p_input->'entryQuality' is distinct from c.entry_quality or p_input->'decisionPolicy' is distinct from c.decision_policy
  or jsonb_typeof(p_input->'consumerProfiles') is distinct from 'array' or jsonb_typeof(p_input->'consumerScopes') is distinct from 'array' then raise exception 'AI_CONSUMER_PROFILE_INPUT_REQUIRED';end if;
 if jsonb_array_length(p_input->'consumerProfiles') not between 1 and 10
  or jsonb_array_length(p_input->'consumerProfiles')<>jsonb_array_length(p_input->'consumerScopes')
  or (select count(distinct x->>'id')from jsonb_array_elements(p_input->'consumerProfiles')x)<>jsonb_array_length(p_input->'consumerProfiles')
  or (select count(distinct x->>'profileId')from jsonb_array_elements(p_input->'consumerScopes')x)<>jsonb_array_length(p_input->'consumerScopes') then raise exception 'AI_CONSUMER_PROFILE_INPUT_INVALID';end if;
 d:=public.ai_consumer_profile_demand(g.mode='SHADOW');
 if jsonb_array_length(d->'scopes')=0 then return jsonb_build_object('state','HELD','reason','AI_NO_ENABLED_CONSUMERS');end if;
 for p in select * from jsonb_array_elements(p_input->'consumerProfiles')loop
  if p is distinct from hashibot_private.ai_standard_profile(p->>'id') then raise exception 'AI_CONSUMER_PROFILE_CATALOG_MISMATCH';end if;
  select x into s from jsonb_array_elements(p_input->'consumerScopes')x where x->>'profileId'=p->>'id';
  if s is null or jsonb_typeof(s) is distinct from 'object' or (select count(*)from jsonb_object_keys(s))<>2
   or jsonb_typeof(s->'symbols') is distinct from 'array' or jsonb_array_length(s->'symbols') not between 1 and 40 then raise exception 'AI_CONSUMER_SCOPE_INVALID';end if;
  if s->'symbols' is distinct from(select jsonb_agg(value order by value)from(select distinct jsonb_array_elements_text(s->'symbols')value)v) then raise exception 'AI_CONSUMER_SCOPE_INVALID';end if;
  for sym in select jsonb_array_elements_text(s->'symbols')loop
   if not exists(select 1 from jsonb_array_elements(d->'scopes')x where x->>'profileId'=p->>'id' and x->'symbols' ? sym)
    or not exists(select 1 from jsonb_array_elements(p_input->'observations')o where o->>'symbol'=sym and o->>'channel'=case p->>'market' when 'crypto' then 'vip_crypto' else 'vip_forex_gold' end
     and exists(select 1 from jsonb_array_elements_text(p->'allowedTracks')track where(track='SCALP' and g.scalp_enabled and o->>'frame' in('5m','15m'))or(track='INTRADAY' and g.intraday_enabled and o->>'frame' in('15m','1h')))) then raise exception 'AI_CONSUMER_SCOPE_NOT_CURRENT';end if;
  end loop;
 end loop;
 -- The paid input contains only observations that at least one requested
 -- consumer can actually use. A demanded symbol alone does not make a scalp
 -- observation compatible with an intraday-only evaluation profile.
 if p_input->'tracks' is distinct from to_jsonb(array_remove(array[case when g.scalp_enabled then 'SCALP'::text end,case when g.intraday_enabled then 'INTRADAY'::text end],null)) then
  raise exception 'AI_CONSUMER_SCOPE_TRACKS_INVALID';end if;
 if jsonb_typeof(p_input->'observations') is distinct from 'array' then raise exception 'AI_OPPORTUNITY_INPUT_INVALID';end if;
 if exists(select 1 from jsonb_array_elements(p_input->'observations')o where not exists(
  select 1 from jsonb_array_elements(p_input->'consumerProfiles')profile
   join jsonb_array_elements(p_input->'consumerScopes')scope on scope->>'profileId'=profile->>'id'
  where scope->'symbols' ? (o->>'symbol') and profile->>'market'=case o->>'channel' when 'vip_crypto' then 'crypto' when 'vip_forex_gold' then 'forex' end
   and exists(select 1 from jsonb_array_elements_text(profile->'allowedTracks')track
    where (track='SCALP' and g.scalp_enabled and o->>'frame' in('5m','15m'))or(track='INTRADAY' and g.intraday_enabled and o->>'frame' in('15m','1h')))
 )) then raise exception 'AI_CONSUMER_OBSERVATION_NOT_SCOPED';end if;
 return public.begin_ai_opportunity_generation_before_profiles(p_input_hash,p_source_key,p_input,p_input_canonical,p_policy_version,p_source_canonical);
end$$;

alter function public.finish_ai_opportunity_generation(uuid,uuid,uuid,jsonb,jsonb,text) rename to finish_ai_opportunity_generation_before_profiles;
create function public.finish_ai_opportunity_generation(p_run_id uuid,p_claim_token uuid,p_generation_id uuid,p_plans jsonb,p_response jsonb,p_reason text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare r public.ai_opportunity_runs;c public.ai_standard_consumer_catalog;item jsonb;p jsonb;consumer_id text;o jsonb;atr numeric;risk numeric;reason text:=p_reason;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into r from public.ai_opportunity_runs where id=p_run_id;
 if r.id is null or r.claim_token is distinct from p_claim_token then raise exception 'AI_OPPORTUNITY_CLAIM_INVALID';end if;
 if r.status<>'PENDING' or reason is not null then return public.finish_ai_opportunity_generation_before_profiles(p_run_id,p_claim_token,p_generation_id,p_plans,p_response,reason);end if;
 select * into c from public.ai_standard_consumer_catalog where id=1;
 if r.input->'consumerProfileRevision' is distinct from to_jsonb(c.revision) or r.input->'entryQuality' is distinct from c.entry_quality or r.input->'decisionPolicy' is distinct from c.decision_policy then reason:='AI_CONSUMER_PROFILE_CHANGED';end if;
 if jsonb_typeof(p_plans) is distinct from 'array' then raise exception 'AI_OPPORTUNITY_OUTPUT_INVALID';end if;
 for item in select * from jsonb_array_elements(p_plans)loop
  p:=item->'plan';
  if hashibot_private.ai_profile_binding_current(p) is distinct from true then reason:='AI_CONSUMER_PROFILE_BINDING_REQUIRED';exit;end if;
  for consumer_id in select jsonb_array_elements_text(p#>'{consumerProfile,profileIds}')loop
   if hashibot_private.ai_standard_profile_plan_matches(p,consumer_id) is distinct from true
    or not exists(select 1 from jsonb_array_elements(r.input->'consumerProfiles')x where x=hashibot_private.ai_standard_profile(consumer_id))
    or not exists(select 1 from jsonb_array_elements(r.input->'consumerScopes')x where x->>'profileId'=consumer_id and x->'symbols' ? (p->>'symbol')) then reason:='AI_CONSUMER_PROFILE_PLAN_MISMATCH';exit;end if;
  end loop;
  if reason is not null then exit;end if;
  select x into o from jsonb_array_elements(r.input->'observations')x where x->>'id'=p#>>'{source,observationId}';
  if jsonb_typeof(o#>'{facts,atr14}') is distinct from 'number' then reason:='AI_OPPORTUNITY_VOLATILITY_EVIDENCE_REQUIRED';exit;end if;
  atr:=(o#>>'{facts,atr14}')::numeric;risk:=abs((p#>>'{confirmation,price}')::numeric-(p->>'stop')::numeric);
  if atr<=0 or risk<atr*(c.entry_quality->>'minimumStopAtr')::numeric or risk>atr*(c.entry_quality->>'maximumStopAtr')::numeric
   or abs((p->>'tp2')::numeric-(p#>>'{confirmation,price}')::numeric)>atr*(c.entry_quality->>'maximumTargetAtr')::numeric then reason:='AI_OPPORTUNITY_OBSERVED_GEOMETRY_REQUIRED';exit;end if;
 end loop;
 return public.finish_ai_opportunity_generation_before_profiles(p_run_id,p_claim_token,p_generation_id,p_plans,p_response,reason);
end$$;

alter function public.ai_account_entry_current(uuid,uuid) rename to ai_account_entry_current_before_profiles;
create function public.ai_account_entry_current(p_account uuid,p_signal uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select public.ai_account_entry_current_before_profiles(p_account,p_signal) and exists(
  select 1 from public.connected_execution_accounts a join public.ai_execution_signals s on s.id=p_signal
  join public.ai_opportunity_plans o on o.id=s.opportunity_id and o.plan_hash=s.plan_hash where a.id=p_account
  and hashibot_private.ai_standard_profile_plan_matches(o.plan,hashibot_private.ai_account_standard_profile_id(a.account_mode,a.policy_overrides#>>'{ai_execution,market}')))
$$;

alter function public.project_ai_opportunity_for_execution(uuid,text) rename to project_ai_opportunity_for_execution_before_profiles;
create function public.project_ai_opportunity_for_execution(p_opportunity_id uuid,p_plan_hash text) returns integer
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$declare p jsonb;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select plan into p from public.ai_opportunity_plans where id=p_opportunity_id and plan_hash=p_plan_hash;
 if hashibot_private.ai_profile_binding_current(p) is distinct from true then return 0;end if;
 if not exists(select 1 from jsonb_array_elements_text(p#>'{consumerProfile,profileIds}')id where id not like 'SIGNAL_%' and hashibot_private.ai_standard_profile_plan_matches(p,id))then return 0;end if;
 return public.project_ai_opportunity_for_execution_before_profiles(p_opportunity_id,p_plan_hash);
end$$;

alter function public.ai_opportunity_publication_truth(text,text) rename to ai_opportunity_publication_truth_before_profiles;
create function public.ai_opportunity_publication_truth(p_event_id text,p_destination text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$declare result jsonb;p jsonb;profile_id text;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 result:=public.ai_opportunity_publication_truth_before_profiles(p_event_id,p_destination);
 if result->>'allowed' is distinct from 'true' then return result;end if;
 -- Existing delivered-plan outcomes use their original source/room-parent proof,
 -- even when a new profile revision or setting now blocks new entries.
 if result#>>'{event,type}' not in('WATCH','ACTIVE') then return result;end if;
 p:=result->'plan';profile_id:=case p->>'market' when 'crypto' then 'SIGNAL_CRYPTO' when 'forex' then 'SIGNAL_FOREX' end;
 if hashibot_private.ai_standard_profile_plan_matches(p,profile_id) is distinct from true then
  return jsonb_build_object('allowed',false,'reason','AI_SIGNAL_CONSUMER_PROFILE_MISMATCH');end if;
 return result;
end$$;

-- Existing native/legacy signal strategies keep their exact frozen frames and
-- management. Their numeric time stop must be present; prose is not a substitute.
create function hashibot_private.ai_signal_profile_context_matches(p_context jsonb,p_channel text) returns boolean
language plpgsql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
declare c public.ai_standard_consumer_catalog;r jsonb:=p_context->'consumerProfile';p jsonb;consumer_id text;h numeric;limit_seconds numeric;begin
 select * into c from public.ai_standard_consumer_catalog where id=1;
 consumer_id:=case p_channel when 'vip_crypto' then 'SIGNAL_CRYPTO' when 'vip_forex_gold' then 'SIGNAL_FOREX' end;
 p:=hashibot_private.ai_standard_profile(consumer_id);
 if p is null or jsonb_typeof(r) is distinct from 'object' or (select count(*)from jsonb_object_keys(r))<>7
  or r->>'schema' is distinct from 'signal-consumer-profile/v1' or r->'revision' is distinct from to_jsonb(c.revision)
  or r->>'profileId' is distinct from consumer_id or not(p->'allowedTracks' ? coalesce(r->>'track',''))
  or r->>'timeframe' is distinct from p_context->>'frame' or r->>'timeframe' not in('5m','15m','30m','1h','4h','1d')
  or nullif(r->>'management','') is null or r->>'management' is distinct from p_context->>'management'
  or jsonb_typeof(r->'maximumHoldingSeconds') is distinct from 'number' then return false;end if;
 h:=(r->>'maximumHoldingSeconds')::numeric;limit_seconds:=(p->'maximumHoldingSeconds'->>(r->>'track'))::numeric;
 return (h>0 and h=trunc(h) and limit_seconds is not null and h<=limit_seconds) is true;
exception when invalid_text_representation or numeric_value_out_of_range then return false;
end$$;

alter function public.ai_hybrid_strategy_publication_allowed(text,jsonb,text) rename to ai_hybrid_strategy_publication_allowed_before_profiles;
create function public.ai_hybrid_strategy_publication_allowed(p_event_type text,p_payload jsonb,p_destination text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare result jsonb;payload_value jsonb:=p_payload;life jsonb:=p_payload->'lifecycle';setup_id text;policy public.scanner_ai_review_policy;t timestamptz:=clock_timestamp();begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 result:=public.ai_hybrid_strategy_publication_allowed_before_profiles(p_event_type,p_payload,p_destination);
 if result->>'allowed' is distinct from 'true' or p_destination not in('free','vip_crypto','vip_forex_gold') then return result;end if;
 if p_event_type in('SIGNAL_QUALIFIED','SIGNAL_ACTIVATED') then return jsonb_build_object('allowed',false,'reason','AI_SIGNAL_STANDARD_PROFILE_REQUIRED');end if;
 if p_event_type='VIP_FREE_SAMPLE' and p_payload->>'kind'='PREVIEW' then
  if coalesce(p_payload->>'reference','')!~'^[a-f0-9-]{12}$' then return jsonb_build_object('allowed',false,'reason','AI_HYBRID_FREE_SOURCE_REQUIRED');end if;
  select payload into payload_value from public.canonical_lifecycle_events where event_type='VIP_CONDITIONAL' and id::text like (p_payload->>'reference')||'%' and payload->'lifecycle'->>'signal_status'='CONFIRMED' limit 1;
  if payload_value is null then return jsonb_build_object('allowed',false,'reason','AI_HYBRID_FREE_SOURCE_REQUIRED');end if;life:=payload_value->'lifecycle';
 elsif p_event_type<>'VIP_CONDITIONAL' or coalesce(life->>'signal_status','') not in('CONDITIONAL','CONFIRMED') then return result;end if;
 select * into policy from public.scanner_ai_review_policy where id=1;
 if policy.mode is distinct from 'REVIEW' or policy.approved_by is null or policy.valid_until is null or policy.valid_until<=t then
  return jsonb_build_object('allowed',false,'reason','AI_SIGNAL_PROFILE_CURRENT_APPROVAL_REQUIRED');end if;
 setup_id:=coalesce(life->>'parent_conditional_id',life->>'conditional_id',payload_value->>'setup_id');
 if not exists(select 1 from public.scanner_ai_reviews r join public.ai_generation_requests g on g.id=r.generation_id cross join lateral jsonb_array_elements(r.input_snapshot->'candidates')candidate
  where r.status='REVIEW_SELECTED' and r.mode='REVIEW' and r.pipeline_mode='PUBLISH' and r.policy_version=policy.version and r.expires_at>t and setup_id=any(r.selected_winners)
   and g.status='SUCCEEDED' and g.provider='openai' and g.operation='scanner_candidate_review' and g.request_key='scanner-review:'||r.batch_key
   and candidate->>'id'=setup_id and candidate->>'channel'=payload_value->>'channel' and candidate->>'symbol'=life->>'symbol' and candidate->>'direction'=life->>'direction'
   and candidate#>>'{context,strategyId}'=life->>'strategy_id'
   and (candidate#>>'{context,entry}')::numeric=coalesce((life->>'entry_price')::numeric,(life->>'projected_entry')::numeric)
   and (candidate#>>'{context,stop}')::numeric=(life->>'sl')::numeric and (candidate#>>'{context,target}')::numeric is not distinct from (life->>'tp1')::numeric
   and hashibot_private.ai_signal_profile_context_matches(candidate->'context',candidate->>'channel')
 ) then return jsonb_build_object('allowed',false,'reason','AI_SIGNAL_CONSUMER_PROFILE_MISMATCH');end if;
 return result;
end$$;

create function hashibot_private.assert_ai_consumer_profile_commit(p_evidence jsonb,p_decision jsonb) returns void
language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
declare c public.ai_standard_consumer_catalog;a public.connected_execution_accounts;profile_id text;receipt jsonb:=p_decision#>'{aiAdmission,profileSuitability}';begin
 select * into c from public.ai_standard_consumer_catalog where id=1;
 select * into a from public.connected_execution_accounts where id=(p_evidence#>>'{account,id}')::uuid;
 profile_id:=hashibot_private.ai_account_standard_profile_id(a.account_mode,a.policy_overrides#>>'{ai_execution,market}');
 if hashibot_private.ai_standard_profile_plan_matches(p_evidence#>'{ai_opportunity,plan}',profile_id) is distinct from true
  or receipt->>'profileId' is distinct from profile_id or receipt->'revision' is distinct from to_jsonb(c.revision)
  or receipt->'eligible' is distinct from 'true'::jsonb or receipt->'reasonCodes' is distinct from '[]'::jsonb
  or jsonb_typeof(p_decision#>'{aiAdmission,objective,plannedNetRewardToRisk}') is distinct from 'number'
  or (p_decision#>>'{aiAdmission,objective,plannedNetRewardToRisk}')::numeric+0.0000000001<(c.entry_quality->>'minimumNetRewardR')::numeric
  then raise exception 'AI_CONSUMER_PROFILE_COMMIT_REQUIRED';end if;
end$$;
do $patch$ declare definition text;target text;begin
 definition:=pg_get_functiondef('public.assert_ai_execution_commit(jsonb,jsonb,jsonb)'::regprocedure);
 target:='perform public.assert_ai_execution_lineage(p_evidence);';
 if position(target in definition)=0 then raise exception 'AI_PROFILE_COMMIT_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,target||' perform hashibot_private.assert_ai_consumer_profile_commit(p_evidence,p_decision);');execute definition;
end $patch$;

-- Renamed predecessors are implementation details, not a way around new entry
-- requirements. SECURITY DEFINER wrappers retain the original service-only API.
revoke all on function public.begin_ai_opportunity_generation_before_profiles(text,text,jsonb,text,integer,text),public.finish_ai_opportunity_generation_before_profiles(uuid,uuid,uuid,jsonb,jsonb,text),public.ai_account_entry_current_before_profiles(uuid,uuid),public.project_ai_opportunity_for_execution_before_profiles(uuid,text),public.ai_opportunity_publication_truth_before_profiles(text,text),public.ai_hybrid_strategy_publication_allowed_before_profiles(text,jsonb,text) from public,anon,authenticated,service_role;
revoke all on function hashibot_private.ai_standard_profile(text),hashibot_private.ai_account_standard_profile_id(text,text),hashibot_private.ai_profile_binding_current(jsonb),hashibot_private.ai_standard_profile_plan_matches(jsonb,text),hashibot_private.ai_market_evidence_key(jsonb),hashibot_private.ai_observation_evidence_key(jsonb),hashibot_private.ai_market_evidence_identity(),hashibot_private.ai_claim_market_observations(),hashibot_private.ai_signal_profile_context_matches(jsonb,text),hashibot_private.assert_ai_consumer_profile_commit(jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.ai_consumer_profile_catalog(),public.ai_consumer_profile_demand(boolean),public.ai_unreviewed_opportunity_observations(jsonb),public.begin_ai_opportunity_generation(text,text,jsonb,text,integer,text),public.finish_ai_opportunity_generation(uuid,uuid,uuid,jsonb,jsonb,text),public.ai_account_entry_current(uuid,uuid),public.project_ai_opportunity_for_execution(uuid,text),public.ai_opportunity_publication_truth(text,text),public.ai_hybrid_strategy_publication_allowed(text,jsonb,text) from public,anon,authenticated;
grant execute on function public.ai_consumer_profile_catalog(),public.ai_consumer_profile_demand(boolean),public.ai_unreviewed_opportunity_observations(jsonb),public.begin_ai_opportunity_generation(text,text,jsonb,text,integer,text),public.finish_ai_opportunity_generation(uuid,uuid,uuid,jsonb,jsonb,text),public.ai_account_entry_current(uuid,uuid),public.project_ai_opportunity_for_execution(uuid,text),public.ai_opportunity_publication_truth(text,text),public.ai_hybrid_strategy_publication_allowed(text,jsonb,text) to service_role;
