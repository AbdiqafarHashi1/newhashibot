begin;

-- CFT's Bybit programme is a separate purchased platform identity. Existing
-- CFT/Bright MT5 profiles are neither renamed nor reassigned by this migration.
create function public.ai_crypto_prop_program_matches_provider(p_rules jsonb,p_provider text)
returns boolean language sql immutable set search_path=public,pg_temp as $$
 select coalesce(case when p_rules->>'firm_profile'='CFT_BYBIT_2STEP' then
  upper(p_provider)='BYBIT' and p_rules->>'schema_version'='ai-crypto-prop-account-rules/v1'
  and p_rules->>'bundle'='AI_EXCHANGE_CRYPTO_PROP' and p_rules->>'adapter'='BYBIT_API'
  and p_rules->>'source_policy'='AI_ONLY'
 else p_rules->>'bundle'='CELL47_CRYPTO_PROP' and case p_rules->>'firm_profile'
  when 'HYRO_BYBIT_2STEP' then upper(p_provider)='BYBIT'
  when 'CFT_2STEP' then upper(p_provider)='MT5_PROP'
  when 'BRIGHT_2STEP' then upper(p_provider)='MT5_PROP' else false end end,false)
$$;
revoke all on function public.ai_crypto_prop_program_matches_provider(jsonb,text) from public,anon,authenticated;
grant execute on function public.ai_crypto_prop_program_matches_provider(jsonb,text) to service_role;

-- Retain the existing common Brain binding, CAS, baseline and cycle handling.
-- Only its exact programme/provider predicate is extended; legacy producer
-- enumerations deliberately do not contain the new AI-only programme.
do $$declare definition text;target text;begin
 select pg_get_functiondef('public.bind_ai_crypto_prop_program(uuid,uuid)'::regprocedure) into definition;
 target:=$old$if r->>'bundle' is distinct from 'CELL47_CRYPTO_PROP' or coalesce(r->>'firm_profile','') not in('CFT_2STEP','BRIGHT_2STEP','HYRO_BYBIT_2STEP') or coalesce(r->>'account_stage','') not in('PHASE_1','PHASE_2','FUNDED') or
   upper(a.provider) is distinct from (case when r->>'firm_profile'='HYRO_BYBIT_2STEP' then 'BYBIT' else 'MT5_PROP' end)$old$;
 if position(target in definition)=0 then raise exception 'AI_CFT_PROGRAM_BINDING_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,$new$if not public.ai_crypto_prop_program_matches_provider(r,a.provider) or coalesce(r->>'account_stage','') not in('PHASE_1','PHASE_2','FUNDED')$new$);
 execute definition;
 select pg_get_functiondef('public.admin_confirm_ai_execution_baseline(uuid,uuid,uuid,integer,jsonb)'::regprocedure) into definition;
 target:=$old$rules->>'bundle' is distinct from 'CELL47_CRYPTO_PROP' or coalesce(rules->>'firm_profile','') not in('CFT_2STEP','BRIGHT_2STEP','HYRO_BYBIT_2STEP')$old$;
 if position(target in definition)=0 then raise exception 'AI_CFT_BASELINE_BINDING_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,$new$not public.ai_crypto_prop_program_matches_provider(rules,a.provider) or
   (rules->>'firm_profile'='CFT_BYBIT_2STEP' and (
    jsonb_typeof(terms->'dailyResetUtcMinutes') is distinct from 'number' or (terms->>'dailyResetUtcMinutes')::numeric not between 0 and 1439 or trunc((terms->>'dailyResetUtcMinutes')::numeric) is distinct from (terms->>'dailyResetUtcMinutes')::numeric or
    jsonb_typeof(terms->'tradingDayResetUtcMinutes') is distinct from 'number' or (terms->>'tradingDayResetUtcMinutes')::numeric not between 0 and 1439 or trunc((terms->>'tradingDayResetUtcMinutes')::numeric) is distinct from (terms->>'tradingDayResetUtcMinutes')::numeric or
    coalesce(terms->>'dailyLossBasis','') not in('INITIAL_BALANCE','RESET_BALANCE')))$new$);
 execute definition;
end$$;

