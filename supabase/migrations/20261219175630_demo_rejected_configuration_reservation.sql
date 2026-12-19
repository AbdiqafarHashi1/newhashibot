-- Keep the original service-role gate and reservation transitions. Only a
-- previously approved, failed demo setup with no entry can use the new path.
create or replace function public.reconcile_ai_execution_reservations(p_customer uuid,p_account uuid) returns void language plpgsql security invoker set search_path=public,pg_temp as $$begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 update ai_execution_reservations r set state='RELEASED',updated_at=clock_timestamp()
 where r.customer_id=p_customer and r.execution_account_id=p_account and r.state<>'RELEASED' and (
 exists(select 1 from crypto_account_execution_truth t where t.execution_account_id=r.execution_account_id and t.customer_id=r.customer_id and t.execution_plan_id=r.execution_plan_id and t.lifecycle_state='CLOSED')
 or exists(select 1 from mt5_account_execution_truth t where t.execution_account_id=r.execution_account_id and t.customer_id=r.customer_id and t.execution_plan_id=r.execution_plan_id and t.lifecycle_state in('CLOSED','TP2_CLOSED'))
 or (r.state='RESERVED' and exists(select 1 from account_signal_authorization_jobs j where j.decision_id=r.decision_id and j.dispatch_state='EXPIRED' and j.dispatch_claimed_at is null)));
 update ai_execution_reservations r set state=case when j.dispatch_state='SENT' then 'SUBMITTED' else 'UNCERTAIN' end,updated_at=clock_timestamp()
 from account_signal_authorization_jobs j where r.customer_id=p_customer and r.execution_account_id=p_account and j.decision_id=r.decision_id and r.state<>'RELEASED' and j.dispatch_state in('SENT','CLAIMED','UNKNOWN');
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
       bool_and(e.event_type in ('PLAN_ACCEPTED','CLAIM_ACQUIRED','CONFIGURATION_REQUESTED','CONFIGURATION_ACKNOWLEDGED','PLAN_REJECTED'))
       and count(*) filter(where e.event_type='CONFIGURATION_REQUESTED' and e.payload->>'normalized_status'='SET_LEVERAGE')=1
       and count(*) filter(where e.event_type='PLAN_REJECTED')=1
       and max(e.sequence)=max(e.sequence) filter(where e.event_type='PLAN_REJECTED'
         and e.payload#>>'{error,message}'='BYBIT_LEVERAGE_NOT_CONFIRMED'))
   and not exists (select 1 from public.crypto_account_execution_truth t
     where t.execution_account_id=a.id and (t.execution_plan_id=r.execution_plan_id or t.signal_id=r.signal_id))
   and not exists (select 1 from public.execution_orders o where o.customer_id=a.customer_id and o.account_id=a.account_id
     and o.execution_provider=a.provider and o.environment=a.environment
     and (o.raw_exchange_response->>'certified_execution_plan_id'=r.execution_plan_id
       or o.raw_exchange_response#>>'{ai_management,opportunityId}'=r.signal_id::text or o.signal_id=r.signal_id));
end$$;
