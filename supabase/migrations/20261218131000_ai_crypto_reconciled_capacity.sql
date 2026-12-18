-- A protected AI position may share its account only after the existing native
-- reservation authority revalidates current position, portfolio and symbol caps.
-- Legacy entries and every unresolved/protection-failed position remain held.
create function public.assert_ai_crypto_prior_positions(p_account uuid,p_decision text,p_plan text,p_symbol text)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare a connected_execution_accounts;d execution_account_policy_decisions;capacity jsonb;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account for update;
 select * into d from execution_account_policy_decisions where id=p_decision and execution_account_id=a.id and customer_id=a.customer_id;
 if not found or not exists(select 1 from ai_execution_reservations r where r.execution_account_id=a.id and r.customer_id=a.customer_id
  and r.decision_id=d.id and r.signal_id=d.signal_id and r.execution_plan_id=p_plan and r.state in('RESERVED','SUBMITTED'))
 then raise exception 'CRYPTO_ACCOUNT_RECONCILIATION_REQUIRED';end if;
 capacity:=public.assert_ai_reserved_entry_capacity(a.id,p_plan);
 if capacity->>'schema' is distinct from 'ai-native-entry-capacity/v1' or capacity->>'accountId' is distinct from a.id::text
  or capacity->>'customerId' is distinct from a.customer_id::text or capacity->>'decisionId' is distinct from d.id
  or capacity->>'provider' is distinct from upper(a.provider) or capacity->>'environment' is distinct from upper(a.environment)
  or capacity->>'executionPlanId' is distinct from p_plan or capacity->>'providerSymbol' is distinct from p_symbol
 then raise exception 'AI_CURRENT_ENTRY_RESERVATION_REQUIRED';end if;
 if exists(
  select 1 from crypto_account_execution_truth t
  where t.execution_account_id=a.id and t.intent_id<>d.intent_id and t.lifecycle_state not in('CLOSED','REJECTED')
  and not exists(
   select 1 from ai_execution_reservations prior
   join account_policy_evidence e on e.id=prior.observed_evidence_id
   join certified_runtime_artifacts artifact on artifact.account_id=a.id::text
    and artifact.execution_plan->>'execution_plan_id'=prior.execution_plan_id
    and artifact.execution_plan#>>'{risk_decision,decision_id}'=prior.decision_id
   join execution_orders o on o.customer_id=a.customer_id and o.account_id=a.account_id
    and o.execution_scope_key=a.customer_id::text||':'||lower(a.provider)||':'||a.account_id||':'||a.execution_instance_id::text
    and o.execution_provider=lower(a.provider) and lower(o.environment)=lower(a.environment)
    and o.raw_exchange_response->>'certified_execution_plan_id'=prior.execution_plan_id
    and o.raw_exchange_response->>'certified_execution_account_id'=a.id::text
   where t.customer_id=a.customer_id and t.provider=upper(a.provider) and t.environment=upper(a.environment)
    and t.lifecycle_state='PROTECTION_VERIFIED' and t.entry_observed_at is not null
    and t.last_provider_evidence->>'schema_version'='canonical-monitor-observation/v1'
    and t.last_provider_evidence->>'execution_order_id'=o.id::text
    and t.last_provider_evidence->>'execution_scope_key'=o.execution_scope_key
    and t.last_provider_evidence->>'protection_verified'='true' and t.last_provider_evidence->>'entry_verified'='true'
    and t.last_provider_evidence->>'safety_close_pending'='false'
    and (t.last_provider_evidence->>'observed_at')::timestamptz between clock_timestamp()-interval '60 seconds' and clock_timestamp()
    and prior.customer_id=a.customer_id and prior.execution_account_id=a.id and prior.decision_id=t.decision_id
    and prior.execution_plan_id=t.execution_plan_id and prior.signal_id=t.signal_id and prior.provider_symbol=t.symbol
    and prior.state='OBSERVED' and prior.observed_evidence_id::text=capacity->>'providerEvidenceId'
    and e.customer_id=a.customer_id and e.execution_account_id=a.id and e.provider=upper(a.provider)
    and e.execution_instance_id=a.execution_instance_id and e.credential_ref=a.credential_ref
    and e.observed_at between clock_timestamp()-interval '30 seconds' and clock_timestamp()
    and o.symbol=t.symbol and o.native_protection_verified is true and o.sl_confirmed is true and o.tp2_confirmed is true
    and o.raw_exchange_response->'ai_management'=artifact.execution_plan->'ai_management'
    and artifact.execution_plan#>>'{ai_management,schema}'='ai-execution-management/v1'
    and artifact.execution_plan#>>'{ai_management,opportunityId}'=prior.signal_id::text
    and artifact.execution_plan#>>'{routing,account_id}'=a.id::text
    and artifact.execution_plan->>'provider'=upper(a.provider) and artifact.execution_plan#>>'{routing,environment}'=upper(a.environment)
    and artifact.execution_plan#>>'{risk_decision,account,customer_id}'=a.customer_id::text
    and o.raw_exchange_response#>>'{ai_monitor,schema}'='ai-crypto-monitor/v1'
    and o.raw_exchange_response#>>'{ai_monitor,opportunity_id}'=prior.signal_id::text
    and o.raw_exchange_response#>>'{ai_monitor,plan_hash}'=artifact.execution_plan#>>'{ai_management,planHash}'
    and o.raw_exchange_response#>>'{ai_monitor,state}' in('PROTECTED','TP1_PROTECTED','BREAKEVEN')
    and (o.raw_exchange_response#>>'{ai_monitor,observed_at}')::timestamptz between clock_timestamp()-interval '60 seconds' and clock_timestamp()
    and exists(select 1 from jsonb_array_elements(capacity->'expectedPositions') pos
     where pos->>'symbol'=t.symbol and upper(pos->>'side')=upper(o.direction)
     and (pos->>'quantity')::numeric=o.remaining_quantity and o.remaining_quantity>0)
  )
 ) then raise exception 'CRYPTO_ACCOUNT_RECONCILIATION_REQUIRED';end if;
end$$;
revoke all on function public.assert_ai_crypto_prior_positions(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.assert_ai_crypto_prior_positions(uuid,text,text,text) to service_role;

do $patch$ declare definition text;target text;begin
 definition:=pg_get_functiondef('public.record_phase_f_crypto_submission(text,text,text,text,numeric,numeric,numeric,numeric,jsonb)'::regprocedure);
 target:='if exists(select 1 from crypto_account_execution_truth t where t.execution_account_id=a.id and t.intent_id<>d.intent_id and t.lifecycle_state not in(''CLOSED'',''REJECTED'')) then raise exception ''CRYPTO_ACCOUNT_RECONCILIATION_REQUIRED'';end if;';
 if position(target in definition)=0 then raise exception 'AI_CRYPTO_RECONCILIATION_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,$body$
 if exists(select 1 from crypto_account_execution_truth t where t.execution_account_id=a.id and t.intent_id<>d.intent_id and t.lifecycle_state not in('CLOSED','REJECTED')) then
  perform public.assert_ai_crypto_prior_positions(a.id,d.id,p_execution_plan_id,p_symbol);
 end if;
 $body$);execute definition;

 -- The AI manager and its immutable source use one full target, represented by
 -- the TP2 native order. A missing optional TP1 is not missing protection.
 definition:=pg_get_functiondef('public.record_canonical_monitor_observation(uuid,uuid,text,jsonb)'::regprocedure);
 target:='(r.tp1_confirmed is true or r.tp1_status=''filled'')';
 if position(target in definition)=0 then raise exception 'AI_FULL_TARGET_MONITOR_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,$body$(r.tp1_confirmed is true or r.tp1_status='filled' or (
  r.tp1_status='not_applicable' and r.native_protection_verified is true and nullif(r.tp2_order_id,'') is not null
  and r.raw_exchange_response#>>'{ai_monitor,schema}'='ai-crypto-monitor/v1'
  and r.raw_exchange_response#>>'{ai_monitor,state}'='PROTECTED'
  and exists(select 1 from certified_runtime_artifacts artifact
   where artifact.account_id=a.id::text and artifact.execution_plan->>'execution_plan_id'=p_plan_id
    and artifact.execution_plan#>>'{risk_decision,decision_id}'=t.decision_id
    and artifact.execution_plan#>>'{routing,account_id}'=a.id::text
    and artifact.execution_plan->>'provider'=upper(a.provider) and artifact.execution_plan#>>'{routing,environment}'=upper(a.environment)
    and artifact.execution_plan#>>'{risk_decision,account,customer_id}'=a.customer_id::text
    and artifact.execution_plan->'ai_management'=r.raw_exchange_response->'ai_management'
    and artifact.execution_plan#>>'{ai_management,schema}'='ai-execution-management/v1'
    and artifact.execution_plan#>>'{ai_management,kind}'='FULL_TARGET'
    and artifact.execution_plan#>>'{ai_management,tp1Fraction}'='1'
    and artifact.execution_plan#>>'{ai_management,breakEvenAfterTp1}'='false'
    and artifact.execution_plan#>>'{ai_management,opportunityId}'=t.signal_id::text
    and artifact.execution_plan#>>'{ai_management,opportunityId}'=r.raw_exchange_response#>>'{ai_monitor,opportunity_id}'
    and artifact.execution_plan#>>'{ai_management,planHash}'=r.raw_exchange_response#>>'{ai_monitor,plan_hash}'
    and artifact.execution_plan#>>'{strategy_plan,provenance,ai_origin,planHash}'=artifact.execution_plan#>>'{ai_management,planHash}'
    and artifact.execution_plan#>>'{strategy_plan,evidence,strategy_specific,ai_origin,plan,provenance,planHash}'=artifact.execution_plan#>>'{ai_management,planHash}'
    and artifact.execution_plan#>>'{strategy_plan,evidence,strategy_specific,ai_origin,plan,id}'=t.signal_id::text
    and artifact.execution_plan#>>'{strategy_plan,evidence,strategy_specific,ai_origin,plan,management,kind}'='FULL_TARGET'
  )
 ))$body$);execute definition;
end $patch$;
