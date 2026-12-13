begin;

-- Compute a purchased exchange programme's day from existing native history.
-- This projection writes no new heartbeat, financial event or account snapshot.
create function public.ai_exchange_prop_daily_evidence(p_scope jsonb) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare account connected_execution_accounts;archive ai_native_ledger_archives;
 terms jsonb;rules jsonb;expected jsonb;scope_key_value text;observed timestamptz;reset_at timestamptz;
 daily_minutes integer;trading_minutes integer;loss_basis text;day_basis text;loss_pct numeric;initial numeric;threshold numeric;
 balance_value numeric;cash_change numeric;reset_balance numeric;floor_value numeric;entry_days jsonb;qualifying_days jsonb;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into account from connected_execution_accounts where id=(p_scope->>'executionAccountId')::uuid and customer_id=(p_scope->>'customerId')::uuid for share;
 if not found then raise exception 'AI_EXCHANGE_PROP_ACCOUNT_REQUIRED';end if;
 scope_key_value:=ai_native_ledger_scope_key(p_scope);
 expected:=ai_native_ledger_scope(account.id,account.customer_id);
 rules:=account.policy_overrides->'approved_prop_rules';terms:=account.policy_overrides#>'{ai_execution,program_terms}';
 if upper(account.provider)<>'BYBIT' or upper(account.environment) not in('DEMO','LIVE') or
  account.account_mode not in('PROP_EVALUATION','PROP_FUNDED') or rules->>'firm_profile' is distinct from 'CFT_BYBIT_2STEP' or
  rules->>'schema_version' is distinct from 'ai-crypto-prop-account-rules/v1' or rules->>'bundle' is distinct from 'AI_EXCHANGE_CRYPTO_PROP' or
  rules->>'adapter' is distinct from 'BYBIT_API' or rules->>'source_policy' is distinct from 'AI_ONLY' or
  rules->>'execution_account_id' is distinct from account.id::text or rules->>'customer_id' is distinct from account.customer_id::text or rules->>'policy_version' is distinct from account.policy_version or
  terms->>'schema' is distinct from 'ai-execution-program-terms/v1' or terms->>'accountId' is distinct from account.id::text or
  terms->>'customerId' is distinct from account.customer_id::text or terms->>'policyVersion' is distinct from account.policy_version or terms->>'accountCurrency' is distinct from 'USDT' or
  terms->>'phase' is distinct from rules->>'account_stage' or terms->>'profileRevision' is distinct from rules->>'profile_revision' or
  coalesce(terms->>'sourceReference','') !~ '^https://' or nullif(terms->>'verifiedBy','') is null or
  (terms->>'verifiedAt')::timestamptz is null or (terms->>'verifiedAt')::timestamptz>clock_timestamp() then raise exception 'AI_EXCHANGE_PROP_VERIFIED_TERMS_REQUIRED';end if;
 if jsonb_typeof(terms->'dailyResetUtcMinutes') is distinct from 'number' or jsonb_typeof(terms->'tradingDayResetUtcMinutes') is distinct from 'number' or
  (terms->>'dailyResetUtcMinutes') !~ '^\d+$' or (terms->>'tradingDayResetUtcMinutes') !~ '^\d+$' or
  (terms->>'dailyResetUtcMinutes')::numeric not between 0 and 1439 or (terms->>'tradingDayResetUtcMinutes')::numeric not between 0 and 1439 or
  terms->>'dailyLossBasis' is null or terms->>'dailyLossBasis' not in('INITIAL_BALANCE','RESET_BALANCE') or
  jsonb_typeof(terms->'dailyLossPct') is distinct from 'number' or (terms->>'dailyLossPct')::numeric<=0 or (terms->>'dailyLossPct')::numeric>=100 or
  jsonb_typeof(rules->'initial_balance') is distinct from 'number' or (rules->>'initial_balance')::numeric<=0
 then raise exception 'AI_EXCHANGE_PROP_DAY_TERMS_REQUIRED';end if;
 daily_minutes:=(terms->>'dailyResetUtcMinutes')::integer;trading_minutes:=(terms->>'tradingDayResetUtcMinutes')::integer;
 loss_basis:=terms->>'dailyLossBasis';loss_pct:=(terms->>'dailyLossPct')::numeric;initial:=(rules->>'initial_balance')::numeric;
 day_basis:=terms->>'tradingDayBasis';
 if day_basis='PROFITABLE_DAY' then
  threshold:=initial*(terms->>'profitableDayMinimumPct')::numeric/100;
  if threshold is null or threshold<=0 or threshold>=initial then raise exception 'AI_EXCHANGE_PROP_DAY_TERMS_REQUIRED';end if;
 elsif day_basis is distinct from 'ENTRY_DAY' then raise exception 'AI_EXCHANGE_PROP_DAY_TERMS_REQUIRED';end if;
 select * into archive from ai_native_ledger_archives where scope_key=scope_key_value for share;
 observed:=(p_scope->>'observedAt')::timestamptz;
 if not found or archive.id::text is distinct from p_scope->>'archiveId' or archive.version is distinct from (p_scope->>'archiveVersion')::integer or
  archive.reconciliation_required or archive.last_receipt_id is null or archive.covered_through is distinct from observed or
  archive.reconciled_through is distinct from observed or archive.high_water_through is distinct from observed or observed is null or
  observed>clock_timestamp() or observed<clock_timestamp()-interval '60 seconds' then raise exception 'AI_EXCHANGE_PROP_CURRENT_RECONCILED_ARCHIVE_REQUIRED';end if;
 reset_at:=(date_trunc('day',(observed-make_interval(mins=>daily_minutes)) at time zone 'UTC') at time zone 'UTC')+make_interval(mins=>daily_minutes);
 if archive.baseline_at>reset_at then raise exception 'AI_EXCHANGE_PROP_RESET_HISTORY_REQUIRED';end if;
 -- Amount includes trading cash, fees/funding, deposits, withdrawals and bonus
 -- adjustments. Removing only trade PnL would fabricate the reset balance.
 balance_value:=archive.baseline_balance+archive.trading_profit+archive.deposits-archive.withdrawals+archive.adjustments;
 select coalesce(sum(amount),0) into cash_change from ai_native_ledger_events
  where archive_id=archive.id and kind='CASH' and occurred_at>=reset_at and occurred_at>archive.baseline_at and occurred_at<=observed;
 reset_balance:=balance_value-cash_change;
 if balance_value<=0 or reset_balance<=0 then raise exception 'AI_EXCHANGE_PROP_RESET_BALANCE_REQUIRED';end if;
 floor_value:=reset_balance-case when loss_basis='RESET_BALANCE' then reset_balance else initial end*loss_pct/100;
 select coalesce(jsonb_agg(day_id order by day_id),'[]'::jsonb) into entry_days from(
  select distinct to_char((occurred_at-make_interval(mins=>trading_minutes)) at time zone 'UTC','YYYY-MM-DD') day_id
  from ai_native_ledger_events where archive_id=archive.id and kind='EXECUTION' and entry and occurred_at>archive.baseline_at and occurred_at<=observed
  order by day_id limit 10001
 ) days;
 if day_basis='ENTRY_DAY' then qualifying_days:=entry_days;else
  select coalesce(jsonb_agg(day_id order by day_id),'[]'::jsonb) into qualifying_days from(
   select to_char((occurred_at-make_interval(mins=>trading_minutes)) at time zone 'UTC','YYYY-MM-DD') day_id
   from ai_native_ledger_events where archive_id=archive.id and kind='CASH' and classification='TRADING' and occurred_at>archive.baseline_at and occurred_at<=observed
   group by day_id having sum(amount)>=threshold order by day_id limit 10001
  ) days;
 end if;
 if jsonb_array_length(entry_days)>10000 or jsonb_array_length(qualifying_days)>10000 then raise exception 'AI_EXCHANGE_PROP_DAY_PROJECTION_BOUND';end if;
 return jsonb_build_object('schema','ai-exchange-prop-day-evidence/v1','programId','CFT_BYBIT_2STEP','scope',expected,
  'archiveId',archive.id,'archiveVersion',archive.version,'receiptId',archive.last_receipt_id,'observedAt',observed,
  'sourceReference',terms->'sourceReference','profileRevision',terms->'profileRevision','programInitialBalance',initial,
  'dailyResetUtcMinutes',daily_minutes,'tradingDayResetUtcMinutes',trading_minutes,'dailyLossBasis',loss_basis,'dailyLossPct',loss_pct,
  'resetAt',reset_at,'resetBalance',reset_balance,'balance',balance_value,'cashChangeSinceReset',cash_change,'dailyFloorAmount',floor_value,
  'providerDayAtStart',to_char((archive.baseline_at-make_interval(mins=>trading_minutes)) at time zone 'UTC','YYYY-MM-DD'),
  'providerDayAtObservation',to_char((observed-make_interval(mins=>trading_minutes)) at time zone 'UTC','YYYY-MM-DD'),
  'entryDayIds',entry_days,'qualifyingDayIds',qualifying_days,'tradingDayBasis',day_basis);
end$$;
revoke all on function public.ai_exchange_prop_daily_evidence(jsonb) from public,anon,authenticated;
grant execute on function public.ai_exchange_prop_daily_evidence(jsonb) to service_role;
commit;
