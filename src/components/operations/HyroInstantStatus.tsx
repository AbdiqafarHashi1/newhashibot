import {useCallback,useEffect,useState} from 'react';
import type {HyroInstantReview} from '../../../supabase/functions/_shared/hyro-instant-program';
import {supabase} from '../../lib/supabase';
import {adminRequestError} from '../../lib/adminRequestError';

type Status={cycle_number:number;review:HyroInstantReview;day_start_equity?:number;baseline_balance?:number};
const amount=(value:number|null|undefined)=>typeof value==='number'&&Number.isFinite(value)?value.toLocaleString(undefined,{maximumFractionDigits:2}):'Awaiting account report';
const states:Record<HyroInstantReview['state'],string>={ACTIVE:'Account review current',EVIDENCE_REQUIRED:'Account evidence pending',RISK_LOCK:'Entries paused at risk limit',PROVIDER_BREACH:'Provider limit exceeded',CLOSING:'Closing for profit objective',OBJECTIVE_REVIEW:'Profit objective under review',PAYOUT_WAIT:'Awaiting provider reward decision',PAYOUT_READY:'Provider reward confirmed'};

/** Customer observation uses the same bound review as Admin. It cannot submit
 * a contract, provider decision, withdrawal, account START or risk change. */
export function HyroInstantStatus({accountId,customerId}:{accountId:string;customerId:string}){
 const [status,setStatus]=useState<Status|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[refresh,setRefresh]=useState(0);
 const reload=useCallback(()=>setRefresh(value=>value+1),[]);
 useEffect(()=>{
  let current=true;setLoading(true);setError('');setStatus(null);
  void (async()=>{
   const {data,error:requestError}=await supabase.functions.invoke('phase-h-authority',{body:{action:'hyro_instant_status',execution_account_id:accountId,customer_id:customerId}});
   if(requestError||data?.state!=='LOADED'||!data.data?.review)throw Error(await adminRequestError(data,requestError));
   if(current)setStatus(data.data);
  })().catch(reason=>{if(current)setError(reason instanceof Error?reason.message:'Your Instant account report could not be loaded.');}).finally(()=>{if(current)setLoading(false);});
  return ()=>{current=false;};
 },[accountId,customerId,refresh]);
 const review=status?.review;
 return <section className="mt-4 space-y-3 rounded border border-cyan-900 p-4">
  <div className="flex items-center justify-between gap-3"><h3 className="font-semibold">Hyro Instant</h3><button type="button" disabled={loading} onClick={reload} className="rounded border border-zinc-700 px-3 py-1 text-sm disabled:opacity-50">Refresh report</button></div>
  <p className="text-xs text-zinc-400">Purchased program · provider-assigned Bybit Demo account · 3% internal profit objective.</p>
  {loading&&<p role="status" className="text-sm text-zinc-400">Loading account evidence…</p>}
  {error&&<p role="status" className="text-sm text-amber-200">Account evidence is pending. Your administrator can review the connection and provider records.</p>}
  {review&&<>
   <p className="text-sm">{states[review.state]??'Account review pending'}</p>
   <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
    <div><dt className="text-zinc-400">Reward cycle</dt><dd>{status.cycle_number}</dd></div>
    <div><dt className="text-zinc-400">Cycle profit (USDT)</dt><dd>{amount(review.state==='EVIDENCE_REQUIRED'?null:review.cycleProfit)}</dd></div>
    <div><dt className="text-zinc-400">Qualifying trading days</dt><dd>{review.state==='EVIDENCE_REQUIRED'?'Awaiting account report':`${review.qualifyingTradingDays}${status.cycle_number===1?' / 3':''}`}</dd></div>
    <div><dt className="text-zinc-400">Provider daily equity floor</dt><dd>{amount(review.dailyFloor)}</dd></div>
    <div><dt className="text-zinc-400">Provider static equity floor</dt><dd>{amount(review.staticFloor)}</dd></div>
    <div><dt className="text-zinc-400">Provider reward</dt><dd>{review.providerRewardConfirmed?'Confirmed':review.providerNumericConditionsMet?'Awaiting provider decision':'Conditions pending'}</dd></div>
   </dl>
   <p className="text-xs text-zinc-400">Reaching the profit objective pauses new entries. A reward needs the provider's separate confirmation; a completed payout must be reconciled before the next cycle.</p>
  </>}
 </section>;
}
