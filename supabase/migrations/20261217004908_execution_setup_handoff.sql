begin;

-- HashiBot account setup only. All new accounts remain paused.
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
    p_provider='MT5' and p_preferences->>'firm_preset' in('FTMO_TWO_STEP','FUNDEDNEXT_STELLAR_TWO_STEP','CFT_2STEP','BRIGHT_2STEP') and p_preferences->>'stage' in('CHALLENGE','VERIFICATION','FUNDED')
    or p_provider='MT5' and p_preferences->>'firm_preset' in('FTMO_INSTANT','FUNDEDNEXT_STELLAR_INSTANT') and p_preferences->>'stage'='INSTANT'
    or p_provider='BYBIT' and p_preferences->>'firm_preset' in('CFT_BYBIT_2STEP','HYRO_BYBIT_2STEP') and p_preferences->>'stage' in('CHALLENGE','VERIFICATION','FUNDED')
    or p_provider='BYBIT' and p_preferences->>'firm_preset'='HYRO_BYBIT_INSTANT_20261212' and p_preferences->>'stage'='INSTANT' and p_preferences->>'environment'='demo'
   )
  ),false)
$fn$;
revoke all on function hashibot_private.valid_requested_execution_preferences(text,jsonb) from public,anon,authenticated;
grant execute on function hashibot_private.valid_requested_execution_preferences(text,jsonb) to service_role;
grant usage on schema hashibot_private to service_role;

-- A request is connected to its own customer's paused account. No payment or
-- provider-program approval is implied by this handoff.
alter table public.additional_account_requests add column if not exists execution_account_id uuid;
create unique index if not exists execution_setup_account_customer_unique on public.connected_execution_accounts(id,customer_id);
alter table public.additional_account_requests add constraint requested_setup_account_customer_fk
 foreign key(execution_account_id,customer_id) references public.connected_execution_accounts(id,customer_id);

create function public.initialize_hashibot_execution_policy(p_actor uuid,p_customer uuid,p_account uuid,p_initial_policy jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $fn$
declare a public.connected_execution_accounts; result jsonb; strategies text[]; risk numeric;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if not exists(select 1 from public.hashibot_profiles where id=p_actor and role='admin') then raise exception 'HASHIBOT_ADMIN_REQUIRED';end if;
 select * into a from public.connected_execution_accounts where id=p_account and customer_id=p_customer for update;
 if not found or not exists(select 1 from public.hashibot_profiles where id=p_customer) then raise exception 'ACCOUNT_OWNERSHIP_REQUIRED';end if;
 if a.policy_profile_id is not null then
  if not exists(select 1 from public.account_brain_assignments where customer_id=p_customer and execution_account_id=p_account and superseded_at is null) then raise exception 'ACCOUNT_POLICY_REVIEW_REQUIRED';end if;
  return jsonb_build_object('state','ALREADY_ASSIGNED','execution_account_id',a.id,'policy_profile_id',a.policy_profile_id,'execution_enabled',a.execution_enabled);
 end if;
 if a.execution_enabled or a.runtime_control not in('PAUSE_NEW_ENTRIES','MANAGE_ONLY','STOP_AFTER_FLAT','EMERGENCY_STOP') then raise exception 'OWNED_PAUSED_ACCOUNT_REQUIRED';end if;
 if a.policy_overrides#>>'{ai_execution,source}' is distinct from 'AI_ONLY' then raise exception 'AI_ONLY_EXECUTION_SOURCE_REQUIRED';end if;
 if a.account_mode<>'PERSONAL' and (upper(a.provider)<>'MT5_PROP' or a.phase_h_asset_class='CRYPTO') then raise exception 'ACCOUNT_PROGRAM_REVIEW_REQUIRED';end if;
 if p_initial_policy is null then raise exception 'APPROVED_INITIAL_POLICY_REQUIRED';end if;
 strategies:=case when upper(a.provider) like 'MT5%' then array['FOREX_TREND'] else array['CRYPTO_TREND'] end;
 risk:=case when a.account_mode='PERSONAL' then .5 else .25 end;
 -- The existing authority validates the exact provider/mode/policy lineage.
 result:=public.admin_assign_customer_account_brain(p_actor,p_customer,p_account,risk,strategies,'initial-ai-account:'||p_account::text,p_initial_policy);
 update public.account_brain_assignments set strategy_permissions=array['AI_ORIGIN'],assignment_reason='INITIAL_AI_ACCOUNT_POLICY'
  where id=(result->>'assignment_id')::uuid and customer_id=p_customer and execution_account_id=p_account;
 update public.connected_execution_accounts set execution_enabled=false,runtime_control='PAUSE_NEW_ENTRIES',
  policy_overrides=jsonb_set(policy_overrides,'{policy_configuration,allowedStrategies}','[]'::jsonb),updated_at=clock_timestamp()
  where id=p_account and customer_id=p_customer;
 insert into public.phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata)
  values(p_customer,p_account,p_actor,'INITIAL_AI_ACCOUNT_POLICY_ASSIGNED',jsonb_build_object('policy_id',p_initial_policy->>'policy_id','source','AI_ONLY','execution_enabled',false));
 return result||jsonb_build_object('state','ASSIGNED','execution_account_id',p_account,'execution_enabled',false);
