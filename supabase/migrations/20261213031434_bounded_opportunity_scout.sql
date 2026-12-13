-- AI discovery observes existing scanner data. It cannot create signals, orders or strategy settings.
create table public.opportunity_scout_policy (
 id integer primary key check(id=1),version integer not null default 1 check(version>0),mode text not null default 'OFF' check(mode in('OFF','SHADOW','WATCHLIST')),
 max_symbols integer not null default 8 check(max_symbols between 1 and 12),max_snapshots integer not null default 12 check(max_snapshots between 1 and 24),max_hypotheses integer not null default 3 check(max_hypotheses between 1 and 4),
 daily_review_limit integer not null default 12 check(daily_review_limit between 1 and 48),min_interval_seconds integer not null default 1800 check(min_interval_seconds between 900 and 86400),
 timeout_ms integer not null default 8000 check(timeout_ms between 1000 and 15000),max_output_tokens integer not null default 2400 check(max_output_tokens between 512 and 4096),
 symbols text[] not null default '{}',approved_at timestamptz,approved_by uuid references auth.users(id),valid_until timestamptz,updated_at timestamptz not null default now(),
 check(cardinality(symbols)<=40),check(mode='OFF' or (approved_at is not null and approved_by is not null and valid_until>approved_at))
);
insert into public.opportunity_scout_policy(id)values(1);
create table public.opportunity_scout_reviews (
 id uuid primary key default gen_random_uuid(),batch_key text not null unique check(batch_key~'^[a-f0-9]{64}$'),scanner_run_id uuid not null references public.scanner_runs(id),
 scope text not null check(scope='VIP_OPPORTUNITY_DISCOVERY'),pipeline_mode text not null check(pipeline_mode in('PUBLISH','SHADOW')),policy_version integer not null,
 mode text not null check(mode in('SHADOW','WATCHLIST')),status text not null default 'PENDING' check(status in('PENDING','SHADOW','WATCHLIST','NO_OPPORTUNITY','HELD')),
 claim_token uuid not null default gen_random_uuid(),expires_at timestamptz not null,input_snapshot jsonb not null check(octet_length(input_snapshot::text)<=131072),
 source_symbols text[] not null,snapshot_count integer not null check(snapshot_count between 1 and 24),qualified_candidate_count integer not null check(qualified_candidate_count>=0),
 output jsonb,publications jsonb not null default '[]'::jsonb,provenance jsonb,generation_id uuid references public.ai_generation_requests(id),safe_reason text,
 created_at timestamptz not null default now(),finished_at timestamptz,
 check(output is null or octet_length(output::text)<=32768),check(jsonb_typeof(publications)='array' and jsonb_array_length(publications)<=2),
 check(safe_reason is null or safe_reason~'^(OPPORTUNITY_SCOUT|AI|TELEGRAM)_[A-Z0-9_]+$')
);
create index opportunity_scout_recent on public.opportunity_scout_reviews(created_at desc);
create index opportunity_scout_run on public.opportunity_scout_reviews(scanner_run_id);
alter table public.opportunity_scout_policy enable row level security;
alter table public.opportunity_scout_reviews enable row level security;
create policy scout_policy_admin_read on public.opportunity_scout_policy for select to authenticated using(public.is_admin());
create policy scout_reviews_admin_read on public.opportunity_scout_reviews for select to authenticated using(public.is_admin());
revoke all on public.opportunity_scout_policy,public.opportunity_scout_reviews from public,anon,authenticated;
grant select on public.opportunity_scout_policy to authenticated;
grant select(id,batch_key,scanner_run_id,scope,pipeline_mode,policy_version,mode,status,expires_at,source_symbols,snapshot_count,qualified_candidate_count,output,publications,provenance,generation_id,safe_reason,created_at,finished_at) on public.opportunity_scout_reviews to authenticated;
grant all on public.opportunity_scout_policy,public.opportunity_scout_reviews to service_role;

