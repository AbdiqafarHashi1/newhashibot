begin;
-- Native engines earn system certification from the authorization that existed
-- before submission and authenticated broker protection/settlement evidence.
-- This is a transport/protection round trip, never performance qualification.
alter table public.customer_system_certification_runs add column native_scope jsonb not null default '{}';
alter table public.customer_system_certification_runs add column native_source jsonb not null default '{}';

create function public.native_certification_scope(p_account uuid) returns jsonb
language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare a connected_execution_accounts;r jsonb;family text;begin
 select * into a from connected_execution_accounts where id=p_account;
 if not found then return null;end if;
 r:=a.policy_overrides->'approved_prop_rules';
 if r->>'bundle'='CELL47_CRYPTO_PROP' then
  family:='CELL47';
  -- Per-account approval IDs differ between demo and live. Every trading rule,
  -- stage, engine selection and risk setting remains part of the comparison.
  r:=(r-'approved_at'-'approved_by'-'profile_revision'-'execution_account_id'-'customer_id')
    ||case when r ? 'strategy_selection' then jsonb_build_object('strategy_selection',(r->'strategy_selection')-'execution_account_id'-'customer_id'-'environment'-'selected_by') else '{}'::jsonb end;
 elsif a.policy_overrides#>>'{gold_turbo,enabled}'='true' then family:='GOLD_TURBO';r:=a.policy_overrides->'gold_turbo';
 else return null;end if;
 return jsonb_build_object('schema','native-certification-scope/v1','family',family,'engine_version',case when family='CELL47' then 'cell47/v1'
  when r->>'execution_style'='RAPID_BASKET' then '0.2.0-rapid-research' else '0.1.0-research' end,'provider',upper(a.provider),'account_mode',a.account_mode,
  'policy_version',a.policy_version,'policy_configuration',jsonb_build_object('preset',a.policy_preset)||coalesce(a.policy_overrides->'policy_configuration','{}'), 'profile',r);
end $$;
revoke all on function public.native_certification_scope(uuid) from public,anon,authenticated;
grant execute on function public.native_certification_scope(uuid) to service_role;

