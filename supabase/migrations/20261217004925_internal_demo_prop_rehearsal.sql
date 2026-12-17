begin;

create or replace function hashibot_private.valid_requested_execution_preferences(p_provider text,p_preferences jsonb)
returns boolean language sql immutable set search_path=pg_catalog,public,pg_temp as $fn$
 select coalesce(
  jsonb_typeof(p_preferences)='object'
  and p_preferences ?& array['version','status','provider','mode','environment','stage','firm_preset']
  and p_preferences-array['version','status','provider','mode','environment','stage','firm_preset']='{}'::jsonb
  and p_preferences->>'version'='setup-request/v1'
  and p_preferences->>'status'='REQUESTED'
  and p_preferences->>'provider'=p_provider and p_provider in('MT5','BINANCE','BYBIT')
  and (p_preferences->>'environment'='live'
    or p_provider='BINANCE' and p_preferences->>'environment'='testnet'
    or p_provider in('MT5','BYBIT') and p_preferences->>'environment'='demo')
  and (
   p_preferences->>'mode'='PERSONAL' and p_preferences->'stage'='null'::jsonb and p_preferences->'firm_preset'='null'::jsonb
   or p_preferences->>'mode'='PROP' and (
    p_provider in('MT5','BYBIT') and p_preferences->>'environment'='demo' and p_preferences->>'firm_preset'=case p_provider when 'MT5' then 'HASHIBOT_DEMO_MT5_PROP' else 'HASHIBOT_DEMO_BYBIT_PROP' end and p_preferences->>'stage' in('CHALLENGE','VERIFICATION','FUNDED','INSTANT')
    or p_provider='MT5' and p_preferences->>'firm_preset' in('FTMO_TWO_STEP','FUNDEDNEXT_STELLAR_TWO_STEP','CFT_2STEP','BRIGHT_2STEP') and p_preferences->>'stage' in('CHALLENGE','VERIFICATION','FUNDED')
    or p_provider='MT5' and p_preferences->>'firm_preset' in('FTMO_INSTANT','FUNDEDNEXT_STELLAR_INSTANT') and p_preferences->>'stage'='INSTANT'
    or p_provider='BYBIT' and p_preferences->>'firm_preset' in('CFT_BYBIT_2STEP','HYRO_BYBIT_2STEP') and p_preferences->>'stage' in('CHALLENGE','VERIFICATION','FUNDED')
    or p_provider='BYBIT' and p_preferences->>'firm_preset'='HYRO_BYBIT_INSTANT_20261212' and p_preferences->>'stage'='INSTANT' and p_preferences->>'environment'='demo'
   )
  ),false)
$fn$;
revoke all on function hashibot_private.valid_requested_execution_preferences(text,jsonb) from public,anon,authenticated;
grant execute on function hashibot_private.valid_requested_execution_preferences(text,jsonb) to service_role;
grant usage on schema hashibot_private to service_role;

