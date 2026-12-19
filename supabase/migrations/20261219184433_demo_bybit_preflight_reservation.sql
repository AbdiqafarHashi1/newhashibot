-- These exact Bybit preflight checks run before the submission RPC or a
-- native order POST. The existing approval, failed job, expired lease, flat
-- proof, negative order/transport checks and service-only permissions remain.
do $patch$
declare
 definition text:=pg_get_functiondef('public.reconcile_ai_execution_reservations(uuid,uuid)'::regprocedure);
 original text:=$old$e.payload#>>'{error,message}'='phase_f_truth_binding_failed:PHASE_D_QUANTITY_LINEAGE_MISMATCH'$old$;
 replacement text:=$new$e.payload#>>'{error,message}' in (
           'phase_f_truth_binding_failed:PHASE_D_QUANTITY_LINEAGE_MISMATCH',
           'AI_CURRENT_NATIVE_SIZE_OR_LIQUIDITY_REQUIRED',
           'AI_DEMO_NATIVE_GRID_CHANGED','AI_DEMO_NATIVE_ORDER_SIZE_INVALID','AI_DEMO_NATIVE_BOOK_DEPTH_INSUFFICIENT')$new$;
begin
 if position(replacement in definition)>0 then return;end if;
 if position(original in definition)=0 then raise exception 'DEMO_PRETRANSPORT_GUARDS_REQUIRED';end if;
 execute replace(definition,original,replacement);
end $patch$;
