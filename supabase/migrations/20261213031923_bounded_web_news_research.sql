-- Optional hosted web research. Same atomic allowance ledger; never a free/unmetered fallback.
create table public.web_news_research_policy (
 id integer primary key default 1 check(id=1),version integer not null default 1,
 enabled boolean not null default false,daily_request_limit integer not null default 4 check(daily_request_limit between 1 and 12),
 min_interval_seconds integer not null default 1800 check(min_interval_seconds between 900 and 86400),
 max_output_tokens integer not null default 2200 check(max_output_tokens between 512 and 4096),
 timeout_ms integer not null default 30000 check(timeout_ms between 5000 and 30000),
 valid_until timestamptz,approved_by uuid references auth.users(id),approved_at timestamptz,
 search_call_microusd integer not null default 10000 check(search_call_microusd>0),
 price_valid_until timestamptz not null default '2027-01-13T00:00:00Z',
 price_source text not null default 'https://developers.openai.com/api/docs/pricing',
 updated_at timestamptz not null default now()
);
insert into public.web_news_research_policy(id)values(1);
alter table public.web_news_research_policy enable row level security;
create policy web_news_policy_admin on public.web_news_research_policy for select to authenticated using(public.is_admin());
revoke all on public.web_news_research_policy from public,anon,authenticated;
grant select on public.web_news_research_policy to authenticated;
grant all on public.web_news_research_policy to service_role;

alter table public.ai_generation_requests drop constraint ai_generation_requests_operation_check;
alter table public.ai_generation_requests add constraint ai_generation_requests_operation_check check(operation in('market_intelligence','editorial','scanner_candidate_review','opportunity_scout','web_news_research'));
alter table public.ai_generation_requests drop constraint ai_generation_requests_input_token_bound_check;
alter table public.ai_generation_requests add constraint ai_generation_requests_input_token_bound_check check(input_token_bound between 1 and case when operation='web_news_research' then 262144 else 131072 end);
alter table public.ai_generation_requests add column web_market text check(web_market in('crypto','forex')),
 add column web_policy_version integer,add column web_search_calls integer,add column web_tool_cost_microusd bigint;

create table public.web_news_research_results (
 generation_id uuid primary key references public.ai_generation_requests(id),request_key text not null unique,
 market text not null check(market in('crypto','forex')),policy_version integer not null,
 report text not null check(length(report) between 20 and 12000),sources jsonb not null check(jsonb_typeof(sources)='array' and jsonb_array_length(sources) between 1 and 8),
 as_of timestamptz not null,expires_at timestamptz not null,created_at timestamptz not null default now(),
 check(expires_at>as_of and expires_at<=as_of+interval '30 minutes')
);
alter table public.web_news_research_results enable row level security;
create policy web_news_results_admin on public.web_news_research_results for select to authenticated using(public.is_admin());
revoke all on public.web_news_research_results from public,anon,authenticated;
grant select on public.web_news_research_results to authenticated;
grant all on public.web_news_research_results to service_role;

create function public.save_web_news_research_policy(p_actor uuid,p_expected_version integer,p_enabled boolean,p_daily_request_limit integer,p_min_interval_seconds integer,p_max_output_tokens integer,p_timeout_ms integer,p_valid_until timestamptz)
returns public.web_news_research_policy language plpgsql security definer set search_path=public as $$
declare p web_news_research_policy;begin
 if auth.role()<>'service_role' or not exists(select 1 from profiles where id=p_actor and role='admin')then raise exception 'ADMIN_AUTHORIZATION_REQUIRED';end if;
 select * into p from web_news_research_policy where id=1 for update;
 if p_expected_version is distinct from p.version then raise exception 'POLICY_CHANGED_RELOAD_REQUIRED';end if;
 if p_enabled and (p_valid_until is null or p_valid_until<=clock_timestamp() or p_valid_until>clock_timestamp()+interval '30 days')then raise exception 'WEB_NEWS_EXPIRY_REQUIRED';end if;
 if p_enabled and p.price_valid_until<=clock_timestamp()then raise exception 'WEB_NEWS_TOOL_PRICE_EXPIRED';end if;
 update web_news_research_policy set enabled=p_enabled,version=version+1,daily_request_limit=p_daily_request_limit,min_interval_seconds=p_min_interval_seconds,max_output_tokens=p_max_output_tokens,timeout_ms=p_timeout_ms,valid_until=case when p_enabled then p_valid_until else null end,approved_by=p_actor,approved_at=clock_timestamp(),updated_at=clock_timestamp() where id=1 returning * into p;
 insert into phase_o_audit(actor_id,event_type,entity_type,entity_id,safe_metadata)values(p_actor,'WEB_NEWS_POLICY_SAVED','WEB_NEWS_POLICY','1',to_jsonb(p));return p;
