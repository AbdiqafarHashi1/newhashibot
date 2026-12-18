-- Created with Supabase CLI 2.76.8 `migration new owner_bybit_demo_lifecycle`.
-- Ordered before deployment as 20261218134000. No provider or account control is changed here.
begin;

create table hashibot_private.owner_demo_lifecycle_tests (
 id uuid primary key, customer_id uuid not null references auth.users(id),
 execution_account_id uuid not null references public.connected_execution_accounts(id),
 scope jsonb not null, request jsonb not null,
 journal jsonb not null default '{"schema":"owner-demo-lifecycle/v1","kind":"OPERATOR_DEMO_TEST","state":"PREFLIGHT","commands":{}}',
 version integer not null default 0, lease_token uuid, lease_expires_at timestamptz,
 created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp(),
 completed_at timestamptz,
 check (journal->>'schema'='owner-demo-lifecycle/v1' and journal->>'kind'='OPERATOR_DEMO_TEST'),
 check (jsonb_typeof(journal->'commands')='object'),
 check (octet_length(journal::text)<=250000)
);
create unique index owner_demo_lifecycle_one_active on hashibot_private.owner_demo_lifecycle_tests(execution_account_id) where completed_at is null;
alter table hashibot_private.owner_demo_lifecycle_tests enable row level security;
revoke all on hashibot_private.owner_demo_lifecycle_tests from public,anon,authenticated,service_role;

-- An operator with service-role access or the actual postgres owner session can invoke through pg_net
-- without disclosing a JWT/internal secret. A cron token alone grants no test
-- authority: this single-use ticket binds the exact body and expires quickly.
create table hashibot_private.owner_demo_invocation_tickets(
 token_hash text primary key, body jsonb not null, created_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null, consumed_at timestamptz
);
alter table hashibot_private.owner_demo_invocation_tickets enable row level security;
revoke all on hashibot_private.owner_demo_invocation_tickets from public,anon,authenticated,service_role;
create function public.issue_owner_demo_invocation(p_body jsonb) returns text
language plpgsql security definer set search_path=pg_catalog,public,hashibot_private as $$
declare token text:=gen_random_uuid()::text||gen_random_uuid()::text;begin
 if auth.role() is distinct from 'service_role' and session_user is distinct from 'postgres' then raise exception 'OWNER_DEMO_DATABASE_OPERATOR_REQUIRED';end if;
 if p_body->>'action' is null or p_body->>'action' not in('start','advance','close','status')
  or p_body->>'run_id' is null or p_body->>'run_id' !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
  or octet_length(p_body::text)>2000
  or not exists(select 1 from connected_execution_accounts a join hashibot_profiles p on p.id=a.customer_id and p.role='admin'
   where a.id::text=p_body->>'execution_account_id' and a.customer_id::text=p_body->>'customer_id'
    and a.provider='bybit' and a.environment='demo' and a.account_mode='PERSONAL' and a.launch_archived_at is null)
 then raise exception 'OWNER_DEMO_OPERATOR_SCOPE_REQUIRED';end if;
 insert into owner_demo_invocation_tickets(token_hash,body,expires_at)
 values(encode(sha256(convert_to(token,'UTF8')),'hex'),p_body,clock_timestamp()+interval '2 minutes');
 return token;
end$$;
create function public.consume_owner_demo_invocation(p_token text,p_body jsonb) returns boolean
language plpgsql security definer set search_path=pg_catalog,public,hashibot_private as $$begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if p_token is null or length(p_token)<>72 then return false;end if;
 update owner_demo_invocation_tickets set consumed_at=clock_timestamp()
  where token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex') and body=p_body and consumed_at is null and expires_at>clock_timestamp();
 return found;
end$$;

