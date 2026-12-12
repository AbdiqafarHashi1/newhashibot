-- Versioned Forex/Gold profit cycles. Targets close exposure; provider reward
-- confirmation is a separate, account-bound review and never sends a payout.
alter table public.prop_profit_cycles
 add column program_id text,
 add column program_version text,
 add column program_rules jsonb,
 add column initial_balance numeric check(initial_balance>0),
 add column highest_booked_balance numeric,
 add column cycle_start_floor numeric,
 add column cycle_highest_booked_balance numeric,
 add column maximum_loss_floor numeric,
 add column baseline_observed_at timestamptz,
 add column provider_review jsonb,
 add column provider_review_snapshot_id bigint,
 add column provider_review_observed_at timestamptz,
 add column provider_reward_confirmation jsonb;
alter table public.prop_profit_cycles drop constraint prop_profit_cycles_payout_wait_days_check;
alter table public.prop_profit_cycles add constraint prop_profit_cycles_payout_wait_days_check check(payout_wait_days between 0 and 60);

create or replace function public.observe_prop_profit_cutoff() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare a connected_execution_accounts;c prop_profit_cycles;r account_observed_risk_tracking;
 rules jsonb;v2 boolean;transitioning boolean;item jsonb;ticket text;goal numeric;initial_value numeric;floor_value numeric;begin
 if new.currency is distinct from 'USD' or new.terminal_authenticated is distinct from true
  or new.read_status->>'positions' is distinct from 'true' or new.read_status->>'orders' is distinct from 'true'
  or jsonb_typeof(new.positions) is distinct from 'array' or jsonb_typeof(new.orders) is distinct from 'array'
  or new.balance is null or new.equity is null or new.balance<=0 or new.equity<=0 or new.balance in('NaN'::numeric,'Infinity'::numeric) or new.equity in('NaN'::numeric,'Infinity'::numeric)
  or new.captured_at>clock_timestamp()+interval '5 seconds' or new.captured_at<clock_timestamp()-interval '60 seconds' then return new;end if;
 for a in select x.* from connected_execution_accounts x join mt5_accounts m
  on m.id::text=x.provider_account_identity and m.user_id=x.customer_id and m.credential_ref=x.credential_ref and m.bridge_id=new.bridge_id
  where x.customer_id=new.owner_id and x.provider_account_identity=new.account_id::text
  and x.provider='MT5_PROP' and x.account_mode in('PROP_FUNDED','PROP_INSTANT') and upper(x.environment) in('DEMO','LIVE')
  and x.policy_overrides->'approved_prop_rules'->>'bundle' is distinct from 'CELL47_CRYPTO_PROP' for update of x loop
  rules:=a.policy_overrides->'approved_prop_rules';v2:=coalesce(rules->>'schema_version'='prop-account-rules/v2',false);
  select * into c from prop_profit_cycles where execution_account_id=a.id order by cycle_number desc limit 1 for update;
  transitioning:=c.id is not null and ((v2 and (c.program_id is distinct from rules->>'program_id' or c.program_version is distinct from rules->>'profile_version'))
   or (not v2 and c.program_id is not null));
  if transitioning then
   update connected_execution_accounts set runtime_control='PAUSE_NEW_ENTRIES',updated_at=clock_timestamp() where id=a.id;
   -- An explicit fresh-flat reset adopts a changed program. A started close is
   -- still governed by the frozen cycle and cannot be undone by editing setup.
   if c.state='ACTIVE' then continue;end if;
   if c.program_id is not null then rules:=c.program_rules;v2:=true;else v2:=false;end if;
  end if;
  if v2 then
   if public.phase3_prop_rules_validated(rules,a.account_mode) is distinct from true
    or upper(new.terminal_identity->>'provider_environment') is distinct from upper(a.environment) then continue;end if;
   if c.id is null and (rules->>'execution_account_id' is distinct from a.id::text or rules->>'customer_id' is distinct from a.customer_id::text
    or rules->>'policy_version' is distinct from a.policy_version or nullif(rules->>'approved_by','') is null or nullif(rules->>'approved_at','') is null) then continue;end if;
  elsif a.account_mode<>'PROP_FUNDED' or upper(a.environment)<>'DEMO' then continue;
  end if;
  select * into r from account_observed_risk_tracking where execution_account_id=a.id and customer_id=a.customer_id and currency='USD';
  if not found or (not v2 and r.initial_balance>25000) then continue;end if;
  if c.id is null then
   if r.continuity_state<>'OBSERVED' or jsonb_array_length(new.positions)>0 or jsonb_array_length(new.orders)>0 then continue;end if;
   goal:=coalesce((rules->>'funded_profit_target_pct')::numeric,3);if goal not in(2,3,5) then continue;end if;
   initial_value:=case when v2 then (rules->>'initial_balance')::numeric else r.initial_balance end;
   if v2 and r.initial_balance is distinct from initial_value then continue;end if;
   floor_value:=case when not v2 then null
    when rules->>'drawdown_model' in('FTMO_2STEP_STATIC_INITIAL','FUNDEDNEXT_2STEP_STATIC_INITIAL') then initial_value*.9
    when rules->>'drawdown_model'='FTMO_INSTANT_BOOKED_TRAILING' then greatest(initial_value,new.balance)-initial_value*.1
    else least(initial_value,greatest(initial_value,new.balance)-initial_value*.06) end;
   insert into prop_profit_cycles(execution_account_id,customer_id,cycle_number,baseline_balance,target_pct,profit_behavior,payout_wait_days,state,last_observed_at,
    program_id,program_version,program_rules,initial_balance,highest_booked_balance,cycle_start_floor,cycle_highest_booked_balance,maximum_loss_floor,baseline_observed_at)
   values(a.id,a.customer_id,1,new.balance,goal,coalesce(rules->>'funded_profit_behavior','CONTINUE_TRADING'),coalesce((rules->>'payout_wait_days_initial')::integer,14),'ACTIVE',new.captured_at,
    case when v2 then rules->>'program_id' end,case when v2 then rules->>'profile_version' end,case when v2 then rules end,initial_value,greatest(initial_value,new.balance),floor_value,new.balance,floor_value,new.captured_at) returning * into c;
  end if;
  if new.captured_at<c.last_observed_at then continue;end if;
  if v2 then
   update prop_profit_cycles set highest_booked_balance=greatest(highest_booked_balance,new.balance),
    cycle_highest_booked_balance=greatest(cycle_highest_booked_balance,new.balance) where id=c.id returning * into c;
   floor_value:=case when rules->>'drawdown_model' in('FTMO_2STEP_STATIC_INITIAL','FUNDEDNEXT_2STEP_STATIC_INITIAL') then c.initial_balance*.9
    when rules->>'drawdown_model'='FTMO_INSTANT_BOOKED_TRAILING' then c.highest_booked_balance-c.initial_balance*.1
    else least(c.initial_balance,greatest(c.cycle_start_floor,c.cycle_highest_booked_balance-(c.baseline_balance-c.cycle_start_floor))) end;
   update prop_profit_cycles set maximum_loss_floor=greatest(maximum_loss_floor,floor_value) where id=c.id returning * into c;
  end if;
  if c.first_trade_at is null and jsonb_array_length(new.positions)>0 then
   update prop_profit_cycles set first_trade_at=new.captured_at where id=c.id returning * into c;
  end if;
  if c.state='ACTIVE' then
   -- Only legacy cycles can opt into informational objectives. The v2 contract
   -- has an explicit 5% funded / 3% Instant stop and keeps the cycle immutable.
   if not v2 then
    update prop_profit_cycles set profit_behavior=coalesce(rules->>'funded_profit_behavior','CONTINUE_TRADING') where id=c.id returning * into c;
   end if;
   if c.profit_behavior='CONTINUE_TRADING' then
    update prop_profit_cycles set last_observed_at=new.captured_at,closed_balance=case when jsonb_array_length(new.positions)=0 and jsonb_array_length(new.orders)=0 then new.balance else closed_balance end where id=c.id;
    continue;
   end if;
   if new.equity>=c.baseline_balance*(1+c.target_pct/100) then
    update prop_profit_cycles set state='CLOSING',triggered_at=new.captured_at where id=c.id returning * into c;
   end if;
  end if;
  if c.state not in('ACTIVE','RESET') then
   update connected_execution_accounts set runtime_control='PAUSE_NEW_ENTRIES',updated_at=clock_timestamp() where id=a.id and customer_id=a.customer_id;
   update mt5_commands set status='rejected',error_code='PROP_PROFIT_CUTOFF'
    where account_id=new.account_id and operation='OPEN_POSITION' and status in('received','accepted');
   if jsonb_array_length(new.positions)>0 or jsonb_array_length(new.orders)>0 then
    update prop_profit_cycles set state='CLOSING' where id=c.id;
    for item in select value from jsonb_array_elements(new.positions) loop
     ticket:=coalesce(item->>'ticket',item->>'position_id');if ticket is null or ticket !~ '^[0-9]+$' then continue;end if;
     insert into mt5_commands(account_id,bridge_id,operation,payload,idempotency_key,status,intended_policy,expires_at)
      values(new.account_id,new.bridge_id,'CLOSE_POSITION',jsonb_build_object('ticket',ticket,'prop_profit_cycle_id',c.id),format('prop-profit:%s:close:%s',c.id,ticket),'received',jsonb_build_object('authority','PROP_PROFIT_CUTOFF'),clock_timestamp()+interval '2 minutes')
     on conflict(account_id,idempotency_key) do update set status=case when mt5_commands.expires_at<clock_timestamp() then 'received' else mt5_commands.status end,
      expires_at=case when mt5_commands.expires_at<clock_timestamp() then clock_timestamp()+case when mt5_commands.attempts>=3 then interval '15 minutes' else interval '2 minutes' end else mt5_commands.expires_at end;
    end loop;
    for item in select value from jsonb_array_elements(new.orders) loop
     ticket:=coalesce(item->>'ticket',item->>'order_id');if ticket is null or ticket !~ '^[0-9]+$' then continue;end if;
     insert into mt5_commands(account_id,bridge_id,operation,payload,idempotency_key,status,intended_policy,expires_at)
      values(new.account_id,new.bridge_id,'CANCEL_ORDER',jsonb_build_object('ticket',ticket,'prop_profit_cycle_id',c.id),format('prop-profit:%s:cancel:%s',c.id,ticket),'received',jsonb_build_object('authority','PROP_PROFIT_CUTOFF'),clock_timestamp()+interval '2 minutes')
     on conflict(account_id,idempotency_key) do update set status=case when mt5_commands.expires_at<clock_timestamp() then 'received' else mt5_commands.status end,
      expires_at=case when mt5_commands.expires_at<clock_timestamp() then clock_timestamp()+case when mt5_commands.attempts>=3 then interval '15 minutes' else interval '2 minutes' end else mt5_commands.expires_at end;
    end loop;
   else
    update prop_profit_cycles set closed_balance=new.balance,state=case
     when exists(select 1 from mt5_account_execution_truth t where t.execution_account_id=a.id and t.lifecycle_state in('SUBMISSION_UNCERTAIN','RECONCILING','PROTECTION_INCIDENT')) then 'PAYOUT_WAIT'
     when new.balance<c.baseline_balance*(1+c.target_pct/100) then 'CLOSED_BELOW_TARGET'
     -- A timer alone cannot establish v2 consistency, Quick Strike, news-adjusted
     -- growth or provider reward eligibility. A fresh bound service review does.
     when v2 then 'PAYOUT_WAIT'
     when c.first_trade_at is not null and new.captured_at>=c.first_trade_at+make_interval(days=>c.payout_wait_days) and new.balance-c.baseline_balance>=20 then 'PAYOUT_READY'
     else 'PAYOUT_WAIT' end where id=c.id;
   end if;
  end if;
  update prop_profit_cycles set last_observed_at=new.captured_at where id=c.id;
 end loop;return new;
