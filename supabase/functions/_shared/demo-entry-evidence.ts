import {aiDemoSignalMirrorScope} from './ai-demo-signal-mirror.ts';
import {refreshConfirmedEntryProvider} from './confirmed-entry-provider-refresh.ts';

/** A completion timestamp may be visible before the monitor's financial proof.
 * Never initialize/reset a ledger, or retry a continuity or policy block. */
export async function currentEntryTracking(db:any,account:any,approval:unknown) {
  const read=()=>db.rpc('track_current_provider_risk',{p_customer:account.customer_id,p_account:account.id});
  let result=await read();
  if(!result.error && result.data?.state==='CURRENT_FINANCIAL_OBSERVATION_REQUIRED' &&
     aiDemoSignalMirrorScope(account,approval)) {
    await refreshConfirmedEntryProvider(db,account,Date.now,true);
    result=await read();
  }
  if(result.error||result.data?.state!=='READY'){
    if(result.data?.state==='CURRENT_FINANCIAL_OBSERVATION_REQUIRED')throw Error('CURRENT_FINANCIAL_OBSERVATION_REQUIRED');
    throw Error('ACCOUNT_BASELINE_NOT_READY');
  }
  return result;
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
