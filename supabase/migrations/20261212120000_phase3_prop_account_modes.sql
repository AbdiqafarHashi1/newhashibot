-- Persist distinct Forex/Gold Instant modes without changing an existing account.
-- Program terms are reviewed metadata; current provider observations still govern admission.
begin;
alter table public.connected_execution_accounts drop constraint if exists connected_execution_accounts_account_mode_check;
alter table public.connected_execution_accounts add constraint connected_execution_accounts_account_mode_check
 check(account_mode in('PERSONAL','PROP_EVALUATION','PROP_FUNDED','PROP_INSTANT'));

create or replace function public.phase3_prop_rules_validated(p_rules jsonb,p_mode text) returns boolean
language plpgsql stable set search_path=public,pg_temp as $$
declare program text:=p_rules->>'program_id';phase text:=p_rules->>'program_phase';firm text;model text;source text;expected jsonb;
 daily numeric;total numeric;target numeric;minimum_days integer;initial_wait integer;repeat_wait integer;
 evaluation boolean;instant boolean;ftmo boolean;swing boolean;reward text;initial numeric;size_usd numeric;
begin
 if jsonb_typeof(p_rules) is distinct from 'object' or p_rules->>'schema_version' is distinct from 'prop-account-rules/v2'
  or p_rules->>'profile_version' is distinct from '2026-12-12' or phase is null or phase not in('CHALLENGE','VERIFICATION','FUNDED','INSTANT') then return false;end if;
 instant:=phase='INSTANT';evaluation:=phase in('CHALLENGE','VERIFICATION');ftmo:=program in('FTMO_TWO_STEP','FTMO_INSTANT');
 if p_mode is distinct from (case when instant then 'PROP_INSTANT' when phase='FUNDED' then 'PROP_FUNDED' else 'PROP_EVALUATION' end) then return false;end if;
 case program
 when 'FTMO_TWO_STEP' then firm:='FTMO 2-Step';model:='FTMO_2STEP_STATIC_INITIAL';source:='https://ftmo.com/en/2-step-challenge/';daily:=5;total:=10;minimum_days:=4;target:=case when phase='CHALLENGE' then 10 else 5 end;
 when 'FUNDEDNEXT_STELLAR_TWO_STEP' then firm:='FundedNext Stellar 2-Step';model:='FUNDEDNEXT_2STEP_STATIC_INITIAL';source:='https://help.fundednext.com/en/articles/17255124-stellar-2-step-challenge';daily:=5;total:=10;minimum_days:=5;target:=case when phase='CHALLENGE' then 8 else 5 end;
 when 'FTMO_INSTANT' then firm:='FTMO Instant';model:='FTMO_INSTANT_BOOKED_TRAILING';source:='https://ftmo.com/en/instant-account/';daily:=3;total:=10;minimum_days:=0;target:=null;
 when 'FUNDEDNEXT_STELLAR_INSTANT' then firm:='FundedNext Stellar Instant';model:='FUNDEDNEXT_INSTANT_CAPPED_BOOKED_TRAILING';source:='https://help.fundednext.com/en/articles/17253243-stellar-instant-account';daily:=null;total:=6;minimum_days:=0;target:=null;
 else return false;end case;
 if instant is distinct from (program in('FTMO_INSTANT','FUNDEDNEXT_STELLAR_INSTANT')) then return false;end if;
 if coalesce(p_rules->>'account_type','') not in('STANDARD','SWING') or (program<>'FTMO_TWO_STEP' and p_rules->>'account_type'='SWING') then return false;end if;
 swing:=ftmo and p_rules->>'account_type'='SWING';reward:=p_rules->>'reward_option';
 if reward is null or reward not in('TIMED','THREE_PROFIT_DAYS','ON_DEMAND') or (program<>'FUNDEDNEXT_STELLAR_TWO_STEP' and reward<>'TIMED') then return false;end if;
 initial_wait:=case when program='FUNDEDNEXT_STELLAR_TWO_STEP' then case when reward='TIMED' then 21 else 0 end else 14 end;
 repeat_wait:=case when program='FUNDEDNEXT_STELLAR_TWO_STEP' and reward<>'TIMED' then 0 else 14 end;
 expected:=jsonb_build_object('firm_name',firm,'source_reference',source,'drawdown_model',model,'reset_time','00:00',
  'daily_loss_cap_pct',daily,'total_loss_cap_pct',total,'profit_target_pct',case when evaluation then target else null end,
  'min_trading_days',case when evaluation then minimum_days else 0 end,'funded_profit_behavior','STOP_AT_TARGET',
  'funded_profit_target_pct',case when instant then 3 else 5 end,'payout_wait_days_initial',initial_wait,'payout_wait_days_repeat',repeat_wait,
  'consistency_pct',case when program='FTMO_INSTANT' then 30 when program='FUNDEDNEXT_STELLAR_TWO_STEP' and reward='ON_DEMAND' then 40 else null end,
  'quick_strike_profit_cap_pct',case when not ftmo then 30 else null end,'quick_strike_window_seconds',case when not ftmo then 30 else null end,
  'provider_max_open_risk_pct',case when not ftmo and not evaluation then 3 else null end,
  'news_trading_allowed',not ftmo or evaluation or swing,'avoid_discounted_news',not ftmo and not evaluation,
  'news_window_minutes',case when ftmo then 2 else 5 end,'news_profit_credit_pct',case when not ftmo and not evaluation then 40 else 100 end,
  'weekend_holding_allowed',not ftmo or evaluation or swing);
 if not (p_rules @> expected) then return false;end if;
 if ftmo and p_rules->>'reset_timezone' is distinct from 'Europe/Prague' then return false;end if;
 if coalesce(p_rules->>'reset_timezone','')<>'BROKER_SERVER' and not exists(select 1 from pg_timezone_names where name=p_rules->>'reset_timezone') then return false;end if;
 initial:=(p_rules->>'initial_balance')::numeric;size_usd:=(p_rules->>'account_size_usd')::numeric;
 if jsonb_typeof(p_rules->'initial_balance') is distinct from 'number' or jsonb_typeof(p_rules->'account_size_usd') is distinct from 'number' or initial is null or size_usd is null or initial::text in('NaN','Infinity','-Infinity') or size_usd::text in('NaN','Infinity','-Infinity') or initial<=0 or size_usd<=0 then return false;end if;
 if coalesce(p_rules->>'automation_platform','') not in('MT4','MT5') or jsonb_typeof(p_rules->'ea_entitlement_verified') is distinct from 'boolean' or jsonb_typeof(p_rules->'automation_permitted') is distinct from 'boolean' then return false;end if;
 if jsonb_typeof(p_rules->'current_trading_days') is distinct from 'number' or coalesce(p_rules->>'breach_status','') not in('HEALTHY','WARNING','BREACHED') or coalesce(p_rules->>'current_trading_days','') !~ '^[0-9]+$' then return false;end if;
 return true;
