-- An owner demo can acquire the runtime lease and record its submission
-- intent, then fail the local capacity check before transport. If another
-- reconciliation saw CLAIMED, it will have marked the reservation UNCERTAIN.
-- Only an exact terminal rejection and later flat proof can clear that state.
do $patch$
declare
  fn text := pg_get_functiondef('public.reconcile_ai_execution_reservations(uuid,uuid)'::regprocedure);
  anchor text := ' -- A certified demo configuration rejection happens before the order';
  addition text := $sql$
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
$sql$;
begin
 if strpos(fn,addition)>0 then return; end if;
 if array_length(string_to_array(fn,anchor),1) is distinct from 2
    or strpos(fn,'SECURITY DEFINER')>0 or strpos(fn,'SERVICE_ROLE_REQUIRED')=0 or strpos(fn,'hashibot_private.owner_demo_grant_matches(')=0 then
   raise exception 'Unexpected reservation reconciler version';
 end if;
 execute replace(fn,anchor,addition||anchor);
end
$patch$;
