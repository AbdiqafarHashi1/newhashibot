begin;
-- Definitions only: no environment, budget, scanner, room, job or account is enabled.
create table hashibot_private.signal_runtime_settings(
 id boolean primary key default true check(id), revision integer not null check(revision>0),
 lane text not null check(lane in('OFF','SHADOW','PUBLISH')),
 source_mode text not null check(source_mode in('AI_ONLY','AI_PLUS_APPROVED')),
 markets text[] not null check(cardinality(markets) between 1 and 2 and markets<@array['crypto','forex']),
 crypto_symbol_budget integer not null check(crypto_symbol_budget between 1 and 15),
 updated_by uuid not null references auth.users(id),updated_at timestamptz not null default now()
);
alter table hashibot_private.signal_runtime_settings enable row level security;
revoke all on hashibot_private.signal_runtime_settings from public,anon,authenticated;
grant select on hashibot_private.signal_runtime_settings to service_role;
create function public.load_hashibot_signal_runtime_settings() returns jsonb
language plpgsql stable security definer set search_path='' as $$begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode='42501';end if;
 return (select to_jsonb(s)-'id'-'updated_by' from hashibot_private.signal_runtime_settings s where id);
end$$;
create function public.save_hashibot_signal_runtime_settings(p_actor uuid,p_expected_revision integer,p_settings jsonb,p_override_environment boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare current_settings hashibot_private.signal_runtime_settings; markets_value text[]; item record;
begin
 perform hashibot_private.assert_signal_admin(p_actor);
 if p_override_environment is distinct from true then raise exception 'SIGNAL_RUNTIME_EXPLICIT_OVERRIDE_REQUIRED';end if;
 if p_expected_revision is null or p_expected_revision<0 or jsonb_typeof(p_settings) is distinct from 'object' then raise exception 'SIGNAL_RUNTIME_SETTINGS_INVALID';end if;
 if (select count(*) from jsonb_object_keys(p_settings))<>4 or not (p_settings?&array['lane','source_mode','markets','crypto_symbol_budget'])
  or jsonb_typeof(p_settings->'lane') is distinct from 'string' or jsonb_typeof(p_settings->'source_mode') is distinct from 'string'
  or p_settings->>'lane' not in('OFF','SHADOW','PUBLISH') or p_settings->>'source_mode' not in('AI_ONLY','AI_PLUS_APPROVED')
  or jsonb_typeof(p_settings->'markets') is distinct from 'array' or jsonb_typeof(p_settings->'crypto_symbol_budget') is distinct from 'number'
  or p_settings->>'crypto_symbol_budget' !~ '^[0-9]{1,2}$' then raise exception 'SIGNAL_RUNTIME_SETTINGS_INVALID';end if;
 select array_agg(value) into markets_value from jsonb_array_elements_text(p_settings->'markets');
 if coalesce(cardinality(markets_value),0) not between 1 and 2 or not markets_value<@array['crypto','forex'] or array_position(markets_value,null) is not null
  or (select count(distinct m) from unnest(markets_value) m)<>cardinality(markets_value)
  or (p_settings->>'crypto_symbol_budget')::integer not between 1 and 15 then raise exception 'SIGNAL_RUNTIME_SETTINGS_INVALID';end if;
 perform pg_advisory_xact_lock(hashtext('HASHIBOT_SIGNAL_RUNTIME_SETTINGS'));
 select * into current_settings from hashibot_private.signal_runtime_settings where id for update;
 if coalesce(current_settings.revision,0)<>p_expected_revision then raise exception 'SIGNAL_RUNTIME_CHANGED_RELOAD_REQUIRED';end if;
 -- An AI-only selection cannot abandon already-published native/legacy reference lifecycles.
 -- Any new override must preserve the complete legacy/native lifecycle pass.
 -- Existing nonempty legacy state must finish before changing these controls.
 if true then
  for item in select state from public.vip_engine_state where id=1 union all select state from public.vip_native_signal_state where mode='PUBLISH' loop
   if exists(select 1 from jsonb_each(item.state) e where e.key in('positions','watches','pending','active','spotTrend','spotWatches','signalPending','conditionals')
    and e.value not in('null'::jsonb,'{}'::jsonb,'[]'::jsonb)) then raise exception 'LEGACY_SIGNAL_LIFECYCLES_MUST_FINISH';end if;
  end loop;
 end if;
 if p_settings->>'lane'<>'OFF' and (not exists(select 1 from public.ai_opportunity_program p where p.id=1
   and p.mode=p_settings->>'lane' and p.approved_at is not null and p.valid_until>now() and p.enabled_markets&&markets_value)) then
  raise exception 'CURRENT_MATCHING_AI_PROGRAM_REQUIRED';end if;
 if p_settings->>'lane'<>'OFF' and p_settings->>'source_mode'='AI_PLUS_APPROVED'
  and not exists(select 1 from public.scanner_ai_review_policy p where p.id=1 and p.mode='REVIEW' and p.approved_at is not null and p.valid_until>now()) then
  raise exception 'CURRENT_GPT_STRATEGY_APPROVAL_REQUIRED';end if;
 insert into hashibot_private.signal_runtime_settings(id,revision,lane,source_mode,markets,crypto_symbol_budget,updated_by)
  values(true,1,p_settings->>'lane',p_settings->>'source_mode',markets_value,(p_settings->>'crypto_symbol_budget')::integer,p_actor)
 on conflict(id) do update set revision=signal_runtime_settings.revision+1,lane=excluded.lane,source_mode=excluded.source_mode,
  markets=excluded.markets,crypto_symbol_budget=excluded.crypto_symbol_budget,updated_by=p_actor,updated_at=now();
 insert into public.telegram_hub_audit(actor_id,action,audience,details) values(p_actor,'SIGNAL_RUNTIME_SETTINGS_SAVED','ADMIN',public.load_hashibot_signal_runtime_settings());
 return jsonb_build_object('state','SAVED','runtime',public.load_hashibot_signal_runtime_settings());
end$$;
revoke all on function public.load_hashibot_signal_runtime_settings(),public.save_hashibot_signal_runtime_settings(uuid,integer,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.load_hashibot_signal_runtime_settings(),public.save_hashibot_signal_runtime_settings(uuid,integer,jsonb,boolean) to service_role;


-- Presence/configuration only. Never expose request headers, commands or tokens.
create function public.hashibot_signal_schedule_auth_status() returns jsonb
language plpgsql stable security definer set search_path='' as $$begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 return jsonb_build_object('token_present',exists(select 1 from public.scanner_config where id=1 and length(coalesce(cron_pg_token,''))>=16),
  'jobs',(select coalesce(jsonb_agg(jsonb_build_object('name',jobname,'uses_saved_token',position('cron_pg_token' in command)>0 and (position('x-hashibot-cron-token' in command)>0 or position('Authorization' in command)>0))),'[]'::jsonb)
    from cron.job where jobname in('hashibot_scheduled_market_scanner_5m','hashibot_conditional_watch_1m','hashibot_reporting_1m')));
end$$;
revoke all on function public.hashibot_signal_schedule_auth_status() from public,anon,authenticated;
grant execute on function public.hashibot_signal_schedule_auth_status() to service_role;

-- Wall-clock policy invalidation is not a candle observation. This precise
-- exception preserves the frozen market watermark and terminal watch history.
create function hashibot_private.signal_legacy_entries_paused(p_market text) returns boolean
language plpgsql security definer set search_path='' as $$declare r hashibot_private.signal_runtime_settings;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 perform pg_advisory_xact_lock_shared(hashtext('HASHIBOT_SIGNAL_RUNTIME_SETTINGS'));
 if not exists(select 1 from public.scanner_config where id=1 and is_enabled is true
  and case when p_market='crypto' then scan_crypto_enabled is not false else scan_forex_enabled is not false and signal_enable_forex is not false end)then return true;end if;
 select * into r from hashibot_private.signal_runtime_settings where id;
 return found and (r.lane='OFF' or r.source_mode='AI_ONLY' or not p_market=any(r.markets));
end$$;
revoke all on function hashibot_private.signal_legacy_entries_paused(text) from public,anon,authenticated;
grant usage on schema hashibot_private to service_role;
grant execute on function hashibot_private.signal_legacy_entries_paused(text) to service_role;
do $patch$ declare definition text; target text;begin
 definition:=pg_get_functiondef('public.commit_conditional_signal_setup(jsonb,integer,text)'::regprocedure);
 target:='if old.version=v then';
 if position(target in definition)=0 then raise exception 'SIGNAL_RUNTIME_CONDITIONAL_CAS_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,$replacement$
 if old.status in('WAITING','ARMED') and st in('ARMED','ACTIVE') and hashibot_private.signal_legacy_entries_paused(v_market) then return false;end if;
 if old.version=v then$replacement$);
 target:='if p_expected_version<>0 or v<>1';
 if position(target in definition)=0 then raise exception 'SIGNAL_RUNTIME_CONDITIONAL_ADMISSION_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,$replacement$
 if hashibot_private.signal_legacy_entries_paused(v_market) then return false;end if;
 if p_expected_version<>0 or v<>1$replacement$);
 target:='if not coalesce((old.status in(''WAITING'',''ARMED'') and st=old.status';
 if position(target in definition)=0 then raise exception 'SIGNAL_RUNTIME_CONDITIONAL_CHRONOLOGY_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,$replacement$
 if not coalesce((old.status in('WAITING','ARMED') and st='INVALIDATED'
  and p_state->>'result'='SIGNAL_RUNTIME_ENTRY_PAUSED; no paper entry.'
  and p_state->>'lastBar'=old.state->>'lastBar'
  and (p_state->>'observedAt')::timestamptz>=coalesce((old.state->>'observedAt')::timestamptz,old.created_at)
  and (p_state->>'observedAt')::timestamptz between clock_timestamp()-interval '30 seconds' and clock_timestamp()+interval '5 seconds'
  and hashibot_private.signal_legacy_entries_paused(v_market)) or (old.status in('WAITING','ARMED') and st=old.status$replacement$);
 execute definition;
end$patch$;

-- Fence stale in-flight source/watch requests at the actual database admission
-- boundary. A paid call already reserved before a pause may finish and settle;
-- its result cannot activate or publish a new entry while the pause remains.
create function hashibot_private.signal_ai_runtime_allows(p_mode text,p_markets text[]) returns boolean
language plpgsql security definer set search_path='' as $$declare r hashibot_private.signal_runtime_settings;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 perform pg_advisory_xact_lock_shared(hashtext('HASHIBOT_SIGNAL_RUNTIME_SETTINGS'));
 if not exists(select 1 from public.scanner_config where id=1 and is_enabled is true
  and (not 'crypto'=any(p_markets) or scan_crypto_enabled is not false)
  and (not 'forex'=any(p_markets) or scan_forex_enabled is not false and signal_enable_forex is not false))then return false;end if;
 select * into r from hashibot_private.signal_runtime_settings where id;
 if not found then return true;end if; -- Preserve explicit Edge authority until the first saved override.
 return coalesce(r.lane<>'OFF' and r.lane=p_mode and cardinality(p_markets)>0 and p_markets<@r.markets,false);
end$$;
revoke all on function hashibot_private.signal_ai_runtime_allows(text,text[]) from public,anon,authenticated;
grant execute on function hashibot_private.signal_ai_runtime_allows(text,text[]) to service_role;
do $patch$ declare definition text; target text;begin
 definition:=pg_get_functiondef('public.begin_ai_opportunity_generation(text,text,jsonb,text,integer,text)'::regprocedure);
 target:='perform 1 from hashibot_private.owner_guidance_head where id=1 for share;';
 if position(target in definition)=0 then raise exception 'SIGNAL_RUNTIME_AI_CLAIM_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,$replacement$
 if not hashibot_private.signal_ai_runtime_allows((select mode from public.ai_opportunity_program where id=1),
  array(select distinct case when o->>'channel'='vip_crypto' then 'crypto' else 'forex' end from jsonb_array_elements(p_input->'observations')o))then
  return jsonb_build_object('state','HELD','reason','SIGNAL_RUNTIME_NEW_ENTRY_PAUSED');end if;
 perform 1 from hashibot_private.owner_guidance_head where id=1 for share;$replacement$);
 execute definition;
 definition:=pg_get_functiondef('public.advance_ai_opportunity(uuid,text,integer,jsonb,jsonb)'::regprocedure);
 target:='if a.status=''ARMED'' and p_state->>''status''=''WATCH'' then';
 if position(target in definition)=0 then raise exception 'SIGNAL_RUNTIME_AI_TRANSITION_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,$replacement$
 if a.status<>'ACTIVE' and p_state->>'status' in('ARMED','ACTIVE') and not hashibot_private.signal_ai_runtime_allows(a.mode,array[a.plan->>'market'])then
  return jsonb_build_object('state','HELD','reason','SIGNAL_RUNTIME_NEW_ENTRY_PAUSED');end if;
 if a.status='ARMED' and p_state->>'status'='WATCH' then$replacement$);
 execute definition;
 definition:=pg_get_functiondef('public.project_ai_opportunity_for_execution(uuid,text)'::regprocedure);
 target:='if hashibot_private.ai_profile_binding_current(p) is distinct from true then';
 if position(target in definition)=0 then raise exception 'SIGNAL_RUNTIME_AI_PROJECTION_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,$replacement$
 if not hashibot_private.signal_ai_runtime_allows('PUBLISH',array[p->>'market'])then return 0;end if;
 if hashibot_private.ai_profile_binding_current(p) is distinct from true then$replacement$);
 execute definition;
 definition:=pg_get_functiondef('public.reserve_ai_generation(text,text,text,text,text,text,text,integer,integer,uuid,uuid)'::regprocedure);
 target:='select * into p from ai_generation_budget_policy where id=1 for update;';
 if position(target in definition)=0 then raise exception 'SIGNAL_RUNTIME_AI_RESERVATION_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,$replacement$
 if p_operation in('ai_opportunity_generation','scanner_candidate_review','opportunity_scout')then
  perform pg_advisory_xact_lock_shared(hashtext('HASHIBOT_SIGNAL_RUNTIME_SETTINGS'));
  if exists(select 1 from hashibot_private.signal_runtime_settings where id and (lane='OFF' or source_mode='AI_ONLY' and p_operation<>'ai_opportunity_generation'))then
   raise exception 'SIGNAL_RUNTIME_NEW_GENERATION_PAUSED';end if;
  if p_operation='ai_opportunity_generation' and not exists(select 1 from public.ai_opportunity_runs claim where 'ai-opportunity:'||claim.input_hash=p_request_key
   and hashibot_private.signal_ai_runtime_allows(claim.mode,array(select distinct case when o->>'channel'='vip_crypto' then 'crypto' else 'forex' end from jsonb_array_elements(claim.input->'observations')o)))then
   raise exception 'SIGNAL_RUNTIME_NEW_GENERATION_PAUSED';end if;
 end if;
 select * into p from ai_generation_budget_policy where id=1 for update;$replacement$);
 execute definition;