-- Every runtime consumer can distinguish owner rehearsal from provider evidence.
create function public.internal_demo_prop_ready(a public.connected_execution_accounts) returns boolean
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $fn$
declare r jsonb:=a.policy_overrides->'approved_prop_rules';p jsonb:=a.policy_overrides->'internal_demo_phase';phase text;mode text;program text;begin
 phase:=r->>'account_stage';mode:=case phase when 'FUNDED' then 'PROP_FUNDED' when 'INSTANT' then 'PROP_INSTANT' else 'PROP_EVALUATION' end;
 program:=case upper(a.provider) when 'BYBIT' then 'HASHIBOT_DEMO_BYBIT_PROP' else 'HASHIBOT_DEMO_MT5_PROP' end;
 return coalesce(upper(a.provider) in('BYBIT','MT5_PROP') and a.environment='demo' and a.account_mode=mode and phase in('PHASE_1','PHASE_2','FUNDED','INSTANT')
  and exists(select 1 from public.hashibot_profiles where id=a.customer_id and role='admin')
  and a.policy_profile_id='pol_internal_demo_'||lower(a.provider)||'_'||lower(mode)||'_v1' and a.policy_version='1.0.0'
  and a.policy_overrides#>>'{ai_execution,source}'='AI_ONLY' and a.policy_overrides#>>'{ai_execution,market}'=case upper(a.provider) when 'BYBIT' then 'crypto' else 'forex' end
  and a.policy_overrides#>>'{ai_execution,harvest_mode}'='PERCENT_TARGET' and a.policy_overrides#>>'{ai_execution,harvest_target_pct}'='3'
  and r->>'schema_version'='internal-demo-prop/v1' and r->>'source_kind'='INTERNAL_REHEARSAL' and r->'firm_issued'='false'::jsonb
  and r->>'source_reference'='internal:hashibot-demo-prop/v1' and r->>'provider'=upper(a.provider) and r->>'environment'='DEMO'
  and r->>'program_id'=program and r->>'firm_profile'=program and r->>'profile_version'='1.0.0' and nullif(r->>'profile_revision','') is not null
  and r->>'execution_account_id'=a.id::text and r->>'customer_id'=a.customer_id::text and r->>'approved_by'=a.customer_id::text
  and r->>'provider_account_identity'=a.provider_account_identity and r->>'policy_version'=a.policy_version
  and jsonb_typeof(r->'initial_balance')='number' and (r->>'initial_balance')::numeric>0 and (r->>'initial_balance')::numeric<=25000
  and r->'daily_loss_cap_pct'=to_jsonb(case phase when 'INSTANT' then 1.5 else 2 end)
  and r->'total_loss_cap_pct'=to_jsonb(case phase when 'INSTANT' then 4.5 else 5 end)
  and r->'profit_target_pct'=case phase when 'PHASE_1' then '8'::jsonb when 'PHASE_2' then '5'::jsonb else 'null'::jsonb end
  and r->>'reset_timezone'='UTC' and r->>'drawdown_model'='CONSERVATIVE_OBSERVED_HIGH_WATER'
  and r->'min_trading_days'=to_jsonb(case when phase in('PHASE_1','PHASE_2') then 2 else 0 end) and r->'current_trading_days'='0'::jsonb and r->>'breach_status'='HEALTHY'
  and r->'news_trading_allowed'=to_jsonb(upper(a.provider)='BYBIT') and r->'weekend_holding_allowed'=to_jsonb(upper(a.provider)='BYBIT')
  and p->>'schema'='internal-demo-phase/v1' and p->'firm_issued'='false'::jsonb and p->'provider_confirmed'='false'::jsonb
  and p->>'execution_account_id'=a.id::text and p->>'customer_id'=a.customer_id::text and p->>'approved_by'=a.customer_id::text
  and p->>'provider_account_identity'=a.provider_account_identity and p->>'environment'='DEMO' and p->>'program_id'=program
  and p->>'phase'=phase and p->>'profile_revision'=r->>'profile_revision' and p->>'policy_version'=a.policy_version
  and nullif(p->>'receipt_id','') is not null and (p->>'observed_at')::timestamptz<=clock_timestamp(),false);
exception when invalid_text_representation or datetime_field_overflow or numeric_value_out_of_range then return false;
end $fn$;
revoke all on function public.internal_demo_prop_ready(public.connected_execution_accounts) from public,anon,authenticated;
grant execute on function public.internal_demo_prop_ready(public.connected_execution_accounts) to service_role;

-- No provider payout clock exists for an internal rehearsal.
alter table public.prop_profit_cycles drop constraint if exists prop_profit_cycles_payout_wait_days_check;
alter table public.prop_profit_cycles add constraint prop_profit_cycles_payout_wait_days_check check(payout_wait_days between 1 and 60 or payout_wait_days=0 and program_id in('HASHIBOT_DEMO_BYBIT_PROP','HASHIBOT_DEMO_MT5_PROP'));