create function public.admin_set_ai_exchange_prop_program(p_actor uuid,p_customer uuid,p_account uuid,p_expected_version integer,p_setup jsonb)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare a connected_execution_accounts;s jsonb;rules jsonb;stage text;initial_value numeric;revision uuid:=gen_random_uuid();begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account and customer_id=p_customer for update;
 if not found then raise exception 'ACCOUNT_OWNERSHIP_REQUIRED';end if;
 if upper(a.provider)<>'BYBIT' or lower(a.environment) not in('demo','live') then raise exception 'AI_CFT_BYBIT_PROVIDER_REQUIRED';end if;
 if a.policy_overrides#>>'{ai_execution,source}' is distinct from 'AI_ONLY' then raise exception 'AI_ONLY_EXECUTION_SOURCE_REQUIRED';end if;
 if p_expected_version is null or p_expected_version<1 or (a.policy_overrides#>>'{ai_execution,version}')::integer is distinct from p_expected_version then raise exception 'AI_ACCOUNT_POLICY_VERSION_CONFLICT';end if;
 if a.execution_enabled or a.runtime_control not in('PAUSE_NEW_ENTRIES','MANAGE_ONLY','STOP_AFTER_FLAT','EMERGENCY_STOP') then raise exception 'AI_CRYPTO_PROP_CONFIGURED_PAUSED_ACCOUNT_REQUIRED';end if;
 if jsonb_typeof(p_setup) is distinct from 'object' or p_setup->>'program_id' is distinct from 'CFT_BYBIT_2STEP' or
  exists(select 1 from jsonb_object_keys(p_setup) k where k not in('program_id','account_stage','initial_balance')) then raise exception 'AI_CFT_BYBIT_SETUP_REQUIRED';end if;
 stage:=p_setup->>'account_stage';initial_value:=(p_setup->>'initial_balance')::numeric;
 if stage is null or stage not in('PHASE_1','PHASE_2','FUNDED') then raise exception 'AI_CFT_BYBIT_PHASE_REQUIRED';end if;
 if jsonb_typeof(p_setup->'initial_balance') is distinct from 'number' or initial_value is null or initial_value<=0 or initial_value>25000 or initial_value::text in('NaN','Infinity','-Infinity') then raise exception 'AI_CFT_BYBIT_INITIAL_BALANCE_REQUIRED';end if;
 if exists(select 1 from ai_execution_reservations where execution_account_id=a.id and state<>'RELEASED') or
  exists(select 1 from cell47_account_intents where execution_account_id=a.id and state in('CLAIMED','DISPATCHED','PLACED','UNCERTAIN')) then raise exception 'AI_ACCOUNT_SUBMISSION_RECONCILIATION_REQUIRED';end if;
 s:=public.ai_setup_current_snapshot(a.customer_id,a.id);
 if s->>'currency' is distinct from 'USDT' then raise exception 'AI_CFT_BYBIT_USDT_ACCOUNT_REQUIRED';end if;
 -- Selecting the purchased programme is not approval of any guessed target,
 -- daily reset, drawdown, strategy certificate or automation permission.
 rules:=jsonb_build_object('schema_version','ai-crypto-prop-account-rules/v1','bundle','AI_EXCHANGE_CRYPTO_PROP',
  'firm_profile','CFT_BYBIT_2STEP','adapter','BYBIT_API','source_policy','AI_ONLY','account_stage',stage,
  'initial_balance',initial_value,'reset_timezone','UTC','customer_id',a.customer_id,'execution_account_id',a.id,
  'policy_version',a.policy_version,'approved_by',p_actor,'approved_at',clock_timestamp(),'profile_revision',revision);
 update connected_execution_accounts set policy_overrides=coalesce(policy_overrides,'{}'::jsonb)||jsonb_build_object('approved_prop_rules',rules),
  execution_enabled=false,runtime_control='PAUSE_NEW_ENTRIES',updated_at=clock_timestamp() where id=a.id;
 perform public.bind_ai_crypto_prop_program(p_actor,a.id);
 select * into a from connected_execution_accounts where id=p_account;
 insert into phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata)
 values(a.customer_id,a.id,p_actor,'AI_EXCHANGE_PROP_PROGRAM_SELECTED',jsonb_build_object('program_id','CFT_BYBIT_2STEP','provider','BYBIT','account_stage',stage,'profile_revision',revision,'new_entries_enabled',false,'official_terms_required',true));
 return jsonb_build_object('execution_account_id',a.id,'program_id','CFT_BYBIT_2STEP','provider','BYBIT','account_stage',stage,
  'profile_revision',revision,'ai_version',(a.policy_overrides#>>'{ai_execution,version}')::integer,'new_entries_enabled',false,'state','SAVED_PAUSED','official_terms_required',true);
end$$;
revoke all on function public.admin_set_ai_exchange_prop_program(uuid,uuid,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.admin_set_ai_exchange_prop_program(uuid,uuid,uuid,integer,jsonb) to service_role;

commit;
