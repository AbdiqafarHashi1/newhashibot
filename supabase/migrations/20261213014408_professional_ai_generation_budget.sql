-- One service-side allowance for every paid editorial/intelligence request.
-- Disabled until the owner confirms the credit period and explicitly configures caps.
alter table public.phase_o_agent_configurations
  add column if not exists provider text not null default 'openai' check (provider in ('openai','gemini')),
  add column if not exists analysis_model text not null default 'gpt-6.2-sol';
update public.phase_o_agent_configurations set provider='gemini',analysis_model=model where model like 'gemini-%';
update public.phase_o_agent_configurations set provider='openai',model='gpt-6-luna',analysis_model='gpt-6.2-sol'
 where not enabled and updated_by is null and model='gemini-3.7-flash';
alter table public.phase_o_agent_configurations alter column model set default 'gpt-6-luna';

create table public.ai_generation_budget_policy (
 id integer primary key default 1 check (id=1), enabled boolean not null default false,
 daily_cost_cap_microusd bigint not null default 0 check (daily_cost_cap_microusd between 0 and 1000000000),
 period_cost_cap_microusd bigint not null default 0 check (period_cost_cap_microusd between 0 and 10000000000),
 daily_token_cap bigint not null default 0 check (daily_token_cap between 0 and 100000000),
 period_token_cap bigint not null default 0 check (period_token_cap between 0 and 1000000000),
 credit_period_start timestamptz, credit_period_end timestamptz,
 updated_by uuid references auth.users(id), updated_at timestamptz not null default now(),
 check (credit_period_end is null or credit_period_start is not null and credit_period_end>credit_period_start)
);
insert into public.ai_generation_budget_policy(id) values(1);

-- Rates are micro-USD per token (numerically the same as USD per million tokens).
-- Standard, text-only, no tools, no region premium. Expired or unknown prices block dispatch.
create table public.ai_generation_model_prices (
 provider text not null check(provider in('openai','gemini')), model text not null check(model~'^[A-Za-z0-9._-]{1,100}$'),
 input_microusd_per_token numeric(12,6) not null check(input_microusd_per_token>0),
 output_microusd_per_token numeric(12,6) not null check(output_microusd_per_token>0),
 cached_input_microusd_per_token numeric(12,6) not null check(cached_input_microusd_per_token>=0),
 cache_write_microusd_per_token numeric(12,6) not null check(cache_write_microusd_per_token>0),
 reasoning_effort text check(reasoning_effort in('none','low','medium','high')),
 enabled boolean not null default true, valid_until timestamptz not null,
 source_url text not null, updated_by uuid references auth.users(id), updated_at timestamptz not null default now(),
 primary key(provider,model)
);
insert into public.ai_generation_model_prices(provider,model,input_microusd_per_token,output_microusd_per_token,cached_input_microusd_per_token,cache_write_microusd_per_token,reasoning_effort,valid_until,source_url) values
 ('openai','gpt-6.2-sol',2,10,0.1,2.5,'low','2027-01-13T00:00:00Z','https://developers.openai.com/api/docs/models/gpt-6.2-sol'),
 ('openai','gpt-6-luna',0.1,0.5,0.01,0.125,'none','2027-01-13T00:00:00Z','https://developers.openai.com/api/docs/models/gpt-6-luna'),
 ('gemini','gemini-3.7-flash',0.75,3.75,0.075,0.75,null,'2027-01-01T00:00:00Z','https://ai.google.dev/gemini-api/docs/pricing');

create table public.ai_generation_requests (
 id uuid primary key default gen_random_uuid(), request_key text not null unique check(length(request_key) between 1 and 200),
 reservation_token uuid not null default gen_random_uuid(), operation text not null check(operation in('market_intelligence','editorial')),
 role text not null references public.phase_o_agent_configurations(role), task text not null,
 job_id uuid references public.phase_o_agent_jobs(id), campaign_id uuid references public.phase_o_campaigns(id),
 provider text not null check(provider in('openai','gemini')), requested_model text not null, model text,
 status text not null default 'RESERVED' check(status in('RESERVED','SUCCEEDED','FAILED','UNKNOWN')),
 input_token_bound integer not null check(input_token_bound between 1 and 131072),
 max_output_tokens integer not null check(max_output_tokens between 128 and 8192),
 reserved_units bigint not null, charged_units bigint not null,
 reserved_cost_microusd bigint not null, charged_cost_microusd bigint not null,
 price_snapshot jsonb not null, day_start timestamptz not null,
 credit_period_start timestamptz not null, credit_period_end timestamptz not null,
 input_tokens integer, output_tokens integer, total_tokens integer, reasoning_tokens integer, cached_input_tokens integer, cache_write_tokens integer,
 response_id text, request_id text, latency_ms integer, safe_error text,
 created_at timestamptz not null default now(), settled_at timestamptz,
 check(charged_units>=0 and charged_cost_microusd>=0 and reserved_units>0 and reserved_cost_microusd>0)
);
create index ai_generation_period_usage on public.ai_generation_requests(credit_period_start,credit_period_end,created_at);
create index ai_generation_role_usage on public.ai_generation_requests(role,created_at);
alter table public.phase_o_drafts add column if not exists generation_id uuid references public.ai_generation_requests(id);
alter table public.phase_o_usage add column if not exists generation_id uuid unique references public.ai_generation_requests(id);