create function public.prepare_internal_demo_prop_rehearsal(p_actor uuid,p_account uuid,p_expected_version integer,p_base_policy jsonb default null) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $fn$
declare a public.connected_execution_accounts;selection jsonb;s jsonb;rules jsonb;receipt jsonb;base jsonb;owner_policy jsonb;
 phase text;mode text;program text;profile_revision text;policy_id text;family text;daily_limit numeric;total_limit numeric;balance_value numeric;observed timestamptz;cycle_id uuid;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if not exists(select 1 from public.hashibot_profiles where id=p_actor and role='admin') then raise exception 'HASHIBOT_ADMIN_REQUIRED';end if;
 select * into a from public.connected_execution_accounts where id=p_account and customer_id=p_actor for update;
 if not found or upper(a.provider) not in('BYBIT','MT5_PROP') or a.environment<>'demo' then raise exception 'INTERNAL_DEMO_OWN_ACCOUNT_REQUIRED';end if;
 if a.execution_enabled or a.runtime_control not in('PAUSE_NEW_ENTRIES','MANAGE_ONLY','STOP_AFTER_FLAT','EMERGENCY_STOP') then raise exception 'OWNED_PAUSED_ACCOUNT_REQUIRED';end if;
 if public.internal_demo_prop_ready(a) then return jsonb_build_object('state','SAVED_PAUSED','account_id',a.id,'policy',a.policy_overrides->'ai_execution','reused',true,'execution_enabled',false,'firm_issued',false,'payment_created',false);end if;
 owner_policy:=a.policy_overrides->'ai_execution';selection:=a.policy_overrides->'requested_execution_setup';
 if owner_policy->>'source' is distinct from 'AI_ONLY' or (owner_policy->>'version')::integer is distinct from p_expected_version then raise exception 'AI_ACCOUNT_POLICY_VERSION_CONFLICT';end if;
 program:=case upper(a.provider) when 'BYBIT' then 'HASHIBOT_DEMO_BYBIT_PROP' else 'HASHIBOT_DEMO_MT5_PROP' end;
 if selection->>'firm_preset' is distinct from program or selection->>'mode' is distinct from 'PROP' or selection->>'environment' is distinct from 'demo' or not hashibot_private.valid_requested_execution_preferences(selection->>'provider',selection) then raise exception 'INTERNAL_DEMO_SELECTION_REQUIRED';end if;
 if a.policy_overrides?'approved_prop_rules' or a.policy_overrides?'provider_phase_confirmation' or a.policy_overrides?'internal_demo_phase' or a.policy_overrides?'ai_objective_stop' then raise exception 'INTERNAL_DEMO_FRESH_ACCOUNT_REQUIRED';end if;
 if exists(select 1 from public.ai_execution_reservations where execution_account_id=a.id) or exists(select 1 from public.prop_profit_cycles where execution_account_id=a.id) then raise exception 'INTERNAL_DEMO_FRESH_ACCOUNT_REQUIRED';end if;
 phase:=case selection->>'stage' when 'CHALLENGE' then 'PHASE_1' when 'VERIFICATION' then 'PHASE_2' else selection->>'stage' end;
 mode:=case phase when 'FUNDED' then 'PROP_FUNDED' when 'INSTANT' then 'PROP_INSTANT' else 'PROP_EVALUATION' end;
 if a.account_mode<>mode or a.credential_ref is null or a.credentials_verified_at is null or a.provider_account_identity like 'draft:%' then raise exception 'INTERNAL_DEMO_CONNECTION_REQUIRED';end if;
 -- Native observation proves identity, demo environment, flatness, current funds
 -- and known zero credit. No broker/firm-issued phase is asserted.
 s:=public.ai_setup_current_snapshot(a.customer_id,a.id);
 if s->'credit' is distinct from '0'::jsonb then raise exception 'INTERNAL_DEMO_ZERO_NATIVE_CREDIT_REQUIRED';end if;
 balance_value:=(s->>'balance')::numeric;observed:=(s->>'observed_at')::timestamptz;
 if balance_value>25000 then raise exception 'INTERNAL_DEMO_MAXIMUM_BALANCE_25000';end if;
 if upper(a.provider)='BYBIT' then
  if s->>'currency'<>'USDT' or p_base_policy is not null then raise exception 'INTERNAL_DEMO_POLICY_REQUIRED';end if;
  base:=public.ai_crypto_prop_base_policy('BYBIT',mode);family:='PROP_BYBIT_CRYPTO';
 else
  if s->>'currency'<>'USD' or p_base_policy->>'provider' is distinct from 'MT5_PROP' or p_base_policy->>'account_type' is distinct from mode or p_base_policy->>'policy_version' is distinct from '1.0.0'
   or p_base_policy->>'policy_id' is distinct from (case mode when 'PROP_INSTANT' then 'pol_mt5_prop_instant_v1' when 'PROP_FUNDED' then 'pol_mt5_prop_funded_v1' else 'pol_mt5_prop_eval_v1' end) then raise exception 'INTERNAL_DEMO_POLICY_REQUIRED';end if;
  base:=p_base_policy;family:='PROP_MT5_STRICT';
 end if;
 daily_limit:=case phase when 'INSTANT' then 1.5 else 2 end;total_limit:=case phase when 'INSTANT' then 4.5 else 5 end;
 policy_id:='pol_internal_demo_'||lower(a.provider)||'_'||lower(mode)||'_v1';profile_revision:=gen_random_uuid()::text;
 base:=base||jsonb_build_object('policy_id',policy_id,'max_risk_per_trade_pct',.25,'max_portfolio_risk_pct',.5,'max_daily_drawdown_pct',daily_limit,'max_total_drawdown_pct',total_limit,'max_open_positions_total',2);
 rules:=jsonb_build_object('schema_version','internal-demo-prop/v1','source_kind','INTERNAL_REHEARSAL','firm_issued',false,'source_reference','internal:hashibot-demo-prop/v1',
  'program_id',program,'firm_profile',program,'profile_version','1.0.0','profile_revision',profile_revision,'provider',upper(a.provider),'environment','DEMO','account_stage',phase,
  'execution_account_id',a.id,'customer_id',a.customer_id,'provider_account_identity',a.provider_account_identity,'policy_version','1.0.0','approved_by',p_actor,'approved_at',clock_timestamp(),
  'initial_balance',balance_value,'daily_loss_cap_pct',daily_limit,'total_loss_cap_pct',total_limit,'profit_target_pct',case phase when 'PHASE_1' then 8 when 'PHASE_2' then 5 else null end,
  'min_trading_days',case when phase in('PHASE_1','PHASE_2') then 2 else 0 end,'current_trading_days',0,'reset_timezone','UTC','drawdown_model','CONSERVATIVE_OBSERVED_HIGH_WATER','breach_status','HEALTHY',
  'news_trading_allowed',upper(a.provider)='BYBIT','weekend_holding_allowed',upper(a.provider)='BYBIT');
 receipt:=jsonb_build_object('schema','internal-demo-phase/v1','firm_issued',false,'provider_confirmed',false,'receipt_id','internal-demo:'||gen_random_uuid()::text,
  'execution_account_id',a.id,'customer_id',a.customer_id,'provider_account_identity',a.provider_account_identity,'environment','DEMO','program_id',program,'profile_revision',profile_revision,'phase',phase,'policy_version','1.0.0','approved_by',p_actor,'observed_at',observed,'source_reference',s->>'source_reference','baseline_balance',balance_value);
 owner_policy:=(owner_policy-'program_terms')||jsonb_build_object('version',p_expected_version+1,'enabled',false,'market',case upper(a.provider) when 'BYBIT' then 'crypto' else 'forex' end,'objective',case mode when 'PROP_INSTANT' then 'PROP_INSTANT' else 'PROP_TWO_STEP' end,'harvest_mode','PERCENT_TARGET','harvest_target_pct',3,'personal_capital',null,'program_terms',null);
 update public.account_brain_assignments set superseded_at=clock_timestamp() where execution_account_id=a.id and superseded_at is null;
 insert into public.account_brain_assignments(customer_id,execution_account_id,brain_family,policy_version,risk_preference,strategy_permissions,assignment_reason,assigned_by)
  values(a.customer_id,a.id,family,'1.0.0',.25,array['AI_ORIGIN'],'INTERNAL_DEMO_PROP_REHEARSAL',p_actor);
 update public.connected_execution_accounts set policy_profile_id=policy_id,policy_version='1.0.0',policy_preset='PROP_SAFE',phase_h_certification_status='REQUIRED',
  policy_overrides=policy_overrides||jsonb_build_object('base_policy',base,'ai_execution',owner_policy,'approved_prop_rules',rules,'internal_demo_phase',receipt,
   'policy_configuration',jsonb_build_object('preset','PROP_SAFE','riskPerTradePct',.25,'maxOpenRiskPct',.5,'maxCorrelatedRiskPct',.5,'maxDailyDrawdownPct',daily_limit,'maxTotalDrawdownPct',total_limit,'maxConcurrentPositions',2,'allowedStrategies','[]'::jsonb)),
  execution_enabled=false,runtime_control='PAUSE_NEW_ENTRIES',updated_at=clock_timestamp() where id=a.id;
 insert into public.account_observed_risk_tracking(execution_account_id,customer_id,currency,initial_balance,inception_at,total_peak_equity,tracking_day,daily_starting_balance,daily_peak_equity,last_balance,last_equity,last_observed_at,source_reference,continuity_state,reset_timezone)
  values(a.id,a.customer_id,s->>'currency',balance_value,observed,greatest(balance_value,(s->>'equity')::numeric),timezone('UTC',observed)::date,balance_value,greatest(balance_value,(s->>'equity')::numeric),balance_value,(s->>'equity')::numeric,observed,s->>'source_reference','OBSERVED','UTC')
  on conflict(execution_account_id) do update set currency=excluded.currency,initial_balance=excluded.initial_balance,inception_at=excluded.inception_at,total_peak_equity=excluded.total_peak_equity,tracking_day=excluded.tracking_day,daily_starting_balance=excluded.daily_starting_balance,daily_peak_equity=excluded.daily_peak_equity,last_balance=excluded.last_balance,last_equity=excluded.last_equity,last_observed_at=excluded.last_observed_at,source_reference=excluded.source_reference,continuity_state=excluded.continuity_state,reset_timezone=excluded.reset_timezone;
 if phase in('FUNDED','INSTANT') then
  insert into public.prop_profit_cycles(execution_account_id,customer_id,cycle_number,baseline_balance,target_pct,profit_behavior,payout_wait_days,state,last_observed_at,program_id,program_version,program_rules,initial_balance,highest_booked_balance,cycle_start_floor,cycle_highest_booked_balance,maximum_loss_floor,baseline_observed_at,ai_source_version)
  values(a.id,a.customer_id,1,balance_value,3,'STOP_AT_TARGET',0,'ACTIVE',observed,program,profile_revision,rules,balance_value,balance_value,balance_value*(1-total_limit/100),balance_value,balance_value*(1-total_limit/100),observed,p_expected_version+1) returning id into cycle_id;
 end if;
 select * into a from public.connected_execution_accounts where id=p_account;
 if not public.internal_demo_prop_ready(a) then raise exception 'INTERNAL_DEMO_SCOPE_VERIFICATION_FAILED';end if;
 insert into public.phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata)
  values(a.customer_id,a.id,p_actor,'INTERNAL_DEMO_PROP_REHEARSAL_PREPARED',jsonb_build_object('program',program,'phase',phase,'native_source',s->>'source_reference','baseline',balance_value,'currency',s->>'currency','firm_issued',false,'provider_confirmed',false,'payment_created',false,'execution_enabled',false));
 return jsonb_build_object('state','SAVED_PAUSED','account_id',a.id,'policy',owner_policy,'snapshot',s,'cycle_id',cycle_id,'reused',false,'execution_enabled',false,'firm_issued',false,'payment_created',false);
