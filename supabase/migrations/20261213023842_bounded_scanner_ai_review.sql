-- Qualified VIP signal selection only. No account, broker, order or strategy mutation authority.
-- OFF until the owner saves a bounded, expiring policy and separately enables AI allowances.
create table public.scanner_ai_review_policy (
 id integer primary key check(id=1), version integer not null default 1 check(version>0),
 mode text not null default 'OFF' check(mode in('OFF','SHADOW','RERANK')),
 max_candidates integer not null default 12 check(max_candidates between 1 and 20),
 max_rank_shift integer not null default 2 check(max_rank_shift between 0 and 5),
 daily_review_limit integer not null default 24 check(daily_review_limit between 1 and 96),
 min_interval_seconds integer not null default 300 check(min_interval_seconds between 300 and 86400),
 timeout_ms integer not null default 8000 check(timeout_ms between 1000 and 15000),
 max_output_tokens integer not null default 2400 check(max_output_tokens between 512 and 4096),
 approved_at timestamptz, approved_by uuid references auth.users(id), valid_until timestamptz,
 updated_at timestamptz not null default now(),
 check(mode='OFF' or (approved_at is not null and approved_by is not null and valid_until>approved_at))
);
insert into public.scanner_ai_review_policy(id)values(1);
create table public.scanner_ai_reviews (
 id uuid primary key default gen_random_uuid(), batch_key text not null unique check(batch_key~'^[a-f0-9]{64}$'),
 scanner_run_id uuid not null references public.scanner_runs(id),
 scope text not null check(scope='VIP_SIGNAL_SELECTION'), pipeline_mode text not null check(pipeline_mode in('SHADOW','PUBLISH')),
 policy_version integer not null, mode text not null check(mode in('SHADOW','RERANK')),
 status text not null default 'PENDING' check(status in('PENDING','SHADOW','RERANK_SELECTED','FALLBACK')),
 claim_token uuid not null default gen_random_uuid(), expires_at timestamptz not null,
 input_snapshot jsonb not null check(octet_length(input_snapshot::text)<=131072),
 baseline_order text[] not null, proposed_order text[], selected_order text[] not null,
 baseline_winners text[] not null, proposed_winners text[], selected_winners text[] not null,
 conflict_ids text[] not null default '{}', output jsonb, provenance jsonb,
 generation_id uuid references public.ai_generation_requests(id), safe_reason text,
 created_at timestamptz not null default now(), finished_at timestamptz,
 check(output is null or octet_length(output::text)<=32768),
 check(safe_reason is null or safe_reason~'^(SCANNER_AI|AI)_[A-Z0-9_]+$')
);
create index scanner_ai_reviews_recent on public.scanner_ai_reviews(created_at desc);
create index scanner_ai_reviews_run on public.scanner_ai_reviews(scanner_run_id);
alter table public.scanner_ai_review_policy enable row level security;
alter table public.scanner_ai_reviews enable row level security;
create policy scanner_ai_policy_admin_read on public.scanner_ai_review_policy for select to authenticated using(public.is_admin());
create policy scanner_ai_reviews_admin_read on public.scanner_ai_reviews for select to authenticated using(public.is_admin());
revoke all on public.scanner_ai_review_policy,public.scanner_ai_reviews from public,anon,authenticated;
grant select on public.scanner_ai_review_policy to authenticated;
-- Raw claim tokens and input snapshots are not exposed to the browser, including Admin.
grant select(id,batch_key,scanner_run_id,scope,pipeline_mode,policy_version,mode,status,expires_at,baseline_order,proposed_order,selected_order,baseline_winners,proposed_winners,selected_winners,conflict_ids,output,provenance,generation_id,safe_reason,created_at,finished_at) on public.scanner_ai_reviews to authenticated;
grant all on public.scanner_ai_review_policy,public.scanner_ai_reviews to service_role;

