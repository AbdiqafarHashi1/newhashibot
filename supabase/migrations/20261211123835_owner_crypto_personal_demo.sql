-- Owner Personal native trial: no synthetic strategy releases or profitability claim.
-- Reuses the native intent journal, not the generic qualified-set executor.
create function public.configure_owner_crypto_personal_trial(p_actor uuid,p_account uuid,p_lineup jsonb,p_risk numeric)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare a connected_execution_accounts; proof execution_account_runtime_proof; r jsonb; start_balance numeric;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
 select * into a from connected_execution_accounts where id=p_account and customer_id=p_actor for update;
 if not found or a.provider<>'bybit' or a.account_mode<>'PERSONAL' or a.environment not in('demo','live') or a.policy_version is null or a.credential_ref is null or a.credentials_verified_at is null
 or not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'OWNER_BYBIT_PERSONAL_REQUIRED'; end if;
 if a.runtime_control not in('PAUSE_NEW_ENTRIES','MANAGE_ONLY','STOP_AFTER_FLAT','EMERGENCY_STOP') then raise exception 'PAUSE_ENTRIES_BEFORE_SWITCH'; end if;
 if jsonb_typeof(p_lineup) is distinct from 'array' or jsonb_array_length(p_lineup) not between 1 and 7
 or (select count(distinct value) from jsonb_array_elements_text(p_lineup))<>jsonb_array_length(p_lineup)
 or exists(select 1 from jsonb_array_elements_text(p_lineup) x(id) where id not in(
 'crypto.custom-personal-sr-sweep-v1','crypto.custom-personal-impulse-v1',
 'crypto.custom-personal-sr-v2','crypto.custom-personal-impulse-v2',
 'crypto.launch-trend-pullback-48-1.5-5','crypto.execution-growth-pullback-10-v1','crypto.execution-growth-pullback-20-v1'))
 then raise exception 'OWNER_PERSONAL_LINEUP_REQUIRED';end if;
 if p_risk is null or p_risk not between .1 and (case when a.environment='live' then .25 else 2 end) or p_risk::text in('NaN','Infinity','-Infinity') then raise exception 'OWNER_PERSONAL_RISK_LIMIT';end if;
 if a.policy_overrides->'approved_prop_rules'->>'bundle'='CELL47_CRYPTO_PROP' then raise exception 'REMOVE_PROP_PROFILE_FIRST';end if;
 select * into proof from execution_account_runtime_proof p where p.customer_id=a.customer_id and p.account_id=a.account_id and p.provider=a.provider and p.credential_ref=a.credential_ref and p.execution_instance_id=a.execution_instance_id and p.environment=a.environment and p.monitor_status='healthy' and p.observed_at between clock_timestamp()-interval '60 seconds' and clock_timestamp() order by observed_at desc limit 1;
 if not found or proof.account_state->>'flat_verified' is distinct from 'true' or proof.account_state->'positions' is distinct from '[]'::jsonb or proof.account_state->'open_orders' is distinct from '[]'::jsonb then raise exception 'ACCOUNT_MUST_BE_CONFIRMED_FLAT';end if;
 if exists(select 1 from cell47_account_intents where execution_account_id=a.id and state in('CLAIMED','DISPATCHED','PLACED','UNCERTAIN'))
 or exists(select 1 from crypto_account_execution_truth where execution_account_id=a.id and lifecycle_state not in('CLOSED','REJECTED'))
 or exists(select 1 from account_signal_authorization_jobs where execution_account_id=a.id and dispatch_state in('CLAIMED','UNKNOWN')) then raise exception 'ACCOUNT_HAS_UNRESOLVED_EXECUTION';end if;
 start_balance:=nullif(proof.account_state->>'account_wallet_balance','')::numeric;
 if start_balance is null or start_balance<=0 or start_balance::text in('NaN','Infinity','-Infinity') then raise exception 'OWNER_PERSONAL_BALANCE_REQUIRED';end if;
 r:=jsonb_build_object('bundle','OWNER_CRYPTO_PERSONAL_TRIAL','customer_id',a.customer_id,'execution_account_id',a.id,'policy_version',a.policy_version,'profile_revision',gen_random_uuid(),'strategy_lineup',p_lineup,'risk_pct',p_risk,'initial_balance',start_balance,'approved_at',clock_timestamp());
 update cell47_account_intents set state='EXPIRED',reason='PROFILE_CHANGED',updated_at=clock_timestamp() where execution_account_id=a.id and state='PENDING';
 update account_signal_authorization_jobs set dispatch_state='EXPIRED',last_error='OWNER_NATIVE_TRIAL_SELECTED',updated_at=clock_timestamp() where execution_account_id=a.id and dispatch_state='PENDING';
 update connected_execution_accounts set execution_enabled=false,policy_overrides=coalesce(policy_overrides,'{}'::jsonb)||jsonb_build_object('owner_crypto_personal_trial',r),updated_at=clock_timestamp() where id=a.id;
 insert into phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata) values(p_actor,a.id,p_actor,'OWNER_CRYPTO_TRIAL_CONFIGURED',r);
 return jsonb_build_object('profile',r,'execution_enabled',false);