end $$;

-- Reserve both 128k model passes plus one search-tool fee. Search content is billable input.
-- Calling the existing reservation inside this transaction retains all role/global/period rules.
create function public.reserve_ai_web_research(p_request_key text,p_model text,p_max_output_tokens integer,p_market text,p_policy_version integer)
returns jsonb language plpgsql security definer set search_path=public as $$
declare p web_news_research_policy;b ai_generation_budget_policy;r ai_generation_requests;base jsonb;now_at timestamptz;day_at timestamptz;extra_cost bigint;extra_units bigint;day_cost bigint;period_cost bigint;day_units bigint;period_units bigint;role_units bigint;role_limit bigint;
begin
 if auth.role()<>'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into b from ai_generation_budget_policy where id=1 for update;
 select * into p from web_news_research_policy where id=1 for update;
 now_at:=clock_timestamp();day_at:=date_trunc('day',now_at at time zone 'Africa/Nairobi') at time zone 'Africa/Nairobi';
 if not p.enabled or p.approved_by is null or p.approved_at is null or p.valid_until is null or p.valid_until<=now_at or p.version is distinct from p_policy_version then raise exception 'WEB_NEWS_POLICY_INACTIVE';end if;
 if p.price_valid_until<=now_at then raise exception 'WEB_NEWS_TOOL_PRICE_EXPIRED';end if;
 if p_market is null or p_market not in('crypto','forex')or p_request_key is null or p_request_key!~'^web-news:(crypto|forex):[0-9T:-]+:v[0-9]+$' or p_request_key not like 'web-news:'||p_market||':%' or p_max_output_tokens is null or p_max_output_tokens>p.max_output_tokens then raise exception 'WEB_NEWS_REQUEST_INVALID';end if;
 if exists(select 1 from ai_generation_requests where request_key=p_request_key)then raise exception 'AI_REQUEST_ALREADY_RESERVED';end if;
 if (select count(*) from ai_generation_requests where operation='web_news_research' and created_at>=day_at)>=p.daily_request_limit then raise exception 'WEB_NEWS_DAILY_LIMIT';end if;
 if exists(select 1 from ai_generation_requests where operation='web_news_research' and web_market=p_market and created_at>now_at-make_interval(secs=>p.min_interval_seconds))then raise exception 'WEB_NEWS_MIN_INTERVAL';end if;
 base:=reserve_ai_generation(p_request_key,'market_intelligence','CONTENT_PROOF','MARKET_CONTEXT','openai',p_model,'deep',131072,p_max_output_tokens,null,null);
 select * into r from ai_generation_requests where id=(base->>'generation_id')::uuid;
 extra_units:=131072;
 extra_cost:=ceil(131072*greatest((r.price_snapshot->>'input_microusd_per_token')::numeric,(r.price_snapshot->>'cache_write_microusd_per_token')::numeric,(r.price_snapshot->>'cached_input_microusd_per_token')::numeric))+p.search_call_microusd;
 select coalesce(sum(charged_cost_microusd)filter(where created_at>=day_at),0),coalesce(sum(charged_units)filter(where created_at>=day_at),0),coalesce(sum(charged_cost_microusd)filter(where credit_period_start=b.credit_period_start and credit_period_end=b.credit_period_end),0),coalesce(sum(charged_units)filter(where credit_period_start=b.credit_period_start and credit_period_end=b.credit_period_end),0)into day_cost,day_units,period_cost,period_units from ai_generation_requests;
 if day_cost+extra_cost>b.daily_cost_cap_microusd or period_cost+extra_cost>b.period_cost_cap_microusd then raise exception 'AI_COST_CAP_EXHAUSTED';end if;
 if day_units+extra_units>b.daily_token_cap or period_units+extra_units>b.period_token_cap then raise exception 'AI_TOKEN_CAP_EXHAUSTED';end if;
 select monthly_budget_units into role_limit from phase_o_agent_configurations where role='CONTENT_PROOF';
 select coalesce(sum(charged_units),0)into role_units from ai_generation_requests where role='CONTENT_PROOF' and created_at>=date_trunc('month',now_at);
 select role_units+coalesce(sum(usage_units),0)into role_units from phase_o_usage where role='CONTENT_PROOF' and generation_id is null and created_at>=date_trunc('month',now_at);
 if role_units+extra_units>role_limit then raise exception 'AGENT_BUDGET_EXHAUSTED';end if;
 update ai_generation_requests set operation='web_news_research',web_market=p_market,web_policy_version=p.version,input_token_bound=262144,reserved_units=reserved_units+extra_units,charged_units=charged_units+extra_units,reserved_cost_microusd=reserved_cost_microusd+extra_cost,charged_cost_microusd=charged_cost_microusd+extra_cost,price_snapshot=price_snapshot||jsonb_build_object('web_search_call_microusd',p.search_call_microusd,'web_tool_call_limit',1,'web_price_valid_until',p.price_valid_until)where id=r.id returning * into r;
 return jsonb_build_object('generation_id',r.id,'reservation_token',r.reservation_token,'reserved_cost_microusd',r.reserved_cost_microusd,'reserved_units',r.reserved_units,'price',r.price_snapshot);