exception when invalid_text_representation or numeric_value_out_of_range then return false;
end $$;
revoke all on function public.phase3_prop_rules_validated(jsonb,text) from public,anon,authenticated;
grant execute on function public.phase3_prop_rules_validated(jsonb,text) to service_role;


create or replace function public.assign_customer_account_brain(p_customer_id uuid,p_account_id uuid,p_risk numeric,p_strategies text[],p_idempotency_key text,p_policy jsonb)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare a public.connected_execution_accounts%rowtype; prior public.customer_brain_change_requests%rowtype; content jsonb; assignment uuid; family text; permitted text[]; maxrisk numeric; canonical_strategies text[]; strategy_ids text[]; preset text; expected_id text;
begin
 select * into a from public.connected_execution_accounts where id=p_account_id and customer_id=p_customer_id for update;
 if not found then raise exception 'ACCOUNT_OWNERSHIP_REQUIRED';end if;
 if a.environment is null or a.environment not in('demo','testnet','live') then raise exception 'SANDBOX_ENVIRONMENT_REQUIRED';end if;
 if lower(a.provider) in('mt5','mt5_personal','mt5_prop') and a.account_mode like 'PROP%' then family:='PROP_MT5_STRICT';permitted:=array['FOREX_TREND','GOLD_BREAKOUT'];maxrisk:=case when a.account_mode='PROP_INSTANT' then .35 else .5 end;
 elsif lower(a.provider) in('mt5','mt5_personal','mt5_prop') and a.account_mode='PERSONAL' then family:='PERSONAL_MT5_GROWTH';permitted:=array['FOREX_TREND','GOLD_BREAKOUT'];maxrisk:=1;
 elsif lower(a.provider) in('binance','bybit') and a.account_mode='PERSONAL' then family:=case when lower(a.provider)='binance' then 'PERSONAL_BINANCE_CRYPTO' else 'PERSONAL_BYBIT_CRYPTO' end;permitted:=array['CRYPTO_TREND'];maxrisk:=.75;
 else raise exception 'UNSUPPORTED_PROVIDER_MODE';end if;
 if p_risk is null or p_risk::text in('NaN','Infinity','-Infinity') or p_risk<.1 or p_risk>maxrisk or p_strategies is null or cardinality(p_strategies)=0 or not(p_strategies<@permitted) or array_position(p_strategies,null) is not null then raise exception 'UNSAFE_PREFERENCE';end if;
 if p_idempotency_key is null or length(p_idempotency_key) not between 1 and 300 then raise exception 'IDEMPOTENCY_KEY_REQUIRED';end if;
 select array_agg(s order by s) into canonical_strategies from(select distinct unnest(p_strategies) s) x;
 expected_id:=case when lower(a.provider)='binance' then 'pol_binance_personal_v1' when lower(a.provider)='bybit' then 'pol_bybit_personal_v1' when a.account_mode='PROP_INSTANT' then 'pol_mt5_prop_instant_v1' when a.account_mode='PROP_FUNDED' then 'pol_mt5_prop_funded_v1' when a.account_mode like 'PROP%' then 'pol_mt5_prop_eval_v1' else 'pol_mt5_personal_v1' end;
 if (p_policy->>'policy_id') is distinct from expected_id or(p_policy->>'policy_version') is distinct from '1.0.0' or(p_policy->>'provider') is distinct from upper(a.provider) or(p_policy->>'account_type') is distinct from a.account_mode then raise exception 'APPROVED_POLICY_LINEAGE_REQUIRED';end if;
 preset:=case when a.account_mode like 'PROP%' then 'PROP_SAFE' when p_risk<=.5 then 'CONSERVATIVE' else 'BALANCED' end;
 strategy_ids:=array[]::text[];
 if 'CRYPTO_TREND'=any(canonical_strategies) then strategy_ids:=strategy_ids||case when a.environment in('demo','testnet') then array['crypto.launch-trend-pullback-48-1.5-5'] else array['crypto.micro-scalper','crypto.quick-scalp','crypto.compression-breakout','crypto.swing-continuation'] end;end if;
 if 'FOREX_TREND'=any(canonical_strategies) then strategy_ids:=strategy_ids||case when a.environment in('demo','testnet') then array['forex.native-squeeze-15-48-2-3-usdjpy-h12'] else array['forex.micro-scalper','forex.swing-continuation','forex.london-breakout','forex.new-york-continuation','forex.trend-pullback'] end;end if;
 if 'GOLD_BREAKOUT'=any(canonical_strategies) then strategy_ids:=strategy_ids||case when a.environment in('demo','testnet') then array['gold.rsi-trailing-15-48-1.5-5-h96'] else array['gold.volatility-breakout'] end;end if;
 if a.account_mode='PROP_INSTANT' then strategy_ids:=array['forex.custom-replacement-gold-rsi-h1-v1'];end if;
 if jsonb_typeof(a.policy_overrides->'admin_selected_strategies')='array' and jsonb_array_length(a.policy_overrides->'admin_selected_strategies')>0 then select array_agg(s) into strategy_ids from jsonb_array_elements_text(a.policy_overrides->'admin_selected_strategies') s;end if;
 content:=jsonb_build_object('policy',p_policy,'risk',p_risk,'strategies',canonical_strategies,'family',family,'version','1.0.0');
 select * into prior from public.customer_brain_change_requests where customer_id=p_customer_id and execution_account_id=p_account_id and idempotency_key=p_idempotency_key;
 if found then
  if prior.request_content is distinct from content then raise exception 'IDEMPOTENCY_CONTENT_CONFLICT';end if;
  if not exists(select 1 from public.account_brain_assignments where id=prior.assignment_id and execution_account_id=p_account_id and customer_id=p_customer_id and superseded_at is null) then raise exception 'STALE_POLICY_REQUEST';end if;
  return jsonb_build_object('assignment_id',prior.assignment_id,'family',family,'version','1.0.0');
 end if;
 update public.account_brain_assignments set superseded_at=now() where execution_account_id=p_account_id and customer_id=p_customer_id and superseded_at is null;
 insert into public.account_brain_assignments(customer_id,execution_account_id,brain_family,policy_version,risk_preference,strategy_permissions,assignment_reason,assigned_by) values(p_customer_id,p_account_id,family,'1.0.0',p_risk,canonical_strategies,'SERVER_APPROVED_ONBOARDING',p_customer_id) returning id into assignment;
 insert into public.customer_brain_change_requests values(p_customer_id,p_account_id,p_idempotency_key,content,assignment,now());
 -- A policy change stops new entries and requires re-certification; monitoring is preserved.
 update public.connected_execution_accounts set execution_enabled=false,phase_h_certification_status='REQUIRED',policy_profile_id=expected_id,policy_version='1.0.0',policy_preset=preset,policy_overrides=policy_overrides||jsonb_build_object('base_policy',p_policy,'policy_configuration',coalesce(policy_overrides->'policy_configuration','{}'::jsonb)||jsonb_build_object('preset',preset,'riskPerTradePct',p_risk,'allowedStrategies',strategy_ids,'houseMoney','house-money/v1')||case when a.account_mode='PROP_INSTANT' then jsonb_build_object('maxOpenRiskPct',.7,'maxCorrelatedRiskPct',.7,'maxDailyDrawdownPct',1.5,'maxTotalDrawdownPct',5,'maxConcurrentPositions',2) else '{}'::jsonb end) where id=p_account_id and customer_id=p_customer_id;
 insert into public.phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata) values(p_customer_id,p_account_id,p_customer_id,'BRAIN_ASSIGNED',content);
 return jsonb_build_object('assignment_id',assignment,'family',family,'version','1.0.0');
