begin;

-- Private owner testing is a distinct use of the source, not a commercial
-- permission. It never writes ai_market_rights and can never feed a channel.
create function hashibot_private.ai_source_use_valid(u jsonb) returns boolean
language sql immutable set search_path=pg_catalog as $$
 select coalesce(u='{"kind":"COMMERCIAL"}'::jsonb or
  (u=jsonb_build_object('kind','PRIVATE_OWNER_DEMO','scopeId',u->>'scopeId')
   and u->>'scopeId'~'^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$'),false)
$$;
alter table public.ai_opportunity_program add column source_use jsonb not null default '{"kind":"COMMERCIAL"}'
 check(hashibot_private.ai_source_use_valid(source_use));
create table hashibot_private.ai_private_owner_demo_scopes(
 id uuid primary key default gen_random_uuid(),owner_id uuid not null references auth.users(id),
 execution_account_id uuid not null references public.connected_execution_accounts(id),
 execution_instance_id uuid not null,credential_ref text not null,provider_account_id text not null,
 provider_account_identity text not null,created_at timestamptz not null default now(),
 valid_until timestamptz not null,reference text not null check(length(reference) between 6 and 300),
 revoked_at timestamptz,check(valid_until>created_at),check(revoked_at is null or revoked_at>=created_at)
);
alter table hashibot_private.ai_private_owner_demo_scopes enable row level security;
revoke all on hashibot_private.ai_private_owner_demo_scopes from public,anon,authenticated,service_role;
create function hashibot_private.ai_private_demo_scope_immutable() returns trigger language plpgsql
set search_path=pg_catalog as $$begin
 if tg_op='DELETE' or to_jsonb(new)-'revoked_at' is distinct from to_jsonb(old)-'revoked_at'
  or old.revoked_at is not null or new.revoked_at is null or new.revoked_at>clock_timestamp() then
  raise exception 'AI_PRIVATE_SCOPE_IDENTITY_IMMUTABLE';end if;
 return new;
end$$;
create trigger ai_private_demo_scope_immutable before update or delete on hashibot_private.ai_private_owner_demo_scopes
 for each row execute function hashibot_private.ai_private_demo_scope_immutable();

-- Read-only SHADOW research can use a verified paused account. Execution still
-- needs its separate start, risk acknowledgement, entitlement and all entry guards.
create function hashibot_private.ai_private_demo_scope_current(u jsonb,p_account uuid default null,p_execution boolean default false)
returns boolean language plpgsql stable set search_path=pg_catalog,public,hashibot_private as $$
declare s ai_private_owner_demo_scopes;a connected_execution_accounts;proof jsonb;t timestamptz:=clock_timestamp();begin
 if ai_source_use_valid(u) is distinct from true or u->>'kind'<>'PRIVATE_OWNER_DEMO' then return false;end if;
 select * into s from ai_private_owner_demo_scopes where id=(u->>'scopeId')::uuid;
 if not found or s.revoked_at is not null or s.created_at>t or s.valid_until<=t
  or (p_account is not null and p_account<>s.execution_account_id)
  or not exists(select 1 from hashibot_profiles where id=s.owner_id and role='admin') then return false;end if;
 select * into a from connected_execution_accounts where id=s.execution_account_id and customer_id=s.owner_id;
 if not found or a.account_mode is distinct from 'PERSONAL' or lower(a.provider) is distinct from 'bybit'
  or a.environment is distinct from 'demo' or not coalesce(a.enabled,false) or not coalesce(a.monitor_enabled,false)
  or a.launch_archived_at is not null or a.execution_instance_id is distinct from s.execution_instance_id
  or a.credential_ref is distinct from s.credential_ref or a.account_id is distinct from s.provider_account_id
  or a.provider_account_identity is distinct from s.provider_account_identity
  or a.credentials_verified_at is null or a.credentials_verified_at>t
  or lower(a.provider_health) is distinct from 'healthy' or a.last_synchronized_at is null
  or a.last_synchronized_at not between t-interval '5 minutes' and t
  or a.policy_overrides#>>'{ai_execution,schema}' is distinct from 'ai-execution-account/v1'
  or a.policy_overrides#>>'{ai_execution,source}' is distinct from 'AI_ONLY'
  or a.policy_overrides#>>'{ai_execution,market}' is distinct from 'crypto'
  or public.execution_environment_permitted(a.id) is distinct from true then return false;end if;
 if not exists(select 1 from execution_entitlement_bindings b join phase_h_entitlements e
  on e.id=b.entitlement_id and e.customer_id=b.customer_id
  where b.execution_account_id=a.id and e.execution_account_id=a.id and b.customer_id=a.customer_id and b.state='ACTIVE'
   and e.state in('ACTIVE','TRIAL','GRACE') and e.source='OWNER_DEMO'
   and (e.valid_until is null or e.valid_until>t)) then return false;end if;
 select account_state into proof from execution_account_runtime_proof r
  where r.customer_id=a.customer_id and r.account_id=a.account_id and lower(r.provider)='bybit'
   and r.execution_instance_id=a.execution_instance_id and r.credential_ref=a.credential_ref
   and lower(r.environment)='demo' and r.monitor_status='healthy'
   and r.observed_at between t-interval '5 minutes' and t order by r.observed_at desc limit 1;
 if proof is null or public.ai_bybit_usdt_finance(proof) is null then return false;end if;
 if p_execution and (not coalesce(a.execution_enabled,false) or a.runtime_control is null or a.runtime_control not in('START','RESUME')
  or a.policy_overrides#>>'{ai_execution,enabled}' is distinct from 'true' or a.policy_overrides?'ai_objective_stop'
  or hashibot_private.ai_baseline_ready(a) is distinct from true) then return false;end if;
 return true;
