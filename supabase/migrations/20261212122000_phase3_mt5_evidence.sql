-- Immutable deal evidence for the named Phase 3 programs. Existing account
-- modes and their tracker remain unchanged. No function here submits orders.
create table public.phase3_mt5_history_state(
 execution_account_id uuid primary key references public.connected_execution_accounts(id),
 customer_id uuid not null references auth.users(id),currency text not null,
 baseline_at timestamptz not null,baseline_balance numeric not null,
 covered_from timestamptz not null,covered_to timestamptz not null,
 snapshot_id bigint not null,server_utc_offset_minutes integer,server_offset_observed_at timestamptz,
 updated_at timestamptz not null default now()
);
create table public.phase3_mt5_deals(
 execution_account_id uuid not null references public.connected_execution_accounts(id),
 customer_id uuid not null references auth.users(id),ticket text not null,
 deal_at timestamptz not null,provider_day date not null,deal jsonb not null,
 primary key(execution_account_id,ticket)
);
alter table public.phase3_mt5_history_state enable row level security;
alter table public.phase3_mt5_deals enable row level security;
revoke all on public.phase3_mt5_history_state,public.phase3_mt5_deals from public,anon,authenticated;
grant select,insert,update on public.phase3_mt5_history_state to service_role;
grant select,insert on public.phase3_mt5_deals to service_role;

