-- Migrate the already-approved checkpoint records to the UTC demo risk anchor.
update public.connected_execution_accounts
 set policy_overrides=jsonb_set(policy_overrides,'{approved_prop_rules,reset_timezone}','"UTC"')
 where environment='demo' and policy_overrides->'approved_prop_rules'->>'bundle'='CELL47_CRYPTO_PROP'
 and policy_overrides->'approved_prop_rules'->>'reset_timezone' is null;

-- Native authority for private Cell 47 intents and provider-backed Funded state.
alter table public.prop_profit_cycles add column cell47_revision uuid,
 add column cell47_month date, add column equity_high_water numeric,
 add column cooldown_until timestamptz, add column funded_reduced boolean not null default false,
 add column harvest_amount numeric;
create unique index cell47_cycle_month on public.prop_profit_cycles(execution_account_id,cell47_revision,cell47_month)
 where cell47_revision is not null;
alter table public.prop_daily_sessions alter column account_id drop not null;
alter table public.prop_daily_sessions add column execution_account_id uuid references public.connected_execution_accounts(id),
 add column cell47_revision uuid, add column cell47_observed_at timestamptz;
alter table public.prop_daily_sessions add constraint prop_daily_session_account_scope
 check ((account_id is not null and execution_account_id is null and cell47_revision is null)
     or (account_id is null and execution_account_id is not null and cell47_revision is not null));
create unique index cell47_daily_session on public.prop_daily_sessions(execution_account_id,cell47_revision,session_date)
 where execution_account_id is not null;
alter table public.cell47_account_intents add column mt5_command_id uuid unique references public.mt5_commands(id);

