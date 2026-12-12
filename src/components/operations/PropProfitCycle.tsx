import {useEffect,useRef,useState} from 'react';
import {supabase} from '../../lib/supabase';
type Cycle={id:string;cycle_number:number;baseline_balance:number;target_pct:number;profit_behavior?:string;payout_wait_days:number;state:string;first_trade_at:string|null;triggered_at:string|null;last_observed_at:string|null;closed_balance:number|null;program_id?:string|null;provider_review_snapshot_id?:number|null;provider_review_observed_at?:string|null;provider_review?:{state?:string;reviewReasons?:string[]}|null;provider_reward_confirmation?:{eligible:boolean;reference:string;recorded_at:string}|null};
export function PropProfitCycle({accountId,customerId,admin=false}:{accountId:string;customerId?:string;admin?:boolean}){
 const[row,setRow]=useState<Cycle|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[reference,setReference]=useState(''),[rewardReference,setRewardReference]=useState(''),[eligible,setEligible]=useState(false),[busy,setBusy]=useState(false);
 const generation=useRef(0);
 async function load(){
  const n=++generation.current;
  let q=supabase.from('prop_profit_cycles').select('id,cycle_number,baseline_balance,target_pct,profit_behavior,payout_wait_days,state,first_trade_at,triggered_at,last_observed_at,closed_balance,program_id,provider_review_snapshot_id,provider_review_observed_at,provider_review,provider_reward_confirmation').eq('execution_account_id',accountId);
  if(customerId)q=q.eq('customer_id',customerId);
  const r=await q.order('cycle_number',{ascending:false}).limit(1).maybeSingle();
  if(n!==generation.current)return;
  setRow(r.data);setError(r.error?'Profit cycle status is unavailable. Check deployment and provider observations.':'');
 }
 useEffect(()=>{setRow(null);setNotice('');setReference('');setRewardReference('');setEligible(false);void load();const timer=setInterval(()=>{if(document.visibilityState==='visible')void load()},15000);return()=>{generation.current++;clearInterval(timer)}},[accountId,customerId]);
 async function reset(){
  if(!row||busy)return;setBusy(true);setError('');setNotice('');
  try{const r=await supabase.rpc('reset_prop_profit_cycle',{p_account:accountId,p_expected_cycle:row.id,p_reference:reference});if(r.error)throw Error(r.error.message);setReference('');await load();setNotice('Cycle review recorded. Trading remains paused.')}catch(e){setError(e instanceof Error?e.message:'Cycle reset was not confirmed')}finally{setBusy(false)}
 }
 async function confirmReward(){
  if(!row?.provider_review_snapshot_id||busy)return;setBusy(true);setError('');setNotice('');
  try{
   const {data,error}=await supabase.functions.invoke('phase-h-authority',{body:{action:'record_prop_reward_confirmation',execution_account_id:accountId,...(customerId?{customer_id:customerId}:{}),cycle_id:row.id,snapshot_id:row.provider_review_snapshot_id,reference:rewardReference.trim(),eligible}});
   if(error||data?.state!=='RECORDED')throw Error(data?.reason??'Provider reward review was not confirmed.');
   setRewardReference('');await load();setNotice('Provider decision recorded for this cycle. No payout was requested.');
  }catch(e){setError(e instanceof Error?e.message:'Provider reward review was not confirmed.')}finally{setBusy(false)}
 }
 if(!row&&!error)return null;
 const reviewFresh=!!row?.provider_review_snapshot_id&&!!row.provider_review_observed_at&&Date.now()-Date.parse(row.provider_review_observed_at)<=60000;
 return <section className="mt-4 space-y-3 rounded-xl border border-emerald-900 p-4"><h3 className="font-semibold">Prop profit cycle</h3>
  {error&&<p role="status" className="text-sm text-amber-200">{error}</p>}{notice&&<p role="status" className="text-sm text-cyan-200">{notice}</p>}
  {row&&<><p className="text-sm">Cycle {row.cycle_number} · target <b>{Number(row.target_pct)}%</b> · <b>{row.state.replaceAll('_',' ')}</b></p>
   <p className="text-xs text-zinc-400">Observed cycle baseline {Number(row.baseline_balance).toFixed(2)} · objective balance {(Number(row.baseline_balance)*(1+Number(row.target_pct)/100)).toFixed(2)}.{row.closed_balance!==null?` Observed flat balance ${Number(row.closed_balance).toFixed(2)} (${((Number(row.closed_balance)/Number(row.baseline_balance)-1)*100).toFixed(2)}%).`:''} Amounts use the account currency.</p>
   <p className="text-xs text-zinc-400">Last provider observation: {row.last_observed_at?new Date(row.last_observed_at).toLocaleString('en-GB',{timeZone:'Africa/Nairobi'})+' EAT':'unavailable'}. {!row.last_observed_at||Date.now()-Date.parse(row.last_observed_at)>90000?'Refresh the provider before relying on this status.':''} {row.first_trade_at?'Earliest time condition: '+new Date(Date.parse(row.first_trade_at)+(row.payout_wait_days??14)*86400000).toLocaleString('en-GB',{timeZone:'Africa/Nairobi'})+' EAT.':''}</p>
   {row.profit_behavior==='CONTINUE_TRADING'&&row.state==='ACTIVE'?<p className="text-xs leading-6 text-zinc-400">Continue trading is selected. Reaching the objective does not close trades or pause new entries. Loss limits, expiry and provider protections still apply. Closed profit may rise or fall; no withdrawal has been requested by this setting.</p>:<p className="text-xs leading-6 text-zinc-400">At the target, new entries pause and this dedicated account’s positions and pending orders receive close/cancel requests. The cutoff stays latched while closures are verified, even if profit falls back. Fees and slippage can leave closed profit below the trigger. Provider review remains separate from payment.</p>}
   {row.provider_review&&<p className="text-xs text-zinc-400">Provider review: {row.provider_review.state?.replaceAll('_',' ')}. {(row.provider_review.reviewReasons??[]).map(reason=>reason.replaceAll('_',' ').toLowerCase()).join('; ')}</p>}
   {row.state==='PAYOUT_WAIT'&&<p className="text-sm text-emerald-200">Trading is stopped. Waiting periods, eligible profit, consistency and provider confirmation must be satisfied before the request is ready.</p>}
   {row.state==='PAYOUT_READY'&&<p className="text-sm text-emerald-200">Trading is stopped and the account is observed flat. Request any payout directly through your firm.</p>}
   {admin&&row.program_id&&<div className="space-y-2 border-t border-zinc-800 pt-3">
    <h4 className="text-sm font-medium">Record the provider's reward decision</h4>
    {row.provider_reward_confirmation&&<p className="text-xs text-zinc-400">Last confirmation: {row.provider_reward_confirmation.eligible?'Eligible':'Not eligible'} · {row.provider_reward_confirmation.reference}</p>}
    <label className="block text-sm">Provider decision reference<input aria-label="Provider reward decision reference" value={rewardReference} onChange={e=>setRewardReference(e.target.value)} className="mt-1 w-full rounded bg-zinc-900 p-2"/></label>
    <label className="block text-sm">Provider decision<select aria-label="Provider reward eligibility" value={eligible?'eligible':'not_eligible'} onChange={e=>setEligible(e.target.value==='eligible')} className="mt-1 w-full rounded bg-zinc-900 p-2"><option value="not_eligible">Not eligible / confirmation withheld</option><option value="eligible">Provider confirmed reward eligibility</option></select></label>
    <button disabled={busy||!reviewFresh||rewardReference.trim().length<4} onClick={()=>void confirmReward()} className="rounded border border-cyan-700 px-3 py-2 text-sm disabled:opacity-40">Record provider decision</button>
    <p className="text-xs text-zinc-400">Use the provider's account portal decision or written reference. The server binds this review to the current flat account observation and cycle. This records eligibility; it does not initiate a withdrawal. {!reviewFresh?'A fresh provider observation is required.':''}</p>
   </div>}
   {admin&&['PAYOUT_READY','PAYOUT_WAIT','CLOSED_BELOW_TARGET'].includes(row.state)&&<div className="space-y-2 border-t border-zinc-800 pt-3"><label className="block text-sm">Payout or cycle-review reference<input aria-label="Payout or cycle-review reference" value={reference} onChange={e=>setReference(e.target.value)} className="mt-1 w-full rounded bg-zinc-900 p-2"/></label><button disabled={busy||reference.trim().length<4} onClick={()=>void reset()} className="rounded border border-emerald-700 px-3 py-2 text-sm disabled:opacity-40">Record review and prepare next cycle</button><p className="text-xs text-zinc-400">Requires a fresh flat observation. The reference records your review. This resets the cycle baseline to the observed balance; it does not start trading. Loss history and provider trailing floors stay intact; onboard a separate account if the firm issues one.</p></div>}
  </>}
  <button disabled={busy} onClick={()=>void load()} className="text-xs text-cyan-300">Refresh profit cycle</button>
 </section>;
}
