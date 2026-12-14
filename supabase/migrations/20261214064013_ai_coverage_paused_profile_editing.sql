-- Broader bounded discovery and one owner-edited catalog shared by every account.
-- This migration does not enable a scanner, source, account or paid request.
alter table public.ai_opportunity_program
 drop constraint ai_opportunity_program_max_symbols_per_pass_check,
 drop constraint ai_opportunity_program_max_plans_per_run_check,
 drop constraint ai_opportunity_program_daily_generation_limit_check,
 add constraint ai_opportunity_program_max_symbols_per_pass_check check(max_symbols_per_pass between 1 and 16),
 add constraint ai_opportunity_program_max_plans_per_run_check check(max_plans_per_run between 1 and 6),
 add constraint ai_opportunity_program_daily_generation_limit_check check(daily_generation_limit between 1 and 192),
 alter column max_symbols_per_pass set default 16,
 alter column max_plans_per_run set default 4,
 alter column daily_generation_limit set default 96,
 alter column frames set default array['15m'],
 alter column min_interval_seconds set default 900;
-- Preserve a running source's approved controls. The new defaults apply to the
-- paused installation; an existing active source needs its normal owner save.
update public.ai_opportunity_program set version=version+1,max_symbols_per_pass=16,max_plans_per_run=4,daily_generation_limit=96,frames=array['15m'],min_interval_seconds=900,updated_at=clock_timestamp()
 where mode='OFF';
-- Keep historical symbols addressable for their original lifecycle. Only their
-- eligibility for new discovery changes; no plan or position is rewritten.
update public.ai_opportunity_roster set enabled=symbol=any(array['XAUUSD','EURUSD','GBPUSD','USDJPY','AUDUSD','USDCAD']) where market='forex' and exists(select 1 from public.ai_opportunity_program where id=1 and mode='OFF');
update public.ai_standard_consumer_catalog set decision_policy=jsonb_set(decision_policy,'{defaultDecision}','null'::jsonb) where id=1;
-- Release-only wording normalization: editable limits are unchanged and the
-- initial revision remains one. Owner style changes below always revise all ten.
update public.ai_standard_consumer_catalog c set profiles=(select jsonb_agg(p||jsonb_build_object('purpose',('{"EVALUATION_CRYPTO":"Conditional opportunities compatible with evaluation execution. The account brain independently controls official phase terms, remaining target, trading days and loss limits.","EVALUATION_FOREX":"Conditional opportunities compatible with evaluation execution. Respect observed market conditions; the account brain independently enforces purchased rules, phase progress and loss limits.","FUNDED_CRYPTO":"Conditional opportunities with explicit profit-taking and protection. The account brain owns cycle preservation, available risk and its harvest stop; no trade is required to complete a cycle.","FUNDED_FOREX":"Conditional opportunities with explicit profit-taking and protection. The account brain owns purchased restrictions, cycle preservation and its harvest stop.","INSTANT_CRYPTO":"Conditional opportunities compatible with the actual instant account. Preserve optionality when evidence is weak; the account brain independently enforces the current loss cushion and harvest objective.","INSTANT_FOREX":"Conditional opportunities compatible with the actual instant account. The account brain enforces purchased restrictions, the current loss cushion and harvest objective.","PERSONAL_CRYPTO":"Conditional opportunities with explicit invalidation and a bounded holding period. Preserve useful continuation when structure supports it; the account brain determines affordable size and total exposure.","PERSONAL_FOREX":"Conditional opportunities with explicit invalidation and a bounded holding period. Use observed market structure; the account brain independently enforces account capital, provider support and exposure.","SIGNAL_CRYPTO":"Subscriber-ready conditional opportunities with clear confirmation, invalidation, holding limit and original lifecycle updates. Eligible evidence-grounded plans and empty results are both valid.","SIGNAL_FOREX":"Subscriber-ready conditional opportunities with clear confirmation, invalidation, holding limit and relevant observed session/news context. Posting schedules never require a setup."}'::jsonb)->>(p->>'id'))order by p->>'id')from jsonb_array_elements(c.profiles)p)where c.id=1;

