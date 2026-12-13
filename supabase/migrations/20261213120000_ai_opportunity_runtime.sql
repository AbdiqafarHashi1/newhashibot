-- Shared AI market plans: one paid market decision, immutable source lifecycle, no account order authority.
create table public.ai_opportunity_program (
 id integer primary key check(id=1),version integer not null default 1 check(version>0),mode text not null default 'OFF' check(mode in('OFF','SHADOW','PUBLISH')),
 enabled_markets text[] not null default array['crypto','forex'],frames text[] not null default array['5m','15m','1h'],scalp_enabled boolean not null default true,intraday_enabled boolean not null default true,
 max_symbols_per_pass integer not null default 6 check(max_symbols_per_pass between 1 and 12),max_plans_per_run integer not null default 3 check(max_plans_per_run between 1 and 4),
 daily_generation_limit integer not null default 48 check(daily_generation_limit between 1 and 96),min_interval_seconds integer not null default 900 check(min_interval_seconds between 60 and 86400),
 timeout_ms integer not null default 30000 check(timeout_ms between 1000 and 30000),max_output_tokens integer not null default 4000 check(max_output_tokens between 512 and 8192),
 free_sample_every integer not null default 5 check(free_sample_every between 1 and 20),approved_by uuid references auth.users(id),approved_at timestamptz,valid_until timestamptz,updated_at timestamptz not null default now(),
 check(enabled_markets<@array['crypto','forex'] and cardinality(enabled_markets) between 1 and 2),check(frames<@array['5m','15m','1h'] and cardinality(frames) between 1 and 3),
 check(mode='OFF' or ((scalp_enabled or intraday_enabled) and approved_by is not null and approved_at is not null and valid_until>approved_at))
);
insert into public.ai_opportunity_program(id)values(1);
create table public.ai_opportunity_roster (
 market text not null check(market in('crypto','forex')),symbol text not null check(symbol~'^[A-Z0-9]{3,24}$'),source_symbol text not null check(source_symbol~'^[A-Za-z0-9_.-]{3,40}$'),
 enabled boolean not null default true,position integer not null check(position between 0 and 100),primary key(market,symbol)
);
insert into public.ai_opportunity_roster(market,symbol,source_symbol,position)
 select 'crypto',s,s,n from unnest(array['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','AVAXUSDT','LINKUSDT','DOTUSDT','LTCUSDT','BCHUSDT','TRXUSDT','NEARUSDT','PEPEUSDT']) with ordinality a(s,n);
insert into public.ai_opportunity_roster(market,symbol,source_symbol,position)
 select 'forex',s,s,n+15 from unnest(array['XAUUSD','XAGUSD','EURUSD','GBPUSD','USDJPY','GBPJPY','AUDUSD','USDCAD','EURJPY','USDCHF','NZDUSD','EURGBP','AUDJPY','GBPCHF']) with ordinality a(s,n);
create table public.ai_opportunity_runs (
 id uuid primary key default gen_random_uuid(),input_hash text not null unique check(input_hash~'^[a-f0-9]{64}$'),source_key text not null check(source_key~'^[a-f0-9]{64}$'),policy_version integer not null,
 mode text not null check(mode in('SHADOW','PUBLISH')),status text not null default 'PENDING' check(status in('PENDING','COMPLETE','NO_OPPORTUNITY','HELD')),
 claim_token uuid not null default gen_random_uuid(),input jsonb not null,input_canonical text not null,expires_at timestamptz not null,
 generation_id uuid references public.ai_generation_requests(id),response jsonb,reason text,created_at timestamptz not null default now(),finished_at timestamptz,
 unique(policy_version,source_key),check(octet_length(input_canonical)<=131072),check(response is null or octet_length(response::text)<=65536)
);
create table public.ai_opportunity_plans (
 id uuid primary key,plan_hash text not null unique check(plan_hash~'^[a-f0-9]{64}$'),plan jsonb not null,state jsonb not null,
 status text not null check(status in('WATCH','ARMED','ACTIVE','CLOSED','INVALIDATED','EXPIRED')),version integer not null check(version>0),policy_version integer not null,
 mode text not null check(mode in('SHADOW','PUBLISH')),run_id uuid not null references public.ai_opportunity_runs(id),free_sampled boolean not null,
 signal_id uuid references public.signals(id),created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 check(plan->>'id'=id::text and plan->'provenance'->>'planHash'=plan_hash),check(state->>'status'=status and (state->>'version')::integer=version),
 check(octet_length(plan::text)<=16384 and octet_length(state::text)<=8192)
);
create unique index ai_opportunity_one_live_symbol on public.ai_opportunity_plans((plan->>'market'),(plan->>'symbol')) where mode='PUBLISH' and status in('WATCH','ARMED','ACTIVE');
create index ai_opportunity_live on public.ai_opportunity_plans(status,updated_at) where status in('WATCH','ARMED','ACTIVE');
create table public.ai_opportunity_events (
 id text primary key,opportunity_id uuid not null references public.ai_opportunity_plans(id),plan_hash text not null,event_type text not null check(event_type in('WATCH','ARMED','ACTIVE','TP1','TP2','SL','BREAK_EVEN','TIMEOUT','INVALIDATED','EXPIRED','DATA_GAP')),
 occurred_at timestamptz not null,version integer not null,event jsonb not null,state jsonb not null,created_at timestamptz not null default now(),
 check(event->>'id'=id and event->>'opportunityId'=opportunity_id::text and event->>'planHash'=plan_hash and event->>'type'=event_type)
);
create index ai_opportunity_events_parent on public.ai_opportunity_events(opportunity_id,occurred_at);
alter table public.ai_opportunity_program enable row level security;
alter table public.ai_opportunity_roster enable row level security;
alter table public.ai_opportunity_runs enable row level security;
alter table public.ai_opportunity_plans enable row level security;
alter table public.ai_opportunity_events enable row level security;
create policy ai_opportunity_program_admin on public.ai_opportunity_program for select to authenticated using(public.is_admin());
create policy ai_opportunity_roster_admin on public.ai_opportunity_roster for select to authenticated using(public.is_admin());
create policy ai_opportunity_runs_admin on public.ai_opportunity_runs for select to authenticated using(public.is_admin());
create policy ai_opportunity_plans_admin on public.ai_opportunity_plans for select to authenticated using(public.is_admin());
create policy ai_opportunity_events_admin on public.ai_opportunity_events for select to authenticated using(public.is_admin());
revoke all on public.ai_opportunity_program,public.ai_opportunity_roster,public.ai_opportunity_runs,public.ai_opportunity_plans,public.ai_opportunity_events from public,anon,authenticated;
grant select on public.ai_opportunity_program,public.ai_opportunity_roster,public.ai_opportunity_plans,public.ai_opportunity_events to authenticated;
grant select(id,input_hash,source_key,policy_version,mode,status,expires_at,generation_id,response,reason,created_at,finished_at) on public.ai_opportunity_runs to authenticated;
grant all on public.ai_opportunity_program,public.ai_opportunity_roster,public.ai_opportunity_runs,public.ai_opportunity_plans,public.ai_opportunity_events to service_role;