end$patch$;

-- Recheck saved controls at admission/dispatch, while preserving existing outcome
-- updates. A missing row retains the explicitly configured Edge authority.
alter function hashibot_private.telegram_work_content_policy(public.signal_publication_work,boolean) rename to telegram_work_content_policy_before_runtime_settings;
create function hashibot_private.telegram_work_content_policy(w public.signal_publication_work,p_prove_source boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare settings hashibot_private.signal_runtime_settings; e public.canonical_lifecycle_events; body jsonb:='{}'; new_entry boolean; market_value text;
begin
 select * into settings from hashibot_private.signal_runtime_settings where id;
 if found and w.destination in('free','vip','vip_crypto','vip_forex_gold') then
  select * into e from public.canonical_lifecycle_events c where c.event_type=w.event_type and c.event_version=w.event_version
   and (c.id=w.entity_id or c.event_key||':'||w.destination=w.event_key) limit 1;
  body:=coalesce(e.payload,'{}');
  new_entry:=w.event_type in('SIGNAL_QUALIFIED','SIGNAL_ACTIVATED')
   or w.event_type='AI_OPPORTUNITY' and body->>'event_type' in('WATCH','ACTIVE')
   or w.event_type='VIP_CONDITIONAL' and body#>>'{lifecycle,signal_status}' in('CONDITIONAL','CONFIRMED')
   or w.event_type='VIP_FREE_SAMPLE' and body->>'kind'='PREVIEW'
   or w.event_type='CONDITIONAL_SETUP' and body#>>'{state,status}' in('WAITING','ARMED','ACTIVE');
  if new_entry then
   if settings.lane<>'PUBLISH' then return jsonb_build_object('allowed',false,'reason','SIGNAL_RUNTIME_NEW_PUBLICATION_PAUSED');end if;
   if settings.source_mode='AI_ONLY' and w.event_type<>'AI_OPPORTUNITY' then return jsonb_build_object('allowed',false,'reason','SIGNAL_RUNTIME_AI_ONLY');end if;
   market_value:=coalesce(body->>'market',body->>'market_type',case when w.destination='vip_crypto' then 'crypto' when w.destination='vip_forex_gold' then 'forex'
    when coalesce(body->>'symbol',body#>>'{lifecycle,symbol}','') like '%USDT' then 'crypto' else 'forex' end);
   if not market_value=any(settings.markets) then return jsonb_build_object('allowed',false,'reason','SIGNAL_RUNTIME_MARKET_PAUSED');end if;
  end if;
 end if;
 return hashibot_private.telegram_work_content_policy_before_runtime_settings(w,p_prove_source);
end$$;
revoke all on function hashibot_private.telegram_work_content_policy(public.signal_publication_work,boolean),hashibot_private.telegram_work_content_policy_before_runtime_settings(public.signal_publication_work,boolean) from public,anon,authenticated;
commit;
