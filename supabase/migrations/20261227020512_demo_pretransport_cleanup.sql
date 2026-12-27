-- Private review only. No account mutation occurs on installation.
begin;
do $change$
declare target regprocedure := 'public.reconcile_ai_execution_reservations(uuid,uuid)'::regprocedure;
 body text;
begin
 select prosrc into body from pg_catalog.pg_proc where oid=target and not prosecdef;
 if md5(body) is distinct from '2b0b8d78d3a83618e557093c0a09a9b6'
 or (select md5(prosrc) from pg_catalog.pg_proc where oid='hashibot_private.owner_demo_grant_matches(uuid,uuid,text)'::regprocedure)
    is distinct from 'a8d208f8560430cc33e9e3744dd8d416'
 or (select md5(prosrc) from pg_catalog.pg_proc where oid='hashibot_private.ai_demo_signal_mirror_scope(public.connected_execution_accounts)'::regprocedure)
    is distinct from 'a1185afdd09246e4a8f22cc01b7ac1e2'
 then raise exception 'OWNER_RECONCILER_BASELINE_CHANGED'; end if;
 if has_function_privilege('anon',target,'execute') or has_function_privilege('authenticated',target,'execute')
 or not has_function_privilege('service_role',target,'execute') then raise exception 'OWNER_RECONCILER_PRIVILEGE_DRIFT';end if;
 execute replace(pg_get_functiondef(target),body,left(body,-3)||$extension$ -- Verified local declines on approved owner sandboxes only.
 if exists (select from public.ai_execution_reservations rr join public.account_signal_authorization_jobs jj
            on jj.customer_id=rr.customer_id and jj.execution_account_id=rr.execution_account_id
            and jj.signal_id=rr.signal_id and jj.decision_id=rr.decision_id
           where rr.execution_account_id=p_account and rr.customer_id=p_customer and rr.state='RESERVED'
             and jj.dispatch_state='FAILED' and jj.last_error in ('FAILED','AI_ENTRY_REFERENCE_EXPIRED_OR_CHANGED','AI_STRATEGY_GPT_ENTRY_RANGE_INVALID','AI_BYBIT_ENTRY_DEPTH_LIMIT','AI_BINANCE_FRESH_BOOK_OR_DEPTH_REQUIRED')
             and hashibot_private.owner_demo_grant_matches(p_account,p_customer,rr.decision_id))
 then
  perform 1 from public.connected_execution_accounts ca
    where ca.id=p_account and ca.customer_id=p_customer and ca.account_mode='PERSONAL'
     and ((ca.provider='bybit' and ca.environment='demo') or (ca.provider='binance' and ca.environment='testnet'))
    for update;
  if found then
   with verified_empty as materialized (
   select r.decision_id, a.id as acct, a.customer_id as cust, a.provider, r.canonical_symbol, r.execution_plan_id, r.signal_id, r.state as old_state, j.dispatch_state
   from public.connected_execution_accounts a
   join public.hashibot_profiles h on h.id=a.customer_id and h.role='admin'
   join public.ai_execution_reservations r on r.execution_account_id=a.id and r.customer_id=a.customer_id and r.state<>'RELEASED'
   join public.account_signal_authorization_jobs j on j.execution_account_id=a.id and j.customer_id=a.customer_id and j.decision_id=r.decision_id and j.signal_id=r.signal_id
   join public.execution_account_policy_decisions d on d.execution_account_id=a.id and d.customer_id=a.customer_id and d.id=r.decision_id and d.signal_id=r.signal_id and d.policy_version=a.policy_version
   join public.ai_opportunity_plans s on s.id=r.signal_id and s.mode='PUBLISH' and (s.plan->>'market'='crypto' or (s.plan->>'market'='forex' and (a.provider='bybit' or (a.provider='binance' and a.environment='testnet' and s.plan->>'origin'='STRATEGY_GPT' and s.plan->>'symbol'=s.plan->>'sourceSymbol')) and r.canonical_symbol in ('XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT'))) and s.plan->>'sourceSymbol'=r.canonical_symbol
   join public.execution_account_runtime_proof p on p.customer_id=a.customer_id and p.account_id=a.account_id and p.provider=a.provider and p.environment=a.environment and p.execution_instance_id=a.execution_instance_id and p.credential_ref=a.credential_ref
   where a.id=p_account and a.customer_id=p_customer and a.account_mode='PERSONAL' and a.launch_archived_at is null and a.enabled and a.monitor_enabled
     and ((a.provider='bybit' and a.environment='demo') or (a.provider='binance' and a.environment='testnet'))
     and d.decision in ('ALLOW','REDUCE') and j.state='RECORDED' and j.dispatch_claimed_at is not null
     and hashibot_private.owner_demo_grant_matches(a.id,a.customer_id,d.id)
     and r.provider_symbol=r.canonical_symbol and r.canonical_symbol ~ '^[A-Z0-9]{2,20}USDT$'
     and p.monitor_status='healthy' and p.observed_at between clock_timestamp()-interval '60 seconds' and clock_timestamp()
     and p.observed_at>j.updated_at and p.account_state @> '{"native_reads":{"positions":true,"orders":true}}'::jsonb
     and case when a.provider='bybit' then
       p.account_state#>>'{bybit_snapshot,schema}'='bybit-signed-account-snapshot/v1'
       and jsonb_typeof(p.account_state#>'{bybit_snapshot,positions}')='array' and jsonb_typeof(p.account_state#>'{bybit_snapshot,orders}')='array'
       and not exists (select from jsonb_array_elements((p.account_state#>'{bybit_snapshot,positions}') || (p.account_state#>'{bybit_snapshot,orders}')) z where coalesce(z->>'symbol','') !~ '^[A-Z0-9]{2,20}USDT$' or z->>'symbol'=r.provider_symbol)
     else
       jsonb_typeof(p.account_state->'open_binance_positions')='array' and jsonb_typeof(p.account_state->'open_binance_orders')='array'
       and p.account_state->>'open_positions_count'=jsonb_array_length(p.account_state->'open_binance_positions')::text
       and not exists (select from jsonb_array_elements((p.account_state->'open_binance_positions') || (p.account_state->'open_binance_orders')) z where coalesce(z->>'symbol','') !~ '^[A-Z0-9]{2,20}USDT$' or z->>'symbol'=r.provider_symbol)
     end
     and not exists (select from public.crypto_account_execution_truth t where t.customer_id=a.customer_id and t.execution_account_id=a.id and t.symbol=r.provider_symbol and t.lifecycle_state is distinct from 'CLOSED' and t.lifecycle_state is distinct from 'REJECTED')
     and r.state='RESERVED' and j.dispatch_state='FAILED'
     and p.observed_at>j.updated_at+interval '90 seconds'
     and (
       -- No dispatch attempt. A named local rejection, exact receipt and no event.
       (j.last_error in ('AI_ENTRY_REFERENCE_EXPIRED_OR_CHANGED','AI_STRATEGY_GPT_ENTRY_RANGE_INVALID',
                         'AI_BYBIT_ENTRY_DEPTH_LIMIT','AI_BINANCE_FRESH_BOOK_OR_DEPTH_REQUIRED')
        and (j.last_error<>'AI_BYBIT_ENTRY_DEPTH_LIMIT' or a.provider='bybit')
        and (j.last_error<>'AI_BINANCE_FRESH_BOOK_OR_DEPTH_REQUIRED' or a.provider='binance')
        and j.dispatch_receipt=jsonb_build_object('success',false,'canonical_state',null,'reason',j.last_error,'execution_plan_id',r.execution_plan_id)
        and not exists(select from public.certified_runtime_events e where e.account_id=a.id::text and e.execution_plan_id=r.execution_plan_id)
        and (select count(*)=1 and bool_and(coalesce(b.execution_attempt is null
           and b.execution_plan->>'status'='PLANNED'
           and b.execution_plan->>'execution_plan_id'=r.execution_plan_id
           and b.execution_plan#>>'{routing,account_id}'=a.id::text
           and b.execution_plan#>>'{routing,environment}'=upper(a.environment)
           and b.execution_plan#>>'{routing,provider_symbol}'=r.provider_symbol
           and b.execution_plan->>'provider'=upper(a.provider)
           and b.execution_plan#>>'{ai_management,opportunityId}'=s.id::text
           and b.execution_plan#>>'{ai_management,planHash}'=s.plan_hash
           and b.execution_plan#>>'{risk_decision,decision_id}'=r.decision_id,false))
         from public.certified_runtime_artifacts b where b.account_id=a.id::text
         and (b.execution_plan->>'execution_plan_id'=r.execution_plan_id or b.execution_plan#>>'{ai_management,opportunityId}'=s.id::text)))
       or (
       -- The logical submission event is recorded before the pre-transport checks.
       -- A timestamp in the actual transport receipt invalidates exact equality.
       j.last_error='FAILED'
     and j.dispatch_receipt=jsonb_build_object('success',false,'reason',null,'canonical_state','REJECTED','execution_plan_id',r.execution_plan_id)
     and (select count(*)=1 and bool_and(coalesce(
           b.execution_attempt->>'execution_plan_id'=r.execution_plan_id
           and case when pg_input_is_valid(b.execution_attempt->>'lease_expires_at','timestamptz')
             then isfinite((b.execution_attempt->>'lease_expires_at')::timestamptz)
                and (b.execution_attempt->>'lease_expires_at')::timestamptz<p.observed_at else false end
           and b.execution_plan->>'status'='PLANNED'
           and b.execution_plan->>'execution_plan_id'=r.execution_plan_id
           and b.execution_plan#>>'{routing,account_id}'=a.id::text
           and b.execution_plan#>>'{routing,environment}'=upper(a.environment)
           and b.execution_plan#>>'{routing,provider_symbol}'=r.provider_symbol
           and b.execution_plan->>'provider'=upper(a.provider)
           and b.execution_plan#>>'{ai_management,opportunityId}'=s.id::text
           and b.execution_plan#>>'{ai_management,planHash}'=s.plan_hash
           and b.execution_plan#>>'{risk_decision,decision_id}'=r.decision_id,false))
         from public.certified_runtime_artifacts b where b.account_id=a.id::text
         and (b.execution_plan->>'execution_plan_id'=r.execution_plan_id or b.execution_plan#>>'{ai_management,opportunityId}'=s.id::text))

       and exists(select 1 from public.certified_runtime_events e
        where e.account_id=a.id::text and e.execution_plan_id=r.execution_plan_id
        group by e.execution_plan_id having count(distinct e.sequence)=8
         and array_agg(e.event_type::text order by e.sequence)=array[
           'PLAN_ACCEPTED','CLAIM_ACQUIRED','CONFIGURATION_REQUESTED','CONFIGURATION_ACKNOWLEDGED',
           'CONFIGURATION_REQUESTED','CONFIGURATION_ACKNOWLEDGED','ENTRY_SUBMISSION_REQUESTED','ENTRY_REJECTED']
         and count(*) filter(where e.event_type='CONFIGURATION_REQUESTED' and e.payload->>'normalized_status'='SET_LEVERAGE')=1
         and count(*) filter(where e.event_type='ENTRY_SUBMISSION_REQUESTED' and e.normalized_status='submitted')=1
         and count(*) filter(where e.event_type in ('ENTRY_SUBMISSION_REQUESTED','ENTRY_REJECTED') and (
           e.payload->>'provider_order_id' is not null or e.payload->>'provider_position_id' is not null
           or e.payload->>'filled_quantity' is not null or e.payload->>'average_fill_price' is not null))=0
         and count(*) filter(where e.event_type='ENTRY_REJECTED' and e.normalized_status='rejected'
           and e.payload->>'request_timestamp' is null and e.payload->'redacted_provider_evidence'='{}'::jsonb
           and (e.payload#>>'{error,message}' in ('AI_PHYSICAL_POSITION_CAPACITY_REACHED','AI_NATIVE_CAPACITY_REVALIDATION_REQUIRED',
              'phase_f_truth_binding_failed:CRYPTO_ACCOUNT_RECONCILIATION_REQUIRED')
            or (a.provider='binance' and e.payload#>>'{error,message}'='AI_BINANCE_FRESH_BOOK_OR_DEPTH_REQUIRED')
            or (a.provider='bybit' and e.payload#>>'{error,message}' in ('AI_STRATEGY_GPT_ENTRY_RANGE_INVALID','AI_BYBIT_ENTRY_DEPTH_LIMIT'))))=1))
     )
     and not exists (select from public.crypto_account_execution_truth t where t.execution_account_id=a.id
              and (t.execution_plan_id=r.execution_plan_id or t.signal_id=s.id or t.decision_id=r.decision_id))
     and not exists (select from public.execution_orders o where o.customer_id=a.customer_id and o.account_id=a.account_id
              and o.execution_provider=a.provider and lower(o.environment)=a.environment
              and (o.raw_exchange_response->>'certified_execution_plan_id'=r.execution_plan_id
                 or o.raw_exchange_response#>>'{ai_management,opportunityId}'=s.id::text or o.signal_id=s.id))
    )
    update public.ai_execution_reservations rr
       set state='RELEASED',updated_at=clock_timestamp()
      from verified_empty v
     where rr.execution_account_id=v.acct and rr.customer_id=v.cust
       and rr.signal_id=v.signal_id and rr.decision_id=v.decision_id and rr.execution_plan_id=v.execution_plan_id
       and rr.state='RESERVED';
  end if;
 end if;
end$extension$);
 if position('Verified local declines' in (select prosrc from pg_proc where oid=target))=0 then raise exception 'PATCH_NOT_INSTALLED';end if;
end
$change$;
commit;