create function public.save_ai_opportunity_program(p_actor uuid,p_expected_version integer,p_program jsonb,p_roster jsonb default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare p public.ai_opportunity_program;t timestamptz:=clock_timestamp();mode_value text:=p_program->>'mode';row_value jsonb;
begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from public.profiles where id=p_actor and role='admin') then raise exception 'ADMIN_AUTHORIZATION_REQUIRED';end if;
 select * into p from public.ai_opportunity_program where id=1 for update;
 if p.version is distinct from p_expected_version then raise exception 'AI_OPPORTUNITY_PROGRAM_CHANGED_RELOAD_REQUIRED';end if;
 if jsonb_typeof(p_program) is distinct from 'object' or mode_value is null or mode_value not in('OFF','SHADOW','PUBLISH') or exists(select 1 from jsonb_object_keys(p_program)k where k not in('mode','enabled_markets','frames','scalp_enabled','intraday_enabled','max_symbols_per_pass','max_plans_per_run','daily_generation_limit','min_interval_seconds','timeout_ms','max_output_tokens','free_sample_every','valid_until')) then raise exception 'AI_OPPORTUNITY_PROGRAM_INVALID';end if;
 if mode_value<>'OFF' and ((p_program->>'valid_until')::timestamptz is null or (p_program->>'valid_until')::timestamptz<=t or (p_program->>'valid_until')::timestamptz>t+interval '30 days') then raise exception 'AI_OPPORTUNITY_APPROVAL_EXPIRY_REQUIRED';end if;
 if p_roster is not null then
  if jsonb_typeof(p_roster)<>'array' or jsonb_array_length(p_roster) not between 1 and 40 or exists(select 1 from jsonb_array_elements(p_roster)r where jsonb_typeof(r->'enabled') is distinct from 'boolean') or (select count(*) from jsonb_array_elements(p_roster))<>(select count(distinct (r->>'market',r->>'symbol'))from jsonb_array_elements(p_roster)r) then raise exception 'AI_OPPORTUNITY_ROSTER_INVALID';end if;
  -- Only approved existing provider symbols can be selected; a public client cannot invent an alias.
  for row_value in select * from jsonb_array_elements(p_roster)loop
   update public.ai_opportunity_roster set enabled=(row_value->>'enabled')::boolean where market=row_value->>'market' and symbol=row_value->>'symbol' and source_symbol=row_value->>'source_symbol';
   if not found then raise exception 'AI_OPPORTUNITY_ROSTER_INVALID';end if;
  end loop;
 end if;
 update public.ai_opportunity_program set version=version+1,mode=mode_value,
  enabled_markets=case when p_program?'enabled_markets' then array(select jsonb_array_elements_text(p_program->'enabled_markets')) else p.enabled_markets end,frames=case when p_program?'frames' then array(select jsonb_array_elements_text(p_program->'frames')) else p.frames end,
  scalp_enabled=coalesce((p_program->>'scalp_enabled')::boolean,p.scalp_enabled),intraday_enabled=coalesce((p_program->>'intraday_enabled')::boolean,p.intraday_enabled),
  max_symbols_per_pass=coalesce((p_program->>'max_symbols_per_pass')::integer,p.max_symbols_per_pass),max_plans_per_run=coalesce((p_program->>'max_plans_per_run')::integer,p.max_plans_per_run),daily_generation_limit=coalesce((p_program->>'daily_generation_limit')::integer,p.daily_generation_limit),min_interval_seconds=coalesce((p_program->>'min_interval_seconds')::integer,p.min_interval_seconds),timeout_ms=coalesce((p_program->>'timeout_ms')::integer,p.timeout_ms),max_output_tokens=coalesce((p_program->>'max_output_tokens')::integer,p.max_output_tokens),free_sample_every=coalesce((p_program->>'free_sample_every')::integer,p.free_sample_every),
  approved_by=case when mode_value='OFF' then null else p_actor end,approved_at=case when mode_value='OFF' then null else t end,valid_until=case when mode_value='OFF' then null else (p_program->>'valid_until')::timestamptz end,updated_at=t where id=1 returning * into p;
 if cardinality(p.enabled_markets)<>(select count(distinct x)from unnest(p.enabled_markets)x) or cardinality(p.frames)<>(select count(distinct x)from unnest(p.frames)x) then raise exception 'AI_OPPORTUNITY_PROGRAM_INVALID';end if;
 -- The old prose-only Scout must not compete with this source for publication or model allowance.
 if p.mode<>'OFF' then update public.opportunity_scout_policy set mode='OFF',version=version+1,approved_at=null,approved_by=null,valid_until=null,updated_at=t where id=1 and mode<>'OFF';end if;
 insert into public.phase_o_audit(actor_id,event_type,entity_type,entity_id,safe_metadata)values(p_actor,'AI_OPPORTUNITY_PROGRAM_SAVED','AI_OPPORTUNITY_PROGRAM','1',to_jsonb(p)||jsonb_build_object('account_order_authority',false));
 return jsonb_build_object('program',to_jsonb(p),'roster',(select jsonb_agg(to_jsonb(r)order by position)from public.ai_opportunity_roster r));
end$$;

create function public.begin_ai_opportunity_generation(p_input_hash text,p_source_key text,p_input jsonb,p_input_canonical text,p_policy_version integer)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,extensions,pg_temp as $$
declare p public.ai_opportunity_program;r public.ai_opportunity_runs;t timestamptz;expiry timestamptz;day_at timestamptz;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into p from public.ai_opportunity_program where id=1 for update;t:=clock_timestamp();
 if p.mode='OFF' or p.approved_by is null or p.valid_until<=t or p.version is distinct from p_policy_version then return jsonb_build_object('state','HELD','reason','AI_OPPORTUNITY_PROGRAM_INACTIVE');end if;
 if p_input_hash is null or p_input_hash!~'^[a-f0-9]{64}$' or p_source_key is null or p_source_key!~'^[a-f0-9]{64}$' or p_input_canonical is null or octet_length(p_input_canonical)>131072 or p_input_canonical::jsonb is distinct from p_input or encode(sha256(convert_to(p_input_canonical,'UTF8')),'hex') is distinct from p_input_hash or p_input->>'schema' is distinct from 'ai-opportunity-input/v1' or (p_input->>'policyVersion')::integer is distinct from p.version or jsonb_typeof(p_input->'observations') is distinct from 'array' or jsonb_array_length(p_input->'observations') not between 1 and p.max_symbols_per_pass then raise exception 'AI_OPPORTUNITY_INPUT_INVALID';end if;
 if exists(select 1 from jsonb_array_elements(p_input->'observations')o where jsonb_typeof(o->'bars') is distinct from 'array' or jsonb_array_length(o->'bars')<>32 or not(o->>'frame'=any(p.frames)) or not exists(select 1 from public.ai_opportunity_roster a where a.enabled and a.symbol=o->>'symbol' and a.source_symbol=o->>'sourceSymbol' and a.market=case when o->>'channel'='vip_crypto' then 'crypto' when o->>'channel'='vip_forex_gold' then 'forex' end and a.market=any(p.enabled_markets))) then raise exception 'AI_OPPORTUNITY_ROSTER_OR_EVIDENCE_INVALID';end if;
 expiry:=(p_input->>'expiresAt')::timestamptz;
 if expiry is null or expiry<=t+p.timeout_ms*interval '1 millisecond' or expiry>least(p.valid_until,t+interval '125 seconds') or (p_input->>'asOf')::timestamptz>t+interval '5 seconds' or (p_input->>'asOf')::timestamptz<t-interval '30 seconds' then raise exception 'AI_OPPORTUNITY_EVIDENCE_EXPIRING';end if;
 select * into r from public.ai_opportunity_runs where input_hash=p_input_hash or (policy_version=p.version and source_key=p_source_key) limit 1;
 if found then return jsonb_build_object('state','CACHED','run',to_jsonb(r)-'claim_token'-'input_canonical');end if;
 day_at:=date_trunc('day',t at time zone 'Africa/Nairobi') at time zone 'Africa/Nairobi';
 if (select count(*)from public.ai_opportunity_runs where created_at>=day_at)>=p.daily_generation_limit then return jsonb_build_object('state','HELD','reason','AI_OPPORTUNITY_DAILY_LIMIT');end if;
 if exists(select 1 from public.ai_opportunity_runs where created_at>t-p.min_interval_seconds*interval '1 second') then return jsonb_build_object('state','HELD','reason','AI_OPPORTUNITY_MIN_INTERVAL');end if;
 insert into public.ai_opportunity_runs(input_hash,source_key,policy_version,mode,input,input_canonical,expires_at,created_at)values(p_input_hash,p_source_key,p.version,p.mode,p_input,p_input_canonical,expiry,t) returning * into r;
 return jsonb_build_object('state','CLAIMED','run',to_jsonb(r));
