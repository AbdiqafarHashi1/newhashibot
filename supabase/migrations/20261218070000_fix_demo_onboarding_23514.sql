-- HashiBot: align paused owner Demo onboarding with atomic identity protections.
-- Existing identities, credentials, trading and schedules are untouched.
-- The created draft is identified by its UUID (not a colon-separated synthetic
-- provider identity). The immutable-account trigger permits exactly one
-- credential-verified transition from that UUID to the exchange identity.
do $repair$
declare
  create_ddl text;
  prepare_ddl text;
  trigger_ddl text;
begin
  select pg_get_functiondef('public.create_customer_execution_account(uuid,text,text,text,text,text)'::regprocedure)
    into create_ddl;
  select pg_get_functiondef('public.prepare_hashibot_execution_setup(uuid,uuid,jsonb,text,uuid,jsonb)'::regprocedure)
    into prepare_ddl;
  select pg_get_functiondef('public.assert_execution_account_identity_immutable()'::regprocedure)
    into trigger_ddl;
  if create_ddl is null or prepare_ddl is null or trigger_ddl is null
    then raise exception 'ONBOARDING_ROUTINE_MISSING'; end if;

  if strpos(create_ddl, '''draft:''||account') = 0
    or strpos(create_ddl, '''not_configured''') = 0
    or strpos(prepare_ddl, '''draft:''||a.id::text') = 0
    or strpos(trigger_ddl, '''draft:''||old.id::text') = 0
    then raise exception 'ONBOARDING_SOURCE_CHANGED_MANUAL_REVIEW_REQUIRED'; end if;

  -- Preserve the complete existing functions and all their privileges.
  create_ddl := replace(create_ddl, '''draft:''||account', 'account::text');
  create_ddl := replace(create_ddl, '''not_configured''', '''unknown''');
  prepare_ddl := replace(prepare_ddl, '''draft:''||a.id::text', 'a.id::text');
  trigger_ddl := replace(trigger_ddl, '''draft:''||old.id::text', 'old.id::text');

  execute create_ddl;
  execute prepare_ddl;
  execute trigger_ddl;
end $repair$;

-- 'healthy' is an established verified-connection state in earlier
-- credential-binding RPCs and existing consumers. This does not grant execution.
alter table public.connected_execution_accounts
  drop constraint connected_execution_accounts_provider_health_check;
alter table public.connected_execution_accounts
  add constraint connected_execution_accounts_provider_health_check
  check (provider_health = any (array[
    'unknown'::text,'reachable'::text,'auth_failed'::text,
    'disconnected'::text,'degraded'::text,'blocked'::text,
    'healthy'::text,'not_configured'::text
  ])) not valid;

-- Assert no broadening of provider-account identity format was introduced.
do $check$
begin
 if not exists(select 1 from pg_constraint where conrelid='public.connected_execution_accounts'::regclass
  and conname='connected_execution_accounts_provider_identity_atomic_check'
  and pg_get_constraintdef(oid) like '%!~%') then
  raise exception 'ATOMIC_PROVIDER_IDENTITY_GUARD_MISSING';
 end if;
 if not exists(select 1 from pg_trigger where tgrelid='public.connected_execution_accounts'::regclass
  and tgname='connected_execution_account_identity_guard' and not tgisinternal)
  then raise exception 'IMMUTABLE_IDENTITY_TRIGGER_MISSING'; end if;
end $check$;
