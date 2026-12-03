import type {AdoptionRunResult} from './professional-execution-adoption.ts';

/** A native request can have been sent without a confirmed provider outcome. */
export function cryptoAdoptionReceipt(result:AdoptionRunResult){
  const state=result.projection.state;
  const uncertain=state==='RECONCILING'||(result.submitted && result.events.some(
    e=>e.event_type==='RECONCILIATION_UNRESOLVED' && e.execution_attempt_number===result.attempt?.attempt_number
  ));
  const accepted=result.submitted && state==='ACKNOWLEDGED' && !uncertain &&
    !result.projection.errors.length && result.events.some(e=>e.event_type==='ENTRY_ACKNOWLEDGED' &&
      e.execution_attempt_number===result.attempt?.attempt_number && Boolean(e.provider_order_id));
  return {success:accepted||result.shadow_only,uncertain,canonical_state:state};
}
