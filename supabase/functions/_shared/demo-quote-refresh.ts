import {isSignalTradFi} from './demo-tradfi.ts';
import {trackingCanReconcile} from './demo-entry-evidence.ts';
import {waitForOwnerDemoMonitor} from './owner-demo-monitor-wait.ts';
import {refreshConfirmedEntryProvider} from './confirmed-entry-provider-refresh.ts';
import type {AiExecutionAdmission} from './ai-execution-admission.ts';
import {approvedDemoFollowup} from './demo-entry-followup.ts';
import {aiDemoSignalMirrorScope} from './ai-demo-signal-mirror.ts';

/** Before a durable decision, check whether we can read a new book for a transient
 * price failure. This never reruns dispatch or changes the admitted window. */
export function demoQuoteMayRefresh(x:any,admission:AiExecutionAdmission,now:number){
 const p=admission.plan,a=x.account,j=x.signal,grant=admission.demoSignalSampling;
 if(!p||!grant||!a||!j||(p.market!=='crypto'&&!isSignalTradFi(p))||p.origin!=='STRATEGY_GPT'||p.id!==j.id||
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
 return admission.reasons.every(reason=>reason==='AI_STRATEGY_GPT_ENTRY_RANGE_INVALID'||
  reason==='BASIS_LIMIT_EXCEEDED'||reason==='AI_DEMO_NATIVE_BOOK_DEPTH_INSUFFICIENT'||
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
    updated.aiSourceVersion!==first.demoSignalSampling.aiSourceVersion||updated.reference!==first.demoSignalSampling.reference||
    updated.approvedAt!==first.demoSignalSampling.approvedAt||next.ai_opportunity?.state?.entryObservedAt!==x.ai_opportunity.state.entryObservedAt)return null;
  return next;
 }catch{console.warn('DEMO_REPLACEMENT_EVIDENCE_UNAVAILABLE');return null;}
}


/** The evidence key includes the financial observation time, not the ticker
 * time. Obtain a real newer observation before writing a replacement. Never
 * overwrite the previous evidence or manufacture a new observation time. */
export async function freshDemoObservation(db:any,x:any,first:AiExecutionAdmission,clock=Date.now,
 refresh=refreshConfirmedEntryProvider,sleep?: (ms:number)=>Promise<void>,budgetEnd=clock()+12000){
 const prior=Date.parse(x.observed_at),start=clock();
 if(!Number.isFinite(prior)||!demoQuoteMayRefresh(x,first,start))return false;
 const a=x.account;
 const read=()=>db.rpc('track_current_provider_risk',{p_customer:a.customer_id,p_account:a.id});
 // The minute monitor may already own the account lease. An acknowledged
 // invocation can return before its new financial proof becomes visible.
 // Never retry the provider request or an order. Wait only for this account.
 let pending=false;
 try{await refresh(db,a,clock,true);}
 catch(e){
  if(!(e instanceof Error)||e.message!=='SCOPED_PROVIDER_OBSERVATION_UNAVAILABLE')throw e;
  pending=true;
 }
 const usable=(at:number,now:number)=>at>prior&&at<=now&&now-at<60000&&demoQuoteMayRefresh(x,first,now);
 if(!pending){
  const {data,error}=await read();
  if(error)return false;
  const at=Date.parse(data?.proof?.observed_at);
  const ready=trackingCanReconcile(a,x.ai_demo_signal_mirror,data,clock());
  if(ready&&at!==prior)return usable(at,clock());
  if(!ready&&data?.state!=='CURRENT_FINANCIAL_OBSERVATION_REQUIRED')return false;
 }
 if(!a.account_id||!a.execution_instance_id||!demoQuoteMayRefresh(x,first,clock()))return false;
 const deadline=Math.min(budgetEnd,start+7000,
  Date.parse(x.ai_opportunity.state.entryObservedAt)+85000,Date.parse(x.signal.expires_at)-5000,
  Date.parse(first.plan!.expiresAt)-5000,Date.parse(first.plan!.decision!.rankExpiresAt)-5000);
 if(!(clock()<deadline))return false;
 const stamp=Date.parse(a.last_synchronized_at??'');
 const previous=Number.isFinite(stamp)?Math.max(prior,stamp):prior;
 await waitForOwnerDemoMonitor(db,{...x,account:{...a,last_synchronized_at:new Date(previous).toISOString()},
  signal:{...x.signal,expires_at:new Date(deadline).toISOString()}},
  Error('SCOPED_PROVIDER_OBSERVATION_UNAVAILABLE'),clock,sleep);
 if(clock()>=deadline||!demoQuoteMayRefresh(x,first,clock()))return false;
 const {data,error}=await read(),now=clock();
 return !error&&trackingCanReconcile(a,x.ai_demo_signal_mirror,data,now)&&now<deadline&&usable(Date.parse(data.proof?.observed_at),now);
}