end$$;
revoke all on function public.configure_owner_crypto_personal_trial(uuid,uuid,jsonb,numeric) from public,anon,authenticated;
grant execute on function public.configure_owner_crypto_personal_trial(uuid,uuid,jsonb,numeric) to service_role;

-- Live consent requires actual protected, settled demo execution for each selected ID.
-- A losing round trip is acceptable: this is transport certification, not economic qualification.
create function public.authorize_owner_crypto_personal_live(p_actor uuid,p_account uuid,p_demo uuid,p_max_equity numeric,p_max_risk numeric,p_confirmation text)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare a connected_execution_accounts; d connected_execution_accounts; r jsonb; dr jsonb; exp timestamptz; evidence jsonb; access_id uuid;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account and customer_id=p_actor for update;
 if not found or a.provider<>'bybit' or a.environment<>'live' or a.account_mode<>'PERSONAL' or a.execution_enabled or a.credentials_verified_at is null or not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'OWN_PAUSED_LIVE_ACCOUNT_REQUIRED';end if;
 r:=a.policy_overrides->'owner_crypto_personal_trial';
 if p_confirmation is distinct from 'ENABLE LIVE EXECUTION' or r->>'bundle' is distinct from 'OWNER_CRYPTO_PERSONAL_TRIAL' or p_max_equity is null or p_max_equity<=0 or p_max_equity::text in('NaN','Infinity','-Infinity') or p_max_risk is null or p_max_risk::text in('NaN','Infinity','-Infinity') or p_max_risk not between .1 and .25 or (r->>'risk_pct')::numeric>p_max_risk then raise exception 'EXPLICIT_BOUNDED_LIVE_CONSENT_REQUIRED';end if;
 select * into d from connected_execution_accounts where id=p_demo and customer_id=p_actor and provider='bybit' and environment='demo' and account_mode='PERSONAL';
 if not found then raise exception 'MATCHING_OWN_DEMO_ACCOUNT_REQUIRED';end if;
 dr:=d.policy_overrides->'owner_crypto_personal_trial';
 if dr->>'bundle' is distinct from 'OWNER_CRYPTO_PERSONAL_TRIAL' or dr->>'policy_version' is distinct from d.policy_version or dr->'strategy_lineup' is null or not (dr->'strategy_lineup' @> r->'strategy_lineup') or (dr->>'risk_pct')::numeric<(r->>'risk_pct')::numeric then raise exception 'MATCHING_DEMO_LINEUP_REQUIRED';end if;
 select jsonb_object_agg(x.id,(select i.id::text from cell47_account_intents i where i.execution_account_id=d.id and i.customer_id=p_actor and i.profile_revision::text=dr->>'profile_revision' and i.signal->>'engine'=x.id and i.signal->>'owner_personal_trial'='true' and i.state='CLOSED' and i.venue_execution->>'protection_verified'='true' and i.venue_execution#>>'{settlement,source}'='BYBIT_CLOSED_PNL' and i.venue_execution#>>'{settlement,closed_at}' is not null and (i.venue_execution#>>'{settlement,closed_at}')::timestamptz>clock_timestamp()-interval '30 days' order by i.updated_at desc limit 1)) into evidence from jsonb_array_elements_text(r->'strategy_lineup') x(id);
 if evidence is null or exists(select 1 from jsonb_each(evidence) where value='null'::jsonb) then raise exception 'PROTECTED_DEMO_ROUND_TRIP_PER_STRATEGY_REQUIRED';end if;
 exp:=clock_timestamp()+interval '30 days';
 select e.id,least(exp,e.valid_until) into access_id,exp from phase_h_entitlements e join execution_entitlement_bindings b on b.entitlement_id=e.id and b.customer_id=e.customer_id where e.customer_id=p_actor and b.execution_account_id=a.id and b.state='ACTIVE' and e.execution_account_id=a.id and e.source='OWNER_LIVE' and e.state='ACTIVE' and e.valid_until>clock_timestamp() limit 1;
 if exp is null then exp:=clock_timestamp()+interval '30 days';end if;
 if access_id is null then
  if exists(select 1 from phase_h_entitlements e where e.customer_id=p_actor and e.execution_account_id=a.id and e.state in('ACTIVE','TRIAL','GRACE','PENDING')) then raise exception 'EXISTING_ACCOUNT_ACCESS_REQUIRES_REVIEW';end if;
  insert into phase_h_entitlements(customer_id,product_code,state,source,valid_from,valid_until,account_limit,feature_permissions,execution_account_id,grant_reason) values(p_actor,'FOUNDING_AUTO_EXECUTION','ACTIVE','OWNER_LIVE',now(),exp,1,'{"execution":true}',a.id,'OWNER_NATIVE_PERSONAL_TRIAL') returning id into access_id;
  insert into execution_entitlement_bindings(customer_id,entitlement_id,execution_account_id,state,activated_at) values(p_actor,access_id,a.id,'ACTIVE',now()) on conflict(execution_account_id) do update set entitlement_id=excluded.entitlement_id,state='ACTIVE',activated_at=excluded.activated_at,revoked_at=null;
 end if;
 r:=r||jsonb_build_object('live_consent',jsonb_build_object('profile_revision',r->>'profile_revision','demo_account_id',d.id,'demo_profile_revision',dr->>'profile_revision','evidence',evidence,'maximum_equity',p_max_equity,'maximum_risk_pct',p_max_risk,'expires_at',exp));
 update connected_execution_accounts set policy_overrides=jsonb_set(policy_overrides,'{owner_crypto_personal_trial}',r),execution_enabled=false,updated_at=clock_timestamp() where id=a.id;
 insert into phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata) values(p_actor,a.id,p_actor,'OWNER_NATIVE_LIVE_CONSENT',r->'live_consent');
 return jsonb_build_object('expires_at',exp,'execution_enabled',false,'next_action','START_LIVE_ACCOUNT');
end$$;
revoke all on function public.authorize_owner_crypto_personal_live(uuid,uuid,uuid,numeric,numeric,text) from public,anon,authenticated;
grant execute on function public.authorize_owner_crypto_personal_live(uuid,uuid,uuid,numeric,numeric,text) to service_role;

create function public.owner_crypto_personal_permitted(p_account uuid,p_equity numeric default null) returns boolean
language plpgsql security invoker set search_path=public,pg_temp as $$
declare a connected_execution_accounts; r jsonb;c jsonb;d connected_execution_accounts;dr jsonb;
begin
 if auth.role() is distinct from 'service_role' then return false;end if;
 select * into a from connected_execution_accounts where id=p_account;
 if not found or a.provider<>'bybit' or a.account_mode<>'PERSONAL' or a.environment not in('demo','live') or a.credential_ref is null or a.credentials_verified_at is null or not exists(select 1 from profiles where id=a.customer_id and role='admin') then return false;end if;
 r:=a.policy_overrides->'owner_crypto_personal_trial';
 if r->>'bundle' is distinct from 'OWNER_CRYPTO_PERSONAL_TRIAL' or r->>'policy_version' is distinct from a.policy_version or r->>'customer_id' is distinct from a.customer_id::text or r->>'execution_account_id' is distinct from a.id::text or jsonb_typeof(r->'strategy_lineup') is distinct from 'array' or jsonb_array_length(r->'strategy_lineup')<1 then return false;end if;
 if not exists(select 1 from phase_h_entitlements e join execution_entitlement_bindings b on b.entitlement_id=e.id and b.customer_id=e.customer_id where b.execution_account_id=a.id and b.customer_id=a.customer_id and b.state='ACTIVE' and e.execution_account_id=a.id and e.state='ACTIVE' and e.valid_until>clock_timestamp() and e.source=case when a.environment='live' then 'OWNER_LIVE' else 'OWNER_DEMO' end) then return false;end if;
 if a.environment='demo' then return (r->>'risk_pct')::numeric between .1 and 2;end if;
 c:=r->'live_consent';
 if c is null or c->>'profile_revision' is distinct from r->>'profile_revision' or (c->>'expires_at')::timestamptz<=clock_timestamp() or (r->>'risk_pct')::numeric not between .1 and least(.25,(c->>'maximum_risk_pct')::numeric) or (p_equity is not null and p_equity>(c->>'maximum_equity')::numeric) then return false;end if;
 select * into d from connected_execution_accounts where id::text=c->>'demo_account_id' and customer_id=a.customer_id and provider='bybit' and environment='demo' and account_mode='PERSONAL';
 if not found then return false;end if;
 dr:=d.policy_overrides->'owner_crypto_personal_trial';
 if dr->>'profile_revision' is distinct from c->>'demo_profile_revision' or dr->>'policy_version' is distinct from d.policy_version then return false;end if;
 return not exists(select 1 from jsonb_array_elements_text(r->'strategy_lineup') s(id) where not exists(select 1 from cell47_account_intents i where i.id::text=c->'evidence'->>s.id and i.execution_account_id=d.id and i.customer_id=a.customer_id and i.profile_revision::text=dr->>'profile_revision' and i.signal->>'engine'=s.id and i.signal->>'owner_personal_trial'='true' and i.state='CLOSED' and i.venue_execution->>'protection_verified'='true' and i.venue_execution#>>'{settlement,source}'='BYBIT_CLOSED_PNL' and (i.venue_execution#>>'{settlement,closed_at}')::timestamptz>clock_timestamp()-interval '30 days'));
end$$;
revoke all on function public.owner_crypto_personal_permitted(uuid,numeric) from public,anon,authenticated;
grant execute on function public.owner_crypto_personal_permitted(uuid,numeric) to service_role;

create function public.claim_owner_crypto_personal_entry(p_intent uuid,p_equity numeric,p_risk_pct numeric,p_execution jsonb) returns boolean
language plpgsql security invoker set search_path=public,pg_temp as $$
declare i cell47_account_intents;a connected_execution_accounts;r jsonb;t account_observed_risk_tracking;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into i from cell47_account_intents where id=p_intent;
 if not found or i.signal->>'owner_personal_trial' is distinct from 'true' then return false;end if;
 select * into a from connected_execution_accounts where id=i.execution_account_id and customer_id=i.customer_id for update;
 if not found or not a.enabled or not a.execution_enabled or a.runtime_control not in('START','RESUME') or lower(a.provider_health) is distinct from 'healthy' or not public.owner_crypto_personal_permitted(a.id,p_equity) then return false;end if;
 r:=a.policy_overrides->'owner_crypto_personal_trial';
 select * into t from account_observed_risk_tracking where execution_account_id=a.id and customer_id=a.customer_id;
 if not found or t.continuity_state<>'OBSERVED' or t.last_observed_at not between clock_timestamp()-interval '60 seconds' and clock_timestamp() or t.last_equity<>p_equity or p_equity is null or p_equity<=0 or p_equity::text in('NaN','Infinity','-Infinity') or p_risk_pct is null or p_risk_pct::text in('NaN','Infinity','-Infinity') or p_risk_pct not between .000001 and (r->>'risk_pct')::numeric then return false;end if;
 if i.profile_revision::text is distinct from r->>'profile_revision' or not (r->'strategy_lineup' ? (i.signal->>'engine')) or i.signal->>'custom_version' is distinct from i.signal->>'engine' or i.boundary not between clock_timestamp()-interval '90 seconds' and clock_timestamp() or p_execution#>>'{order,orderLinkId}' is distinct from 'c47e'||replace(i.id::text,'-','') or p_execution#>>'{order,symbol}' is distinct from i.signal->>'symbol' or coalesce((p_execution->>'qty')::numeric,0)<=0 or coalesce((p_execution->>'stop')::numeric,0)<=0 then return false;end if;
 if exists(select 1 from cell47_account_locks l where l.execution_account_id=a.id and l.profile_revision=i.profile_revision and l.scope in('STAGE',to_char(now() at time zone 'UTC','YYYY-MM-DD'))) or exists(select 1 from cell47_account_intents j where j.execution_account_id=a.id and j.state in('CLAIMED','DISPATCHED','UNCERTAIN')) or (select count(*) from cell47_account_intents j where j.execution_account_id=a.id and j.state='PLACED')>=2 or exists(select 1 from cell47_account_intents j where j.execution_account_id=a.id and j.state='PLACED' and j.signal->>'symbol'=i.signal->>'symbol') then return false;end if;
 update cell47_account_intents set state='UNCERTAIN',venue_execution=p_execution,updated_at=clock_timestamp() where id=i.id and state='PENDING';
 return found;
end$$;
revoke all on function public.claim_owner_crypto_personal_entry(uuid,numeric,numeric,jsonb) from public,anon,authenticated;
grant execute on function public.claim_owner_crypto_personal_entry(uuid,numeric,numeric,jsonb) to service_role;

-- Preserve all ordinary production paths; route only explicitly saved owner trials separately.
create or replace function public.set_customer_account_runtime(p_actor_id uuid,p_customer_id uuid,p_account_id uuid,p_control text) returns jsonb
language plpgsql security definer set search_path=public as $$
declare a connected_execution_accounts;qualified jsonb;product text;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if p_actor_id is distinct from p_customer_id and not exists(select 1 from profiles where id=p_actor_id and role='admin') then raise exception 'ACCOUNT_CONTROL_ACCESS_DENIED';end if;
 if p_control not in('START','RESUME','PAUSE_NEW_ENTRIES','STOP_AFTER_FLAT','MANAGE_ONLY') then raise exception 'UNSUPPORTED_ACCOUNT_CONTROL';end if;
 select * into a from connected_execution_accounts where id=p_account_id and customer_id=p_customer_id for update;if not found then raise exception 'ACCOUNT_OWNERSHIP_REQUIRED';end if;
 if p_control in('START','RESUME') then
  if a.policy_overrides ? 'owner_crypto_personal_trial' then
   if p_actor_id<>a.customer_id or public.owner_crypto_personal_permitted(a.id) is distinct from true then raise exception 'OWNER_PERSONAL_CURRENT_CONSENT_REQUIRED';end if;
  elsif public.execution_environment_permitted(a.id) is distinct from true then raise exception 'CURRENT_ENVIRONMENT_AUTHORIZATION_REQUIRED';end if;
  if a.enabled is distinct from true or upper(a.provider_health) is distinct from 'HEALTHY' or a.last_synchronized_at is null or a.last_synchronized_at<now()-interval '60 seconds' or a.last_synchronized_at>now()+interval '5 seconds' then raise exception 'CURRENT_PROVIDER_HEALTH_REQUIRED';end if;
  -- Demo forward testing produces certification evidence; it cannot require a completed round trip beforehand.
  if not exists(select 1 from execution_entitlement_bindings b join phase_h_entitlements e on e.id=b.entitlement_id and e.customer_id=b.customer_id join commerce_payment_attempts p on p.id=e.source_payment_id and p.customer_id=e.customer_id and p.state='SUCCEEDED' where b.execution_account_id=a.id and b.customer_id=a.customer_id and b.state='ACTIVE' and e.state='ACTIVE' and e.product_code='FOUNDING_AUTO_EXECUTION' and e.execution_account_id=a.id and e.valid_until>now()) and not exists(select 1 from phase_h_entitlements e join execution_entitlement_bindings b on b.entitlement_id=e.id and b.customer_id=e.customer_id where b.execution_account_id=a.id and b.customer_id=a.customer_id and b.state='ACTIVE' and e.state='ACTIVE' and e.source in('OWNER_DEMO','OWNER_LIVE') and e.execution_account_id=a.id and e.valid_until>now() and exists(select 1 from profiles p where p.id=a.customer_id and p.role='admin')) then raise exception 'VERIFIED_ACCOUNT_PAYMENT_REQUIRED';end if;
  if not exists(select 1 from account_brain_assignments b where b.execution_account_id=a.id and b.customer_id=a.customer_id and b.superseded_at is null and b.policy_version=a.policy_version) then raise exception 'CURRENT_BRAIN_REQUIRED';end if;
  if not exists(select 1 from risk_acknowledgements r where r.customer_id=a.customer_id and r.execution_account_id=a.id) then raise exception 'RISK_ACKNOWLEDGEMENT_REQUIRED';end if;
  if exists(select 1 from phase_n_account_operations_safe x where x.account_id=a.id and (x.submission_uncertain or x.open_protection_incident)) then raise exception 'ACCOUNT_RECONCILIATION_REQUIRED';end if;
  if a.policy_overrides ? 'owner_crypto_personal_trial' then
   if exists(select 1 from cell47_account_intents i where i.execution_account_id=a.id and i.state in('CLAIMED','DISPATCHED','UNCERTAIN')) then raise exception 'ACCOUNT_RECONCILIATION_REQUIRED';end if;
   update connected_execution_accounts set runtime_control=p_control,execution_enabled=true,updated_at=clock_timestamp() where id=a.id;
   insert into phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata) values(a.customer_id,a.id,p_actor_id,'ACCOUNT_RUNTIME_CONTROL',jsonb_build_object('control',p_control,'bundle','OWNER_CRYPTO_PERSONAL_TRIAL','protection_unchanged',true));
   return jsonb_build_object('execution_account_id',a.id,'runtime_control',p_control,'protection_enabled',true);
  end if;
  if a.policy_overrides->'approved_prop_rules'->>'bundle'='CELL47_CRYPTO_PROP' then
   if a.policy_overrides->'approved_prop_rules'->>'policy_version' is distinct from a.policy_version
    or a.policy_overrides->'approved_prop_rules'->>'profile_revision' is null
    or not ((a.provider='MT5_PROP' and a.environment='demo' and a.policy_overrides->'approved_prop_rules'->>'firm_profile' in('CFT_2STEP','BRIGHT_2STEP'))
        or (a.provider='bybit' and a.environment in('demo','live') and a.policy_overrides->'approved_prop_rules'->>'firm_profile'='HYRO_BYBIT_2STEP'))
   then raise exception 'CELL47_APPROVED_ACCOUNT_REQUIRED';end if;
   if a.provider='MT5_PROP' then
    update mt5_accounts m set execution_enabled=true,operational=true where m.id::text=a.provider_account_identity
     and m.user_id=a.customer_id and m.credential_ref=a.credential_ref and m.provider_health='healthy'
     and m.last_heartbeat_at>clock_timestamp()-interval '45 seconds' and exists(select 1 from mt5_bridge_registry b
      where b.bridge_id=m.bridge_id and b.revoked_at is null and b.lease_expires_at>clock_timestamp() and b.status in('online','healthy'));
    if not found then raise exception 'CURRENT_PAIRED_TERMINAL_REQUIRED';end if;
   end if;
   update connected_execution_accounts set runtime_control='START',execution_enabled=true,updated_at=now() where id=a.id;
   insert into phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata)
    values(a.customer_id,a.id,p_actor_id,'ACCOUNT_RUNTIME_CONTROL',jsonb_build_object('control',p_control,'bundle','CELL47_CRYPTO_PROP','protection_unchanged',true));
   return jsonb_build_object('execution_account_id',a.id,'runtime_control','START','protection_enabled',true);
  end if;
  product:=case when upper(a.provider) like 'MT5%' then 'FOREX_' else 'CRYPTO_' end||case when a.account_mode='PERSONAL' then 'PERSONAL' else 'PROP' end;
  select result_summary->'qualifiedSet' into qualified from backtest_runs where mode_slug='qualification_campaign' and status='completed' and result_summary->'qualifiedSet'->>'id'=product||'_QUALIFIED_SET' order by created_at desc limit 1;
  if qualified->>'setVersion' is null or jsonb_array_length(coalesce(qualified->'entries','[]'::jsonb))=0 then raise exception 'QUALIFIED_STRATEGY_SET_REQUIRED';end if;
  insert into customer_execution_strategy_bindings(execution_account_id,customer_id,product,qualified_set_id,qualified_set_version,state,activated_by) values(a.id,a.customer_id,product,qualified->>'id',qualified->>'setVersion','ACTIVE',p_actor_id)
  on conflict(execution_account_id) do update set qualified_set_id=excluded.qualified_set_id,qualified_set_version=excluded.qualified_set_version,state='ACTIVE',activated_by=excluded.activated_by,updated_at=now();
  if upper(a.provider) like 'MT5%' then
   update mt5_accounts m set execution_enabled=true,operational=true where m.id::text=a.provider_account_identity and m.user_id=a.customer_id and m.credential_ref=a.credential_ref
   and m.provider_health='healthy' and m.last_heartbeat_at>clock_timestamp()-interval '45 seconds'
   and exists(select 1 from mt5_bridge_registry b where b.bridge_id=m.bridge_id and b.revoked_at is null and b.lease_expires_at>clock_timestamp() and b.status in('online','healthy'));
   if not found then raise exception 'CURRENT_PAIRED_TERMINAL_REQUIRED';end if;
  end if;
  perform public.provision_forward_adoption_policy(a.id,p_actor_id);
 end if;
 update connected_execution_accounts set runtime_control=p_control,execution_enabled=case when p_control in('START','RESUME') then true else execution_enabled end,updated_at=now() where id=a.id and customer_id=a.customer_id;
 insert into phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata) values(a.customer_id,a.id,p_actor_id,'ACCOUNT_RUNTIME_CONTROL',jsonb_build_object('control',p_control,'protection_unchanged',true));
 return jsonb_build_object('execution_account_id',a.id,'runtime_control',p_control,'protection_enabled',true);