end $fn$;
revoke all on function public.initialize_hashibot_execution_policy(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.initialize_hashibot_execution_policy(uuid,uuid,uuid,jsonb) to service_role;

create function public.prepare_hashibot_execution_setup(p_actor uuid,p_customer uuid,p_preferences jsonb,p_idempotency_key text,p_request uuid default null,p_initial_policy jsonb default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $fn$
declare
 request public.additional_account_requests; a public.connected_execution_accounts;
 receipt jsonb; owner_access jsonb; setup_account_id uuid; prior_preferences jsonb; chosen_mode text; market text;
 base_mode text; setup_key text; label text; crypto_prop boolean; reused boolean:=false; policy_state text;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if not exists(select 1 from public.hashibot_profiles where id=p_actor and role='admin') then raise exception 'HASHIBOT_ADMIN_REQUIRED';end if;
 if not exists(select 1 from public.hashibot_profiles where id=p_customer) then raise exception 'HASHIBOT_ACCOUNT_REQUIRED';end if;
 if not hashibot_private.valid_requested_execution_preferences(p_preferences->>'provider',p_preferences) then raise exception 'INVALID_SETUP_PREFERENCES';end if;
 if p_idempotency_key is null or length(p_idempotency_key) not between 1 and 160 then raise exception 'IDEMPOTENCY_KEY_REQUIRED';end if;
 if p_request is not null then
  select * into request from public.additional_account_requests where id=p_request and customer_id=p_customer for update;
  if not found or request.requested_preferences is distinct from p_preferences or request.state='CANCELLED' then raise exception 'MATCHING_SETUP_REQUEST_REQUIRED';end if;
  setup_key:='requested-setup:'||p_request::text;
 else setup_key:='selected-setup:'||p_idempotency_key;end if;
 chosen_mode:=case when p_preferences->>'mode'='PERSONAL' then 'PERSONAL' when p_preferences->>'stage'='INSTANT' then 'PROP_INSTANT' when p_preferences->>'stage'='FUNDED' then 'PROP_FUNDED' else 'PROP_EVALUATION' end;
 crypto_prop:=p_preferences->>'mode'='PROP' and (p_preferences->>'provider'='BYBIT' or p_preferences->>'firm_preset' in('CFT_2STEP','BRIGHT_2STEP'));
 market:=case when p_preferences->>'provider'='MT5' and not crypto_prop then 'forex' else 'crypto' end;
 base_mode:=case when p_preferences->>'provider'='BYBIT' then 'PERSONAL' else p_preferences->>'mode' end;
 label:=left((p_preferences->>'provider')||' · '||case when p_preferences->>'mode'='PERSONAL' then 'Personal' else (p_preferences->>'firm_preset')||' · '||(p_preferences->>'stage') end,80);
 if crypto_prop and p_initial_policy is not null then raise exception 'ACCOUNT_PROGRAM_REVIEW_REQUIRED';end if;
 receipt:=public.create_customer_execution_account(p_customer,p_preferences->>'provider',base_mode,label,setup_key,p_preferences->>'environment');
 setup_account_id:=(receipt->>'execution_account_id')::uuid;
 select * into a from public.connected_execution_accounts where id=setup_account_id and customer_id=p_customer for update;
 if not found then raise exception 'ACCOUNT_OWNERSHIP_REQUIRED';end if;
 if request.execution_account_id is not null and request.execution_account_id<>a.id then raise exception 'SETUP_ACCOUNT_LINK_CONFLICT';end if;
 prior_preferences:=a.policy_overrides->'requested_execution_setup';
 if prior_preferences is not null then
  if prior_preferences is distinct from p_preferences then raise exception 'SETUP_SELECTION_IDEMPOTENCY_CONFLICT';end if;
  reused:=true;
 else
  if a.provider_account_identity is distinct from 'draft:'||a.id::text or a.credentials_verified_at is not null or a.credential_ref is not null or a.policy_profile_id is not null or a.execution_enabled then raise exception 'NEW_PAUSED_SETUP_ACCOUNT_REQUIRED';end if;
  a.account_mode:=chosen_mode;
  a.phase_h_asset_class:=upper(market);
  a.policy_overrides:=coalesce(a.policy_overrides,'{}'::jsonb)||jsonb_build_object('requested_execution_setup',p_preferences);
  if p_preferences->>'mode'='PROP' then
   a.policy_overrides:=a.policy_overrides||jsonb_build_object('prop_setup',jsonb_build_object('phase',p_preferences->>'stage','program_id',p_preferences->>'firm_preset','selected_by',p_actor,'status','AWAITING_PROGRAM_REVIEW'));
  end if;
  a.policy_overrides:=a.policy_overrides||jsonb_build_object('ai_execution',public.default_ai_execution_policy(a)||jsonb_build_object('market',market,'enabled',false));
  update public.connected_execution_accounts set account_mode=a.account_mode,phase_h_asset_class=a.phase_h_asset_class,policy_overrides=a.policy_overrides,
   execution_enabled=false,runtime_control='PAUSE_NEW_ENTRIES',updated_at=clock_timestamp() where id=a.id and customer_id=p_customer;
  if not crypto_prop then perform public.initialize_hashibot_execution_policy(p_actor,p_customer,a.id,p_initial_policy);end if;
  if p_actor=p_customer and p_preferences->>'environment' in('demo','testnet') then owner_access:=public.grant_owner_demo_access(p_actor,a.id);end if;
  insert into public.phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata)
   values(p_customer,a.id,p_actor,'EXECUTION_SETUP_PREPARED',jsonb_build_object('selection',p_preferences,'request_id',p_request,'execution_enabled',false,'payment_created',false));
 end if;
 if p_request is not null then
  update public.additional_account_requests set execution_account_id=a.id,state='READY_FOR_SETUP' where id=p_request and customer_id=p_customer;
 end if;
 select * into a from public.connected_execution_accounts where id=setup_account_id and customer_id=p_customer;
 policy_state:=case when a.policy_profile_id is null then 'PROGRAM_REVIEW_REQUIRED' else 'ASSIGNED' end;
 -- An idempotent retry returns current state without extending access or pausing
 -- a subsequently started account.
 if owner_access is null and p_actor=p_customer and p_preferences->>'environment' in('demo','testnet') then
  select jsonb_build_object('expires_at',e.valid_until,'payment_created',false) into owner_access from public.phase_h_entitlements e
   where e.execution_account_id=a.id and e.customer_id=p_customer and e.source='OWNER_DEMO' and e.state='ACTIVE' and e.valid_until>now()
   order by e.valid_until desc limit 1;
 end if;
 return jsonb_build_object('execution_account_id',a.id,'customer_id',a.customer_id,'requested_preferences',p_preferences,'account_mode',a.account_mode,
  'execution_enabled',a.execution_enabled,'policy_state',policy_state,'reused',reused,'owner_demo_access',owner_access);
end $fn$;
revoke all on function public.prepare_hashibot_execution_setup(uuid,uuid,jsonb,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.prepare_hashibot_execution_setup(uuid,uuid,jsonb,text,uuid,jsonb) to service_role;

commit;
