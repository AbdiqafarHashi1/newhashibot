-- Keep Cell 47 intent and private co-pilot state scoped to a connected account.
create table public.cell47_scan_batches (
 boundary timestamptz primary key,
 signals jsonb not null check(jsonb_typeof(signals)='array'),
 h4_atr jsonb not null check(jsonb_typeof(h4_atr)='object')
);
create table public.cell47_account_intents (
 id uuid primary key default gen_random_uuid(),
 execution_account_id uuid not null references public.connected_execution_accounts(id),
 customer_id uuid not null references auth.users(id),
 boundary timestamptz not null references public.cell47_scan_batches(boundary),
 signal jsonb not null,
 profile_revision uuid not null,
 priority int not null check(priority>0),
 state text not null default 'PENDING' check(state in('PENDING','CLAIMED','DISPATCHED','PLACED','CLOSED','BLOCKED','UNCERTAIN','EXPIRED')),
 reason text,
 telegram_user_id text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(execution_account_id,boundary,signal,profile_revision)
);
alter table public.cell47_scan_batches enable row level security;
alter table public.cell47_account_intents enable row level security;
revoke all on public.cell47_scan_batches,public.cell47_account_intents from anon,authenticated;

create table public.cell47_account_locks (
 execution_account_id uuid not null references connected_execution_accounts(id),
 profile_revision uuid not null,
 scope text not null,
 reason text not null,
 created_at timestamptz not null default now(),
 primary key(execution_account_id,profile_revision,scope)
);
alter table public.cell47_account_locks enable row level security;
revoke all on public.cell47_account_locks from anon,authenticated;