create function public.stamp_cell47_certification_scope() returns trigger
language plpgsql security invoker set search_path=public,pg_temp as $$
declare i cell47_account_intents;s jsonb;begin
 if tg_op='UPDATE' then
  if new.native_scope is distinct from old.native_scope or new.native_source is distinct from old.native_source then raise exception 'NATIVE_CERTIFICATION_AUTHORIZATION_IMMUTABLE';end if;
  return new;
 end if;
 if new.strategy_version<>'cell47/v1' then return new;end if;
 select * into i from cell47_account_intents where id=new.signal_id and execution_account_id=new.execution_account_id and customer_id=new.customer_id;
 s:=public.native_certification_scope(new.execution_account_id);
 if i.id is null or s->>'family' is distinct from 'CELL47' or i.signal->>'engine' is distinct from new.strategy_id
  or i.profile_revision::text is distinct from (select policy_overrides#>>'{approved_prop_rules,profile_revision}' from connected_execution_accounts where id=i.execution_account_id)
 then raise exception 'CELL47_CERTIFICATION_AUTHORIZATION_REQUIRED';end if;
 new.native_scope:=s;new.native_source:=jsonb_build_object('kind','CELL47','intent_id',i.id,'profile_revision',i.profile_revision);
 return new;
end $$;
revoke all on function public.stamp_cell47_certification_scope() from public,anon,authenticated;
create trigger native_certification_scope before insert or update of native_scope,native_source on public.customer_system_certification_runs
for each row execute function public.stamp_cell47_certification_scope();

create table public.gold_turbo_demo_authorizations(
 id uuid primary key default gen_random_uuid(),execution_account_id uuid not null references public.connected_execution_accounts(id),
 customer_id uuid not null,mt5_account_id uuid not null references public.mt5_accounts(id),bridge_id text not null,worker_id text not null,
 native_scope jsonb not null,lease jsonb not null,issued_at timestamptz not null,expires_at timestamptz not null,
 check(expires_at>issued_at and expires_at<=issued_at+interval '30 seconds')
);
create index gold_turbo_demo_authorizations_account on public.gold_turbo_demo_authorizations(execution_account_id,issued_at desc);
alter table public.gold_turbo_demo_authorizations enable row level security;
revoke all on public.gold_turbo_demo_authorizations from public,anon,authenticated;
grant select,insert on public.gold_turbo_demo_authorizations to service_role;

create function public.register_gold_turbo_demo_authorization(p_account uuid,p_mt5_account uuid,p_bridge text,p_worker text,p_configuration jsonb,p_lease jsonb) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare a connected_execution_accounts;m mt5_accounts;s jsonb;result uuid;issued timestamptz;expiry timestamptz;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account and provider_account_identity=p_mt5_account::text for share;
 select * into m from mt5_accounts where id=p_mt5_account and user_id=a.customer_id and bridge_id=p_bridge;
 s:=public.native_certification_scope(a.id);issued:=to_timestamp((p_lease->>'issued_at_ms')::numeric/1000);expiry:=to_timestamp((p_lease->>'expires_at_ms')::numeric/1000);
 if a.id is null or a.environment is distinct from 'demo' or a.account_mode is distinct from 'PERSONAL' or coalesce(a.provider,'') not in('MT5_PERSONAL','MT5')
  or a.enabled is not true or a.execution_enabled is not true or coalesce(a.runtime_control,'') not in('START','RESUME') or a.policy_version is null
  or s->>'family' is distinct from 'GOLD_TURBO' or a.policy_overrides->'gold_turbo' is distinct from p_configuration
  or m.id is null or m.credential_ref is distinct from a.credential_ref or m.credential_capability is distinct from 'master' or m.operational is not true or m.execution_enabled is not true
  or p_lease->>'schema' is distinct from 'gold-turbo-lease/v1' or p_lease->>'account_mode' is distinct from 'PERSONAL'
  or p_lease->>'execution_account_id' is distinct from a.id::text or p_lease->>'account_id' is distinct from m.id::text
  or p_lease->>'owner_id' is distinct from a.customer_id::text or p_lease->>'bridge_id' is distinct from p_bridge or p_lease->>'worker_id' is distinct from p_worker
  or p_lease->>'environment' is distinct from 'demo' or coalesce(m.server,'')='' or p_lease->>'server' is distinct from m.server
  or issued is null or issued not between clock_timestamp()-interval '10 seconds' and clock_timestamp()+interval '2 seconds'
  or expiry is null or expiry<=clock_timestamp() or expiry>issued+interval '30 seconds'
  or jsonb_typeof(p_lease->'strategy_ids') is distinct from 'array' or jsonb_array_length(p_lease->'strategy_ids')=0
  or p_lease->'strategy_ids' is distinct from p_configuration->'strategy_ids'
  or p_lease->>'risk_pct' is null or (p_lease->>'risk_pct')::numeric::text in('NaN','Infinity','-Infinity')
  or (p_lease->>'risk_pct')::numeric not between .01 and coalesce((p_configuration->>'risk_pct')::numeric,.25)
  or not exists(select 1 from mt5_bridge_registry b where b.bridge_id=p_bridge and b.worker_id=p_worker and b.revoked_at is null and b.lease_expires_at>clock_timestamp())
  or not exists(select 1 from execution_entitlement_bindings b join phase_h_entitlements e on e.id=b.entitlement_id
   where b.execution_account_id=a.id and b.customer_id=a.customer_id and b.state='ACTIVE' and e.execution_account_id=a.id and e.customer_id=a.customer_id
   and e.state='ACTIVE' and e.source<>'NOT_CONFIGURED' and e.valid_from<=clock_timestamp() and e.valid_until>=expiry)
 then raise exception 'GOLD_DEMO_AUTHORIZATION_SCOPE_REQUIRED';end if;
 insert into gold_turbo_demo_authorizations(execution_account_id,customer_id,mt5_account_id,bridge_id,worker_id,native_scope,lease,issued_at,expires_at)
 values(a.id,a.customer_id,m.id,p_bridge,p_worker,s,p_lease,issued,expiry) returning id into result;return result;
end $$;
revoke all on function public.register_gold_turbo_demo_authorization(uuid,uuid,text,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.register_gold_turbo_demo_authorization(uuid,uuid,text,text,jsonb,jsonb) to service_role;

create function public.record_gold_turbo_demo_roundtrip(p_authorization uuid,p_snapshot bigint,p_evidence jsonb) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare g gold_turbo_demo_authorizations;s mt5_account_snapshots;a connected_execution_accounts;d jsonb;position jsonb;proof jsonb;ids jsonb:='[]';
 pid text;comment_value text;symbol_value text;side_value text;entered numeric:=0;closed numeric:=0;net numeric:=0;opened timestamptz;finished timestamptz;at timestamptz;
 protected_at timestamptz;submitted_at timestamptz;requested numeric;stop_price numeric;target_price numeric;qty numeric;result uuid;strategy text;version_value text;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into g from gold_turbo_demo_authorizations where id=p_authorization;
 select * into a from connected_execution_accounts where id=g.execution_account_id and customer_id=g.customer_id;
 select * into s from mt5_account_snapshots where id=p_snapshot and account_id=g.mt5_account_id and owner_id=g.customer_id and bridge_id=g.bridge_id and worker_id=g.worker_id;
 pid:=p_evidence->>'position_id';comment_value:=p_evidence->>'comment';symbol_value:=p_evidence->>'symbol';side_value:=p_evidence->>'side';
 strategy:=p_evidence->>'strategy_id';version_value:=p_evidence->>'strategy_version';position:=p_evidence->'protected_position';
 protected_at:=to_timestamp((p_evidence->>'protected_at_ms')::numeric/1000);submitted_at:=to_timestamp((p_evidence->>'submitted_at_ms')::numeric/1000);requested:=(p_evidence->>'requested_quantity')::numeric;
 stop_price:=(p_evidence->>'stop')::numeric;target_price:=(p_evidence->>'target')::numeric;
 if g.id is null or a.environment is distinct from 'demo' or s.id is null or s.terminal_authenticated is not true
  or s.terminal_identity->>'provider_environment' is distinct from 'demo' or s.read_status->>'history' is distinct from 'true'
  or s.read_status->>'positions' is distinct from 'true' or s.read_status->>'orders' is distinct from 'true'
  or jsonb_typeof(s.history) is distinct from 'array' or jsonb_typeof(s.positions) is distinct from 'array' or jsonb_typeof(s.orders) is distinct from 'array'
  or coalesce(s.currency,'')='' or s.captured_at is null
  or s.captured_at not between clock_timestamp()-interval '60 seconds' and clock_timestamp()+interval '2 seconds'
  or g.native_scope is distinct from public.native_certification_scope(a.id) or p_evidence->>'schema' is distinct from 'gold-turbo-roundtrip/v1'
  or p_evidence->>'authorization_id' is distinct from g.id::text or p_evidence->>'protection_incident'='true'
  or coalesce(pid,'')='' or coalesce(comment_value,'') !~ '^ht:[A-Za-z0-9_-]{1,24}$' or coalesce(symbol_value,'')='' or coalesce(side_value,'') not in('BUY','SELL')
  or (g.lease->'strategy_ids' ? strategy) is distinct from true or version_value is distinct from g.native_scope->>'engine_version'
  or requested is null or requested<=0 or requested::text in('NaN','Infinity','-Infinity')
  or stop_price is null or stop_price<=0 or stop_price::text in('NaN','Infinity','-Infinity')
  or target_price is null or target_price<=0 or target_price::text in('NaN','Infinity','-Infinity') or protected_at is null or submitted_at is null
  or position->>'identifier' is distinct from pid or position->>'symbol' is distinct from symbol_value or position->>'comment' is distinct from comment_value
  or position->>'magic' is distinct from '886006' or upper(position->>'side') is distinct from side_value
  or coalesce((position->>'quantity')::numeric,0)<=0 or coalesce((position->>'sl')::numeric,0)<=0 or coalesce((position->>'tp')::numeric,0)<=0
  or coalesce((position->>'entry_price')::numeric,0)<=0 or (position->>'quantity')::numeric::text in('NaN','Infinity','-Infinity')
  or (position->>'sl')::numeric::text in('NaN','Infinity','-Infinity') or (position->>'tp')::numeric::text in('NaN','Infinity','-Infinity')
  or (position->>'entry_price')::numeric::text in('NaN','Infinity','-Infinity')
  or (case side_value when 'BUY' then (position->>'sl')::numeric<stop_price or (position->>'tp')::numeric<=(position->>'entry_price')::numeric
      else (position->>'sl')::numeric>stop_price or (position->>'tp')::numeric>=(position->>'entry_price')::numeric end)
  or exists(select 1 from jsonb_array_elements(s.positions) p where coalesce(p->>'identifier',p->>'ticket')=pid)
  or exists(select 1 from jsonb_array_elements(s.orders) o where o->>'comment'=comment_value)
 then raise exception 'GOLD_NATIVE_PROTECTED_CLOSURE_REQUIRED';end if;
 for d in select x from jsonb_array_elements(s.history) x where x->>'position_id'=pid loop
  if d->>'symbol' is distinct from symbol_value or coalesce(d->>'entry','') not in('0','1','3') or coalesce(d->>'ticket','')='' or ids ? (d->>'ticket')
   or coalesce((d->>'volume')::numeric,0)<=0 or (d->>'volume')::numeric::text in('NaN','Infinity','-Infinity')
   or (d->>'profit')::numeric::text in('NaN','Infinity','-Infinity') or (d->>'commission')::numeric::text in('NaN','Infinity','-Infinity')
   or (d->>'swap')::numeric::text in('NaN','Infinity','-Infinity') or (d->>'fee')::numeric::text in('NaN','Infinity','-Infinity')
   or d->>'profit' is null or d->>'commission' is null or d->>'swap' is null or d->>'fee' is null then raise exception 'GOLD_COMPLETE_DEALS_REQUIRED';end if;
  at:=to_timestamp(coalesce((d->>'time_msc')::numeric/1000,(d->>'time')::numeric));qty:=(d->>'volume')::numeric;
  if at is null or at>s.captured_at then raise exception 'GOLD_DEAL_CLOCK_REQUIRED';end if;
  ids:=ids||jsonb_build_array(d->>'ticket');net:=net+(d->>'profit')::numeric+(d->>'commission')::numeric+(d->>'swap')::numeric+(d->>'fee')::numeric;
  if d->>'entry'='0' then
   if d->>'comment' is distinct from comment_value or d->>'magic' is distinct from '886006'
    or d->>'type' is distinct from (case side_value when 'BUY' then '0' else '1' end)
    or at<g.issued_at or at>g.expires_at+interval '10 seconds' then raise exception 'GOLD_AUTHORIZED_NATIVE_FILL_REQUIRED';end if;
   entered:=entered+qty;opened:=least(opened,at);
  else
   if d->>'type' is distinct from (case side_value when 'BUY' then '1' else '0' end) then raise exception 'GOLD_NATIVE_EXIT_SIDE_REQUIRED';end if;
   closed:=closed+qty;finished:=greatest(finished,at);
  end if;
 end loop;
 if entered<=0 or entered>requested+0.00000001 or abs(entered-closed)>0.00000001 or opened is null or finished is null
  or protected_at<opened or protected_at>finished or (position->>'quantity')::numeric>entered+0.00000001
  or submitted_at not between g.issued_at and g.expires_at or submitted_at>opened or finished<opened
  or s.terminal_identity#>>'{history_coverage,from}' is null or s.terminal_identity#>>'{history_coverage,to}' is null
  or (s.terminal_identity#>>'{history_coverage,from}')::timestamptz>opened or (s.terminal_identity#>>'{history_coverage,to}')::timestamptz<finished
 then raise exception 'GOLD_COMPLETE_PROTECTED_ROUNDTRIP_REQUIRED';end if;
 proof:=jsonb_build_object('kind','GOLD_TURBO','authorization_id',g.id,'snapshot_id',s.id,'position_id',pid,'deal_ids',ids,
  'source','MT5_AUTHENTICATED_DEALS','closed_at',finished,'net_pnl',net,'currency',s.currency,'protected_position',position,'protected_at',protected_at);
 insert into customer_system_certification_runs(certification_reference,customer_id,execution_account_id,account_type,provider,environment,status,
  execution_intent_id,execution_plan_id,provider_client_order_id,strategy_id,strategy_version,symbol,side,requested_quantity,submitted_quantity,
  authorized_risk_pct,provider_health,protection_state,expires_at,completed_at,reason_code,last_provider_evidence,native_scope,native_source)
 values('CUSTOMER_001',a.customer_id,a.id,'PERSONAL','MT5_PERSONAL','DEMO','PASSED','gold-native:'||pid,'gold-native:'||pid,comment_value,
  strategy,version_value,symbol_value,side_value,requested,entered,(g.lease->>'risk_pct')::numeric,'HEALTHY','VERIFIED',g.expires_at,clock_timestamp(),
  'GOLD_NATIVE_PROTECTED_ROUNDTRIP',proof,g.native_scope,proof)
 on conflict(execution_account_id,execution_plan_id) do nothing returning id into result;
 if result is null then select id into result from customer_system_certification_runs where execution_account_id=a.id and execution_plan_id='gold-native:'||pid and native_scope=g.native_scope;end if;
 if result is null then raise exception 'GOLD_NATIVE_PROOF_CONFLICT';end if;
 update connected_execution_accounts set phase_h_certification_status='PASSED',updated_at=clock_timestamp() where id=a.id;
 return result;
end $$;
revoke all on function public.record_gold_turbo_demo_roundtrip(uuid,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.record_gold_turbo_demo_roundtrip(uuid,bigint,jsonb) to service_role;

create function public.cell47_native_settlement_complete(p_settlement jsonb,p_execution jsonb) returns boolean
language plpgsql immutable set search_path=public,pg_temp as $$
declare row_value jsonb;quantity numeric:=0;net numeric:=0;ids jsonb:='[]';begin
 if coalesce(p_execution->>'side','') not in('Buy','Sell') or coalesce(p_execution#>>'{order,symbol}','')=''
  or coalesce((p_execution->>'qty')::numeric,0)<=0 or (p_execution->>'qty')::numeric::text in('NaN','Infinity','-Infinity')
  or coalesce((p_execution->>'step')::numeric,0)<=0 or (p_execution->>'step')::numeric::text in('NaN','Infinity','-Infinity')
  or p_settlement->>'source' is distinct from 'BYBIT_CLOSED_PNL' or p_settlement->>'accounting_schema' is distinct from 'bybit-closed-position/v1'
  or p_settlement->>'accounting_complete' is distinct from 'true' or p_settlement->>'fully_closed' is distinct from 'true'
  or p_settlement->>'currency' is distinct from 'USDT' or coalesce(p_settlement->>'entry_order_id','')=''
  or p_settlement->>'position_key' is distinct from (p_execution#>>'{order,symbol}')||':'||(p_settlement->>'entry_order_id')
  or coalesce((p_settlement->>'entry_quantity')::numeric,0)<=0 or coalesce((p_settlement->>'closed_quantity')::numeric,0)<=0
  or (p_settlement->>'entry_quantity')::numeric::text in('NaN','Infinity','-Infinity') or (p_settlement->>'closed_quantity')::numeric::text in('NaN','Infinity','-Infinity')
  or p_settlement->>'net_pnl' is null or (p_settlement->>'net_pnl')::numeric::text in('NaN','Infinity','-Infinity')
  or abs((p_settlement->>'closed_quantity')::numeric-(p_settlement->>'entry_quantity')::numeric)>coalesce((p_execution->>'step')::numeric,0)/100
  or (p_settlement->>'entry_quantity')::numeric>(p_execution->>'qty')::numeric+0.00000001
  or jsonb_typeof(p_settlement->'provider_rows') is distinct from 'array' or jsonb_array_length(p_settlement->'provider_rows')=0
  or jsonb_typeof(p_settlement->'ids') is distinct from 'array' or p_settlement->>'opened_at' is null or p_settlement->>'closed_at' is null
  or (p_settlement->>'closed_at')::timestamptz<(p_settlement->>'opened_at')::timestamptz then return false;end if;
 for row_value in select x from jsonb_array_elements(p_settlement->'provider_rows') x loop
  if coalesce(row_value->>'id','')='' or ids ? (row_value->>'id') or row_value->>'symbol' is distinct from p_execution#>>'{order,symbol}'
   or row_value->>'side' is distinct from (case p_execution->>'side' when 'Buy' then 'Sell' else 'Buy' end)
   or coalesce(row_value->>'exec_type','') not in('Trade','BustTrade') or coalesce((row_value->>'closed_size')::numeric,0)<=0
   or coalesce((row_value->>'entry_value')::numeric,0)<=0 or coalesce((row_value->>'exit_value')::numeric,0)<=0
   or (row_value->>'closed_size')::numeric::text in('NaN','Infinity','-Infinity')
   or (row_value->>'entry_value')::numeric::text in('NaN','Infinity','-Infinity') or (row_value->>'exit_value')::numeric::text in('NaN','Infinity','-Infinity')
   or row_value->>'open_fee' is null or row_value->>'close_fee' is null or row_value->>'net_pnl' is null
   or (row_value->>'open_fee')::numeric::text in('NaN','Infinity','-Infinity') or (row_value->>'close_fee')::numeric::text in('NaN','Infinity','-Infinity')
   or (row_value->>'net_pnl')::numeric::text in('NaN','Infinity','-Infinity')
   or row_value->>'updated_at' is null or (row_value->>'updated_at')::timestamptz not between (p_settlement->>'opened_at')::timestamptz and (p_settlement->>'closed_at')::timestamptz then return false;end if;
  ids:=ids||jsonb_build_array(row_value->>'id');quantity:=quantity+(row_value->>'closed_size')::numeric;net:=net+(row_value->>'net_pnl')::numeric;
 end loop;
 return coalesce(ids=p_settlement->'ids' and abs(quantity-(p_settlement->>'closed_quantity')::numeric)<=coalesce((p_execution->>'step')::numeric,0)/100
  and net=(p_settlement->>'net_pnl')::numeric,false);
exception when others then return false;
end $$;
revoke all on function public.cell47_native_settlement_complete(jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.cell47_native_settlement_complete(jsonb,jsonb) to service_role;

create function public.native_demo_certification_matches(p_cert uuid,p_demo uuid,p_live uuid,p_recent boolean default true) returns boolean
language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare r customer_system_certification_runs;a connected_execution_accounts;demo connected_execution_accounts;d execution_account_policy_decisions;i cell47_account_intents;g gold_turbo_demo_authorizations;begin
 select * into r from customer_system_certification_runs where id=p_cert;
 select * into a from connected_execution_accounts where id=p_live;
 select * into demo from connected_execution_accounts where id=p_demo;
 if r.id is null or a.id is null or demo.id is null or a.environment<>'live' or demo.environment not in('demo','testnet')
  or demo.customer_id<>a.customer_id or demo.provider<>a.provider or demo.account_mode<>a.account_mode
  or upper(r.provider) is distinct from upper(demo.provider) or upper(r.environment) is distinct from upper(demo.environment)
  or r.customer_id<>a.customer_id or r.execution_account_id<>demo.id or r.status<>'PASSED' or r.protection_state<>'VERIFIED'
  or r.completed_at is null or r.completed_at>now() or (p_recent and r.completed_at<=now()-interval '30 days') then return false;end if;
 if r.native_scope<>'{}' then
  if r.strategy_version is distinct from r.native_scope->>'engine_version' or r.native_scope is distinct from public.native_certification_scope(demo.id) or r.native_scope is distinct from public.native_certification_scope(a.id) then return false;end if;
  if r.native_source->>'kind'='GOLD_TURBO' then
   select * into g from gold_turbo_demo_authorizations where id=(r.native_source->>'authorization_id')::uuid
    and execution_account_id=demo.id and customer_id=a.customer_id and native_scope=r.native_scope;
   return g.id is not null and r.native_source=r.last_provider_evidence and exists(select 1 from mt5_account_snapshots s
    where s.id=(r.native_source->>'snapshot_id')::bigint and s.account_id=g.mt5_account_id and s.owner_id=a.customer_id and s.bridge_id=g.bridge_id
     and s.terminal_authenticated and s.terminal_identity->>'provider_environment'='demo');
  elsif r.native_source->>'kind'='CELL47' then
   select * into i from cell47_account_intents where id=(r.native_source->>'intent_id')::uuid
    and execution_account_id=demo.id and customer_id=a.customer_id and profile_revision::text=r.native_source->>'profile_revision'
    and signal->>'engine'=r.strategy_id;
   if i.id is null then return false;end if;
   if upper(demo.provider)='BYBIT' then
    return i.state='CLOSED' and i.venue_execution->>'filled'='true' and i.venue_execution->>'protection_verified'='true'
     and i.venue_execution->'settlement'=r.last_provider_evidence
     and public.cell47_native_settlement_complete(i.venue_execution->'settlement',i.venue_execution);
   end if;
  else return false;end if;
 end if;
 -- Ordinary execution and Cell47 MT5 both have real canonical decisions and
 -- attributed outcomes. Native Bybit/Gold never invent those rows.
 select * into d from execution_account_policy_decisions where id=r.decision_id and execution_account_id=demo.id and customer_id=a.customer_id;
 return d.id is not null and d.decision in('ALLOW','REDUCE') and d.policy_version=a.policy_version
  and d.configuration=(jsonb_build_object('preset',a.policy_preset)||coalesce(a.policy_overrides->'policy_configuration','{}'))
  and exists(select 1 from account_closed_provider_outcomes o where o.id::text=r.last_provider_evidence->>'closed_outcome_id' and o.execution_account_id=demo.id and o.customer_id=a.customer_id);
exception when others then return false;
end $$;
revoke all on function public.native_demo_certification_matches(uuid,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.native_demo_certification_matches(uuid,uuid,uuid,boolean) to service_role;

create function public.load_customer_live_engine_certification(p_account uuid,p_engine text) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare p account_live_permissions;r customer_system_certification_runs;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into p from account_live_permissions where execution_account_id=p_account and revoked_at is null and authorized_at<=now() and expires_at>now();
 if p.execution_account_id is null then return null;end if;
 select c.* into r from customer_system_certification_runs c where c.execution_account_id=p.demo_account_id and c.customer_id=p.customer_id
  and c.strategy_id=p_engine and c.strategy_version='cell47/v1' and public.native_demo_certification_matches(c.id,p.demo_account_id,p_account,false)
 order by c.completed_at desc limit 1;
 return case when r.id is null then null else to_jsonb(r) end;
end $$;
revoke all on function public.load_customer_live_engine_certification(uuid,text) from public,anon,authenticated;
grant execute on function public.load_customer_live_engine_certification(uuid,text) to service_role;

do $patch$ declare definition text;target text;replacement text;begin
 definition:=pg_get_functiondef('public.enqueue_cell47_mt5_entry(uuid,jsonb)'::regprocedure);
 target:='jsonb_build_object(''profile_revision'',i.profile_revision,''boundary'',i.boundary),intent_key,qty)';
 if position(target in definition)=0 then raise exception 'CELL47_DEMO_DECISION_CONFIGURATION_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'(jsonb_build_object(''preset'',a.policy_preset)||coalesce(a.policy_overrides->''policy_configuration'',''{}'')),intent_key,qty)');execute definition;

 definition:=pg_get_functiondef('public.complete_forward_certification()'::regprocedure);
 target:='update customer_system_certification_runs set status=''PASSED''';
 if position(target in definition)=0 then raise exception 'NATIVE_COMPLETION_SCOPE_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'if r.native_scope<>''{}'' and r.native_scope is distinct from public.native_certification_scope(a.id) then return new;end if; '||target);execute definition;

 definition:=pg_get_functiondef('public.reconcile_cell47_bybit_intent(uuid,text,text,jsonb,text)'::regprocedure);
 target:='and p_execution#>>''{settlement,source}''=''BYBIT_CLOSED_PNL'' then ''PASSED'' else ''FAILED'' end';
 if position(target in definition)=0 then raise exception 'CELL47_NATIVE_SETTLEMENT_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'and p_execution->>''protection_verified''=''true'' and public.cell47_native_settlement_complete(p_execution->''settlement'',p_execution) and cert.native_scope=public.native_certification_scope(a.id) then ''PASSED'' else ''CLOSED'' end');
 target:='end if;
 return true;';
 if position(target in definition)=0 then raise exception 'CELL47_NATIVE_ACCOUNT_STATUS_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'end if; update connected_execution_accounts set phase_h_certification_status=''PASSED'',updated_at=clock_timestamp() where id=a.id and exists(select 1 from customer_system_certification_runs where id=cert.id and status=''PASSED''); return true;');execute definition;

 -- Preserve the existing payment, consent, risk, pause and expiry checks. The
 -- evidence selector additionally accepts the two real native proof routes.
 definition:=pg_get_functiondef('public.authorize_customer_live_account(uuid,uuid,uuid,numeric,numeric,text)'::regprocedure);
 target:='select r.* into cert from customer_system_certification_runs r join execution_account_policy_decisions d on d.id=r.decision_id and d.execution_account_id=demo.id and d.customer_id=a.customer_id';
 if position(target in definition)=0 then raise exception 'NATIVE_LIVE_SELECTOR_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'select r.* into cert from customer_system_certification_runs r');
 target:='and d.policy_version=a.policy_version and d.configuration=current_config
 and exists(select 1 from account_closed_provider_outcomes o where o.id::text=r.last_provider_evidence->>''closed_outcome_id'' and o.execution_account_id=demo.id and o.customer_id=a.customer_id)';
 if position(target in definition)=0 then raise exception 'NATIVE_LIVE_PROOF_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'and public.native_demo_certification_matches(r.id,demo.id,a.id,true)');
 execute definition;
 -- An explicit optional certificate selection is a separate RPC so existing
 -- six-argument callers remain compatible and PostgREST has no overload.
 definition:=replace(definition,'FUNCTION public.authorize_customer_live_account(','FUNCTION public.authorize_customer_live_account_with_evidence(');
 definition:=replace(definition,'p_confirmation text)','p_confirmation text, p_certification_run_id uuid DEFAULT NULL)');
 definition:=replace(definition,'and public.native_demo_certification_matches(r.id,demo.id,a.id,true)','and (p_certification_run_id is null or r.id=p_certification_run_id) and public.native_demo_certification_matches(r.id,demo.id,a.id,true)');
 execute definition;

 definition:=pg_get_functiondef('public.execution_environment_permitted(uuid)'::regprocedure);
 target:='and r.status=''PASSED'' and r.protection_state=''VERIFIED'')';
 if position(target in definition)=0 then raise exception 'NATIVE_LIVE_CURRENT_PROFILE_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'and r.status=''PASSED'' and r.protection_state=''VERIFIED'' and (r.native_scope=''{}'' or public.native_demo_certification_matches(r.id,p.demo_account_id,a.id,false)))');execute definition;

 definition:=pg_get_functiondef('public.cell47_live_entry_authorized(uuid,text,numeric,numeric)'::regprocedure);
 target:='return exists(select 1 from customer_system_certification_runs c where c.id=p.certification_run_id';
 if position(target in definition)=0 then raise exception 'CELL47_LIVE_ENGINE_PROOF_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'return exists(select 1 from customer_system_certification_runs c where public.native_demo_certification_matches(c.id,p.demo_account_id,a.id,false)');execute definition;

 definition:=pg_get_functiondef('public.authorize_cell47_bybit_entry(uuid,numeric,numeric,jsonb)'::regprocedure);
 target:='values(''CELL47'',a.customer_id';
 if position(target in definition)=0 then raise exception 'CELL47_CERTIFICATION_REFERENCE_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'values(''CUSTOMER_001'',a.customer_id');
 target:='or not exists(select 1 from customer_system_certification_runs c where c.id=p.certification_run_id
      and c.execution_account_id=p.demo_account_id and c.customer_id=a.customer_id and c.status=''PASSED''
      and c.protection_state=''VERIFIED'' and c.strategy_id=i.signal->>''engine'' and c.strategy_version=''cell47/v1'')';
 if position(target in definition)=0 then raise exception 'CELL47_BYBIT_LIVE_ENGINE_PROOF_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'or public.cell47_live_entry_authorized(a.id,i.signal->>''engine'',p_equity,p_risk_pct) is distinct from true');execute definition;
end $patch$;
revoke all on function public.authorize_customer_live_account_with_evidence(uuid,uuid,uuid,numeric,numeric,text,uuid) from public,anon,authenticated;
grant execute on function public.authorize_customer_live_account_with_evidence(uuid,uuid,uuid,numeric,numeric,text,uuid) to service_role;
commit;