alter table public.ai_generation_budget_policy enable row level security;
alter table public.ai_generation_model_prices enable row level security;
alter table public.ai_generation_requests enable row level security;
create policy ai_budget_admin_read on public.ai_generation_budget_policy for select to authenticated using(public.is_admin());
create policy ai_prices_admin_read on public.ai_generation_model_prices for select to authenticated using(public.is_admin());
create policy ai_requests_admin_read on public.ai_generation_requests for select to authenticated using(public.is_admin());
revoke all on public.ai_generation_budget_policy,public.ai_generation_model_prices,public.ai_generation_requests from public,anon,authenticated;
grant select on public.ai_generation_budget_policy,public.ai_generation_model_prices,public.ai_generation_requests to authenticated;
grant all on public.ai_generation_budget_policy,public.ai_generation_model_prices,public.ai_generation_requests to service_role;

create or replace function public.save_ai_generation_budget(p_actor uuid,p_enabled boolean,p_daily_cost_cap_microusd bigint,p_period_cost_cap_microusd bigint,p_daily_token_cap bigint,p_period_token_cap bigint,p_credit_period_start timestamptz,p_credit_period_end timestamptz)
returns public.ai_generation_budget_policy language plpgsql security definer set search_path=public as $$
declare p ai_generation_budget_policy; begin
 if auth.role()<>'service_role' or not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'ADMIN_AUTHORIZATION_REQUIRED'; end if;
 select * into p from ai_generation_budget_policy where id=1 for update;
 if p_enabled and (coalesce(p_daily_cost_cap_microusd,0)<=0 or coalesce(p_period_cost_cap_microusd,0)<=0 or coalesce(p_daily_token_cap,0)<=0 or coalesce(p_period_token_cap,0)<=0 or p_credit_period_start is null or p_credit_period_end is null or now()<p_credit_period_start or now()>=p_credit_period_end or p_credit_period_end-p_credit_period_start>interval '93 days') then raise exception 'CONFIRMED_ACTIVE_CREDIT_PERIOD_AND_CAPS_REQUIRED'; end if;
 if (p.credit_period_start,p.credit_period_end) is distinct from (p_credit_period_start,p_credit_period_end)
  and exists(select 1 from ai_generation_requests where credit_period_start=p.credit_period_start and credit_period_end=p.credit_period_end)
  and (p_credit_period_start is null or p_credit_period_start<p.credit_period_end or now()<p.credit_period_end) then raise exception 'ACTIVE_CREDIT_PERIOD_CANNOT_BE_RESET'; end if;
 update ai_generation_budget_policy set enabled=p_enabled,daily_cost_cap_microusd=p_daily_cost_cap_microusd,period_cost_cap_microusd=p_period_cost_cap_microusd,daily_token_cap=p_daily_token_cap,period_token_cap=p_period_token_cap,credit_period_start=p_credit_period_start,credit_period_end=p_credit_period_end,updated_by=p_actor,updated_at=now() where id=1 returning * into p;
 insert into phase_o_audit(actor_id,event_type,entity_type,entity_id,safe_metadata) values(p_actor,'AI_BUDGET_CONFIGURED','AI_BUDGET','1',to_jsonb(p));
 return p;