end$$;

create or replace function public.claim_account_dispatch(p_limit integer default 10) returns setof public.account_signal_authorization_jobs
language plpgsql security invoker set search_path=public,pg_temp as $$begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 update account_signal_authorization_jobs set dispatch_state='UNKNOWN',last_error='DISPATCH_RESULT_REQUIRES_RECONCILIATION' where dispatch_state='CLAIMED' and dispatch_claimed_at<clock_timestamp()-interval '2 minutes';
 update account_signal_authorization_jobs j set dispatch_state='EXPIRED' from signals s where j.signal_id=s.id and j.dispatch_state='PENDING' and (s.expires_at<=clock_timestamp() or s.status<>'active');
 return query update account_signal_authorization_jobs j set dispatch_state='CLAIMED',dispatch_claimed_at=clock_timestamp() where j.id in(
 select x.id from account_signal_authorization_jobs x join execution_account_policy_decisions d on d.id=x.decision_id and d.execution_account_id=x.execution_account_id and d.customer_id=x.customer_id
 join signals s on s.id=x.signal_id join connected_execution_accounts a on a.id=x.execution_account_id and a.customer_id=x.customer_id
 where x.state='RECORDED' and x.dispatch_state='PENDING' and d.decision in('ALLOW','REDUCE') and s.status='active' and s.expires_at>clock_timestamp()
 and not (coalesce(a.policy_overrides,'{}'::jsonb) ? 'owner_crypto_personal_trial') and a.enabled and a.execution_enabled and a.runtime_control in('START','RESUME') and public.execution_environment_permitted(a.id) is true
 and not exists(select 1 from account_signal_authorization_jobs busy where busy.execution_account_id=x.execution_account_id and busy.dispatch_state in('CLAIMED','UNKNOWN'))
 and not exists(select 1 from account_signal_authorization_jobs earlier where earlier.execution_account_id=x.execution_account_id and earlier.dispatch_state='PENDING' and earlier.state='RECORDED' and (earlier.updated_at,earlier.id)<(x.updated_at,x.id))
 order by x.updated_at,x.id for update of x skip locked limit least(greatest(p_limit,1),25)
 ) returning j.*;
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
        or (upper(a.provider) in ('MT5','MT5_PROP') and a.account_mode in ('PROP_EVALUATION','PROP_FUNDED'))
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

create or replace function public.revoke_customer_live_permission(p_actor uuid,p_account uuid) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if not exists(select 1 from connected_execution_accounts where id=p_account and customer_id=p_actor and environment='live') then raise exception 'OWN_LIVE_ACCOUNT_REQUIRED';end if;
 update connected_execution_accounts set execution_enabled=false,runtime_control='MANAGE_ONLY',updated_at=clock_timestamp() where id=p_account and customer_id=p_actor;
 update connected_execution_accounts set policy_overrides=policy_overrides #- '{owner_crypto_personal_trial,live_consent}' where id=p_account and customer_id=p_actor and policy_overrides ? 'owner_crypto_personal_trial';
 update account_live_permissions set revoked_at=clock_timestamp() where execution_account_id=p_account and customer_id=p_actor;
 insert into phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata) values(p_actor,p_account,p_actor,'LIVE_ENTRY_PERMISSION_REVOKED','{"protection_unchanged":true}');
 return jsonb_build_object('execution_enabled',false,'protection_unchanged',true);
end$$;
