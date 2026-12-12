-- Private owner-authorized Forex trials retain ordinary AccountBrain and native
-- execution protection. They are not public scanner signals or measured releases.
begin;
create table public.owner_forex_trial_signals(
 id uuid primary key default gen_random_uuid(),customer_id uuid not null references auth.users(id),
 execution_account_id uuid not null references public.connected_execution_accounts(id),profile_revision uuid not null,
 signal_identity text not null,signal jsonb not null,strategy_plan jsonb not null,confirmation jsonb not null,
 created_at timestamptz not null,expires_at timestamptz not null,
 unique(execution_account_id,profile_revision,signal_identity),check(expires_at>created_at)
);
alter table public.owner_forex_trial_signals enable row level security;
revoke all on public.owner_forex_trial_signals from public,anon,authenticated;
grant select on public.owner_forex_trial_signals to authenticated;
grant select,insert on public.owner_forex_trial_signals to service_role;
create policy owner_forex_trial_private_read on public.owner_forex_trial_signals for select to authenticated using(customer_id=auth.uid());

create function public.owner_forex_trial_strategy_valid(p_mode text,p_strategy jsonb) returns boolean
language sql immutable set search_path=public,pg_temp as $$
 select exists(select 1 from jsonb_array_elements($manifest$[{"modes":["PERSONAL","PROP_EVALUATION","PROP_FUNDED","PROP_INSTANT"],"strategy":{"id":"forex.custom-replacement-gold-rsi-h1-v1","version":"1.0.0","symbols":["XAUUSD"],"timeframes":["1h"],"minScore":75,"minRiskReward":1.05,"maxBarsInTrade":6,"parameters":{"entry_engine_version":1}}},{"modes":["PERSONAL","PROP_EVALUATION","PROP_FUNDED","PROP_INSTANT"],"strategy":{"id":"forex.custom-replacement-eurusd-london-h1-v1","version":"1.0.0","symbols":["EURUSD"],"timeframes":["1h"],"minScore":75,"minRiskReward":1.3,"maxBarsInTrade":6,"parameters":{"entry_engine_version":1}}},{"modes":["PERSONAL","PROP_EVALUATION","PROP_FUNDED","PROP_INSTANT"],"strategy":{"id":"forex.custom-replacement-eurusd-compression-h1-v1","version":"1.0.0","symbols":["EURUSD"],"timeframes":["1h"],"minScore":75,"minRiskReward":1.3,"maxBarsInTrade":6,"parameters":{"entry_engine_version":1}}},{"modes":["PROP_EVALUATION","PROP_FUNDED"],"strategy":{"id":"forex.custom-funded-exhaustion-v1","version":"1.0.0","symbols":["EURUSD","GBPUSD","USDJPY","XAUUSD"],"timeframes":["1h"],"minScore":75,"minRiskReward":1.05,"maxBarsInTrade":8,"parameters":{"entry_engine_version":1}}},{"modes":["PROP_INSTANT"],"strategy":{"id":"forex.custom-instant-reclaim-v1","version":"1.0.0","symbols":["EURUSD","GBPUSD","USDJPY","XAUUSD"],"timeframes":["15m"],"minScore":75,"minRiskReward":1.05,"maxBarsInTrade":6,"parameters":{"entry_engine_version":1}}}]$manifest$::jsonb) d
  where d->'modes' ? p_mode and d->'strategy'=p_strategy)
$$;