end $$;

create or replace function public.admin_set_account_controls(p_actor uuid,p_customer uuid,p_account uuid,p_configuration jsonb,p_prop_rules jsonb default null) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare a connected_execution_accounts;approved jsonb;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account and customer_id=p_customer for update;if not found then raise exception 'ACCOUNT_OWNERSHIP_REQUIRED';end if;
 if jsonb_typeof(p_configuration)<>'object' or not(p_configuration?'preset') then raise exception 'VALIDATED_POLICY_CONFIGURATION_REQUIRED';end if;
 if (p_configuration-ARRAY['concurrentCryptoGuard','personalRiskProfile','houseMoney','fridayClose','riskPerTradePct','maxOpenRiskPct','maxCorrelatedRiskPct','maxLeverage','maxConcurrentPositions','maxDailyDrawdownPct','maxTotalDrawdownPct','allowedSymbols']) is distinct from ((a.policy_overrides->'policy_configuration')-ARRAY['concurrentCryptoGuard','personalRiskProfile','houseMoney','fridayClose','riskPerTradePct','maxOpenRiskPct','maxCorrelatedRiskPct','maxLeverage','maxConcurrentPositions','maxDailyDrawdownPct','maxTotalDrawdownPct','allowedSymbols']) then raise exception 'ACCOUNT_ASSIGNMENT_CHANGED_RELOAD_REQUIRED';end if;
 if coalesce(p_configuration->>'personalRiskProfile','STANDARD') not in('STANDARD','SMART_GROWTH','GROWTH_2','GROWTH_2PCT','AGGRESSIVE_5','AGGRESSIVE_5PCT') then raise exception 'INVALID_PERSONAL_RISK_PROFILE';end if;
 if coalesce(p_configuration->>'personalRiskProfile','STANDARD')<>'STANDARD' and (a.account_mode<>'PERSONAL' or (a.environment not in('demo','testnet') and not (coalesce(p_configuration->>'personalRiskProfile','STANDARD')='SMART_GROWTH' and a.environment='live')) or p_configuration->>'houseMoney' is distinct from 'house-money/v1') then raise exception 'PERSONAL_GROWTH_SANDBOX_REQUIRED';end if;
 if coalesce(p_configuration->>'personalRiskProfile','STANDARD')<>'STANDARD' and (
  coalesce((p_configuration->>'riskPerTradePct')::numeric,0) not between .01 and case when p_configuration->>'personalRiskProfile'='SMART_GROWTH' then 1.5 when p_configuration->>'personalRiskProfile' in('GROWTH_2','GROWTH_2PCT') then 2 else 5 end
  or coalesce((p_configuration->>'maxDailyDrawdownPct')::numeric,0) not between .01 and case when p_configuration->>'personalRiskProfile'='SMART_GROWTH' then 6 when p_configuration->>'personalRiskProfile' in('GROWTH_2','GROWTH_2PCT') then 8 else 15 end
  or coalesce((p_configuration->>'maxTotalDrawdownPct')::numeric,0) not between .01 and case when p_configuration->>'personalRiskProfile'='SMART_GROWTH' then 14 when p_configuration->>'personalRiskProfile' in('GROWTH_2','GROWTH_2PCT') then 40 else 60 end
 ) then raise exception 'PERSONAL_GROWTH_BOUNDS_REQUIRED';end if;
 if p_configuration->>'personalRiskProfile'='SMART_GROWTH' then
  perform public.observe_personal_forward_history(p_customer,p_account,clock_timestamp());
  if p_configuration->>'concurrentCryptoGuard' is distinct from 'true' or (p_configuration->>'maxOpenRiskPct')::numeric>7 or (p_configuration->>'maxCorrelatedRiskPct')::numeric>4.5 then raise exception 'SMART_GROWTH_GUARD_AND_LIMITS_REQUIRED';end if;
 end if;
 if a.account_mode='PROP_INSTANT' and (a.provider<>'MT5_PROP' or a.policy_profile_id is distinct from 'pol_mt5_prop_instant_v1'
  or coalesce((p_configuration->>'riskPerTradePct')::numeric,.35) not between .01 and .35
  or coalesce((p_configuration->>'maxOpenRiskPct')::numeric,.7) not between .01 and .7
  or coalesce((p_configuration->>'maxDailyDrawdownPct')::numeric,1.5) not between .01 and 1.5
  or coalesce((p_configuration->>'maxTotalDrawdownPct')::numeric,5) not between .01 and 5
  or coalesce((p_configuration->>'maxCorrelatedRiskPct')::numeric,.7) not between .01 and .7
  or coalesce((p_configuration->>'maxConcurrentPositions')::numeric,2) not between 1 and 2) then raise exception 'INSTANT_POLICY_BOUNDS_REQUIRED';end if;
 if p_prop_rules is not null then
  if p_prop_rules->>'schema_version'='prop-account-rules/v2' then
   if a.provider<>'MT5_PROP' or not public.phase3_prop_rules_validated(p_prop_rules,a.account_mode) then raise exception 'MATCHING_PHASE3_PROP_PROGRAM_TERMS_REQUIRED';end if;
   if a.account_mode='PROP_EVALUATION' and coalesce(a.policy_overrides#>>'{prop_setup,phase}','CHALLENGE') is distinct from p_prop_rules->>'program_phase' then raise exception 'PROP_PROGRAM_PHASE_MISMATCH';end if;
  else
  if a.account_mode='PROP_INSTANT' then raise exception 'INSTANT_NAMED_PROGRAM_REQUIRED';end if;
  if a.provider<>'MT5_PROP' or p_prop_rules->>'schema_version'<>'prop-account-rules/v1' or coalesce(p_prop_rules->>'drawdown_model','') not in('CONSERVATIVE_OBSERVED_HIGH_WATER','FTMO_2STEP_STATIC_INITIAL') or not exists(select 1 from pg_timezone_names where name=p_prop_rules->>'reset_timezone') then raise exception 'VALIDATED_PROP_RULES_REQUIRED';end if;
  if p_prop_rules->>'drawdown_model'='FTMO_2STEP_STATIC_INITIAL' and (
   coalesce(p_prop_rules->>'program_id','')<>'FTMO_TWO_STEP_SWING' or coalesce(p_prop_rules->>'source_reference','')<>'https://ftmo.com/en/trading-objectives/' or coalesce(p_prop_rules->>'reset_timezone','')<>'Europe/Prague'
   or coalesce(p_prop_rules->>'daily_loss_cap_pct','')<>'5' or coalesce(p_prop_rules->>'total_loss_cap_pct','')<>'10'
   or coalesce(p_prop_rules->>'min_trading_days','')<>case when a.account_mode='PROP_FUNDED' then '0' else '4' end
   or (p_prop_rules->>'news_trading_allowed') is distinct from 'true' or (p_prop_rules->>'weekend_holding_allowed') is distinct from 'true'
  ) then raise exception 'STATIC_PROP_PROGRAM_TERMS_REQUIRED';end if;
  end if;
  approved:=p_prop_rules||jsonb_build_object('customer_id',p_customer,'execution_account_id',p_account,'policy_version',a.policy_version,'approved_by',p_actor,'approved_at',clock_timestamp());
 end if;
 update connected_execution_accounts set policy_overrides=policy_overrides||jsonb_build_object('policy_configuration',p_configuration)||case when approved is null then '{}'::jsonb else jsonb_build_object('approved_prop_rules',approved) end,execution_enabled=false,phase_h_certification_status='REQUIRED',updated_at=clock_timestamp() where id=a.id;
 -- Existing protection/monitor flags are deliberately preserved; only new entry authority is revoked.
 insert into phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata) values(p_customer,p_account,p_actor,'ADMIN_ACCOUNT_CONTROLS_CHANGED',jsonb_build_object('configuration',p_configuration,'prop_rules_approved',approved is not null));
 return jsonb_build_object('execution_account_id',a.id,'new_entries_enabled',false,'certification','REQUIRED');