end $$;

-- Keep the original text settlement logic as a private implementation detail.
alter function public.settle_ai_generation(uuid,uuid,text,text,text,text,integer,integer,integer,integer,integer,integer,integer,text) rename to settle_ai_generation_tokens;
revoke all on function public.settle_ai_generation_tokens(uuid,uuid,text,text,text,text,integer,integer,integer,integer,integer,integer,integer,text) from public,anon,authenticated,service_role;
create function public.settle_ai_generation(p_generation_id uuid,p_reservation_token uuid,p_status text,p_model text,p_response_id text,p_request_id text,p_input_tokens integer,p_output_tokens integer,p_total_tokens integer,p_reasoning_tokens integer,p_cached_input_tokens integer,p_cache_write_tokens integer,p_latency_ms integer,p_safe_error text)
returns jsonb language plpgsql security definer set search_path=public as $$
begin
 if auth.role()<>'service_role'then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if exists(select 1 from ai_generation_requests where id=p_generation_id and operation='web_news_research')then raise exception 'WEB_NEWS_TOOL_SETTLEMENT_REQUIRED';end if;
 return settle_ai_generation_tokens(p_generation_id,p_reservation_token,p_status,p_model,p_response_id,p_request_id,p_input_tokens,p_output_tokens,p_total_tokens,p_reasoning_tokens,p_cached_input_tokens,p_cache_write_tokens,p_latency_ms,p_safe_error);
end $$;

create function public.settle_ai_web_research(p_generation_id uuid,p_reservation_token uuid,p_status text,p_model text,p_response_id text,p_request_id text,p_input_tokens integer,p_output_tokens integer,p_total_tokens integer,p_reasoning_tokens integer,p_cached_input_tokens integer,p_cache_write_tokens integer,p_latency_ms integer,p_safe_error text,p_search_calls integer)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r ai_generation_requests;base jsonb;fee bigint;cost bigint;state text;known boolean;
begin
 if auth.role()<>'service_role'then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 perform 1 from ai_generation_budget_policy where id=1 for update;
 select * into r from ai_generation_requests where id=p_generation_id for update;
 if not found or r.reservation_token<>p_reservation_token or r.operation<>'web_news_research'then raise exception 'AI_RESERVATION_FENCE_REQUIRED';end if;
 if r.status<>'RESERVED'then return jsonb_build_object('state',r.status,'charged_cost_microusd',r.charged_cost_microusd,'charged_units',r.charged_units);end if;
 known:=p_search_calls is not null and p_search_calls between 0 and 100 and p_input_tokens is not null and p_output_tokens is not null and p_total_tokens is not null and p_reasoning_tokens is not null and p_cached_input_tokens is not null and p_cache_write_tokens is not null and p_input_tokens>=0 and p_output_tokens>=0 and p_total_tokens=p_input_tokens+p_output_tokens and p_reasoning_tokens between 0 and p_output_tokens and p_cached_input_tokens>=0 and p_cache_write_tokens>=0 and p_cached_input_tokens+p_cache_write_tokens<=p_input_tokens;
 if not known then
  base:=settle_ai_generation_tokens(p_generation_id,p_reservation_token,'UNKNOWN',p_model,p_response_id,p_request_id,null,null,null,null,null,null,p_latency_ms,coalesce(p_safe_error,'AI_WEB_USAGE_UNKNOWN'));
  return base;
 end if;
 base:=settle_ai_generation_tokens(p_generation_id,p_reservation_token,p_status,p_model,p_response_id,p_request_id,p_input_tokens,p_output_tokens,p_total_tokens,p_reasoning_tokens,p_cached_input_tokens,p_cache_write_tokens,p_latency_ms,p_safe_error);
 fee:=p_search_calls*(r.price_snapshot->>'web_search_call_microusd')::bigint;
 cost:=(base->>'charged_cost_microusd')::bigint+fee;state:=base->>'state';
 if p_search_calls>1 or cost>r.reserved_cost_microusd then
  state:='UNKNOWN';update ai_generation_budget_policy set enabled=false,updated_at=now()where id=1;
 end if;
 update ai_generation_requests set charged_cost_microusd=cost,web_search_calls=p_search_calls,web_tool_cost_microusd=fee,status=state,safe_error=case when p_search_calls>1 or cost>r.reserved_cost_microusd then 'AI_PROVIDER_USAGE_EXCEEDED_RESERVATION' else safe_error end where id=r.id;
 return jsonb_build_object('state',state,'charged_cost_microusd',cost,'charged_units',(base->>'charged_units')::bigint);