-- The current stored owner/account/instance/credential is the authority; no IDs
-- or credentials are embedded in source, and no system-secret fallback is used.
create function hashibot_private.owner_demo_lifecycle_scope(p_owner uuid,p_account uuid) returns jsonb
language plpgsql stable set search_path=pg_catalog,public,hashibot_private as $$
declare a connected_execution_accounts;p jsonb;t timestamptz:=clock_timestamp();begin
 select * into a from connected_execution_accounts where id=p_account and customer_id=p_owner;
 p:=a.policy_overrides#>'{ai_execution,personal_capital}';
 if not found or a.provider is distinct from 'bybit' or a.environment is distinct from 'demo'
  or a.account_mode is distinct from 'PERSONAL' or a.enabled is distinct from true or a.monitor_enabled is distinct from true
  or a.execution_enabled is distinct from false or a.runtime_control is distinct from 'PAUSE_NEW_ENTRIES'
  or a.launch_archived_at is not null or a.credentials_verified_at is null or a.credentials_verified_at>t
  or nullif(a.account_id,'') is null or a.execution_instance_id is null or nullif(a.credential_ref,'') is null
  or nullif(a.provider_account_identity,'') is null
  or not exists(select 1 from hashibot_profiles where id=p_owner and role='admin')
  or p#>>'{scope,accountId}' is distinct from p_account::text or p#>>'{scope,customerId}' is distinct from p_owner::text
  or p#>>'{scope,provider}' is distinct from 'BYBIT' or p#>>'{scope,environment}' is distinct from 'DEMO'
  or p->>'approvedBy' is distinct from p_owner::text or nullif(p->>'approvalId','') is null
  or coalesce((p->>'maximumCryptoLeverage')::numeric,0)<=0
  or coalesce((p->>'hardPerTradeRiskAmount')::numeric,0)<=0
  or public.execution_environment_permitted(a.id) is distinct from true
  -- Native submission records are written under the same account row lock
  -- before production sends an order. Reject any pre-pause in-flight adoption.
  or exists(select 1 from crypto_account_execution_truth x where x.execution_account_id=a.id and x.customer_id=p_owner and x.lifecycle_state not in('CLOSED','REJECTED'))
  or exists(select 1 from ai_execution_reservations x where x.execution_account_id=a.id and x.customer_id=p_owner and x.state<>'RELEASED')
  or not exists(select 1 from execution_entitlement_bindings b join phase_h_entitlements e
   on e.id=b.entitlement_id and e.customer_id=b.customer_id
   where b.execution_account_id=a.id and e.execution_account_id=a.id and b.customer_id=p_owner and b.state='ACTIVE'
    and e.source='OWNER_DEMO' and e.state in('ACTIVE','TRIAL','GRACE') and (e.valid_until is null or e.valid_until>t))
 then raise exception 'OWNER_DEMO_PAUSED_APPROVED_ACCOUNT_REQUIRED';end if;
 return jsonb_build_object('customer_id',a.customer_id,'provider','bybit','environment','demo','execution_account_id',a.id,
  'account_id',a.account_id,'execution_instance_id',a.execution_instance_id,'credential_ref',a.credential_ref,
  'provider_account_identity',a.provider_account_identity,
  'execution_scope_key',a.customer_id::text||':bybit:'||a.account_id||':'||a.execution_instance_id::text,
  'capital_approval_id',p->>'approvalId','maximum_leverage',least((p->>'maximumCryptoLeverage')::numeric,20),
  'maximum_test_risk',least((p->>'hardPerTradeRiskAmount')::numeric,1));
end$$;

