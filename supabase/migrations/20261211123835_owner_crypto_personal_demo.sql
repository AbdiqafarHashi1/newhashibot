-- Owner Personal native trial: no synthetic strategy releases or profitability claim.
-- Reuses the native intent journal, not the generic qualified-set executor.
create function public.configure_owner_crypto_personal_trial(p_actor uuid,p_account uuid,p_lineup jsonb,p_risk numeric)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare a connected_execution_accounts; proof execution_account_runtime_proof; r jsonb; start_balance numeric;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
 select * into a from connected_execution_accounts where id=p_account and customer_id=p_actor for update;
 if not found or a.provider<>'bybit' or a.account_mode<>'PERSONAL' or a.environment not in('demo','live')
 or not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'OWNER_BYBIT_PERSONAL_REQUIRED'; end if;
 if a.execution_enabled or a.runtime_control in('START','RESUME') then raise exception 'PAUSE_ENTRIES_BEFORE_SWITCH'; end if;
 if jsonb_typeof(p_lineup) is distinct from 'array' or jsonb_array_length(p_lineup) not between 1 and 7
 or (select count(distinct value) from jsonb_array_elements_text(p_lineup))<>jsonb_array_length(p_lineup)
 or exists(select 1 from jsonb_array_elements_text(p_lineup) x(id) where id not in(
 'crypto.custom-personal-sr-sweep-v1','crypto.custom-personal-impulse-v1',
 'crypto.custom-personal-sr-v2','crypto.custom-personal-impulse-v2',
 'crypto.launch-trend-pullback-48-1.5-5','crypto.execution-growth-pullback-10-v1','crypto.execution-growth-pullback-20-v1'))
 then raise exception 'OWNER_PERSONAL_LINEUP_REQUIRED';end if;
 if p_risk is null or p_risk not between .1 and case when a.environment='live' then .25 else 2 end or p_risk::text in('NaN','Infinity','-Infinity') then raise exception 'OWNER_PERSONAL_RISK_LIMIT';end if;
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
 if p_confirmation is distinct from 'ENABLE LIVE EXECUTION' or r->>'bundle' is distinct from 'OWNER_CRYPTO_PERSONAL_TRIAL' or p_max_equity is null or p_max_equity<=0 or p_max_equity::text in('NaN','Infinity','-Infinity') or p_max_risk is null or p_max_risk not between .1 and .25 or (r->>'risk_pct')::numeric>p_max_risk then raise exception 'EXPLICIT_BOUNDED_LIVE_CONSENT_REQUIRED';end if;
 select * into d from connected_execution_accounts where id=p_demo and customer_id=p_actor and provider='bybit' and environment='demo' and account_mode='PERSONAL';
 if not found then raise exception 'MATCHING_OWN_DEMO_ACCOUNT_REQUIRED';end if;
 dr:=d.policy_overrides->'owner_crypto_personal_trial';
 if dr->>'bundle' is distinct from 'OWNER_CRYPTO_PERSONAL_TRIAL' or dr->>'policy_version' is distinct from d.policy_version or dr->'strategy_lineup' is null or not (dr->'strategy_lineup' @> r->'strategy_lineup') or (dr->>'risk_pct')::numeric<(r->>'risk_pct')::numeric then raise exception 'MATCHING_DEMO_LINEUP_REQUIRED';end if;
 select jsonb_object_agg(x.id,(select i.id::text from cell47_account_intents i where i.execution_account_id=d.id and i.customer_id=p_actor and i.profile_revision::text=dr->>'profile_revision' and i.signal->>'engine'=x.id and i.signal->>'owner_personal_trial'='true' and i.state='CLOSED' and i.venue_execution->>'protection_verified'='true' and i.venue_execution#>>'{settlement,source}'='BYBIT_CLOSED_PNL' and i.venue_execution#>>'{settlement,closed_at}' is not null and (i.venue_execution#>>'{settlement,closed_at}')::timestamptz>clock_timestamp()-interval '30 days' order by i.updated_at desc limit 1)) into evidence from jsonb_array_elements_text(r->'strategy_lineup') x(id);
 if evidence is null or exists(select 1 from jsonb_each(evidence) where value='null'::jsonb) then raise exception 'PROTECTED_DEMO_ROUND_TRIP_PER_STRATEGY_REQUIRED';end if;
 exp:=clock_timestamp()+interval '30 days';
 select e.id into access_id from phase_h_entitlements e join execution_entitlement_bindings b on b.entitlement_id=e.id and b.customer_id=e.customer_id where e.customer_id=p_actor and b.execution_account_id=a.id and b.state='ACTIVE' and e.execution_account_id=a.id and e.source='OWNER_LIVE' and e.state='ACTIVE' and e.valid_until>=exp limit 1;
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
 if not found or t.continuity_state<>'OBSERVED' or t.last_observed_at not between clock_timestamp()-interval '60 seconds' and clock_timestamp() or t.last_equity<>p_equity or p_equity<=0 or p_risk_pct not between .000001 and (r->>'risk_pct')::numeric then return false;end if;
 if i.profile_revision::text is distinct from r->>'profile_revision' or not (r->'strategy_lineup' ? (i.signal->>'engine')) or i.signal->>'custom_version' is distinct from i.signal->>'engine' or i.boundary not between clock_timestamp()-interval '90 seconds' and clock_timestamp() or p_execution#>>'{order,orderLinkId}' is distinct from 'c47e'||replace(i.id::text,'-','') or p_execution#>>'{order,symbol}' is distinct from i.signal->>'symbol' or coalesce((p_execution->>'qty')::numeric,0)<=0 or coalesce((p_execution->>'stop')::numeric,0)<=0 then return false;end if;
 if exists(select 1 from cell47_account_locks l where l.execution_account_id=a.id and l.profile_revision=i.profile_revision and l.scope in('STAGE',to_char(now() at time zone 'UTC','YYYY-MM-DD'))) or exists(select 1 from cell47_account_intents j where j.execution_account_id=a.id and j.state in('CLAIMED','DISPATCHED','UNCERTAIN')) or (select count(*) from cell47_account_intents j where j.execution_account_id=a.id and j.state='PLACED')>=2 or exists(select 1 from cell47_account_intents j where j.execution_account_id=a.id and j.state='PLACED' and j.signal->>'symbol'=i.signal->>'symbol') then return false;end if;
 update cell47_account_intents set state='UNCERTAIN',venue_execution=p_execution,updated_at=clock_timestamp() where id=i.id and state='PENDING';
 return found;
end$$;
revoke all on function public.claim_owner_crypto_personal_entry(uuid,numeric,numeric,jsonb) from public,anon,authenticated;
grant execute on function public.claim_owner_crypto_personal_entry(uuid,numeric,numeric,jsonb) to service_role;
