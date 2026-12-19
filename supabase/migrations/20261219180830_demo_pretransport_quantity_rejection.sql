-- The adoption event is emitted before record_phase_f_crypto_submission.
-- This exact SQL rejection occurs before any exchange write. Keep all prior
-- approval, expired lease, fresh flat proof and negative order checks.
do $patch$
declare
 definition text:=pg_get_functiondef('public.reconcile_ai_execution_reservations(uuid,uuid)'::regprocedure);
 original text:=$old$       bool_and(e.event_type in ('PLAN_ACCEPTED','CLAIM_ACQUIRED','CONFIGURATION_REQUESTED','CONFIGURATION_ACKNOWLEDGED','PLAN_REJECTED'))
       and count(*) filter(where e.event_type='CONFIGURATION_REQUESTED' and e.payload->>'normalized_status'='SET_LEVERAGE')=1
       and count(*) filter(where e.event_type='PLAN_REJECTED')=1
       and max(e.sequence)=max(e.sequence) filter(where e.event_type='PLAN_REJECTED'
         and e.payload#>>'{error,message}'='BYBIT_LEVERAGE_NOT_CONFIRMED')$old$;
 replacement text:=$new$       (bool_and(e.event_type in ('PLAN_ACCEPTED','CLAIM_ACQUIRED','CONFIGURATION_REQUESTED','CONFIGURATION_ACKNOWLEDGED','PLAN_REJECTED'))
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
         and e.payload#>>'{error,message}'='phase_f_truth_binding_failed:PHASE_D_QUANTITY_LINEAGE_MISMATCH'))$new$;
begin
 if position(replacement in definition)>0 then return;end if;
 if position(original in definition)=0 then raise exception 'DEMO_CONFIGURATION_GUARDS_REQUIRED';end if;
 execute replace(definition,original,replacement);
end $patch$;