create table public.ai_consumer_profile_history(
 revision integer primary key check(revision>1),previous_revision integer not null check(previous_revision=revision-1),
 profile_id text not null,actor_id uuid not null references auth.users(id),
 previous_values jsonb not null check(jsonb_typeof(previous_values)='object' and octet_length(previous_values::text)<=2048),
 new_values jsonb not null check(jsonb_typeof(new_values)='object' and octet_length(new_values::text)<=2048),
 created_at timestamptz not null default clock_timestamp()
);
alter table public.ai_consumer_profile_history enable row level security;
revoke all on public.ai_consumer_profile_history from public,anon,authenticated,service_role;
grant select on public.ai_consumer_profile_history to service_role;
create function hashibot_private.ai_profile_history_immutable() returns trigger
language plpgsql set search_path=pg_catalog,public,pg_temp as $$begin raise exception 'AI_PROFILE_HISTORY_IMMUTABLE';end$$;
create trigger ai_profile_history_immutable before update or delete on public.ai_consumer_profile_history for each row execute function hashibot_private.ai_profile_history_immutable();

-- A holding ceiling shorter than the evidence frame cannot hold even one bar.
create function hashibot_private.ai_standard_profile_frame(p_profile_id text,p_frame text,p_scalp boolean,p_intraday boolean) returns boolean
language sql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
 select coalesce(exists(select 1 from jsonb_array_elements_text(p->'allowedTracks')track
  where ((track='SCALP' and p_scalp and p_frame in('5m','15m'))or(track='INTRADAY' and p_intraday and p_frame in('15m','1h')))
   and (p->'maximumHoldingSeconds'->>track)::integer>=case p_frame when '5m' then 300 when '15m' then 900 when '1h' then 3600 end),false)
 from(select hashibot_private.ai_standard_profile(p_profile_id)p)x
$$;