end$$;

create or replace function public.enqueue_production_account_authorizations() returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare added integer;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  update account_signal_authorization_jobs j
    set state='RECORDED',last_error='SIGNAL_NO_LONGER_EXECUTABLE',updated_at=clock_timestamp()
    from signals s
    where s.id=j.signal_id and j.state='PENDING'
      and (s.expires_at<=clock_timestamp() or s.status not in('waiting','active'));

  insert into account_signal_authorization_jobs(customer_id,execution_account_id,signal_id,policy_version)
    select a.customer_id,a.id,s.id,a.policy_version
    from connected_execution_accounts a
    join signals s on (
      (upper(a.provider) in ('BINANCE','BYBIT') and a.account_mode='PERSONAL' and s.market_type='crypto')
      or
      (s.market_type='forex' and (
        (upper(a.provider) in ('MT5','MT5_PERSONAL') and a.account_mode='PERSONAL')
        or (upper(a.provider) in ('MT5','MT5_PROP') and a.account_mode in ('PROP_EVALUATION','PROP_FUNDED','PROP_INSTANT'))
      ))
    )
    where a.enabled and a.execution_enabled and a.runtime_control in('START','RESUME')
      and a.policy_overrides->'approved_prop_rules'->>'bundle' is distinct from 'CELL47_CRYPTO_PROP'
      and not (coalesce(a.policy_overrides,'{}'::jsonb) ? 'owner_crypto_personal_trial')
      and a.policy_profile_id is not null and a.policy_version is not null
      and public.execution_environment_permitted(a.id) is true
      and s.mode_slug='conditional_execution'
      and exists(select 1 from conditional_execution_links l where l.signal_id=s.id and l.state='PROJECTED')
      and s.source='scanner' and s.signal_identity is not null and s.status='active' and s.expires_at>now()
    on conflict(execution_account_id,signal_id,policy_version) do nothing;
  get diagnostics added=row_count;
  return added + public.enqueue_cell47_account_intents();