end $$;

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
 if p_request_key is null or length(p_request_key) not between 1 and 200 or p_operation not in('market_intelligence','editorial') or p_model_tier not in('deep','routine') or p_input_token_bound is null or p_input_token_bound not between 1 and 131072 or p_max_output_tokens is null or p_max_output_tokens not between 128 and 8192 then raise exception 'AI_REQUEST_INVALID'; end if;
 if p_operation='market_intelligence' and p_provider is distinct from 'openai' then raise exception 'AI_MARKET_PROVIDER_REQUIRED'; end if;
 if exists(select 1 from ai_generation_requests where request_key=p_request_key) then raise exception 'AI_REQUEST_ALREADY_RESERVED'; end if;
 select * into c from phase_o_agent_configurations where role=p_role for update;
 if not found or not c.enabled or c.paused_at is not null or c.monthly_budget_units<=0 or not(p_task=any(c.permitted_tasks)) then raise exception 'AI_ROLE_DISABLED_OR_TASK_DENIED'; end if;
 if c.provider<>p_provider or (case when p_model_tier='deep' then c.analysis_model else c.model end)<>p_model then raise exception 'AI_CONFIGURATION_CHANGED'; end if;
 if p_operation='market_intelligence' and (p_role<>'CONTENT_PROOF' or p_task<>'MARKET_CONTEXT' or p_job_id is not null or p_campaign_id is not null) then raise exception 'AI_INTELLIGENCE_SCOPE_INVALID'; end if;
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

