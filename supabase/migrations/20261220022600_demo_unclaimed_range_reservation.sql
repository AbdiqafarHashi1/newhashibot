-- A range check can fail after dispatch but before the certified claim.
-- No execution attempt or rejection event exists in that case. Reconcile
-- only at the normal account boundary, after expiry and fresh flat proof.
do $patch$
declare
  fn text := pg_get_functiondef('public.reconcile_ai_execution_reservations(uuid,uuid)'::regprocedure);
  anchor text := ' -- A certified demo configuration rejection happens before the order';
  addition text := $sql$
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
   and d.decision_evidence#>'{aiAdmission,demoSignalSampling}'=hashibot_private.ai_demo_signal_mirror_scope(a)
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
$sql$;
begin
 if strpos(fn,addition)>0 then return; end if;
 if array_length(string_to_array(fn,anchor),1) is distinct from 2
    or strpos(fn,'SERVICE_ROLE_REQUIRED')=0 or strpos(fn,'AI_DEMO_NATIVE_BOOK_DEPTH_INSUFFICIENT')=0 then
   raise exception 'Unexpected reservation reconciler version';
 end if;
 execute replace(fn,anchor,addition||anchor);
end
$patch$;
