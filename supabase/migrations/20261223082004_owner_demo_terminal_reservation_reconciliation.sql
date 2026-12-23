-- Only extend the existing service-only invoker. Abort on any baseline drift.
do $verify$
begin
 if (select md5(prosrc) from pg_catalog.pg_proc where oid='public.reconcile_ai_execution_reservations(uuid,uuid)'::regprocedure and not prosecdef)
   is distinct from 'e3515f6f8d210bf5d0dd53308191bef5'
 or (select md5(prosrc) from pg_catalog.pg_proc where oid='hashibot_private.owner_demo_grant_matches(uuid,uuid,text)'::regprocedure)
   is distinct from 'a8d208f8560430cc33e9e3744dd8d416'
 or (select md5(prosrc) from pg_catalog.pg_proc where oid='hashibot_private.ai_demo_signal_mirror_scope(public.connected_execution_accounts)'::regprocedure)
   is distinct from 'a1185afdd09246e4a8f22cc01b7ac1e2'
 then raise exception 'OWNER_DEMO_PRECONDITIONS_CHANGED'; end if;
end
$verify$;
CREATE OR REPLACE FUNCTION public.reconcile_ai_execution_reservations(p_customer uuid, p_account uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 update ai_execution_reservations r set state='RELEASED',updated_at=clock_timestamp()
 where r.customer_id=p_customer and r.execution_account_id=p_account and r.state<>'RELEASED' and (
 exists(select 1 from crypto_account_execution_truth t where t.execution_account_id=r.execution_account_id and t.customer_id=r.customer_id and t.execution_plan_id=r.execution_plan_id and t.lifecycle_state='CLOSED')
 or exists(select 1 from mt5_account_execution_truth t where t.execution_account_id=r.execution_account_id and t.customer_id=r.customer_id and t.execution_plan_id=r.execution_plan_id and t.lifecycle_state in('CLOSED','TP2_CLOSED'))
 or (r.state='RESERVED' and exists(select 1 from account_signal_authorization_jobs j where j.decision_id=r.decision_id and j.dispatch_state='EXPIRED' and j.dispatch_claimed_at is null)));
 update ai_execution_reservations r set state=case when j.dispatch_state='SENT' then 'SUBMITTED' else 'UNCERTAIN' end,updated_at=clock_timestamp()
 from account_signal_authorization_jobs j where r.customer_id=p_customer and r.execution_account_id=p_account and j.decision_id=r.decision_id and r.state<>'RELEASED' and j.dispatch_state in('SENT','CLAIMED','UNKNOWN');

 -- Owner demo preclaim range rejection v1
 update public.ai_execution_reservations r set state='RELEASED',updated_at=clock_timestamp()
 from public.connected_execution_accounts a
 join public.hashibot_profiles h on h.id=a.customer_id and h.role='admin'
 join public.account_signal_authorization_jobs j on j.execution_account_id=a.id and j.customer_id=a.customer_id
 join public.execution_account_policy_decisions d on d.id=j.decision_id and d.customer_id=a.customer_id
   and d.execution_account_id=a.id and d.signal_id=j.signal_id and d.policy_version=a.policy_version
 join public.ai_opportunity_plans s on s.id=j.signal_id and s.mode='PUBLISH' and s.plan->>'market'='crypto'
 join public.execution_account_runtime_proof p on p.customer_id=a.customer_id and p.account_id=a.account_id
   and p.provider=a.provider and p.environment=a.environment and p.execution_instance_id=a.execution_instance_id
   and p.credential_ref=a.credential_ref
 where a.id=p_account and a.customer_id=p_customer and a.account_mode='PERSONAL'
   and a.launch_archived_at is null and a.enabled and a.monitor_enabled
   and r.customer_id=a.customer_id and r.execution_account_id=a.id and r.signal_id=s.id
   and r.state='RESERVED' and r.decision_id=d.id and d.decision in ('ALLOW','REDUCE')
   and hashibot_private.owner_demo_grant_matches(a.id,a.customer_id,d.id)
   and d.decision_evidence#>'{aiAdmission,demoSignalSampling}' @> jsonb_build_object(
     'schema','ai-demo-signal-mirror/v1','mode','SAMPLE_ALL_PUBLISHED','provider',upper(a.provider),
     'environment',upper(a.environment),'accountId',a.id,'customerId',a.customer_id,
     'approvedBy',a.customer_id,'providerAccountIdentity',a.provider_account_identity)
   and j.state='RECORDED' and j.dispatch_state='FAILED' and j.dispatch_claimed_at is not null
   and j.last_error='AI_STRATEGY_GPT_ENTRY_RANGE_INVALID'
   and j.dispatch_receipt=jsonb_build_object('success',false,'reason',j.last_error,
       'canonical_state',null,'execution_plan_id',r.execution_plan_id)
   and p.monitor_status='healthy' and p.observed_at>j.updated_at+interval '5 minutes'
   and p.observed_at between clock_timestamp()-interval '90 seconds' and clock_timestamp()
   and p.account_state @> '{"flat_verified":true,"native_reads":{"positions":true,"orders":true}}'
   and ((a.provider='bybit' and a.environment='demo'
     and p.account_state#>'{bybit_snapshot,positions}'='[]'::jsonb
     and p.account_state#>'{bybit_snapshot,orders}'='[]'::jsonb)
    or (a.provider='binance' and a.environment='testnet'
     and p.account_state->'open_binance_positions'='[]'::jsonb
     and p.account_state->'open_binance_orders'='[]'::jsonb
     and p.account_state->>'open_positions_count'='0'))
   and (select count(*)=1 and bool_and(coalesce(
       b.execution_attempt is null and b.execution_plan->>'status'='PLANNED'
       and b.execution_plan->>'execution_plan_id'=r.execution_plan_id
       and b.execution_plan#>>'{routing,account_id}'=a.id::text
       and b.execution_plan#>>'{routing,environment}'=upper(a.environment)
       and b.execution_plan->>'provider'=upper(a.provider)
       and b.execution_plan#>>'{ai_management,opportunityId}'=s.id::text
       and b.execution_plan#>>'{ai_management,planHash}'=s.plan_hash
       and b.execution_plan#>>'{risk_decision,decision_id}'=r.decision_id,false))
     from public.certified_runtime_artifacts b where b.account_id=a.id::text
       and (b.execution_plan->>'execution_plan_id'=r.execution_plan_id
         or b.execution_plan#>>'{ai_management,opportunityId}'=s.id::text))
   and not exists (select 1 from public.certified_runtime_events e
     where e.account_id=a.id::text and e.execution_plan_id=r.execution_plan_id)
   and not exists (select 1 from public.crypto_account_execution_truth t
     where t.execution_account_id=a.id and (t.execution_plan_id=r.execution_plan_id or t.signal_id=s.id))
   and not exists (select 1 from public.execution_orders o where o.customer_id=a.customer_id and o.account_id=a.account_id
     and o.execution_provider=a.provider and o.environment=a.environment
     and (o.raw_exchange_response->>'certified_execution_plan_id'=r.execution_plan_id
       or o.raw_exchange_response#>>'{ai_management,opportunityId}'=s.id::text or o.signal_id=s.id));

 -- Owner demo terminal capacity rejection v1
 update public.ai_execution_reservations r set state='RELEASED',updated_at=clock_timestamp()
 from public.connected_execution_accounts a
 join public.hashibot_profiles h on h.id=a.customer_id and h.role='admin'
 join public.account_signal_authorization_jobs j on j.execution_account_id=a.id and j.customer_id=a.customer_id
 join public.execution_account_policy_decisions d on d.id=j.decision_id and d.customer_id=a.customer_id
   and d.execution_account_id=a.id and d.signal_id=j.signal_id and d.policy_version=a.policy_version
 join public.ai_opportunity_plans s on s.id=j.signal_id and s.mode='PUBLISH' and s.plan->>'market'='crypto'
 join public.execution_account_runtime_proof p on p.customer_id=a.customer_id and p.account_id=a.account_id
   and p.provider=a.provider and p.environment=a.environment and p.execution_instance_id=a.execution_instance_id
   and p.credential_ref=a.credential_ref
 where a.id=p_account and a.customer_id=p_customer and a.account_mode='PERSONAL'
   and a.launch_archived_at is null and a.enabled and a.monitor_enabled
   and r.customer_id=a.customer_id and r.execution_account_id=a.id and r.signal_id=s.id
   and r.state in ('RESERVED','UNCERTAIN') and r.decision_id=d.id and d.decision in ('ALLOW','REDUCE')
   and hashibot_private.owner_demo_grant_matches(a.id,a.customer_id,d.id)
   and d.decision_evidence#>'{aiAdmission,demoSignalSampling}' @> jsonb_build_object(
     'schema','ai-demo-signal-mirror/v1','mode','SAMPLE_ALL_PUBLISHED','provider',upper(a.provider),
     'environment',upper(a.environment),'accountId',a.id,'customerId',a.customer_id,
     'approvedBy',a.customer_id,'providerAccountIdentity',a.provider_account_identity)
   and j.state='RECORDED' and j.dispatch_state='FAILED' and j.dispatch_claimed_at is not null
   and j.last_error='FAILED'
   and j.dispatch_receipt=jsonb_build_object('success',false,'reason',null,
       'canonical_state','REJECTED','execution_plan_id',r.execution_plan_id)
   and p.monitor_status='healthy' and p.observed_at>j.updated_at+interval '5 minutes'
   and p.observed_at between clock_timestamp()-interval '90 seconds' and clock_timestamp()
   and p.account_state @> '{"flat_verified":true,"native_reads":{"positions":true,"orders":true}}'
   and ((a.provider='bybit' and a.environment='demo'
     and p.account_state#>'{bybit_snapshot,positions}'='[]'::jsonb
     and p.account_state#>'{bybit_snapshot,orders}'='[]'::jsonb)
    or (a.provider='binance' and a.environment='testnet'
     and p.account_state->'open_binance_positions'='[]'::jsonb
     and p.account_state->'open_binance_orders'='[]'::jsonb
     and p.account_state->>'open_positions_count'='0'))
   and (select count(*)=1 and bool_and(coalesce(
       b.execution_attempt->>'execution_plan_id'=r.execution_plan_id
       and case when pg_input_is_valid(b.execution_attempt->>'lease_expires_at','timestamptz')
         then isfinite((b.execution_attempt->>'lease_expires_at')::timestamptz)
           and (b.execution_attempt->>'lease_expires_at')::timestamptz<p.observed_at else false end
       and b.execution_plan->>'status'='PLANNED'
       and b.execution_plan->>'execution_plan_id'=r.execution_plan_id
       and b.execution_plan#>>'{routing,account_id}'=a.id::text
       and b.execution_plan#>>'{routing,environment}'=upper(a.environment)
       and b.execution_plan->>'provider'=upper(a.provider)
       and b.execution_plan#>>'{ai_management,opportunityId}'=s.id::text
       and b.execution_plan#>>'{ai_management,planHash}'=s.plan_hash
       and b.execution_plan#>>'{risk_decision,decision_id}'=r.decision_id,false))
     from public.certified_runtime_artifacts b where b.account_id=a.id::text
       and (b.execution_plan->>'execution_plan_id'=r.execution_plan_id
         or b.execution_plan#>>'{ai_management,opportunityId}'=s.id::text))
   and exists (select 1 from public.certified_runtime_events e
     where e.account_id=a.id::text and e.execution_plan_id=r.execution_plan_id
     group by e.execution_plan_id
     having array_agg(e.event_type::text order by e.sequence)=array[
        'PLAN_ACCEPTED','CLAIM_ACQUIRED','CONFIGURATION_REQUESTED','CONFIGURATION_ACKNOWLEDGED',
        'CONFIGURATION_REQUESTED','CONFIGURATION_ACKNOWLEDGED','ENTRY_SUBMISSION_REQUESTED','ENTRY_REJECTED']
       and count(distinct e.sequence)=8
       and count(*) filter(where e.event_type='ENTRY_SUBMISSION_REQUESTED' and e.normalized_status='submitted'
         and e.payload->>'provider_order_id' is null)=1
       and count(*) filter(where e.event_type='ENTRY_REJECTED' and e.normalized_status='rejected'
         and e.payload->>'provider_order_id' is null
         and e.payload#>>'{error,message}' in (
           'AI_NATIVE_CAPACITY_REVALIDATION_REQUIRED','AI_PHYSICAL_POSITION_CAPACITY_REACHED'))=1)
   and not exists (select 1 from public.crypto_account_execution_truth t
     where t.execution_account_id=a.id and (t.execution_plan_id=r.execution_plan_id or t.signal_id=s.id))
   and not exists (select 1 from public.execution_orders o where o.customer_id=a.customer_id and o.account_id=a.account_id
     and o.execution_provider=a.provider and o.environment=a.environment
     and (o.raw_exchange_response->>'certified_execution_plan_id'=r.execution_plan_id
       or o.raw_exchange_response#>>'{ai_management,opportunityId}'=s.id::text or o.signal_id=s.id));
 -- A certified demo configuration rejection happens before the order
 -- transport. FAILED alone cannot distinguish it from an uncertain entry.
 update public.ai_execution_reservations r set state='RELEASED',updated_at=clock_timestamp()
 from public.connected_execution_accounts a
 join public.hashibot_profiles h on h.id=a.customer_id and h.role='admin'
 join public.account_signal_authorization_jobs j on j.execution_account_id=a.id and j.customer_id=a.customer_id
 join public.execution_account_policy_decisions d on d.id=j.decision_id and d.execution_account_id=a.id
   and d.customer_id=a.customer_id and d.signal_id=j.signal_id and d.policy_version=a.policy_version
 join public.execution_account_runtime_proof p on p.customer_id=a.customer_id and p.account_id=a.account_id
   and p.provider=a.provider and p.environment=a.environment and p.execution_instance_id=a.execution_instance_id
   and p.credential_ref=a.credential_ref
 where a.id=p_account and a.customer_id=p_customer and a.provider='bybit' and a.environment='demo'
   and a.account_mode='PERSONAL' and a.launch_archived_at is null and a.enabled and a.monitor_enabled
   and r.execution_account_id=a.id and r.customer_id=a.customer_id and r.signal_id=j.signal_id
   and r.decision_id=d.id and r.state='RESERVED' and d.decision in ('ALLOW','REDUCE')
   and d.decision_evidence#>'{aiAdmission,demoSignalSampling}' @> jsonb_build_object(
     'schema','ai-demo-signal-mirror/v1','mode','SAMPLE_ALL_PUBLISHED','provider','BYBIT','environment','DEMO',
     'accountId',a.id,'customerId',a.customer_id,'approvedBy',a.customer_id,'providerAccountIdentity',a.provider_account_identity)
   and j.state='RECORDED' and j.dispatch_state='FAILED' and j.dispatch_claimed_at is not null
   and j.dispatch_receipt @> jsonb_build_object('success',false,'canonical_state','REJECTED','execution_plan_id',r.execution_plan_id)
   and not (j.dispatch_receipt ? 'entry_timing')
   and p.monitor_status='healthy' and p.observed_at>j.updated_at
   and p.observed_at between clock_timestamp()-interval '90 seconds' and clock_timestamp()
   and p.account_state @> '{"flat_verified":true,"native_reads":{"positions":true,"orders":true}}'
   and p.account_state#>'{bybit_snapshot,positions}'='[]'::jsonb
   and p.account_state#>'{bybit_snapshot,orders}'='[]'::jsonb
   and exists (select 1 from public.certified_runtime_artifacts b where b.account_id=a.id::text
     and b.execution_plan->>'execution_plan_id'=r.execution_plan_id
     and b.execution_plan#>>'{ai_management,opportunityId}'=r.signal_id::text
     and b.execution_plan#>>'{risk_decision,decision_id}'=r.decision_id
     and b.execution_attempt->>'execution_plan_id'=r.execution_plan_id
     and (b.execution_attempt->>'lease_expires_at')::timestamptz<p.observed_at)
   and exists (select 1 from public.certified_runtime_events e
     where e.account_id=a.id::text and e.execution_plan_id=r.execution_plan_id
     group by e.execution_plan_id having
       (bool_and(e.event_type in ('PLAN_ACCEPTED','CLAIM_ACQUIRED','CONFIGURATION_REQUESTED','CONFIGURATION_ACKNOWLEDGED','PLAN_REJECTED'))
       and count(*) filter(where e.event_type='CONFIGURATION_REQUESTED' and e.payload->>'normalized_status'='SET_LEVERAGE')=1
       and count(*) filter(where e.event_type='PLAN_REJECTED')=1
       and max(e.sequence)=max(e.sequence) filter(where e.event_type='PLAN_REJECTED'
         and e.payload#>>'{error,message}'='BYBIT_LEVERAGE_NOT_CONFIRMED'))
       or
       (bool_and(e.event_type in ('PLAN_ACCEPTED','CLAIM_ACQUIRED','CONFIGURATION_REQUESTED','CONFIGURATION_ACKNOWLEDGED','ENTRY_SUBMISSION_REQUESTED','ENTRY_REJECTED'))
       and count(*) filter(where e.event_type='ENTRY_SUBMISSION_REQUESTED')=1
       and count(*) filter(where e.event_type='ENTRY_REJECTED')=1
       and max(e.sequence)=max(e.sequence) filter(where e.event_type='ENTRY_REJECTED' and e.normalized_status='rejected'
         and e.payload->>'provider_order_id' is null
         and e.payload#>>'{error,message}' in (
           'phase_f_truth_binding_failed:PHASE_D_QUANTITY_LINEAGE_MISMATCH',
           'AI_CURRENT_NATIVE_SIZE_OR_LIQUIDITY_REQUIRED',
           'AI_DEMO_NATIVE_GRID_CHANGED','AI_DEMO_NATIVE_ORDER_SIZE_INVALID','AI_DEMO_NATIVE_BOOK_DEPTH_INSUFFICIENT'))))
   and not exists (select 1 from public.crypto_account_execution_truth t
     where t.execution_account_id=a.id and (t.execution_plan_id=r.execution_plan_id or t.signal_id=r.signal_id))
   and not exists (select 1 from public.execution_orders o where o.customer_id=a.customer_id and o.account_id=a.account_id
     and o.execution_provider=a.provider and o.environment=a.environment
     and (o.raw_exchange_response->>'certified_execution_plan_id'=r.execution_plan_id
       or o.raw_exchange_response#>>'{ai_management,opportunityId}'=r.signal_id::text or o.signal_id=r.signal_id));
 -- Owner sandbox terminal failures without an entry. Other open symbols
 -- stay fully reserved. A generic failure or a missing receipt cannot qualify.
 if exists (select from public.ai_execution_reservations rr join public.account_signal_authorization_jobs jj
            on jj.customer_id=rr.customer_id and jj.execution_account_id=rr.execution_account_id
            and jj.signal_id=rr.signal_id and jj.decision_id=rr.decision_id
           where rr.execution_account_id=p_account and rr.customer_id=p_customer and rr.state='RESERVED'
             and jj.dispatch_state='FAILED' and jj.last_error='FAILED'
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
   join public.ai_opportunity_plans s on s.id=r.signal_id and s.mode='PUBLISH' and s.plan->>'market'='crypto' and s.plan->>'sourceSymbol'=r.canonical_symbol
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
     and r.state='RESERVED' and j.dispatch_state='FAILED' and j.last_error='FAILED'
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
     and exists (select 1 from public.certified_runtime_events e where e.account_id=a.id::text and e.execution_plan_id=r.execution_plan_id
       group by e.execution_plan_id having count(distinct e.sequence)=count(*) and count(*) filter(where e.event_type='CONFIGURATION_REQUESTED' and e.payload->>'normalized_status'='SET_LEVERAGE')=1
         and count(e.payload->>'provider_order_id') filter(where e.event_type in('ENTRY_SUBMISSION_REQUESTED','ENTRY_REJECTED','PLAN_REJECTED'))=0
         and (
            (a.provider='binance' and array_agg(e.event_type::text order by e.sequence)=array[
              'PLAN_ACCEPTED','CLAIM_ACQUIRED','CONFIGURATION_REQUESTED','CONFIGURATION_ACKNOWLEDGED','CONFIGURATION_REQUESTED','PLAN_REJECTED']
             and count(*) filter(where e.event_type='PLAN_REJECTED' and e.normalized_status='rejected'
                    and e.payload#>>'{error,message}'='BINANCE_LEVERAGE_NOT_CONFIRMED')=1)
            or (a.provider='bybit' and array_agg(e.event_type::text order by e.sequence)=array[
              'PLAN_ACCEPTED','CLAIM_ACQUIRED','CONFIGURATION_REQUESTED','CONFIGURATION_ACKNOWLEDGED',
              'CONFIGURATION_REQUESTED','CONFIGURATION_ACKNOWLEDGED','ENTRY_SUBMISSION_REQUESTED','ENTRY_REJECTED']
             and count(*) filter(where e.event_type='ENTRY_SUBMISSION_REQUESTED' and e.normalized_status='submitted')=1
             and count(*) filter(where e.event_type='ENTRY_REJECTED' and e.normalized_status='rejected' and e.payload#>>'{error,message}' in
                ('AI_BYBIT_ENTRY_DEPTH_LIMIT','phase_f_truth_binding_failed:CRYPTO_ACCOUNT_RECONCILIATION_REQUIRED'))=1)
         ))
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
end$function$;
do $verify$
begin
 if has_function_privilege('anon','public.reconcile_ai_execution_reservations(uuid,uuid)','EXECUTE')
 or has_function_privilege('authenticated','public.reconcile_ai_execution_reservations(uuid,uuid)','EXECUTE')
 or not has_function_privilege('service_role','public.reconcile_ai_execution_reservations(uuid,uuid)','EXECUTE')
 then raise exception 'OWNER_DEMO_RPC_PRIVILEGE_DRIFT';end if;
end
$verify$;