create function public.admin_set_cell47_account_controls(p_actor uuid,p_customer uuid,p_account uuid,p_rules jsonb)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare a connected_execution_accounts; snapshot mt5_account_snapshots; approved jsonb; next_mode text;
begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account and customer_id=p_customer for update;
 if not found then raise exception 'ACCOUNT_OWNERSHIP_REQUIRED';end if;
 if a.runtime_control not in('PAUSE_NEW_ENTRIES','MANAGE_ONLY','STOP_AFTER_FLAT','EMERGENCY_STOP') then raise exception 'CELL47_PAUSE_ENTRIES_BEFORE_SWITCH';end if;
 if upper(a.provider) in('MT5_PERSONAL','MT5_PROP') then
  select s.* into snapshot from mt5_account_snapshots s join mt5_accounts m on m.id=s.account_id
   where m.id::text=a.provider_account_identity and m.user_id=p_customer order by s.captured_at desc limit 1;
  if snapshot.id is null or snapshot.captured_at not between now()-interval '90 seconds' and clock_timestamp()
   or snapshot.positions is distinct from '[]'::jsonb or snapshot.orders is distinct from '[]'::jsonb then raise exception 'ACCOUNT_MUST_BE_CONFIRMED_FLAT';end if;
  if exists(select 1 from mt5_commands where account_id=snapshot.account_id and lower(status) in('pending','queued','claimed','running','submitted') and expires_at>now())
   or exists(select 1 from mt5_account_execution_truth where execution_account_id=a.id and lifecycle_state not in('CLOSED','TP2_CLOSED','REJECTED')) then raise exception 'ACCOUNT_HAS_UNRESOLVED_EXECUTION';end if;
 elsif a.provider in('bybit','binance') then
  if not exists(select 1 from execution_account_runtime_proof p where p.customer_id=a.customer_id and p.provider=a.provider
   and p.account_id=a.account_id and p.execution_instance_id=a.execution_instance_id and p.credential_ref=a.credential_ref
   and p.monitor_status='healthy' and p.observed_at between now()-interval '90 seconds' and clock_timestamp()
   and p.account_state->>'flat_verified'='true' and p.account_state->'positions'='[]'::jsonb and p.account_state->'open_orders'='[]'::jsonb)
   then raise exception 'ACCOUNT_MUST_BE_CONFIRMED_FLAT';end if;
  if exists(select 1 from crypto_account_execution_truth where execution_account_id=a.id and lifecycle_state not in('CLOSED','REJECTED'))
   then raise exception 'ACCOUNT_HAS_UNRESOLVED_EXECUTION';end if;
 else raise exception 'CELL47_PROVIDER_MISMATCH';
 end if;
 if exists(select 1 from cell47_account_locks where execution_account_id=a.id and reason='STATIC_GUARD') then raise exception 'CELL47_STATIC_GUARD_LOCKED';end if;
 if exists(select 1 from cell47_account_intents where execution_account_id=a.id and state in('CLAIMED','DISPATCHED','PLACED','UNCERTAIN'))
  then raise exception 'ACCOUNT_HAS_UNRESOLVED_EXECUTION';end if;
 if p_rules->>'firm_profile'='PERSONAL' then
  if a.account_mode<>'PERSONAL' then raise exception 'CELL47_PERSONAL_ACCOUNT_REQUIRED';end if;
  approved:=null;next_mode:=a.account_mode;
 else
  if p_rules->>'schema_version' is distinct from 'crypto-prop-account-rules/v1' or p_rules->>'bundle' is distinct from 'CELL47_CRYPTO_PROP'
   or coalesce(p_rules->>'account_stage','') not in('PHASE_1','PHASE_2','FUNDED')
   or not coalesce(case p_rules->>'firm_profile'
    when 'CFT_2STEP' then a.provider='MT5_PROP' and p_rules->>'adapter'='MT5_BRIDGE'
    when 'BRIGHT_2STEP' then a.provider='MT5_PROP' and p_rules->>'adapter'='MT5_BRIDGE'
    when 'HYRO_BYBIT_2STEP' then a.provider='bybit' and p_rules->>'adapter'='BYBIT_API'
    when 'BREAKOUT_1STEP_MANUAL' then p_rules->>'account_stage'<>'PHASE_2' and p_rules->>'adapter'='TELEGRAM_SIGNAL'
    else false end,false) then raise exception 'CELL47_PROVIDER_MISMATCH';end if;
  next_mode:=case when p_rules->>'account_stage'='FUNDED' then 'PROP_FUNDED' else 'PROP_EVALUATION' end;
  if p_rules->>'adapter'='TELEGRAM_SIGNAL' then next_mode:=a.account_mode;end if;
  approved:=p_rules||jsonb_build_object('customer_id',a.customer_id,'execution_account_id',a.id,'policy_version',a.policy_version,
   'approved_by',p_actor,'approved_at',clock_timestamp(),'profile_revision',gen_random_uuid());
 end if;
 update cell47_account_intents set state='EXPIRED',reason='PROFILE_CHANGED',updated_at=now() where execution_account_id=a.id and state='PENDING';
 update connected_execution_accounts set account_mode=next_mode,execution_enabled=false,phase_h_certification_status='REQUIRED',
  policy_overrides=coalesce(policy_overrides,'{}'::jsonb)-'approved_prop_rules'||
   case when approved is null then '{}'::jsonb else jsonb_build_object('approved_prop_rules',approved) end,updated_at=now() where id=a.id;
 insert into phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata)
  values(a.customer_id,a.id,p_actor,'ADMIN_CELL47_PROFILE_CHANGED',jsonb_build_object('firm_profile',p_rules->>'firm_profile','account_stage',p_rules->>'account_stage'));
 return jsonb_build_object('execution_account_id',a.id,'new_entries_enabled',false,'certification','REQUIRED');