create or replace function public.settle_ai_generation(p_generation_id uuid,p_reservation_token uuid,p_status text,p_model text,p_response_id text,p_request_id text,p_input_tokens integer,p_output_tokens integer,p_total_tokens integer,p_reasoning_tokens integer,p_cached_input_tokens integer,p_cache_write_tokens integer,p_latency_ms integer,p_safe_error text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r ai_generation_requests; actual_cost bigint; actual_units bigint; known boolean; next_status text; next_error text;
begin
 if auth.role()<>'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
 perform 1 from ai_generation_budget_policy where id=1 for update;
 select * into r from ai_generation_requests where id=p_generation_id for update;
 if not found or r.reservation_token<>p_reservation_token then raise exception 'AI_RESERVATION_FENCE_REQUIRED'; end if;
 if r.status<>'RESERVED' then return jsonb_build_object('state',r.status,'charged_cost_microusd',r.charged_cost_microusd,'charged_units',r.charged_units); end if;
 if p_status not in('SUCCEEDED','FAILED','UNKNOWN') then raise exception 'AI_SETTLEMENT_STATE_INVALID'; end if;
 known:=p_input_tokens is not null and p_output_tokens is not null and p_total_tokens is not null and p_reasoning_tokens is not null and p_cached_input_tokens is not null and p_cache_write_tokens is not null
  and p_input_tokens>=0 and p_output_tokens>=0 and p_total_tokens=p_input_tokens+p_output_tokens and p_reasoning_tokens between 0 and p_output_tokens and p_cached_input_tokens>=0 and p_cache_write_tokens>=0 and p_cached_input_tokens+p_cache_write_tokens<=p_input_tokens;
 if p_status='SUCCEEDED' and (not known or nullif(p_response_id,'') is null) then raise exception 'AI_SUCCESS_USAGE_REQUIRED'; end if;
 actual_units:=r.reserved_units; actual_cost:=r.reserved_cost_microusd; next_status:=p_status; next_error:=left(p_safe_error,160);
 if known then
  actual_units:=p_total_tokens;
  actual_cost:=ceil((p_input_tokens-p_cached_input_tokens-p_cache_write_tokens)*(r.price_snapshot->>'input_microusd_per_token')::numeric+p_cached_input_tokens*(r.price_snapshot->>'cached_input_microusd_per_token')::numeric+p_cache_write_tokens*(r.price_snapshot->>'cache_write_microusd_per_token')::numeric+p_output_tokens*(r.price_snapshot->>'output_microusd_per_token')::numeric);
  if p_input_tokens>r.input_token_bound or p_output_tokens>r.max_output_tokens or actual_cost>r.reserved_cost_microusd then
   next_status:='UNKNOWN'; next_error:='AI_PROVIDER_USAGE_EXCEEDED_RESERVATION';
   update ai_generation_budget_policy set enabled=false,updated_at=now() where id=1;
  end if;
 end if;
 if r.campaign_id is not null then update phase_o_campaigns set spent_units=greatest(0,spent_units-r.charged_units+actual_units),updated_at=now() where id=r.campaign_id; end if;
 update ai_generation_requests set status=next_status,model=left(p_model,100),response_id=left(p_response_id,200),request_id=left(p_request_id,200),input_tokens=case when known then p_input_tokens end,output_tokens=case when known then p_output_tokens end,total_tokens=case when known then p_total_tokens end,reasoning_tokens=case when known then p_reasoning_tokens end,cached_input_tokens=case when known then p_cached_input_tokens end,cache_write_tokens=case when known then p_cache_write_tokens end,charged_units=actual_units,charged_cost_microusd=actual_cost,latency_ms=greatest(0,least(600000,p_latency_ms)),safe_error=next_error,settled_at=now() where id=r.id;
 update phase_o_usage set usage_units=actual_units,model=coalesce(nullif(p_model,''),r.requested_model) where generation_id=r.id;
 return jsonb_build_object('state',next_status,'charged_cost_microusd',actual_cost,'charged_units',actual_units);
end $$;

create or replace function public.ai_generation_usage_overview() returns jsonb language plpgsql security definer set search_path=public as $$
declare p ai_generation_budget_policy; day_at timestamptz; usage jsonb; requests jsonb; begin
 if auth.role()<>'service_role' and not public.is_admin() then raise exception 'ADMIN_AUTHORIZATION_REQUIRED'; end if;
 select * into p from ai_generation_budget_policy where id=1;
 day_at:=date_trunc('day',now() at time zone 'Africa/Nairobi') at time zone 'Africa/Nairobi';
 select jsonb_build_object('day_cost_microusd',coalesce(sum(charged_cost_microusd) filter(where created_at>=day_at),0),'period_cost_microusd',coalesce(sum(charged_cost_microusd) filter(where credit_period_start=p.credit_period_start and credit_period_end=p.credit_period_end),0),'day_tokens',coalesce(sum(charged_units) filter(where created_at>=day_at),0),'period_tokens',coalesce(sum(charged_units) filter(where credit_period_start=p.credit_period_start and credit_period_end=p.credit_period_end),0),'day_start',day_at,'credit_period_start',p.credit_period_start,'credit_period_end',p.credit_period_end) into usage from ai_generation_requests;
 select coalesce(jsonb_agg(to_jsonb(q)-'reservation_token' order by q.created_at desc),'[]'::jsonb) into requests from(select * from ai_generation_requests order by created_at desc limit 100) q;
 return jsonb_build_object('policy',to_jsonb(p),'usage',usage,'requests',requests);
end $$;

-- Draft persistence consumes already recorded provider usage, including its provenance.
create or replace function public.persist_phase_o_ai_draft(p_job_id uuid,p_generation_id uuid,p_content text,p_content_hash text,p_artifact_id uuid,p_destination_id uuid,p_offer_code text)
returns public.phase_o_drafts language plpgsql security definer set search_path=public as $$
declare j phase_o_agent_jobs; r ai_generation_requests; result phase_o_drafts; version integer; begin
 if auth.role()<>'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
 select * into j from phase_o_agent_jobs where id=p_job_id for update;
 if not found then raise exception 'JOB_NOT_FOUND'; end if;
 select * into r from ai_generation_requests where id=p_generation_id and job_id=j.id and role=j.role and status='SUCCEEDED';
 if not found then raise exception 'SUCCESSFUL_AI_GENERATION_REQUIRED'; end if;
 select * into result from phase_o_drafts where generation_id=r.id;
 if found then
  if result.content_hash<>p_content_hash then raise exception 'AI_DRAFT_CONTENT_CONFLICT'; end if;
  return result;
 end if;
 if not exists(select 1 from phase_o_agent_configurations where role=j.role and enabled and paused_at is null) then raise exception 'AGENT_ROLE_DISABLED'; end if;
 select coalesce(max(d.version),0)+1 into version from phase_o_drafts d where d.job_id=j.id;
 insert into phase_o_drafts(job_id,generation_id,version,content,content_hash,artifact_id,destination_id,offer_code,usage_units) values(j.id,r.id,version,p_content,p_content_hash,p_artifact_id,p_destination_id,p_offer_code,r.total_tokens) returning * into result;
 return result;
end $$;
create unique index phase_o_drafts_generation_unique on public.phase_o_drafts(generation_id) where generation_id is not null;

revoke all on function public.save_ai_generation_budget(uuid,boolean,bigint,bigint,bigint,bigint,timestamptz,timestamptz) from public,anon,authenticated;
revoke all on function public.reserve_ai_generation(text,text,text,text,text,text,text,integer,integer,uuid,uuid) from public,anon,authenticated;
revoke all on function public.settle_ai_generation(uuid,uuid,text,text,text,text,integer,integer,integer,integer,integer,integer,integer,text) from public,anon,authenticated;
revoke all on function public.persist_phase_o_ai_draft(uuid,uuid,text,text,uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.ai_generation_usage_overview() from public,anon;
grant execute on function public.save_ai_generation_budget(uuid,boolean,bigint,bigint,bigint,bigint,timestamptz,timestamptz),public.reserve_ai_generation(text,text,text,text,text,text,text,integer,integer,uuid,uuid),public.settle_ai_generation(uuid,uuid,text,text,text,text,integer,integer,integer,integer,integer,integer,integer,text),public.persist_phase_o_ai_draft(uuid,uuid,text,text,uuid,uuid,text),public.ai_generation_usage_overview() to service_role;
grant execute on function public.ai_generation_usage_overview() to authenticated;