end $fn$;
revoke all on function public.prepare_internal_demo_prop_rehearsal(uuid,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.prepare_internal_demo_prop_rehearsal(uuid,uuid,integer,jsonb) to service_role;

-- Preserve all real provider evidence paths. Internal evidence is a separate
-- branch with a current owner/demo/identity guard and cannot confirm a real phase.
do $patch$ declare definition text;target text;begin
 definition:=pg_get_functiondef('public.prepare_hashibot_execution_setup(uuid,uuid,jsonb,text,uuid,jsonb)'::regprocedure);
 target:='if not hashibot_private.valid_requested_execution_preferences';
 if position(target in definition)=0 then raise exception 'INTERNAL_DEMO_SETUP_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'if p_preferences->>''firm_preset'' in(''HASHIBOT_DEMO_BYBIT_PROP'',''HASHIBOT_DEMO_MT5_PROP'') and p_actor<>p_customer then raise exception ''INTERNAL_DEMO_OWN_ACCOUNT_REQUIRED'';end if; '||target);execute definition;
 definition:=pg_get_functiondef('public.ai_native_ledger_scope(uuid,uuid)'::regprocedure);
 target:='if a.account_mode=''PERSONAL'' then';
 if position(target in definition)=0 then raise exception 'INTERNAL_DEMO_LEDGER_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,$body$
 if rules->>'schema_version'='internal-demo-prop/v1' then
  if not public.internal_demo_prop_ready(a) then raise exception 'INTERNAL_DEMO_PROP_SCOPE_REQUIRED';end if;
  baseline_id:=a.policy_overrides#>>'{internal_demo_phase,receipt_id}';baseline_at:=(a.policy_overrides#>>'{internal_demo_phase,observed_at}')::timestamptz;baseline_balance:=(rules->>'initial_balance')::numeric;
 elsif a.account_mode='PERSONAL' then
 $body$);execute definition;
 definition:=pg_get_functiondef('public.ai_account_entry_current(uuid,uuid)'::regprocedure);
 target:='where a.id=p_account';
 if position(target in definition)=0 then raise exception 'INTERNAL_DEMO_ENTRY_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,target||' and (a.policy_overrides#>>''{approved_prop_rules,schema_version}'' is distinct from ''internal-demo-prop/v1'' or public.internal_demo_prop_ready(a))');execute definition;
 definition:=pg_get_functiondef('public.latch_ai_account_objective_stop()'::regprocedure);
 target:='''TARGET_REACHED_PROVIDER_PHASE_CONFIRMATION_REQUIRED'']';
 if position(target in definition)=0 then raise exception 'INTERNAL_DEMO_OBJECTIVE_LATCH_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'''TARGET_REACHED_PROVIDER_PHASE_CONFIRMATION_REQUIRED'',''INTERNAL_DEMO_STAGE_COMPLETE_STOP_NEW_ENTRIES'']');execute definition;
 definition:=pg_get_functiondef('public.admin_confirm_ai_execution_baseline(uuid,uuid,uuid,integer,jsonb)'::regprocedure);
 target:='reference_value:=nullif(btrim(p_setup->>''reference''),'''');';
 if position(target in definition)=0 then raise exception 'INTERNAL_DEMO_BASELINE_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'if a.policy_overrides#>>''{approved_prop_rules,schema_version}''=''internal-demo-prop/v1'' then raise exception ''INTERNAL_DEMO_BASELINE_ALREADY_RECORDED'';end if; '||target);execute definition;
 definition:=pg_get_functiondef('public.admin_set_ai_execution_controls(uuid,uuid,uuid,integer,jsonb)'::regprocedure);
 target:='if (a.policy_overrides#>>''{ai_execution,version}'')::integer is distinct from p_expected_version';
 if position(target in definition)=0 then raise exception 'INTERNAL_DEMO_CONTROLS_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,$body$
 if a.policy_overrides#>>'{approved_prop_rules,schema_version}'='internal-demo-prop/v1' and
  (not public.internal_demo_prop_ready(a) or p_policy->>'market' is distinct from a.policy_overrides#>>'{ai_execution,market}' or p_policy->>'harvest_mode' is distinct from 'PERCENT_TARGET' or p_policy->'harvest_target_pct' is distinct from '3'::jsonb or coalesce(p_policy->'program_terms','null'::jsonb)<>'null'::jsonb or p_policy->'personal_capital' is distinct from 'null'::jsonb)
 then raise exception 'INTERNAL_DEMO_PROP_POLICY_REQUIRED';end if;
 $body$||target);execute definition;
end $patch$;

commit;
