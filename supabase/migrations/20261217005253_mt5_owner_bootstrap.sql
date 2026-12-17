begin;

-- This migration provisions no account, key or worker. Only the authenticated
-- owner's explicit download action creates a new account-scoped bootstrap.
alter table public.mt5_accounts
 add column credential_key_version smallint not null default 1,
 add column credential_key_ref uuid,
 add column setup_execution_account_id uuid references public.connected_execution_accounts(id);
alter table public.mt5_accounts add constraint mt5_credential_key_reference_check check
 ((credential_key_version=1 and credential_key_ref is null) or (credential_key_version=2 and credential_key_ref is not null));

create table hashibot_private.mt5_credential_keys(
 version smallint primary key check(version=2), secret_id uuid not null unique,
 created_at timestamptz not null default now()
);
create table hashibot_private.mt5_bridge_bootstraps(
 account_id uuid primary key references public.mt5_accounts(id) on delete cascade,
 owner_id uuid not null references auth.users(id), execution_account_id uuid references public.connected_execution_accounts(id),
 bridge_id text not null unique references public.mt5_bridge_registry(bridge_id), worker_id text not null,
 credential_ref uuid not null, environment text not null check(environment in('demo','live')),
 purpose text not null check(purpose in('EXECUTION','SCANNER_FEED')), feed_identity text,
 token_hash text not null unique check(token_hash ~ '^[a-f0-9]{64}$'),
 revision integer not null check(revision>0), issued_by uuid not null references auth.users(id),
 issued_at timestamptz not null default now(), revoked_at timestamptz, active_instance_id uuid,
 pairing_record_id uuid references public.hashibridge_pairing_codes(id),
 check((purpose='EXECUTION' and execution_account_id is not null and feed_identity is null)
   or (purpose='SCANNER_FEED' and execution_account_id is null and feed_identity is not null))
);
alter table hashibot_private.mt5_credential_keys enable row level security;
alter table hashibot_private.mt5_bridge_bootstraps enable row level security;
revoke all on hashibot_private.mt5_credential_keys,hashibot_private.mt5_bridge_bootstraps from public,anon,authenticated;

create function hashibot_private.assert_mt5_bootstrap_admin(p_actor uuid) returns void
language plpgsql security definer set search_path='' as $$begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from public.hashibot_profiles p join auth.users u on u.id=p.id
  where p.id=p_actor and p.role='admin' and u.email_confirmed_at is not null and u.deleted_at is null
  and (u.banned_until is null or u.banned_until<=now())) then
  raise exception 'CONFIRMED_HASHIBOT_ADMIN_REQUIRED' using errcode='42501';end if;
end$$;

create function public.ensure_mt5_credential_key(p_candidate text) returns jsonb
language plpgsql security definer set search_path='' as $$declare reference uuid; material text;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode='42501';end if;
 if p_candidate is null or p_candidate !~ '^[a-f0-9]{64}$' then raise exception 'MT5_KEY_MATERIAL_INVALID';end if;
 perform pg_advisory_xact_lock(hashtext('HASHIBOT_MT5_CREDENTIAL_KEY_V2'));
 select secret_id into reference from hashibot_private.mt5_credential_keys where version=2;
 if reference is null then
  reference:=vault.create_secret(p_candidate,'hashibot_mt5_credential_key_v2','HashiBot MT5 server-only envelope key');
  insert into hashibot_private.mt5_credential_keys(version,secret_id) values(2,reference);
 end if;
 select decrypted_secret into material from vault.decrypted_secrets where id=reference;
 if material is null or material !~ '^[a-f0-9]{64}$' then raise exception 'MT5_KEY_UNAVAILABLE';end if;
 return jsonb_build_object('reference',reference,'material',material,'version',2);
end$$;
create function public.read_mt5_credential_key(p_reference uuid) returns text
language plpgsql stable security definer set search_path='' as $$declare material text;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode='42501';end if;
 select v.decrypted_secret into material from hashibot_private.mt5_credential_keys k join vault.decrypted_secrets v on v.id=k.secret_id
  where k.version=2 and k.secret_id=p_reference;
 if material is null or material !~ '^[a-f0-9]{64}$' then raise exception 'MT5_KEY_UNAVAILABLE';end if;
 return material;