end $$;

create function public.persist_web_news_research(p_generation_id uuid,p_policy_version integer,p_report text,p_sources jsonb)
returns public.web_news_research_results language plpgsql security definer set search_path=public as $$
declare r ai_generation_requests;p web_news_research_policy;result web_news_research_results;at timestamptz:=clock_timestamp();
begin
 if auth.role()<>'service_role'then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into r from ai_generation_requests where id=p_generation_id;
 select * into p from web_news_research_policy where id=1;
 if r.operation is distinct from 'web_news_research'or r.status is distinct from 'SUCCEEDED'or r.web_policy_version is distinct from p_policy_version or r.response_id is null or r.web_search_calls is null then raise exception 'WEB_NEWS_GENERATION_REQUIRED';end if;
 if not p.enabled or p.version is distinct from p_policy_version or p.valid_until<=at then raise exception 'WEB_NEWS_POLICY_CHANGED';end if;
 if r.created_at<at-interval '2 minutes' then raise exception 'WEB_NEWS_RESPONSE_EXPIRED';end if;
 if p_sources is null or jsonb_typeof(p_sources)<>'array' or jsonb_array_length(p_sources)not between 1 and 8 or exists(select 1 from jsonb_array_elements(p_sources)s where s->>'url' is null or s->>'url'!~'^https://([A-Za-z0-9-]+\.)*(federalreserve\.gov|bls\.gov|bea\.gov|ecb\.europa\.eu|bankofengland\.co\.uk|boj\.or\.jp|sec\.gov|cftc\.gov|imf\.org|binance\.com|coinbase\.com)/' or length(s->>'url')>2048)then raise exception 'WEB_NEWS_SOURCES_REQUIRED';end if;
 insert into web_news_research_results(generation_id,request_key,market,policy_version,report,sources,as_of,expires_at)values(r.id,r.request_key,r.web_market,p_policy_version,p_report,p_sources,at,least(at+interval '30 minutes',p.valid_until))on conflict(generation_id)do nothing;
 select * into result from web_news_research_results where generation_id=r.id;return result;
end $$;

create function public.web_news_research_overview()returns jsonb language plpgsql security definer set search_path=public as $$
declare p web_news_research_policy;recent jsonb;day_at timestamptz:=date_trunc('day',now()at time zone 'Africa/Nairobi')at time zone 'Africa/Nairobi';usage jsonb;
begin
 if auth.role()<>'service_role'and not public.is_admin()then raise exception 'ADMIN_AUTHORIZATION_REQUIRED';end if;
 select * into p from web_news_research_policy where id=1;
 select coalesce(jsonb_agg(to_jsonb(q)order by q.created_at desc),'[]'::jsonb)into recent from(select r.id,r.web_market as market,r.status,r.model,r.created_at,r.web_search_calls,r.charged_cost_microusd,r.total_tokens,r.safe_error,s.sources,s.expires_at from ai_generation_requests r left join web_news_research_results s on s.generation_id=r.id where operation='web_news_research'order by r.created_at desc limit 12)q;
 select jsonb_build_object('requests',count(*),'cost_microusd',coalesce(sum(charged_cost_microusd),0),'day_start',day_at)into usage from ai_generation_requests where operation='web_news_research'and created_at>=day_at;
 return jsonb_build_object('state','OK','policy',to_jsonb(p),'recent',recent,'day',usage,'observed_at',now());
end $$;

revoke all on function public.save_web_news_research_policy(uuid,integer,boolean,integer,integer,integer,integer,timestamptz),public.reserve_ai_web_research(text,text,integer,text,integer),public.settle_ai_generation(uuid,uuid,text,text,text,text,integer,integer,integer,integer,integer,integer,integer,text),public.settle_ai_web_research(uuid,uuid,text,text,text,text,integer,integer,integer,integer,integer,integer,integer,text,integer),public.persist_web_news_research(uuid,integer,text,jsonb),public.web_news_research_overview() from public,anon,authenticated;
grant execute on function public.save_web_news_research_policy(uuid,integer,boolean,integer,integer,integer,integer,timestamptz),public.reserve_ai_web_research(text,text,integer,text,integer),public.settle_ai_generation(uuid,uuid,text,text,text,text,integer,integer,integer,integer,integer,integer,integer,text),public.settle_ai_web_research(uuid,uuid,text,text,text,text,integer,integer,integer,integer,integer,integer,integer,text,integer),public.persist_web_news_research(uuid,integer,text,jsonb),public.web_news_research_overview() to service_role;
grant execute on function public.web_news_research_overview()to authenticated;