create or replace function public.save_opportunity_scout_policy(p_actor uuid,p_expected_version integer,p_mode text,p_max_symbols integer,p_max_snapshots integer,p_max_hypotheses integer,p_daily_review_limit integer,p_min_interval_seconds integer,p_timeout_ms integer,p_max_output_tokens integer,p_symbols text[],p_valid_until timestamptz)
returns public.opportunity_scout_policy language plpgsql security definer set search_path=public as $$
declare p opportunity_scout_policy;t timestamptz:=clock_timestamp();begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'ADMIN_AUTHORIZATION_REQUIRED';end if;
 select * into p from opportunity_scout_policy where id=1 for update;
 if not found or p_expected_version is distinct from p.version then raise exception 'OPPORTUNITY_SCOUT_POLICY_CHANGED_RELOAD_REQUIRED';end if;
 if p_mode is null or p_mode not in('OFF','SHADOW','WATCHLIST') or p_max_symbols is null or p_max_symbols not between 1 and 12 or p_max_snapshots is null or p_max_snapshots not between 1 and 24 or p_max_hypotheses is null or p_max_hypotheses not between 1 and 4 or p_daily_review_limit is null or p_daily_review_limit not between 1 and 48 or p_min_interval_seconds is null or p_min_interval_seconds not between 900 and 86400 or p_timeout_ms is null or p_timeout_ms not between 1000 and 15000 or p_max_output_tokens is null or p_max_output_tokens not between 512 and 4096 or p_symbols is null or cardinality(p_symbols)>40 or cardinality(p_symbols)<>(select count(distinct x)from unnest(p_symbols)x) or exists(select 1 from unnest(p_symbols)s where s!~'^[A-Z0-9]{3,24}$') then raise exception 'OPPORTUNITY_SCOUT_POLICY_INVALID';end if;
 if p_mode<>'OFF' and (p_valid_until is null or p_valid_until<=t or p_valid_until>t+interval '30 days') then raise exception 'OPPORTUNITY_SCOUT_EXPIRY_REQUIRED';end if;
 update opportunity_scout_policy set version=version+1,mode=p_mode,max_symbols=p_max_symbols,max_snapshots=p_max_snapshots,max_hypotheses=p_max_hypotheses,daily_review_limit=p_daily_review_limit,min_interval_seconds=p_min_interval_seconds,timeout_ms=p_timeout_ms,max_output_tokens=p_max_output_tokens,symbols=p_symbols,
  approved_at=case when p_mode='OFF' then null else t end,approved_by=case when p_mode='OFF' then null else p_actor end,valid_until=case when p_mode='OFF' then null else p_valid_until end,updated_at=t where id=1 returning * into p;
 insert into phase_o_audit(actor_id,event_type,entity_type,entity_id,safe_metadata)values(p_actor,'OPPORTUNITY_SCOUT_POLICY_SAVED','OPPORTUNITY_SCOUT_POLICY','1',to_jsonb(p)||jsonb_build_object('creates_signals',false,'execution_authority',false));return p;
end $$;