create view public.cell47_funded_outcomes with(security_invoker=true) as
 select execution_account_id,customer_id,currency,closed_at,net_pnl,id
 from public.account_closed_provider_outcomes
 union all
 select i.execution_account_id,i.customer_id,'USD',(i.venue_execution#>>'{settlement,closed_at}')::timestamptz,
  (i.venue_execution#>>'{settlement,net_pnl}')::numeric,i.id
 from public.cell47_account_intents i where i.state='CLOSED' and i.venue_execution#>>'{settlement,source}'='BYBIT_CLOSED_PNL';
revoke all on public.cell47_funded_outcomes from public,anon,authenticated;
grant select on public.cell47_funded_outcomes to service_role;

create function public.observe_cell47_funded(p_account uuid,p_revision uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare a connected_execution_accounts; r jsonb; t account_observed_risk_tracking; c prop_profit_cycles;
 previous prop_profit_cycles; at timestamptz; utc_day date; period date; day_net numeric; month_net numeric;
 last_losses integer; loss_at timestamptz; equity_peak numeric; balance_base numeric; harvest numeric;
 proof jsonb; position_count int; order_count int; next_reduced boolean; close_count int;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account for update;
 r:=a.policy_overrides->'approved_prop_rules';
 if a.id is null or r->>'account_stage' is distinct from 'FUNDED' or r->>'profile_revision' is distinct from p_revision::text
 or r->>'bundle' is distinct from 'CELL47_CRYPTO_PROP' then raise exception 'CELL47_FUNDED_SCOPE_REQUIRED';end if;
 select * into t from account_observed_risk_tracking where execution_account_id=a.id and customer_id=a.customer_id;
 if t.continuity_state is distinct from 'OBSERVED' or t.currency is distinct from 'USD' or t.last_observed_at not between now()-interval '90 seconds' and clock_timestamp()
 then raise exception 'CELL47_FUNDED_CONTINUITY_REQUIRED';end if;
 at:=t.last_observed_at;utc_day:=(at at time zone 'UTC')::date;period:=date_trunc('month',utc_day)::date;
 if t.tracking_day is distinct from utc_day then raise exception 'CELL47_FUNDED_DAY_ANCHOR_REQUIRED';end if;
 if a.provider='MT5_PROP' then
  select jsonb_build_object('positions',s.positions,'orders',s.orders) into proof from mt5_account_snapshots s
   where s.owner_id=a.customer_id and s.account_id::text=a.provider_account_identity and s.captured_at=at
   and s.terminal_authenticated and s.read_status->>'positions'='true' and s.read_status->>'orders'='true';
 elsif a.provider='bybit' then
  select jsonb_build_object('positions',p.account_state->'positions','orders',p.account_state->'open_orders') into proof
   from execution_account_runtime_proof p where p.customer_id=a.customer_id and p.account_id=a.account_id and p.provider=a.provider
    and p.execution_instance_id=a.execution_instance_id and p.credential_ref=a.credential_ref and p.observed_at=at and p.monitor_status='healthy';
 end if;
 if jsonb_typeof(proof->'positions') is distinct from 'array' or jsonb_typeof(proof->'orders') is distinct from 'array'
   then raise exception 'CELL47_FUNDED_PROVIDER_PROOF_REQUIRED';end if;
 position_count:=jsonb_array_length(proof->'positions');order_count:=jsonb_array_length(proof->'orders');
 -- Missing closed-trade facts block new risk; a transport ACK is not booked profit.
 if exists(select 1 from cell47_account_intents i where i.execution_account_id=a.id and i.profile_revision=p_revision
  and i.state='CLOSED' and i.venue_execution->>'filled'='true' and i.venue_execution#>>'{settlement,source}' is distinct from 'BYBIT_CLOSED_PNL' and not exists(
   select 1 from account_closed_provider_outcomes o
   join mt5_account_execution_truth e on e.id=o.execution_truth_id
   where o.execution_account_id=a.id and o.customer_id=a.customer_id and e.command_id=i.mt5_command_id))
 then raise exception 'CELL47_FUNDED_CLOSED_OUTCOME_REQUIRED';end if;
 select coalesce(sum(net_pnl) filter(where (closed_at at time zone 'UTC')::date=utc_day),0),
        coalesce(sum(net_pnl) filter(where date_trunc('month',closed_at at time zone 'UTC')::date=period),0),count(*)
 into day_net,month_net,close_count from cell47_funded_outcomes
 where execution_account_id=a.id and customer_id=a.customer_id and currency='USD' and closed_at between (r->>'approved_at')::timestamptz and at;
 select count(*) filter(where net_pnl<0),max(closed_at) into last_losses,loss_at from
 (select net_pnl,closed_at from cell47_funded_outcomes where execution_account_id=a.id and customer_id=a.customer_id
 and currency='USD' and closed_at between (r->>'approved_at')::timestamptz and at order by closed_at desc,id desc limit 3) outcomes;
 select * into previous from prop_profit_cycles where execution_account_id=a.id and cell47_revision=p_revision order by cycle_number desc limit 1 for update;
 select * into c from prop_profit_cycles where execution_account_id=a.id and cell47_revision=p_revision and cell47_month=period for update;
 if c.id is null and previous.state in('CLOSING','PAYOUT_WAIT','PAYOUT_READY') then c:=previous;end if;
 balance_base:=(r->>'initial_balance')::numeric;
 if c.id is null then
  insert into prop_profit_cycles(execution_account_id,customer_id,cycle_number,baseline_balance,target_pct,state,profit_behavior,payout_wait_days,cell47_revision,cell47_month)
   values(a.id,a.customer_id,(select coalesce(max(cycle_number),0)+1 from prop_profit_cycles where execution_account_id=a.id),
     balance_base,5,'ACTIVE','CONTINUE_TRADING',case when r->>'firm_profile'='BRIGHT_2STEP' then 14 else 1 end,p_revision,period) returning * into c;
 end if;
 if c.last_observed_at>at then raise exception 'CELL47_FUNDED_OBSERVATION_OUT_OF_ORDER';end if;
 equity_peak:=greatest(coalesce(c.equity_high_water,previous.equity_high_water,balance_base),t.last_equity);
 next_reduced:=case when coalesce(c.funded_reduced,previous.funded_reduced,false)
  then t.last_equity<=balance_base*(1+(r#>>'{funded_throttle,recover_dd}')::numeric)
  else t.last_equity<balance_base*(1+(r#>>'{funded_throttle,trigger_dd}')::numeric) end;
 if c.state='ACTIVE' and t.last_balance>=balance_base*(1+(r#>>'{payout_harvest,mid_month}')::numeric) then
  harvest:=t.last_balance-balance_base;
 elsif c.state='ACTIVE' and (utc_day+1)=((period+interval '1 month')::date)
  and (at at time zone 'UTC')::time>=time '23:59'
  and month_net>=balance_base*(r#>>'{payout_harvest,month_end_min}')::numeric and t.last_balance>balance_base then
  harvest:=least(month_net,t.last_balance-balance_base);
 end if;
 update prop_profit_cycles set equity_high_water=equity_peak,funded_reduced=next_reduced,
  cooldown_until=greatest(c.cooldown_until,case when last_losses=3 then loss_at+interval '48 hours' end),
  last_observed_at=at,harvest_amount=coalesce(c.harvest_amount,harvest),
  triggered_at=case when harvest is not null then at else c.triggered_at end,
  closed_balance=case when position_count=0 and order_count=0 then t.last_balance else c.closed_balance end,
  state=case when harvest is not null then case when position_count=0 and order_count=0 then 'PAYOUT_WAIT' else 'CLOSING' end
   when c.state='CLOSING' and position_count=0 and order_count=0 then 'PAYOUT_WAIT' else c.state end
  where id=c.id returning * into c;
 insert into prop_daily_sessions(execution_account_id,cell47_revision,session_date,opening_balance_usd,
  realized_pnl_usd,unrealized_pnl_usd,session_locked,lock_reason,cell47_observed_at)
 values(a.id,p_revision,utc_day,t.daily_starting_balance,day_net,t.last_equity-t.last_balance,
   c.state<>'ACTIVE' or coalesce(c.cooldown_until>at,false),
   case when c.state<>'ACTIVE' then 'PAYOUT_HARVEST' when c.cooldown_until>at then 'FUNDED_LOSS_COOLDOWN' end,at)
 on conflict(execution_account_id,cell47_revision,session_date) where execution_account_id is not null do update
 set realized_pnl_usd=excluded.realized_pnl_usd,unrealized_pnl_usd=excluded.unrealized_pnl_usd,
  session_locked=excluded.session_locked,lock_reason=excluded.lock_reason,cell47_observed_at=excluded.cell47_observed_at,updated_at=clock_timestamp();
 return jsonb_build_object('id',c.id,'state',c.state,'funded_reduced',c.funded_reduced,'equity_high_water',c.equity_high_water,
  'cooldown_until',c.cooldown_until,'harvest_amount',c.harvest_amount,'booked_month_profit',month_net,'closed_outcomes',close_count);
end $$;
revoke all on function public.observe_cell47_funded(uuid,uuid) from public,anon,authenticated;
grant execute on function public.observe_cell47_funded(uuid,uuid) to service_role;

-- Exact Phase-E claims for private scanner intents. The public signals feed is unchanged.
create function public.enqueue_cell47_mt5_entry(p_intent uuid,p_payload jsonb)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare i cell47_account_intents;a connected_execution_accounts;m mt5_accounts;s mt5_account_snapshots;r jsonb;
 t account_observed_risk_tracking;cycle prop_profit_cycles;start_balance numeric;
 risk_ratio numeric;risk_pct numeric;budget numeric;qty numeric;entry_plan text;decision_id text;intent_key text;
 command_key text;command_id uuid;artifact jsonb;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if not public.claim_cell47_account_intent(p_intent) then raise exception 'CELL47_INTENT_NOT_CLAIMED';end if;
 select * into i from cell47_account_intents where id=p_intent;
 select * into a from connected_execution_accounts where id=i.execution_account_id and customer_id=i.customer_id for update;
 r:=a.policy_overrides->'approved_prop_rules';
 if a.provider<>'MT5_PROP' or r->>'firm_profile' not in('CFT_2STEP','BRIGHT_2STEP') or a.runtime_control<>'START'
  or not exists(select 1 from execution_entitlement_bindings b join phase_h_entitlements h on h.id=b.entitlement_id
     where b.execution_account_id=a.id and b.customer_id=a.customer_id and b.state='ACTIVE' and h.execution_account_id=a.id
       and h.customer_id=a.customer_id and h.state='ACTIVE' and h.source<>'NOT_CONFIGURED' and h.valid_until>clock_timestamp())
 then raise exception 'CELL47_MT5_ENTITLEMENT_REQUIRED';end if;
 select * into m from mt5_accounts where id::text=a.provider_account_identity and user_id=a.customer_id;
 select * into s from mt5_account_snapshots where account_id=m.id and owner_id=a.customer_id and bridge_id=m.bridge_id
  and captured_at between now()-interval '45 seconds' and clock_timestamp() and terminal_authenticated and currency='USD'
  and read_status->>'positions'='true' and read_status->>'orders'='true' order by captured_at desc limit 1;
 if not found or jsonb_typeof(s.positions) is distinct from 'array' or jsonb_typeof(s.orders) is distinct from 'array'
  or jsonb_array_length(s.orders)>0 then raise exception 'CELL47_MT5_PROVIDER_EVIDENCE_REQUIRED';end if;
 select * into t from account_observed_risk_tracking where execution_account_id=a.id and customer_id=a.customer_id
  and continuity_state='OBSERVED' and last_observed_at=s.captured_at and reset_timezone='UTC' and currency='USD';
 if not found then raise exception 'CELL47_MT5_RISK_CONTINUITY_REQUIRED';end if;
 start_balance:=(r->>'initial_balance')::numeric;
 if s.equity<=t.daily_starting_balance+(r->>'daily_loss_guard')::numeric*
   (case when r->>'firm_profile'='BRIGHT_2STEP' then start_balance else t.daily_starting_balance end)
 then raise exception 'CELL47_MT5_DAILY_GUARD';end if;
 if r->>'account_stage'='FUNDED' then
  select * into cycle from prop_profit_cycles where execution_account_id=a.id and cell47_revision=i.profile_revision order by cycle_number desc limit 1;
  if not found or cycle.state<>'ACTIVE' or cycle.cooldown_until>clock_timestamp() or cycle.last_observed_at is distinct from s.captured_at
   then raise exception 'CELL47_MT5_FUNDED_CYCLE_REQUIRED';end if;
 end if;
 entry_plan:='cell47:'||i.id;decision_id:=entry_plan;intent_key:=entry_plan;command_key:=entry_plan;
 qty:=(p_payload->>'quantity')::numeric;risk_pct:=(p_payload->>'authorized_risk_pct')::numeric;
 budget:=(p_payload->>'authorized_risk_amount')::numeric;
 risk_ratio:=case when r->>'account_stage'='FUNDED' then case when cycle.funded_reduced then (r#>>'{funded_throttle,reduced_risk}')::numeric else (r->>'risk_per_trade')::numeric end
   when s.equity>=(r->>'initial_balance')::numeric*(1+(r->>'sprint_trigger')::numeric)
     then coalesce((r->>'sprint_risk')::numeric,(r->>'risk_per_trade')::numeric) else (r->>'risk_per_trade')::numeric end;
 if risk_pct not between .000001 and risk_ratio*100 or budget not between .000001 and s.equity*risk_pct/100 or qty<=0
  or s.equity<=(r->>'initial_balance')::numeric*(1+(r->>'static_floor_guard')::numeric)
  or p_payload->>'certified' is distinct from 'true' or p_payload->>'signal_id' is distinct from i.id::text
  or p_payload->>'execution_plan_id' is distinct from entry_plan or p_payload->>'deterministic_identity' is distinct from command_key
  or p_payload->>'phase_d_decision_id' is distinct from decision_id or p_payload->>'phase_d_intent_id' is distinct from intent_key
  or p_payload->>'policy_version' is distinct from a.policy_version or p_payload->>'policy_profile_id' is distinct from a.policy_profile_id
  or p_payload->>'immutable_account_identity' is distinct from a.immutable_identity
 then raise exception 'CELL47_MT5_RISK_LINEAGE_REQUIRED';end if;
 if not exists(select 1 from mt5_symbol_specs x where x.account_id=m.id
  and x.canonical_symbol=replace(i.signal->>'symbol','USDT','USD') and x.broker_symbol=p_payload->>'symbol'
  and qty between x.volume_min and x.volume_max and mod(qty,x.volume_step)=0
  and (i.signal->>'engine'<>'C2_DONCHIAN' or (qty/2>=x.volume_min and mod(qty/2,x.volume_step)=0)))
  then raise exception 'CELL47_MT5_EXACT_LOTS_REQUIRED';end if;
 insert into execution_account_policy_decisions(id,customer_id,execution_account_id,signal_id,decision,reason_codes,
  authorized_risk_pct,brain_family,brain_provider,brain_version,policy_profile_id,policy_version,configuration,intent_id,approved_quantity)
 values(decision_id,a.customer_id,a.id,i.id,'ALLOW',array['CELL47_PROVIDER_AUTHORIZED'],risk_pct,'PROP','MT5_PROP','cell47/v1',
  a.policy_profile_id,a.policy_version,jsonb_build_object('profile_revision',i.profile_revision,'boundary',i.boundary),intent_key,qty);
 artifact:=jsonb_build_object('schema_version','execution-plan/v1','execution_plan_id',entry_plan,'evaluation_id',i.id,
  'routing',jsonb_build_object('canonical_symbol',i.signal->>'symbol','provider_symbol',p_payload->>'symbol'),
  'strategy_plan',jsonb_build_object('identity',jsonb_build_object('strategy_id',i.signal->>'engine','strategy_version','cell47/v1'),
   'entry_plan',jsonb_build_object('expires_at',i.boundary+interval '5 minutes')),
  'orders',jsonb_build_array(jsonb_build_object('side',p_payload->>'side','client_order_id',command_key)),
  'risk_decision',jsonb_build_object('decision_id',decision_id,'authorized_envelope',jsonb_build_object('maximum_authorized_risk_amount',budget)));
 insert into certified_runtime_artifacts(evaluation_id,account_id,strategy_plan_id,risk_decision,execution_plan)
 values(i.id::text,a.id::text,entry_plan,artifact->'risk_decision',artifact);
 select q.command_id into command_id from public.enqueue_phase_e_mt5_intent(decision_id,entry_plan,m.id,m.bridge_id,command_key,p_payload) q;
 if command_id is null then raise exception 'CELL47_MT5_COMMAND_NOT_ENQUEUED';end if;
 insert into certified_runtime_claims(execution_plan_id,account_id,idempotency_key,owner,state,lease_expires_at,completed_at)
 values(entry_plan,m.id::text,command_key,'account-signal-authorization','completed',i.boundary+interval '5 minutes',clock_timestamp());
 update cell47_account_intents set state='DISPATCHED',mt5_command_id=command_id,venue_execution=jsonb_build_object('payload',p_payload),
  reason=null,updated_at=clock_timestamp() where id=i.id;
 return command_id;
end $$;
revoke all on function public.enqueue_cell47_mt5_entry(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.enqueue_cell47_mt5_entry(uuid,jsonb) to service_role;

create function public.claim_cell47_mt5_command(p_account uuid,p_owner uuid,p_bridge text,p_worker text)
returns setof public.mt5_commands language plpgsql security definer set search_path=public,pg_temp as $$
declare q mt5_commands;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select c.* into q from mt5_commands c
 join cell47_account_intents i on i.mt5_command_id=c.id and i.state='DISPATCHED'
 join connected_execution_accounts a on a.id=i.execution_account_id and a.customer_id=i.customer_id
 join mt5_accounts m on m.id=c.account_id and m.user_id=a.customer_id and m.bridge_id=c.bridge_id and m.credential_ref=a.credential_ref
 join mt5_bridge_registry b on b.bridge_id=m.bridge_id
 join execution_account_policy_decisions d on d.id=c.payload->>'phase_d_decision_id' and d.signal_id=i.id and d.decision='ALLOW'
 where c.account_id=p_account and c.bridge_id=p_bridge and a.customer_id=p_owner and m.id::text=a.provider_account_identity
 and a.enabled and a.execution_enabled and a.runtime_control='START' and m.execution_enabled and m.operational
 and b.revoked_at is null and b.lease_expires_at>clock_timestamp()
 and m.provider_health='healthy' and m.last_heartbeat_at between now()-interval '45 seconds' and clock_timestamp()
 and c.status='received' and c.expires_at>clock_timestamp() and i.boundary>clock_timestamp()-interval '5 minutes'
 and i.profile_revision::text=a.policy_overrides->'approved_prop_rules'->>'profile_revision'
 and d.policy_version=a.policy_version and public.execution_environment_permitted(a.id)
 and exists(select 1 from execution_entitlement_bindings eb join phase_h_entitlements e on e.id=eb.entitlement_id
  where eb.execution_account_id=a.id and eb.customer_id=p_owner and eb.state='ACTIVE' and e.execution_account_id=a.id
    and e.customer_id=p_owner and e.source<>'NOT_CONFIGURED' and e.state='ACTIVE' and e.valid_until>clock_timestamp())
 order by c.created_at for update of c skip locked limit 1;
 if not found then return;end if;
 update mt5_commands set status='accepted',claimed_at=clock_timestamp(),worker_id=p_worker,attempts=attempts+1
 where id=q.id returning * into q;
 return next q;
end $$;
revoke all on function public.claim_cell47_mt5_command(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.claim_cell47_mt5_command(uuid,uuid,text,text) to service_role;

create function public.authorize_cell47_bybit_entry(p_intent uuid,p_equity numeric,p_risk_pct numeric,p_execution jsonb)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare i cell47_account_intents;a connected_execution_accounts;p account_live_permissions;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into i from cell47_account_intents where id=p_intent;
 if not found then return false;end if;
 select * into a from connected_execution_accounts where id=i.execution_account_id and customer_id=i.customer_id for update;
 if not found or a.provider<>'bybit' or a.environment not in('demo','live') or a.credential_ref is null
  or a.credentials_verified_at is null or lower(a.provider_health)<>'healthy'
  or a.policy_overrides->'approved_prop_rules'->>'firm_profile' is distinct from 'HYRO_BYBIT_2STEP'
  or p_equity not between 0.01 and 1000000 or p_risk_pct not between .000001 and 2.20
  or not exists(select 1 from execution_entitlement_bindings b join phase_h_entitlements e on e.id=b.entitlement_id
   where b.execution_account_id=a.id and b.customer_id=a.customer_id and b.state='ACTIVE'
     and e.execution_account_id=a.id and e.customer_id=a.customer_id and e.state='ACTIVE' and e.source<>'NOT_CONFIGURED' and e.valid_until>clock_timestamp())
 then return false;end if;
 if a.environment='live' then
  select * into p from account_live_permissions where execution_account_id=a.id and customer_id=a.customer_id and revoked_at is null and expires_at>clock_timestamp();
  if not found or p_equity>p.maximum_equity or p_risk_pct>p.maximum_risk_pct
   or not exists(select 1 from customer_system_certification_runs c where c.id=p.certification_run_id
      and c.execution_account_id=p.demo_account_id and c.customer_id=a.customer_id and c.status='PASSED'
      and c.protection_state='VERIFIED' and c.strategy_id=i.signal->>'engine' and c.strategy_version='cell47/v1')
  then return false;end if;
 end if;
 if p_execution#>>'{order,symbol}' is distinct from i.signal->>'symbol' or p_execution#>>'{order,orderLinkId}' is distinct from 'c47e'||replace(i.id::text,'-','')
  or coalesce((p_execution->>'qty')::numeric,0)<=0 or coalesce((p_execution->>'stop')::numeric,0)<=0
  or not public.claim_cell47_account_intent(i.id) then return false;end if;
 update cell47_account_intents set venue_execution=p_execution,state='UNCERTAIN',updated_at=clock_timestamp() where id=i.id and state='CLAIMED';
 if a.environment='demo' then
  insert into customer_system_certification_runs(certification_reference,customer_id,execution_account_id,account_type,provider,environment,
    status,signal_id,execution_intent_id,execution_plan_id,provider_client_order_id,strategy_id,strategy_version,symbol,side,
    requested_quantity,submitted_quantity,authorized_risk_pct,provider_health,protection_state,expires_at,reason_code)
  values('CELL47',a.customer_id,a.id,'PROP','BYBIT','DEMO','SUBMISSION_UNCERTAIN',i.id,'cell47:'||i.id,'cell47:'||i.id,
    p_execution#>>'{order,orderLinkId}',i.signal->>'engine','cell47/v1',i.signal->>'symbol',upper(p_execution->>'side'),
    (p_execution->>'qty')::numeric,(p_execution->>'qty')::numeric,p_risk_pct,upper(a.provider_health),'REQUIRED',i.boundary+interval '5 minutes','CELL47_DEMO_FORWARD');
 end if;
 return true;
end $$;
revoke all on function public.authorize_cell47_bybit_entry(uuid,numeric,numeric,jsonb) from public,anon,authenticated;
grant execute on function public.authorize_cell47_bybit_entry(uuid,numeric,numeric,jsonb) to service_role;

create function public.reconcile_cell47_bybit_intent(p_intent uuid,p_expected_state text,p_state text,p_execution jsonb,p_reason text default null)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare i cell47_account_intents;a connected_execution_accounts;cert customer_system_certification_runs;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into i from cell47_account_intents where id=p_intent and state=p_expected_state for update;
 if not found then return false;end if;
 select * into a from connected_execution_accounts where id=i.execution_account_id and customer_id=i.customer_id and provider='bybit';
 if not found or p_expected_state not in('UNCERTAIN','DISPATCHED','PLACED') or p_state not in('UNCERTAIN','DISPATCHED','PLACED','CLOSED')
  or p_execution#>>'{order,orderLinkId}' is distinct from i.venue_execution#>>'{order,orderLinkId}' then return false;end if;
 update cell47_account_intents set state=p_state,venue_execution=p_execution,reason=p_reason,updated_at=clock_timestamp() where id=i.id;
 select * into cert from customer_system_certification_runs where execution_account_id=a.id and customer_id=a.customer_id
   and signal_id=i.id and strategy_version='cell47/v1' for update;
 if not found or cert.status in('PASSED','FAILED') then return true;end if;
 if p_state='PLACED' and p_execution->>'protection_verified'='true' then
  update customer_system_certification_runs set status='PROTECTED',protection_state='VERIFIED',updated_at=clock_timestamp() where id=cert.id;
 elsif p_state='CLOSED' then
  update customer_system_certification_runs set status=case when cert.protection_state='VERIFIED'
    and p_execution#>>'{settlement,source}'='BYBIT_CLOSED_PNL' then 'PASSED' else 'FAILED' end,
    completed_at=clock_timestamp(),updated_at=clock_timestamp(),last_provider_evidence=coalesce(p_execution->'settlement','{}'::jsonb)
   where id=cert.id;
 end if;
 return true;
end $$;
revoke all on function public.reconcile_cell47_bybit_intent(uuid,text,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.reconcile_cell47_bybit_intent(uuid,text,text,jsonb,text) to service_role;

create function public.queue_cell47_mt5_harvest(p_account uuid,p_cycle uuid)
returns integer language plpgsql security definer set search_path=public,pg_temp as $$
declare a connected_execution_accounts;c prop_profit_cycles;s mt5_account_snapshots;p jsonb;ticket text;n integer:=0;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account and provider='MT5_PROP' and environment='demo' for update;
 if not found then return 0;end if;
 select * into c from prop_profit_cycles where id=p_cycle and execution_account_id=a.id and customer_id=a.customer_id
  and state='CLOSING' and cell47_revision::text=a.policy_overrides->'approved_prop_rules'->>'profile_revision' for update;
 if not found then return 0;end if;
 select * into s from mt5_account_snapshots where owner_id=a.customer_id and account_id::text=a.provider_account_identity
  and terminal_authenticated and captured_at between now()-interval '60 seconds' and clock_timestamp()
  and read_status->>'positions'='true' and read_status->>'orders'='true' order by captured_at desc limit 1;
 if not found then raise exception 'CELL47_HARVEST_SNAPSHOT_REQUIRED';end if;
 update connected_execution_accounts set runtime_control='PAUSE_NEW_ENTRIES',updated_at=clock_timestamp() where id=a.id;
 update mt5_commands c2 set status='rejected',error_code='CELL47_PAYOUT_HARVEST'
 from cell47_account_intents i where i.mt5_command_id=c2.id and i.execution_account_id=a.id and c2.status='received';
 update cell47_account_intents i set state='CLOSED',reason='CELL47_PAYOUT_HARVEST',updated_at=clock_timestamp()
 from mt5_commands c2 where i.mt5_command_id=c2.id and i.execution_account_id=a.id and c2.status='rejected'
   and c2.error_code='CELL47_PAYOUT_HARVEST' and i.state='DISPATCHED';
 for p in select value from jsonb_array_elements(s.positions) loop
  ticket:=p->>'ticket';
  if ticket is null or ticket !~ '^[0-9]+$' or not exists(select 1 from mt5_account_execution_truth t
   join cell47_account_intents i on i.mt5_command_id=t.command_id and i.execution_account_id=a.id
   where t.execution_account_id=a.id and t.customer_id=a.customer_id and (
    t.provider_position_id=ticket or t.last_provider_evidence->'provider_position_ids' ? ticket))
   then continue;end if;
  insert into mt5_commands(account_id,bridge_id,operation,payload,idempotency_key,status,intended_policy,expires_at)
   values(s.account_id,s.bridge_id,'CLOSE_POSITION',jsonb_build_object('ticket',ticket,'prop_profit_cycle_id',c.id),
    format('cell47-harvest:%s:%s',c.id,ticket),'received','{"authority":"PROP_PROFIT_CUTOFF"}',clock_timestamp()+interval '2 minutes')
   on conflict(account_id,idempotency_key) do nothing;
  if found then n:=n+1;end if;
 end loop;
 return n;
end $$;
revoke all on function public.queue_cell47_mt5_harvest(uuid,uuid) from public,anon,authenticated;
grant execute on function public.queue_cell47_mt5_harvest(uuid,uuid) to service_role;


create or replace function public.observe_prop_profit_cutoff() returns trigger language plpgsql security definer set search_path=public as $$
declare a connected_execution_accounts;c prop_profit_cycles;r account_observed_risk_tracking;item jsonb;ticket text;goal numeric;begin
 if new.currency is distinct from 'USD' or new.terminal_authenticated is distinct from true or new.read_status->>'positions' is distinct from 'true' or new.read_status->>'orders' is distinct from 'true' or new.captured_at>clock_timestamp()+interval '5 seconds' or new.captured_at<clock_timestamp()-interval '60 seconds' then return new;end if;
 for a in select x.* from connected_execution_accounts x join mt5_accounts m on m.id::text=x.provider_account_identity and m.user_id=x.customer_id and m.credential_ref=x.credential_ref and m.bridge_id=new.bridge_id where x.customer_id=new.owner_id and x.provider_account_identity=new.account_id::text and x.provider='MT5_PROP' and x.account_mode='PROP_FUNDED' and upper(x.environment)='DEMO'
 and x.policy_overrides->'approved_prop_rules'->>'bundle' is distinct from 'CELL47_CRYPTO_PROP' for update of x loop
  select * into r from account_observed_risk_tracking where execution_account_id=a.id and customer_id=a.customer_id and currency='USD' ;if not found or r.initial_balance>25000 then continue;end if;
  select * into c from prop_profit_cycles where execution_account_id=a.id order by cycle_number desc limit 1 for update;
  if not found then
   if r.continuity_state<>'OBSERVED' then continue;end if;
   if jsonb_array_length(new.positions)>0 or jsonb_array_length(new.orders)>0 then continue;end if;
   goal:=coalesce((a.policy_overrides->'approved_prop_rules'->>'funded_profit_target_pct')::numeric,3);if goal not in(2,3,5) then continue;end if;
   insert into prop_profit_cycles(execution_account_id,customer_id,cycle_number,baseline_balance,target_pct,profit_behavior,payout_wait_days,state,last_observed_at) values(a.id,a.customer_id,1,new.balance,goal,coalesce(a.policy_overrides->'approved_prop_rules'->>'funded_profit_behavior','CONTINUE_TRADING'),coalesce((a.policy_overrides->'approved_prop_rules'->>'payout_wait_days_initial')::integer,14),'ACTIVE',new.captured_at) returning * into c;
  end if;
  if new.captured_at<c.last_observed_at then continue;end if;
  if c.first_trade_at is null and jsonb_array_length(new.positions)>0 then update prop_profit_cycles set first_trade_at=new.captured_at where id=c.id returning * into c;end if;
  -- Only ACTIVE cycles adopt an edited behavior. A started close/payout latch cannot be bypassed.
  if c.state='ACTIVE' then
   update prop_profit_cycles set profit_behavior=coalesce(a.policy_overrides->'approved_prop_rules'->>'funded_profit_behavior','CONTINUE_TRADING') where id=c.id returning * into c;
   if c.profit_behavior='CONTINUE_TRADING' then
    update prop_profit_cycles set last_observed_at=new.captured_at,closed_balance=case when jsonb_array_length(new.positions)=0 and jsonb_array_length(new.orders)=0 then new.balance else closed_balance end where id=c.id;
    continue;
   end if;
  end if;
  if c.state='ACTIVE' and new.equity>=c.baseline_balance*(1+c.target_pct/100) then
   update prop_profit_cycles set state='CLOSING',triggered_at=new.captured_at where id=c.id returning * into c;
  end if;
  if c.state<>'ACTIVE' and c.state<>'RESET' then
   update connected_execution_accounts set runtime_control='PAUSE_NEW_ENTRIES',updated_at=clock_timestamp() where id=a.id and customer_id=a.customer_id;
   -- Invalidate entries still in the cloud; observed late fills are closed on the next snapshot.
   update mt5_commands set status='rejected',error_code='PROP_PROFIT_CUTOFF' where account_id=new.account_id and operation='OPEN_POSITION' and status in('received','accepted');
   if jsonb_array_length(new.positions)>0 or jsonb_array_length(new.orders)>0 then
    update prop_profit_cycles set state='CLOSING' where id=c.id;
    for item in select value from jsonb_array_elements(new.positions) loop
     ticket:=coalesce(item->>'ticket',item->>'position_id');if ticket is null or ticket !~ '^[0-9]+$' then continue;end if;
     insert into mt5_commands(account_id,bridge_id,operation,payload,idempotency_key,status,intended_policy,expires_at)
      values(new.account_id,new.bridge_id,'CLOSE_POSITION',jsonb_build_object('ticket',ticket,'prop_profit_cycle_id',c.id),format('prop-profit:%s:close:%s',c.id,ticket),'received',jsonb_build_object('authority','PROP_PROFIT_CUTOFF'),clock_timestamp()+interval '2 minutes')
      on conflict(account_id,idempotency_key) do update set status=case when mt5_commands.expires_at<clock_timestamp() then 'received' else mt5_commands.status end,expires_at=case when mt5_commands.expires_at<clock_timestamp() then clock_timestamp()+case when mt5_commands.attempts>=3 then interval '15 minutes' else interval '2 minutes' end else mt5_commands.expires_at end;
    end loop;
    for item in select value from jsonb_array_elements(new.orders) loop
     ticket:=coalesce(item->>'ticket',item->>'order_id');if ticket is null or ticket !~ '^[0-9]+$' then continue;end if;
     insert into mt5_commands(account_id,bridge_id,operation,payload,idempotency_key,status,intended_policy,expires_at)
      values(new.account_id,new.bridge_id,'CANCEL_ORDER',jsonb_build_object('ticket',ticket,'prop_profit_cycle_id',c.id),format('prop-profit:%s:cancel:%s',c.id,ticket),'received',jsonb_build_object('authority','PROP_PROFIT_CUTOFF'),clock_timestamp()+interval '2 minutes')
      on conflict(account_id,idempotency_key) do update set status=case when mt5_commands.expires_at<clock_timestamp() then 'received' else mt5_commands.status end,expires_at=case when mt5_commands.expires_at<clock_timestamp() then clock_timestamp()+case when mt5_commands.attempts>=3 then interval '15 minutes' else interval '2 minutes' end else mt5_commands.expires_at end;
    end loop;
   else
    update prop_profit_cycles set closed_balance=new.balance,state=case when exists(select 1 from mt5_account_execution_truth t where t.execution_account_id=a.id and t.lifecycle_state in('SUBMISSION_UNCERTAIN','RECONCILING','PROTECTION_INCIDENT')) then 'PAYOUT_WAIT' when new.balance<c.baseline_balance*(1+c.target_pct/100) then 'CLOSED_BELOW_TARGET' when c.first_trade_at is not null and new.captured_at>=c.first_trade_at+make_interval(days=>c.payout_wait_days) and new.balance-c.baseline_balance>=20 then 'PAYOUT_READY' else 'PAYOUT_WAIT' end where id=c.id;
   end if;
  end if;
  update prop_profit_cycles set last_observed_at=new.captured_at where id=c.id;
 end loop;return new;
end $$;


create or replace function public.set_customer_account_runtime(p_actor_id uuid,p_customer_id uuid,p_account_id uuid,p_control text) returns jsonb
language plpgsql security definer set search_path=public as $$
declare a connected_execution_accounts;qualified jsonb;product text;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if p_actor_id is distinct from p_customer_id and not exists(select 1 from profiles where id=p_actor_id and role='admin') then raise exception 'ACCOUNT_CONTROL_ACCESS_DENIED';end if;
 if p_control not in('START','RESUME','PAUSE_NEW_ENTRIES','STOP_AFTER_FLAT','MANAGE_ONLY') then raise exception 'UNSUPPORTED_ACCOUNT_CONTROL';end if;
 select * into a from connected_execution_accounts where id=p_account_id and customer_id=p_customer_id for update;if not found then raise exception 'ACCOUNT_OWNERSHIP_REQUIRED';end if;
 if p_control in('START','RESUME') then
  if public.execution_environment_permitted(a.id) is distinct from true then raise exception 'CURRENT_ENVIRONMENT_AUTHORIZATION_REQUIRED';end if;
  if a.enabled is distinct from true or upper(a.provider_health) is distinct from 'HEALTHY' or a.last_synchronized_at is null or a.last_synchronized_at<now()-interval '60 seconds' or a.last_synchronized_at>now()+interval '5 seconds' then raise exception 'CURRENT_PROVIDER_HEALTH_REQUIRED';end if;
  -- Demo forward testing produces certification evidence; it cannot require a completed round trip beforehand.
  if not exists(select 1 from execution_entitlement_bindings b join phase_h_entitlements e on e.id=b.entitlement_id and e.customer_id=b.customer_id join commerce_payment_attempts p on p.id=e.source_payment_id and p.customer_id=e.customer_id and p.state='SUCCEEDED' where b.execution_account_id=a.id and b.customer_id=a.customer_id and b.state='ACTIVE' and e.state='ACTIVE' and e.product_code='FOUNDING_AUTO_EXECUTION' and e.execution_account_id=a.id and e.valid_until>now()) and not exists(select 1 from phase_h_entitlements e join execution_entitlement_bindings b on b.entitlement_id=e.id and b.customer_id=e.customer_id where b.execution_account_id=a.id and b.customer_id=a.customer_id and b.state='ACTIVE' and e.state='ACTIVE' and e.source in('OWNER_DEMO','OWNER_LIVE') and e.execution_account_id=a.id and e.valid_until>now() and exists(select 1 from profiles p where p.id=a.customer_id and p.role='admin')) then raise exception 'VERIFIED_ACCOUNT_PAYMENT_REQUIRED';end if;
  if not exists(select 1 from account_brain_assignments b where b.execution_account_id=a.id and b.customer_id=a.customer_id and b.superseded_at is null and b.policy_version=a.policy_version) then raise exception 'CURRENT_BRAIN_REQUIRED';end if;
  if not exists(select 1 from risk_acknowledgements r where r.customer_id=a.customer_id and r.execution_account_id=a.id) then raise exception 'RISK_ACKNOWLEDGEMENT_REQUIRED';end if;
  if exists(select 1 from phase_n_account_operations_safe x where x.account_id=a.id and (x.submission_uncertain or x.open_protection_incident)) then raise exception 'ACCOUNT_RECONCILIATION_REQUIRED';end if;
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
