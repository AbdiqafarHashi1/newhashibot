begin;
-- Actual purchased Hyro Instant. No account is configured or started by this
-- migration. Signed nominal-USDT facts remain separate from the generic USD tracker.
create table public.hyro_instant_bindings(
 execution_account_id uuid primary key references connected_execution_accounts(id),customer_id uuid not null references auth.users(id),
 profile_revision uuid not null,provider_account_identity text not null,initial_balance numeric not null check(initial_balance>0),currency text not null check(currency='USDT'),issued_at timestamptz not null,
 contract_reference text not null,contract_verified boolean not null,automation_permission_reference text not null,automation_permission_verified boolean not null,
 profit_split numeric not null check(profit_split between .8 and .9),verified_by uuid not null references auth.users(id),verified_at timestamptz not null default now(),revoked_at timestamptz
);
create table public.hyro_instant_observations(
 id uuid primary key default gen_random_uuid(),execution_account_id uuid not null references connected_execution_accounts(id),customer_id uuid not null,
 profile_revision uuid not null,execution_instance_id uuid not null,credential_ref text not null,observed_at timestamptz not null,raw jsonb not null,
 balance numeric not null,equity numeric not null,initial_margin numeric not null,gross_notional numeric not null,open_stop_risk_cash numeric,
 open_positions integer not null,open_orders integer not null,usd_per_usdt numeric,recorded_at timestamptz not null default now(),
 unique(execution_account_id,profile_revision,observed_at)
);
create table public.hyro_instant_history_rows(
 execution_account_id uuid not null references connected_execution_accounts(id),profile_revision uuid not null,kind text not null check(kind in('TRANSACTION','EXECUTION','CLOSED_PNL')),
 provider_id text not null,event_at timestamptz not null,payload jsonb not null,recorded_at timestamptz not null default now(),
 primary key(execution_account_id,profile_revision,kind,provider_id,event_at)
);
create table public.hyro_instant_history_windows(
 id uuid primary key default gen_random_uuid(),execution_account_id uuid not null references connected_execution_accounts(id),profile_revision uuid not null,
 from_at timestamptz not null,to_at timestamptz not null,content_hash text not null,recorded_at timestamptz not null default now(),check(to_at>=from_at),
 unique(execution_account_id,profile_revision,from_at,to_at,content_hash)
);
create table public.hyro_instant_history_progress(
 execution_account_id uuid primary key references connected_execution_accounts(id),profile_revision uuid not null,history_from timestamptz not null,history_until timestamptz not null
);
create table public.hyro_instant_cycles(
 id uuid primary key default gen_random_uuid(),execution_account_id uuid not null references connected_execution_accounts(id),customer_id uuid not null,profile_revision uuid not null,
 cycle_number integer not null,baseline_balance numeric not null,state text not null default 'EVIDENCE_REQUIRED' check(state in('ACTIVE','EVIDENCE_REQUIRED','RISK_LOCK','PROVIDER_BREACH','CLOSING','OBJECTIVE_REVIEW','PAYOUT_WAIT','PAYOUT_READY','RESET')),
 opened_at timestamptz not null,last_snapshot_id uuid references hyro_instant_observations(id),last_observed_at timestamptz,
 position_loss_warning_count integer not null default 0,margin_warning_count integer not null default 0,notional_warning_count integer not null default 0,
 margin_breach_latched boolean not null default false,notional_breach_latched boolean not null default false,provider_breach boolean not null default false,objective_locked boolean not null default false,
 review jsonb,evidence_hash text,reward_confirmation jsonb,withdrawal_reconciliation jsonb,prior_payout_confirmed boolean not null default false,withdrawal_reconciled boolean not null default false,
 unique(execution_account_id,profile_revision,cycle_number)
);
create table public.hyro_instant_day_equity(
 execution_account_id uuid not null references connected_execution_accounts(id),profile_revision uuid not null,cycle_id uuid not null references hyro_instant_cycles(id),provider_day date not null,
 equity numeric not null check(equity>0),reference text not null,source text not null,recorded_by uuid,recorded_at timestamptz not null default now(),
 primary key(execution_account_id,profile_revision,cycle_id,provider_day)
);
create function public.protect_hyro_instant_evidence() returns trigger language plpgsql as $$begin raise exception 'HYRO_EVIDENCE_IMMUTABLE';end$$;
do $$declare t text;begin
 foreach t in array array['hyro_instant_bindings','hyro_instant_observations','hyro_instant_history_rows','hyro_instant_history_windows','hyro_instant_history_progress','hyro_instant_cycles','hyro_instant_day_equity'] loop
  execute format('alter table public.%I enable row level security',t);execute format('revoke all on public.%I from public,anon,authenticated',t);execute format('grant select,insert,update on public.%I to service_role',t);
 end loop;
 foreach t in array array['hyro_instant_observations','hyro_instant_history_rows','hyro_instant_history_windows','hyro_instant_day_equity'] loop
  execute format('create trigger immutable_hyro_evidence before update or delete on public.%I for each row execute function public.protect_hyro_instant_evidence()',t);
 end loop;
end$$;

create function public.hyro_instant_rules_valid(p jsonb) returns boolean language sql immutable as $$
 select coalesce(p @> '{"schema_version":"crypto-prop-account-rules/v2","bundle":"CELL47_CRYPTO_PROP","firm_profile":"HYRO_BYBIT_INSTANT_20261212","provider_program_id":"HYRO_INSTANT","provider_program_version":"2026-12-12","account_stage":"FUNDED","program_mode":"PROP_INSTANT","adapter":"BYBIT_API","reset_timezone":"UTC","risk_per_trade":0.0035,"daily_loss_guard":-0.025,"static_floor_guard":-0.045,"payout_harvest":{"mid_month":0.03,"month_end_min":0.03}}'::jsonb
 and p->'provider_rules'=$hyro_terms${"contract":"HYRO_BYBIT_INSTANT_20261212","program_id":"HYRO_INSTANT","program_version":"2026-12-12","provider":"HYROTRADER","platform":"BYBIT","venue_environment":"demo","account_currency":"USDT","reset_timezone":"UTC","daily_basis":"START_OF_DAY_EQUITY_MINUS_INITIAL_ALLOWANCE","daily_loss_limit":0.03,"static_loss_limit":0.05,"maximum_position_loss_fraction":0.02,"maximum_position_loss_warnings":1,"maximum_initial_margin_fraction":0.25,"maximum_initial_notional_multiple":2,"maximum_margin_warnings":1,"maximum_notional_warnings":1,"first_reward_qualifying_days":3,"qualifying_entry_notional_fraction":0.05,"qualifying_gross_move_fraction":0.01,"minimum_reward_after_split":25,"reward_profit_cap_fraction":0.05,"default_profit_split":0.8,"internal_cycle_target_fraction":0.03,"internal_daily_guard_fraction":0.025,"internal_static_guard_fraction":0.045,"internal_risk_fraction":0.0035,"first_reward_days_only":true,"warning_counters_survive_payout":true,"payout_resets_to_initial":true,"automation_requires":"EXPLICIT_ACCOUNT_PERMISSION_FOR_THIS_STRATEGY","sources":["https://www.hyrotrader.com/faq/getting-started/what-is-hyro-instant/","https://www.hyrotrader.com/faq/rules/how-is-the-5-daily-drawdown-calculated/","https://www.hyrotrader.com/faq/rules/are-there-any-other-rules-for-a-funded-account/","https://www.hyrotrader.com/faq/hyrotrader-account/how-does-the-first-payout-work-on-hyro-instant/","https://www.hyrotrader.com/pages/terms-and-conditions/","https://www.hyrotrader.com/blog/prop-firms-that-allow-bots/"]}$hyro_terms$::jsonb,false);
$$;