exception when others then return false;
end$$;

-- Existing program edits preserve the selected use. Source changes use the
-- explicit owner RPC below, and clearing a private scope always switches OFF.
alter function public.save_ai_opportunity_program(uuid,integer,jsonb,jsonb) rename to save_ai_opportunity_program_before_private_source;
revoke all on function public.save_ai_opportunity_program_before_private_source(uuid,integer,jsonb,jsonb) from public,anon,authenticated,service_role;
create function public.save_ai_opportunity_program(p_actor uuid,p_expected_version integer,p_program jsonb,p_roster jsonb default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,hashibot_private as $$
declare g ai_opportunity_program;s ai_private_owner_demo_scopes;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into g from ai_opportunity_program where id=1 for update;
 if p_program?'source_use' and p_program->'source_use' is distinct from g.source_use then raise exception 'AI_SOURCE_USE_SETUP_REQUIRED';end if;
 if g.source_use->>'kind'='PRIVATE_OWNER_DEMO' then
  select * into s from ai_private_owner_demo_scopes where id=(g.source_use->>'scopeId')::uuid;
  if s.owner_id is distinct from p_actor then raise exception 'PRIVATE_DEMO_OWNER_REQUIRED';end if;
  if p_program->>'mode' is distinct from 'OFF' and
   (not g.bybit_first or (case when p_program?'enabled_markets' then p_program->'enabled_markets' else to_jsonb(g.enabled_markets) end) is distinct from '["crypto"]'::jsonb
    or ai_private_demo_scope_current(g.source_use) is distinct from true
    or (p_program->>'valid_until')::timestamptz>s.valid_until) then raise exception 'PRIVATE_DEMO_SOURCE_SCOPE_REQUIRED';end if;
 end if;
 return public.save_ai_opportunity_program_before_private_source(p_actor,p_expected_version,p_program-'source_use',p_roster);
end$$;

create function public.admin_set_ai_private_owner_demo(p_actor uuid,p_account uuid,p_expected_version integer,p_mode text,p_valid_until timestamptz,p_reference text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,hashibot_private as $$
declare a connected_execution_accounts;g ai_opportunity_program;s ai_private_owner_demo_scopes;u jsonb;r jsonb;t timestamptz:=clock_timestamp();begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from hashibot_profiles where id=p_actor and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 select * into g from ai_opportunity_program where id=1 for update;
 if g.version is distinct from p_expected_version then raise exception 'AI_OPPORTUNITY_PROGRAM_CHANGED_RELOAD_REQUIRED';end if;
 if not g.bybit_first or p_mode is null or p_mode not in('SHADOW','PUBLISH') or p_valid_until is null or p_valid_until<=t or p_valid_until>t+interval '30 days'
  or p_reference is null or length(p_reference) not between 6 and 300 then raise exception 'PRIVATE_DEMO_SETUP_INVALID';end if;
 select * into a from connected_execution_accounts where id=p_account and customer_id=p_actor for update;
 if not found or coalesce(a.execution_enabled,false) or a.runtime_control is distinct from 'PAUSE_NEW_ENTRIES' then raise exception 'OWNED_PAUSED_DEMO_REQUIRED';end if;
 perform public.ai_native_ledger_scope(a.id,a.customer_id);
 if not exists(select 1 from (select proof.* from execution_account_runtime_proof proof where proof.customer_id=a.customer_id and proof.account_id=a.account_id
  and lower(proof.provider)='bybit' and proof.execution_instance_id=a.execution_instance_id and proof.credential_ref=a.credential_ref
  and lower(proof.environment)='demo' and proof.monitor_status='healthy' and proof.observed_at<=t order by proof.observed_at desc limit 1) proof
  where proof.observed_at>=t-interval '30 seconds' and proof.account_state->>'flat_verified'='true'
  and public.ai_bybit_usdt_finance(proof.account_state) is not null) then raise exception 'CURRENT_FLAT_NATIVE_BASELINE_REQUIRED';end if;
 insert into ai_private_owner_demo_scopes(owner_id,execution_account_id,execution_instance_id,credential_ref,provider_account_id,provider_account_identity,created_at,valid_until,reference)
 values(p_actor,a.id,a.execution_instance_id,a.credential_ref,a.account_id,a.provider_account_identity,t,p_valid_until,p_reference) returning * into s;
 u:=jsonb_build_object('kind','PRIVATE_OWNER_DEMO','scopeId',s.id);
 if ai_private_demo_scope_current(u) is distinct from true then raise exception 'PRIVATE_DEMO_SOURCE_SCOPE_REQUIRED';end if;
 update ai_private_owner_demo_scopes set revoked_at=t where id::text=g.source_use->>'scopeId' and revoked_at is null;
 update ai_opportunity_program set source_use=u where id=1;
 r:=public.save_ai_opportunity_program(p_actor,p_expected_version,jsonb_build_object('mode',p_mode,'enabled_markets',jsonb_build_array('crypto'),'valid_until',p_valid_until));
 insert into phase_o_audit(actor_id,event_type,entity_type,entity_id,safe_metadata)
 values(p_actor,'AI_PRIVATE_OWNER_DEMO_CONFIGURED','AI_OPPORTUNITY_PROGRAM','1',jsonb_build_object('source_use',u,'execution_account_id',a.id,'mode',p_mode,'valid_until',p_valid_until,'reference',p_reference,'commercial_permission_granted',false,'account_execution_started',false));
 return r;
end$$;
create function public.admin_clear_ai_private_owner_demo(p_actor uuid,p_expected_version integer,p_reference text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,hashibot_private as $$
declare g ai_opportunity_program;s ai_private_owner_demo_scopes;r jsonb;t timestamptz:=clock_timestamp();begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from hashibot_profiles where id=p_actor and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 select * into g from ai_opportunity_program where id=1 for update;
 if g.version is distinct from p_expected_version then raise exception 'AI_OPPORTUNITY_PROGRAM_CHANGED_RELOAD_REQUIRED';end if;
 if g.source_use->>'kind' is distinct from 'PRIVATE_OWNER_DEMO' or p_reference is null or length(p_reference) not between 6 and 300 then raise exception 'PRIVATE_DEMO_SETUP_INVALID';end if;
 select * into s from ai_private_owner_demo_scopes where id=(g.source_use->>'scopeId')::uuid;
 if s.owner_id is distinct from p_actor then raise exception 'PRIVATE_DEMO_OWNER_REQUIRED';end if;
 r:=public.save_ai_opportunity_program(p_actor,p_expected_version,'{"mode":"OFF"}');
 update ai_private_owner_demo_scopes set revoked_at=t where id=s.id and revoked_at is null;
 update ai_opportunity_program set source_use='{"kind":"COMMERCIAL"}' where id=1;
 insert into phase_o_audit(actor_id,event_type,entity_type,entity_id,safe_metadata)
 values(p_actor,'AI_PRIVATE_OWNER_DEMO_CLEARED','AI_OPPORTUNITY_PROGRAM','1',jsonb_build_object('scope_id',s.id,'reference',p_reference,'source_mode','OFF','commercial_permission_granted',false));
 return jsonb_set(r,'{program}',(select to_jsonb(p) from ai_opportunity_program p where id=1));
end$$;

-- A private claim never uses enabled VIP rooms or another account as demand.
alter function public.ai_consumer_profile_demand(boolean) rename to ai_consumer_profile_demand_before_private_source;
revoke all on function public.ai_consumer_profile_demand_before_private_source(boolean) from public,anon,authenticated,service_role;
create function public.ai_consumer_profile_demand(p_shadow boolean default false) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,hashibot_private as $$
declare g ai_opportunity_program;c ai_standard_consumer_catalog;a connected_execution_accounts;scopes jsonb:='[]';symbols jsonb;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into g from ai_opportunity_program where id=1;
 if g.source_use->>'kind'='COMMERCIAL' then return public.ai_consumer_profile_demand_before_private_source(p_shadow)||jsonb_build_object('sourceUse',g.source_use);end if;
 select * into c from ai_standard_consumer_catalog where id=1;
 if p_shadow is null or (g.mode<>'OFF' and p_shadow is distinct from (g.mode='SHADOW')) then raise exception 'AI_PROFILE_DEMAND_MODE_REQUIRED';end if;
 if g.mode<>'OFF' and g.bybit_first and g.enabled_markets=array['crypto'] and g.approved_by is not null
  and g.approved_at<=clock_timestamp() and g.valid_until>clock_timestamp()
  and ai_private_demo_scope_current(g.source_use,null,not p_shadow) then
  select x.* into a from connected_execution_accounts x join ai_private_owner_demo_scopes s on s.execution_account_id=x.id
   where s.id=(g.source_use->>'scopeId')::uuid and s.owner_id=g.approved_by;
  if found and (p_shadow or ai_remaining(a)) then
   select jsonb_agg(r.symbol order by r.symbol) into symbols from ai_opportunity_roster r
    where r.market='crypto' and r.enabled and ai_market_allowed(a,r.market,r.symbol)
     and (a.policy_overrides#>>'{ai_execution,asset_selection,mode}'='INHERIT_SHARED'
      or (a.policy_overrides#>>'{ai_execution,asset_selection,mode}'='ALLOWLIST' and a.policy_overrides#>'{ai_execution,asset_selection,symbols}' @> jsonb_build_array(jsonb_build_object('market',r.market,'symbol',r.symbol))))
     and exists(select 1 from jsonb_array_elements_text(ai_standard_profile('PERSONAL_CRYPTO')->'allowedTracks') track
      where (track='SCALP' and g.scalp_enabled and g.frames&&array['5m','15m']) or (track='INTRADAY' and g.intraday_enabled and g.frames&&array['15m','1h']));
   if symbols is not null then scopes:=jsonb_build_array(jsonb_build_object('profileId','PERSONAL_CRYPTO','symbols',symbols,'consumerCount',1,'audienceCount',0,'accountCount',1));end if;
  end if;
 end if;
 return jsonb_build_object('revision',c.revision,'shadow',p_shadow,'scopes',scopes,'sourceUse',g.source_use);
end$$;
alter function public.ai_market_context(text[]) rename to ai_market_context_before_private_source;
revoke all on function public.ai_market_context_before_private_source(text[]) from public,anon,authenticated,service_role;
create function public.ai_market_context(p_symbols text[]) returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,hashibot_private as $$declare g ai_opportunity_program;r jsonb;begin
 r:=public.ai_market_context_before_private_source(p_symbols);select * into g from ai_opportunity_program where id=1;
 return r||jsonb_build_object('sourceUse',g.source_use,'privateScopeAllowed',g.mode in('SHADOW','PUBLISH') and g.bybit_first
  and g.enabled_markets=array['crypto'] and g.valid_until>clock_timestamp() and ai_private_demo_scope_current(g.source_use,null,g.mode='PUBLISH'));
end$$;

alter function public.admin_original_status() rename to admin_original_status_before_private_source;
revoke all on function public.admin_original_status_before_private_source() from public,anon,authenticated,service_role;
create function public.admin_original_status() returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,hashibot_private as $$declare r jsonb;g ai_opportunity_program;label text;begin
 r:=public.admin_original_status_before_private_source();select * into g from ai_opportunity_program where id=1;
 select a.display_label into label from ai_private_owner_demo_scopes s join connected_execution_accounts a on a.id=s.execution_account_id
  where s.id::text=g.source_use->>'scopeId' and s.owner_id=a.customer_id;
 return r||jsonb_build_object('sourceUse',g.source_use,'privateScopeAllowed',g.mode in('SHADOW','PUBLISH') and g.bybit_first
  and g.enabled_markets=array['crypto'] and g.valid_until>clock_timestamp() and ai_private_demo_scope_current(g.source_use),
  'privateAccountLabel',label);
end$$;
revoke all on function public.admin_original_status() from public,anon;
grant execute on function public.admin_original_status() to authenticated,service_role;

create function hashibot_private.ai_private_source_input_current(p_input jsonb,p_execution boolean) returns boolean
language plpgsql stable set search_path=pg_catalog,public,hashibot_private as $$declare g ai_opportunity_program;begin
 select * into g from ai_opportunity_program where id=1;
 return coalesce(g.source_use=p_input->'sourceUse' and g.source_use->>'kind'='PRIVATE_OWNER_DEMO' and g.bybit_first
  and g.enabled_markets=array['crypto'] and not(p_input?'analysisOnly') and ai_private_demo_scope_current(g.source_use,null,p_execution)
  and jsonb_array_length(p_input->'observations')>0 and not exists(select 1 from jsonb_array_elements(p_input->'observations')o
   where o->>'source' is distinct from 'BYBIT_LINEAR_KLINES' or o->>'provider' is distinct from 'BYBIT' or o->>'channel' is distinct from 'vip_crypto')
  and jsonb_array_length(p_input->'consumerScopes')=1 and p_input#>>'{consumerScopes,0,profileId}'='PERSONAL_CRYPTO'
  and exists(select 1 from ai_private_owner_demo_scopes where id::text=g.source_use->>'scopeId' and owner_id=g.approved_by),false);
exception when others then return false;
end$$;

create or replace function pg_temp.patch_private_source(fn regprocedure,needle text,replacement text) returns void
language plpgsql as $$declare def text:=pg_get_functiondef(fn);begin
 if position(needle in def)=0 then raise exception 'PRIVATE_SOURCE_PATCH_MISSING: %',fn;end if;
 execute replace(def,needle,replacement);
end$$;
select pg_temp.patch_private_source('public.begin_ai_opportunity_generation_before_profiles(text,text,jsonb,text,integer,text)',
 $s$jsonb_build_object('policyVersion',p.version,'consumerProfileRevision',p_input->'consumerProfileRevision','consumerScopes',p_input->'consumerScopes','observations',(select jsonb_agg(jsonb_build_object('id',o->'id','identity',o->'identity','bars',o->'bars')order by o->>'id')from jsonb_array_elements(p_input->'observations')o))$s$,
 $s$(jsonb_build_object('policyVersion',p.version,'consumerProfileRevision',p_input->'consumerProfileRevision','consumerScopes',p_input->'consumerScopes','observations',(select jsonb_agg(jsonb_build_object('id',o->'id','identity',o->'identity','bars',o->'bars')order by o->>'id')from jsonb_array_elements(p_input->'observations')o))||case when p_input?'sourceUse' then jsonb_build_object('sourceUse',p_input->'sourceUse') else '{}'::jsonb end)$s$);
alter function public.begin_ai_opportunity_generation(text,text,jsonb,text,integer,text) rename to begin_ai_opportunity_generation_before_private_source;
revoke all on function public.begin_ai_opportunity_generation_before_private_source(text,text,jsonb,text,integer,text) from public,anon,authenticated,service_role;
create function public.begin_ai_opportunity_generation(p_input_hash text,p_source_key text,p_input jsonb,p_input_canonical text,p_policy_version integer,p_source_canonical text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,hashibot_private as $$declare g ai_opportunity_program;u jsonb:=coalesce(p_input->'sourceUse','{"kind":"COMMERCIAL"}');begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into g from ai_opportunity_program where id=1 for update;
 if ai_source_use_valid(u) is distinct from true or u is distinct from g.source_use then raise exception 'AI_SOURCE_USE_BINDING_REQUIRED';end if;
 if u->>'kind'='PRIVATE_OWNER_DEMO' and ai_private_source_input_current(p_input,g.mode='PUBLISH') is distinct from true then raise exception 'PRIVATE_DEMO_SOURCE_SCOPE_REQUIRED';end if;
 return public.begin_ai_opportunity_generation_before_private_source(p_input_hash,p_source_key,p_input,p_input_canonical,p_policy_version,p_source_canonical);
end$$;

-- Recheck the same immutable use when spend is reserved. Commercial predicates
-- are unchanged; the private branch cannot contain alternate venue research.
create or replace function hashibot_private.ai_paid_demand_guard() returns trigger language plpgsql security definer
set search_path=pg_catalog,public,hashibot_private as $$declare r ai_opportunity_runs;g ai_opportunity_program;d jsonb;u jsonb;begin
 if new.operation<>'ai_opportunity_generation' then return new;end if;
 select * into strict r from ai_opportunity_runs where input_hash=substr(new.request_key,length('ai-opportunity:')+1) and status='PENDING';
 select * into g from ai_opportunity_program where id=1;
 u:=coalesce(r.input->'sourceUse','{"kind":"COMMERCIAL"}');
 if ai_source_use_valid(u) is distinct from true or u is distinct from g.source_use then raise exception 'AI_SOURCE_USE_BINDING_REQUIRED';end if;
 if u->>'kind'='PRIVATE_OWNER_DEMO' then
  if ai_private_source_input_current(r.input,r.mode='PUBLISH') is distinct from true then raise exception 'PRIVATE_DEMO_SOURCE_SCOPE_REQUIRED';end if;
 elsif g.bybit_first and
  (not exists(select 1 from ai_market_rights where venue='BYBIT' and valid_until>clock_timestamp())
   or (r.input?'analysisOnly' and (r.mode<>'SHADOW' or not exists(select 1 from ai_market_rights where venue='BINANCE' and valid_until>clock_timestamp()))))
 then raise exception 'MARKET_COMMERCIAL_PERMISSION_REQUIRED';end if;
 d:=public.ai_consumer_profile_demand(r.mode='SHADOW');
 if not exists(select 1 from jsonb_array_elements(d->'scopes') x join jsonb_array_elements(r.input->'consumerScopes') y
  on x->>'profileId'=y->>'profileId' where exists(select 1 from jsonb_array_elements_text(y->'symbols')s where x->'symbols' ? s))
 then raise exception 'AI_NO_ENABLED_CONSUMERS';end if;
 return new;
end$$;
alter function public.finish_ai_opportunity_generation(uuid,uuid,uuid,jsonb,jsonb,text) rename to finish_ai_opportunity_generation_before_private_source;
revoke all on function public.finish_ai_opportunity_generation_before_private_source(uuid,uuid,uuid,jsonb,jsonb,text) from public,anon,authenticated,service_role;
create function public.finish_ai_opportunity_generation(p_run_id uuid,p_claim_token uuid,p_generation_id uuid,p_plans jsonb,p_response jsonb,p_reason text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,hashibot_private as $$declare r ai_opportunity_runs;reason text:=p_reason;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into r from ai_opportunity_runs where id=p_run_id;
 if r.input#>>'{sourceUse,kind}'='PRIVATE_OWNER_DEMO' and ai_private_source_input_current(r.input,r.mode='PUBLISH') is distinct from true then reason:='PRIVATE_DEMO_SOURCE_SCOPE_REQUIRED';end if;
 return public.finish_ai_opportunity_generation_before_private_source(p_run_id,p_claim_token,p_generation_id,p_plans,p_response,reason);
end$$;

-- The already hashed run input is the permanent use label. Plan inputHash and
-- run_id cannot be relabelled to make a private source public later.
create function hashibot_private.ai_private_source_lineage_immutable() returns trigger language plpgsql
set search_path=pg_catalog,public,hashibot_private as $$declare r ai_opportunity_runs;private_old boolean:=false;begin
 if tg_table_name='ai_opportunity_runs' then
  if old.input#>>'{sourceUse,kind}'='PRIVATE_OWNER_DEMO' or new.input#>>'{sourceUse,kind}'='PRIVATE_OWNER_DEMO' then
   if (new.id,new.input_hash,new.source_key,new.input,new.policy_version,new.mode) is distinct from (old.id,old.input_hash,old.source_key,old.input,old.policy_version,old.mode)
   then raise exception 'AI_PRIVATE_SOURCE_LINEAGE_IMMUTABLE';end if;
  end if;
 else
  if tg_op='UPDATE' then select input#>>'{sourceUse,kind}'='PRIVATE_OWNER_DEMO' into private_old from ai_opportunity_runs where id=old.run_id;end if;
  select * into r from ai_opportunity_runs where id=new.run_id;
  if coalesce(private_old,false) or r.input#>>'{sourceUse,kind}'='PRIVATE_OWNER_DEMO' then
   if tg_op='UPDATE' and (new.id,new.plan,new.plan_hash,new.policy_version,new.mode,new.run_id) is distinct from (old.id,old.plan,old.plan_hash,old.policy_version,old.mode,old.run_id)
   then raise exception 'AI_PRIVATE_SOURCE_LINEAGE_IMMUTABLE';end if;
   if new.plan#>>'{provenance,inputHash}' is distinct from r.input_hash or new.mode is distinct from r.mode or new.policy_version is distinct from r.policy_version
   then raise exception 'AI_SOURCE_USE_BINDING_REQUIRED';end if;
  end if;
 end if;
 return new;
end$$;
create trigger ai_private_source_run_immutable before update on public.ai_opportunity_runs for each row execute function hashibot_private.ai_private_source_lineage_immutable();
create trigger ai_private_source_plan_immutable before insert or update on public.ai_opportunity_plans for each row execute function hashibot_private.ai_private_source_lineage_immutable();
create function hashibot_private.ai_plan_source_use(p_opportunity uuid) returns jsonb language sql stable
set search_path=pg_catalog,public,hashibot_private as $$
 select case when o.plan#>>'{provenance,inputHash}'=r.input_hash
  then coalesce(r.input->'sourceUse','{"kind":"COMMERCIAL"}') else '{"kind":"INVALID"}'::jsonb end
 from ai_opportunity_plans o join ai_opportunity_runs r on r.id=o.run_id where o.id=p_opportunity
$$;
alter function public.ai_opportunity_overview() rename to ai_opportunity_overview_before_private_source;
revoke all on function public.ai_opportunity_overview_before_private_source() from public,anon,authenticated,service_role;
create function public.ai_opportunity_overview() returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,hashibot_private as $$declare r jsonb;plans jsonb;begin
 r:=public.ai_opportunity_overview_before_private_source();
 select coalesce(jsonb_agg(p||jsonb_build_object('source_use',ai_plan_source_use((p->>'id')::uuid)) order by n),'[]'::jsonb)
  into plans from jsonb_array_elements(r->'plans') with ordinality x(p,n);
 return jsonb_set(r,'{plans}',plans);
end$$;
revoke all on function public.ai_opportunity_overview() from public,anon;
grant execute on function public.ai_opportunity_overview() to authenticated,service_role;
create function hashibot_private.ai_opportunity_source_entry_allowed(a public.connected_execution_accounts,o public.ai_opportunity_plans) returns boolean
language plpgsql stable set search_path=pg_catalog,public,hashibot_private as $$declare u jsonb:=ai_plan_source_use(o.id);g ai_opportunity_program;begin
 if u='{"kind":"COMMERCIAL"}' then return not o.plan?'decision' or exists(select 1 from ai_market_rights where venue='BYBIT' and valid_until>clock_timestamp());end if;
 select * into g from ai_opportunity_program where id=1;
 return coalesce(u=g.source_use and ai_source_use_valid(u) and u->>'kind'='PRIVATE_OWNER_DEMO' and g.bybit_first
  and g.enabled_markets=array['crypto'] and o.plan->>'market'='crypto' and ai_private_demo_scope_current(u,a.id,true),false);
end$$;
select pg_temp.patch_private_source('public.ai_account_entry_current_before_profiles(uuid,uuid)',
 $s$and (not o.plan?'decision' or exists(select 1 from hashibot_private.ai_market_rights
      where venue='BYBIT' and valid_until>clock_timestamp()))$s$,
 $s$and hashibot_private.ai_opportunity_source_entry_allowed(a,o)$s$);
alter function public.advance_ai_opportunity(uuid,text,integer,jsonb,jsonb) rename to advance_ai_opportunity_before_private_source;
revoke all on function public.advance_ai_opportunity_before_private_source(uuid,text,integer,jsonb,jsonb) from public,anon,authenticated,service_role;
create function public.advance_ai_opportunity(p_opportunity_id uuid,p_plan_hash text,p_expected_version integer,p_state jsonb,p_events jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,hashibot_private as $$declare o ai_opportunity_plans;u jsonb;g ai_opportunity_program;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into o from ai_opportunity_plans where id=p_opportunity_id;u:=ai_plan_source_use(p_opportunity_id);
 if u->>'kind'='PRIVATE_OWNER_DEMO' and o.status<>'ACTIVE' and p_state->>'status'='ACTIVE' then
  select * into g from ai_opportunity_program where id=1;
  if u is distinct from g.source_use or ai_private_demo_scope_current(u,null,o.mode='PUBLISH') is distinct from true then raise exception 'PRIVATE_DEMO_SOURCE_SCOPE_REQUIRED';end if;
 end if;
 return public.advance_ai_opportunity_before_private_source(p_opportunity_id,p_plan_hash,p_expected_version,p_state,p_events);
end$$;

alter function public.publish_ai_opportunity_events(uuid) rename to publish_ai_opportunity_events_before_private_source;
revoke all on function public.publish_ai_opportunity_events_before_private_source(uuid) from public,anon,authenticated,service_role;
create function public.publish_ai_opportunity_events(p_opportunity_id uuid) returns integer
language plpgsql security definer set search_path=pg_catalog,public,hashibot_private as $$begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if ai_plan_source_use(p_opportunity_id) is distinct from '{"kind":"COMMERCIAL"}'::jsonb then return 0;end if;
 return public.publish_ai_opportunity_events_before_private_source(p_opportunity_id);
end$$;
alter function public.ai_opportunity_publication_truth(text,text) rename to ai_opportunity_publication_truth_before_private_source;
revoke all on function public.ai_opportunity_publication_truth_before_private_source(text,text) from public,anon,authenticated,service_role;
create function public.ai_opportunity_publication_truth(p_event_id text,p_destination text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,hashibot_private as $$declare u jsonb;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select ai_plan_source_use(opportunity_id) into u from ai_opportunity_events where id=p_event_id;
 if u is not null and u is distinct from '{"kind":"COMMERCIAL"}'::jsonb then
  return jsonb_build_object('allowed',false,'reason','AI_PRIVATE_OWNER_DEMO_PUBLICATION_DISABLED');end if;
 return public.ai_opportunity_publication_truth_before_private_source(p_event_id,p_destination);
end$$;

revoke all on function hashibot_private.ai_source_use_valid(jsonb),hashibot_private.ai_private_demo_scope_immutable(),
 hashibot_private.ai_private_demo_scope_current(jsonb,uuid,boolean),hashibot_private.ai_private_source_input_current(jsonb,boolean),
 hashibot_private.ai_private_source_lineage_immutable(),hashibot_private.ai_plan_source_use(uuid),
 hashibot_private.ai_opportunity_source_entry_allowed(public.connected_execution_accounts,public.ai_opportunity_plans),hashibot_private.ai_paid_demand_guard()
 from public,anon,authenticated,service_role;
revoke all on function public.admin_set_ai_private_owner_demo(uuid,uuid,integer,text,timestamptz,text),
 public.admin_clear_ai_private_owner_demo(uuid,integer,text),public.save_ai_opportunity_program(uuid,integer,jsonb,jsonb),
 public.ai_consumer_profile_demand(boolean),public.ai_market_context(text[]),public.begin_ai_opportunity_generation(text,text,jsonb,text,integer,text),
 public.finish_ai_opportunity_generation(uuid,uuid,uuid,jsonb,jsonb,text),public.advance_ai_opportunity(uuid,text,integer,jsonb,jsonb),
 public.publish_ai_opportunity_events(uuid),public.ai_opportunity_publication_truth(text,text) from public,anon,authenticated;
grant execute on function public.admin_set_ai_private_owner_demo(uuid,uuid,integer,text,timestamptz,text),
 public.admin_clear_ai_private_owner_demo(uuid,integer,text),public.save_ai_opportunity_program(uuid,integer,jsonb,jsonb),
 public.ai_consumer_profile_demand(boolean),public.ai_market_context(text[]),public.begin_ai_opportunity_generation(text,text,jsonb,text,integer,text),
 public.finish_ai_opportunity_generation(uuid,uuid,uuid,jsonb,jsonb,text),public.advance_ai_opportunity(uuid,text,integer,jsonb,jsonb),
 public.publish_ai_opportunity_events(uuid),public.ai_opportunity_publication_truth(text,text) to service_role;

commit;