/** Before claiming an execution only, allow one new source read if the
 * initial source quote was outside the original range. No resubmission,
 * change of approval, or renewal of the 90 second entry window. */
export async function recheckDemoSourceBeforeClaim(x:any,first:AiExecutionAdmission,
 reload:()=>Promise<any>,evaluate:(value:any)=>Promise<AiExecutionAdmission>,
 clock=Date.now,pause:(ms:number)=>Promise<void>=ms=>new Promise(resolve=>setTimeout(resolve,ms))){
 if(first.reasons.length!==1||first.reasons[0]!=='AI_STRATEGY_GPT_ENTRY_RANGE_INVALID'||
    !demoQuoteMayRefresh(x,first,clock()))return null;
 try{
  await pause(500);
  if(!demoQuoteMayRefresh(x,first,clock()))return null;
  const next=await reload(),now=clock(),grant=first.demoSignalSampling!;
  if(!next||next.provider_evidence_id!==x.provider_evidence_id||next.observed_at!==x.observed_at||
    next.ai_opportunity?.plan_hash!==first.plan?.provenance.planHash||next.ai_demo_signal_source_current!==true||
    next.ai_opportunity?.state?.entryObservedAt!==x.ai_opportunity.state.entryObservedAt||
    !demoQuoteMayRefresh(next,first,now))return null;
  const scope=aiDemoSignalMirrorScope(next.account,next.ai_demo_signal_mirror,now);
  if(!scope||scope.providerAccountIdentity!==grant.providerAccountIdentity||
    scope.accountPolicyVersion!==grant.accountPolicyVersion||scope.aiSourceVersion!==grant.aiSourceVersion||
    scope.reference!==grant.reference||scope.approvedAt!==grant.approvedAt)return null;
  // This is the full admission evaluator. It reads the source again, checks
  // the clock after IO and retains any new reasons for declining the order.
  const admission=await evaluate(next);
  if(!demoQuoteMayRefresh(next,first,clock())||admission.plan?.provenance.planHash!==next.ai_opportunity.plan_hash||
    admission.demoSignalSampling?.accountId!==grant.accountId)return null;
  return {current:next,admission};
 }catch{console.warn('DEMO_PRECLAIM_RECHECK_UNAVAILABLE');return null;}
}

/** Preserve the immediate replacement. Allow two further reads only when the
 * SAME grant, entry time and plan produced fresh but transient price failures.
 * No submission, reservation, or account decision is retried here. */
export async function sampleDemoBooks(current:any,admission:AiExecutionAdmission,
 read:(x:any,a:AiExecutionAdmission,budgetEnd:number)=>Promise<any>,reload:()=>Promise<any>,
 evaluate:(x:any)=>Promise<AiExecutionAdmission>,clock=Date.now,
 pause:(ms:number)=>Promise<void>=ms=>new Promise(resolve=>setTimeout(resolve,ms))){
 const start=clock();
 for(const delay of [0,900,1800]){
  if(!demoQuoteMayRefresh(current,admission,clock()))break;
  const room=()=>clock()-start<12000&&demoQuoteMayRefresh(current,admission,clock()+15000);
  if(delay){
   if(!room())break;
   await pause(delay);
   if(!room())break;
  }
  const next=await refreshDemoBook(current,admission,()=>read(current,admission,start+12000),reload,clock);
  if(!next)break;
  current=next;
  admission=await evaluate(next);
 }
 return {current,admission};
}
