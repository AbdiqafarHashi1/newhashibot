import {aiDemoSignalMirrorScope} from './ai-demo-signal-mirror.ts';
import {reconcileAiReservationObservation} from './ai-reservation-runtime.ts';

// Replacing the account book also changes the evidence ID checked by the
// submission RPC. Re-observe existing fills against that exact new snapshot.
// Never copy forward an OBSERVED flag, release a reserve, or submit an order.
export async function reobserveDemoReservations(db:any,x:any,clock=Date.now,observe=reconcileAiReservationObservation){
 const positions=x?.context?.open_positions,reservations=x?.ai_reservations;
 if(!Array.isArray(positions)||!positions.length||!Array.isArray(reservations)||
    !reservations.some(r=>r?.state==='SUBMITTED'||r?.state==='OBSERVED'&&r.observed_evidence_id!==x.provider_evidence_id))return x;
 const now=clock(),grant=aiDemoSignalMirrorScope(x.account,x.ai_demo_signal_mirror,now);
 if(!grant||!x.provider_evidence_id||!x.ai_opportunity?.plan_hash||!x.signal?.id||
   x.ai_demo_signal_source_current!==true||x.ai_entry_current!==true||x.signal.status!=='active'||
   !(Date.parse(x.signal.expires_at)>now))throw Error('DEMO_REOBSERVATION_SCOPE_REQUIRED');
 const input={customerId:grant.customerId,accountId:grant.accountId,signalId:x.signal.id};
 const result=await observe(db,input,new Date(now).toISOString());
 if(result.providerEvidenceId!==x.provider_evidence_id)throw Error('DEMO_REOBSERVATION_CHANGED');
 const {data:y,error}=await db.rpc('load_production_account_authorization_input',{
   p_customer_id:input.customerId,p_account_id:input.accountId,p_signal_id:input.signalId});
 const at=clock();
 const current=aiDemoSignalMirrorScope(y?.account,y?.ai_demo_signal_mirror,at);
 if(error||!current||y.provider_evidence_id!==result.providerEvidenceId||y.signal?.id!==input.signalId||
    y.ai_opportunity?.plan_hash!==x.ai_opportunity.plan_hash||y.ai_entry_current!==true||y.ai_demo_signal_source_current!==true||
    y.signal?.status!=='active'||!(at>=now&&Date.parse(y.signal.expires_at)>at)||
    current.accountId!==input.accountId||current.customerId!==input.customerId||current.provider!==grant.provider||
    current.environment!==grant.environment||current.providerAccountIdentity!==grant.providerAccountIdentity||
    current.accountPolicyVersion!==grant.accountPolicyVersion||current.aiSourceVersion!==grant.aiSourceVersion||
    current.reference!==grant.reference||current.approvedAt!==grant.approvedAt)
   throw Error('DEMO_REOBSERVATION_CHANGED');
 return y;
}

// The monitor may have advanced the evidence ID after authorization. Before
// claiming the signed artifact, re-prove prior positions against that exact
// snapshot once. A stale or conflicting result must go to reconciliation.
// This path cannot issue, release, duplicate, or resize an order.
export async function reconcileBeforeDemoClaim(db:any,x:any,binding:{
 customerId:string;accountId:string;signalId:string;decisionId:string;planId:string;
 provider:string;environment:string;symbol:string;
},clock=Date.now,observe=reobserveDemoReservations){
 const reservations=x?.ai_reservations;
 if(!x?.ai_demo_signal_mirror||!Array.isArray(reservations)||!x.context?.open_positions?.length||
    !reservations.some((r:any)=>r?.decision_id!==binding.decisionId&&
      (r?.state==='SUBMITTED'||r?.state==='OBSERVED'&&r.observed_evidence_id!==x.provider_evidence_id)))return x;
 const bound=(y:any)=>{
  const scope=aiDemoSignalMirrorScope(y?.account,y?.ai_demo_signal_mirror,clock());
  const q=y?.ai_reservations,op=y?.ai_opportunity;
  return scope&&scope.accountId===binding.accountId&&scope.customerId===binding.customerId&&
    scope.provider===binding.provider&&scope.environment===binding.environment&&
    op?.mode==='PUBLISH'&&op?.state?.status==='ACTIVE'&&op.plan?.origin==='STRATEGY_GPT'&&
    op.plan.id===binding.signalId&&op.plan.sourceSymbol===binding.symbol&&op.plan_hash&&
    op.plan.provenance?.planHash===op.plan_hash&&y.signal?.id===binding.signalId&&
    y.ai_demo_signal_source_current===true&&y.ai_entry_current===true&&y.provider_evidence_id&&
    Array.isArray(q)&&!q.some((r:any)=>r?.state==='UNCERTAIN')&&
    q.filter((r:any)=>r.decision_id===binding.decisionId).length===1&&
    q.some((r:any)=>r.decision_id===binding.decisionId&&r.signal_id===binding.signalId&&
      r.execution_plan_id===binding.planId&&r.state==='RESERVED'&&r.provider_symbol===binding.symbol);
 };
 if(!bound(x))throw Error('DEMO_PRECLAIM_BINDING_REQUIRED');
 const current=await observe(db,x,clock);
 if(!bound(current)||current.provider_evidence_id!==x.provider_evidence_id||
    current.ai_opportunity.plan_hash!==x.ai_opportunity.plan_hash||
    reservations.some((r:any)=>['OBSERVED','SUBMITTED'].includes(r.state)&&
      !current.ai_reservations.some((s:any)=>s.decision_id===r.decision_id&&s.state==='OBSERVED'&&
       s.signal_id===r.signal_id&&s.execution_plan_id===r.execution_plan_id&&s.provider_symbol===r.provider_symbol&&
       s.observed_evidence_id===current.provider_evidence_id)))
  throw Error('DEMO_PRIOR_POSITION_UNVERIFIED');
 return current;
}