end $$;

create or replace function public.authorize_prop_profit_management(p_command uuid,p_owner uuid,p_account uuid,p_bridge text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare c mt5_commands;g prop_profit_cycles;a connected_execution_accounts;s mt5_account_snapshots;ticket text;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into c from mt5_commands where id=p_command and account_id=p_account and bridge_id=p_bridge
  and operation in('CLOSE_POSITION','CANCEL_ORDER') and status='accepted' and expires_at>clock_timestamp();if not found then return null;end if;
 select * into g from prop_profit_cycles where id::text=c.payload->>'prop_profit_cycle_id' and customer_id=p_owner and state='CLOSING';if not found then return null;end if;
 select x.* into a from connected_execution_accounts x join mt5_accounts m on m.id=p_account and m.user_id=p_owner and m.bridge_id=p_bridge and m.credential_ref=x.credential_ref
  where x.id=g.execution_account_id and x.customer_id=p_owner and x.provider_account_identity=p_account::text and x.provider='MT5_PROP'
  and x.account_mode in('PROP_FUNDED','PROP_INSTANT') and upper(x.environment) in('DEMO','LIVE') and x.runtime_control='PAUSE_NEW_ENTRIES';if not found then return null;end if;
 if g.program_id is null and (a.account_mode<>'PROP_FUNDED' or upper(a.environment)<>'DEMO') then return null;end if;
 if g.program_id is not null and public.phase3_prop_rules_validated(g.program_rules,a.account_mode) is distinct from true then return null;end if;
 select * into s from mt5_account_snapshots where account_id=p_account and owner_id=p_owner and bridge_id=p_bridge
  and captured_at>clock_timestamp()-interval '60 seconds' and captured_at<=clock_timestamp()+interval '5 seconds' and terminal_authenticated=true
  and read_status->>'positions'='true' and read_status->>'orders'='true' order by captured_at desc,id desc limit 1;if not found then return null;end if;
 if g.program_id is not null and upper(s.terminal_identity->>'provider_environment') is distinct from upper(a.environment) then return null;end if;
 ticket:=c.payload->>'ticket';if not exists(select 1 from jsonb_array_elements(case when c.operation='CLOSE_POSITION' then s.positions else s.orders end) i
  where coalesce(i->>'ticket',i->>'position_id',i->>'order_id')=ticket) then return null;end if;
 return jsonb_build_object('authority','PROP_PROFIT_CUTOFF','command_id',c.id,'account_id',p_account,'owner_id',p_owner,'bridge_id',p_bridge,
  'operation',c.operation,'ticket',ticket,'cycle_id',g.id,'environment',lower(a.environment),'expires_at',c.expires_at);
end $$;
revoke all on function public.authorize_prop_profit_management(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.authorize_prop_profit_management(uuid,uuid,uuid,text) to service_role;

create function public.record_phase3_prop_reward_confirmation(p_actor uuid,p_account uuid,p_cycle uuid,p_snapshot bigint,p_reference text,p_eligible boolean) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare a connected_execution_accounts;c prop_profit_cycles;s mt5_account_snapshots;confirmation jsonb;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account and provider='MT5_PROP' and account_mode in('PROP_FUNDED','PROP_INSTANT') for update;
 if not found then raise exception 'PROP_PROFIT_ACCOUNT_REQUIRED';end if;
 if p_actor is distinct from a.customer_id and not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'ACCOUNT_CONTROL_ACCESS_DENIED';end if;
 if length(trim(coalesce(p_reference,'')))<4 or p_eligible is null then raise exception 'PROVIDER_REVIEW_REFERENCE_REQUIRED';end if;
 select * into c from prop_profit_cycles where execution_account_id=a.id order by cycle_number desc limit 1 for update;
 if c.id is distinct from p_cycle or c.program_id is null or c.state='RESET' or c.program_id is distinct from a.policy_overrides->'approved_prop_rules'->>'program_id'
  or c.program_version is distinct from a.policy_overrides->'approved_prop_rules'->>'profile_version'
  then raise exception 'CURRENT_PHASE3_PROP_CYCLE_REQUIRED';end if;
 select s1.* into s from mt5_account_snapshots s1 join mt5_accounts m on m.id=s1.account_id and m.user_id=s1.owner_id and m.bridge_id=s1.bridge_id and m.credential_ref=a.credential_ref
  where s1.id=p_snapshot and s1.owner_id=a.customer_id and s1.account_id::text=a.provider_account_identity;
 if not found or s.currency is distinct from 'USD' or s.balance is null or s.equity is null or s.balance<=0 or s.equity<=0
  or s.balance::text in('NaN','Infinity','-Infinity') or s.equity::text in('NaN','Infinity','-Infinity')
  or s.captured_at<clock_timestamp()-interval '60 seconds' or s.captured_at>clock_timestamp()+interval '5 seconds'
  or s.terminal_authenticated is distinct from true or upper(s.terminal_identity->>'provider_environment') is distinct from upper(a.environment)
  or s.read_status->>'positions' is distinct from 'true' or s.read_status->>'orders' is distinct from 'true'
  or jsonb_typeof(s.positions) is distinct from 'array' or jsonb_typeof(s.orders) is distinct from 'array'
  or jsonb_array_length(s.positions)<>0 or jsonb_array_length(s.orders)<>0
  or exists(select 1 from mt5_account_snapshots newer where newer.account_id=s.account_id and newer.owner_id=s.owner_id and (newer.captured_at,newer.id)>(s.captured_at,s.id))
  then raise exception 'CURRENT_FRESH_FLAT_ACCOUNT_REQUIRED';end if;
 if exists(select 1 from mt5_account_execution_truth t where t.execution_account_id=a.id and t.lifecycle_state in('SUBMISSION_UNCERTAIN','RECONCILING','PROTECTION_INCIDENT')) then raise exception 'PROVIDER_RECONCILIATION_REQUIRED';end if;
 confirmation:=jsonb_build_object('schema_version','phase3-prop-reward-confirmation/v1','cycle_id',c.id,'execution_account_id',a.id,
  'program_id',c.program_id,'snapshot_id',s.id,'captured_at',s.captured_at,'recorded_at',clock_timestamp(),'reference',left(trim(p_reference),300),
  'eligible',p_eligible,'balance',s.balance,'recorded_by',p_actor);
 update prop_profit_cycles set provider_reward_confirmation=confirmation,provider_review=null,provider_review_snapshot_id=null,provider_review_observed_at=null,
  state=case when state='PAYOUT_READY' then 'PAYOUT_WAIT' else state end where id=c.id;
 insert into phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata)
  values(a.customer_id,a.id,p_actor,'PROP_PROVIDER_REWARD_REVIEW_RECORDED',jsonb_build_object('cycle_id',c.id,'snapshot_id',s.id,'eligible',p_eligible,'reference',left(trim(p_reference),300)));
 return confirmation;
end $$;
revoke all on function public.record_phase3_prop_reward_confirmation(uuid,uuid,uuid,bigint,text,boolean) from public,anon,authenticated;
grant execute on function public.record_phase3_prop_reward_confirmation(uuid,uuid,uuid,bigint,text,boolean) to service_role;

create function public.record_phase3_prop_cycle_review(p_account uuid,p_cycle uuid,p_snapshot bigint,p_review jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare a connected_execution_accounts;c prop_profit_cycles;s mt5_account_snapshots;floor_value numeric;daily_floor_value numeric;first_at timestamptz;confirmed boolean;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account and provider='MT5_PROP' and account_mode in('PROP_FUNDED','PROP_INSTANT') for update;
 if not found then raise exception 'PROP_PROFIT_ACCOUNT_REQUIRED';end if;
 select * into c from prop_profit_cycles where execution_account_id=a.id order by cycle_number desc limit 1 for update;
 if c.id is distinct from p_cycle or c.program_id is null or c.state='RESET' or c.program_id is distinct from a.policy_overrides->'approved_prop_rules'->>'program_id'
  or c.program_version is distinct from a.policy_overrides->'approved_prop_rules'->>'profile_version'
  then raise exception 'CURRENT_PHASE3_PROP_CYCLE_REQUIRED';end if;
 if jsonb_typeof(p_review) is distinct from 'object' or p_review->>'schema_version' is distinct from 'phase3-prop-cycle-review/v1'
  or p_review->>'program_id' is distinct from c.program_id
  or jsonb_typeof(p_review->'provider_reward_conditions_met') is distinct from 'boolean'
  or jsonb_typeof(p_review->'provider_reward_confirmed') is distinct from 'boolean'
  or jsonb_typeof(p_review->'ledger_complete') is distinct from 'boolean'
  or jsonb_typeof(p_review->'maximum_floor') is distinct from 'number'
  or not(p_review?'daily_floor') or jsonb_typeof(p_review->'daily_floor') not in('number','null') then raise exception 'PROVIDER_CYCLE_REVIEW_REQUIRED';end if;
 select s1.* into s from mt5_account_snapshots s1 join mt5_accounts m on m.id=s1.account_id and m.user_id=s1.owner_id and m.bridge_id=s1.bridge_id and m.credential_ref=a.credential_ref
  where s1.id=p_snapshot and s1.owner_id=a.customer_id and s1.account_id::text=a.provider_account_identity;
 if not found or s.currency is distinct from 'USD' or s.balance is null or s.equity is null or s.balance<=0 or s.equity<=0
  or s.balance::text in('NaN','Infinity','-Infinity') or s.equity::text in('NaN','Infinity','-Infinity')
  or s.captured_at<clock_timestamp()-interval '60 seconds' or s.captured_at>clock_timestamp()+interval '5 seconds'
  or s.terminal_authenticated is distinct from true or upper(s.terminal_identity->>'provider_environment') is distinct from upper(a.environment)
  or s.read_status->>'positions' is distinct from 'true' or s.read_status->>'orders' is distinct from 'true'
  or jsonb_typeof(s.positions) is distinct from 'array' or jsonb_typeof(s.orders) is distinct from 'array'
  or exists(select 1 from mt5_account_snapshots newer where newer.account_id=s.account_id and newer.owner_id=s.owner_id and (newer.captured_at,newer.id)>(s.captured_at,s.id))
  then raise exception 'CURRENT_OWNED_PROP_SNAPSHOT_REQUIRED';end if;
 floor_value:=(p_review->>'maximum_floor')::numeric;daily_floor_value:=(p_review->>'daily_floor')::numeric;
 if floor_value<=0 or floor_value+0.00000001<c.maximum_loss_floor then raise exception 'PROP_FLOOR_RECONCILIATION_REQUIRED';end if;
 if p_review?'first_trade_at' and p_review->>'first_trade_at' is not null then
  first_at:=(p_review->>'first_trade_at')::timestamptz;
  if first_at>s.captured_at then raise exception 'PROP_FIRST_TRADE_TIME_INVALID';end if;
 end if;
 confirmed:=p_review->>'provider_reward_confirmed'='true';
 if confirmed and (p_review->>'provider_reward_conditions_met'<>'true' or p_review->>'ledger_complete'<>'true'
  or c.provider_reward_confirmation->>'eligible' is distinct from 'true'
  or c.provider_reward_confirmation->>'cycle_id' is distinct from c.id::text
  or c.provider_reward_confirmation->>'execution_account_id' is distinct from a.id::text
  or c.provider_reward_confirmation->>'program_id' is distinct from c.program_id
  or abs((c.provider_reward_confirmation->>'balance')::numeric-s.balance)>0.00000001)
  then raise exception 'ACCOUNT_BOUND_PROVIDER_CONFIRMATION_REQUIRED';end if;
 update prop_profit_cycles set provider_review=p_review||jsonb_build_object('execution_account_id',a.id,'cycle_id',c.id,'snapshot_id',s.id,'observed_at',s.captured_at),
  provider_review_snapshot_id=s.id,provider_review_observed_at=s.captured_at,maximum_loss_floor=greatest(maximum_loss_floor,floor_value),
  highest_booked_balance=greatest(highest_booked_balance,case when jsonb_typeof(p_review->'highest_booked_balance')='number' then (p_review->>'highest_booked_balance')::numeric else null end),
  cycle_highest_booked_balance=greatest(cycle_highest_booked_balance,case when jsonb_typeof(p_review->'cycle_highest_booked_balance')='number' then (p_review->>'cycle_highest_booked_balance')::numeric else null end),
  first_trade_at=case when first_at is null then first_trade_at else least(first_trade_at,first_at) end,
  state=case when state not in('PAYOUT_WAIT','PAYOUT_READY','CLOSED_BELOW_TARGET') then state
   when jsonb_array_length(s.positions)>0 or jsonb_array_length(s.orders)>0 then 'CLOSING'
   when s.balance<c.baseline_balance*(1+c.target_pct/100) then 'CLOSED_BELOW_TARGET'
   when confirmed and p_review->>'ledger_complete'='true' and s.equity>greatest(floor_value,coalesce(daily_floor_value,floor_value))
    and not exists(select 1 from mt5_account_execution_truth t where t.execution_account_id=a.id and t.lifecycle_state in('SUBMISSION_UNCERTAIN','RECONCILING','PROTECTION_INCIDENT')) then 'PAYOUT_READY'
   else 'PAYOUT_WAIT' end where id=c.id returning * into c;
 return to_jsonb(c);
end $$;
revoke all on function public.record_phase3_prop_cycle_review(uuid,uuid,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.record_phase3_prop_cycle_review(uuid,uuid,bigint,jsonb) to service_role;

create or replace function public.reset_prop_profit_cycle(p_account uuid,p_expected_cycle uuid,p_reference text) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare a connected_execution_accounts;c prop_profit_cycles;s mt5_account_snapshots;rules jsonb;v2 boolean;transitioning boolean;
 target numeric;result uuid;initial_value numeric;high_value numeric;floor_value numeric;begin
 if public.is_admin() is distinct from true then raise exception 'ADMIN_REQUIRED';end if;
 if length(trim(coalesce(p_reference,'')))<4 then raise exception 'PAYOUT_OR_CYCLE_REVIEW_REFERENCE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account and provider='MT5_PROP' and account_mode in('PROP_FUNDED','PROP_INSTANT') for update;
 if not found then raise exception 'FUNDED_PROP_ACCOUNT_REQUIRED';end if;
 rules:=a.policy_overrides->'approved_prop_rules';v2:=coalesce(rules->>'schema_version'='prop-account-rules/v2',false);
 if v2 and (public.phase3_prop_rules_validated(rules,a.account_mode) is distinct from true
  or rules->>'execution_account_id' is distinct from a.id::text or rules->>'customer_id' is distinct from a.customer_id::text
  or rules->>'policy_version' is distinct from a.policy_version or nullif(rules->>'approved_by','') is null or nullif(rules->>'approved_at','') is null)
 then raise exception 'MATCHING_PHASE3_PROP_PROGRAM_TERMS_REQUIRED';end if;
 select * into c from prop_profit_cycles where execution_account_id=a.id order by cycle_number desc limit 1 for update;
 transitioning:=v2 and (c.program_id is distinct from rules->>'program_id' or c.program_version is distinct from rules->>'profile_version');
 if c.id is distinct from p_expected_cycle or not(c.state in('PAYOUT_READY','PAYOUT_WAIT','CLOSED_BELOW_TARGET') or (transitioning and c.state='ACTIVE')) then raise exception 'CYCLE_REVIEW_REQUIRED';end if;
 select s1.* into s from mt5_account_snapshots s1 join mt5_accounts m on m.id=s1.account_id and m.user_id=s1.owner_id and m.bridge_id=s1.bridge_id and m.credential_ref=a.credential_ref
  where s1.owner_id=a.customer_id and s1.account_id::text=a.provider_account_identity order by s1.captured_at desc,s1.id desc limit 1;
 if s.captured_at is null or s.captured_at<clock_timestamp()-interval '60 seconds' or s.captured_at>clock_timestamp()+interval '5 seconds'
  or s.currency is distinct from 'USD' or s.balance is null or s.equity is null or s.balance<=0 or s.equity<=0
  or s.balance::text in('NaN','Infinity','-Infinity') or s.equity::text in('NaN','Infinity','-Infinity')
  or s.terminal_authenticated is distinct from true or s.read_status->>'positions' is distinct from 'true' or s.read_status->>'orders' is distinct from 'true'
  or jsonb_typeof(s.positions) is distinct from 'array' or jsonb_typeof(s.orders) is distinct from 'array'
  or jsonb_array_length(s.positions)<>0 or jsonb_array_length(s.orders)<>0
  or (v2 and upper(s.terminal_identity->>'provider_environment') is distinct from upper(a.environment)) then raise exception 'FRESH_FLAT_ACCOUNT_REQUIRED';end if;
 if exists(select 1 from mt5_account_execution_truth t where t.execution_account_id=a.id and t.lifecycle_state in('SUBMISSION_UNCERTAIN','RECONCILING','PROTECTION_INCIDENT')) then raise exception 'PROVIDER_RECONCILIATION_REQUIRED';end if;
 target:=coalesce((rules->>'funded_profit_target_pct')::numeric,3);
 initial_value:=case when v2 then (rules->>'initial_balance')::numeric else coalesce(c.initial_balance,c.baseline_balance) end;
 high_value:=case when transitioning then greatest(initial_value,s.balance) else greatest(initial_value,c.highest_booked_balance,s.balance) end;
 floor_value:=case when not v2 then null
  when not transitioning and c.maximum_loss_floor is not null then c.maximum_loss_floor
  when rules->>'drawdown_model' in('FTMO_2STEP_STATIC_INITIAL','FUNDEDNEXT_2STEP_STATIC_INITIAL') then initial_value*.9
  when rules->>'drawdown_model'='FTMO_INSTANT_BOOKED_TRAILING' then high_value-initial_value*.1
  else least(initial_value,high_value-initial_value*.06) end;
 -- Neither Instant floor resets after a withdrawal. Re-entering with a balance
 -- at/below the carried floor is refused even when an operator provides a note.
 if v2 and s.equity<=floor_value then raise exception 'PROP_WITHDRAWAL_BUFFER_EXHAUSTED';end if;
 -- Defined after the immutable deal ledger migration. This accepts only a
 -- reconciled negative withdrawal, preserving loss history and all halt locks.
 if v2 then perform public.reconcile_phase3_prop_withdrawal(a.id,s.id);end if;
 update prop_profit_cycles set state='RESET',payout_reference=left(trim(p_reference),200) where id=c.id;
 insert into prop_profit_cycles(execution_account_id,customer_id,cycle_number,baseline_balance,target_pct,profit_behavior,payout_wait_days,state,last_observed_at,
  program_id,program_version,program_rules,initial_balance,highest_booked_balance,cycle_start_floor,cycle_highest_booked_balance,maximum_loss_floor,baseline_observed_at)
 values(a.id,a.customer_id,c.cycle_number+1,s.balance,target,coalesce(rules->>'funded_profit_behavior','CONTINUE_TRADING'),coalesce((rules->>'payout_wait_days_repeat')::integer,14),'ACTIVE',s.captured_at,
  case when v2 then rules->>'program_id' end,case when v2 then rules->>'profile_version' end,case when v2 then rules end,initial_value,high_value,floor_value,s.balance,floor_value,s.captured_at) returning id into result;
 -- Reset records a reviewed new baseline. It never resumes trading.
 return result;
end $$;
