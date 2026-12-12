-- A reviewed profit-cycle reset may account for a provider withdrawal without
-- inventing trading return or clearing the account's historical risk state.
alter table public.account_risk_state add column prop_withdrawal_reconciled_at timestamptz;

create function public.reconcile_phase3_prop_withdrawal(p_account uuid,p_snapshot bigint) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare a connected_execution_accounts;s mt5_account_snapshots;r account_risk_state;h phase3_mt5_history_state;
 monthly_net numeric;opening numeric;withdrawals numeric;reconstructed numeric;tolerance numeric;from_at timestamptz;
begin
 if auth.role() is distinct from 'service_role' and public.is_admin() is distinct from true then raise exception 'ADMIN_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account and provider='MT5_PROP' and account_mode in('PROP_FUNDED','PROP_INSTANT') for update;
 if not found or public.phase3_prop_rules_validated(a.policy_overrides->'approved_prop_rules',a.account_mode) is distinct from true then raise exception 'MATCHING_PHASE3_PROP_PROGRAM_TERMS_REQUIRED';end if;
 select s1.* into s from mt5_account_snapshots s1 join mt5_accounts m
  on m.id=s1.account_id and m.user_id=s1.owner_id and m.bridge_id=s1.bridge_id and m.credential_ref=a.credential_ref
  where s1.id=p_snapshot and s1.owner_id=a.customer_id and s1.account_id::text=a.provider_account_identity;
 if not found or s.currency is distinct from 'USD' or s.terminal_authenticated is distinct from true
  or upper(s.terminal_identity->>'provider_environment') is distinct from upper(a.environment)
  or s.captured_at<clock_timestamp()-interval '60 seconds' or s.captured_at>clock_timestamp()+interval '5 seconds'
  or s.read_status->>'positions' is distinct from 'true' or s.read_status->>'orders' is distinct from 'true'
  or jsonb_typeof(s.positions) is distinct from 'array' or jsonb_typeof(s.orders) is distinct from 'array'
  or jsonb_array_length(s.positions)<>0 or jsonb_array_length(s.orders)<>0
  or exists(select 1 from mt5_account_snapshots newer where newer.account_id=s.account_id and newer.owner_id=s.owner_id and (newer.captured_at,newer.id)>(s.captured_at,s.id))
 then raise exception 'CURRENT_FRESH_FLAT_ACCOUNT_REQUIRED';end if;
 select * into r from account_risk_state where execution_account_id=a.id and customer_id=a.customer_id for update;
 -- No prior same-month baseline means the ordinary observer can establish it.
 if not found or r.month_key<>to_char(s.captured_at at time zone 'UTC','YYYY-MM') then return;end if;
 select coalesce(sum(net_pnl),0) into monthly_net from account_closed_provider_outcomes
  where execution_account_id=a.id and customer_id=a.customer_id and currency=s.currency
   and closed_at>=date_trunc('month',s.captured_at at time zone 'UTC') at time zone 'UTC' and closed_at<=s.captured_at;
 tolerance:=greatest(.01,abs(r.month_open_balance)*.000001);opening:=s.balance-monthly_net;
 if abs(opening-r.month_open_balance)<=tolerance then return;end if;
 select * into h from phase3_mt5_history_state where execution_account_id=a.id and customer_id=a.customer_id;
 if not found or h.snapshot_id<>s.id or h.currency<>s.currency or h.baseline_balance<=0
  or h.covered_from>h.baseline_at or h.covered_to<s.captured_at-interval '60 seconds' or h.covered_to>s.captured_at+interval '5 seconds'
 then raise exception 'PROP_WITHDRAWAL_LEDGER_REQUIRED';end if;
 -- Every monetary component is supplied by the immutable terminal ledger.
 -- Deposits, credits, corrections and unsupported cash movements never rebase
 -- trading performance. MT5 DEAL_TYPE_BALANCE=2, negative only, is a withdrawal.
 if exists(select 1 from phase3_mt5_deals d where d.execution_account_id=a.id and d.customer_id=a.customer_id
  and d.deal_at>=h.baseline_at and d.deal_at<=s.captured_at and (
   jsonb_typeof(d.deal->'type') is distinct from 'number'
   or jsonb_typeof(d.deal->'profit') is distinct from 'number' or jsonb_typeof(d.deal->'commission') is distinct from 'number'
   or jsonb_typeof(d.deal->'swap') is distinct from 'number' or jsonb_typeof(d.deal->'fee') is distinct from 'number'))
 then raise exception 'PROP_WITHDRAWAL_LEDGER_REQUIRED';end if;
 if exists(select 1 from phase3_mt5_deals d where d.execution_account_id=a.id and d.customer_id=a.customer_id
  and d.deal_at>=h.baseline_at and d.deal_at<=s.captured_at and (d.deal->>'type')::numeric not in(0,1)
  and ((d.deal->>'profit')::numeric+(d.deal->>'commission')::numeric+(d.deal->>'swap')::numeric+(d.deal->>'fee')::numeric)<>0
  and ((d.deal->>'type')::numeric<>2 or ((d.deal->>'profit')::numeric+(d.deal->>'commission')::numeric+(d.deal->>'swap')::numeric+(d.deal->>'fee')::numeric)>=0))
 then raise exception 'PROP_WITHDRAWAL_ONLY_RECONCILIATION_REQUIRED';end if;
 select h.baseline_balance+coalesce(sum((deal->>'profit')::numeric+(deal->>'commission')::numeric+(deal->>'swap')::numeric+(deal->>'fee')::numeric),0)
  into reconstructed from phase3_mt5_deals where execution_account_id=a.id and customer_id=a.customer_id and deal_at>=h.baseline_at and deal_at<=s.captured_at;
 if abs(reconstructed-s.balance)>greatest(.01,h.baseline_balance*.000000001) then raise exception 'PROP_WITHDRAWAL_BALANCE_RECONCILIATION_REQUIRED';end if;
 from_at:=greatest(r.observed_at,r.prop_withdrawal_reconciled_at);
 select coalesce(sum((deal->>'profit')::numeric+(deal->>'commission')::numeric+(deal->>'swap')::numeric+(deal->>'fee')::numeric),0)
  into withdrawals from phase3_mt5_deals where execution_account_id=a.id and customer_id=a.customer_id and deal_at>from_at and deal_at<=s.captured_at and (deal->>'type')::numeric=2;
 if withdrawals>=0 or r.month_open_balance+withdrawals<=0 or abs(opening-(r.month_open_balance+withdrawals))>tolerance
 then raise exception 'PROP_WITHDRAWAL_BASELINE_RECONCILIATION_REQUIRED';end if;
 update account_risk_state set month_open_balance=month_open_balance+withdrawals,
  monthly_pnl_pct=monthly_net/(month_open_balance+withdrawals)*100,prop_withdrawal_reconciled_at=s.captured_at,updated_at=clock_timestamp()
  where execution_account_id=a.id and customer_id=a.customer_id;
 insert into phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata)
  values(a.customer_id,a.id,auth.uid(),'PROP_WITHDRAWAL_BASELINE_RECONCILED',jsonb_build_object('snapshot_id',s.id,'withdrawal_amount',-withdrawals,
   'old_month_open_balance',r.month_open_balance,'month_open_balance',r.month_open_balance+withdrawals));
end $$;
revoke all on function public.reconcile_phase3_prop_withdrawal(uuid,bigint) from public,anon,authenticated;
grant execute on function public.reconcile_phase3_prop_withdrawal(uuid,bigint) to service_role;
