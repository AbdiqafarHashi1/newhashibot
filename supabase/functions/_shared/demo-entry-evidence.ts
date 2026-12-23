import {aiDemoSignalMirrorScope} from './ai-demo-signal-mirror.ts';
import {refreshConfirmedEntryProvider} from './confirmed-entry-provider-refresh.ts';

// A previous job in a burst may have filled inside the normal refresh window.
// An older proof counts it as a reservation while native capacity sees it open.
async function hasInterveningDispatch(db:any,account:any,observedAt:string) {
  if(typeof observedAt!=='string'||!Number.isFinite(Date.parse(observedAt)))throw Error('AI_DEMO_POST_DISPATCH_OBSERVATION_REQUIRED');
  const {data,error}=await db.from('account_signal_authorization_jobs').select('updated_at')
    .eq('customer_id',account.customer_id).eq('execution_account_id',account.id)
    .eq('state','RECORDED').eq('dispatch_state','SENT').gte('updated_at',observedAt).limit(1);
  if(error||!Array.isArray(data))throw Error('AI_DEMO_DISPATCH_HISTORY_REQUIRED');
  return data.length>0;
}

// The high-water tracker is sticky after a missed heartbeat. Only a signed,
// healthy observation for the exact approved sandbox can proceed to native
// ledger reconciliation. Never clear the gap or call it continuous history.
export function ownerObservationAfterGap(a:any,approval:unknown,t:any,p:any,now=Date.now()){
  if(t?.continuity_state!=='GAP_RECONCILIATION_REQUIRED'||!aiDemoSignalMirrorScope(a,approval,now))return false;
  const at=Date.parse(p?.observed_at),reads=p?.account_state?.native_reads;
  return !!a.id&&!!a.customer_id&&!!a.account_id&&!!a.execution_instance_id&&!!a.credential_ref&&
    p?.monitor_status==='healthy'&&p.customer_id===a.customer_id&&p.account_id===a.account_id&&
    p.execution_instance_id===a.execution_instance_id&&p.credential_ref===a.credential_ref&&
    p.provider===a.provider&&p.environment===a.environment&&reads?.positions===true&&reads.orders===true&&
    t.execution_account_id===a.id&&t.customer_id===a.customer_id&&t.currency==='USDT'&&t.reset_timezone==='UTC'&&
    at<=now&&now-at<60000&&Date.parse(t.last_observed_at)===at&&t.tracking_day===new Date(at).toISOString().slice(0,10)&&
    [t.last_balance,t.last_equity].every(n=>Number.isFinite(Number(n))&&Number(n)>0);
}
export function trackingCanReconcile(a:any,approval:unknown,result:any,now=Date.now()){
  return result?.state==='READY'||(result?.state==='GAP_RECONCILIATION_REQUIRED'&&
    ownerObservationAfterGap(a,approval,result.tracking,result.proof,now));
}
// deriveCryptoAiNativeLedger still verifies identity, baseline, archive and
// balance. On a gap require this exact proof's complete archive as well.
export function acceptsEntryTracking(a:any,approval:unknown,t:any,p:any,native:any,now:number){
  return t?.continuity_state==='OBSERVED'||(ownerObservationAfterGap(a,approval,t,p,now)&&
    native?.archivedLedger?.projection?.state==='READY'&&
    Date.parse(native.historyThrough)===Date.parse(p.observed_at)&&
    Date.parse(native.archivedLedger.projection.through)===Date.parse(p.observed_at));
}

/** Refresh at most once before the durable decision. Never initialize/reset a
 * ledger, retry a continuity or policy block, or resubmit an existing job. */
export async function currentEntryTracking(db:any,account:any,approval:unknown,refresh=refreshConfirmedEntryProvider) {
  let refreshed=false;
  for(;;){
    const result=await db.rpc('track_current_provider_risk',{p_customer:account.customer_id,p_account:account.id});
    if(!result.error&&trackingCanReconcile(account,approval,result.data)){
      if(!aiDemoSignalMirrorScope(account,approval)||
         !await hasInterveningDispatch(db,account,result.data.proof?.observed_at))return result;
      if(refreshed)throw Error('AI_DEMO_POST_DISPATCH_OBSERVATION_REQUIRED');
    }else if(result.data?.state==='CURRENT_FINANCIAL_OBSERVATION_REQUIRED'){
      if(result.error||refreshed||!aiDemoSignalMirrorScope(account,approval))throw Error('CURRENT_FINANCIAL_OBSERVATION_REQUIRED');
    }else throw Error('ACCOUNT_BASELINE_NOT_READY');
    await refresh(db,account,Date.now,true);
    refreshed=true;
  }
}

/** Bybit Demo does not expose the normal account fee endpoint on all accounts.
 * Use a recent signed USDT taker fill on this same account as a cost estimate,
 * never a fabricated symbol-specific fee. Reserve at least 6 bps per side.
 * Only called for an owner-approved demo mirror. */
export function demoTakerCost(result:any,now=Date.now()){
  const at=result?.__observedTime;
  if(!Number.isSafeInteger(at)||at>now+1000||at<now-15000||!Array.isArray(result.list)||
     result.list.length>50||result.category!=='linear')throw Error('BYBIT_DEMO_FEE_HISTORY_REQUIRED');
  let highest=0,observed=0;
  for(const fill of result.list){
    if(fill?.execType!=='Trade'||fill.isMaker!==false||fill.feeCurrency!=='USDT'||
       !/^[A-Z0-9]{2,24}USDT$/.test(fill.symbol))continue;
    const time=Number(fill.execTime),value=Number(fill.execValue),fee=Number(fill.execFee),rate=Number(fill.feeRate);
    if(!Number.isSafeInteger(time)||time>at||time<at-7*86400000)continue;
    if(!(value>0&&fee>0&&rate>0&&rate<1&&Number.isFinite(value)&&Number.isFinite(fee))||
       Math.abs(value*rate-fee)>1.01e-8)throw Error('BYBIT_DEMO_FEE_MISMATCH');
    if(rate>highest||rate===highest&&time>observed){highest=rate;observed=time;}
  }
  if(!highest)throw Error('BYBIT_DEMO_TAKER_FILL_REQUIRED');
  return {rate:Math.max(highest,0.0006),observedRate:highest,observed,at};
}