create or replace function public.begin_opportunity_scout(p_batch_key text,p_scanner_run_id uuid,p_pipeline_mode text,p_policy_version integer,p_input jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare p opportunity_scout_policy;r opportunity_scout_reviews;t timestamptz;day_at timestamptz;n integer;last_at timestamptz;expiry timestamptz;symbols text[];begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into p from opportunity_scout_policy where id=1 for update;t:=clock_timestamp();
 if not found or p.mode='OFF' or p.approved_at is null or p.approved_by is null or p.valid_until<=t or p.version is distinct from p_policy_version then return jsonb_build_object('state','HELD','reason','OPPORTUNITY_SCOUT_POLICY_INACTIVE');end if;
 if p_batch_key is null or p_batch_key!~'^[a-f0-9]{64}$' or p_pipeline_mode is null or p_pipeline_mode not in('PUBLISH','SHADOW') or p_input->>'scope' is distinct from 'VIP_OPPORTUNITY_DISCOVERY' or p_input->>'contract' is distinct from 'opportunity-scout/v1' or p_input->>'pipelineMode' is distinct from p_pipeline_mode or octet_length(p_input::text)>131072 then raise exception 'OPPORTUNITY_SCOUT_SCOPE_INVALID';end if;
 select * into r from opportunity_scout_reviews where batch_key=p_batch_key;
 if found then
  if r.status='PENDING' and r.expires_at<=t then update opportunity_scout_reviews set status='HELD',safe_reason='OPPORTUNITY_SCOUT_CLAIM_EXPIRED',finished_at=t where id=r.id returning * into r;end if;
  -- Service-only cache reads retain the original observation snapshot for validation.
  -- The Admin overview and authenticated table grants still exclude it and claim tokens.
  return jsonb_build_object('state','CACHED','review',to_jsonb(r)-'claim_token');
 end if;
 if jsonb_typeof(p_input->'snapshots') is distinct from 'array' or jsonb_array_length(p_input->'snapshots') not between 1 and p.max_snapshots or jsonb_typeof(p_input->'evidence') is distinct from 'array' or coalesce((p_input->>'qualifiedCandidateCount')::integer,-1)<0 then raise exception 'OPPORTUNITY_SCOUT_INPUT_INVALID';end if;
 select array_agg(distinct s->>'symbol') into symbols from jsonb_array_elements(p_input->'snapshots')s;
 if cardinality(symbols)>p.max_symbols or exists(select 1 from jsonb_array_elements(p_input->'snapshots')s where s->>'id' is null or s->>'symbol' is null or s->>'channel' not in('vip_crypto','vip_forex_gold') or s->>'channel' is null or jsonb_typeof(s->'bars') is distinct from 'array' or jsonb_array_length(s->'bars')<>32) or (cardinality(p.symbols)>0 and not symbols<@p.symbols) then raise exception 'OPPORTUNITY_SCOUT_SNAPSHOT_BOUNDS';end if;
 expiry:=(p_input->>'expiresAt')::timestamptz;
 if expiry is null or expiry<=t+p.timeout_ms*interval '1 millisecond' or expiry>t+interval '16 minutes' or expiry>p.valid_until or (p_input->>'asOf')::timestamptz>t+interval '5 seconds' then raise exception 'OPPORTUNITY_SCOUT_EVIDENCE_EXPIRING';end if;
 day_at:=date_trunc('day',t at time zone 'Africa/Nairobi') at time zone 'Africa/Nairobi';
 select count(*) into n from opportunity_scout_reviews where created_at>=day_at;
 if n>=p.daily_review_limit then return jsonb_build_object('state','HELD','reason','OPPORTUNITY_SCOUT_DAILY_LIMIT');end if;
 select max(created_at) into last_at from opportunity_scout_reviews;
 if last_at is not null and t<last_at+p.min_interval_seconds*interval '1 second' then return jsonb_build_object('state','HELD','reason','OPPORTUNITY_SCOUT_MIN_INTERVAL');end if;
 insert into opportunity_scout_reviews(batch_key,scanner_run_id,scope,pipeline_mode,policy_version,mode,expires_at,input_snapshot,source_symbols,snapshot_count,qualified_candidate_count,created_at)
 values(p_batch_key,p_scanner_run_id,'VIP_OPPORTUNITY_DISCOVERY',p_pipeline_mode,p.version,p.mode,expiry,p_input,symbols,jsonb_array_length(p_input->'snapshots'),(p_input->>'qualifiedCandidateCount')::integer,t) returning * into r;
 return jsonb_build_object('state','CLAIMED','review',to_jsonb(r));
end $$;

create or replace function public.finish_opportunity_scout(p_review_id uuid,p_claim_token uuid,p_generation_id uuid,p_output jsonb,p_publications jsonb,p_provenance jsonb,p_safe_reason text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare p opportunity_scout_policy;r opportunity_scout_reviews;g ai_generation_requests;t timestamptz;reason text:=p_safe_reason;proof jsonb;next_status text;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into p from opportunity_scout_policy where id=1 for update;select * into r from opportunity_scout_reviews where id=p_review_id for update;t:=clock_timestamp();
 if not found or r.claim_token is distinct from p_claim_token then raise exception 'OPPORTUNITY_SCOUT_CLAIM_INVALID';end if;
 if r.status<>'PENDING' then return to_jsonb(r)-'claim_token'-'input_snapshot';end if;
 if reason is not null and reason!~'^(OPPORTUNITY_SCOUT|AI|TELEGRAM)_[A-Z0-9_]+$' then reason:='OPPORTUNITY_SCOUT_OUTPUT_REJECTED';end if;
 if p_generation_id is not null then
  select * into g from ai_generation_requests where id=p_generation_id;
  if not found or g.operation<>'opportunity_scout' or g.request_key is distinct from 'opportunity-scout:'||r.batch_key or g.provider<>'openai' then raise exception 'OPPORTUNITY_SCOUT_GENERATION_BINDING_INVALID';end if;
  proof:=coalesce(p_provenance,'{}'::jsonb)||jsonb_build_object('provider',g.provider,'model',g.model,'responseId',g.response_id,'requestId',g.request_id,'requestKey',g.request_key,'generationId',g.id,'inputTokens',g.input_tokens,'outputTokens',g.output_tokens,'totalTokens',g.total_tokens,'reasoningTokens',g.reasoning_tokens,'cachedInputTokens',g.cached_input_tokens,'cacheWriteTokens',g.cache_write_tokens,'latencyMs',g.latency_ms,'estimatedCostUsd',g.charged_cost_microusd::numeric/1000000,'ledgerStatus',g.status);
 end if;
 if reason is null then
  if g.id is null or g.status<>'SUCCEEDED' or g.response_id is null then raise exception 'OPPORTUNITY_SCOUT_SUCCESS_RECEIPT_REQUIRED';end if;
  if p_output->>'classification' is null or p_output->>'classification' not in('WATCHLIST','NO_OPPORTUNITY') or jsonb_typeof(p_output->'opportunities') is distinct from 'array' or jsonb_array_length(p_output->'opportunities')>p.max_hypotheses or ((p_output->>'classification'='WATCHLIST') is distinct from (jsonb_array_length(p_output->'opportunities')>0)) or jsonb_typeof(p_publications) is distinct from 'array' or jsonb_array_length(p_publications)>2 then raise exception 'OPPORTUNITY_SCOUT_OUTPUT_INVALID';end if;
  if exists(select 1 from jsonb_array_elements(p_output->'opportunities')o where not exists(select 1 from jsonb_array_elements(r.input_snapshot->'snapshots')s where s->>'id'=o->>'observationId' and s->>'symbol'=o->>'symbol')) then raise exception 'OPPORTUNITY_SCOUT_OBSERVATION_REQUIRED';end if;
  if exists(select 1 from jsonb_array_elements(p_publications)e where e->>'source_type' is distinct from 'OPPORTUNITY_SCOUT' or e->'source_ids' is distinct from jsonb_build_array(r.id::text) or e->>'content_type' is distinct from 'WATCHLIST_UPDATE' or e->>'audience' is distinct from 'vip' or e->>'content_id' is distinct from 'opportunity-scout:'||r.batch_key||':'||(e->'market_scope'->>0) or e->>'dedupe_key' is distinct from e->>'content_id' or e->'market_scope' not in('["crypto"]'::jsonb,'["forex"]'::jsonb) or (e->>'expires_at')::timestamptz is distinct from r.expires_at or e->>'generated_at' is distinct from r.input_snapshot->>'asOf') then raise exception 'OPPORTUNITY_SCOUT_PUBLICATION_BINDING_INVALID';end if;
  if r.expires_at<=t then reason:='OPPORTUNITY_SCOUT_EXPIRED';elsif p.mode='OFF' or p.version<>r.policy_version or p.approved_by is null or p.valid_until<=t then reason:='OPPORTUNITY_SCOUT_POLICY_CHANGED';end if;
 end if;
 next_status:=case when reason is not null then 'HELD' when p_output->>'classification'='NO_OPPORTUNITY' then 'NO_OPPORTUNITY' when p.mode='WATCHLIST' and r.mode='WATCHLIST' and r.pipeline_mode='PUBLISH' then 'WATCHLIST' else 'SHADOW' end;
 update opportunity_scout_reviews set status=next_status,output=case when p_safe_reason is null then p_output else null end,
  publications=case when next_status='WATCHLIST' then p_publications else '[]'::jsonb end,generation_id=p_generation_id,provenance=proof,safe_reason=reason,finished_at=t where id=r.id returning * into r;
 return to_jsonb(r)-'claim_token'-'input_snapshot';
end $$;

-- Called again by the canonical publication worker immediately before send. Queued text
-- cannot survive a pause/version change or be altered independently of its scout receipt.
create or replace function public.opportunity_scout_publication_allowed(p_editorial jsonb,p_destination text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r opportunity_scout_reviews;p opportunity_scout_policy;g ai_generation_requests;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if p_editorial->>'source_type' is distinct from 'OPPORTUNITY_SCOUT' or p_editorial->>'content_type' is distinct from 'WATCHLIST_UPDATE' or p_destination not in('vip_crypto','vip_forex_gold') or p_destination is null then return jsonb_build_object('allowed',false,'reason','OPPORTUNITY_SCOUT_PUBLICATION_SCOPE_INVALID');end if;
 select * into r from opportunity_scout_reviews where id::text=p_editorial->'source_ids'->>0;
 select * into p from opportunity_scout_policy where id=1;select * into g from ai_generation_requests where id=r.generation_id;
 if r.id is null or r.status<>'WATCHLIST' or r.pipeline_mode<>'PUBLISH' or p.mode<>'WATCHLIST' or p.version<>r.policy_version or p.approved_by is null or p.valid_until<=clock_timestamp() or r.expires_at<=clock_timestamp() or g.operation is distinct from 'opportunity_scout' or g.status is distinct from 'SUCCEEDED' or g.provider is distinct from 'openai' or g.request_key is distinct from 'opportunity-scout:'||r.batch_key or not exists(select 1 from jsonb_array_elements(r.publications)e where e=p_editorial) or p_editorial->'market_scope' is distinct from (case when p_destination='vip_crypto' then '["crypto"]' else '["forex"]' end)::jsonb then return jsonb_build_object('allowed',false,'reason','OPPORTUNITY_SCOUT_SOURCE_UNAVAILABLE');end if;
 return jsonb_build_object('allowed',true,'review_id',r.id,'policy_version',p.version);
end $$;

create or replace function public.opportunity_scout_overview()
returns jsonb language plpgsql security definer set search_path=public as $$
declare p opportunity_scout_policy;recent jsonb;day jsonb;day_at timestamptz;begin
 if auth.role() is distinct from 'service_role' and not coalesce(public.is_admin(),false) then raise exception 'ADMIN_AUTHORIZATION_REQUIRED';end if;
 select * into p from opportunity_scout_policy where id=1;
 select coalesce(jsonb_agg(to_jsonb(r)-'claim_token'-'input_snapshot'),'[]'::jsonb) into recent from(select * from opportunity_scout_reviews order by created_at desc limit 20)r;
 day_at:=date_trunc('day',clock_timestamp() at time zone 'Africa/Nairobi') at time zone 'Africa/Nairobi';
 select jsonb_build_object('reviews',count(*),'generated',count(*)filter(where status in('SHADOW','WATCHLIST','NO_OPPORTUNITY')),'watchlist',count(*)filter(where status='WATCHLIST'),'shadow',count(*)filter(where status='SHADOW'),'no_opportunity',count(*)filter(where status='NO_OPPORTUNITY'),'held',count(*)filter(where status='HELD'),'pending',count(*)filter(where status='PENDING'),'limit',p.daily_review_limit,'timezone','Africa/Nairobi','starts_at',day_at) into day from opportunity_scout_reviews where created_at>=day_at;
 return jsonb_build_object('state','OK','policy',to_jsonb(p),'recent',recent,'day',day,'scope','VIP_OPPORTUNITY_DISCOVERY','creates_signals',false,'execution_authority',false);
end $$;
revoke all on function public.save_opportunity_scout_policy(uuid,integer,text,integer,integer,integer,integer,integer,integer,integer,text[],timestamptz),public.begin_opportunity_scout(text,uuid,text,integer,jsonb),public.finish_opportunity_scout(uuid,uuid,uuid,jsonb,jsonb,jsonb,text),public.opportunity_scout_publication_allowed(jsonb,text),public.opportunity_scout_overview() from public,anon,authenticated;
grant execute on function public.save_opportunity_scout_policy(uuid,integer,text,integer,integer,integer,integer,integer,integer,integer,text[],timestamptz),public.begin_opportunity_scout(text,uuid,text,integer,jsonb),public.finish_opportunity_scout(uuid,uuid,uuid,jsonb,jsonb,jsonb,text),public.opportunity_scout_publication_allowed(jsonb,text) to service_role;
grant execute on function public.opportunity_scout_overview() to authenticated,service_role;

alter table public.ai_generation_requests drop constraint ai_generation_requests_operation_check;
alter table public.ai_generation_requests add constraint ai_generation_requests_operation_check check(operation in('market_intelligence','editorial','scanner_candidate_review','opportunity_scout'));

create or replace function public.reserve_ai_generation(p_request_key text,p_operation text,p_role text,p_task text,p_provider text,p_model text,p_model_tier text,p_input_token_bound integer,p_max_output_tokens integer,p_job_id uuid default null,p_campaign_id uuid default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare p ai_generation_budget_policy; c phase_o_agent_configurations; campaign phase_o_campaigns; j phase_o_agent_jobs; price ai_generation_model_prices; r ai_generation_requests;
 units bigint; cost bigint; day_at timestamptz; now_at timestamptz; day_cost bigint; period_cost bigint; day_units bigint; period_units bigint; role_units bigint;
begin
 if auth.role()<>'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
 select * into p from ai_generation_budget_policy where id=1 for update;
 now_at:=clock_timestamp();
 if not found or not p.enabled or p.daily_cost_cap_microusd<=0 or p.period_cost_cap_microusd<=0 or p.daily_token_cap<=0 or p.period_token_cap<=0 then raise exception 'AI_BUDGET_DISABLED'; end if;
 if p.credit_period_start is null or p.credit_period_end is null or now_at<p.credit_period_start or now_at>=p.credit_period_end then raise exception 'AI_CREDIT_PERIOD_INACTIVE'; end if;
 if p_request_key is null or length(p_request_key) not between 1 and 200 or p_operation not in('market_intelligence','editorial','scanner_candidate_review','opportunity_scout') or p_model_tier not in('deep','routine') or p_input_token_bound is null or p_input_token_bound not between 1 and 131072 or p_max_output_tokens is null or p_max_output_tokens not between 128 and 8192 then raise exception 'AI_REQUEST_INVALID'; end if;
 if p_operation in('market_intelligence','scanner_candidate_review','opportunity_scout') and p_provider is distinct from 'openai' then raise exception 'AI_MARKET_PROVIDER_REQUIRED'; end if;
 if exists(select 1 from ai_generation_requests where request_key=p_request_key) then raise exception 'AI_REQUEST_ALREADY_RESERVED'; end if;
 select * into c from phase_o_agent_configurations where role=p_role for update;
 if not found or not c.enabled or c.paused_at is not null or c.monthly_budget_units<=0 or not(p_task=any(c.permitted_tasks)) then raise exception 'AI_ROLE_DISABLED_OR_TASK_DENIED'; end if;
 if c.provider<>p_provider or (case when p_model_tier='deep' then c.analysis_model else c.model end)<>p_model then raise exception 'AI_CONFIGURATION_CHANGED'; end if;
 if p_operation in('market_intelligence','scanner_candidate_review','opportunity_scout') and (p_role<>'CONTENT_PROOF' or p_task<>'MARKET_CONTEXT' or p_job_id is not null or p_campaign_id is not null) then raise exception 'AI_INTELLIGENCE_SCOPE_INVALID'; end if;
 if p_operation='scanner_candidate_review' and not exists(
  select 1 from scanner_ai_reviews review_claim join scanner_ai_review_policy review_policy on review_policy.id=1
  where 'scanner-review:'||review_claim.batch_key=p_request_key and review_claim.status='PENDING' and review_claim.scope='VIP_SIGNAL_SELECTION'
   and review_claim.policy_version=review_policy.version and review_policy.mode in('SHADOW','RERANK') and review_policy.approved_at is not null and review_policy.approved_by is not null
   and review_policy.valid_until>now_at and review_claim.expires_at>now_at and p_model_tier='deep' and p_max_output_tokens<=review_policy.max_output_tokens
 ) then raise exception 'SCANNER_AI_ACTIVE_CLAIM_REQUIRED'; end if;
 if p_operation='opportunity_scout' and not exists(
  select 1 from opportunity_scout_reviews scout_claim join opportunity_scout_policy scout_policy on scout_policy.id=1
  where 'opportunity-scout:'||scout_claim.batch_key=p_request_key and scout_claim.status='PENDING' and scout_claim.scope='VIP_OPPORTUNITY_DISCOVERY'
   and scout_claim.policy_version=scout_policy.version and scout_policy.mode in('SHADOW','WATCHLIST') and scout_policy.approved_at is not null and scout_policy.approved_by is not null
   and scout_policy.valid_until>now_at and scout_claim.expires_at>now_at and p_model_tier='deep' and p_max_output_tokens<=scout_policy.max_output_tokens
 ) then raise exception 'OPPORTUNITY_SCOUT_ACTIVE_CLAIM_REQUIRED';end if;
 if p_operation='editorial' then
  select * into j from phase_o_agent_jobs where id=p_job_id;
  if not found or j.role<>p_role or j.task<>p_task or j.campaign_id is distinct from p_campaign_id or j.status<>'CLAIMED' or j.lease_expires_at<=now_at then raise exception 'AI_JOB_SCOPE_INVALID'; end if;
 end if;
 select * into price from ai_generation_model_prices where provider=p_provider and model=p_model and enabled and valid_until>now_at;
 if not found then raise exception 'AI_MODEL_PRICE_UNCONFIGURED'; end if;
 units:=p_input_token_bound::bigint+p_max_output_tokens;
 cost:=ceil(p_input_token_bound*greatest(price.input_microusd_per_token,price.cache_write_microusd_per_token,price.cached_input_microusd_per_token)+p_max_output_tokens*price.output_microusd_per_token);
 day_at:=date_trunc('day',now_at at time zone 'Africa/Nairobi') at time zone 'Africa/Nairobi';
 select coalesce(sum(charged_cost_microusd) filter(where created_at>=day_at),0),coalesce(sum(charged_units) filter(where created_at>=day_at),0),coalesce(sum(charged_cost_microusd) filter(where credit_period_start=p.credit_period_start and credit_period_end=p.credit_period_end),0),coalesce(sum(charged_units) filter(where credit_period_start=p.credit_period_start and credit_period_end=p.credit_period_end),0) into day_cost,day_units,period_cost,period_units from ai_generation_requests;
 if day_cost+cost>p.daily_cost_cap_microusd or period_cost+cost>p.period_cost_cap_microusd then raise exception 'AI_COST_CAP_EXHAUSTED'; end if;
 if day_units+units>p.daily_token_cap or period_units+units>p.period_token_cap then raise exception 'AI_TOKEN_CAP_EXHAUSTED'; end if;
 select coalesce(sum(charged_units),0) into role_units from ai_generation_requests where role=p_role and created_at>=date_trunc('month',now_at);
 select role_units+coalesce(sum(usage_units),0) into role_units from phase_o_usage where role=p_role and generation_id is null and created_at>=date_trunc('month',now_at);
 if role_units+units>c.monthly_budget_units then raise exception 'AGENT_BUDGET_EXHAUSTED'; end if;
 if p_campaign_id is not null then
  select * into campaign from phase_o_campaigns where id=p_campaign_id for update;
  if not found or campaign.status not in('DRAFT','ACTIVE') then raise exception 'CAMPAIGN_NOT_ELIGIBLE'; end if;
  if campaign.spent_units+units>campaign.budget_units then raise exception 'CAMPAIGN_BUDGET_EXHAUSTED'; end if;
  update phase_o_campaigns set spent_units=spent_units+units,updated_at=now_at where id=campaign.id;
 end if;
 insert into ai_generation_requests(request_key,operation,role,task,job_id,campaign_id,provider,requested_model,input_token_bound,max_output_tokens,reserved_units,charged_units,reserved_cost_microusd,charged_cost_microusd,price_snapshot,day_start,credit_period_start,credit_period_end,created_at)
 values(p_request_key,p_operation,p_role,p_task,p_job_id,p_campaign_id,p_provider,p_model,p_input_token_bound,p_max_output_tokens,units,units,cost,cost,to_jsonb(price),day_at,p.credit_period_start,p.credit_period_end,now_at) returning * into r;
 if p_job_id is not null then insert into phase_o_usage(job_id,campaign_id,role,model,usage_units,generation_id,created_at) values(p_job_id,p_campaign_id,p_role,p_model,units,r.id,now_at); end if;
 return jsonb_build_object('generation_id',r.id,'reservation_token',r.reservation_token,'reserved_cost_microusd',cost,'reserved_units',units,'price',r.price_snapshot);
end $$;

revoke all on function public.reserve_ai_generation(text,text,text,text,text,text,text,integer,integer,uuid,uuid) from public,anon,authenticated;
grant execute on function public.reserve_ai_generation(text,text,text,text,text,text,text,integer,integer,uuid,uuid) to service_role;
