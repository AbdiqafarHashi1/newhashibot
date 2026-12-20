import type {AiExecutionAdmission} from './ai-execution-admission.ts';
import {approvedDemoFollowup} from './demo-entry-followup.ts';
import {aiDemoSignalMirrorScope} from './ai-demo-signal-mirror.ts';

/** Before a durable decision, request at most one new book for a transient
 * price failure. This never reruns dispatch or changes the admitted window. */
export function demoQuoteMayRefresh(x:any,admission:AiExecutionAdmission,now:number){
 const p=admission.plan,a=x.account,j=x.signal,grant=admission.demoSignalSampling;
 if(!p||!grant||!a||!j||p.market!=='crypto'||p.origin!=='STRATEGY_GPT'||p.id!==j.id||
   !approvedDemoFollowup(grant,String(a.provider).toUpperCase(),String(a.environment).toUpperCase(),a.id,a.customer_id)||
   !x.provider_evidence_id||x.ai_entry_current!==true||j.status!=='active'||x.ai_opportunity?.mode!=='PUBLISH'||
   x.ai_opportunity?.state?.status!=='ACTIVE'||p.decision?.schema!=='bybit-decision/v1'||!p.collaboration||
   !admission.reasons.length)return false;
 const at=Date.parse(x.ai_opportunity.state.entryObservedAt);
 const end=Math.min(at+90000,Date.parse(j.expires_at),Date.parse(p.expiresAt),Date.parse(p.decision.rankExpiresAt));
 if(!(now>=at&&now+5000<end))return false;
 const q=x.ai_evidence?.quote;
 if(!q||!Number.isFinite(q.bid)||!Number.isFinite(q.ask)||q.bid<=0||q.ask<q.bid)return false;
 const wide=(q.ask-q.bid)/q.bid*10000>p.decision.maxSpreadBps;
 return admission.reasons.every(reason=>reason==='BASIS_LIMIT_EXCEEDED'||reason==='AI_DEMO_NATIVE_BOOK_DEPTH_INSUFFICIENT'||
  (reason==='AI_BYBIT_MIRROR_PRICE_RANGE'&&grant.provider==='BYBIT')||
  (reason==='AI_BINANCE_MIRROR_PRICE_RANGE'&&grant.provider==='BINANCE')||
  ((reason==='AI_BYBIT_EXECUTION_INELIGIBLE'||reason==='AI_DEMO_SPREAD_LIMIT')&&wide));
}

export async function refreshDemoBook(x:any,first:AiExecutionAdmission,read:()=>Promise<any>,
 reload:()=>Promise<any>,clock=Date.now){
 if(!demoQuoteMayRefresh(x,first,clock()))return null;
 // A refresh failure leaves the first rejection intact.
 try{
  const saved=await read();
  if(!saved?.id||saved.id===x.provider_evidence_id)return null;
  const next=await reload(),now=clock();
  if(!demoQuoteMayRefresh(x,first,now)||next?.provider_evidence_id!==saved.id||
    next.account?.id!==x.account.id||next.account?.customer_id!==x.account.customer_id||
    next.signal?.id!==x.signal.id||next.ai_opportunity?.plan_hash!==first.plan?.provenance.planHash||
    next.signal?.status!=='active'||next.ai_entry_current!==true||
    !(Date.parse(next.ai_evidence?.quote?.observedAt)>Date.parse(x.ai_evidence.quote.observedAt)))return null;
  const updated=aiDemoSignalMirrorScope(next.account,next.ai_demo_signal_mirror,now);
  if(!updated||updated.provider!==first.demoSignalSampling?.provider||updated.environment!==first.demoSignalSampling.environment||
    updated.providerAccountIdentity!==first.demoSignalSampling.providerAccountIdentity||
    updated.accountPolicyVersion!==first.demoSignalSampling.accountPolicyVersion||
    updated.aiSourceVersion!==first.demoSignalSampling.aiSourceVersion||updated.reference!==first.demoSignalSampling.reference)return null;
  return next;
 }catch{return null;}
}