create function public.owner_forex_phase3_trial_permitted(p_account uuid,p_require_running boolean default true) returns boolean
language plpgsql security invoker set search_path=public,pg_temp as $$
declare a connected_execution_accounts;r jsonb;maximum numeric;authorized timestamptz;expiry timestamptz;
begin
 if auth.role() is distinct from 'service_role' then return false;end if;
 select * into a from connected_execution_accounts where id=p_account;
 if not found or a.environment not in('demo','live') or a.provider not in('MT5_PERSONAL','MT5_PROP')
  or (a.provider='MT5_PERSONAL' and a.account_mode<>'PERSONAL')
  or (a.provider='MT5_PROP' and a.account_mode not in('PROP_EVALUATION','PROP_FUNDED','PROP_INSTANT'))
  or a.credential_ref is null or a.credentials_verified_at is null or a.policy_version is null or a.policy_profile_id is null
  or a.enabled is distinct from true or not exists(select 1 from profiles where id=a.customer_id and role='admin') then return false;end if;
 if p_require_running and (a.execution_enabled is distinct from true or a.runtime_control not in('START','RESUME')
  or lower(a.provider_health) is distinct from 'healthy' or a.last_synchronized_at is null or a.last_synchronized_at not between clock_timestamp()-interval '60 seconds' and clock_timestamp()+interval '5 seconds') then return false;end if;
 r:=a.policy_overrides->'owner_forex_phase3_trial';
 if r->>'schema' is distinct from 'owner-forex-phase3-trial/v1' or r->>'bundle' is distinct from 'OWNER_FOREX_PHASE3_TRIAL'
  or r->>'customer_id' is distinct from a.customer_id::text or r->>'execution_account_id' is distinct from a.id::text
  or r->>'authorized_by' is distinct from a.customer_id::text or r->>'provider_account_identity' is distinct from a.provider_account_identity
  or r->>'provider' is distinct from a.provider or r->>'environment' is distinct from a.environment
  or r->>'account_mode' is distinct from a.account_mode or r->>'policy_version' is distinct from a.policy_version
  or coalesce(r->>'profile_revision','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  or jsonb_typeof(r->'risk_pct') is distinct from 'number' or jsonb_typeof(r->'strategies') is distinct from 'array' then return false;end if;
 maximum:=case when a.environment='live' or a.account_mode='PROP_INSTANT' then .25 when a.account_mode='PERSONAL' then 2 else .5 end;
 if (r->>'risk_pct')::numeric not between .01 and maximum or jsonb_array_length(r->'strategies') not between 1 and 5
  or exists(select 1 from jsonb_array_elements(r->'strategies') s where not owner_forex_trial_strategy_valid(a.account_mode,s))
  or (select count(distinct s->>'id') from jsonb_array_elements(r->'strategies') s)<>jsonb_array_length(r->'strategies') then return false;end if;
 authorized:=(r->>'authorized_at')::timestamptz;expiry:=(r->>'expires_at')::timestamptz;
 if authorized is null or expiry is null or authorized>clock_timestamp() or expiry<=clock_timestamp() or expiry<=authorized or expiry>authorized+interval '30 days' then return false;end if;
 if public.execution_environment_permitted(a.id) is distinct from true then return false;end if;
 return exists(select 1 from phase_h_entitlements e join execution_entitlement_bindings b on b.entitlement_id=e.id and b.customer_id=e.customer_id
  where b.execution_account_id=a.id and b.customer_id=a.customer_id and b.state='ACTIVE' and e.execution_account_id=a.id
  and e.state='ACTIVE' and e.source<>'NOT_CONFIGURED' and e.valid_until>clock_timestamp());
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then return false;
end$$;

create function public.configure_owner_forex_phase3_trial(p_actor uuid,p_account uuid,p_profile jsonb) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare a connected_execution_accounts;proof jsonb;r jsonb;maximum numeric;expiry timestamptz;at timestamptz:=clock_timestamp();
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account and customer_id=p_actor for update;
 if not found or a.provider not in('MT5_PERSONAL','MT5_PROP') or a.environment not in('demo','live')
  or (a.provider='MT5_PERSONAL' and a.account_mode<>'PERSONAL')
  or (a.provider='MT5_PROP' and a.account_mode not in('PROP_EVALUATION','PROP_FUNDED','PROP_INSTANT'))
  or a.policy_version is null or a.policy_profile_id is null or a.credential_ref is null or a.credentials_verified_at is null
  or not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'OWNER_FOREX_ADMIN_ACCOUNT_REQUIRED';end if;
 if a.runtime_control not in('PAUSE_NEW_ENTRIES','MANAGE_ONLY','STOP_AFTER_FLAT','EMERGENCY_STOP') then raise exception 'PAUSE_ENTRIES_BEFORE_SWITCH';end if;
 if a.policy_overrides->'approved_prop_rules'->>'bundle'='CELL47_CRYPTO_PROP' or a.policy_overrides ? 'owner_crypto_personal_trial' then raise exception 'REMOVE_OTHER_TRIAL_PROFILE_FIRST';end if;
 if p_profile->>'schema' is distinct from 'owner-forex-phase3-trial/v1' or p_profile->>'bundle' is distinct from 'OWNER_FOREX_PHASE3_TRIAL'
  or jsonb_typeof(p_profile->'strategies') is distinct from 'array' or jsonb_typeof(p_profile->'risk_pct') is distinct from 'number' then raise exception 'OWNER_FOREX_TRIAL_PROFILE_REQUIRED';end if;
 if jsonb_array_length(p_profile->'strategies') not between 1 and 5
  or exists(select 1 from jsonb_array_elements(p_profile->'strategies') s where not owner_forex_trial_strategy_valid(a.account_mode,s))
  or (select count(distinct s->>'id') from jsonb_array_elements(p_profile->'strategies') s)<>jsonb_array_length(p_profile->'strategies') then raise exception 'OWNER_FOREX_FROZEN_STRATEGIES_REQUIRED';end if;
 maximum:=case when a.environment='live' or a.account_mode='PROP_INSTANT' then .25 when a.account_mode='PERSONAL' then 2 else .5 end;
 if (p_profile->>'risk_pct')::numeric not between .01 and maximum then raise exception 'OWNER_FOREX_TRIAL_RISK_LIMIT';end if;
 expiry:=(p_profile->>'expires_at')::timestamptz;
 if expiry is null or expiry<=at or expiry>at+interval '30 days' then raise exception 'OWNER_FOREX_TRIAL_FINITE_EXPIRY_REQUIRED';end if;
 select to_jsonb(s) into proof from mt5_account_snapshots s join mt5_accounts m on m.id=s.account_id and m.user_id=s.owner_id and m.bridge_id=s.bridge_id
  where s.account_id::text=a.provider_account_identity and s.owner_id=a.customer_id and m.credential_ref=a.credential_ref order by s.captured_at desc limit 1;
 if proof is null or proof->>'captured_at' is null or (proof->>'captured_at')::timestamptz not between at-interval '60 seconds' and at
  or upper(proof#>>'{terminal_identity,provider_environment}') is distinct from upper(a.environment)
  or proof#>>'{terminal_identity,hedging}' is distinct from 'true' or proof->>'terminal_authenticated' is distinct from 'true'
  or proof#>>'{read_status,positions}' is distinct from 'true' or proof#>>'{read_status,orders}' is distinct from 'true'
  or proof->'positions' is distinct from '[]'::jsonb or proof->'orders' is distinct from '[]'::jsonb then raise exception 'ACCOUNT_MUST_BE_CONFIRMED_FLAT';end if;
 if exists(select 1 from mt5_account_execution_truth t where t.execution_account_id=a.id and t.lifecycle_state not in('CLOSED','TP2_CLOSED','REJECTED'))
  or exists(select 1 from account_signal_authorization_jobs j where j.execution_account_id=a.id and j.dispatch_state in('CLAIMED','UNKNOWN')) then raise exception 'ACCOUNT_HAS_UNRESOLVED_EXECUTION';end if;
 r:=jsonb_build_object('schema','owner-forex-phase3-trial/v1','bundle','OWNER_FOREX_PHASE3_TRIAL','customer_id',a.customer_id,'execution_account_id',a.id,
  'provider_account_identity',a.provider_account_identity,'provider',a.provider,'environment',a.environment,'account_mode',a.account_mode,
  'policy_version',a.policy_version,'profile_revision',gen_random_uuid(),'authorized_by',p_actor,'authorized_at',at,'expires_at',expiry,
  'risk_pct',p_profile->'risk_pct','strategies',p_profile->'strategies');
 update account_signal_authorization_jobs set state='RECORDED',dispatch_state='EXPIRED',last_error='OWNER_FOREX_PROFILE_CHANGED',updated_at=at
  where execution_account_id=a.id and (state='PENDING' or dispatch_state='PENDING');
 update connected_execution_accounts set execution_enabled=false,policy_overrides=coalesce(policy_overrides,'{}'::jsonb)||jsonb_build_object('owner_forex_phase3_trial',r),updated_at=at where id=a.id;
 insert into phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata) values(a.customer_id,a.id,p_actor,'OWNER_FOREX_TRIAL_CONFIGURED',r);
 return jsonb_build_object('profile',r,'execution_enabled',false,'next_action','START_ACCOUNT');
end$$;

create function public.owner_forex_trial_entry_current(p_account uuid,p_signal uuid) returns boolean
language plpgsql security invoker set search_path=public,pg_temp as $$
declare a connected_execution_accounts;t owner_forex_trial_signals;r jsonb;frozen jsonb;c jsonb;s jsonb;plan jsonb;side numeric;distance numeric;actual_risk numeric;actual_reward numeric;at timestamptz:=clock_timestamp();
begin
 if public.owner_forex_phase3_trial_permitted(p_account) is distinct from true then return false;end if;
 select * into a from connected_execution_accounts where id=p_account; r:=a.policy_overrides->'owner_forex_phase3_trial';
 select * into t from owner_forex_trial_signals where id=p_signal and execution_account_id=a.id and customer_id=a.customer_id and profile_revision::text=r->>'profile_revision';
 if not found or t.created_at>at or t.expires_at<=at then return false;end if;
 s:=t.signal;c:=t.confirmation;plan:=t.strategy_plan;
 select value into frozen from jsonb_array_elements(r->'strategies') where value->>'id'=s->>'strategy_id';
 if frozen is null or s->>'source' is distinct from 'owner_trial' or s->>'status' is distinct from 'active' or s->>'market_type' is distinct from 'forex'
  or s->>'id' is distinct from t.id::text or s->>'customer_id' is distinct from a.customer_id::text or s->>'execution_account_id' is distinct from a.id::text
  or s->>'profile_revision' is distinct from r->>'profile_revision' or s->>'strategy_version' is distinct from frozen->>'version'
  or not coalesce(frozen->'symbols' ? (s->>'symbol'),false) or not coalesce(frozen->'timeframes' ? (s->>'timeframe'),false)
  or s->>'grade' is distinct from 'A' or (s->>'confidence_score')::numeric<(frozen->>'minScore')::numeric then return false;end if;
 if plan#>>'{identity,strategy_id}' is distinct from s->>'strategy_id' or plan#>>'{identity,strategy_version}' is distinct from s->>'strategy_version'
  or plan#>>'{identity,certification_status}' is distinct from 'RESEARCH' or plan#>>'{identity,publication_mode}' is distinct from 'SHADOW'
  or (plan#>>'{provenance,evaluated_at}')::timestamptz is distinct from t.created_at
  or plan#>>'{provenance,measured_release_id}' is not null or plan#>'{provenance,evaluated_parameters}' is distinct from frozen->'parameters'
  or plan#>'{provenance,owner_trial}' is distinct from jsonb_build_object('bundle','OWNER_FOREX_PHASE3_TRIAL','customer_id',a.customer_id,'execution_account_id',a.id,
   'profile_revision',t.profile_revision,'provider_account_identity',a.provider_account_identity,'environment',a.environment,'account_mode',a.account_mode)
  or plan#>>'{market_context,symbol}' is distinct from s->>'symbol' or plan#>>'{market_context,timeframe}' is distinct from s->>'timeframe'
  or plan#>>'{decision,qualified}' is distinct from 'true' or plan#>>'{decision,action}' is distinct from upper(s->>'direction')
  or plan#>'{risk_proposal,maximum_holding,bars}' is distinct from frozen->'maxBarsInTrade'
  or plan#>>'{risk_proposal,maximum_holding,timeframe}' is distinct from s->>'timeframe'
  or plan#>'{entry_plan,zone,low}' is distinct from s->'entry_low' or plan#>'{entry_plan,zone,high}' is distinct from s->'entry_high'
  or plan#>'{risk_proposal,initial_stop}' is distinct from s->'stop_loss' or plan#>'{risk_proposal,tp1}' is distinct from s->'tp1' or plan#>'{risk_proposal,tp2}' is distinct from s->'tp2'
  or (plan#>>'{entry_plan,expires_at}')::timestamptz is distinct from t.expires_at then return false;end if;
 if exists(select 1 from jsonb_each(jsonb_build_object('open',c->'bar_open_time','close',c->'bar_close_time','quote',c->'quote_observed_at','confirmed',c->'confirmed_at')) v where jsonb_typeof(v.value) is distinct from 'string' or nullif(trim(v.value#>>'{}'),'') is null) then return false;end if;
 if c->>'schema' is distinct from 'owner-forex-trial-confirmation/v1' or c->>'reason' is distinct from 'broker_closed_bar_and_quote'
  or c->>'signal_id' is distinct from t.id::text or c->>'symbol' is distinct from s->>'symbol' or c->>'timeframe' is distinct from s->>'timeframe'
  or nullif(c->>'feed_identity','') is null or nullif(c->>'data_account_id','') is null or nullif(c->>'bridge_id','') is null or nullif(c->>'broker_symbol','') is null
  or c->>'source' is distinct from 'mt5_hashibridge:'||(c->>'feed_identity') or plan#>>'{provenance,market_data_source}' is distinct from c->>'source'
  or plan#>>'{provenance,candle_boundary,closed_only}' is distinct from 'true' or plan#>>'{provenance,candle_boundary,last_open_time}' is distinct from c->>'bar_open_time'
  or (c->>'bar_close_time')::timestamptz is distinct from ((c->>'bar_open_time')::timestamptz+(case when s->>'timeframe'='1h' then interval '1 hour' else interval '15 minutes' end))
  or (c->>'bar_close_time')::timestamptz>t.created_at or t.expires_at>(c->>'bar_close_time')::timestamptz+interval '90 seconds'
  or t.expires_at>(r->>'expires_at')::timestamptz or (c->>'confirmed_at')::timestamptz not between t.created_at and at
  or (c->>'quote_observed_at')::timestamptz<(c->>'bar_close_time')::timestamptz
  or (c->>'quote_observed_at')::timestamptz not between at-interval '30 seconds' and (c->>'confirmed_at')::timestamptz
  or c->'bar_close_price' is distinct from s->'entry_low' then return false;end if;
 if exists(select 1 from jsonb_each(jsonb_build_object('entry',s->'entry_low','high',s->'entry_high','stop',s->'stop_loss','tp1',s->'tp1','tp2',s->'tp2','bid',c->'bid','ask',c->'ask','price',c->'price','confidence',s->'confidence_score')) v
  where jsonb_typeof(v.value) is distinct from 'number' or (v.value#>>'{}')::numeric<=0) then return false;end if;
 side:=case when s->>'direction'='buy' then 1 when s->>'direction'='sell' then -1 else 0 end;
 distance:=side*((s->>'entry_low')::numeric-(s->>'stop_loss')::numeric);actual_risk:=side*((c->>'price')::numeric-(s->>'stop_loss')::numeric);actual_reward:=side*((s->>'tp2')::numeric-(c->>'price')::numeric);
 return side<>0 and distance>0 and actual_risk>0 and (s->>'entry_high')::numeric>=(s->>'entry_low')::numeric and (c->>'ask')::numeric>=(c->>'bid')::numeric
  and (c->>'price')::numeric=(case when side=1 then (c->>'ask')::numeric else (c->>'bid')::numeric end)
  and actual_reward/actual_risk>=(frozen->>'minRiskReward')::numeric and abs((c->>'price')::numeric-(s->>'entry_low')::numeric)<=.15*distance
  and (c->>'ask')::numeric-(c->>'bid')::numeric<=.1*distance;
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range or division_by_zero then return false;
end$$;

create function public.publish_owner_forex_trial_signal(p_account uuid,p_revision uuid,p_signal jsonb,p_plan jsonb,p_confirmation jsonb) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare a connected_execution_accounts;t owner_forex_trial_signals;key text:=p_signal->>'signal_identity';new_id uuid:=gen_random_uuid();r jsonb;created timestamptz;expires timestamptz;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account for update;
 if not found or public.owner_forex_phase3_trial_permitted(a.id) is distinct from true then raise exception 'CURRENT_OWNER_FOREX_TRIAL_REQUIRED';end if;
 r:=a.policy_overrides->'owner_forex_phase3_trial';
 if p_revision::text is distinct from r->>'profile_revision' or key is null or length(key) not between 1 and 500 then raise exception 'OWNER_FOREX_SIGNAL_IDENTITY_REQUIRED';end if;
 select * into t from owner_forex_trial_signals where execution_account_id=a.id and profile_revision=p_revision and signal_identity=key;
 if found then return jsonb_build_object('id',t.id,'state','DUPLICATE');end if;
 created:=(p_signal->>'created_at')::timestamptz;expires:=(p_signal->>'expires_at')::timestamptz;
 insert into owner_forex_trial_signals(id,customer_id,execution_account_id,profile_revision,signal_identity,signal,strategy_plan,confirmation,created_at,expires_at)
 values(new_id,a.customer_id,a.id,p_revision,key,p_signal||jsonb_build_object('id',new_id),p_plan,p_confirmation||jsonb_build_object('signal_id',new_id),created,expires);
 if public.owner_forex_trial_entry_current(a.id,new_id) is distinct from true then raise exception 'OWNER_FOREX_PRIVATE_ENTRY_LINEAGE_REQUIRED';end if;
 insert into account_signal_authorization_jobs(customer_id,execution_account_id,signal_id,policy_version) values(a.customer_id,a.id,new_id,a.policy_version)
  on conflict(execution_account_id,signal_id,policy_version) do nothing;
 return jsonb_build_object('id',new_id,'state','PUBLISHED');
end$$;

create function public.revoke_owner_forex_phase3_trial(p_actor uuid,p_account uuid) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare a connected_execution_accounts;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account and customer_id=p_actor for update;
 if not found or a.provider not in('MT5_PERSONAL','MT5_PROP') or not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'OWNER_FOREX_ADMIN_ACCOUNT_REQUIRED';end if;
 update connected_execution_accounts set execution_enabled=false,runtime_control='PAUSE_NEW_ENTRIES',policy_overrides=policy_overrides-'owner_forex_phase3_trial',updated_at=clock_timestamp() where id=a.id;
 update account_signal_authorization_jobs j set state='RECORDED',dispatch_state='EXPIRED',last_error='OWNER_FOREX_TRIAL_REVOKED',updated_at=clock_timestamp()
  where j.execution_account_id=a.id and j.signal_id in(select id from owner_forex_trial_signals where execution_account_id=a.id)
   and (j.state='PENDING' or j.dispatch_state='PENDING');
 insert into phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata) values(a.customer_id,a.id,p_actor,'OWNER_FOREX_TRIAL_REVOKED',jsonb_build_object('profile_revision',a.policy_overrides#>>'{owner_forex_phase3_trial,profile_revision}','protection_unchanged',true));
 return jsonb_build_object('execution_account_id',a.id,'execution_enabled',false,'runtime_control','PAUSE_NEW_ENTRIES','protection_unchanged',true);
end$$;


create function public.load_owner_forex_trial_authorization_input(p_customer_id uuid,p_account_id uuid,p_signal_id uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare a connected_execution_accounts;private_row owner_forex_trial_signals;s signals;c provider_connections;b account_brain_assignments;proof jsonb;strategy jsonb;qualified jsonb;binding jsonb;e jsonb;history jsonb;result jsonb;execution_product text;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account_id and customer_id=p_customer_id;
 if not found then raise exception 'ACCOUNT_OWNERSHIP_REQUIRED';end if;
 if public.owner_forex_phase3_trial_permitted(a.id) is distinct from true then raise exception 'CURRENT_OWNER_FOREX_TRIAL_REQUIRED';end if;
 select * into private_row from owner_forex_trial_signals where id=p_signal_id and execution_account_id=a.id and customer_id=a.customer_id;
 if not found or private_row.profile_revision::text is distinct from a.policy_overrides#>>'{owner_forex_phase3_trial,profile_revision}' then raise exception 'OWNER_FOREX_PRIVATE_SIGNAL_REQUIRED';end if;
 select * into s from jsonb_populate_record(null::signals,private_row.signal);
 select * into c from provider_connections where execution_account_id=a.id and customer_id=a.customer_id;
 select * into b from account_brain_assignments where execution_account_id=a.id and customer_id=a.customer_id and superseded_at is null;
 execution_product:=case when upper(a.provider) like 'MT5_%' then 'FOREX_' else 'CRYPTO_' end||case when a.account_mode='PERSONAL' then 'PERSONAL' else 'PROP' end;
 strategy:=private_row.strategy_plan;
 select to_jsonb(x) into proof from account_policy_evidence x where execution_account_id=a.id and customer_id=a.customer_id and execution_instance_id=a.execution_instance_id and credential_ref=a.credential_ref and provider=upper(a.provider) and symbol=s.symbol order by observed_at desc limit 1;
 select jsonb_build_object('closed',coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from crypto_account_execution_truth t where t.customer_id=a.customer_id and t.execution_account_id=a.id and t.lifecycle_state='CLOSED'),'[]'::jsonb),'mt5_closed',coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from mt5_account_execution_truth t where t.customer_id=a.customer_id and t.execution_account_id=a.id and t.lifecycle_state in('TP2_CLOSED','CLOSED')),'[]'::jsonb),'outcomes',coalesce((select jsonb_agg(to_jsonb(o) order by o.id) from account_closed_provider_outcomes o where o.customer_id=a.customer_id and o.execution_account_id=a.id),'[]'::jsonb)) into history;
 select to_jsonb(h) into e from execution_entitlement_bindings x join phase_h_entitlements h on h.id=x.entitlement_id and h.customer_id=x.customer_id where x.customer_id=a.customer_id and x.execution_account_id=a.id and x.state='ACTIVE' and h.state in('ACTIVE','TRIAL','GRACE') and h.source<>'NOT_CONFIGURED' and (h.valid_until is null or h.valid_until>now()) limit 1;
 result:=jsonb_build_object('measured_release',null::jsonb,'account',to_jsonb(a)-array['credential_ref'],'signal',private_row.signal,'assignment',to_jsonb(b),'connection',to_jsonb(c)-array['secret_reference'],'policy',a.policy_overrides->'base_policy','context',proof->'account_context','observed_at',coalesce(proof->>'observed_at',proof->>'captured_at'),'contract',proof->'contract_specification','routing_policy',proof->'routing_policy','capabilities',proof->'capabilities','strategy_plan',strategy,'qualified_set',qualified,'provisioning',binding,'product',execution_product,'entitlement',jsonb_build_object('state',case when e is null then 'INACTIVE' else 'ACTIVE' end,'expiresAt',e->>'valid_until'),'history_fingerprint',encode(sha256(convert_to(history::text,'UTF8')),'hex'),'pending_orders',(proof->>'pending_orders')::integer,'active_symbol_conflict',exists(select 1 from execution_orders x where x.customer_id=a.customer_id and x.account_id=a.account_id::text and x.symbol=s.symbol and x.status in('entry_submitted','entry_filled','protected','protected_native','partially_closed','protection_pending','protection_failed')));
 result:=result||jsonb_build_object('admission','OWNER_FOREX_PHASE3_TRIAL','owner_trial_profile',a.policy_overrides->'owner_forex_phase3_trial','owner_trial_confirmation',private_row.confirmation,'owner_trial_permitted',public.owner_forex_phase3_trial_permitted(a.id),'live_authorization',(select to_jsonb(p) from account_live_permissions p where p.execution_account_id=a.id and p.customer_id=a.customer_id and p.revoked_at is null and p.expires_at>now()));
 return result||jsonb_build_object('evidence_hash',encode(sha256(convert_to(result::text,'UTF8')),'hex'));
end$$;

create function public.assert_owner_forex_trial_lineage(p_evidence jsonb) returns void
language plpgsql security invoker set search_path=public,pg_temp as $$
declare a connected_execution_accounts;t owner_forex_trial_signals;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=(p_evidence#>>'{account,id}')::uuid and customer_id=(p_evidence#>>'{account,customer_id}')::uuid;
 if not found or public.owner_forex_trial_entry_current(a.id,(p_evidence#>>'{signal,id}')::uuid) is distinct from true then raise exception 'CURRENT_OWNER_FOREX_PRIVATE_ENTRY_REQUIRED';end if;
 select * into t from owner_forex_trial_signals where id=(p_evidence#>>'{signal,id}')::uuid and execution_account_id=a.id and customer_id=a.customer_id;
 if not found or p_evidence->>'admission' is distinct from 'OWNER_FOREX_PHASE3_TRIAL' or p_evidence->>'owner_trial_permitted' is distinct from 'true'
  or p_evidence->'owner_trial_profile' is distinct from a.policy_overrides->'owner_forex_phase3_trial'
  or p_evidence->'signal' is distinct from t.signal or p_evidence->'strategy_plan' is distinct from t.strategy_plan
  or p_evidence->'owner_trial_confirmation' is distinct from t.confirmation
  or coalesce(p_evidence->'measured_release','null'::jsonb)<>'null'::jsonb or coalesce(p_evidence->'qualified_set','null'::jsonb)<>'null'::jsonb then raise exception 'OWNER_FOREX_PRIVATE_LINEAGE_MISMATCH';end if;
end$$;

-- Existing measured execution remains the default path. Private IDs resolve only
-- through their exact account; neither a public promotion nor a qualified set is invented.
do $patch$ declare definition text;target text;
begin
 definition:=pg_get_functiondef('public.load_production_account_authorization_input(uuid,uuid,uuid)'::regprocedure);
 target:='select * into a from connected_execution_accounts where id=p_account_id and customer_id=p_customer_id;';
 if position(target in definition)=0 then raise exception 'OWNER_TRIAL_LOADER_PATCH_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,'if exists(select 1 from public.owner_forex_trial_signals where id=p_signal_id) then return public.load_owner_forex_trial_authorization_input(p_customer_id,p_account_id,p_signal_id);end if; '||target);
 target:='select * into s from signals where id=p_signal_id and source=''scanner'' and signal_identity is not null;';
 if position(target in definition)=0 then raise exception 'OWNER_TRIAL_PUBLIC_SIGNAL_PATCH_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,'if a.policy_overrides ? ''owner_forex_phase3_trial'' then raise exception ''OWNER_FOREX_PRIVATE_SIGNAL_REQUIRED'';end if; '||target);
 execute definition;
 definition:=pg_get_functiondef('public.commit_production_account_authorization(uuid,uuid,uuid,text,text,jsonb,jsonb)'::regprocedure);
 target:='perform assert_measured_execution_lineage(fresh);';
 if position(target in definition)=0 then raise exception 'OWNER_TRIAL_COMMIT_PATCH_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,'if fresh->>''admission''=''OWNER_FOREX_PHASE3_TRIAL'' then perform public.assert_owner_forex_trial_lineage(fresh); if risk>(fresh#>>''{owner_trial_profile,risk_pct}'')::numeric then raise exception ''OWNER_FOREX_TRIAL_RISK_LIMIT'';end if; else '||target||' end if;');
 execute definition;
end $patch$;

-- START retains existing access, health, acknowledgement and reconciliation checks,
-- then activates only this owner's explicit profile and the paired native terminal.
do $patch$ declare definition text;target text;
begin
 definition:=pg_get_functiondef('public.set_customer_account_runtime(uuid,uuid,uuid,text)'::regprocedure);
 target:='product:=case when upper(a.provider) like ''MT5%'' then ''FOREX_'' else ''CRYPTO_'' end||case when a.account_mode=''PERSONAL'' then ''PERSONAL'' else ''PROP'' end;';
 if position(target in definition)=0 then raise exception 'OWNER_TRIAL_START_PATCH_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,$start$
 if a.policy_overrides ? 'owner_forex_phase3_trial' then
  if p_actor_id<>a.customer_id or public.owner_forex_phase3_trial_permitted(a.id,false) is distinct from true then raise exception 'CURRENT_OWNER_FOREX_TRIAL_REQUIRED';end if;
  update mt5_accounts m set execution_enabled=true,operational=true where m.id::text=a.provider_account_identity and m.user_id=a.customer_id and m.credential_ref=a.credential_ref
   and m.provider_health='healthy' and m.last_heartbeat_at>clock_timestamp()-interval '45 seconds'
   and exists(select 1 from mt5_bridge_registry b where b.bridge_id=m.bridge_id and b.revoked_at is null and b.lease_expires_at>clock_timestamp() and b.status in('online','healthy'));
  if not found then raise exception 'CURRENT_PAIRED_TERMINAL_REQUIRED';end if;
  perform public.provision_forward_adoption_policy(a.id,p_actor_id);
  update connected_execution_accounts set runtime_control=p_control,execution_enabled=true,updated_at=clock_timestamp() where id=a.id;
  insert into phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata) values(a.customer_id,a.id,p_actor_id,'ACCOUNT_RUNTIME_CONTROL',jsonb_build_object('control',p_control,'bundle','OWNER_FOREX_PHASE3_TRIAL','profile_revision',a.policy_overrides#>>'{owner_forex_phase3_trial,profile_revision}','protection_unchanged',true));
  return jsonb_build_object('execution_account_id',a.id,'runtime_control',p_control,'protection_enabled',true);
 end if;
$start$||target);
 execute definition;
 definition:=pg_get_functiondef('public.enqueue_production_account_authorizations()'::regprocedure);
 target:='and not (coalesce(a.policy_overrides,''{}''::jsonb) ? ''owner_crypto_personal_trial'')';
 if position(target in definition)=0 then raise exception 'OWNER_TRIAL_QUEUE_PATCH_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,target||' and not (coalesce(a.policy_overrides,''{}''::jsonb) ? ''owner_forex_phase3_trial'')');
 execute definition;
end $patch$;

create or replace function public.claim_account_dispatch(p_limit integer default 10) returns setof public.account_signal_authorization_jobs
language plpgsql security invoker set search_path=public,pg_temp as $$begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 update account_signal_authorization_jobs set dispatch_state='UNKNOWN',last_error='DISPATCH_RESULT_REQUIRES_RECONCILIATION' where dispatch_state='CLAIMED' and dispatch_claimed_at<clock_timestamp()-interval '2 minutes';
 update account_signal_authorization_jobs j set dispatch_state='EXPIRED' from signals s where j.signal_id=s.id and j.dispatch_state='PENDING' and (s.expires_at<=clock_timestamp() or s.status<>'active');
 update account_signal_authorization_jobs j set state='RECORDED',dispatch_state='EXPIRED',last_error='PRIVATE_TRIAL_ENTRY_EXPIRED',updated_at=clock_timestamp()
  from owner_forex_trial_signals t where j.signal_id=t.id and j.execution_account_id=t.execution_account_id and (j.state='PENDING' or j.dispatch_state='PENDING') and t.expires_at<=clock_timestamp();
 return query update account_signal_authorization_jobs j set dispatch_state='CLAIMED',dispatch_claimed_at=clock_timestamp() where j.id in(
 select x.id from account_signal_authorization_jobs x join execution_account_policy_decisions d on d.id=x.decision_id and d.execution_account_id=x.execution_account_id and d.customer_id=x.customer_id
 left join signals s on s.id=x.signal_id join connected_execution_accounts a on a.id=x.execution_account_id and a.customer_id=x.customer_id
 where x.state='RECORDED' and x.dispatch_state='PENDING' and d.decision in('ALLOW','REDUCE')
 and ((not(a.policy_overrides ? 'owner_forex_phase3_trial') and s.status='active' and s.expires_at>clock_timestamp())
  or (s.id is null and public.owner_forex_trial_entry_current(a.id,x.signal_id)))
 and not (coalesce(a.policy_overrides,'{}'::jsonb) ? 'owner_crypto_personal_trial') and a.enabled and a.execution_enabled and a.runtime_control in('START','RESUME') and public.execution_environment_permitted(a.id) is true
 and not exists(select 1 from account_signal_authorization_jobs busy where busy.execution_account_id=x.execution_account_id and busy.dispatch_state in('CLAIMED','UNKNOWN'))
 and not exists(select 1 from account_signal_authorization_jobs earlier where earlier.execution_account_id=x.execution_account_id and earlier.dispatch_state='PENDING' and earlier.state='RECORDED' and (earlier.updated_at,earlier.id)<(x.updated_at,x.id))
 order by x.updated_at,x.id for update of x skip locked limit least(greatest(p_limit,1),25)
 ) returning j.*;
end$$;

-- Private closed-bar/quote confirmation substitutes only for public publication.
-- The same environment/live capital and finite account access checks still run.
do $patch$ declare definition text;start_at integer;end_at integer;target text;begin
 definition:=pg_get_functiondef('public.assert_confirmed_account_entry(uuid,uuid,uuid)'::regprocedure);
 start_at:=position('if not exists(select 1 from conditional_execution_links l join signals s' in definition);
 end_at:=position('if not exists(select 1 from execution_entitlement_bindings b join phase_h_entitlements e' in definition);
 if start_at=0 or end_at<=start_at then raise exception 'OWNER_TRIAL_CONFIRMATION_PATCH_TARGET_REQUIRED';end if;
 target:=substring(definition from start_at for end_at-start_at);
 definition:=replace(definition,target,'if exists(select 1 from public.owner_forex_trial_signals where id=p_signal) then if not exists(select 1 from public.owner_forex_trial_signals where id=p_signal and customer_id=p_customer and execution_account_id=p_account) or public.owner_forex_trial_entry_current(p_account,p_signal) is distinct from true then raise exception ''CURRENT_OWNER_FOREX_PRIVATE_ENTRY_REQUIRED'';end if; else '||target||' end if; ');
 execute definition;
 definition:=pg_get_functiondef('public.claim_mt5_command(uuid,uuid,text,text)'::regprocedure);
 target:='JOIN public.signals s ON s.id=d.signal_id';
 if position(target in definition)=0 then raise exception 'OWNER_TRIAL_MT5_CLAIM_PATCH_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,'LEFT JOIN public.signals s ON s.id=d.signal_id');
 start_at:=position('AND s.mode_slug=''conditional_execution''' in definition);
 end_at:=position('AND c.payload->>''certified''' in definition);
 if start_at=0 or end_at<=start_at then raise exception 'OWNER_TRIAL_MT5_CONFIRMATION_PATCH_TARGET_REQUIRED';end if;
 -- Keep the closing parenthesis for EXISTS and wrap just the public signal checks.
 target:=substring(definition from start_at for end_at-start_at);
 definition:=replace(definition,target,$claim$
 AND ((s.mode_slug='conditional_execution' AND EXISTS(SELECT 1 FROM public.conditional_execution_links l WHERE l.signal_id=s.id AND l.state='PROJECTED')
  AND s.source='scanner' AND s.status='active' AND s.expires_at>clock_timestamp()
  AND EXISTS(SELECT 1 FROM public.signal_updates u WHERE u.signal_id=s.id AND u.new_status='active' AND u.reason IN('entry_trigger','candle_entry_trigger','conditional_close_confirmed') AND u.price>0 AND u.price::text NOT IN('NaN','Infinity','-Infinity') AND u.created_at>=s.created_at AND u.created_at<=clock_timestamp() AND u.created_at<s.expires_at)
  AND NOT EXISTS(SELECT 1 FROM public.connected_execution_accounts a WHERE a.id=d.execution_account_id AND a.policy_overrides ? 'owner_forex_phase3_trial'))
 OR (s.id IS NULL AND public.owner_forex_trial_entry_current(d.execution_account_id,d.signal_id)))
 )
$claim$);
 execute definition;
end $patch$;

revoke all on function public.owner_forex_trial_strategy_valid(text,jsonb),public.owner_forex_phase3_trial_permitted(uuid,boolean),public.configure_owner_forex_phase3_trial(uuid,uuid,jsonb),public.owner_forex_trial_entry_current(uuid,uuid),public.publish_owner_forex_trial_signal(uuid,uuid,jsonb,jsonb,jsonb),public.revoke_owner_forex_phase3_trial(uuid,uuid),public.load_owner_forex_trial_authorization_input(uuid,uuid,uuid),public.assert_owner_forex_trial_lineage(jsonb) from public,anon,authenticated;
grant execute on function public.owner_forex_trial_strategy_valid(text,jsonb),public.owner_forex_phase3_trial_permitted(uuid,boolean),public.configure_owner_forex_phase3_trial(uuid,uuid,jsonb),public.owner_forex_trial_entry_current(uuid,uuid),public.publish_owner_forex_trial_signal(uuid,uuid,jsonb,jsonb,jsonb),public.revoke_owner_forex_phase3_trial(uuid,uuid),public.load_owner_forex_trial_authorization_input(uuid,uuid,uuid),public.assert_owner_forex_trial_lineage(jsonb) to service_role;
commit;