end;
$$;

-- Extend the existing observer without losing prior Personal growth/history patches.
-- BROKER_SERVER is resolved only from the same authenticated observation as the policy.
do $patch$ declare definition text;old_clock text:=$old$v_day:=to_char(p_observed at time zone coalesce(nullif(c#>>'{prop_rules,reset_timezone}',''),'UTC'),'YYYY-MM-DD');$old$;
begin
 definition:=pg_get_functiondef('public.observe_house_money_account(uuid,uuid,timestamptz)'::regprocedure);
 if position(old_clock in definition)=0 then raise exception 'HOUSE_MONEY_CLOCK_PATCH_TARGET_REQUIRED';end if;
 definition:=replace(definition,old_clock,$clock$
 if c#>>'{prop_rules,reset_timezone}'='BROKER_SERVER' then
  if a.provider<>'MT5_PROP' or not public.phase3_prop_rules_validated(c->'prop_rules',a.account_mode)
   or c#>>'{prop_rules,program_id}' not in('FUNDEDNEXT_STELLAR_TWO_STEP','FUNDEDNEXT_STELLAR_INSTANT')
   or c#>>'{prop_rules,program_id}' is distinct from a.policy_overrides#>>'{approved_prop_rules,program_id}'
   or c#>>'{prop_rules,ledger_complete}' is distinct from 'true'
   or c#>>'{prop_rules,evidence_observed_at}' is distinct from c->>'updated_at'
   or (c->>'updated_at')::timestamptz is distinct from p_observed
   or c#>>'{prop_rules,server_utc_offset_minutes}' not in('120','180')
   or coalesce(c#>>'{prop_rules,provider_day}','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  then raise exception 'AUTHENTICATED_BROKER_RESET_CLOCK_REQUIRED';end if;
  v_day:=to_char((p_observed at time zone 'UTC')+make_interval(mins=>(c#>>'{prop_rules,server_utc_offset_minutes}')::integer),'YYYY-MM-DD');
  if v_day is distinct from c#>>'{prop_rules,provider_day}' then raise exception 'AUTHENTICATED_BROKER_RESET_CLOCK_REQUIRED';end if;
 else
  v_day:=to_char(p_observed at time zone coalesce(nullif(c#>>'{prop_rules,reset_timezone}',''),'UTC'),'YYYY-MM-DD');
 end if;
$clock$);
 definition:=replace(definition,'''CHALLENGE_TOTAL_HALT''','''CHALLENGE_TOTAL_HALT'',''INSTANT_TOTAL_HALT''');
 definition:=replace(definition,'''FUNDED_DAILY_HALT''','''FUNDED_DAILY_HALT'',''INSTANT_DAILY_HALT''');
 definition:=replace(definition,'v_reason:=case when s.block_reason',
  'v_reason:=case when public.phase3_prop_rules_validated(c->''prop_rules'',a.account_mode) and s.block_reason in(''FUNDED_MONTHLY_TARGET_LOCK'',''CHALLENGE_PHASE_TARGET_LOCK'') then null when s.block_reason');
 execute definition;
end $patch$;

create or replace function public.persist_house_money_decision(p_customer uuid,p_account uuid,p_observed timestamptz,p_decision jsonb) returns void language plpgsql security invoker set search_path=public as $$
declare a connected_execution_accounts;ceiling numeric:=2.25;profile text;applied numeric;base numeric;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account and customer_id=p_customer for update;if not found then raise exception 'ACCOUNT_SCOPE_REQUIRED';end if;
 if p_observed>clock_timestamp() or p_observed<clock_timestamp()-interval '60 seconds' then raise exception 'FRESH_ACCOUNT_EVIDENCE_REQUIRED';end if;
 ceiling:=case when a.account_mode='PERSONAL' then 2.25 when a.account_mode='PROP_INSTANT' then .35 else 1 end;
 profile:=coalesce(a.policy_overrides#>>'{policy_configuration,personalRiskProfile}','STANDARD');
 if profile not in('STANDARD','SMART_GROWTH','GROWTH_2','GROWTH_2PCT','AGGRESSIVE_5','AGGRESSIVE_5PCT') then raise exception 'INVALID_PERSONAL_RISK_PROFILE';end if;
 if profile<>'STANDARD' then
  if a.account_mode<>'PERSONAL' or (a.environment not in('demo','testnet') and not (profile='SMART_GROWTH' and a.environment='live')) then raise exception 'PERSONAL_GROWTH_SANDBOX_REQUIRED';end if;
  ceiling:=case when profile='SMART_GROWTH' then 1.5 when profile in('GROWTH_2','GROWTH_2PCT') then 2 else 5 end;
 end if;
 if profile='SMART_GROWTH' then perform public.observe_personal_forward_history(p_customer,p_account,clock_timestamp());end if;
 applied:=(p_decision->>'applied_risk_pct')::numeric;base:=(p_decision->>'base_risk_pct')::numeric;
 if applied is null or base is null or not(applied between 0 and ceiling) or not(base between 0 and ceiling) or applied>base then raise exception 'RISK_CEILING_REQUIRED';end if;
 update account_risk_state set equity_phase=p_decision->>'equity_phase',base_risk_pct=base,applied_risk_pct=applied,block_reason=p_decision->>'block_reason',updated_at=clock_timestamp() where execution_account_id=p_account and customer_id=p_customer and observed_at=p_observed;
 if not found then raise exception 'CURRENT_ACCOUNT_OBSERVATION_REQUIRED';end if;
end $$;

revoke all on function public.assign_customer_account_brain(uuid,uuid,numeric,text[],text,jsonb) from public,anon,authenticated;
grant execute on function public.assign_customer_account_brain(uuid,uuid,numeric,text[],text,jsonb) to service_role;
revoke all on function public.admin_set_account_controls(uuid,uuid,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.admin_set_account_controls(uuid,uuid,uuid,jsonb,jsonb) to service_role;
revoke all on function public.enqueue_production_account_authorizations() from public,anon,authenticated;
grant execute on function public.enqueue_production_account_authorizations() to service_role;
revoke all on function public.persist_house_money_decision(uuid,uuid,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.persist_house_money_decision(uuid,uuid,timestamptz,jsonb) to service_role;
commit;