create function public.configure_hyro_instant_program(p_actor uuid,p_account uuid,p_rules jsonb,p_binding jsonb) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare a connected_execution_accounts;b hyro_instant_bindings;proof execution_account_runtime_proof;revision uuid;initial numeric;issued timestamptz;approved jsonb;begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account for update;
 if not found or a.provider<>'bybit' or a.environment<>'demo' or a.account_mode<>'PERSONAL' or a.credentials_verified_at is null or nullif(a.provider_account_identity,'') is null then raise exception 'HYRO_BOUND_BYBIT_DEMO_ACCOUNT_REQUIRED';end if;
 if a.runtime_control not in('PAUSE_NEW_ENTRIES','STOP_AFTER_FLAT','MANAGE_ONLY') then raise exception 'HYRO_PAUSE_BEFORE_CONFIGURATION';end if;
 if a.policy_overrides ? 'owner_crypto_personal_trial' or a.policy_overrides ? 'owner_forex_phase3_trial' then raise exception 'REMOVE_PRIVATE_TRIAL_FIRST';end if;
 if public.hyro_instant_rules_valid(p_rules) is distinct from true or jsonb_typeof(p_rules->'strategy_lineup') is distinct from 'array' or jsonb_array_length(p_rules->'strategy_lineup') not between 1 and 7
  or (select count(distinct x) from jsonb_array_elements_text(p_rules->'strategy_lineup') x)<>jsonb_array_length(p_rules->'strategy_lineup')
  or exists(select 1 from jsonb_array_elements_text(p_rules->'strategy_lineup') x where x not in('C1_FVG','C2_DONCHIAN','C6_EMA20_50_PULLBACK','crypto.custom-instant-range-reclaim-v1','crypto.custom-instant-trend-retest-v1','crypto.custom-instant-reversal-v2','crypto.custom-instant-retest-v2')) then raise exception 'HYRO_SOURCE_PROGRAM_STRATEGIES_REQUIRED';end if;
 select * into proof from execution_account_runtime_proof where customer_id=a.customer_id and provider=a.provider and account_id=a.account_id
  and execution_instance_id=a.execution_instance_id and credential_ref=a.credential_ref and environment='demo' and monitor_status='healthy'
  and observed_at between clock_timestamp()-interval '90 seconds' and clock_timestamp() order by observed_at desc limit 1;
 if not found or proof.account_state#>>'{bybit_snapshot,schema}' is distinct from 'bybit-signed-account-snapshot/v1' or proof.account_state->>'flat_verified' is distinct from 'true'
  or proof.account_state->'positions' is distinct from '[]'::jsonb or proof.account_state->'open_orders' is distinct from '[]'::jsonb then raise exception 'HYRO_FRESH_SIGNED_FLAT_ACCOUNT_REQUIRED';end if;
 if exists(select 1 from cell47_account_intents where execution_account_id=a.id and state in('CLAIMED','DISPATCHED','PLACED','UNCERTAIN')) then raise exception 'HYRO_UNRESOLVED_EXECUTION';end if;
 initial:=(p_binding->>'initial_balance')::numeric;issued:=(p_binding->>'issued_at')::timestamptz;
 if initial is null or initial<=0 or initial::text in('NaN','Infinity','-Infinity') or issued is null or issued>proof.observed_at or p_binding->>'currency' is distinct from 'USDT'
  or nullif(btrim(p_binding->>'contract_reference'),'') is null or jsonb_typeof(p_binding->'contract_verified') is distinct from 'boolean'
  or jsonb_typeof(p_binding->'automation_permission_verified') is distinct from 'boolean'
  or (p_binding->>'automation_permission_verified')::boolean and nullif(btrim(p_binding->>'automation_permission_reference'),'') is null then raise exception 'HYRO_ACTUAL_ACCOUNT_CONTRACT_REQUIRED';end if;
 if p_binding ? 'provider_account_identity' and p_binding->>'provider_account_identity' is distinct from a.provider_account_identity then raise exception 'HYRO_PROVIDER_ACCOUNT_IDENTITY_MISMATCH';end if;
 select * into b from hyro_instant_bindings where execution_account_id=a.id;
 if found and (b.customer_id<>a.customer_id or b.provider_account_identity<>a.provider_account_identity or b.initial_balance<>initial or b.issued_at<>issued or b.contract_reference<>p_binding->>'contract_reference') then raise exception 'HYRO_ISSUANCE_IMMUTABLE_NEW_ACCOUNT_REQUIRED';end if;
 revision:=coalesce(b.profile_revision,gen_random_uuid());
 insert into hyro_instant_bindings(execution_account_id,customer_id,profile_revision,provider_account_identity,initial_balance,currency,issued_at,contract_reference,contract_verified,automation_permission_reference,automation_permission_verified,profit_split,verified_by)
 values(a.id,a.customer_id,revision,a.provider_account_identity,initial,'USDT',issued,p_binding->>'contract_reference',(p_binding->>'contract_verified')::boolean,coalesce(p_binding->>'automation_permission_reference',''),(p_binding->>'automation_permission_verified')::boolean,coalesce((p_binding->>'profit_split')::numeric,.8),p_actor)
 on conflict(execution_account_id) do update set contract_verified=excluded.contract_verified,automation_permission_reference=excluded.automation_permission_reference,automation_permission_verified=excluded.automation_permission_verified,profit_split=excluded.profit_split,verified_by=excluded.verified_by,verified_at=clock_timestamp();
 approved:=p_rules||jsonb_build_object('initial_balance',initial,'customer_id',a.customer_id,'execution_account_id',a.id,'policy_version',a.policy_version,'profile_revision',revision,'approved_by',p_actor,'approved_at',coalesce(a.policy_overrides#>>'{approved_prop_rules,approved_at}',clock_timestamp()::text));
 update connected_execution_accounts set execution_enabled=false,runtime_control='PAUSE_NEW_ENTRIES',policy_overrides=policy_overrides||jsonb_build_object('approved_prop_rules',approved),updated_at=clock_timestamp() where id=a.id;
 insert into hyro_instant_cycles(execution_account_id,customer_id,profile_revision,cycle_number,baseline_balance,opened_at) values(a.id,a.customer_id,revision,1,initial,issued) on conflict do nothing;
 update cell47_account_intents set state='EXPIRED',reason='HYRO_PROGRAM_SELECTION',updated_at=clock_timestamp() where execution_account_id=a.id and state='PENDING';
 insert into phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata) values(a.customer_id,a.id,p_actor,'HYRO_INSTANT_CONFIGURED',jsonb_build_object('program','HYRO_INSTANT','profile_revision',revision,'contract_verified',p_binding->'contract_verified','automation_permission_verified',p_binding->'automation_permission_verified','execution_started',false));
 perform public.record_hyro_instant_snapshot(a.id,proof.observed_at);
 return jsonb_build_object('profile',approved,'execution_enabled',false,'state','SAVED');
end$$;

create function public.record_hyro_instant_snapshot(p_account uuid,p_observed_at timestamptz) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare a connected_execution_accounts;b hyro_instant_bindings;p execution_account_runtime_proof;raw jsonb;w jsonb;c jsonb;v jsonb;balance_value numeric;equity_value numeric;margin_value numeric;notional numeric:=0;stop_risk numeric:=0;n int:=0;orders int:=0;qty numeric;mark numeric;stop numeric;side numeric;result hyro_instant_observations;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account;select * into b from hyro_instant_bindings where execution_account_id=a.id and customer_id=a.customer_id and revoked_at is null;
 if b.execution_account_id is null or a.provider<>'bybit' or a.environment<>'demo' or a.policy_overrides#>>'{approved_prop_rules,profile_revision}'<>b.profile_revision::text or public.hyro_instant_rules_valid(a.policy_overrides->'approved_prop_rules') is distinct from true then raise exception 'HYRO_BOUND_PROGRAM_REQUIRED';end if;
 select * into p from execution_account_runtime_proof where customer_id=a.customer_id and provider=a.provider and account_id=a.account_id and execution_instance_id=a.execution_instance_id and credential_ref=a.credential_ref and environment='demo' and monitor_status='healthy' and observed_at=p_observed_at;
 if not found or p_observed_at not between clock_timestamp()-interval '90 seconds' and clock_timestamp() then raise exception 'HYRO_CURRENT_SIGNED_PROOF_REQUIRED';end if;
 raw:=p.account_state->'bybit_snapshot';w:=raw#>'{wallet,list,0}';
 if raw->>'schema' is distinct from 'bybit-signed-account-snapshot/v1' or (raw->>'observed_at')::timestamptz is distinct from p.observed_at or w->>'accountType' is distinct from 'UNIFIED'
  or jsonb_typeof(w->'coin') is distinct from 'array' or jsonb_typeof(raw->'positions') is distinct from 'array' or jsonb_typeof(raw->'orders') is distinct from 'array' then raise exception 'HYRO_COMPLETE_SIGNED_SNAPSHOT_REQUIRED';end if;
 for c in select * from jsonb_array_elements(w->'coin') loop
  if c->>'coin'='USDT' then v:=c;
  elsif coalesce((c->>'equity')::numeric,0)<>0 or coalesce((c->>'walletBalance')::numeric,0)<>0 or coalesce((c->>'borrowAmount')::numeric,0)<>0 then raise exception 'HYRO_SINGLE_USDT_ACCOUNT_REQUIRED';end if;
 end loop;
 if v is null or (v->>'borrowAmount')::numeric is distinct from 0::numeric or (v->>'spotBorrow')::numeric is distinct from 0::numeric or (v->>'bonus')::numeric is distinct from 0::numeric or (v->>'locked')::numeric is distinct from 0::numeric then raise exception 'HYRO_UNENCUMBERED_USDT_ACCOUNT_REQUIRED';end if;
 balance_value:=(v->>'walletBalance')::numeric;equity_value:=(v->>'equity')::numeric;margin_value:=(v->>'totalPositionIM')::numeric+(v->>'totalOrderIM')::numeric;
 if balance_value is null or equity_value is null or margin_value is null or least(balance_value,equity_value)<=0 or margin_value<0 or balance_value::text in('NaN','Infinity','-Infinity') or equity_value::text in('NaN','Infinity','-Infinity') or margin_value::text in('NaN','Infinity','-Infinity') then raise exception 'HYRO_FINANCIAL_SNAPSHOT_REQUIRED';end if;
 for c in select * from jsonb_array_elements(raw->'positions') loop
  qty:=(c->>'size')::numeric;if qty is null or qty<0 or qty::text in('NaN','Infinity','-Infinity') then raise exception 'HYRO_POSITION_SIZE_REQUIRED';end if;if qty=0 then continue;end if;
  if coalesce(c->>'symbol','') not like '%USDT' or coalesce(c->>'side','') not in('Buy','Sell') or (c->>'positionIdx')::integer is distinct from 0 then raise exception 'HYRO_LINEAR_ONE_WAY_POSITION_REQUIRED';end if;
  mark:=(c->>'markPrice')::numeric;stop:=nullif(c->>'stopLoss','')::numeric;side:=case when c->>'side'='Buy' then 1 else -1 end;
  if mark is null or mark<=0 or mark::text in('NaN','Infinity','-Infinity') then raise exception 'HYRO_MARK_PRICE_REQUIRED';end if;
  notional:=notional+abs(qty*mark);n:=n+1;
  if stop is null or stop<=0 or side*(mark-stop)<0 then stop_risk:=null;else stop_risk:=stop_risk+qty*(greatest(0,side*(mark-stop))+.0006*(mark+stop)+.0005*stop);end if;
 end loop;
 select count(*) into orders from jsonb_array_elements(raw->'orders') x where coalesce(x->>'orderStatus','') not in('Filled','Cancelled','Rejected','Deactivated');
 insert into hyro_instant_observations(execution_account_id,customer_id,profile_revision,execution_instance_id,credential_ref,observed_at,raw,balance,equity,initial_margin,gross_notional,open_stop_risk_cash,open_positions,open_orders,usd_per_usdt)
 values(a.id,a.customer_id,b.profile_revision,a.execution_instance_id,a.credential_ref,p.observed_at,raw,balance_value,equity_value,margin_value,notional,stop_risk,n,orders,(v->>'usdValue')::numeric/equity_value) on conflict do nothing;
 select * into result from hyro_instant_observations where execution_account_id=a.id and profile_revision=b.profile_revision and observed_at=p.observed_at;
 if result.raw is distinct from raw then raise exception 'HYRO_SNAPSHOT_CONTENT_CONFLICT';end if;
 return jsonb_build_object('id',result.id,'observed_at',result.observed_at);
end$$;

create function public.hyro_instant_history_cursor(p_account uuid) returns jsonb language sql security invoker set search_path=public,pg_temp as $$
 select jsonb_build_object('issued_at',b.issued_at,'history_until',p.history_until) from hyro_instant_bindings b left join hyro_instant_history_progress p on p.execution_account_id=b.execution_account_id and p.profile_revision=b.profile_revision where b.execution_account_id=p_account and b.revoked_at is null and auth.role()='service_role';
$$;
create function public.record_hyro_instant_history(p_account uuid,p_revision uuid,p_from timestamptz,p_to timestamptz,p_transactions jsonb,p_executions jsonb,p_closed jsonb) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare b hyro_instant_bindings;progress hyro_instant_history_progress;rows jsonb;r jsonb;entry_kind text;key text;at timestamptz;old jsonb;hash text;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into b from hyro_instant_bindings where execution_account_id=p_account and profile_revision=p_revision and revoked_at is null for update;
 if not found or p_from is null or p_to is null or p_from<b.issued_at or p_to<p_from or p_to-p_from>=interval '7 days' or p_to>clock_timestamp() then raise exception 'HYRO_SIGNED_HISTORY_WINDOW_REQUIRED';end if;
 select * into progress from hyro_instant_history_progress where execution_account_id=p_account;
 if progress.execution_account_id is null and p_from<>b.issued_at or progress.execution_account_id is not null and (progress.profile_revision<>p_revision or p_from>progress.history_until+interval '1 millisecond') then raise exception 'HYRO_HISTORY_GAP';end if;
 foreach entry_kind in array array['TRANSACTION','EXECUTION','CLOSED_PNL'] loop
  rows:=case entry_kind when 'TRANSACTION' then p_transactions when 'EXECUTION' then p_executions else p_closed end;
  if jsonb_typeof(rows) is distinct from 'array' or jsonb_array_length(rows)>1000 then raise exception 'HYRO_COMPLETE_PAGINATED_HISTORY_REQUIRED';end if;
  for r in select * from jsonb_array_elements(rows) loop
   key:=case entry_kind when 'TRANSACTION' then r->>'id' when 'EXECUTION' then r->>'execId' else r->>'orderId' end;
   at:=to_timestamp((case entry_kind when 'TRANSACTION' then r->>'transactionTime' when 'EXECUTION' then r->>'execTime' else r->>'updatedTime' end)::numeric/1000);
   if nullif(key,'') is null or at is null or at<p_from or at>p_to or entry_kind='TRANSACTION' and r->>'currency' is distinct from 'USDT' or entry_kind<>'TRANSACTION' and coalesce(r->>'symbol','') not like '%USDT' then raise exception 'HYRO_NATIVE_HISTORY_SCOPE_REQUIRED';end if;
   if entry_kind='TRANSACTION' and (exists(select 1 from unnest(array['change','cashBalance','cashFlow']) f where nullif(r->>f,'') is null or (r->>f)::numeric::text in('NaN','Infinity','-Infinity'))
    or nullif(r->>'type','') is null or r->>'fee' is null or (r->>'fee'='' and r->>'type' not in('TRANSFER_IN','TRANSFER_OUT')) or coalesce(nullif(r->>'fee',''),'0')::numeric::text in('NaN','Infinity','-Infinity')
    or r->>'funding' is null or (r->>'funding'='' and r->>'type' not in('TRADE','TRANSFER_IN','TRANSFER_OUT'))
    or coalesce(nullif(r->>'funding',''),'0')::numeric::text in('NaN','Infinity','-Infinity')
    or abs((r->>'change')::numeric-((r->>'cashFlow')::numeric+coalesce(nullif(r->>'funding',''),'0')::numeric-coalesce(nullif(r->>'fee',''),'0')::numeric))>.0000001) then raise exception 'HYRO_SIGNED_TRANSACTION_ACCOUNTING_REQUIRED';end if;
   select payload into old from hyro_instant_history_rows where execution_account_id=p_account and profile_revision=p_revision and hyro_instant_history_rows.kind=entry_kind and provider_id=key and event_at=at;
   if found and old is distinct from r then raise exception 'HYRO_HISTORY_CONTENT_CONFLICT';end if;
   insert into hyro_instant_history_rows(execution_account_id,profile_revision,kind,provider_id,event_at,payload) values(p_account,p_revision,entry_kind,key,at,r) on conflict do nothing;
  end loop;
 end loop;
 hash:=encode(sha256(convert_to(jsonb_build_array(p_transactions,p_executions,p_closed)::text,'UTF8')),'hex');
 insert into hyro_instant_history_windows(execution_account_id,profile_revision,from_at,to_at,content_hash) values(p_account,p_revision,p_from,p_to,hash) on conflict do nothing;
 insert into hyro_instant_history_progress values(p_account,p_revision,b.issued_at,p_to) on conflict(execution_account_id) do update set history_until=greatest(hyro_instant_history_progress.history_until,excluded.history_until);
 return jsonb_build_object('history_until',p_to);
end$$;

-- Only the service collector can assemble these facts. The current profile,
-- credential/instance, immutable snapshot and complete history are rechecked at
-- every review and again at entry; a UI never supplies a financial review JSON.
create function public.load_hyro_instant_review_input(p_account uuid,p_revision uuid) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare a connected_execution_accounts;b hyro_instant_bindings;s hyro_instant_observations;c hyro_instant_cycles;h hyro_instant_history_progress;d hyro_instant_day_equity;
 evidence jsonb;positions jsonb:='[]';open_symbols jsonb:='[]';history_hash text;complete boolean;native_row record;settlement jsonb;receipt jsonb;provider_row jsonb;
 day_start timestamptz;day_equity numeric;daily_change numeric;initial_credit numeric:=0;ledger_change numeric;last_cash numeric;history_flat boolean;fingerprint text;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account;
 select * into b from hyro_instant_bindings where execution_account_id=a.id and customer_id=a.customer_id and profile_revision=p_revision and revoked_at is null;
 if b.execution_account_id is null or a.provider is distinct from 'bybit' or a.environment is distinct from 'demo'
  or a.provider_account_identity is distinct from b.provider_account_identity or a.policy_overrides#>>'{approved_prop_rules,profile_revision}' is distinct from p_revision::text
  or a.policy_overrides#>>'{approved_prop_rules,policy_version}' is distinct from a.policy_version
  or public.hyro_instant_rules_valid(a.policy_overrides->'approved_prop_rules') is distinct from true then raise exception 'HYRO_BOUND_PROGRAM_REQUIRED';end if;
 select * into s from hyro_instant_observations where execution_account_id=a.id and customer_id=a.customer_id and profile_revision=p_revision and execution_instance_id=a.execution_instance_id and credential_ref=a.credential_ref order by observed_at desc limit 1;
 select * into c from hyro_instant_cycles where execution_account_id=a.id and customer_id=a.customer_id and profile_revision=p_revision and state<>'RESET' order by cycle_number desc limit 1;
 if s.id is null or c.id is null then raise exception 'HYRO_SIGNED_SNAPSHOT_AND_CYCLE_REQUIRED';end if;
 select * into h from hyro_instant_history_progress where execution_account_id=a.id and profile_revision=p_revision;
 complete:=coalesce(h.history_from=b.issued_at and h.history_until>=s.observed_at,false);
 -- Retain the complete signed history fingerprint, including foreign or
 -- unmatched events. Reconciliation never discards them to improve a result.
 select encode(sha256(convert_to(coalesce(string_agg(kind||':'||provider_id||':'||event_at::text||':'||payload::text,'|' order by kind,provider_id,event_at),''),'UTF8')),'hex') into history_hash
  from hyro_instant_history_rows where execution_account_id=a.id and profile_revision=p_revision and event_at<=s.observed_at;
 for native_row in select * from cell47_account_intents where execution_account_id=a.id and customer_id=a.customer_id and state='CLOSED'
  and (venue_execution#>>'{settlement,closed_at}')::timestamptz>=b.issued_at order by boundary,id loop
  settlement:=native_row.venue_execution->'settlement';
  if settlement->>'source' is distinct from 'BYBIT_CLOSED_PNL' or settlement->>'accounting_complete' is distinct from 'true'
   or settlement->>'fully_closed' is distinct from 'true' or settlement->>'currency' is distinct from 'USDT'
   or settlement->>'accounting_schema' is distinct from 'bybit-closed-position/v1' or jsonb_typeof(settlement->'ids') is distinct from 'array'
   or jsonb_typeof(settlement->'provider_rows') is distinct from 'array' or jsonb_array_length(settlement->'ids')=0
   or (settlement->>'closed_at')::timestamptz>s.observed_at then complete:=false;continue;end if;
  -- The immutable provider row for each partial close must agree with the
  -- aggregate receipt. One opening position produces one lifetime warning.
  for receipt in select * from jsonb_array_elements(settlement->'provider_rows') loop
   select payload into provider_row from hyro_instant_history_rows where execution_account_id=a.id and profile_revision=p_revision and kind='CLOSED_PNL'
    and provider_id=receipt->>'id' and event_at=(receipt->>'updated_at')::timestamptz and event_at<=s.observed_at;
   if not found or provider_row->>'symbol' is distinct from native_row.signal->>'symbol'
    or (provider_row->>'closedSize')::numeric is distinct from (receipt->>'closed_size')::numeric
    or (provider_row->>'cumEntryValue')::numeric is distinct from (receipt->>'entry_value')::numeric
    or (provider_row->>'cumExitValue')::numeric is distinct from (receipt->>'exit_value')::numeric
    or (provider_row->>'openFee')::numeric is distinct from (receipt->>'open_fee')::numeric
    or (provider_row->>'closeFee')::numeric is distinct from (receipt->>'close_fee')::numeric
    or (provider_row->>'closedPnl')::numeric is distinct from (receipt->>'net_pnl')::numeric then complete:=false;end if;
  end loop;
  if not exists(select 1 from hyro_instant_history_rows x where x.execution_account_id=a.id and x.profile_revision=p_revision and x.kind='EXECUTION'
   and x.payload->>'orderId'=settlement->>'entry_order_id' and x.event_at between (settlement->>'opened_at')::timestamptz and (settlement->>'closed_at')::timestamptz) then complete:=false;end if;
  positions:=positions||jsonb_build_array(jsonb_build_object('position_key',settlement->>'position_key','entry_order_id',settlement->>'entry_order_id','ids',settlement->'ids',
   'opened_at',settlement->>'opened_at','closed_at',settlement->>'closed_at','entry_notional',(settlement->>'entry_notional')::numeric,
   'gross_pnl',(settlement->>'gross_pnl')::numeric,'open_fee',(settlement->>'open_fee')::numeric,'close_fee',(settlement->>'close_fee')::numeric,'net_pnl',(settlement->>'net_pnl')::numeric));
 end loop;
 -- Bybit Funding executions have their own settlement identity rather than an
 -- entry/exit order. Match both signed feeds and retain the cash effect. Bybit
 -- documents transaction funding as the opposite sign of execution execFee:
 -- https://bybit-exchange.github.io/docs/v5/account/transaction-log
 if exists(select 1 from hyro_instant_history_rows x where x.execution_account_id=a.id and x.profile_revision=p_revision and x.event_at<=s.observed_at
  and x.kind='EXECUTION' and x.payload->>'execType'='Funding' and (not exists(
   select 1 from hyro_instant_history_rows t where t.execution_account_id=a.id and t.profile_revision=p_revision and t.kind='TRANSACTION'
    and t.event_at=x.event_at and t.payload->>'type'='SETTLEMENT' and t.payload->>'tradeId'=x.provider_id
    and t.payload->>'symbol'=x.payload->>'symbol' and (t.payload->>'cashFlow')::numeric=0 and (t.payload->>'fee')::numeric=0
    and abs((t.payload->>'funding')::numeric+(x.payload->>'execFee')::numeric)<=.0000001)
   or not exists(select 1 from cell47_account_intents i where i.execution_account_id=a.id and i.customer_id=a.customer_id and i.signal->>'symbol'=x.payload->>'symbol'
    and (i.state='CLOSED' and x.event_at between (i.venue_execution#>>'{settlement,opened_at}')::timestamptz and (i.venue_execution#>>'{settlement,closed_at}')::timestamptz
     or i.state in('PLACED','DISPATCHED','UNCERTAIN') and exists(select 1 from hyro_instant_history_rows opened where opened.execution_account_id=a.id and opened.profile_revision=p_revision
      and opened.kind='EXECUTION' and coalesce(opened.payload->>'execType','')<>'Funding' and opened.event_at<=x.event_at
      and opened.payload->>'orderId'=i.venue_execution#>>'{entryProof,orderId}')))))
  or exists(select 1 from hyro_instant_history_rows t where t.execution_account_id=a.id and t.profile_revision=p_revision and t.event_at<=s.observed_at
   and t.kind='TRANSACTION' and t.payload->>'type'='SETTLEMENT' and not exists(select 1 from hyro_instant_history_rows x where x.execution_account_id=a.id and x.profile_revision=p_revision
    and x.kind='EXECUTION' and x.payload->>'execType'='Funding' and x.provider_id=t.payload->>'tradeId' and x.event_at=t.event_at
    and x.payload->>'symbol'=t.payload->>'symbol' and (t.payload->>'cashFlow')::numeric=0 and (t.payload->>'fee')::numeric=0
    and abs((t.payload->>'funding')::numeric+(x.payload->>'execFee')::numeric)<=.0000001)) then complete:=false;end if;
 if exists(select 1 from hyro_instant_history_rows x where x.execution_account_id=a.id and x.profile_revision=p_revision and x.event_at<=s.observed_at
  and (x.kind='CLOSED_PNL' or x.kind='EXECUTION' and coalesce(x.payload->>'execType','')<>'Funding' or x.kind='TRANSACTION' and x.payload->>'type'='TRADE') and not exists(
   select 1 from cell47_account_intents i where i.execution_account_id=a.id and i.customer_id=a.customer_id and i.signal->>'symbol'=x.payload->>'symbol'
    and (x.payload->>'orderId'=i.venue_execution#>>'{settlement,entry_order_id}' or i.venue_execution#>'{settlement,ids}' ? (x.payload->>'orderId')
     or x.payload->>'orderLinkId' in('c47e'||replace(i.id::text,'-',''),'c47p'||replace(i.id::text,'-',''),'c47x'||replace(i.id::text,'-',''))
     or x.payload->>'orderId'=i.venue_execution#>>'{entryProof,orderId}')))
  then complete:=false;end if;
 -- Reject unknown exposure and missing settled positions rather than silently
 -- treating manually imported trades as zero risk or zero warning history.
 if exists(select 1 from jsonb_array_elements(s.raw->'positions') p where (p->>'size')::numeric>0 and not exists(
  select 1 from cell47_account_intents i where i.execution_account_id=a.id and i.customer_id=a.customer_id and i.signal->>'symbol'=p->>'symbol' and i.state in('PLACED','DISPATCHED','UNCERTAIN')))
  or exists(select 1 from cell47_account_intents i where i.execution_account_id=a.id and i.customer_id=a.customer_id and i.state in('PLACED','DISPATCHED','UNCERTAIN')
   and not exists(select 1 from jsonb_array_elements(s.raw->'positions') p where (p->>'size')::numeric>0 and p->>'symbol'=i.signal->>'symbol')) then complete:=false;end if;
 -- Explicit initial capital is the only automatic inbound flow. Subsequent
 -- deposits, credits and unreconciled withdrawals cannot become trading P&L.
 select coalesce(sum((payload->>'change')::numeric),0) into initial_credit from hyro_instant_history_rows x where execution_account_id=a.id and profile_revision=p_revision and kind='TRANSACTION'
  and event_at between b.issued_at and b.issued_at+interval '1 second' and event_at<=s.observed_at and payload->>'type'='TRANSFER_IN'
  and (payload->>'change')::numeric=b.initial_balance and (payload->>'cashBalance')::numeric=b.initial_balance;
 if initial_credit not in(0,b.initial_balance) then complete:=false;end if;
 if exists(select 1 from hyro_instant_history_rows x where x.execution_account_id=a.id and x.profile_revision=p_revision and x.kind='TRANSACTION' and x.event_at<=s.observed_at
  and x.payload->>'type' not in('TRADE','SETTLEMENT')
  and not(x.event_at between b.issued_at and b.issued_at+interval '1 second' and x.payload->>'type'='TRANSFER_IN' and (x.payload->>'change')::numeric=b.initial_balance and (x.payload->>'cashBalance')::numeric=b.initial_balance)
  and not exists(select 1 from hyro_instant_cycles prior where prior.execution_account_id=a.id and prior.profile_revision=p_revision and prior.state='RESET' and prior.withdrawal_reconciliation->'transaction_ids' ? x.provider_id)) then complete:=false;end if;
 select coalesce(sum((payload->>'change')::numeric),0) into ledger_change from hyro_instant_history_rows where execution_account_id=a.id and profile_revision=p_revision and kind='TRANSACTION' and event_at<=s.observed_at;
 if abs(s.balance-(b.initial_balance-initial_credit+ledger_change))>.0000001 then complete:=false;end if;
 select (payload->>'cashBalance')::numeric into last_cash from hyro_instant_history_rows where execution_account_id=a.id and profile_revision=p_revision and kind='TRANSACTION' and event_at<=s.observed_at order by event_at desc,provider_id desc limit 1;
 if last_cash is not null and abs(last_cash-s.balance)>.0000001 then complete:=false;end if;
 day_start:=date_trunc('day',s.observed_at at time zone 'UTC') at time zone 'UTC';
 select * into d from hyro_instant_day_equity where execution_account_id=a.id and profile_revision=p_revision and cycle_id=c.id and provider_day=(s.observed_at at time zone 'UTC')::date;
 if d.execution_account_id is null and complete and b.issued_at<=day_start and c.opened_at<=day_start then
  history_flat:=not exists(select 1 from jsonb_array_elements(positions) p where (p->>'opened_at')::timestamptz<day_start and (p->>'closed_at')::timestamptz>=day_start)
   and not exists(select 1 from cell47_account_intents i where i.execution_account_id=a.id and i.customer_id=a.customer_id and i.state in('CLAIMED','PLACED','DISPATCHED','UNCERTAIN') and i.boundary<day_start);
  if history_flat then
   select coalesce(sum((payload->>'change')::numeric),0) into daily_change from hyro_instant_history_rows where execution_account_id=a.id and profile_revision=p_revision and kind='TRANSACTION' and event_at between day_start and s.observed_at;
   day_equity:=s.balance-daily_change;
   if day_equity>0 then
    insert into hyro_instant_day_equity(execution_account_id,profile_revision,cycle_id,provider_day,equity,reference,source)
     values(a.id,p_revision,c.id,(s.observed_at at time zone 'UTC')::date,day_equity,'SIGNED_FLAT_UTC_LEDGER:'||s.id||':'||history_hash,'SIGNED_FLAT_UTC_LEDGER') on conflict do nothing;
    select * into d from hyro_instant_day_equity where execution_account_id=a.id and profile_revision=p_revision and cycle_id=c.id and provider_day=(s.observed_at at time zone 'UTC')::date;
   end if;
  end if;
 end if;
 select coalesce(jsonb_agg(p->>'symbol' order by p->>'symbol'),'[]') into open_symbols from jsonb_array_elements(s.raw->'positions') p where (p->>'size')::numeric>0;
 evidence:=jsonb_build_object('binding',jsonb_build_object('execution_account_id',a.id,'customer_id',a.customer_id,'provider_account_identity',b.provider_account_identity,
  'program_id','HYRO_INSTANT','program_version','2026-12-12','initial_balance',b.initial_balance,'currency',b.currency,'issued_at',b.issued_at,'contract_reference',b.contract_reference,'contract_verified',b.contract_verified,
  'automation_permission_reference',b.automation_permission_reference,'automation_permission_verified',b.automation_permission_verified,'verified_at',b.verified_at,'revoked_at',b.revoked_at),
  'execution_account_id',a.id,'customer_id',a.customer_id,'provider_account_identity',a.provider_account_identity,'cycle_id',c.id,'cycle_number',c.cycle_number,'cycle_baseline_balance',c.baseline_balance,
  'prior_payout_confirmed',c.prior_payout_confirmed,'withdrawal_reconciled',c.withdrawal_reconciled,'snapshot_id',s.id,'observed_at',s.observed_at,'currency','USDT','balance',s.balance,'equity',s.equity,
  'provider_day',(s.observed_at at time zone 'UTC')::date,'day_start_equity',d.equity,'day_start_equity_verified',d.execution_account_id is not null,'day_start_equity_reference',d.reference,
  'gross_notional',s.gross_notional,'initial_margin',s.initial_margin,'open_positions',s.open_positions,'open_orders',s.open_orders,'open_stop_risk_cash',s.open_stop_risk_cash,
  'history_complete',complete,'history_from',h.history_from,'closed_positions',positions,'lifetime_position_loss_warning_count',c.position_loss_warning_count,
  'lifetime_margin_warning_count',c.margin_warning_count,'lifetime_notional_warning_count',c.notional_warning_count,'margin_breach_latched',c.margin_breach_latched,'notional_breach_latched',c.notional_breach_latched,
  'provider_breach',c.provider_breach,'objective_locked',c.objective_locked,'profit_split',b.profit_split,'reward_usd_per_usdt',s.usd_per_usdt,
  'reward_conversion_verified',s.usd_per_usdt>0 and s.usd_per_usdt::text not in('NaN','Infinity','-Infinity'),'reward_conversion_observed_at',s.observed_at,'payout_confirmation',c.reward_confirmation);
 fingerprint:=encode(sha256(convert_to(jsonb_build_object('evidence',evidence,'history_hash',history_hash,'history_until',h.history_until,'approved_rules',a.policy_overrides->'approved_prop_rules','snapshot',s.raw)::text,'UTF8')),'hex');
 return jsonb_build_object('evidence',evidence||jsonb_build_object('now',clock_timestamp()),'evidence_hash',fingerprint,'open_symbols',open_symbols);
end$$;

create function public.record_hyro_instant_review(p_account uuid,p_revision uuid,p_snapshot uuid,p_evidence_hash text,p_review jsonb) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare c hyro_instant_cycles;input jsonb;e jsonb;r jsonb;state_value text;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 perform 1 from connected_execution_accounts where id=p_account for update;
 select * into c from hyro_instant_cycles where execution_account_id=p_account and profile_revision=p_revision and state<>'RESET' order by cycle_number desc limit 1 for update;
 input:=public.load_hyro_instant_review_input(p_account,p_revision);e:=input->'evidence';
 if c.id is null or input->>'evidence_hash' is distinct from p_evidence_hash or e->>'snapshot_id' is distinct from p_snapshot::text then raise exception 'HYRO_REVIEW_EVIDENCE_CHANGED';end if;
 if jsonb_typeof(p_review) is distinct from 'object' or coalesce(p_review->>'state','') not in('ACTIVE','EVIDENCE_REQUIRED','RISK_LOCK','PROVIDER_BREACH','CLOSING','OBJECTIVE_REVIEW','PAYOUT_WAIT','PAYOUT_READY')
  or exists(select 1 from unnest(array['entryAllowed','shouldFlatten','internalTargetReached','providerNumericConditionsMet','providerRewardConfirmed','marginBreachLatched','notionalBreachLatched']) f where jsonb_typeof(p_review->f) is distinct from 'boolean')
  or exists(select 1 from unnest(array['positionLossWarningCount','marginWarningCount','notionalWarningCount','maximumRiskFraction','remainingNotional','remainingMargin']) f where jsonb_typeof(p_review->f) is distinct from 'number' or (p_review->>f)::numeric<0 or (p_review->>f)::numeric::text in('NaN','Infinity','-Infinity'))
  or (p_review->>'maximumRiskFraction')::numeric>.0035 then raise exception 'HYRO_NUMERIC_REVIEW_REQUIRED';end if;
 r:=p_review||jsonb_build_object('positionLossWarningCount',greatest(c.position_loss_warning_count,(p_review->>'positionLossWarningCount')::int),
  'marginWarningCount',greatest(c.margin_warning_count,(p_review->>'marginWarningCount')::int),'notionalWarningCount',greatest(c.notional_warning_count,(p_review->>'notionalWarningCount')::int));
 state_value:=p_review->>'state';
 if c.provider_breach then state_value:='PROVIDER_BREACH';
 elsif c.objective_locked and state_value='ACTIVE' then state_value:='OBJECTIVE_REVIEW';end if;
 if state_value='PROVIDER_BREACH' or (c.objective_locked and (e->>'open_positions')::int+(e->>'open_orders')::int>0) then
  r:=r||jsonb_build_object('entryAllowed',false,'shouldFlatten',(e->>'open_positions')::int+(e->>'open_orders')::int>0,'maximumRiskFraction',0);
  if state_value<>'PROVIDER_BREACH' then state_value:='CLOSING';end if;
 end if;
 if state_value<>'ACTIVE' then r:=r||jsonb_build_object('entryAllowed',false,'maximumRiskFraction',0);end if;
 if r->>'entryAllowed'='true' and (e->>'history_complete' is distinct from 'true' or e->>'day_start_equity_verified' is distinct from 'true'
  or e#>>'{binding,contract_verified}' is distinct from 'true' or e#>>'{binding,automation_permission_verified}' is distinct from 'true'
  or (e->>'observed_at')::timestamptz not between clock_timestamp()-interval '90 seconds' and clock_timestamp()
  or (e->>'open_orders')::int<>0 or (e->>'open_stop_risk_cash')::numeric is null) then raise exception 'HYRO_REVIEW_ENTRY_EVIDENCE_REQUIRED';end if;
 r:=r||jsonb_build_object('state',state_value);
 update hyro_instant_cycles set state=state_value,last_snapshot_id=p_snapshot,last_observed_at=(e->>'observed_at')::timestamptz,review=r,
  position_loss_warning_count=(r->>'positionLossWarningCount')::int,margin_warning_count=(r->>'marginWarningCount')::int,notional_warning_count=(r->>'notionalWarningCount')::int,
  margin_breach_latched=case when state_value='EVIDENCE_REQUIRED' then margin_breach_latched else (r->>'marginBreachLatched')::boolean end,
  notional_breach_latched=case when state_value='EVIDENCE_REQUIRED' then notional_breach_latched else (r->>'notionalBreachLatched')::boolean end,
  provider_breach=provider_breach or state_value='PROVIDER_BREACH',objective_locked=objective_locked or (r->>'internalTargetReached')::boolean where id=c.id;
 -- The stored fingerprint includes the newly persisted lifetime latches so an
 -- unchanged snapshot can be reviewed again without incrementing a warning.
 input:=public.load_hyro_instant_review_input(p_account,p_revision);
 update hyro_instant_cycles set evidence_hash=input->>'evidence_hash' where id=c.id;
 if state_value in('RISK_LOCK','PROVIDER_BREACH','CLOSING','OBJECTIVE_REVIEW','PAYOUT_WAIT','PAYOUT_READY') then
  update connected_execution_accounts set runtime_control='PAUSE_NEW_ENTRIES',updated_at=clock_timestamp() where id=p_account and runtime_control in('START','RESUME');
 end if;
 return jsonb_build_object('id',c.id,'cycle_id',c.id,'cycle_number',c.cycle_number,'state',state_value,'review',r,'day_start_equity',e->'day_start_equity','baseline_balance',c.baseline_balance);
end$$;

create function public.record_hyro_instant_day_equity(p_actor uuid,p_account uuid,p_day date,p_equity numeric,p_reference text) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare a connected_execution_accounts;c hyro_instant_cycles;s hyro_instant_observations;d hyro_instant_day_equity;begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account for update;
 select * into c from hyro_instant_cycles where execution_account_id=a.id and profile_revision::text=a.policy_overrides#>>'{approved_prop_rules,profile_revision}' and state<>'RESET' order by cycle_number desc limit 1;
 select * into s from hyro_instant_observations where execution_account_id=a.id and profile_revision=c.profile_revision and execution_instance_id=a.execution_instance_id and credential_ref=a.credential_ref order by observed_at desc limit 1;
 if c.id is null or s.id is null or s.observed_at not between clock_timestamp()-interval '90 seconds' and clock_timestamp()
  or p_day is distinct from (s.observed_at at time zone 'UTC')::date or p_equity is null or p_equity<=0 or p_equity::text in('NaN','Infinity','-Infinity') or nullif(btrim(p_reference),'') is null then raise exception 'HYRO_VERIFIED_CURRENT_UTC_EQUITY_REQUIRED';end if;
 insert into hyro_instant_day_equity(execution_account_id,profile_revision,cycle_id,provider_day,equity,reference,source,recorded_by)
  values(a.id,c.profile_revision,c.id,p_day,p_equity,btrim(p_reference),'PROVIDER_REFERENCE_REVIEW',p_actor) on conflict do nothing;
 select * into d from hyro_instant_day_equity where execution_account_id=a.id and profile_revision=c.profile_revision and cycle_id=c.id and provider_day=p_day;
 if d.equity is distinct from p_equity then raise exception 'HYRO_DAY_EQUITY_ALREADY_RECORDED';end if;
 insert into phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata) values(a.customer_id,a.id,p_actor,'HYRO_PROVIDER_DAY_EQUITY',jsonb_build_object('cycle_id',c.id,'provider_day',p_day,'reference',p_reference));
 return jsonb_build_object('cycle_id',c.id,'provider_day',p_day,'day_start_equity',d.equity);
end$$;

create function public.confirm_hyro_instant_reward(p_actor uuid,p_account uuid,p_cycle uuid,p_reference text,p_eligible boolean) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare a connected_execution_accounts;c hyro_instant_cycles;s hyro_instant_observations;input jsonb;confirmation jsonb;begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account for update;
 select * into c from hyro_instant_cycles where id=p_cycle and execution_account_id=a.id and customer_id=a.customer_id and profile_revision::text=a.policy_overrides#>>'{approved_prop_rules,profile_revision}' and state<>'RESET' for update;
 if c.id is null or p_eligible is null or nullif(btrim(p_reference),'') is null then raise exception 'HYRO_CURRENT_PROVIDER_REVIEW_REQUIRED';end if;
 input:=public.load_hyro_instant_review_input(a.id,c.profile_revision);
 select * into s from hyro_instant_observations where id=(input#>>'{evidence,snapshot_id}')::uuid;
 if s.observed_at not between clock_timestamp()-interval '90 seconds' and clock_timestamp() or s.open_positions<>0 or s.open_orders<>0
  or exists(select 1 from cell47_account_intents where execution_account_id=a.id and state in('CLAIMED','DISPATCHED','PLACED','UNCERTAIN')) then raise exception 'HYRO_CURRENT_FLAT_ACCOUNT_REQUIRED';end if;
 if p_eligible and (input->>'evidence_hash' is distinct from c.evidence_hash or c.last_snapshot_id is distinct from s.id or c.review->>'providerNumericConditionsMet' is distinct from 'true' or not c.objective_locked or c.provider_breach) then raise exception 'HYRO_NUMERIC_REWARD_CONDITIONS_REQUIRED';end if;
 confirmation:=jsonb_build_object('execution_account_id',a.id,'cycle_id',c.id,'program_id','HYRO_INSTANT','program_version','2026-12-12','balance',s.balance,'snapshot_id',s.id,'reference',btrim(p_reference),'eligible',p_eligible,'confirmed_at',clock_timestamp(),'confirmed_by',p_actor);
 update hyro_instant_cycles set reward_confirmation=confirmation,evidence_hash=null where id=c.id;
 insert into phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata) values(a.customer_id,a.id,p_actor,'HYRO_REWARD_CONFIRMATION',confirmation||jsonb_build_object('payout_initiated',false));
 return jsonb_build_object('cycle_id',c.id,'confirmation',confirmation,'payout_initiated',false);
end$$;

create function public.reset_hyro_instant_after_withdrawal(p_actor uuid,p_account uuid,p_cycle uuid,p_reference text,p_transaction_ids text[]) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare a connected_execution_accounts;b hyro_instant_bindings;c hyro_instant_cycles;s hyro_instant_observations;h hyro_instant_history_progress;next_cycle hyro_instant_cycles;
 withdrawal numeric;expected numeric;receipt jsonb;n integer;begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account for update;
 select * into b from hyro_instant_bindings where execution_account_id=a.id and profile_revision::text=a.policy_overrides#>>'{approved_prop_rules,profile_revision}' and revoked_at is null;
 select * into c from hyro_instant_cycles where id=p_cycle and execution_account_id=a.id and customer_id=a.customer_id and profile_revision=b.profile_revision and state<>'RESET' for update;
 if c.id is null or c.provider_breach or not c.objective_locked or c.reward_confirmation->>'eligible' is distinct from 'true'
  or c.reward_confirmation->>'cycle_id' is distinct from c.id::text or nullif(btrim(p_reference),'') is null
  or coalesce(cardinality(p_transaction_ids),0) not between 1 and 50 or exists(select 1 from unnest(p_transaction_ids) x where nullif(btrim(x),'') is null)
  or (select count(distinct x) from unnest(p_transaction_ids) x)<>cardinality(p_transaction_ids) then raise exception 'HYRO_CONFIRMED_COMPLETED_PAYOUT_REQUIRED';end if;
 select * into s from hyro_instant_observations where execution_account_id=a.id and profile_revision=b.profile_revision and execution_instance_id=a.execution_instance_id and credential_ref=a.credential_ref order by observed_at desc limit 1;
 select * into h from hyro_instant_history_progress where execution_account_id=a.id and profile_revision=b.profile_revision;
 if s.id is null or s.observed_at not between clock_timestamp()-interval '90 seconds' and clock_timestamp() or s.open_positions<>0 or s.open_orders<>0 or abs(s.balance-b.initial_balance)>.0000001 or abs(s.equity-s.balance)>.0000001
  or h.history_from is distinct from b.issued_at or h.history_until<s.observed_at
  or exists(select 1 from cell47_account_intents where execution_account_id=a.id and state in('CLAIMED','DISPATCHED','PLACED','UNCERTAIN')) then raise exception 'HYRO_SIGNED_FLAT_RESET_BALANCE_REQUIRED';end if;
 if exists(select 1 from hyro_instant_cycles prior where prior.execution_account_id=a.id and prior.profile_revision=b.profile_revision and prior.state='RESET' and prior.withdrawal_reconciliation->'transaction_ids' ?| p_transaction_ids) then raise exception 'HYRO_WITHDRAWAL_ALREADY_RECONCILED';end if;
 expected:=(c.reward_confirmation->>'balance')::numeric-s.balance;
 select count(*),-coalesce(sum((payload->>'change')::numeric),0) into n,withdrawal from hyro_instant_history_rows where execution_account_id=a.id and profile_revision=b.profile_revision and kind='TRANSACTION'
  and provider_id=any(p_transaction_ids) and event_at>(c.reward_confirmation->>'confirmed_at')::timestamptz and event_at<=s.observed_at
  and payload->>'type'='TRANSFER_OUT' and (payload->>'change')::numeric<0 and (payload->>'cashFlow')::numeric=(payload->>'change')::numeric
  and coalesce(nullif(payload->>'fee',''),'0')::numeric=0 and coalesce(nullif(payload->>'funding',''),'0')::numeric=0;
 if n<>cardinality(p_transaction_ids) or expected<=0 or abs(expected-withdrawal)>.0000001 or exists(
  select 1 from hyro_instant_history_rows where execution_account_id=a.id and profile_revision=b.profile_revision and kind='TRANSACTION'
   and event_at>(c.reward_confirmation->>'confirmed_at')::timestamptz and event_at<=s.observed_at and not provider_id=any(p_transaction_ids) and (payload->>'change')::numeric<>0)
  then raise exception 'HYRO_EXACT_SIGNED_WITHDRAWAL_REQUIRED';end if;
 receipt:=jsonb_build_object('transaction_ids',to_jsonb(p_transaction_ids),'amount',withdrawal,'currency','USDT','reference',btrim(p_reference),'snapshot_id',s.id,'balance_before',c.reward_confirmation->'balance','balance_after',s.balance,'recorded_at',clock_timestamp(),'recorded_by',p_actor);
 update hyro_instant_cycles set state='RESET',withdrawal_reconciliation=receipt where id=c.id;
 insert into hyro_instant_cycles(execution_account_id,customer_id,profile_revision,cycle_number,baseline_balance,opened_at,position_loss_warning_count,margin_warning_count,notional_warning_count,provider_breach,prior_payout_confirmed,withdrawal_reconciled)
  values(a.id,a.customer_id,b.profile_revision,c.cycle_number+1,b.initial_balance,s.observed_at,c.position_loss_warning_count,c.margin_warning_count,c.notional_warning_count,c.provider_breach,true,true) returning * into next_cycle;
 update connected_execution_accounts set runtime_control='PAUSE_NEW_ENTRIES',execution_enabled=false,updated_at=clock_timestamp() where id=a.id;
 update cell47_account_intents set state='EXPIRED',reason='HYRO_REVIEWED_WITHDRAWAL_RESET',updated_at=clock_timestamp() where execution_account_id=a.id and state='PENDING';
 insert into phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata) values(a.customer_id,a.id,p_actor,'HYRO_VERIFIED_WITHDRAWAL_RESET',receipt||jsonb_build_object('previous_cycle_id',c.id,'cycle_id',next_cycle.id,'cycle_number',next_cycle.cycle_number,'execution_started',false));
 return jsonb_build_object('cycle_id',next_cycle.id,'cycle_number',next_cycle.cycle_number,'state','EVIDENCE_REQUIRED','baseline_balance',next_cycle.baseline_balance,'execution_started',false);
end$$;

-- START readiness is independent of the START flag; the ordinary control RPC
-- still enforces payment, brain assignment, health and risk acknowledgement.
create function public.hyro_instant_entry_current(p_account uuid) returns boolean
language plpgsql security invoker set search_path=public,pg_temp as $$
declare a connected_execution_accounts;c hyro_instant_cycles;x jsonb;begin
 if auth.role() is distinct from 'service_role' then return false;end if;
 select * into a from connected_execution_accounts where id=p_account;
 if a.provider is distinct from 'bybit' or a.environment is distinct from 'demo' or a.credentials_verified_at is null or public.hyro_instant_rules_valid(a.policy_overrides->'approved_prop_rules') is distinct from true then return false;end if;
 select * into c from hyro_instant_cycles where execution_account_id=a.id and customer_id=a.customer_id and profile_revision::text=a.policy_overrides#>>'{approved_prop_rules,profile_revision}' and state<>'RESET' order by cycle_number desc limit 1;
 if c.state is distinct from 'ACTIVE' or c.review->>'entryAllowed' is distinct from 'true' or c.provider_breach or c.objective_locked or c.last_observed_at not between clock_timestamp()-interval '90 seconds' and clock_timestamp() then return false;end if;
 x:=public.load_hyro_instant_review_input(a.id,c.profile_revision);
 return coalesce(x->>'evidence_hash'=c.evidence_hash and x#>>'{evidence,snapshot_id}'=c.last_snapshot_id::text and x#>>'{evidence,history_complete}'='true'
  and x#>>'{evidence,binding,contract_verified}'='true' and x#>>'{evidence,binding,automation_permission_verified}'='true',false);
exception when others then return false;
end$$;

create function public.hyro_instant_order_authorized(p_account uuid,p_equity numeric,p_risk_pct numeric,p_execution jsonb) returns boolean
language plpgsql security invoker set search_path=public,pg_temp as $$
declare c hyro_instant_cycles;s hyro_instant_observations;r jsonb;exposure jsonb;qty numeric;price numeric;margin numeric;leverage numeric;notional numeric;stop numeric;side numeric;stop_risk numeric;begin
 if public.hyro_instant_entry_current(p_account) is distinct from true then return false;end if;
 select * into c from hyro_instant_cycles where execution_account_id=p_account and state='ACTIVE' order by cycle_number desc limit 1;
 select * into s from hyro_instant_observations where id=c.last_snapshot_id;r:=c.review;exposure:=p_execution->'exposure';
 qty:=(p_execution->>'qty')::numeric;price:=(exposure->>'price')::numeric;margin:=(exposure->>'initial_margin')::numeric;leverage:=(exposure->>'leverage')::numeric;notional:=(exposure->>'notional')::numeric;stop:=(p_execution->>'stop')::numeric;
 if exposure->>'source' is distinct from 'SIGNED_BYBIT_POSITION_LEVERAGE' or qty is null or price is null or margin is null or leverage is null or notional is null or stop is null
  or least(qty,price,margin,leverage,notional,stop)<=0 or exists(select 1 from unnest(array[qty,price,margin,leverage,notional,stop,p_equity,p_risk_pct]) x where x is null or x::text in('NaN','Infinity','-Infinity'))
  or p_equity is distinct from s.equity or p_risk_pct<=0 or p_risk_pct>(r->>'maximumRiskFraction')::numeric*100
  or coalesce(p_execution#>>'{order,side}','') not in('Buy','Sell') or p_execution#>>'{order,positionIdx}' is distinct from '0'
  or (p_execution#>>'{order,qty}')::numeric is distinct from qty or (p_execution#>>'{order,stopLoss}')::numeric is distinct from stop
  or abs(qty*price-notional)>.0000001 or margin+1e-8<notional/leverage+.0012*notional
  or notional>(r->>'remainingNotional')::numeric or margin>(r->>'remainingMargin')::numeric then return false;end if;
 side:=case when p_execution#>>'{order,side}'='Buy' then 1 else -1 end;
 stop_risk:=qty*(side*(price-stop*(1-side*.0005))+.0006*(price+stop*(1-side*.0005)));
 return side*(price-stop)>0 and stop_risk>0 and stop_risk<=s.equity*p_risk_pct/100+.0000001;
exception when others then return false;
end$$;

do $patch$
declare definition text;target text;begin
 definition:=pg_get_functiondef('public.set_customer_account_runtime(uuid,uuid,uuid,text)'::regprocedure);
 target:='(a.provider=''bybit'' and a.environment in(''demo'',''live'') and a.policy_overrides->''approved_prop_rules''->>''firm_profile''=''HYRO_BYBIT_2STEP'')';
 if position(target in definition)=0 then raise exception 'HYRO_START_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'('||target||' or (a.provider=''bybit'' and a.environment=''demo'' and public.hyro_instant_entry_current(a.id)))');execute definition;

 definition:=pg_get_functiondef('public.enqueue_cell47_account_intents()'::regprocedure);
 target:='when ''HYRO_BYBIT_2STEP'' then a.provider=''bybit''';
 if position(target in definition)=0 then raise exception 'HYRO_SCAN_ENQUEUE_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,target||' when ''HYRO_BYBIT_INSTANT_20261212'' then public.hyro_instant_entry_current(a.id)');execute definition;

 definition:=pg_get_functiondef('public.claim_cell47_account_intent(uuid)'::regprocedure);
 target:='rules:=a.policy_overrides->''approved_prop_rules'';';
 if position(target in definition)=0 then raise exception 'HYRO_CLAIM_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,target||' if rules->>''firm_profile''=''HYRO_BYBIT_INSTANT_20261212'' and public.hyro_instant_entry_current(a.id) is distinct from true then return false;end if;');execute definition;

 definition:=pg_get_functiondef('public.authorize_cell47_bybit_entry(uuid,numeric,numeric,jsonb)'::regprocedure);
 target:='or a.policy_overrides->''approved_prop_rules''->>''firm_profile'' is distinct from ''HYRO_BYBIT_2STEP''';
 if position(target in definition)=0 then raise exception 'HYRO_NATIVE_AUTHORIZE_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'or (a.policy_overrides->''approved_prop_rules''->>''firm_profile'' is distinct from ''HYRO_BYBIT_2STEP'' and public.hyro_instant_order_authorized(a.id,p_equity,p_risk_pct,p_execution) is distinct from true)');execute definition;
end $patch$;

do $$declare f record;begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in(
  'protect_hyro_instant_evidence','hyro_instant_rules_valid','configure_hyro_instant_program','record_hyro_instant_snapshot','hyro_instant_history_cursor','record_hyro_instant_history',
  'load_hyro_instant_review_input','record_hyro_instant_review','record_hyro_instant_day_equity','confirm_hyro_instant_reward','reset_hyro_instant_after_withdrawal','hyro_instant_entry_current','hyro_instant_order_authorized') loop
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);execute format('grant execute on function %s to service_role',f.signature);
 end loop;
end$$;
commit;
