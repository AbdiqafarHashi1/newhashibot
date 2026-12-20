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

/** Refresh at most once before the durable decision. Never initialize/reset a
 * ledger, retry a continuity or policy block, or resubmit an existing job. */
export async function currentEntryTracking(db:any,account:any,approval:unknown,refresh=refreshConfirmedEntryProvider) {
  let refreshed=false;
  for(;;){
    const result=await db.rpc('track_current_provider_risk',{p_customer:account.customer_id,p_account:account.id});
    if(!result.error&&result.data?.state==='READY'){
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