end$$;

create function public.mt5_owner_bootstrap_status(p_actor uuid,p_account uuid,p_execution_account uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a public.mt5_accounts; b hashibot_private.mt5_bridge_bootstraps; e public.connected_execution_accounts; selected uuid; reason text;begin
 perform hashibot_private.assert_mt5_bootstrap_admin(p_actor);
 select * into a from public.mt5_accounts where id=p_account;
 if not found or not exists(select 1 from public.hashibot_profiles where id=a.user_id) then raise exception 'MT5_ACCOUNT_SCOPE_REQUIRED';end if;
 select * into b from hashibot_private.mt5_bridge_bootstraps where account_id=a.id;
 selected:=coalesce(p_execution_account,a.setup_execution_account_id,b.execution_account_id);
 if selected is null then select id into selected from public.connected_execution_accounts where customer_id=a.user_id and provider_account_identity=a.id::text and provider in('MT5_PERSONAL','MT5_PROP') limit 1;end if;
 if selected is not null then
  select * into e from public.connected_execution_accounts where id=selected and customer_id=a.user_id and provider in('MT5_PERSONAL','MT5_PROP');
  if not found or (a.setup_execution_account_id is not null and a.setup_execution_account_id<>selected)
   or e.environment is distinct from (case when a.account_type='demo' then 'demo' else 'live' end)
   or (e.provider_account_identity is not null and e.credentials_verified_at is not null and e.provider_account_identity<>a.id::text)
   or a.owner_kind<>'customer' then raise exception 'MT5_EXECUTION_ACCOUNT_SCOPE_REQUIRED';end if;
 elsif a.owner_kind<>'system' or a.user_id<>p_actor or a.credential_capability<>'investor' then reason:='MT5_EXECUTION_SETUP_REQUIRED';end if;
 if a.execution_enabled or coalesce(e.execution_enabled,false) or coalesce(e.runtime_control,'PAUSE_NEW_ENTRIES') in('START','RESUME') then reason:='MT5_PAUSE_ENTRIES_FIRST';end if;
 if exists(select 1 from public.mt5_bridge_registry where bridge_id=a.bridge_id and revoked_at is null and lease_expires_at>clock_timestamp() and status in('starting','online','healthy')) then reason:='MT5_BRIDGE_RUNNING_STOP_FIRST';end if;
 return jsonb_build_object('account_id',a.id,'owner_id',a.user_id,'execution_account_id',selected,'bridge_id',a.bridge_id,
  'revision',coalesce(b.revision,0),'environment',case when a.account_type='demo' then 'demo' else 'live' end,
  'purpose',case when selected is null then 'SCANNER_FEED' else 'EXECUTION' end,'can_provision',reason is null,'reason',reason);
end$$;

create function public.provision_mt5_owner_bootstrap(p_actor uuid,p_account uuid,p_execution_account uuid,p_expected_revision integer,
 p_expected_bridge text,p_token_hash text,p_pairing_hash text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a public.mt5_accounts; b hashibot_private.mt5_bridge_bootstraps; e public.connected_execution_accounts; state jsonb;
 bridge text; worker text; feed text; connection uuid; expiry timestamptz; revision integer; pairing_record uuid;begin
 perform hashibot_private.assert_mt5_bootstrap_admin(p_actor);
 if p_expected_revision is null or p_expected_revision<0 or p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$'
   or p_pairing_hash is null or p_pairing_hash !~ '^[a-f0-9]{64}$' then raise exception 'MT5_BOOTSTRAP_INPUT_INVALID';end if;
 perform pg_advisory_xact_lock(hashtext('HASHIBOT_MT5_BOOTSTRAP:'||p_account::text));
 select * into a from public.mt5_accounts where id=p_account for update;
 if not found then raise exception 'MT5_ACCOUNT_SCOPE_REQUIRED';end if;
 select * into b from hashibot_private.mt5_bridge_bootstraps where account_id=a.id for update;
 if coalesce(b.revision,0)<>p_expected_revision or a.bridge_id is distinct from p_expected_bridge then raise exception 'MT5_BOOTSTRAP_CHANGED_RELOAD_REQUIRED';end if;
 state:=public.mt5_owner_bootstrap_status(p_actor,p_account,p_execution_account);
 if not (state->>'can_provision')::boolean then raise exception '%',state->>'reason';end if;
 if (state->>'execution_account_id')::uuid is distinct from p_execution_account then raise exception 'MT5_EXECUTION_ACCOUNT_SCOPE_REQUIRED';end if;
 if p_execution_account is not null then
  select * into e from public.connected_execution_accounts where id=p_execution_account and customer_id=a.user_id for update;
  if e.execution_enabled or e.runtime_control in('START','RESUME') then raise exception 'MT5_PAUSE_ENTRIES_FIRST';end if;
  if exists(select 1 from public.connected_execution_accounts where id<>e.id and provider_account_identity=a.id::text and credentials_verified_at is not null) then raise exception 'MT5_TERMINAL_ALREADY_BOUND';end if;
  select id into connection from public.provider_connections where execution_account_id=e.id and customer_id=a.user_id and provider='MT5' and environment=e.environment for update;
  if connection is null then raise exception 'MT5_PROVIDER_CONNECTION_REQUIRED';end if;
 else
  if exists(select 1 from public.connected_execution_accounts where provider_account_identity=a.id::text) then raise exception 'MT5_CUSTOMER_EXECUTION_FEED_FORBIDDEN';end if;
  feed:='hashibot-owner-'||replace(a.id::text,'-','');
 end if;
 -- A fresh bridge never replaces or revokes another account's shared legacy bridge.
 bridge:='hbmt5-'||gen_random_uuid()::text;worker:='worker-'||gen_random_uuid()::text;revision:=coalesce(b.revision,0)+1;
 insert into public.mt5_bridge_registry(bridge_id,owner_id,worker_id,status,startup_stage,command_polling_state)
  values(bridge,a.user_id,worker,'offline','downloaded','not_started');
 if b.bridge_id is not null then update public.mt5_bridge_registry set revoked_at=clock_timestamp(),status='offline',lease_expires_at=clock_timestamp() where bridge_id=b.bridge_id;end if;
 insert into hashibot_private.mt5_bridge_bootstraps(account_id,owner_id,execution_account_id,bridge_id,worker_id,credential_ref,environment,purpose,feed_identity,token_hash,revision,issued_by)
  values(a.id,a.user_id,p_execution_account,bridge,worker,a.credential_ref,state->>'environment',state->>'purpose',feed,p_token_hash,revision,p_actor)
 on conflict(account_id) do update set owner_id=excluded.owner_id,execution_account_id=excluded.execution_account_id,
  bridge_id=excluded.bridge_id,worker_id=excluded.worker_id,credential_ref=excluded.credential_ref,environment=excluded.environment,purpose=excluded.purpose,
  feed_identity=excluded.feed_identity,token_hash=excluded.token_hash,revision=excluded.revision,issued_by=excluded.issued_by,
  issued_at=clock_timestamp(),revoked_at=null,active_instance_id=null,pairing_record_id=null;
 update public.mt5_accounts set bridge_id=bridge,setup_execution_account_id=p_execution_account,execution_enabled=false,
  operational=false,connection_status='pending',provider_health='unknown',terminal_authenticated=false,
  last_heartbeat_at=null,last_sync_at=null,updated_at=clock_timestamp() where id=a.id;
 if p_execution_account is not null then
  expiry:=clock_timestamp()+interval '60 minutes';
  update public.hashibridge_pairing_codes set revoked_at=clock_timestamp() where execution_account_id=e.id and used_at is null and revoked_at is null;
  insert into public.hashibridge_pairing_codes(customer_id,execution_account_id,connection_id,code_hash,expires_at) values(a.user_id,e.id,connection,p_pairing_hash,expiry) returning id into pairing_record;
  update hashibot_private.mt5_bridge_bootstraps set pairing_record_id=pairing_record where account_id=a.id;
  update public.connected_execution_accounts set execution_enabled=false,runtime_control='PAUSE_NEW_ENTRIES',provider_health='not_configured',updated_at=clock_timestamp() where id=e.id;
  update public.provider_connections set state='AWAITING_PAIRING',bridge_identity=null,last_heartbeat_at=null,safe_error_code='NATIVE_TERMINAL_PAIRING_REQUIRED',updated_at=clock_timestamp() where id=connection;
  insert into public.phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata)
   values(a.user_id,e.id,p_actor,'MT5_BOOTSTRAP_ISSUED',jsonb_build_object('account_id',a.id,'bridge_id',bridge,'revision',revision,'execution_enabled',false));
 else
  update public.mt5_scanner_feeds set enabled=false,status='DISABLED' where history_account_id=a.id;
  insert into public.mt5_scanner_feeds(bridge_id,feed_identity,history_account_id,owner_controlled,execution_account_id,enabled,status)
   values(bridge,feed,a.id,true,null,true,'CONFIGURATION_REQUIRED')
   on conflict(feed_identity) do update set bridge_id=excluded.bridge_id,history_account_id=excluded.history_account_id,enabled=true,
    status='CONFIGURATION_REQUIRED',last_heartbeat_at=null,last_valid_candle_at=null,validation_evidence='{}';
 end if;
 return jsonb_build_object('schema_version','mt5-owner-bootstrap/v1','account_id',a.id,'owner_id',a.user_id,
  'execution_account_id',p_execution_account,'credential_ref',a.credential_ref,'bridge_id',bridge,'worker_id',worker,
  'revision',revision,'environment',state->>'environment','purpose',state->>'purpose','feed_identity',feed,
  'pairing_expires_at',expiry,'execution_enabled',false,'issued_at',clock_timestamp());
end$$;

-- The service verifies the token hash on every request. Hashes and Vault keys
-- are inaccessible to browser roles, and never appear in the safe status RPC.
create function public.resolve_mt5_bootstrap_token(p_token_hash text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare b hashibot_private.mt5_bridge_bootstraps; a public.mt5_accounts; r public.mt5_bridge_registry; e public.connected_execution_accounts; c public.provider_connections;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode='42501';end if;
 if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then return null;end if;
 select * into b from hashibot_private.mt5_bridge_bootstraps where token_hash=p_token_hash and revoked_at is null;
 if not found then return null;end if;
 select * into a from public.mt5_accounts where id=b.account_id and user_id=b.owner_id and bridge_id=b.bridge_id and credential_ref=b.credential_ref;
 select * into r from public.mt5_bridge_registry where bridge_id=b.bridge_id and worker_id=b.worker_id and revoked_at is null;
 if a.id is null or r.bridge_id is null or b.environment is distinct from (case when a.account_type='demo' then 'demo' else 'live' end)
  or not exists(select 1 from public.hashibot_profiles p join auth.users u on u.id=p.id where p.id=b.owner_id and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())) then return null;end if;
 if b.purpose='EXECUTION' then
  if a.owner_kind<>'customer' or a.setup_execution_account_id is distinct from b.execution_account_id or not exists(select 1 from public.connected_execution_accounts candidate
   where candidate.id=b.execution_account_id and candidate.customer_id=b.owner_id and candidate.provider in('MT5_PERSONAL','MT5_PROP') and candidate.environment=b.environment
    and (candidate.credentials_verified_at is null or candidate.provider_account_identity=b.account_id::text)) then return null;end if;
  select * into e from public.connected_execution_accounts where id=b.execution_account_id and customer_id=b.owner_id;
  select * into c from public.provider_connections where execution_account_id=b.execution_account_id and customer_id=b.owner_id and provider='MT5' and environment=b.environment;
  if c.id is null then return null;end if;
  if (c.state='CONNECTED' and c.bridge_identity=b.bridge_id and e.credentials_verified_at is not null
    and e.provider_account_identity=b.account_id::text and e.credential_ref::text=b.credential_ref::text
    and c.capabilities->>'mt5_account_id'=b.account_id::text) is not true then
   if c.state is distinct from 'AWAITING_PAIRING' or c.bridge_identity is not null or not exists(select 1 from public.hashibridge_pairing_codes p
     where p.id=b.pairing_record_id and p.customer_id=b.owner_id and p.execution_account_id=b.execution_account_id and p.connection_id=c.id
      and p.used_at is null and p.revoked_at is null and p.attempt_count<5 and p.expires_at>now()) then return null;end if;
  end if;
 else
  if a.owner_kind<>'system' or a.credential_capability<>'investor' or a.execution_enabled or not exists(select 1 from public.hashibot_profiles where id=b.owner_id and role='admin')
   or exists(select 1 from public.connected_execution_accounts where provider_account_identity=a.id::text)
   or not exists(select 1 from public.mt5_scanner_feeds where bridge_id=b.bridge_id and history_account_id=b.account_id and feed_identity=b.feed_identity and enabled and execution_account_id is null) then return null;end if;
  -- An unused download expires. A feed can restart later only after its exact
  -- issuance produced account-scoped candles accepted by the existing server.
  if b.issued_at+interval '60 minutes'<=now() and not exists(select 1 from public.mt5_scanner_feeds f
   where f.bridge_id=b.bridge_id and f.history_account_id=b.account_id and f.feed_identity=b.feed_identity
    and f.last_heartbeat_at>=b.issued_at and f.last_valid_candle_at>=b.issued_at-interval '2 minutes'
    and f.validation_evidence->>'bridge_id'=b.bridge_id and f.validation_evidence->>'feed_identity'=b.feed_identity
    and jsonb_typeof(f.validation_evidence->'candle_rows')='number' and (f.validation_evidence->>'candle_rows')::numeric>0) then return null;end if;
 end if;
 return jsonb_build_object('account_id',b.account_id,'owner_id',b.owner_id,'bridge_id',b.bridge_id,'worker_id',b.worker_id,
  'credential_ref',b.credential_ref,'execution_account_id',b.execution_account_id,'environment',b.environment,
  'purpose',b.purpose,'feed_identity',b.feed_identity,'active_instance_id',b.active_instance_id,'revision',b.revision);
end$$;

create function public.register_scoped_mt5_bridge(p_token_hash text,p_instance uuid,p_hostname text,p_platform text,p_agent_version text,p_process_id text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare b hashibot_private.mt5_bridge_bootstraps; r public.mt5_bridge_registry; scope jsonb;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode='42501';end if;
 select * into b from hashibot_private.mt5_bridge_bootstraps where token_hash=p_token_hash and revoked_at is null for update;
 if not found or p_instance is null then raise exception 'BRIDGE_TOKEN_INVALID';end if;
 scope:=public.resolve_mt5_bootstrap_token(p_token_hash);if scope is null then raise exception 'BRIDGE_TOKEN_INVALID';end if;
 select * into r from public.mt5_bridge_registry where bridge_id=b.bridge_id for update;
 if b.active_instance_id is not null and b.active_instance_id<>p_instance and r.lease_expires_at>clock_timestamp() and r.status in('starting','online','healthy') then raise exception 'BRIDGE_ALREADY_ACTIVE';end if;
 update hashibot_private.mt5_bridge_bootstraps set active_instance_id=p_instance where account_id=b.account_id;
 select * into r from public.register_mt5_bridge(b.bridge_id,b.worker_id,p_hostname,p_platform,p_agent_version,p_process_id,array[case when b.environment='demo' then 'demo' else 'personal' end]);
 return to_jsonb(r);
end$$;

revoke all on function hashibot_private.assert_mt5_bootstrap_admin(uuid) from public,anon,authenticated;
revoke all on function public.ensure_mt5_credential_key(text),public.read_mt5_credential_key(uuid),
 public.mt5_owner_bootstrap_status(uuid,uuid,uuid),public.provision_mt5_owner_bootstrap(uuid,uuid,uuid,integer,text,text,text),
 public.resolve_mt5_bootstrap_token(text),public.register_scoped_mt5_bridge(text,uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.ensure_mt5_credential_key(text),public.read_mt5_credential_key(uuid),
 public.mt5_owner_bootstrap_status(uuid,uuid,uuid),public.provision_mt5_owner_bootstrap(uuid,uuid,uuid,integer,text,text,text),
 public.resolve_mt5_bootstrap_token(text),public.register_scoped_mt5_bridge(text,uuid,text,text,text,text) to service_role;
commit;
