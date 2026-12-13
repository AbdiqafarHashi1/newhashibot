begin;

-- A baseline is never shortened to the provider's current retrieval window.
-- Native rows and completed coverage receipts are append-only; the small head
-- and daily projections are updated atomically under the account/CAS lock.
create table public.ai_native_ledger_archives(
 id uuid primary key default gen_random_uuid(), scope_key text not null unique,
 execution_account_id uuid not null references public.connected_execution_accounts(id), customer_id uuid not null,
 provider text not null check(provider in('BINANCE','BYBIT')), environment text not null check(environment in('TESTNET','DEMO','LIVE')),
 provider_account_id text not null, provider_account_identity text not null, execution_instance_id uuid not null, credential_ref text not null,
 baseline_id text not null, baseline_at timestamptz not null, baseline_balance numeric not null check(baseline_balance>0), currency text not null check(currency='USDT'),
 version integer not null default 0 check(version>=0), covered_through timestamptz not null, reconciled_through timestamptz not null,
 high_water_through timestamptz not null, reconciliation_required boolean not null default false,
 trading_profit numeric not null default 0, deposits numeric not null default 0, withdrawals numeric not null default 0,
 adjustments numeric not null default 0, positive_adjustments numeric not null default 0, event_count bigint not null default 0,
 last_receipt_id uuid, created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp(),
 check(covered_through>=baseline_at and reconciled_through>=baseline_at and reconciled_through<=covered_through and high_water_through>=covered_through),check(deposits>=0 and withdrawals>=0 and positive_adjustments>=0)
);
create table public.ai_native_ledger_events(
 archive_id uuid not null references public.ai_native_ledger_archives(id), kind text not null check(kind in('CASH','EXECUTION')),
 native_id text not null, occurred_at timestamptz not null, classification text not null check(classification in('TRADING','DEPOSIT','WITHDRAWAL','ADJUSTMENT','EXECUTION')),
 amount numeric not null, entry boolean not null, payload jsonb not null, content_hash text not null, recorded_at timestamptz not null default clock_timestamp(),
 primary key(archive_id,kind,native_id), check(jsonb_typeof(payload)='object'),check(length(native_id) between 1 and 240)
);
create index ai_native_ledger_events_interval on public.ai_native_ledger_events(archive_id,occurred_at);
create table public.ai_native_ledger_days(
 archive_id uuid not null references public.ai_native_ledger_archives(id), provider_day date not null,
 trading_profit numeric not null default 0, entry_count integer not null default 0 check(entry_count>=0),
 primary key(archive_id,provider_day)
);
create table public.ai_native_ledger_intervals(
 id uuid primary key default gen_random_uuid(), archive_id uuid not null references public.ai_native_ledger_archives(id),
 version integer not null, from_at timestamptz not null, through_at timestamptz not null, prior_through_at timestamptz not null,
 proof_scope_key text not null, proof_observed_at timestamptz not null, account_policy_version text not null,
 new_event_count integer not null, content_hash text not null, previous_receipt_id uuid, coverage_state text not null check(coverage_state in('PENDING','READY','RECONCILIATION_REQUIRED')),
 recorded_at timestamptz not null default clock_timestamp(),
 unique(archive_id,version),check(through_at>=from_at and through_at<=proof_observed_at)
);
create function public.ai_native_ledger_immutable() returns trigger language plpgsql as $$begin raise exception 'AI_NATIVE_LEDGER_RECEIPT_IMMUTABLE';end$$;
create trigger immutable_ai_native_ledger_events before update or delete on public.ai_native_ledger_events for each row execute function public.ai_native_ledger_immutable();
create trigger immutable_ai_native_ledger_intervals before update or delete on public.ai_native_ledger_intervals for each row execute function public.ai_native_ledger_immutable();
do $$declare t text;begin
 foreach t in array array['ai_native_ledger_archives','ai_native_ledger_events','ai_native_ledger_days','ai_native_ledger_intervals'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select,insert,update on public.%I to service_role',t);
 end loop;
end$$;

-- The original reviewed baseline is resolved from native setup records. This
-- also serves the monitor; paused accounts still retain cash/history coverage.
create function public.ai_native_ledger_scope(p_execution_account_id uuid,p_customer_id uuid) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare a connected_execution_accounts;r account_observed_risk_tracking;c prop_profit_cycles;h hyro_instant_cycles;
 ai jsonb;approval jsonb;credit jsonb;rules jsonb;baseline_id text;baseline_at timestamptz;baseline_balance numeric;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_execution_account_id and customer_id=p_customer_id;
 if not found or upper(a.provider) not in('BINANCE','BYBIT') or not ((upper(a.provider)='BINANCE' and upper(a.environment) in('TESTNET','LIVE')) or (upper(a.provider)='BYBIT' and upper(a.environment) in('DEMO','LIVE'))) or
  nullif(a.account_id,'') is null or nullif(a.provider_account_identity,'') is null or nullif(a.credential_ref,'') is null or
  a.execution_instance_id is null or nullif(a.policy_version,'') is null then raise exception 'AI_NATIVE_LEDGER_ACCOUNT_SCOPE_REQUIRED';end if;
 ai:=a.policy_overrides->'ai_execution';rules:=a.policy_overrides->'approved_prop_rules';
 if ai->>'source' is distinct from 'AI_ONLY' or ai->>'market' is distinct from 'crypto' then raise exception 'AI_NATIVE_LEDGER_BASELINE_REQUIRED';end if;
 if a.account_mode='PERSONAL' then
  approval:=ai->'personal_capital';credit:=a.policy_overrides->'provider_credit_confirmation';
  if approval->>'baselineId' is null or approval->>'baselineAt' is null or approval->>'baselineCashBalanceAmount' is null or
   credit->>'verified' is distinct from 'true' or credit->>'execution_account_id' is distinct from a.id::text or credit->>'customer_id' is distinct from a.customer_id::text or
   credit->>'provider_account_identity' is distinct from a.provider_account_identity or credit->>'policy_version' is distinct from a.policy_version or
   credit->>'baseline_id' is distinct from approval->>'baselineId' or (credit->>'baseline_at')::timestamptz is distinct from (approval->>'baselineAt')::timestamptz or
   (credit->>'baseline_credit_amount')::numeric<0 then raise exception 'AI_NATIVE_LEDGER_BASELINE_REQUIRED';end if;
  baseline_id:='personal:'||(approval->>'baselineId');baseline_at:=(approval->>'baselineAt')::timestamptz;
  baseline_balance:=(approval->>'baselineCashBalanceAmount')::numeric+(credit->>'baseline_credit_amount')::numeric;
 elsif a.account_mode='PROP_EVALUATION' then
  select * into r from account_observed_risk_tracking where execution_account_id=a.id and customer_id=a.customer_id and currency='USDT';
  if not found or r.inception_at is null or r.initial_balance is distinct from (rules->>'initial_balance')::numeric or
   rules->>'account_stage' not in('PHASE_1','PHASE_2') or a.policy_overrides->'provider_phase_confirmation'->>'verified' is distinct from 'true' then raise exception 'AI_NATIVE_LEDGER_BASELINE_REQUIRED';end if;
  baseline_at:=r.inception_at;baseline_balance:=r.initial_balance;
  baseline_id:='evaluation:'||(rules->>'account_stage')||':'||floor(extract(epoch from baseline_at)*1000)::bigint::text;
 elsif a.account_mode in('PROP_FUNDED','PROP_INSTANT') then
  if rules->>'provider_program_id'='HYRO_INSTANT' then
   select * into h from hyro_instant_cycles where execution_account_id=a.id and customer_id=a.customer_id and profile_revision::text=rules->>'profile_revision' order by cycle_number desc limit 1;
   if not found or h.opened_at is null then raise exception 'AI_NATIVE_LEDGER_BASELINE_REQUIRED';end if;
   baseline_id:='cycle:'||h.id::text;baseline_at:=h.opened_at;baseline_balance:=h.baseline_balance;
  else
   select * into c from prop_profit_cycles where execution_account_id=a.id and customer_id=a.customer_id order by cycle_number desc limit 1;
   if not found or c.baseline_observed_at is null then raise exception 'AI_NATIVE_LEDGER_BASELINE_REQUIRED';end if;
   baseline_id:='cycle:'||c.id::text;baseline_at:=c.baseline_observed_at;baseline_balance:=c.baseline_balance;
  end if;
 else raise exception 'AI_NATIVE_LEDGER_BASELINE_REQUIRED';end if;
 if baseline_balance is null or baseline_balance<=0 or baseline_at is null or baseline_at>clock_timestamp() then raise exception 'AI_NATIVE_LEDGER_BASELINE_REQUIRED';end if;
 return jsonb_build_object('executionAccountId',a.id,'customerId',a.customer_id,'provider',upper(a.provider),'environment',upper(a.environment),
  'providerAccountId',a.account_id,'providerAccountIdentity',a.provider_account_identity,'executionInstanceId',a.execution_instance_id,'credentialRef',a.credential_ref,
  'accountPolicyVersion',a.policy_version,'baselineId',baseline_id,'baselineAt',baseline_at,'baselineBalance',baseline_balance,'currency','USDT');
end$$;

create function public.ai_native_ledger_scope_key(p_scope jsonb) returns text
language plpgsql security invoker set search_path=public,pg_temp as $$declare expected jsonb;name text;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if jsonb_typeof(p_scope) is distinct from 'object' then raise exception 'AI_NATIVE_LEDGER_SCOPE_REQUIRED';end if;
 expected:=ai_native_ledger_scope((p_scope->>'executionAccountId')::uuid,(p_scope->>'customerId')::uuid);
 foreach name in array array['executionAccountId','customerId','provider','environment','providerAccountId','providerAccountIdentity','executionInstanceId','credentialRef','accountPolicyVersion','baselineId','currency'] loop
  if p_scope->>name is distinct from expected->>name then raise exception 'AI_NATIVE_LEDGER_SCOPE_CHANGED';end if;
 end loop;
 if (p_scope->>'baselineAt')::timestamptz is distinct from (expected->>'baselineAt')::timestamptz or
  (p_scope->>'baselineBalance')::numeric is distinct from (expected->>'baselineBalance')::numeric then raise exception 'AI_NATIVE_LEDGER_BASELINE_CHANGED';end if;
 -- Approval revision changes cannot erase the archive of the same native
 -- account/baseline. Exact credentials/instance remain part of its identity.
 return encode(sha256(convert_to((expected-array['accountPolicyVersion','baselineAt','baselineBalance'])::text,'UTF8')),'hex');
end$$;

create function public.ai_native_ledger_read(p_scope jsonb) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare key text;a ai_native_ledger_archives;account connected_execution_accounts;basis text;threshold numeric;entry_days jsonb;qualifying_days jsonb;coverage text;begin
 key:=ai_native_ledger_scope_key(p_scope);
 select * into a from ai_native_ledger_archives where scope_key=key;
 if not found or a.version=0 then return jsonb_build_object('state','MISSING','version',0,'baselineAt',p_scope->'baselineAt','baselineBalance',p_scope->'baselineBalance','through',p_scope->'baselineAt');end if;
 if a.baseline_at is distinct from (p_scope->>'baselineAt')::timestamptz or a.baseline_balance is distinct from (p_scope->>'baselineBalance')::numeric then raise exception 'AI_NATIVE_LEDGER_BASELINE_CHANGED';end if;
 select * into account from connected_execution_accounts where id=a.execution_account_id and customer_id=a.customer_id;
 basis:=coalesce(account.policy_overrides->'ai_execution'->'program_terms'->>'tradingDayBasis','ENTRY_DAY');
 if basis='PROFITABLE_DAY' then
  threshold:=(account.policy_overrides->'approved_prop_rules'->>'initial_balance')::numeric*(account.policy_overrides->'ai_execution'->'program_terms'->>'profitableDayMinimumPct')::numeric/100;
  if threshold is null or threshold<=0 then raise exception 'AI_NATIVE_LEDGER_TRADING_DAY_TERMS_REQUIRED';end if;
 elsif basis<>'ENTRY_DAY' then raise exception 'AI_NATIVE_LEDGER_TRADING_DAY_TERMS_REQUIRED';end if;
 select coalesce(jsonb_agg(to_char(provider_day,'YYYY-MM-DD') order by provider_day),'[]'::jsonb) into entry_days from
  (select provider_day from ai_native_ledger_days where archive_id=a.id and entry_count>0 order by provider_day limit 10001) d;
 select coalesce(jsonb_agg(to_char(provider_day,'YYYY-MM-DD') order by provider_day),'[]'::jsonb) into qualifying_days from
  (select provider_day from ai_native_ledger_days where archive_id=a.id and case when basis='ENTRY_DAY' then entry_count>0 else trading_profit>=threshold end order by provider_day limit 10001) d;
 if jsonb_array_length(entry_days)>10000 or jsonb_array_length(qualifying_days)>10000 then raise exception 'AI_NATIVE_LEDGER_DAY_PROJECTION_BOUND';end if;
 coverage:=case when a.covered_through=a.reconciled_through and not a.reconciliation_required then 'READY' else 'PENDING' end;
 return jsonb_build_object('state',coverage,'coverageState',coverage,'archiveId',a.id,'version',a.version,'baselineAt',a.baseline_at,'baselineBalance',a.baseline_balance,'through',a.covered_through,
  'reconciledThrough',a.reconciled_through,'highWaterThrough',a.high_water_through,
  'eventCount',a.event_count,'receiptId',a.last_receipt_id,'entryDayIds',entry_days,'qualifyingDayIds',qualifying_days,'tradingDayBasis',basis,
  'totals',jsonb_build_object('netRealizedTradingProfitAmount',a.trading_profit,'creditedTradingProfitAmount',a.trading_profit,'depositsAmount',a.deposits,
   'withdrawalsAmount',a.withdrawals,'nonTradingAdjustmentsAmount',a.adjustments,'positiveNonTradingAdjustmentsAmount',a.positive_adjustments));
end$$;

create function public.ai_native_ledger_append(p_scope jsonb,p_expected_version integer,p_batch jsonb) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare key text;a ai_native_ledger_archives;proof execution_account_runtime_proof;e jsonb;old ai_native_ledger_events;payload jsonb;
 from_at timestamptz;through_at timestamptz;observed timestamptz;event_at timestamptz;kind text;native_id text;class text;amount numeric;entry_value boolean;hash text;
 native_type text;native_time numeric;native_amount numeric;native_expected numeric;expected_class text;expected_entry boolean;
 added integer:=0;new_profit numeric:=0;new_deposits numeric:=0;new_withdrawals numeric:=0;new_adjustments numeric:=0;new_positive numeric:=0;receipt uuid;projection jsonb;
 wallet_balance numeric;wallet jsonb;native_coins jsonb;calculated_balance numeric;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 perform 1 from connected_execution_accounts where id=(p_scope->>'executionAccountId')::uuid and customer_id=(p_scope->>'customerId')::uuid for update;
 key:=ai_native_ledger_scope_key(p_scope);
 if p_expected_version is null or p_expected_version<0 or jsonb_typeof(p_batch) is distinct from 'object' or
  p_batch->'transactionsComplete' is distinct from 'true'::jsonb or p_batch->'executionsComplete' is distinct from 'true'::jsonb or
  jsonb_typeof(p_batch->'events') is distinct from 'array' or jsonb_array_length(p_batch->'events')>2000 then raise exception 'AI_NATIVE_LEDGER_COMPLETE_BOUNDED_BATCH_REQUIRED';end if;
 from_at:=(p_batch->>'from')::timestamptz;through_at:=(p_batch->>'through')::timestamptz;observed:=(p_batch->>'observedAt')::timestamptz;
 if from_at is null or through_at is null or observed is null or through_at<from_at or through_at-from_at>interval '7 days' or through_at>observed or
  observed>clock_timestamp() or observed<clock_timestamp()-interval '90 seconds' then raise exception 'AI_NATIVE_LEDGER_CURRENT_COVERAGE_REQUIRED';end if;
 select * into proof from execution_account_runtime_proof where customer_id=(p_scope->>'customerId')::uuid and provider=lower(p_scope->>'provider') and account_id=p_scope->>'providerAccountId'
  and execution_instance_id=(p_scope->>'executionInstanceId')::uuid and credential_ref=p_scope->>'credentialRef' and upper(environment)=p_scope->>'environment'
  and monitor_status='healthy' and observed_at=observed and execution_scope_key=p_batch->>'proofId';
 if not found then raise exception 'AI_NATIVE_LEDGER_EXACT_WALLET_PROOF_REQUIRED';end if;
 insert into ai_native_ledger_archives(scope_key,execution_account_id,customer_id,provider,environment,provider_account_id,provider_account_identity,execution_instance_id,credential_ref,
  baseline_id,baseline_at,baseline_balance,currency,covered_through,reconciled_through,high_water_through)
 values(key,(p_scope->>'executionAccountId')::uuid,(p_scope->>'customerId')::uuid,p_scope->>'provider',p_scope->>'environment',p_scope->>'providerAccountId',p_scope->>'providerAccountIdentity',
  (p_scope->>'executionInstanceId')::uuid,p_scope->>'credentialRef',p_scope->>'baselineId',(p_scope->>'baselineAt')::timestamptz,(p_scope->>'baselineBalance')::numeric,'USDT',
  (p_scope->>'baselineAt')::timestamptz,(p_scope->>'baselineAt')::timestamptz,(p_scope->>'baselineAt')::timestamptz)
 on conflict(scope_key) do nothing;
 select * into a from ai_native_ledger_archives where scope_key=key for update;
 if a.version<>p_expected_version then raise exception 'AI_NATIVE_LEDGER_VERSION_CHANGED';end if;
 if a.baseline_at is distinct from (p_scope->>'baselineAt')::timestamptz or a.baseline_balance is distinct from (p_scope->>'baselineBalance')::numeric then raise exception 'AI_NATIVE_LEDGER_BASELINE_CHANGED';end if;
 if from_at<a.baseline_at or from_at>a.covered_through or from_at<a.covered_through-interval '60 seconds' or through_at<a.covered_through or observed<a.high_water_through then raise exception 'AI_NATIVE_LEDGER_CONTIGUOUS_COVERAGE_REQUIRED';end if;
 -- Retrieval age is checked against receipt time, not an old wallet time.
 -- Binance publishes three months; use 89 days to stay inside every calendar
 -- three-month boundary. Bybit Demo order history is only seven days.
 if (a.provider='BINANCE' and from_at<clock_timestamp()-interval '89 days') or
  (a.provider='BYBIT' and a.environment='DEMO' and from_at<clock_timestamp()-interval '7 days') or
  (a.provider='BYBIT' and a.environment='LIVE' and from_at<clock_timestamp()-interval '730 days') then raise exception 'AI_NATIVE_LEDGER_PROVIDER_PREFIX_UNAVAILABLE';end if;
 -- A subtransaction keeps failed final-wallet reconciliation from committing
 -- either its events or its coverage. Prior unverified rows remain immutable.
 begin
 for e in select value from jsonb_array_elements(p_batch->'events') loop
  kind:=e->>'kind';native_id:=e->>'nativeId';class:=e->>'classification';payload:=e->'payload';
  if kind not in('CASH','EXECUTION') or nullif(native_id,'') is null or length(native_id)>240 or jsonb_typeof(payload) is distinct from 'object' or
   jsonb_typeof(e->'amount') is distinct from 'number' or jsonb_typeof(e->'entry') is distinct from 'boolean' or pg_column_size(payload)>32768 then raise exception 'AI_NATIVE_LEDGER_EVENT_INVALID';end if;
  amount:=(e->>'amount')::numeric;entry_value:=(e->>'entry')::boolean;event_at:=(e->>'occurredAt')::timestamptz;
  if event_at is null or event_at<from_at or event_at>through_at then raise exception 'AI_NATIVE_LEDGER_EVENT_OUTSIDE_COVERAGE';end if;
  if kind='CASH' then
   if a.provider='BINANCE' then
    native_type:=payload->>'incomeType';native_time:=(payload->>'time')::numeric;native_amount:=(payload->>'income')::numeric;
    if native_id is distinct from native_type||':'||(payload->>'tranId') or payload->>'asset' is distinct from 'USDT' then raise exception 'AI_NATIVE_LEDGER_NATIVE_CASH_MISMATCH';end if;
    expected_class:=case when native_type in('REALIZED_PNL','COMMISSION','FUNDING_FEE','INSURANCE_CLEAR') then 'TRADING'
     when native_type='TRANSFER' then case when native_amount>=0 then 'DEPOSIT' else 'WITHDRAWAL' end
     when native_type in('WELCOME_BONUS','COMMISSION_REBATE','REFERRAL_KICKBACK','API_REBATE') then 'ADJUSTMENT' else null end;
   else
    native_type:=payload->>'type';native_time:=(payload->>'transactionTime')::numeric;native_amount:=(payload->>'change')::numeric;
    if native_id is distinct from payload->>'id' or payload->>'currency' is distinct from 'USDT' then raise exception 'AI_NATIVE_LEDGER_NATIVE_CASH_MISMATCH';end if;
    native_expected:=(payload->>'cashFlow')::numeric+
     (case when payload->>'funding'='' and native_type in('TRADE','TRANSFER_IN','TRANSFER_OUT') then 0 else (payload->>'funding')::numeric end)-
     (case when payload->>'fee'='' and native_type in('TRANSFER_IN','TRANSFER_OUT') then 0 else (payload->>'fee')::numeric end);
    if native_expected is null or abs(native_expected-native_amount)>0.0000001 then raise exception 'AI_NATIVE_LEDGER_NATIVE_CASH_MISMATCH';end if;
    expected_class:=case when native_type in('TRADE','SETTLEMENT','DELIVERY') then 'TRADING'
     when native_type in('TRANSFER_IN','TRANSFER_OUT') then case when native_amount>=0 then 'DEPOSIT' else 'WITHDRAWAL' end else null end;
   end if;
   if expected_class is null or class is distinct from expected_class or amount is distinct from native_amount or entry_value or
    native_time is null or event_at is distinct from to_timestamp(native_time/1000) then raise exception 'AI_NATIVE_LEDGER_UNCLASSIFIED_CASH';end if;
  else
   native_time:=(payload->>'execTime')::numeric;
   if a.provider<>'BYBIT' or native_id is distinct from payload->>'execId' or nullif(payload->>'symbol','') is null or native_time is null or
    event_at is distinct from to_timestamp(native_time/1000) or class is distinct from 'EXECUTION' or amount<>0 or nullif(payload->>'execType','') is null then raise exception 'AI_NATIVE_LEDGER_NATIVE_EXECUTION_MISMATCH';end if;
   expected_entry:=false;
   if payload->>'execType'='Trade' then
    if (payload->>'execQty')::numeric is null or (payload->>'execQty')::numeric<=0 or (payload->>'closedSize')::numeric is null or (payload->>'closedSize')::numeric<0 then raise exception 'AI_NATIVE_LEDGER_NATIVE_EXECUTION_MISMATCH';end if;
    expected_entry:=(payload->>'closedSize')::numeric=0;
   end if;
   if entry_value is distinct from expected_entry then raise exception 'AI_NATIVE_LEDGER_NATIVE_EXECUTION_MISMATCH';end if;
  end if;
  hash:=encode(sha256(convert_to(jsonb_build_object('kind',kind,'id',native_id,'at',event_at,'class',class,'amount',amount,'entry',entry_value,'payload',payload)::text,'UTF8')),'hex');
  select * into old from ai_native_ledger_events stored where stored.archive_id=a.id and stored.kind=e->>'kind' and stored.native_id=e->>'nativeId';
  if found then
   if old.occurred_at is distinct from event_at or old.classification is distinct from class or old.amount is distinct from amount or old.entry is distinct from entry_value or old.payload is distinct from payload then raise exception 'AI_NATIVE_LEDGER_CONFLICTING_NATIVE_EVENT';end if;
   continue;
  end if;
  if a.version>0 and event_at>a.baseline_at and event_at<=a.reconciled_through then raise exception 'AI_NATIVE_LEDGER_LATE_EVENT_RECONCILIATION_REQUIRED';end if;
  insert into ai_native_ledger_events(archive_id,kind,native_id,occurred_at,classification,amount,entry,payload,content_hash) values(a.id,kind,native_id,event_at,class,amount,entry_value,payload,hash);
  added:=added+1;
  -- The native baseline already contains all cash changes at its exact instant.
  if event_at=a.baseline_at then continue;end if;
  if class='TRADING' then new_profit:=new_profit+amount;
  elsif class='DEPOSIT' then new_deposits:=new_deposits+amount;
  elsif class='WITHDRAWAL' then new_withdrawals:=new_withdrawals-amount;
  elsif class='ADJUSTMENT' then new_adjustments:=new_adjustments+amount;new_positive:=new_positive+greatest(0,amount);end if;
  if class='TRADING' or entry_value then
   insert into ai_native_ledger_days(archive_id,provider_day,trading_profit,entry_count)
   values(a.id,(event_at at time zone 'UTC')::date,case when class='TRADING' then amount else 0 end,case when entry_value then 1 else 0 end)
   on conflict(archive_id,provider_day) do update set trading_profit=ai_native_ledger_days.trading_profit+excluded.trading_profit,entry_count=ai_native_ledger_days.entry_count+excluded.entry_count;
  end if;
 end loop;
 -- An overlapping successful response must still contain every previously
 -- certified record in that interval. Missing records are not silently erased.
 if exists(select 1 from ai_native_ledger_events stored where stored.archive_id=a.id and stored.occurred_at between from_at and through_at
  and not exists(select 1 from jsonb_array_elements(p_batch->'events') v where v->>'kind'=stored.kind and v->>'nativeId'=stored.native_id)) then raise exception 'AI_NATIVE_LEDGER_OVERLAP_MISSING_EVENT';end if;
 if through_at=observed then
  if a.provider='BINANCE' then
   if proof.account_state->>'provider_account_currency' is distinct from 'USDT' then raise exception 'AI_NATIVE_LEDGER_NATIVE_WALLET_REQUIRED';end if;
   wallet_balance:=(proof.account_state->>'account_total_wallet_balance')::numeric;
  else
   wallet:=proof.account_state->'wallet'->'list';
   if jsonb_typeof(wallet) is distinct from 'array' or jsonb_array_length(wallet)<>1 or wallet->0->>'accountType' is distinct from 'UNIFIED' or jsonb_typeof(wallet->0->'coin') is distinct from 'array' then raise exception 'AI_NATIVE_LEDGER_NATIVE_WALLET_REQUIRED';end if;
   select jsonb_agg(value) into native_coins from jsonb_array_elements(wallet->0->'coin') where value->>'coin'='USDT';
   if native_coins is null or jsonb_array_length(native_coins)<>1 then raise exception 'AI_NATIVE_LEDGER_NATIVE_WALLET_REQUIRED';end if;
   wallet_balance:=(native_coins->0->>'walletBalance')::numeric;
  end if;
  if wallet_balance is null or wallet_balance::text in('NaN','Infinity','-Infinity') or wallet_balance<=0 then raise exception 'AI_NATIVE_LEDGER_NATIVE_WALLET_REQUIRED';end if;
  calculated_balance:=a.baseline_balance+a.trading_profit+new_profit+a.deposits+new_deposits-a.withdrawals-new_withdrawals+a.adjustments+new_adjustments;
  if abs(calculated_balance-wallet_balance)>greatest(0.000001,a.baseline_balance*0.0000000001) then raise exception using errcode='HL001',message='AI_NATIVE_LEDGER_WALLET_RECONCILIATION_REQUIRED';end if;
 end if;
 insert into ai_native_ledger_intervals(archive_id,version,from_at,through_at,prior_through_at,proof_scope_key,proof_observed_at,account_policy_version,new_event_count,content_hash,previous_receipt_id,coverage_state)
 values(a.id,a.version+1,from_at,through_at,a.covered_through,p_batch->>'proofId',observed,p_scope->>'accountPolicyVersion',added,encode(sha256(convert_to(p_batch::text,'UTF8')),'hex'),a.last_receipt_id,case when through_at=observed then 'READY' else 'PENDING' end) returning id into receipt;
 update ai_native_ledger_archives set version=a.version+1,covered_through=through_at,trading_profit=a.trading_profit+new_profit,deposits=a.deposits+new_deposits,
  withdrawals=a.withdrawals+new_withdrawals,adjustments=a.adjustments+new_adjustments,positive_adjustments=a.positive_adjustments+new_positive,event_count=a.event_count+added,
  last_receipt_id=receipt,high_water_through=greatest(a.high_water_through,through_at),
  reconciled_through=case when through_at=observed then through_at else a.reconciled_through end,
  reconciliation_required=case when through_at=observed then false else a.reconciliation_required end,updated_at=clock_timestamp() where id=a.id;
 projection:=ai_native_ledger_read(p_scope);return projection||jsonb_build_object('state','APPENDED');
 exception when sqlstate 'HL001' then
  -- Re-read only the not-yet-wallet-reconciled prefix on following bounded
  -- monitor calls. Original events and original cash baseline are retained.
  insert into ai_native_ledger_intervals(archive_id,version,from_at,through_at,prior_through_at,proof_scope_key,proof_observed_at,account_policy_version,new_event_count,content_hash,previous_receipt_id,coverage_state)
  values(a.id,a.version+1,from_at,through_at,a.covered_through,p_batch->>'proofId',observed,p_scope->>'accountPolicyVersion',0,encode(sha256(convert_to(p_batch::text,'UTF8')),'hex'),a.last_receipt_id,'RECONCILIATION_REQUIRED') returning id into receipt;
  update ai_native_ledger_archives set version=a.version+1,covered_through=a.reconciled_through,high_water_through=greatest(a.high_water_through,through_at),
   reconciliation_required=true,last_receipt_id=receipt,updated_at=clock_timestamp() where id=a.id;
  projection:=ai_native_ledger_read(p_scope);return projection||jsonb_build_object('state','RECONCILIATION_REQUIRED','reason','AI_NATIVE_LEDGER_WALLET_RECONCILIATION_REQUIRED');
 end;
end$$;

revoke all on function public.ai_native_ledger_immutable() from public,anon,authenticated;
revoke all on function public.ai_native_ledger_scope(uuid,uuid),public.ai_native_ledger_scope_key(jsonb),public.ai_native_ledger_read(jsonb),public.ai_native_ledger_append(jsonb,integer,jsonb) from public,anon,authenticated;
grant execute on function public.ai_native_ledger_scope(uuid,uuid),public.ai_native_ledger_scope_key(jsonb),public.ai_native_ledger_read(jsonb),public.ai_native_ledger_append(jsonb,integer,jsonb) to service_role;
commit;