create or replace function public.save_scanner_ai_review_policy(p_actor uuid,p_expected_version integer,p_mode text,p_max_candidates integer,p_max_rank_shift integer,p_daily_review_limit integer,p_min_interval_seconds integer,p_timeout_ms integer,p_max_output_tokens integer,p_valid_until timestamptz)
returns public.scanner_ai_review_policy language plpgsql security definer set search_path=public as $$
declare p scanner_ai_review_policy; t timestamptz:=clock_timestamp(); begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'ADMIN_AUTHORIZATION_REQUIRED'; end if;
 select * into p from scanner_ai_review_policy where id=1 for update;
 if not found or p_expected_version is distinct from p.version then raise exception 'SCANNER_AI_POLICY_CHANGED_RELOAD_REQUIRED'; end if;
 if p_mode is null or p_mode not in('OFF','SHADOW','RERANK') or p_max_candidates is null or p_max_candidates not between 1 and 20 or p_max_rank_shift is null or p_max_rank_shift not between 0 and 5 or p_daily_review_limit is null or p_daily_review_limit not between 1 and 96 or p_min_interval_seconds is null or p_min_interval_seconds not between 300 and 86400 or p_timeout_ms is null or p_timeout_ms not between 1000 and 15000 or p_max_output_tokens is null or p_max_output_tokens not between 512 and 4096 then raise exception 'SCANNER_AI_POLICY_INVALID'; end if;
 if p_mode<>'OFF' and (p_valid_until is null or p_valid_until<=t or p_valid_until>t+interval '30 days') then raise exception 'SCANNER_AI_POLICY_EXPIRY_REQUIRED'; end if;
 update scanner_ai_review_policy set version=version+1,mode=p_mode,max_candidates=p_max_candidates,max_rank_shift=p_max_rank_shift,
  daily_review_limit=p_daily_review_limit,min_interval_seconds=p_min_interval_seconds,timeout_ms=p_timeout_ms,max_output_tokens=p_max_output_tokens,
  approved_at=case when p_mode='OFF' then null else t end,approved_by=case when p_mode='OFF' then null else p_actor end,
  valid_until=case when p_mode='OFF' then null else p_valid_until end,updated_at=t where id=1 returning * into p;
 insert into phase_o_audit(actor_id,event_type,entity_type,entity_id,safe_metadata)values(p_actor,'SCANNER_AI_POLICY_SAVED','SCANNER_AI_POLICY','1',to_jsonb(p)||jsonb_build_object('scope','VIP_SIGNAL_SELECTION','execution_authority',false,'performance_improvement_established',false));
 return p;
end $$;

-- Recheck the existing symbol/conflict/lane limits when persisting a proposed selection.
create or replace function public.scanner_ai_selected_candidates(p_candidates jsonb,p_order text[])
returns text[] language plpgsql immutable set search_path=public as $$
declare chosen text[]:='{}'; occupied text[]:='{}'; id text; c jsonb; k text; symbol text;
 native_count integer:=0; crypto_count integer:=0; forex_count integer:=0;
begin
 foreach id in array p_order loop
  select value into c from jsonb_array_elements(p_candidates) where value->>'id'=id;
  if c is null then raise exception 'SCANNER_AI_CANDIDATE_SET_CHANGED'; end if;
  symbol:=case when c->>'symbol'='1000PEPEUSDT' then 'PEPEUSDT' else c->>'symbol' end;
  k:=(c->>'channel')||':'||symbol;
  if k=any(occupied) or exists(select 1 from jsonb_array_elements(p_candidates) v where v->>'channel'=c->>'channel' and (case when v->>'symbol'='1000PEPEUSDT' then 'PEPEUSDT' else v->>'symbol' end)=symbol and v->>'direction'<>c->>'direction') then continue; end if;
  if c->>'lane'='native' then if native_count>=4 then continue; end if; native_count:=native_count+1;
  elsif c->>'channel'='vip_crypto' then if crypto_count>=2 then continue; end if; crypto_count:=crypto_count+1;
  else if forex_count>=2 then continue; end if; forex_count:=forex_count+1; end if;
  chosen:=array_append(chosen,id);occupied:=array_append(occupied,k);
 end loop;
 return chosen;