create function public.track_phase3_mt5_risk(p_customer uuid,p_account uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare a connected_execution_accounts;s mt5_account_snapshots;t account_observed_risk_tracking;
 h phase3_mt5_history_state;r jsonb;clock_data jsonb;zone text;off_minutes integer;
 day_value date;from_at timestamptz;to_at timestamptz;deal_at_value timestamptz;
 d jsonb;existing jsonb;d_day date;is_flat boolean;balance_initial numeric;had_history boolean;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account and customer_id=p_customer for update;
 r:=a.policy_overrides->'approved_prop_rules';
 if not found or a.provider<>'MT5_PROP' or r->>'schema_version' is distinct from 'prop-account-rules/v2' or a.account_mode not in('PROP_EVALUATION','PROP_FUNDED','PROP_INSTANT')
  or public.phase3_prop_rules_validated(r,a.account_mode) is distinct from true
  or r->>'execution_account_id' is distinct from a.id::text or r->>'customer_id' is distinct from a.customer_id::text
  or r->>'policy_version' is distinct from a.policy_version or nullif(r->>'approved_by','') is null or nullif(r->>'approved_at','') is null
 then raise exception 'PHASE3_PROP_ACCOUNT_REQUIRED';end if;
 select * into s from mt5_account_snapshots where account_id::text=a.provider_account_identity and owner_id=a.customer_id order by captured_at desc,id desc limit 1;
 if not found or s.captured_at<clock_timestamp()-interval '60 seconds' or s.captured_at>clock_timestamp()+interval '5 seconds' or s.terminal_authenticated is not true or upper(s.terminal_identity->>'provider_environment') is distinct from upper(a.environment) or s.read_status->>'history' is distinct from 'true' or s.read_status->>'positions' is distinct from 'true' or s.read_status->>'orders' is distinct from 'true' or jsonb_typeof(s.history) is distinct from 'array'
  or jsonb_typeof(s.positions) is distinct from 'array' or jsonb_typeof(s.orders) is distinct from 'array'
  or s.currency is distinct from 'USD' or s.balance is null or s.equity is null or s.balance<=0 or s.equity<=0
  or s.balance::text in('NaN','Infinity','-Infinity') or s.equity::text in('NaN','Infinity','-Infinity')
 then raise exception 'PHASE3_CURRENT_AUTHENTICATED_HISTORY_REQUIRED';end if;
 if not exists(select 1 from mt5_accounts m where m.id=s.account_id and m.user_id=a.customer_id and m.bridge_id=s.bridge_id and m.credential_ref=a.credential_ref) then raise exception 'PHASE3_BOUND_TERMINAL_REQUIRED';end if;
 from_at:=(s.terminal_identity->'history_coverage'->>'from')::timestamptz;
 to_at:=(s.terminal_identity->'history_coverage'->>'to')::timestamptz;
 if from_at is null or to_at is null or from_at>to_at or to_at<s.captured_at-interval '60 seconds' or to_at>s.captured_at+interval '5 seconds' then raise exception 'PHASE3_HISTORY_COVERAGE_REQUIRED';end if;
 zone:=r->>'reset_timezone';
 if zone='BROKER_SERVER' then
  clock_data:=s.terminal_identity->'economic_calendar';
  off_minutes:=(clock_data->>'server_utc_offset_minutes')::integer;
  if clock_data->>'observed_at' is null or s.terminal_identity->>'account_login' is null or s.terminal_identity->>'account_server' is null or off_minutes is null or off_minutes not in(120,180) or clock_data->>'account_login' is distinct from s.terminal_identity->>'account_login' or clock_data->>'server' is distinct from s.terminal_identity->>'account_server' or (clock_data->>'observed_at')::timestamptz<s.captured_at-interval '60 seconds' or (clock_data->>'observed_at')::timestamptz>s.captured_at then raise exception 'PHASE3_BOUND_SERVER_CLOCK_REQUIRED';end if;
  day_value:=(s.captured_at at time zone 'UTC'+make_interval(mins=>off_minutes))::date;
 else
  if zone is null or not exists(select 1 from pg_timezone_names where name=zone) then raise exception 'PHASE3_APPROVED_RESET_CLOCK_REQUIRED';end if;
  day_value:=timezone(zone,s.captured_at)::date;
 end if;
 balance_initial:=(r->>'initial_balance')::numeric;
 if balance_initial is null or balance_initial<=0 then raise exception 'PHASE3_ORIGINAL_BALANCE_REQUIRED';end if;
 is_flat:=jsonb_array_length(s.positions)=0 and jsonb_array_length(s.orders)=0;
 select * into t from account_observed_risk_tracking where execution_account_id=a.id for update;
 if not found then
  if not is_flat or s.balance<>balance_initial then raise exception 'PHASE3_INITIAL_FLAT_BASELINE_REQUIRED';end if;
  insert into account_observed_risk_tracking(execution_account_id,customer_id,currency,initial_balance,inception_at,total_peak_equity,tracking_day,daily_starting_balance,daily_peak_equity,last_balance,last_equity,last_observed_at,source_reference,continuity_state,reset_timezone)
  values(a.id,a.customer_id,s.currency,balance_initial,s.captured_at,greatest(s.balance,s.equity),day_value,s.balance,greatest(s.balance,s.equity),s.balance,s.equity,s.captured_at,s.id::text,'OBSERVED',zone) returning * into t;
 end if;
 if t.customer_id<>a.customer_id or t.currency<>s.currency or t.initial_balance<>balance_initial or t.reset_timezone<>zone or t.last_observed_at>s.captured_at then raise exception 'PHASE3_TRACKER_RECONCILIATION_REQUIRED';end if;
 select * into h from phase3_mt5_history_state where execution_account_id=a.id for update;
 had_history:=found;
 if not had_history then
  if from_at>t.inception_at then raise exception 'PHASE3_COMPLETE_BASELINE_HISTORY_REQUIRED';end if;
  if zone='BROKER_SERVER' and t.inception_at<s.captured_at-interval '60 seconds' then raise exception 'PHASE3_HISTORICAL_SERVER_CLOCK_REQUIRED';end if;
  insert into phase3_mt5_history_state(execution_account_id,customer_id,currency,baseline_at,baseline_balance,covered_from,covered_to,snapshot_id,server_utc_offset_minutes,server_offset_observed_at)
  values(a.id,a.customer_id,s.currency,t.inception_at,t.initial_balance,from_at,to_at,s.id,off_minutes,(clock_data->>'observed_at')::timestamptz) returning * into h;
 elsif h.customer_id<>a.customer_id or h.currency<>s.currency or from_at>h.covered_to or to_at<h.covered_to then raise exception 'PHASE3_HISTORY_CONTINUITY_REQUIRED';
 end if;
 for d in select value from jsonb_array_elements(s.history) loop
  if nullif(d->>'ticket','') is null or nullif(d->>'time','') is null then raise exception 'PHASE3_DEAL_IDENTITY_REQUIRED';end if;
  deal_at_value:=to_timestamp(coalesce((d->>'time_msc')::numeric/1000,(d->>'time')::numeric));
  if deal_at_value<=h.baseline_at then continue;end if;
  if deal_at_value>to_at+interval '1 second' then raise exception 'PHASE3_DEAL_TIME_REQUIRED';end if;
  select deal into existing from phase3_mt5_deals where execution_account_id=a.id and ticket=d->>'ticket';
  if found and existing is distinct from d then raise exception 'PHASE3_IMMUTABLE_DEAL_CONFLICT';end if;
  if not found and had_history and zone='BROKER_SERVER' and deal_at_value<h.covered_to-interval '1 second'
   then raise exception 'PHASE3_HISTORY_COVERAGE_GAP';end if;
  -- Existing rows retain the day established by their original clock proof.
  -- An unseen deal spanning an observed offset change has no proven reset day;
  -- do not reinterpret it using today's seasonal offset.
  if not found and zone='BROKER_SERVER' and h.server_utc_offset_minutes is distinct from off_minutes
   and deal_at_value<(clock_data->>'observed_at')::timestamptz then raise exception 'PHASE3_HISTORICAL_SERVER_CLOCK_REQUIRED';end if;
  d_day:=case when zone='BROKER_SERVER' then (deal_at_value at time zone 'UTC'+make_interval(mins=>off_minutes))::date else timezone(zone,deal_at_value)::date end;
  insert into phase3_mt5_deals(execution_account_id,customer_id,ticket,deal_at,provider_day,deal) values(a.id,a.customer_id,d->>'ticket',deal_at_value,d_day,d) on conflict do nothing;
 end loop;
 if exists(select 1 from phase3_mt5_deals d where d.execution_account_id=a.id and d.customer_id=a.customer_id and d.deal_at>=from_at and d.deal_at<=to_at
  and not exists(select 1 from jsonb_array_elements(s.history) observed where observed->>'ticket'=d.ticket)) then raise exception 'PHASE3_HISTORY_COVERAGE_OMISSION';end if;
 update phase3_mt5_history_state set covered_to=to_at,snapshot_id=s.id,server_utc_offset_minutes=off_minutes,
  server_offset_observed_at=(clock_data->>'observed_at')::timestamptz,updated_at=clock_timestamp() where execution_account_id=a.id returning * into h;
 -- Complete overlapping native history permits recovery after a transport gap.
 -- TypeScript reconciles every booked cash movement before admission.
 update account_observed_risk_tracking set total_peak_equity=greatest(total_peak_equity,s.balance,s.equity),tracking_day=day_value,
  daily_starting_balance=case when tracking_day=day_value then daily_starting_balance else last_balance end,
  daily_peak_equity=case when tracking_day=day_value then greatest(daily_peak_equity,s.balance,s.equity) else greatest(last_balance,s.balance,s.equity) end,
  last_balance=s.balance,last_equity=s.equity,last_observed_at=s.captured_at,source_reference=s.id::text,continuity_state='OBSERVED'
 where execution_account_id=a.id returning * into t;
 return jsonb_build_object('state','READY','tracking',to_jsonb(t),'proof',to_jsonb(s),'history',to_jsonb(h)||jsonb_build_object('continuity_state','OBSERVED','deals',coalesce((select jsonb_agg(jsonb_build_object('deal',deal,'provider_day',provider_day) order by deal_at,ticket) from phase3_mt5_deals where execution_account_id=a.id),'[]'::jsonb)));
end$$;
revoke all on function public.track_phase3_mt5_risk(uuid,uuid) from public,anon,authenticated;
grant execute on function public.track_phase3_mt5_risk(uuid,uuid) to service_role;