create function hashibot_private.owner_demo_lifecycle_account_guard() returns trigger language plpgsql security definer
set search_path=pg_catalog,public,hashibot_private as $$begin
 if exists(select 1 from owner_demo_lifecycle_tests where execution_account_id=old.id and completed_at is null)
  and ((new.id,new.customer_id,new.account_id,new.provider,new.environment,new.execution_instance_id,new.credential_ref,new.provider_account_identity,
        new.account_mode,new.launch_archived_at,new.policy_overrides#>'{ai_execution,personal_capital}')
   is distinct from (old.id,old.customer_id,old.account_id,old.provider,old.environment,old.execution_instance_id,old.credential_ref,old.provider_account_identity,
        old.account_mode,old.launch_archived_at,old.policy_overrides#>'{ai_execution,personal_capital}')
   or new.execution_enabled is distinct from false or new.runtime_control is distinct from 'PAUSE_NEW_ENTRIES'
   or new.enabled is distinct from true or new.monitor_enabled is distinct from true)
 then raise exception 'OWNER_DEMO_TEST_UNFINISHED_RECOVER_BEFORE_ACCOUNT_CHANGE';end if;
 return new;
end$$;
create trigger owner_demo_lifecycle_account_guard before update on public.connected_execution_accounts
 for each row execute function hashibot_private.owner_demo_lifecycle_account_guard();

create function public.claim_owner_demo_lifecycle(p_owner uuid,p_account uuid,p_run uuid,p_request jsonb default null) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,hashibot_private as $$
declare r owner_demo_lifecycle_tests;s jsonb;t timestamptz:=clock_timestamp();token uuid:=gen_random_uuid();got boolean;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 -- Account row serialization also prevents a control update racing the first journal.
 perform 1 from connected_execution_accounts where id=p_account and customer_id=p_owner for update;
 if not found then raise exception 'OWNER_DEMO_ACCOUNT_REQUIRED';end if;
 select * into r from owner_demo_lifecycle_tests where id=p_run for update;
 if found then
  if r.customer_id<>p_owner or r.execution_account_id<>p_account or (p_request is not null and p_request is distinct from r.request)
   then raise exception 'OWNER_DEMO_RUN_BINDING_MISMATCH';end if;
  if r.completed_at is not null then return to_jsonb(r);end if;
  if r.lease_expires_at>t then raise exception 'OWNER_DEMO_RUN_BUSY';end if;
 else
  if p_request is null or p_request->>'symbol' is distinct from 'ETHUSDT' or p_request->>'side' is distinct from 'BUY'
   or jsonb_typeof(p_request->'notionalCap') is distinct from 'number' or (p_request->>'notionalCap')::numeric not between 1 and 50
   or jsonb_typeof(p_request->'maxHoldSeconds') is distinct from 'number' or (p_request->>'maxHoldSeconds')::numeric not between 10 and 60
   or p_request is distinct from jsonb_build_object('symbol','ETHUSDT','side','BUY','notionalCap',(p_request->>'notionalCap')::numeric,'maxHoldSeconds',((p_request->>'maxHoldSeconds')::numeric)::integer)
   then raise exception 'OWNER_DEMO_BOUNDED_REQUEST_REQUIRED';end if;
  s:=owner_demo_lifecycle_scope(p_owner,p_account);
  insert into owner_demo_lifecycle_tests(id,customer_id,execution_account_id,scope,request) values(p_run,p_owner,p_account,s,p_request) returning * into r;
 end if;
 s:=owner_demo_lifecycle_scope(p_owner,p_account);
 if s is distinct from r.scope then raise exception 'OWNER_DEMO_STORED_SCOPE_CHANGED';end if;
 -- Reclaim our own expired invocation, or acquire the ordinary monitor lease.
 update execution_monitor_leases set expires_at=t+interval '120 seconds'
  where execution_scope_key=s->>'execution_scope_key' and run_id=p_run and state='running';
 got:=found;
 if not got then got:=public.acquire_execution_monitor_lease(s->>'execution_scope_key',p_owner,'bybit',s->>'account_id',(s->>'execution_instance_id')::uuid,p_run,120);end if;
 if not got then raise exception 'OWNER_DEMO_ACCOUNT_MONITOR_BUSY';end if;
 update owner_demo_lifecycle_tests set lease_token=token,lease_expires_at=t+interval '45 seconds',updated_at=t where id=p_run returning * into r;
 return to_jsonb(r);
end$$;

create function public.save_owner_demo_lifecycle(p_run uuid,p_token uuid,p_version integer,p_journal jsonb,p_release boolean default false) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,hashibot_private as $$
declare r owner_demo_lifecycle_tests;t timestamptz:=clock_timestamp();terminal boolean;cmd record;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into r from owner_demo_lifecycle_tests where id=p_run for update;
 if not found or r.completed_at is not null or r.lease_token is distinct from p_token or r.version is distinct from p_version or r.lease_expires_at<=t
  then raise exception 'OWNER_DEMO_LEASE_OR_VERSION_LOST';end if;
 if owner_demo_lifecycle_scope(r.customer_id,r.execution_account_id) is distinct from r.scope then raise exception 'OWNER_DEMO_STORED_SCOPE_CHANGED';end if;
 if p_journal->>'schema' is distinct from 'owner-demo-lifecycle/v1' or p_journal->>'kind' is distinct from 'OPERATOR_DEMO_TEST'
  or jsonb_typeof(p_journal->'commands') is distinct from 'object' or octet_length(p_journal::text)>250000
  or (r.journal?'plan' and p_journal->'plan' is distinct from r.journal->'plan')
  or (r.journal?'protection' and p_journal->'protection' is distinct from r.journal->'protection')
  or (r.journal?'preflight' and p_journal->'preflight' is distinct from r.journal->'preflight')
 then raise exception 'OWNER_DEMO_IMMUTABLE_JOURNAL_REQUIRED';end if;
 for cmd in select key,value from jsonb_each(r.journal->'commands') loop
  if p_journal#>array['commands',cmd.key,'request'] is distinct from cmd.value->'request'
   or p_journal#>array['commands',cmd.key,'requestedAt'] is distinct from cmd.value->'requestedAt'
   or (cmd.value?'ackId' and p_journal#>array['commands',cmd.key,'ackId'] is distinct from cmd.value->'ackId')
   then raise exception 'OWNER_DEMO_COMMAND_IMMUTABLE';end if;
 end loop;
 terminal:=p_journal->>'state' in('COMPLETE','ABORTED');
 if terminal and (p_journal#>>'{final,ownOrdersRemaining}' is distinct from '0'
  or (p_journal->>'state'='COMPLETE' and (p_journal#>>'{final,flat}' is distinct from 'true' or p_journal#>>'{final,fillsReconciled}' is distinct from 'true'))
  or (p_journal->>'state'='ABORTED' and (
   (not(p_journal->'commands'?'entry') and p_journal#>>'{final,noEntrySubmission}'='true')
   or (p_journal#>>'{final,flat}'='true' and p_journal#>>'{final,entryTerminalUnfilled}'='true')) is not true))
  then raise exception 'OWNER_DEMO_NATIVE_TERMINAL_PROOF_REQUIRED';end if;
 update execution_monitor_leases set expires_at=t+interval '120 seconds',state=case when terminal then 'completed' else 'running' end,
  completed_at=case when terminal then t else null end
  where execution_scope_key=r.scope->>'execution_scope_key' and run_id=p_run and state='running' and expires_at>t;
 if not found then raise exception 'OWNER_DEMO_SHARED_MONITOR_LEASE_LOST';end if;
 update owner_demo_lifecycle_tests set journal=p_journal,version=version+1,updated_at=t,
  completed_at=case when terminal then t else null end,
  lease_token=case when p_release or terminal then null else p_token end,
  lease_expires_at=case when p_release or terminal then null else t+interval '45 seconds' end
  where id=p_run returning * into r;
 return to_jsonb(r);
end$$;

create function public.owner_demo_lifecycle_status(p_owner uuid,p_account uuid,p_run uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,hashibot_private as $$declare r owner_demo_lifecycle_tests;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into r from owner_demo_lifecycle_tests where id=p_run and customer_id=p_owner and execution_account_id=p_account;
 if not found then raise exception 'OWNER_DEMO_RUN_NOT_FOUND';end if;
 return to_jsonb(r)-'lease_token';
end$$;

revoke all on function hashibot_private.owner_demo_lifecycle_scope(uuid,uuid),hashibot_private.owner_demo_lifecycle_account_guard() from public,anon,authenticated,service_role;
revoke all on function public.claim_owner_demo_lifecycle(uuid,uuid,uuid,jsonb),public.save_owner_demo_lifecycle(uuid,uuid,integer,jsonb,boolean),public.owner_demo_lifecycle_status(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.claim_owner_demo_lifecycle(uuid,uuid,uuid,jsonb),public.save_owner_demo_lifecycle(uuid,uuid,integer,jsonb,boolean),public.owner_demo_lifecycle_status(uuid,uuid,uuid) to service_role;
revoke all on function public.issue_owner_demo_invocation(jsonb),public.consume_owner_demo_invocation(text,jsonb) from public,anon,authenticated;
grant execute on function public.issue_owner_demo_invocation(jsonb),public.consume_owner_demo_invocation(text,jsonb) to service_role;
commit;