end $$;
revoke all on function public.scanner_ai_selected_candidates(jsonb,text[]) from public,anon,authenticated;
grant execute on function public.scanner_ai_selected_candidates(jsonb,text[]) to service_role;

create or replace function public.begin_scanner_ai_review(p_batch_key text,p_scanner_run_id uuid,p_pipeline_mode text,p_policy_version integer,p_input jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare p scanner_ai_review_policy; r scanner_ai_reviews; t timestamptz; day_at timestamptz; n integer; last_at timestamptz;
 baseline text[]; winners text[]; conflicts text[]; expiry timestamptz; candidate_ids text[];
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
 select * into p from scanner_ai_review_policy where id=1 for update; t:=clock_timestamp();
 if not found or p.mode='OFF' or p.approved_at is null or p.approved_by is null or p.valid_until<=t or p.version is distinct from p_policy_version then return jsonb_build_object('state','BLOCKED','reason','SCANNER_AI_POLICY_INACTIVE'); end if;
 if p_batch_key is null or p_batch_key!~'^[a-f0-9]{64}$' or p_pipeline_mode is null or p_pipeline_mode not in('SHADOW','PUBLISH') or p_input->>'scope' is distinct from 'VIP_SIGNAL_SELECTION' or p_input->>'contract' is distinct from 'qualified-scanner-review/v1' or p_input->>'pipelineMode' is distinct from p_pipeline_mode or octet_length(p_input::text)>131072 then raise exception 'SCANNER_AI_SCOPE_OR_INPUT_INVALID'; end if;
 select * into r from scanner_ai_reviews where batch_key=p_batch_key;
 if found then
  if r.status='PENDING' and r.expires_at<=t then update scanner_ai_reviews set status='FALLBACK',safe_reason='SCANNER_AI_CLAIM_EXPIRED',finished_at=t where id=r.id returning * into r; end if;
  return jsonb_build_object('state','CACHED','review',to_jsonb(r)-'claim_token'-'input_snapshot');
 end if;
 if jsonb_typeof(p_input->'candidates') is distinct from 'array' or jsonb_typeof(p_input->'baselineOrder') is distinct from 'array' or jsonb_typeof(p_input->'baselineWinners') is distinct from 'array' or jsonb_typeof(p_input->'conflictIds') is distinct from 'array' then raise exception 'SCANNER_AI_INPUT_INVALID'; end if;
 if jsonb_array_length(p_input->'candidates') not between 1 and p.max_candidates then raise exception 'SCANNER_AI_CANDIDATE_BOUNDS'; end if;
 if exists(select 1 from jsonb_array_elements(p_input->'candidates') c where c->>'id' is null or c->>'symbol' is null or c->>'channel' not in('vip_crypto','vip_forex_gold') or c->>'channel' is null or c->>'lane' not in('native','legacy') or c->>'lane' is null or c->>'direction' not in('LONG','SHORT') or c->>'direction' is null) then raise exception 'SCANNER_AI_CANDIDATE_INPUT_INVALID'; end if;
 select coalesce(array_agg(v->>'id'),'{}') into candidate_ids from jsonb_array_elements(p_input->'candidates') v;
 select coalesce(array_agg(value),'{}') into baseline from jsonb_array_elements_text(p_input->'baselineOrder');
 select coalesce(array_agg(value),'{}') into winners from jsonb_array_elements_text(p_input->'baselineWinners');
 select coalesce(array_agg(value),'{}') into conflicts from jsonb_array_elements_text(p_input->'conflictIds');
 if cardinality(candidate_ids)<>(select count(distinct x) from unnest(candidate_ids)x) or cardinality(baseline)<>(select count(distinct x)from unnest(baseline)x) or cardinality(conflicts)<>(select count(distinct x)from unnest(conflicts)x) or not baseline<@candidate_ids or not conflicts<@candidate_ids or baseline&&conflicts or cardinality(baseline)+cardinality(conflicts)<>cardinality(candidate_ids) or not winners<@baseline then raise exception 'SCANNER_AI_CANDIDATE_SET_INVALID'; end if;
 if winners is distinct from scanner_ai_selected_candidates(p_input->'candidates',baseline) then raise exception 'SCANNER_AI_BASELINE_SELECTION_INVALID'; end if;
 expiry:=(p_input->>'expiresAt')::timestamptz;
 if expiry is null or expiry<=t+(p.timeout_ms*interval '1 millisecond') or expiry>t+interval '2 minutes' or expiry>p.valid_until then raise exception 'SCANNER_AI_EVIDENCE_EXPIRING'; end if;
 day_at:=date_trunc('day',t at time zone 'Africa/Nairobi') at time zone 'Africa/Nairobi';
 select count(*),max(created_at) into n,last_at from scanner_ai_reviews where created_at>=day_at;
 if n>=p.daily_review_limit then return jsonb_build_object('state','BLOCKED','reason','SCANNER_AI_DAILY_LIMIT'); end if;
 select max(created_at) into last_at from scanner_ai_reviews;
 if last_at is not null and t<last_at+p.min_interval_seconds*interval '1 second' then return jsonb_build_object('state','BLOCKED','reason','SCANNER_AI_MIN_INTERVAL'); end if;
 insert into scanner_ai_reviews(batch_key,scanner_run_id,scope,pipeline_mode,policy_version,mode,expires_at,input_snapshot,baseline_order,selected_order,baseline_winners,selected_winners,conflict_ids,created_at)
 values(p_batch_key,p_scanner_run_id,'VIP_SIGNAL_SELECTION',p_pipeline_mode,p.version,p.mode,expiry,p_input,baseline,baseline,winners,winners,conflicts,t) returning * into r;
 return jsonb_build_object('state','CLAIMED','review',to_jsonb(r));
end $$;

create or replace function public.finish_scanner_ai_review(p_review_id uuid,p_claim_token uuid,p_generation_id uuid,p_output jsonb,p_proposed_order text[],p_proposed_winners text[],p_provenance jsonb,p_safe_reason text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare p scanner_ai_review_policy; r scanner_ai_reviews; g ai_generation_requests; t timestamptz; reason text:=p_safe_reason; applied boolean:=false; proof jsonb;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
 select * into p from scanner_ai_review_policy where id=1 for update;
 select * into r from scanner_ai_reviews where id=p_review_id for update; t:=clock_timestamp();
 if not found or r.claim_token is distinct from p_claim_token then raise exception 'SCANNER_AI_CLAIM_INVALID'; end if;
 if r.status<>'PENDING' then return to_jsonb(r)-'claim_token'-'input_snapshot'; end if;
 if reason is not null and reason!~'^(SCANNER_AI|AI)_[A-Z0-9_]+$' then reason:='SCANNER_AI_OUTPUT_REJECTED'; end if;
 if p_generation_id is not null then
  select * into g from ai_generation_requests where id=p_generation_id;
  if not found or g.operation<>'scanner_candidate_review' or g.request_key is distinct from 'scanner-review:'||r.batch_key or g.provider<>'openai' then raise exception 'SCANNER_AI_GENERATION_BINDING_INVALID'; end if;
  proof:=coalesce(p_provenance,'{}'::jsonb)||jsonb_build_object('provider',g.provider,'model',g.model,'responseId',g.response_id,'requestId',g.request_id,'requestKey',g.request_key,'generationId',g.id,'inputTokens',g.input_tokens,'outputTokens',g.output_tokens,'totalTokens',g.total_tokens,'reasoningTokens',g.reasoning_tokens,'cachedInputTokens',g.cached_input_tokens,'cacheWriteTokens',g.cache_write_tokens,'latencyMs',g.latency_ms,'estimatedCostUsd',g.charged_cost_microusd::numeric/1000000,'ledgerStatus',g.status);
 end if;
 if reason is null then
  if g.id is null or g.status<>'SUCCEEDED' or g.response_id is null then raise exception 'SCANNER_AI_SUCCESS_RECEIPT_REQUIRED'; end if;
  if jsonb_typeof(p_output) is distinct from 'object' or p_proposed_order is null or p_proposed_winners is null or
    cardinality(p_proposed_order)<>cardinality(r.baseline_order) or cardinality(p_proposed_order)<>(select count(distinct x)from unnest(p_proposed_order)x) or not p_proposed_order<@r.baseline_order or not p_proposed_winners<@p_proposed_order or cardinality(p_proposed_winners)<>(select count(distinct x)from unnest(p_proposed_winners)x) or p_proposed_order&&r.conflict_ids then raise exception 'SCANNER_AI_CANDIDATE_SET_CHANGED'; end if;
  if exists(select 1 from unnest(p_proposed_order) with ordinality as a(id,pos) where abs(array_position(r.baseline_order,a.id)-a.pos)>p.max_rank_shift) then raise exception 'SCANNER_AI_RANK_SHIFT_EXCEEDED'; end if;
  if jsonb_typeof(p_output->'ranking') is distinct from 'array' or p_proposed_order is distinct from array(select value->>'candidateId' from jsonb_array_elements(p_output->'ranking')) or p_proposed_winners is distinct from scanner_ai_selected_candidates(r.input_snapshot->'candidates',p_proposed_order) then raise exception 'SCANNER_AI_SELECTION_RECEIPT_INVALID'; end if;
  if r.expires_at<=t then reason:='SCANNER_AI_EVIDENCE_EXPIRED';
  elsif p.mode='OFF' or p.version<>r.policy_version or p.approved_at is null or p.approved_by is null or p.valid_until<=t then reason:='SCANNER_AI_POLICY_CHANGED';
  else applied:=p.mode='RERANK' and r.mode='RERANK'; end if;
 end if;
 update scanner_ai_reviews set status=case when reason is not null then 'FALLBACK' when applied then 'RERANK_SELECTED' else 'SHADOW' end,
  output=case when p_safe_reason is null then p_output else null end,
  proposed_order=case when p_safe_reason is null then p_proposed_order else null end,proposed_winners=case when p_safe_reason is null then p_proposed_winners else null end,
  selected_order=case when applied then p_proposed_order else baseline_order end,selected_winners=case when applied then p_proposed_winners else baseline_winners end,
  generation_id=p_generation_id,provenance=proof,safe_reason=reason,finished_at=t where id=r.id returning * into r;
 return to_jsonb(r)-'claim_token'-'input_snapshot';
end $$;

create or replace function public.scanner_ai_review_overview()
returns jsonb language plpgsql security definer set search_path=public as $$
declare p scanner_ai_review_policy; recent jsonb; day jsonb; day_at timestamptz; begin
 if auth.role() is distinct from 'service_role' and not coalesce(public.is_admin(),false) then raise exception 'ADMIN_AUTHORIZATION_REQUIRED'; end if;
 select * into p from scanner_ai_review_policy where id=1;
 select coalesce(jsonb_agg(to_jsonb(r)-'claim_token'-'input_snapshot'),'[]'::jsonb) into recent from (select * from scanner_ai_reviews order by created_at desc limit 20) r;
 day_at:=date_trunc('day',clock_timestamp() at time zone 'Africa/Nairobi') at time zone 'Africa/Nairobi';
 select jsonb_build_object('reviews',count(*),'generated',count(*)filter(where status in('SHADOW','RERANK_SELECTED')),'rerank_selected',count(*)filter(where status='RERANK_SELECTED'),'fallback',count(*)filter(where status='FALLBACK'),'pending',count(*)filter(where status='PENDING'),'limit',p.daily_review_limit,'timezone','Africa/Nairobi','starts_at',day_at) into day from scanner_ai_reviews where created_at>=day_at;
 return jsonb_build_object('state','OK','policy',to_jsonb(p),'recent',recent,'day',day,'scope','VIP_SIGNAL_SELECTION','execution_authority',false,'performance_improvement_established',false);
end $$;

revoke all on function public.save_scanner_ai_review_policy(uuid,integer,text,integer,integer,integer,integer,integer,integer,timestamptz),public.begin_scanner_ai_review(text,uuid,text,integer,jsonb),public.finish_scanner_ai_review(uuid,uuid,uuid,jsonb,text[],text[],jsonb,text),public.scanner_ai_review_overview() from public,anon,authenticated;
grant execute on function public.save_scanner_ai_review_policy(uuid,integer,text,integer,integer,integer,integer,integer,integer,timestamptz),public.begin_scanner_ai_review(text,uuid,text,integer,jsonb),public.finish_scanner_ai_review(uuid,uuid,uuid,jsonb,text[],text[],jsonb,text) to service_role;
grant execute on function public.scanner_ai_review_overview() to authenticated,service_role;

-- Extend the same global/role/cost ledger. No independent allowance and no paid fallback.
alter table public.ai_generation_requests drop constraint ai_generation_requests_operation_check;
alter table public.ai_generation_requests add constraint ai_generation_requests_operation_check check(operation in('market_intelligence','editorial','scanner_candidate_review'));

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
 if p_request_key is null or length(p_request_key) not between 1 and 200 or p_operation not in('market_intelligence','editorial','scanner_candidate_review') or p_model_tier not in('deep','routine') or p_input_token_bound is null or p_input_token_bound not between 1 and 131072 or p_max_output_tokens is null or p_max_output_tokens not between 128 and 8192 then raise exception 'AI_REQUEST_INVALID'; end if;
 if p_operation in('market_intelligence','scanner_candidate_review') and p_provider is distinct from 'openai' then raise exception 'AI_MARKET_PROVIDER_REQUIRED'; end if;
 if exists(select 1 from ai_generation_requests where request_key=p_request_key) then raise exception 'AI_REQUEST_ALREADY_RESERVED'; end if;
 select * into c from phase_o_agent_configurations where role=p_role for update;
 if not found or not c.enabled or c.paused_at is not null or c.monthly_budget_units<=0 or not(p_task=any(c.permitted_tasks)) then raise exception 'AI_ROLE_DISABLED_OR_TASK_DENIED'; end if;
 if c.provider<>p_provider or (case when p_model_tier='deep' then c.analysis_model else c.model end)<>p_model then raise exception 'AI_CONFIGURATION_CHANGED'; end if;
 if p_operation in('market_intelligence','scanner_candidate_review') and (p_role<>'CONTENT_PROOF' or p_task<>'MARKET_CONTEXT' or p_job_id is not null or p_campaign_id is not null) then raise exception 'AI_INTELLIGENCE_SCOPE_INVALID'; end if;
 if p_operation='scanner_candidate_review' and not exists(
  select 1 from scanner_ai_reviews review_claim join scanner_ai_review_policy review_policy on review_policy.id=1
  where 'scanner-review:'||review_claim.batch_key=p_request_key and review_claim.status='PENDING' and review_claim.scope='VIP_SIGNAL_SELECTION'
   and review_claim.policy_version=review_policy.version and review_policy.mode in('SHADOW','RERANK') and review_policy.approved_at is not null and review_policy.approved_by is not null
   and review_policy.valid_until>now_at and review_claim.expires_at>now_at and p_model_tier='deep' and p_max_output_tokens<=review_policy.max_output_tokens
 ) then raise exception 'SCANNER_AI_ACTIVE_CLAIM_REQUIRED'; end if;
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