end$$;

create function public.finish_ai_opportunity_generation(p_run_id uuid,p_claim_token uuid,p_generation_id uuid,p_plans jsonb,p_response jsonb,p_reason text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,extensions,pg_temp as $$
declare r public.ai_opportunity_runs;p public.ai_opportunity_program;g public.ai_generation_requests;t timestamptz:=clock_timestamp();item jsonb;plan_value jsonb;source_value jsonb;state_value jsonb;plan_id uuid;plan_hash_value text;initial_event jsonb;accepted jsonb:='[]';reason_value text:=p_reason;sampled boolean;w integer;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into p from public.ai_opportunity_program where id=1 for update;
 select * into r from public.ai_opportunity_runs where id=p_run_id for update;
 if not found or r.claim_token is distinct from p_claim_token then raise exception 'AI_OPPORTUNITY_CLAIM_INVALID';end if;
 if r.status<>'PENDING' then return jsonb_build_object('state','CACHED','run',to_jsonb(r)-'claim_token'-'input_canonical');end if;
 if reason_value is null and (p.mode='OFF' or p.version<>r.policy_version or p.valid_until<=t or r.expires_at<=t) then reason_value:='AI_OPPORTUNITY_PROGRAM_OR_EVIDENCE_CHANGED';end if;
 if reason_value is not null then
  update public.ai_opportunity_runs set status='HELD',generation_id=p_generation_id,response=p_response,reason=left(reason_value,160),finished_at=t where id=r.id;
  return jsonb_build_object('state','HELD','reason',left(reason_value,160));
 end if;
 select * into g from public.ai_generation_requests where id=p_generation_id;
 if not found or g.status is distinct from 'SUCCEEDED' or g.provider is distinct from 'openai' or g.operation is distinct from 'ai_opportunity_generation' or g.request_key is distinct from 'ai-opportunity:'||r.input_hash or g.response_id is distinct from p_response->>'responseId' or g.model is distinct from p_response->>'model' or jsonb_typeof(p_plans) is distinct from 'array' or jsonb_array_length(p_plans)>p.max_plans_per_run then raise exception 'AI_OPPORTUNITY_PAID_RECEIPT_REQUIRED';end if;
 for item in select * from jsonb_array_elements(p_plans)loop
  plan_value:=item->'plan';plan_id:=(plan_value->>'id')::uuid;plan_hash_value:=plan_value->'provenance'->>'planHash';
  if plan_value->>'schema' is distinct from 'ai-opportunity-plan/v1' or plan_value->>'origin' is distinct from 'AI_ORIGIN' or (plan_value->>'policyVersion')::integer is distinct from p.version or (plan_value->'provenance'->>'generationId')::uuid is distinct from g.id or plan_value->'provenance'->>'inputHash' is distinct from r.input_hash or plan_value->'provenance'->>'requestKey' is distinct from g.request_key or plan_value->'provenance'->>'responseId' is distinct from g.response_id or plan_value->'provenance'->>'provider' is distinct from 'openai' or plan_value->'provenance'->>'model' is distinct from g.model then raise exception 'AI_OPPORTUNITY_PLAN_RECEIPT_INVALID';end if;
  if (item->>'canonical')::jsonb is distinct from jsonb_set(plan_value,'{provenance,planHash}','""') or encode(sha256(convert_to(item->>'canonical','UTF8')),'hex') is distinct from plan_hash_value then raise exception 'AI_OPPORTUNITY_PLAN_HASH_INVALID';end if;
  select o into source_value from jsonb_array_elements(r.input->'observations')o where o->>'id'=plan_value->'source'->>'observationId';
  if source_value is null or (item->>'source_canonical')::jsonb is distinct from source_value or encode(sha256(convert_to(item->>'source_canonical','UTF8')),'hex') is distinct from plan_value->'provenance'->>'sourceHash' or source_value->>'symbol' is distinct from plan_value->>'symbol' or source_value->>'sourceSymbol' is distinct from plan_value->>'sourceSymbol' or source_value->>'frame' is distinct from plan_value->>'timeframe' or source_value->>'identity' is distinct from plan_value->'source'->>'identity' or source_value->>'provider' is distinct from plan_value->'source'->>'provider' or source_value->>'priceBasis' is distinct from plan_value->'source'->>'priceBasis' or source_value->>'source' is distinct from plan_value->'source'->>'source' or to_timestamp((source_value->>'closedAt')::numeric/1000) is distinct from (plan_value->'source'->>'closedAt')::timestamptz then raise exception 'AI_OPPORTUNITY_SOURCE_BINDING_INVALID';end if;
  w:=case plan_value->>'timeframe' when '5m' then 300 when '15m' then 900 when '1h' then 3600 end;
  if w is null or plan_value->>'side' not in('buy','sell') or plan_value->>'track' not in('SCALP','INTRADAY') or (plan_value->>'track'='SCALP' and not p.scalp_enabled) or (plan_value->>'track'='INTRADAY' and not p.intraday_enabled) or (plan_value->>'maxHoldBars')::integer<1 or (plan_value->>'maxHoldBars')::integer*w>case when plan_value->>'track'='SCALP' then 14400 else 86400 end or (plan_value->>'expiresAt')::timestamptz<=t or (plan_value->>'expiresAt')::timestamptz>(plan_value->'source'->>'closedAt')::timestamptz+least(w*8,86400)*interval '1 second' or (plan_value->'confirmation'->>'kind') is distinct from 'CLOSED_CANDLE' or (plan_value->'entry'->>'kind') is distinct from 'NEXT_OBSERVED_OPEN' then raise exception 'AI_OPPORTUNITY_PLAN_BOUNDS_INVALID';end if;
  if not (case when plan_value->>'side'='buy' then (plan_value->>'stop')::numeric<(plan_value->'confirmation'->>'price')::numeric and (plan_value->'confirmation'->>'price')::numeric<(plan_value->>'tp1')::numeric and (plan_value->>'tp1')::numeric<=(plan_value->>'tp2')::numeric else (plan_value->>'stop')::numeric>(plan_value->'confirmation'->>'price')::numeric and (plan_value->'confirmation'->>'price')::numeric>(plan_value->>'tp1')::numeric and (plan_value->>'tp1')::numeric>=(plan_value->>'tp2')::numeric end) or (plan_value->>'stop')::numeric<=0 then raise exception 'AI_OPPORTUNITY_GEOMETRY_INVALID';end if;
  if plan_value->'management'->>'kind'='FULL_TARGET' then
   if (plan_value->>'tp1')::numeric is distinct from (plan_value->>'tp2')::numeric or (plan_value->'management'->>'tp1Fraction')::numeric is distinct from 1 or plan_value->'management'->'breakEvenAfterTp1' is distinct from 'false'::jsonb then raise exception 'AI_OPPORTUNITY_MANAGEMENT_INVALID';end if;
  elsif plan_value->'management'->>'kind'='TP1_THEN_RUNNER' then
   if (plan_value->>'tp1')::numeric=(plan_value->>'tp2')::numeric or (plan_value->'management'->>'tp1Fraction')::numeric not between 0.000001 and 0.999999 or jsonb_typeof(plan_value->'management'->'breakEvenAfterTp1') is distinct from 'boolean' then raise exception 'AI_OPPORTUNITY_MANAGEMENT_INVALID';end if;
  else raise exception 'AI_OPPORTUNITY_MANAGEMENT_INVALID';end if;
  perform pg_advisory_xact_lock(hashtextextended('ai-opportunity:'||(plan_value->>'market')||':'||(plan_value->>'symbol'),0));
  if r.mode='PUBLISH' and exists(select 1 from public.ai_opportunity_plans a where a.mode='PUBLISH' and a.status in('WATCH','ARMED','ACTIVE') and a.plan->>'market'=plan_value->>'market' and a.plan->>'symbol'=plan_value->>'symbol') then continue;end if;
  sampled:=mod(abs(('x'||substr(plan_hash_value,1,7))::bit(28)::integer),p.free_sample_every)=0;
  state_value:=jsonb_build_object('schema','ai-opportunity-state/v1','opportunityId',plan_id,'planHash',plan_hash_value,'version',1,'status','WATCH','lastClosedAt',plan_value->'source'->>'closedAt','confirmedAt',null,'entryObservedAt',null,'entryPrice',null,'tp1Reached',false,'tp1ReachedAt',null,'closedAt',null,'closeReason',null,'evaluatedAt',plan_value->'provenance'->>'generatedAt','holdReason',null);
  insert into public.ai_opportunity_plans(id,plan_hash,plan,state,status,version,policy_version,mode,run_id,free_sampled)values(plan_id,plan_hash_value,plan_value,state_value,'WATCH',1,p.version,r.mode,r.id,sampled);
  initial_event:=jsonb_build_object('id',plan_id||':WATCH:'||floor(extract(epoch from (plan_value->'provenance'->>'generatedAt')::timestamptz)*1000)::bigint,'opportunityId',plan_id,'planHash',plan_hash_value,'type','WATCH','at',plan_value->'provenance'->>'generatedAt','price',null,'reason','Conditional AI market plan; no entry has occurred.','stateVersion',1);
  insert into public.ai_opportunity_events(id,opportunity_id,plan_hash,event_type,occurred_at,version,event,state)values(initial_event->>'id',plan_id,plan_hash_value,'WATCH',(initial_event->>'at')::timestamptz,1,initial_event,state_value);
  accepted:=accepted||jsonb_build_array(plan_id);
 end loop;
 update public.ai_opportunity_runs set status=case when jsonb_array_length(p_plans)=0 then 'NO_OPPORTUNITY' else 'COMPLETE' end,generation_id=g.id,response=p_response,finished_at=t where id=r.id;
 return jsonb_build_object('state','COMPLETE','opportunity_ids',accepted);
end$$;

create function public.advance_ai_opportunity(p_opportunity_id uuid,p_plan_hash text,p_expected_version integer,p_state jsonb,p_events jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare a public.ai_opportunity_plans;e jsonb;t timestamptz:=clock_timestamp();p public.ai_opportunity_program;w integer;sgn integer;entry numeric;confirmation timestamptz;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from public.ai_opportunity_plans where id=p_opportunity_id for update;
 if not found or a.plan_hash is distinct from p_plan_hash then raise exception 'AI_OPPORTUNITY_SOURCE_NOT_FOUND';end if;
 if a.version is distinct from p_expected_version then return jsonb_build_object('state','CONFLICT');end if;
 if a.status not in('WATCH','ARMED','ACTIVE') then return jsonb_build_object('state','TERMINAL');end if;
 if p_state->>'schema' is distinct from 'ai-opportunity-state/v1' or p_state->>'opportunityId' is distinct from a.id::text or p_state->>'planHash' is distinct from a.plan_hash or (p_state->>'version')::integer is distinct from a.version+1 or p_state->>'status' not in('WATCH','ARMED','ACTIVE','CLOSED','INVALIDATED','EXPIRED') or (p_state->>'evaluatedAt')::timestamptz<(a.state->>'evaluatedAt')::timestamptz or (p_state->>'evaluatedAt')::timestamptz>t+interval '5 seconds' or (p_state->>'evaluatedAt')::timestamptz<t-interval '30 seconds' or (p_state->>'lastClosedAt')::timestamptz<(a.state->>'lastClosedAt')::timestamptz or (p_state->>'lastClosedAt')::timestamptz>(p_state->>'evaluatedAt')::timestamptz or jsonb_typeof(p_events) is distinct from 'array' or jsonb_array_length(p_events)>12 then raise exception 'AI_OPPORTUNITY_STATE_INVALID';end if;
 if a.status='ACTIVE' and (p_state->>'status' not in('ACTIVE','CLOSED') or p_state->'confirmedAt' is distinct from a.state->'confirmedAt' or p_state->'entryObservedAt' is distinct from a.state->'entryObservedAt' or p_state->'entryPrice' is distinct from a.state->'entryPrice') then raise exception 'AI_OPPORTUNITY_ENTRY_IMMUTABLE';end if;
 if a.status='ARMED' and p_state->>'status'='WATCH' then raise exception 'AI_OPPORTUNITY_STATE_REVERSED';end if;
 if a.state->'tp1Reached'='true'::jsonb and (p_state->'tp1Reached' is distinct from 'true'::jsonb or p_state->'tp1ReachedAt' is distinct from a.state->'tp1ReachedAt') then raise exception 'AI_OPPORTUNITY_TP1_IMMUTABLE';end if;
 if a.status<>'ACTIVE' and p_state->>'status'='ACTIVE' then
  select * into p from public.ai_opportunity_program where id=1;
  if p.mode='OFF' or p.version<>a.policy_version or p.valid_until<=t then raise exception 'AI_OPPORTUNITY_NEW_ENTRY_PAUSED';end if;
  confirmation:=(p_state->>'confirmedAt')::timestamptz;entry:=(p_state->>'entryPrice')::numeric;sgn:=case a.plan->>'side' when 'buy' then 1 else -1 end;
  if confirmation is null or entry is null or confirmation<=(a.plan->'source'->>'closedAt')::timestamptz or confirmation>(a.plan->>'expiresAt')::timestamptz or (p_state->>'entryObservedAt')::timestamptz<confirmation or (p_state->>'entryObservedAt')::timestamptz>confirmation+interval '90 seconds' or t>confirmation+interval '90 seconds' or t>(a.plan->>'expiresAt')::timestamptz or sgn*(entry-(a.plan->>'stop')::numeric)<=0 or sgn*((a.plan->>'tp1')::numeric-entry)<=0 or abs(entry-(a.plan->'confirmation'->>'price')::numeric)>abs((a.plan->'confirmation'->>'price')::numeric-(a.plan->>'stop')::numeric)*(a.plan->'entry'->>'maxChaseR')::numeric or not exists(select 1 from jsonb_array_elements(p_events)x where x->>'type'='ACTIVE') then raise exception 'AI_OPPORTUNITY_TIMELY_ENTRY_REQUIRED';end if;
 end if;
 for e in select * from jsonb_array_elements(p_events)loop
  if e->>'opportunityId' is distinct from a.id::text or e->>'planHash' is distinct from a.plan_hash or (e->>'stateVersion')::integer is distinct from a.version+1 or (e->>'at')::timestamptz>t+interval '5 seconds' or (e->>'at')::timestamptz<(a.plan->'source'->>'closedAt')::timestamptz or e->>'id' is distinct from a.id||':'||(e->>'type')||':'||floor(extract(epoch from (e->>'at')::timestamptz)*1000)::bigint then raise exception 'AI_OPPORTUNITY_EVENT_INVALID';end if;
  if e->>'type'='TP1' and (p_state->'tp1Reached' is distinct from 'true'::jsonb or (e->>'price')::numeric is distinct from (a.plan->>'tp1')::numeric) then raise exception 'AI_OPPORTUNITY_TP1_INVALID';end if;
  if e->>'type'='TP2' and (p_state->>'closeReason' is distinct from 'TP2' or p_state->'tp1Reached' is distinct from 'true'::jsonb or (e->>'price')::numeric is distinct from (a.plan->>'tp2')::numeric) then raise exception 'AI_OPPORTUNITY_TP2_INVALID';end if;
  if e->>'type'='SL' and (p_state->>'closeReason' is distinct from 'SL' or (e->>'price')::numeric is distinct from (a.plan->>'stop')::numeric) then raise exception 'AI_OPPORTUNITY_STOP_INVALID';end if;
  if e->>'type'='BREAK_EVEN' and (p_state->>'closeReason' is distinct from 'BREAK_EVEN' or a.plan->'management'->'breakEvenAfterTp1' is distinct from 'true'::jsonb or (p_state->>'tp1ReachedAt')::timestamptz>=(e->>'at')::timestamptz or (e->>'price')::numeric is distinct from (p_state->>'entryPrice')::numeric) then raise exception 'AI_OPPORTUNITY_BE_INVALID';end if;
  insert into public.ai_opportunity_events(id,opportunity_id,plan_hash,event_type,occurred_at,version,event,state)values(e->>'id',a.id,a.plan_hash,e->>'type',(e->>'at')::timestamptz,a.version+1,e,p_state);
 end loop;
 update public.ai_opportunity_plans set state=p_state,status=p_state->>'status',version=version+1,updated_at=t where id=a.id;
 return jsonb_build_object('state','SAVED','status',p_state->>'status','version',a.version+1);
end$$;

create function public.ai_opportunity_overview() returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if auth.role() is distinct from 'service_role' and not coalesce(public.is_admin(),false) then raise exception 'ADMIN_AUTHORIZATION_REQUIRED';end if;
 return jsonb_build_object('program',(select to_jsonb(p)from public.ai_opportunity_program p where id=1),'roster',(select jsonb_agg(to_jsonb(r)order by position)from public.ai_opportunity_roster r),'recent_runs',(select coalesce(jsonb_agg(to_jsonb(r)-'claim_token'-'input_canonical'-'input'),'[]')from(select * from public.ai_opportunity_runs order by created_at desc limit 20)r),'plans',(select coalesce(jsonb_agg(to_jsonb(a)),'[]')from(select * from public.ai_opportunity_plans order by created_at desc limit 50)a),'account_order_authority',false);
end$$;
revoke all on function public.save_ai_opportunity_program(uuid,integer,jsonb,jsonb),public.begin_ai_opportunity_generation(text,text,jsonb,text,integer),public.finish_ai_opportunity_generation(uuid,uuid,uuid,jsonb,jsonb,text),public.advance_ai_opportunity(uuid,text,integer,jsonb,jsonb),public.ai_opportunity_overview() from public,anon,authenticated;
grant execute on function public.save_ai_opportunity_program(uuid,integer,jsonb,jsonb),public.begin_ai_opportunity_generation(text,text,jsonb,text,integer),public.finish_ai_opportunity_generation(uuid,uuid,uuid,jsonb,jsonb,text),public.advance_ai_opportunity(uuid,text,integer,jsonb,jsonb),public.ai_opportunity_overview() to service_role;
grant execute on function public.ai_opportunity_overview() to authenticated;

-- Reuse the one atomic paid allowance. A selected source requires a current durable claim.
alter table public.ai_generation_requests drop constraint ai_generation_requests_operation_check;
alter table public.ai_generation_requests add constraint ai_generation_requests_operation_check check(operation in('market_intelligence','editorial','scanner_candidate_review','opportunity_scout','web_news_research','ai_opportunity_generation'));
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
 if p_request_key is null or length(p_request_key) not between 1 and 200 or p_operation not in('market_intelligence','editorial','scanner_candidate_review','opportunity_scout','ai_opportunity_generation') or p_model_tier not in('deep','routine') or p_input_token_bound is null or p_input_token_bound not between 1 and 131072 or p_max_output_tokens is null or p_max_output_tokens not between 128 and 8192 then raise exception 'AI_REQUEST_INVALID'; end if;
 if p_operation in('market_intelligence','scanner_candidate_review','opportunity_scout','ai_opportunity_generation') and p_provider is distinct from 'openai' then raise exception 'AI_MARKET_PROVIDER_REQUIRED'; end if;
 if exists(select 1 from ai_generation_requests where request_key=p_request_key) then raise exception 'AI_REQUEST_ALREADY_RESERVED'; end if;
 select * into c from phase_o_agent_configurations where role=p_role for update;
 if not found or not c.enabled or c.paused_at is not null or c.monthly_budget_units<=0 or not(p_task=any(c.permitted_tasks)) then raise exception 'AI_ROLE_DISABLED_OR_TASK_DENIED'; end if;
 if c.provider<>p_provider or (case when p_model_tier='deep' then c.analysis_model else c.model end)<>p_model then raise exception 'AI_CONFIGURATION_CHANGED'; end if;
 if p_operation in('market_intelligence','scanner_candidate_review','opportunity_scout','ai_opportunity_generation') and (p_role<>'CONTENT_PROOF' or p_task<>'MARKET_CONTEXT' or p_job_id is not null or p_campaign_id is not null) then raise exception 'AI_INTELLIGENCE_SCOPE_INVALID'; end if;
 if p_operation='scanner_candidate_review' and not exists(
  select 1 from scanner_ai_reviews review_claim join scanner_ai_review_policy review_policy on review_policy.id=1
  where 'scanner-review:'||review_claim.batch_key=p_request_key and review_claim.status='PENDING' and review_claim.scope='VIP_SIGNAL_SELECTION'
   and review_claim.policy_version=review_policy.version and review_policy.mode in('SHADOW','RERANK','REVIEW') and review_policy.approved_at is not null and review_policy.approved_by is not null
   and review_policy.valid_until>now_at and review_claim.expires_at>now_at and p_model_tier='deep' and p_max_output_tokens<=review_policy.max_output_tokens
 ) then raise exception 'SCANNER_AI_ACTIVE_CLAIM_REQUIRED'; end if;
 if p_operation='opportunity_scout' and not exists(
  select 1 from opportunity_scout_reviews scout_claim join opportunity_scout_policy scout_policy on scout_policy.id=1
  where 'opportunity-scout:'||scout_claim.batch_key=p_request_key and scout_claim.status='PENDING' and scout_claim.scope='VIP_OPPORTUNITY_DISCOVERY'
   and scout_claim.policy_version=scout_policy.version and scout_policy.mode in('SHADOW','WATCHLIST') and scout_policy.approved_at is not null and scout_policy.approved_by is not null
   and scout_policy.valid_until>now_at and scout_claim.expires_at>now_at and p_model_tier='deep' and p_max_output_tokens<=scout_policy.max_output_tokens
 ) then raise exception 'OPPORTUNITY_SCOUT_ACTIVE_CLAIM_REQUIRED';end if;
 if p_operation='ai_opportunity_generation' and not exists(
  select 1 from ai_opportunity_runs claim join ai_opportunity_program program on program.id=1
  where 'ai-opportunity:'||claim.input_hash=p_request_key and claim.status='PENDING' and claim.policy_version=program.version
   and program.mode in('SHADOW','PUBLISH') and program.approved_by is not null and program.valid_until>now_at and claim.expires_at>now_at
   and p_model_tier='deep' and p_max_output_tokens<=program.max_output_tokens
 ) then raise exception 'AI_OPPORTUNITY_ACTIVE_CLAIM_REQUIRED';end if;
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

-- Subscriber source truth is reconstructed from immutable plans/events. Caller-supplied text is never authority.
create function public.ai_opportunity_publication_truth(p_event_id text,p_destination text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare a public.ai_opportunity_plans;e public.ai_opportunity_events;r public.ai_opportunity_runs;g public.ai_generation_requests;p public.ai_opportunity_program;t timestamptz:=clock_timestamp();parent_type text;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into e from public.ai_opportunity_events where id=p_event_id;
 if not found then return jsonb_build_object('allowed',false,'reason','AI_OPPORTUNITY_EVENT_MISSING');end if;
 select * into a from public.ai_opportunity_plans where id=e.opportunity_id;
 select * into r from public.ai_opportunity_runs where id=a.run_id;
 select * into g from public.ai_generation_requests where id=r.generation_id;
 if a.mode<>'PUBLISH' or r.status<>'COMPLETE' or g.operation is distinct from 'ai_opportunity_generation' or g.status is distinct from 'SUCCEEDED' or g.provider is distinct from 'openai' or g.request_key is distinct from 'ai-opportunity:'||r.input_hash or a.plan_hash is distinct from e.plan_hash or a.plan->'provenance'->>'responseId' is distinct from g.response_id then return jsonb_build_object('allowed',false,'reason','AI_OPPORTUNITY_SOURCE_UNPROVED');end if;
 if p_destination not in('free','vip_crypto','vip_forex_gold') or (p_destination='free' and not a.free_sampled) or (p_destination<>'free' and p_destination is distinct from case a.plan->>'market' when 'crypto' then 'vip_crypto' when 'forex' then 'vip_forex_gold' end) or e.event_type in('ARMED','DATA_GAP') then return jsonb_build_object('allowed',false,'reason','AI_OPPORTUNITY_DESTINATION_INVALID');end if;
 if e.event_type in('WATCH','ACTIVE') then
  select * into p from public.ai_opportunity_program where id=1;
  if p.mode<>'PUBLISH' or p.version<>a.policy_version or p.valid_until<=t or (a.plan->>'expiresAt')::timestamptz<=t or a.status is distinct from e.event_type or (e.event_type='ACTIVE' and t>=(a.state->>'confirmedAt')::timestamptz+interval '90 seconds') then return jsonb_build_object('allowed',false,'reason','AI_OPPORTUNITY_ENTRY_SUPERSEDED_OR_EXPIRED');end if;
 else
  parent_type:=case when e.event_type in('INVALIDATED','EXPIRED') and a.state->>'entryPrice' is null then 'WATCH' else 'ACTIVE' end;
  if not exists(select 1 from public.ai_opportunity_events parent join public.canonical_lifecycle_events ce on ce.event_key='ai-opportunity:'||parent.id join public.signal_publication_work work on work.entity_id=ce.id and work.event_type='AI_OPPORTUNITY' join public.canonical_telegram_delivery_parts part on part.publication_work_id=work.id where parent.opportunity_id=a.id and parent.event_type=parent_type and work.destination=p_destination and part.state='DELIVERED' and part.telegram_message_id is not null) then return jsonb_build_object('allowed',false,'reason','AI_OPPORTUNITY_PARENT_UNDELIVERED');end if;
 end if;
 return jsonb_build_object('allowed',true,'plan',a.plan,'event',e.event,'state',e.state,'current_status',a.status,'free_sampled',a.free_sampled);
end$$;

create function public.publish_ai_opportunity_events(p_opportunity_id uuid)
returns integer language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare a public.ai_opportunity_plans;e public.ai_opportunity_events;body jsonb;canonical_id uuid;destination text;destinations text[];n integer:=0;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from public.ai_opportunity_plans where id=p_opportunity_id;
 if not found or a.mode<>'PUBLISH' then return 0;end if;
 destinations:=array[case a.plan->>'market' when 'crypto' then 'vip_crypto' else 'vip_forex_gold' end];
 if a.free_sampled then destinations:=array_append(destinations,'free');end if;
 for e in select * from public.ai_opportunity_events where opportunity_id=a.id and event_type not in('ARMED','DATA_GAP') order by occurred_at,case event_type when 'WATCH' then 0 when 'ACTIVE' then 1 when 'TP1' then 2 else 3 end loop
  body:=jsonb_build_object('source','AI_ORIGIN','opportunity_id',a.id,'plan_hash',a.plan_hash,'event_id',e.id,'market',a.plan->>'market','symbol',a.plan->>'symbol','event_type',e.event_type);
  insert into public.canonical_lifecycle_events(event_key,event_type,event_version,occurred_at,payload,content_hash)values('ai-opportunity:'||e.id,'AI_OPPORTUNITY',1,e.occurred_at,body,md5(body::text))on conflict(event_key,event_version)do nothing;
  select id into canonical_id from public.canonical_lifecycle_events where event_key='ai-opportunity:'||e.id and event_version=1;
  foreach destination in array destinations loop
   insert into public.signal_publication_work(entity_type,entity_id,event_type,event_version,destination,event_key,status)values('lifecycle_event',canonical_id,'AI_OPPORTUNITY',1,destination,'ai-opportunity:'||e.id||':'||destination,'pending')on conflict do nothing;
   if found then n:=n+1;end if;
  end loop;
 end loop;return n;
end$$;

alter function hashibot_private.telegram_event_content_categories(text,jsonb) rename to telegram_event_content_categories_before_ai_opportunities;
create function hashibot_private.telegram_event_content_categories(p_event text,p_payload jsonb)
returns text[] language plpgsql immutable set search_path=pg_catalog,public,pg_temp as $$
begin
 if p_event='AI_OPPORTUNITY' then return case p_payload->>'event_type'
  when 'WATCH' then array['conditional_setups'] when 'ACTIVE' then array['new_signals'] when 'TP1' then array['tp1'] when 'TP2' then array['tp2'] when 'SL' then array['stop_loss'] when 'BREAK_EVEN' then array['break_even'] when 'TIMEOUT' then array['management_updates'] when 'INVALIDATED' then array['cancellation'] when 'EXPIRED' then array['expiry'] else null end;end if;
 return hashibot_private.telegram_event_content_categories_before_ai_opportunities(p_event,p_payload);
end$$;
alter function hashibot_private.telegram_work_content_policy(public.signal_publication_work,boolean) rename to telegram_work_content_policy_before_ai_opportunities;
create function hashibot_private.telegram_work_content_policy(w public.signal_publication_work,p_prove_source boolean default false)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare result jsonb;e public.canonical_lifecycle_events;truth jsonb;
begin
 result:=hashibot_private.telegram_work_content_policy_before_ai_opportunities(w,p_prove_source);
 if result->>'allowed' is distinct from 'true' or not p_prove_source then return result;end if;
 if w.event_type<>'AI_OPPORTUNITY' then
  select * into e from public.canonical_lifecycle_events where id=w.entity_id and event_type=w.event_type and event_version=w.event_version;
  truth:=public.ai_hybrid_strategy_publication_allowed(w.event_type,coalesce(e.payload,'{}'),w.destination);
  if truth->>'allowed' is distinct from 'true' then return truth;end if;
  return result;
 end if;
 select * into e from public.canonical_lifecycle_events where id=w.entity_id and event_type='AI_OPPORTUNITY' and event_version=w.event_version;
 truth:=public.ai_opportunity_publication_truth(e.payload->>'event_id',w.destination);
 if truth->>'allowed' is distinct from 'true' or e.payload->>'opportunity_id' is distinct from truth->'plan'->>'id' or e.payload->>'plan_hash' is distinct from truth->'plan'->'provenance'->>'planHash' or e.payload->>'event_type' is distinct from truth->'event'->>'type' then return jsonb_build_object('allowed',false,'reason',coalesce(truth->>'reason','AI_OPPORTUNITY_SOURCE_INVALID'));end if;
 return result;
end$$;
revoke all on function public.ai_opportunity_publication_truth(text,text),public.publish_ai_opportunity_events(uuid),hashibot_private.telegram_event_content_categories(text,jsonb),hashibot_private.telegram_event_content_categories_before_ai_opportunities(text,jsonb),hashibot_private.telegram_work_content_policy(public.signal_publication_work,boolean),hashibot_private.telegram_work_content_policy_before_ai_opportunities(public.signal_publication_work,boolean) from public,anon,authenticated;
grant execute on function public.ai_opportunity_publication_truth(text,text),public.publish_ai_opportunity_events(uuid) to service_role;

create function public.ai_hybrid_strategy_publication_allowed(p_event_type text,p_payload jsonb,p_destination text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare program public.ai_opportunity_program;policy public.scanner_ai_review_policy;life jsonb:=p_payload->'lifecycle';payload_value jsonb:=p_payload;setup_id text;required boolean;t timestamptz:=clock_timestamp();
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into program from public.ai_opportunity_program where id=1;select * into policy from public.scanner_ai_review_policy where id=1;
 required:=coalesce(program.mode<>'OFF',false) or coalesce(policy.mode='REVIEW',false);
 if not required or p_destination not in('free','vip_crypto','vip_forex_gold') then return jsonb_build_object('allowed',true);end if;
 if p_event_type in('SIGNAL_QUALIFIED','SIGNAL_ACTIVATED') then return jsonb_build_object('allowed',false,'reason','AI_HYBRID_CANONICAL_REVIEW_REQUIRED');end if;
 if p_event_type='VIP_FREE_SAMPLE' and p_payload->>'kind'='PREVIEW' then
  if coalesce(p_payload->>'reference','')!~'^[a-f0-9-]{12}$' then return jsonb_build_object('allowed',false,'reason','AI_HYBRID_FREE_SOURCE_REQUIRED');end if;
  select payload into payload_value from public.canonical_lifecycle_events where event_type='VIP_CONDITIONAL' and id::text like (p_payload->>'reference')||'%' and payload->'lifecycle'->>'signal_status'='CONFIRMED' limit 1;
  if payload_value is null then return jsonb_build_object('allowed',false,'reason','AI_HYBRID_FREE_SOURCE_REQUIRED');end if;life:=payload_value->'lifecycle';
 elsif p_event_type<>'VIP_CONDITIONAL' or coalesce(life->>'signal_status','') not in('CONDITIONAL','CONFIRMED') then return jsonb_build_object('allowed',true);end if;
 if policy.mode<>'REVIEW' or policy.approved_by is null or policy.valid_until<=t then return jsonb_build_object('allowed',false,'reason','AI_HYBRID_REVIEW_INACTIVE');end if;
 setup_id:=coalesce(life->>'parent_conditional_id',life->>'conditional_id',payload_value->>'setup_id');
 if not exists(select 1 from public.scanner_ai_reviews r join public.ai_generation_requests g on g.id=r.generation_id cross join lateral jsonb_array_elements(r.input_snapshot->'candidates')c
  where r.status='REVIEW_SELECTED' and r.mode='REVIEW' and r.pipeline_mode='PUBLISH' and r.policy_version=policy.version and r.expires_at>t and setup_id=any(r.selected_winners)
   and g.status='SUCCEEDED' and g.provider='openai' and g.operation='scanner_candidate_review' and g.request_key='scanner-review:'||r.batch_key
   and c->>'id'=setup_id and c->>'channel'=payload_value->>'channel' and c->>'symbol'=life->>'symbol' and c->>'direction'=life->>'direction'
   and c->'context'->>'strategyId'=life->>'strategy_id' and (c->'context'->>'entry')::numeric=coalesce((life->>'entry_price')::numeric,(life->>'projected_entry')::numeric)
   and (c->'context'->>'stop')::numeric=(life->>'sl')::numeric and (c->'context'->>'target')::numeric is not distinct from (life->>'tp1')::numeric
 ) then return jsonb_build_object('allowed',false,'reason','AI_HYBRID_CURRENT_APPROVAL_REQUIRED');end if;
 return jsonb_build_object('allowed',true);
end$$;
revoke all on function public.ai_hybrid_strategy_publication_allowed(text,jsonb,text) from public,anon,authenticated;
grant execute on function public.ai_hybrid_strategy_publication_allowed(text,jsonb,text) to service_role;

-- REVIEW means explicit approve/hold, and an unavailable review grants no new entry.
alter table public.scanner_ai_review_policy drop constraint scanner_ai_review_policy_mode_check;
alter table public.scanner_ai_review_policy add constraint scanner_ai_review_policy_mode_check check(mode in('OFF','SHADOW','RERANK','REVIEW'));
alter table public.scanner_ai_reviews drop constraint scanner_ai_reviews_mode_check;
alter table public.scanner_ai_reviews add constraint scanner_ai_reviews_mode_check check(mode in('SHADOW','RERANK','REVIEW'));
alter table public.scanner_ai_reviews drop constraint scanner_ai_reviews_status_check;
alter table public.scanner_ai_reviews add constraint scanner_ai_reviews_status_check check(status in('PENDING','SHADOW','RERANK_SELECTED','REVIEW_SELECTED','FALLBACK'));
create or replace function public.save_scanner_ai_review_policy(p_actor uuid,p_expected_version integer,p_mode text,p_max_candidates integer,p_max_rank_shift integer,p_daily_review_limit integer,p_min_interval_seconds integer,p_timeout_ms integer,p_max_output_tokens integer,p_valid_until timestamptz)
returns public.scanner_ai_review_policy language plpgsql security definer set search_path=public as $$
declare p scanner_ai_review_policy; t timestamptz:=clock_timestamp(); begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'ADMIN_AUTHORIZATION_REQUIRED'; end if;
 select * into p from scanner_ai_review_policy where id=1 for update;
 if not found or p_expected_version is distinct from p.version then raise exception 'SCANNER_AI_POLICY_CHANGED_RELOAD_REQUIRED'; end if;
 if p_mode is null or p_mode not in('OFF','SHADOW','RERANK','REVIEW') or p_max_candidates is null or p_max_candidates not between 1 and 20 or p_max_rank_shift is null or p_max_rank_shift not between 0 and 5 or p_daily_review_limit is null or p_daily_review_limit not between 1 and 96 or p_min_interval_seconds is null or p_min_interval_seconds not between 300 and 86400 or p_timeout_ms is null or p_timeout_ms not between 1000 and 15000 or p_max_output_tokens is null or p_max_output_tokens not between 512 and 4096 then raise exception 'SCANNER_AI_POLICY_INVALID'; end if;
 if p_mode<>'OFF' and (p_valid_until is null or p_valid_until<=t or p_valid_until>t+interval '30 days') then raise exception 'SCANNER_AI_POLICY_EXPIRY_REQUIRED'; end if;
 update scanner_ai_review_policy set version=version+1,mode=p_mode,max_candidates=p_max_candidates,max_rank_shift=p_max_rank_shift,
  daily_review_limit=p_daily_review_limit,min_interval_seconds=p_min_interval_seconds,timeout_ms=p_timeout_ms,max_output_tokens=p_max_output_tokens,
  approved_at=case when p_mode='OFF' then null else t end,approved_by=case when p_mode='OFF' then null else p_actor end,
  valid_until=case when p_mode='OFF' then null else p_valid_until end,updated_at=t where id=1 returning * into p;
 insert into phase_o_audit(actor_id,event_type,entity_type,entity_id,safe_metadata)values(p_actor,'SCANNER_AI_POLICY_SAVED','SCANNER_AI_POLICY','1',to_jsonb(p)||jsonb_build_object('scope','VIP_SIGNAL_SELECTION','execution_authority',false,'performance_improvement_established',false));
 return p;
end $$;
create or replace function public.finish_scanner_ai_review(p_review_id uuid,p_claim_token uuid,p_generation_id uuid,p_output jsonb,p_proposed_order text[],p_proposed_winners text[],p_provenance jsonb,p_safe_reason text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare p scanner_ai_review_policy; r scanner_ai_reviews; g ai_generation_requests; t timestamptz; reason text:=p_safe_reason; applied boolean:=false; proof jsonb; approved text[]; effective_order text[];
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
  if r.mode='REVIEW' then
   if jsonb_typeof(p_output->'approvals') is distinct from 'array' or jsonb_array_length(p_output->'approvals')<>cardinality(r.baseline_order) or exists(select 1 from jsonb_array_elements(p_output->'approvals')a where not(a->>'candidateId'=any(r.baseline_order)) or a->>'decision' is null or a->>'decision' not in('APPROVE','HOLD') or not(coalesce(a->'reason'->'sourceIds','[]') ? ('candidate:'||(a->>'candidateId')))) or (select count(distinct a->>'candidateId')from jsonb_array_elements(p_output->'approvals')a)<>cardinality(r.baseline_order) then raise exception 'SCANNER_AI_APPROVALS_REQUIRED';end if;
   approved:=array(select a->>'candidateId' from jsonb_array_elements(p_output->'approvals')a where a->>'decision'='APPROVE');
   effective_order:=array(select id from unnest(p_proposed_order)id where id=any(approved));
  else effective_order:=p_proposed_order;end if;
  if jsonb_typeof(p_output->'ranking') is distinct from 'array' or p_proposed_order is distinct from array(select value->>'candidateId' from jsonb_array_elements(p_output->'ranking')) or p_proposed_winners is distinct from scanner_ai_selected_candidates(r.input_snapshot->'candidates',effective_order) then raise exception 'SCANNER_AI_SELECTION_RECEIPT_INVALID'; end if;
  if r.expires_at<=t then reason:='SCANNER_AI_EVIDENCE_EXPIRED';
  elsif p.mode='OFF' or p.version<>r.policy_version or p.approved_at is null or p.approved_by is null or p.valid_until<=t then reason:='SCANNER_AI_POLICY_CHANGED';
  else applied:=p.mode=r.mode and p.mode in('RERANK','REVIEW'); end if;
 end if;
 update scanner_ai_reviews set status=case when reason is not null then 'FALLBACK' when applied and r.mode='REVIEW' then 'REVIEW_SELECTED' when applied then 'RERANK_SELECTED' else 'SHADOW' end,
  output=case when p_safe_reason is null then p_output else null end,
  proposed_order=case when p_safe_reason is null then p_proposed_order else null end,proposed_winners=case when p_safe_reason is null then p_proposed_winners else null end,
  selected_order=case when applied then effective_order when r.mode='REVIEW' then '{}'::text[] else baseline_order end,selected_winners=case when applied then p_proposed_winners when r.mode='REVIEW' then '{}'::text[] else baseline_winners end,
  generation_id=p_generation_id,provenance=proof,safe_reason=reason,finished_at=t where id=r.id returning * into r;
 return to_jsonb(r)-'claim_token'-'input_snapshot';
end $$;
