import {useCallback,useEffect,useState} from 'react';
import {demoPropChoices} from '../../../supabase/functions/_shared/cell47-demo-engine-selection';
import {CELL47_ENGINES} from '../../../supabase/functions/_shared/cell47-profile';
import {HYRO_INSTANT_PRESET,type HyroInstantReview} from '../../../supabase/functions/_shared/hyro-instant-program';
import {supabase} from '../../lib/supabase';
import {adminRequestError} from '../../lib/adminRequestError';
import type {Cell47Account} from './Cell47AccountControls';

type ReviewStatus={id?:string;cycle_id?:string;cycle_number?:number;state?:string;review:HyroInstantReview;day_start_equity?:number;baseline_balance?:number};
const numberText=(n:number|undefined|null)=>typeof n==='number'&&Number.isFinite(n)?n.toLocaleString(undefined,{maximumFractionDigits:2}):'Awaiting evidence';

/** The purchased program uses the provider's Bybit Demo endpoint. Its contract,
 * lifetime warnings and payout evidence are separate from an isolated rehearsal. */
export function HyroInstantControls({account,onSaved}:{account:Cell47Account;onSaved:()=>Promise<void>}){
 const profile=account.policy_overrides?.approved_prop_rules;
 const configured=profile?.firm_profile===HYRO_INSTANT_PRESET;
 const ai=account.policy_overrides?.ai_execution;
 const compatible=account.provider.toUpperCase()==='BYBIT'&&account.environment==='demo'&&['PERSONAL','PROP_INSTANT'].includes(account.account_mode??'');
 const [balance,setBalance]=useState(String(configured?profile.initial_balance??'':''));
 const [issuedAt,setIssuedAt]=useState(''),[contract,setContract]=useState(''),[permission,setPermission]=useState('');
 const [contractChecked,setContractChecked]=useState(false),[permissionChecked,setPermissionChecked]=useState(false);
 const [lineup,setLineup]=useState<string[]>(configured?profile.strategy_lineup??[...CELL47_ENGINES]:[...CELL47_ENGINES]);
 const [status,setStatus]=useState<ReviewStatus|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const [day,setDay]=useState(new Date().toISOString().slice(0,10)),[dayEquity,setDayEquity]=useState(''),[dayReference,setDayReference]=useState('');
 const [rewardReference,setRewardReference]=useState(''),[rewardEligible,setRewardEligible]=useState(true);
 const [withdrawalReference,setWithdrawalReference]=useState(''),[transactionIds,setTransactionIds]=useState('');
 const choices=demoPropChoices('PROP_INSTANT');
 const request=useCallback(async(action:string,fields:Record<string,unknown>={})=>{
  const {data,error}=await supabase.functions.invoke('phase-h-authority',{body:{action,customer_id:account.customer_id,execution_account_id:account.id,...fields}});
  if(error||!['SAVED','LOADED','RECORDED'].includes(data?.state))throw Error(await adminRequestError(data,error));
  return data.data;
 },[account.id,account.customer_id]);
 const refresh=useCallback(async()=>{const data=await request('hyro_instant_status');setStatus(data);return data;},[request]);
 useEffect(()=>{
  if(!configured){setStatus(null);return;}
  let current=true;
  void request('hyro_instant_status').then(data=>{if(current)setStatus(data);}).catch(error=>{if(current)setNotice(error instanceof Error?error.message:'Account evidence could not be loaded.');});
  return ()=>{current=false;};
 },[configured,request]);
 async function perform(work:()=>Promise<unknown>,message:string,reload=true){
  setBusy(true);setNotice('');
  try{await work();await onSaved();if(reload)await refresh();setNotice(message);}
  catch(error){setNotice(error instanceof Error?error.message:'The account update could not be completed.');}
  finally{setBusy(false);}
 }
 const review=status?.review,cycle=status?.cycle_id;
 const readyToSave=compatible&&Number(balance)>0&&Number(balance)<=25000&&!!issuedAt&&!!contract.trim()&&!!permission.trim()&&contractChecked&&permissionChecked&&lineup.length>0;
 return <div className="space-y-4 rounded border border-cyan-800 p-3">
  <div className="space-y-2">
   <h4 className="font-medium text-cyan-100">Hyro Instant · purchased account</h4>
   <p className="text-sm text-zinc-300">Connect the Bybit Demo account assigned to your Hyro Instant contract. This is the provider's trading environment for its actual program.</p>
   <p className="text-xs text-zinc-400">{ai?`AI opportunities only · ${ai.harvest_mode==='PROVIDER_MINIMUM'?'verified provider reward conditions':String(ai.harvest_target_pct??5)+'% booked-profit cycle target'}`:'Internal profit objective 3%'} · risk per entry up to 0.35% · provider daily loss limit 3% of initial capital from UTC opening equity · static loss limit 5%. First reward review requires three qualifying trading days.</p>
   {!compatible&&<p role="status" className="text-sm text-amber-200">Select the connected Bybit Demo account for this program before configuring it.</p>}
  </div>
  <details open={!configured} className="space-y-3">
   <summary className="cursor-pointer text-sm font-medium">{configured?'Replace account configuration':'Configure this account'}</summary>
   <p className="text-xs text-zinc-400">The account must be paused and flat with a current verified connection. Saving records the contract and strategy permission for this specific account and keeps entries paused.</p>
   <div className="grid gap-3 md:grid-cols-2">
    <label className="text-sm">Initial balance (USDT)<input className="mt-1 block w-full rounded bg-zinc-900 p-2" type="number" min="1" max="25000" step="0.01" value={balance} onChange={e=>setBalance(e.target.value)}/></label>
    <label className="text-sm">Account issued at (your local time)<input className="mt-1 block w-full rounded bg-zinc-900 p-2" type="datetime-local" value={issuedAt} onChange={e=>setIssuedAt(e.target.value)}/></label>
    <label className="text-sm">Contract reference<input className="mt-1 block w-full rounded bg-zinc-900 p-2" maxLength={500} value={contract} onChange={e=>setContract(e.target.value)}/></label>
    <label className="text-sm">Provider's strategy permission reference<input className="mt-1 block w-full rounded bg-zinc-900 p-2" maxLength={500} value={permission} onChange={e=>setPermission(e.target.value)}/></label>
   </div>
   <label className="block text-sm"><input type="checkbox" checked={contractChecked} onChange={e=>setContractChecked(e.target.checked)}/> I checked this account's Instant contract and initial balance.</label>
   <label className="block text-sm"><input type="checkbox" checked={permissionChecked} onChange={e=>setPermissionChecked(e.target.checked)}/> This strategy is permitted for this account under the provider's terms or written approval.</label>
   <p className="text-xs text-zinc-400">Hyro restricts third-party and purchased systems. A HashiBot release approval does not replace the provider's permission.</p>
   {!ai&&<fieldset className="space-y-2"><legend className="mb-2 text-sm font-medium">Instant strategies</legend>
    {choices.map(choice=><label key={choice.id} className="block text-sm"><input type="checkbox" checked={lineup.includes(choice.id)} onChange={e=>setLineup(old=>e.target.checked?[...new Set([...old,choice.id])]:old.filter(id=>id!==choice.id))}/> {choice.label}</label>)}
   </fieldset>}
   {ai&&<p className="text-sm text-cyan-200">The AI account brain selects original opportunities and applies this purchased program’s limits. Asset selection and harvest controls are in the AI account panel.</p>}
   <button type="button" className="rounded border border-cyan-700 px-3 py-2 text-sm disabled:opacity-50" disabled={busy||!readyToSave} onClick={()=>void perform(()=>request('configure_hyro_instant_program',{initial_balance:Number(balance),issued_at:new Date(issuedAt).toISOString(),contract_reference:contract.trim(),contract_verified:contractChecked,automation_permission_reference:permission.trim(),automation_permission_verified:permissionChecked,strategies:lineup}),'Instant account configuration saved. Entries remain paused.',false)}>Save Instant configuration</button>
  </details>
  {configured&&<>
   <div className="flex items-center justify-between gap-3"><h4 className="text-sm font-medium">Current account review</h4><button type="button" disabled={busy} className="rounded border border-zinc-700 px-3 py-1 text-sm" onClick={()=>void perform(refresh,'Account review refreshed.',false)}>Refresh review</button></div>
   {review&&<>
    <dl className="grid grid-cols-2 gap-2 text-sm">
     <div><dt className="text-zinc-400">State</dt><dd>{review.state.replaceAll('_',' ')}</dd></div>
     <div><dt className="text-zinc-400">Reward cycle</dt><dd>{status?.cycle_number??'Awaiting evidence'}</dd></div>
     <div><dt className="text-zinc-400">Cycle profit (USDT)</dt><dd>{numberText(review.cycleProfit)}</dd></div>
     <div><dt className="text-zinc-400">Qualifying days</dt><dd>{review.qualifyingTradingDays}</dd></div>
     <div><dt className="text-zinc-400">UTC opening equity</dt><dd>{numberText(status?.day_start_equity)}</dd></div>
     <div><dt className="text-zinc-400">Provider daily floor</dt><dd>{numberText(review.dailyFloor)}</dd></div>
     <div><dt className="text-zinc-400">Provider static floor</dt><dd>{numberText(review.staticFloor)}</dd></div>
     <div><dt className="text-zinc-400">Lifetime warnings</dt><dd>Position {review.positionLossWarningCount} · margin {review.marginWarningCount} · exposure {review.notionalWarningCount}</dd></div>
    </dl>
    <p className="text-xs text-zinc-400">{review.entryAllowed?'Provider risk review permits entries. Subscription, engine state and account authority also apply.':review.reasons.map(reason=>reason.replace(/^HYRO_/,'').replaceAll('_',' ').toLowerCase()).join(' · ')}</p>
   </>}
   <details className="space-y-3"><summary className="cursor-pointer text-sm">Record verified UTC opening equity</summary>
    <p className="text-xs text-zinc-400">Use the provider's equity at 00:00 UTC when a signed boundary snapshot is unavailable. A balance figure cannot substitute for equity with open positions.</p>
    <div className="grid gap-2 md:grid-cols-3"><input aria-label="Provider UTC day" type="date" value={day} onChange={e=>setDay(e.target.value)} className="rounded bg-zinc-900 p-2"/><input aria-label="Verified opening equity" type="number" min="0.01" step="0.01" value={dayEquity} onChange={e=>setDayEquity(e.target.value)} className="rounded bg-zinc-900 p-2"/><input aria-label="Opening equity provider reference" value={dayReference} onChange={e=>setDayReference(e.target.value)} placeholder="Provider reference" maxLength={500} className="rounded bg-zinc-900 p-2"/></div>
    <button type="button" disabled={busy||!day||!(Number(dayEquity)>0)||!dayReference.trim()} onClick={()=>void perform(()=>request('record_hyro_instant_day_equity',{provider_day:day,equity:Number(dayEquity),reference:dayReference.trim()}),'Provider opening equity recorded.')} className="rounded border border-zinc-700 px-3 py-2 text-sm disabled:opacity-50">Record opening equity</button>
   </details>
   <details className="space-y-3"><summary className="cursor-pointer text-sm">Record provider reward decision</summary>
    <p className="text-xs text-zinc-400">Record a decision already received from the provider for this cycle. Reaching the internal target does not confirm a reward.</p>
    <input aria-label="Reward decision reference" value={rewardReference} onChange={e=>setRewardReference(e.target.value)} maxLength={500} placeholder="Provider decision reference" className="block w-full rounded bg-zinc-900 p-2"/>
    <label className="block text-sm">Provider decision<select value={String(rewardEligible)} onChange={e=>setRewardEligible(e.target.value==='true')} className="ml-2 rounded bg-zinc-900 p-2"><option value="true">Eligible</option><option value="false">Not eligible</option></select></label>
    <button type="button" disabled={busy||!cycle||!rewardReference.trim()} onClick={()=>void perform(()=>request('confirm_hyro_instant_reward',{cycle_id:cycle,reference:rewardReference.trim(),eligible:rewardEligible}),'Provider reward decision recorded.')} className="rounded border border-zinc-700 px-3 py-2 text-sm disabled:opacity-50">Record decision</button>
   </details>
   <details className="space-y-3"><summary className="cursor-pointer text-sm">Reconcile a completed payout</summary>
    <p className="text-xs text-zinc-400">After the provider completes the payout, select its signed debit transaction IDs. Reconciliation checks the balance reset and preserves lifetime warnings before opening the next cycle.</p>
    <input aria-label="Completed payout reference" value={withdrawalReference} onChange={e=>setWithdrawalReference(e.target.value)} maxLength={500} placeholder="Completed provider payout reference" className="block w-full rounded bg-zinc-900 p-2"/>
    <textarea aria-label="Signed withdrawal transaction IDs" value={transactionIds} onChange={e=>setTransactionIds(e.target.value)} placeholder="Signed transaction IDs, separated by commas" className="block w-full rounded bg-zinc-900 p-2"/>
    <button type="button" disabled={busy||!cycle||!withdrawalReference.trim()||!transactionIds.trim()} onClick={()=>void perform(()=>request('reset_hyro_instant_after_withdrawal',{cycle_id:cycle,reference:withdrawalReference.trim(),transaction_ids:transactionIds.split(/[\s,]+/).filter(Boolean)}),'Payout reconciled. The next cycle is recorded with entries paused.')} className="rounded border border-zinc-700 px-3 py-2 text-sm disabled:opacity-50">Reconcile completed payout</button>
   </details>
  </>}
  {notice&&<p role="status" className="text-sm text-amber-200">{notice}</p>}
 </div>;
}
