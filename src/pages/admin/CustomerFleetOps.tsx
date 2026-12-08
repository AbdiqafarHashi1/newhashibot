import {useCallback,useEffect,useState} from 'react';
import {Link,useSearchParams} from 'react-router-dom';
import {AdminLayout} from '../../components/layout/AdminLayout';
import {AccountSnapshot} from '../../components/operations/AccountSnapshot';
import {AccountTradingControls,type TradingControlAccount} from '../../components/operations/AccountTradingControls';
import {phaseHApi} from '../../lib/phaseHApi';
import {supabase} from '../../lib/supabase';
import {isOwnerPreview} from '../../lib/ownerPreview/state';

type FleetAccount=TradingControlAccount & {display_label:string;environment:string;account_mode:string;provider_health:string;execution_enabled:boolean;runtime_control:string};
const columns='id,customer_id,display_label,provider,environment,account_mode,provider_health,execution_enabled,runtime_control,policy_overrides';
const pageSize=50;

export default function CustomerFleetOps(){
 const [query]=useSearchParams();
 const [rows,setRows]=useState<FleetAccount[]>([]),[selectedId,setSelectedId]=useState(''),[filter,setFilter]=useState(query.get('preset')??'');
 const [page,setPage]=useState(0),[busy,setBusy]=useState(true),[error,setError]=useState('');
 const [stopping,setStopping]=useState(false),[notice,setNotice]=useState('');
 const load=useCallback(async(signal?:AbortSignal)=>{
  if(!signal?.aborted)setBusy(true);
  const base=supabase.from('execution_accounts_safe').select(columns).order('id').range(page*pageSize,page*pageSize+pageSize-1);
  const r=await (signal?base.abortSignal(signal):base);
  if(signal?.aborted)return;
  if(r.error){setRows([]);setError('Trading accounts could not be loaded.');}else{setRows(r.data??[]);setError('');}
  setBusy(false);
 },[page]);
 useEffect(()=>{const controller=new AbortController();void load(controller.signal);return()=>controller.abort();},[load]);
 const selected=rows.find(row=>row.id===selectedId);
 const visible=rows.filter(row=>[row.display_label,row.provider,row.account_mode,row.policy_overrides?.approved_prop_rules?.firm_profile].join(' ').toLowerCase().includes(filter.trim().toLowerCase()));
 async function pause(account:FleetAccount){
  setStopping(true);setNotice('');
  try{const result=await phaseHApi.control(account.id,'PAUSE_NEW_ENTRIES');if(result.state!=='RECORDED')throw Error(result.reason??'Request declined.');await load();setNotice('New entries paused for this account.');}
  catch(e){setNotice(e instanceof Error?e.message.replaceAll('_',' '):'The account control could not be confirmed.');}
  finally{setStopping(false);}
 }
 return <AdminLayout title="Prop & Execution Fleet"><div className="mx-auto max-w-7xl space-y-5 pb-10">
  <header className="flex flex-wrap items-center justify-between gap-4"><div><h1 className="text-3xl font-bold">Prop &amp; Execution Fleet</h1><p className="mt-2 text-sm text-zinc-400">Select an account to review provider telemetry, risk and firm stages.</p></div><Link to="/admin/providers" className="rounded-xl bg-blue-500 px-4 py-2 text-sm font-semibold">Connect a provider</Link></header>
  <label className="block text-sm">Filter accounts<input value={filter} onChange={event=>setFilter(event.target.value)} placeholder="Name, provider or firm preset" className="ml-2 w-full max-w-sm rounded-lg border border-zinc-700 bg-zinc-900 p-2"/></label>
  {error&&<p role="alert" className="text-sm text-amber-200">{error}</p>}
  <div className="overflow-x-auto rounded-2xl border border-zinc-800">
   <table className="w-full text-left text-sm"><thead className="bg-zinc-900 text-zinc-400"><tr>{['Account','Mode','Provider','Firm preset','Stage','Provider health'].map(label=><th key={label} className="whitespace-nowrap px-4 py-3 font-medium">{label}</th>)}</tr></thead>
   <tbody>{visible.map(row=>{const rules=row.policy_overrides?.approved_prop_rules;return <tr key={row.id} className={`border-t border-zinc-800 ${selectedId===row.id?'bg-blue-500/10':''}`}>
    <td className="p-4"><button type="button" aria-pressed={selectedId===row.id} className="text-left font-semibold text-blue-300" onClick={()=>{setSelectedId(row.id);setNotice('');}}>{row.display_label||row.provider}</button></td>
    <td className="p-4">{rules?.firm_profile||row.account_mode.startsWith('PROP')?'Prop':'Personal'}</td>
    <td className="p-4">{rules?.firm_profile==='BREAKOUT_1STEP_MANUAL'?'Breakout Telegram':row.provider.toUpperCase()} · {row.environment.toUpperCase()}</td>
    <td className="p-4">{rules?.firm_profile??'—'}</td><td className="p-4">{rules?.account_stage?.replaceAll('_',' ')??'—'}</td><td className="p-4">{row.provider_health||'Unknown'}</td>
   </tr>;})}</tbody></table>
   {!visible.length&&<p className="p-4 text-sm text-zinc-400">{busy?'Loading accounts…':'No matching trading accounts.'}</p>}
  </div>
  <nav aria-label="Fleet pages" className="flex items-center gap-4 text-sm"><button disabled={busy||page===0} className="disabled:opacity-40" onClick={()=>setPage(page-1)}>Previous</button><span>Page {page+1}</span><button disabled={busy||rows.length<pageSize} className="disabled:opacity-40" onClick={()=>setPage(page+1)}>Next</button></nav>
  {selected&&<section className="space-y-3 rounded-2xl border border-zinc-800 p-5"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-bold">{selected.display_label||selected.provider}</h2>
   <button type="button" disabled={stopping||isOwnerPreview()||selected.runtime_control==='PAUSE_NEW_ENTRIES'} onClick={()=>void pause(selected)} className="rounded-lg border border-amber-700 px-3 py-2 text-sm text-amber-200 disabled:opacity-40">{stopping?'Pausing…':'Pause new entries'}</button></div>
   {notice&&<p role="status" className="text-sm text-amber-200">{notice}</p>}
   <AccountSnapshot key={selected.id} accountId={selected.id} customerId={selected.customer_id} admin compactAccount={selected}/>
   <AccountTradingControls key={selected.id} account={selected} onSaved={()=>load()}/>
  </section>}
  <Link className="inline-block text-sm text-blue-300" to="/admin/execution">Open execution readiness and audited recovery commands</Link>
 </div></AdminLayout>;
}