create function hashibot_private.ai_rotating_plan_matches(p_input jsonb,p_plan jsonb) returns boolean
language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
declare markers jsonb;marker jsonb;o jsonb;facts jsonb;direction text;last_close numeric;mean20 numeric;mean50 numeric;t timestamptz:=clock_timestamp();begin
 select coalesce(jsonb_agg(e),'[]'::jsonb)into markers from jsonb_array_elements(p_input->'evidence')e where e->>'kind'='AI_TREND_CANDIDATE' and e->>'symbol'=p_plan->>'symbol';
 if jsonb_array_length(markers)=0 then return true;end if;
 if jsonb_array_length(markers)<>1 then return false;end if;
 marker:=markers->0;facts:=marker->'facts';direction:=facts->>'direction';
 select value into o from jsonb_array_elements(p_input->'observations')where value->>'id'=p_plan#>>'{source,observationId}';
 if o is null or marker->>'source' is distinct from 'HASHIBOT_OBSERVED_TREND_SCREEN' or marker->>'id' is distinct from 'trend-candidate:'||(o->>'id')
  or marker->>'symbol' is distinct from o->>'symbol' or facts->>'role' is distinct from 'ROTATING_TREND' or facts->>'observationId' is distinct from o->>'id'
  or direction is null or direction not in('buy','sell') or direction is distinct from p_plan->>'side'
  or (marker->>'observedAt')::timestamptz is null or (marker->>'observedAt')::timestamptz>t or(marker->>'expiresAt')::timestamptz is null or(marker->>'expiresAt')::timestamptz<=t
  or jsonb_typeof(facts->'quoteVolume24h') is distinct from 'number' or(facts->>'quoteVolume24h')::numeric<=0
  or jsonb_typeof(facts->'efficiency') is distinct from 'number' or(facts->>'efficiency')::numeric not between 0 and 1
  or jsonb_typeof(facts->'screeningRank') is distinct from 'number' or(facts->>'screeningRank')::numeric<1 or(facts->>'screeningRank')::numeric<>trunc((facts->>'screeningRank')::numeric)
  or exists(select 1 from unnest(array['lastClose','mean20','mean50'])k where jsonb_typeof(o->'facts'->k) is distinct from 'number') then return false;end if;
 last_close:=(o#>>'{facts,lastClose}')::numeric;mean20:=(o#>>'{facts,mean20}')::numeric;mean50:=(o#>>'{facts,mean50}')::numeric;
 return(case direction when 'buy' then o#>>'{facts,meanAlignment}'='UPWARD_ALIGNMENT' and last_close>mean20 and mean20>mean50
  else o#>>'{facts,meanAlignment}'='DOWNWARD_ALIGNMENT' and last_close<mean20 and mean20<mean50 end)is true;
exception when invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow then return false;
end$$;

do $patch$ declare definition text;target text;begin
 definition:=pg_get_functiondef('public.ai_consumer_profile_demand(boolean)'::regprocedure);
 target:='exists(select 1 from jsonb_array_elements_text(p->''allowedTracks'')track where (track=''SCALP'' and g.scalp_enabled and g.frames&&array[''5m'',''15m'']) or (track=''INTRADAY'' and g.intraday_enabled and g.frames&&array[''15m'',''1h'']))';
 if position(target in definition)=0 then raise exception 'AI_PROFILE_SHADOW_FRAME_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'exists(select 1 from unnest(g.frames)frame where hashibot_private.ai_standard_profile_frame(p->>''id'',frame,g.scalp_enabled,g.intraday_enabled))');
 target:='exists(select 1 from jsonb_array_elements_text(p.profile->''allowedTracks'')track where (track=''SCALP'' and g.scalp_enabled and g.frames&&array[''5m'',''15m'']) or (track=''INTRADAY'' and g.intraday_enabled and g.frames&&array[''15m'',''1h'']))';
 if position(target in definition)=0 then raise exception 'AI_PROFILE_DEMAND_FRAME_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'exists(select 1 from unnest(g.frames)frame where hashibot_private.ai_standard_profile_frame(x.profile_id,frame,g.scalp_enabled,g.intraday_enabled))');execute definition;

 definition:=pg_get_functiondef('public.begin_ai_opportunity_generation(text,text,jsonb,text,integer,text)'::regprocedure);
 target:='exists(select 1 from jsonb_array_elements_text(p->''allowedTracks'')track where(track=''SCALP'' and g.scalp_enabled and o->>''frame'' in(''5m'',''15m''))or(track=''INTRADAY'' and g.intraday_enabled and o->>''frame'' in(''15m'',''1h'')))';
 if position(target in definition)=0 then raise exception 'AI_PROFILE_SCOPE_FRAME_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'hashibot_private.ai_standard_profile_frame(p->>''id'',o->>''frame'',g.scalp_enabled,g.intraday_enabled)');
 target:='exists(select 1 from jsonb_array_elements_text(profile->''allowedTracks'')track
    where (track=''SCALP'' and g.scalp_enabled and o->>''frame'' in(''5m'',''15m''))or(track=''INTRADAY'' and g.intraday_enabled and o->>''frame'' in(''15m'',''1h'')))';
 if position(target in definition)=0 then raise exception 'AI_PROFILE_OBSERVATION_FRAME_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'hashibot_private.ai_standard_profile_frame(profile->>''id'',o->>''frame'',g.scalp_enabled,g.intraday_enabled)');
 target:='d:=public.ai_consumer_profile_demand(g.mode=''SHADOW'');';
 if position(target in definition)=0 then raise exception 'AI_COVERAGE_PLAN_BOUND_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'if p_input->''maxPlans'' is distinct from to_jsonb(g.max_plans_per_run) then raise exception ''AI_OPPORTUNITY_PLAN_LIMIT_INVALID'';end if; '||target);execute definition;

 definition:=pg_get_functiondef('public.ai_unreviewed_opportunity_observations(jsonb)'::regprocedure);
 target:='jsonb_array_length(p_observations)>12';
 if position(target in definition)=0 then raise exception 'AI_COVERAGE_OBSERVATION_BOUND_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'jsonb_array_length(p_observations)>16');execute definition;

 definition:=pg_get_functiondef('public.finish_ai_opportunity_generation(uuid,uuid,uuid,jsonb,jsonb,text)'::regprocedure);
 target:='if jsonb_typeof(o#>''{facts,atr14}'') is distinct from ''number''';
 if position(target in definition)=0 then raise exception 'AI_ROTATING_DIRECTION_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'if hashibot_private.ai_rotating_plan_matches(r.input,p) is distinct from true then reason:=''AI_OPPORTUNITY_ROTATING_TREND_REQUIRED'';exit;end if; '||target);execute definition;

 -- The normal authorization evidence hash now covers the actual shared catalog.
 -- A profile edit therefore invalidates a previously loaded admission snapshot.
 definition:=pg_get_functiondef('public.load_ai_execution_authorization_input(uuid,uuid,uuid)'::regprocedure);
 target:='return result||jsonb_build_object(''evidence_hash''';
 if position(target in definition)=0 then raise exception 'AI_PROFILE_ACCOUNT_EVIDENCE_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'result:=result||jsonb_build_object(''consumer_profile_catalog'',(select jsonb_build_object(''revision'',saved_catalog.revision,''profiles'',saved_catalog.profiles) from public.ai_standard_consumer_catalog saved_catalog where saved_catalog.id=1)); '||target);execute definition;
end $patch$;

-- A pass collected before pause must not claim a paid review after an edit.
-- The catalog share lock lasts through the claim; the editor's update lock then
-- sees the pending claim, or this caller sees the newer revision and is held.
alter function public.begin_scanner_ai_review(text,uuid,text,integer,jsonb) rename to begin_scanner_ai_review_before_profile_editing;
create function public.begin_scanner_ai_review(p_batch_key text,p_scanner_run_id uuid,p_pipeline_mode text,p_policy_version integer,p_input jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare c public.ai_standard_consumer_catalog;expected jsonb;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into c from public.ai_standard_consumer_catalog where id=1 for share;
 if c.id is null or jsonb_typeof(p_input->'candidates') is distinct from 'array' or jsonb_typeof(p_input->'consumerProfiles') is distinct from 'array' then raise exception 'SCANNER_AI_CONSUMER_PROFILE_REQUIRED';end if;
 select jsonb_agg(p order by p->>'id')into expected from jsonb_array_elements(c.profiles)p where exists(select 1 from jsonb_array_elements(p_input->'candidates')candidate
  where p->>'id'=case candidate->>'channel' when 'vip_crypto' then 'SIGNAL_CRYPTO' when 'vip_forex_gold' then 'SIGNAL_FOREX' end);
 if expected is null or p_input->'consumerProfiles' is distinct from expected or exists(select 1 from jsonb_array_elements(p_input->'candidates')candidate
  where hashibot_private.ai_signal_profile_context_matches(candidate->'context',candidate->>'channel')is distinct from true)then raise exception 'SCANNER_AI_CONSUMER_PROFILE_CHANGED';end if;
 return public.begin_scanner_ai_review_before_profile_editing(p_batch_key,p_scanner_run_id,p_pipeline_mode,p_policy_version,p_input);
end$$;

-- Only counts and fixed reason codes leave this boundary. Existing positions and
-- protection/close commands are intentionally absent from new-entry blockers.
create function public.ai_consumer_profile_edit_state() returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare c public.ai_standard_consumer_catalog;blockers jsonb;t timestamptz:=clock_timestamp();begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into c from public.ai_standard_consumer_catalog where id=1;
 if not found then raise exception 'AI_CONSUMER_PROFILE_CATALOG_REQUIRED';end if;
 with ai_accounts as(select a.* from public.connected_execution_accounts a where a.policy_overrides?'ai_execution'),checks as(
  select 'AI_PROFILE_SOURCE_MUST_BE_OFF' code,case when(select mode from public.ai_opportunity_program where id=1)is distinct from 'OFF' then 1 else 0 end::bigint n
  union all select 'AI_PROFILE_SCANNER_MUST_BE_OFF',case when(select is_enabled from public.scanner_config where id=1)is distinct from false then 1 else 0 end
  union all select 'AI_PROFILE_ACTIVE_EXECUTION_ACCOUNTS',count(*)from ai_accounts a where a.enabled and a.execution_enabled and a.runtime_control in('START','RESUME') and a.policy_overrides#>>'{ai_execution,enabled}'='true'
  union all select 'AI_PROFILE_SOURCE_CLAIMS_PENDING',count(*)from public.ai_opportunity_runs where status='PENDING' and expires_at>t
  union all select 'AI_PROFILE_HYBRID_REVIEWS_PENDING',count(*)from public.scanner_ai_reviews where status='PENDING' and expires_at>t
  union all select 'AI_PROFILE_AUTHORIZATION_WORK_PENDING',count(*)from public.account_signal_authorization_jobs j join ai_accounts a on a.id=j.execution_account_id
   where j.state='PENDING' or j.dispatch_state in('CLAIMED','UNKNOWN') or(j.dispatch_state='PENDING' and exists(select 1 from public.execution_account_policy_decisions d where d.id=j.decision_id and d.decision in('ALLOW','REDUCE')))
  union all select 'AI_PROFILE_ENTRY_RESERVATIONS_PENDING',count(*)from public.ai_execution_reservations where state in('RESERVED','SUBMITTED','UNCERTAIN')
  union all select 'AI_PROFILE_MT5_ENTRIES_PENDING',count(*)from public.mt5_commands m where m.operation='OPEN_POSITION'
   and(lower(m.status)in('claimed','running','submitted','unknown','uncertain') or(lower(m.status)in('pending','queued','received')and(m.expires_at is null or m.expires_at>t)))
   and exists(select 1 from ai_accounts a where m.account_id::text=a.provider_account_identity or m.payload->>'execution_account_id'=a.id::text)
  union all select 'AI_PROFILE_CERTIFIED_ENTRY_CLAIMED',count(*)from public.certified_runtime_claims claim join public.ai_execution_reservations r on r.execution_plan_id=claim.execution_plan_id
   where claim.state='claimed' and r.state in('RESERVED','SUBMITTED','UNCERTAIN')
  union all select 'AI_PROFILE_CRYPTO_ENTRIES_PENDING',count(*)from public.crypto_account_execution_truth truth join ai_accounts a on a.id=truth.execution_account_id
   where truth.lifecycle_state in('ENTRY_SUBMITTED','SUBMISSION_UNCERTAIN','RECONCILING','PARTIALLY_FILLED')
  union all select 'AI_PROFILE_MT5_ENTRY_RECONCILIATION',count(*)from public.mt5_account_execution_truth truth join ai_accounts a on a.id=truth.execution_account_id
   where truth.lifecycle_state in('QUEUED','SUBMISSION_UNCERTAIN','RECONCILING','PARTIALLY_FILLED')
  union all select 'AI_PROFILE_NATIVE_ORDERS_PENDING',count(*)from public.execution_orders ord join ai_accounts a on a.customer_id=ord.customer_id and a.account_id::text=ord.account_id::text
   where lower(ord.status)in('pending','queued','planned','entry_submitted','submission_uncertain','partially_filled','unknown','uncertain')
  union all select 'AI_PROFILE_LEGACY_ENTRY_WORK_PENDING',count(*)from public.cell47_account_intents i join ai_accounts a on a.id=i.execution_account_id where i.state in('PENDING','CLAIMED','DISPATCHED','UNCERTAIN')
 )select coalesce(jsonb_agg(jsonb_build_object('code',code,'count',n)order by code),'[]'::jsonb)into blockers from checks where n>0;
 return jsonb_build_object('revision',c.revision,'catalog',c.profiles,'editable',jsonb_array_length(blockers)=0,'blockers',blockers);
end$$;

create function public.save_ai_consumer_profile(p_actor uuid,p_expected_revision integer,p_profile_id text,p_changes jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp set lock_timeout='5s' as $$
declare c public.ai_standard_consumer_catalog;old_profile jsonb;next_profile jsonb;holds jsonb;management text;track text;seconds numeric;tracks jsonb:='[]';readiness jsonb;before_values jsonb;after_values jsonb;next_revision integer;begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from public.profiles where id=p_actor and role='admin') then raise exception 'ADMIN_AUTHORIZATION_REQUIRED';end if;
 select * into c from public.ai_standard_consumer_catalog where id=1 for update;
 if c.id is null then raise exception 'AI_CONSUMER_PROFILE_CATALOG_REQUIRED';end if;
 if c.revision is distinct from p_expected_revision then raise exception 'AI_CONSUMER_PROFILE_CHANGED_RELOAD_REQUIRED';end if;
 if jsonb_array_length(c.profiles)<>10 or exists(select 1 from jsonb_array_elements(c.profiles)p where p->'revision' is distinct from to_jsonb(c.revision)) then raise exception 'AI_CONSUMER_PROFILE_CATALOG_INVALID';end if;
 select p into old_profile from jsonb_array_elements(c.profiles)p where p->>'id'=p_profile_id;
 if old_profile is null or jsonb_typeof(p_changes) is distinct from 'object' or p_changes='{}'::jsonb
  or exists(select 1 from jsonb_object_keys(p_changes)k where k not in('maximumHoldingSeconds','preferredManagement')) then raise exception 'AI_CONSUMER_PROFILE_CHANGES_INVALID';end if;
 holds:=case when p_changes?'maximumHoldingSeconds' then p_changes->'maximumHoldingSeconds' else old_profile->'maximumHoldingSeconds' end;
 management:=case when p_changes?'preferredManagement' then p_changes->>'preferredManagement' else old_profile->>'preferredManagement' end;
 if jsonb_typeof(holds) is distinct from 'object' or (select count(*)from jsonb_object_keys(holds))<>2 or not(holds?'SCALP' and holds?'INTRADAY')
  or management is null or management not in('FULL_TARGET','TP1_THEN_RUNNER') then raise exception 'AI_CONSUMER_PROFILE_CHANGES_INVALID';end if;
 foreach track in array array['SCALP','INTRADAY']loop
  if holds->track='null'::jsonb then continue;end if;
  if jsonb_typeof(holds->track) is distinct from 'number' then raise exception 'AI_CONSUMER_PROFILE_HOLDING_INVALID';end if;
  seconds:=(holds->>track)::numeric;
  if seconds<>trunc(seconds) or mod(seconds,300)<>0 or seconds<(case track when 'SCALP' then 300 else 900 end)or seconds>(case track when 'SCALP' then 14400 else 86400 end)then raise exception 'AI_CONSUMER_PROFILE_HOLDING_INVALID';end if;
  tracks:=tracks||to_jsonb(track);
 end loop;
 if jsonb_array_length(tracks)=0 then raise exception 'AI_CONSUMER_PROFILE_TRACK_REQUIRED';end if;
 -- Short transaction-wide table locks make the readiness result atomic with
 -- source/account enables and queued entry mutations. They do not cancel or
 -- modify existing management; another busy transaction yields a retry error.
 lock table public.ai_opportunity_program,public.scanner_config,public.connected_execution_accounts,
  public.ai_opportunity_runs,public.scanner_ai_reviews,public.account_signal_authorization_jobs,
  public.ai_execution_reservations,public.mt5_commands,public.certified_runtime_claims,
  public.crypto_account_execution_truth,public.mt5_account_execution_truth,public.execution_orders,public.cell47_account_intents in share mode;
 readiness:=public.ai_consumer_profile_edit_state();
 if readiness->>'editable' is distinct from 'true' then raise exception 'AI_PROFILE_EDIT_BLOCKED' using detail=(readiness->'blockers')::text;end if;
 before_values:=jsonb_build_object('maximumHoldingSeconds',old_profile->'maximumHoldingSeconds','preferredManagement',old_profile->'preferredManagement');
 after_values:=jsonb_build_object('maximumHoldingSeconds',holds,'preferredManagement',management);
 if before_values=after_values then return readiness||jsonb_build_object('state','UNCHANGED');end if;
 if c.revision=2147483647 then raise exception 'AI_CONSUMER_PROFILE_REVISION_EXHAUSTED';end if;
 next_revision:=c.revision+1;next_profile:=old_profile||after_values||jsonb_build_object('allowedTracks',tracks);
 update public.ai_standard_consumer_catalog set revision=next_revision,profiles=(select jsonb_agg((case when p->>'id'=p_profile_id then next_profile else p end)||jsonb_build_object('revision',next_revision)order by p->>'id')from jsonb_array_elements(c.profiles)p)where id=1;
 insert into public.ai_consumer_profile_history(revision,previous_revision,profile_id,actor_id,previous_values,new_values)values(next_revision,c.revision,p_profile_id,p_actor,before_values,after_values);
 insert into public.phase_o_audit(actor_id,event_type,entity_type,entity_id,safe_metadata)values(p_actor,'AI_CONSUMER_PROFILE_SAVED','AI_CONSUMER_PROFILE',p_profile_id,jsonb_build_object('previous_revision',c.revision,'revision',next_revision,'changes',after_values,'new_entries_enabled',false));
 return public.ai_consumer_profile_edit_state()||jsonb_build_object('state','SAVED');
exception when lock_not_available then raise exception 'AI_PROFILE_EDIT_BUSY_RETRY';end$$;

revoke all on function hashibot_private.ai_profile_history_immutable(),hashibot_private.ai_standard_profile_frame(text,text,boolean,boolean),hashibot_private.ai_rotating_plan_matches(jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.begin_scanner_ai_review_before_profile_editing(text,uuid,text,integer,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.begin_scanner_ai_review(text,uuid,text,integer,jsonb) from public,anon,authenticated;
grant execute on function public.begin_scanner_ai_review(text,uuid,text,integer,jsonb) to service_role;
revoke all on function public.ai_consumer_profile_edit_state(),public.save_ai_consumer_profile(uuid,integer,text,jsonb) from public,anon,authenticated;
grant execute on function public.ai_consumer_profile_edit_state(),public.save_ai_consumer_profile(uuid,integer,text,jsonb) to service_role;