end $$;
revoke all on function public.admin_set_cell47_account_controls(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.admin_set_cell47_account_controls(uuid,uuid,uuid,jsonb) to service_role;

create function public.enqueue_cell47_account_intents()
returns int language plpgsql security definer set search_path=public,pg_temp as $$
declare added int;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 update cell47_account_intents set state='EXPIRED',updated_at=now() where state='PENDING' and boundary<=now()-interval '5 minutes';
 insert into cell47_account_intents(execution_account_id,customer_id,boundary,signal,profile_revision,priority)
 select a.id,a.customer_id,b.boundary,s.signal,(r.rules->>'profile_revision')::uuid,s.ordinality::int
 from connected_execution_accounts a
 cross join lateral (select a.policy_overrides->'approved_prop_rules' rules) r
 join cell47_scan_batches b on b.boundary > now()-interval '5 minutes' and b.boundary<=now()
 cross join lateral jsonb_array_elements(b.signals) with ordinality s(signal,ordinality)
 where r.rules->>'bundle'='CELL47_CRYPTO_PROP' and r.rules->>'policy_version'=a.policy_version
  and a.enabled and a.execution_enabled and a.runtime_control in('START','RESUME')
  and public.execution_environment_permitted(a.id)
  and case r.rules->>'firm_profile'
   when 'CFT_2STEP' then a.provider='MT5_PROP'
   when 'BRIGHT_2STEP' then a.provider='MT5_PROP'
   when 'HYRO_BYBIT_2STEP' then a.provider='bybit'
   when 'BREAKOUT_1STEP_MANUAL' then r.rules->>'adapter'='TELEGRAM_SIGNAL'
   else false end
 on conflict do nothing;
 get diagnostics added=row_count;return added;
end $$;
revoke all on function public.enqueue_cell47_account_intents() from public,anon,authenticated;
grant execute on function public.enqueue_cell47_account_intents() to service_role;

-- Fan out scanner confirmations only to compatible account modes and providers.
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

create function public.claim_cell47_account_intent(p_intent uuid)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare item cell47_account_intents; a connected_execution_accounts; rules jsonb;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into item from cell47_account_intents where id=p_intent;
 if not found then return false;end if;
 select * into a from connected_execution_accounts where id=item.execution_account_id and customer_id=item.customer_id for update;
 if not found then return false;end if;
 rules:=a.policy_overrides->'approved_prop_rules';
 if a.execution_enabled is distinct from true or not a.enabled or a.runtime_control not in('START','RESUME')
  or rules->>'profile_revision' is distinct from item.profile_revision::text
  or rules->>'policy_version' is distinct from a.policy_version
  or exists(select 1 from cell47_account_locks l where l.execution_account_id=a.id and l.profile_revision=item.profile_revision and l.scope in('STAGE',to_char(now() at time zone 'UTC','YYYY-MM-DD')))
  or item.boundary<=now()-interval '5 minutes' or public.execution_environment_permitted(a.id) is distinct from true then return false;end if;
 if (select count(*) from cell47_account_intents i where i.execution_account_id=a.id and i.state in('CLAIMED','DISPATCHED','PLACED','UNCERTAIN')) >= (rules->>'max_concurrent')::int
  or exists(select 1 from cell47_account_intents i where i.execution_account_id=a.id and i.state in('CLAIMED','DISPATCHED','PLACED','UNCERTAIN')
    and (i.signal->>'symbol'=item.signal->>'symbol' or (i.signal->>'symbol' not in('BTCUSDT','ETHUSDT') and item.signal->>'symbol' not in('BTCUSDT','ETHUSDT'))))
  then return false;end if;
 update cell47_account_intents set state='CLAIMED',updated_at=clock_timestamp() where id=p_intent and state='PENDING';
 return found;
end $$;
revoke all on function public.claim_cell47_account_intent(uuid) from public,anon,authenticated;
grant execute on function public.claim_cell47_account_intent(uuid) to service_role;

create function public.confirm_cell47_manual_intent(p_intent uuid,p_user text,p_action text)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare item cell47_account_intents; a connected_execution_accounts;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if p_action not in('placed','closed') then return false;end if;
 select * into item from cell47_account_intents where id=p_intent and telegram_user_id=p_user;
 if not found then return false;end if;
 select * into a from connected_execution_accounts where id=item.execution_account_id and customer_id=item.customer_id for update;
 if not found or a.policy_overrides->'approved_prop_rules'->>'firm_profile' is distinct from 'BREAKOUT_1STEP_MANUAL'
   or a.policy_overrides->'approved_prop_rules'->>'profile_revision' is distinct from item.profile_revision::text
   or not exists(select 1 from telegram_links where user_id=item.customer_id and status='connected' and telegram_user_id::text=p_user) then return false;end if;
 update cell47_account_intents set state=upper(p_action),updated_at=clock_timestamp()
  where id=p_intent and telegram_user_id=p_user and (p_action='placed' and state in('DISPATCHED','UNCERTAIN') or p_action='closed' and state='PLACED');
 return found or exists(select 1 from cell47_account_intents where id=p_intent and telegram_user_id=p_user and state=upper(p_action));
end $$;
revoke all on function public.confirm_cell47_manual_intent(uuid,text,text) from public,anon,authenticated;
grant execute on function public.confirm_cell47_manual_intent(uuid,text,text) to service_role;

alter table public.cell47_account_intents add column venue_execution jsonb not null default '{}'::jsonb;


grant select,insert,update on public.cell47_scan_batches,public.cell47_account_intents,public.cell47_account_locks to service_role;
