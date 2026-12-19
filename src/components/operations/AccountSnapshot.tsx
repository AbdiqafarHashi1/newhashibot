import {phaseHApi} from '../../lib/phaseHApi';
import {RefreshCw,Shield,Square} from 'lucide-react';
import {BotControlPanel} from './BotControlPanel';
import {PropProfitCycle} from './PropProfitCycle';
import {useCallback,useEffect,useRef,useState} from 'react';
import {supabase} from '../../lib/supabase';

type Snapshot={runtime?:{control:string|null;executionEnabled:boolean;providerHealth:string|null;lastSynchronizedAt:string|null;readiness:string|null};equityHistory?:{at:string;equity:number}[];capitalSuitability?:{warning:boolean;notice?:string|null};assignedStrategies?:string[];riskState?:Record<string,unknown>|null;dispatches?:Record<string,unknown>[];certifications?:Record<string,unknown>[];observedAt:string|null;source:string|null;finance:Record<string,number|string|null>|null;positions:Record<string,unknown>[]|null;orders:Record<string,unknown>[]|null;outcomes:Record<string,unknown>[];entitlements:{id:string;state:string;source:string;valid_until:string|null;product_code:string}[];decisions:Record<string,unknown>[];truncated?:Record<string,boolean>};
type CompactAccount={runtime_control:string;account_mode?:string;display_label?:string;provider?:string;environment?:string;policy_overrides?:{approved_prop_rules?:Record<string,unknown>}};
const display=(value:unknown)=>value===null||value===undefined?'Unknown':typeof value==='number'?value.toLocaleString('en-KE',{maximumFractionDigits:4}):typeof value==='object'?JSON.stringify(value):String(value);
const when=(value:string|null)=>value?new Date(value).toLocaleString('en-KE',{timeZone:'Africa/Nairobi',hour12:true})+' EAT':'No observation';
/** Each selection loads only its own server-authorized account. Older responses cannot replace a newer selection. */
export function AccountSnapshot({accountId,customerId,admin=false,compactAccount,allowStart=true,controlsDisabled=false,onControlSaved}:{accountId:string;customerId?:string;admin?:boolean;compactAccount?:CompactAccount;allowStart?:boolean;controlsDisabled?:boolean;onControlSaved?:()=>Promise<void>|void}){
 const [data,setData]=useState<Snapshot|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[now,setNow]=useState(Date.now());const generation=useRef(0),lock=useRef(false);
 const readSequence=useRef(0),lastRuntime=useRef<string>();
 const [equityPoints,setEquityPoints]=useState<{at:string;equity:number}[]>([]);
 const [controlPending,setControlPending]=useState(false),[controlMessage,setControlMessage]=useState(''),[runtime,setRuntime]=useState<string>();
 const load=useCallback(async(force=false)=>{if(lock.current&&!force)return;lock.current=true;const run=generation.current,read=++readSequence.current;setBusy(true);try{const result=await supabase.functions.invoke('phase-h-authority',{body:{action:admin?'admin_account_detail':'account_detail',execution_account_id:accountId,...(admin?{customer_id:customerId}:{})}});if(result.error||result.data?.state!=='LOADED')throw Error('Account report is unavailable.');if(run===generation.current&&read===readSequence.current){const fresh=result.data.data as Snapshot;setData(fresh);
 // Runtime comes from the current connected account row, independently of the
 // provider snapshot's age. A later server read supersedes local acknowledgement.
 const currentRuntime=fresh.runtime?.control??'UNKNOWN';
 if(lastRuntime.current!==undefined&&lastRuntime.current!==currentRuntime)setControlMessage('');
 lastRuntime.current=currentRuntime;setRuntime(undefined);
 const equity=fresh.finance?.equity,at=fresh.observedAt;
 if(fresh.equityHistory?.length)setEquityPoints(fresh.equityHistory);
 else if(typeof equity==='number'&&Number.isFinite(equity)&&at)setEquityPoints(points=>points.at(-1)?.at===at?points:[...points.slice(-47),{at,equity}]);
 setError('');setNow(Date.now())}}catch{if(run===generation.current&&read===readSequence.current)setError('Account report could not be refreshed. Any displayed report is the last saved observation.')}finally{if(run===generation.current&&read===readSequence.current){lock.current=false;setBusy(false)}}},[accountId,customerId,admin]);
 useEffect(()=>{generation.current++;lock.current=false;lastRuntime.current=undefined;setData(null);setEquityPoints([]);setRuntime(undefined);setControlMessage('');setControlPending(false);setError('');void load();const timer=setInterval(()=>{setNow(Date.now());if(document.visibilityState==='visible')void load()},15000);return()=>{generation.current++;clearInterval(timer)}},[load]);
 const stale=!data?.observedAt||!Number.isFinite(Date.parse(data.observedAt))||now-Date.parse(data.observedAt)>90000||Date.parse(data.observedAt)>now;
 if(compactAccount){
  const activeRuntime=runtime??(data?data.runtime?.control??'UNKNOWN':compactAccount.runtime_control);
  const startRequested=activeRuntime==='START'||activeRuntime==='RESUME';
  const rules=compactAccount.policy_overrides?.approved_prop_rules;
  const target=Number(rules?.account_stage==='FUNDED'?(rules.payout_harvest as {mid_month?:number}|undefined)?.mid_month:rules?.evaluation_target);
  const initial=Number(rules?.initial_balance);
  const realized=data?.finance?.balance;
  const progress=typeof realized==='number'&&initial>0&&target>0?(realized/initial-1)*100:null;
  const currentEquity=data?.finance?.equity;
  const peak=equityPoints.length?Math.max(...equityPoints.map(point=>point.equity)):0;
  const drawdown=peak>0&&typeof currentEquity==='number'?Math.max(0,(peak-currentEquity)/peak*100):null;
  const range=Math.max(1,peak-Math.min(...equityPoints.map(point=>point.equity)));
  async function changeRuntime(control:'START'|'PAUSE_NEW_ENTRIES'|'STOP_AFTER_FLAT'){
   if(controlPending||controlsDisabled)return;
   const run=generation.current;
   setControlPending(true);setControlMessage('');
   try{
    const result=await phaseHApi.control(accountId,control);
    if(run!==generation.current)return;
    if(!['RECORDED','SAVED'].includes(result.state)||result.data?.execution_account_id!==accountId||result.data?.runtime_control!==control)throw Error(result.reason??'Account control was not confirmed for this account.');
    lastRuntime.current=control;setRuntime(control);setControlMessage(control==='START'?'Start request recorded. The connected runner must still confirm execution on this account.':control==='STOP_AFTER_FLAT'?'Stop after flat recorded. New entries are stopped; existing positions retain their management until they close.':'Stop recorded. New entries are paused; existing positions retain their management.');
    // Start a post-acknowledgement read even if a preceding poll is in flight.
    // Its sequence prevents that earlier response from restoring old controls.
    await load(true);if(run===generation.current)await onControlSaved?.();
   }catch(e){if(run===generation.current)setControlMessage(e instanceof Error?e.message.replaceAll('_',' '):'Account control was unavailable.');}
   finally{if(run===generation.current)setControlPending(false);}
  }
  return <div className="mt-4 min-w-0 space-y-5">
   <BotControlPanel name={compactAccount.display_label} provider={compactAccount.provider} environment={compactAccount.environment}
    runtime={activeRuntime} pending={controlPending} controlsDisabled={controlsDisabled}
    startBlocked={!allowStart?'Execution access is required before starting new entries.':stale||error?'Waiting for a fresh provider observation before starting.':null}
    observationFresh={!stale&&!error} observedAt={data?.observedAt??null} finance={data?.finance??null}
    onToggle={()=>void changeRuntime(startRequested?'PAUSE_NEW_ENTRIES':'START')} onStop={()=>void changeRuntime('PAUSE_NEW_ENTRIES')}/>
   {controlMessage&&<p role="status" className="rounded-xl border border-blue-900/50 bg-blue-950/20 p-4 text-sm text-blue-100">{controlMessage}</p>}
   {error&&<p role="alert" className="rounded-xl border border-amber-900/50 bg-amber-950/20 p-4 text-sm text-amber-200">{error}</p>}
   {data?.capitalSuitability?.warning&&<p role="alert" className="text-sm text-amber-200">{data.capitalSuitability.notice}</p>}
   <section aria-label="Account and trade monitor" className="min-w-0 space-y-4 rounded-3xl border border-zinc-800 bg-zinc-950 p-5 sm:p-7">
    <header className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-semibold text-zinc-100">Account &amp; trade monitor</h3><p className="mt-1 text-xs text-zinc-400">Refreshes every 15 seconds while visible.</p></div><button disabled={busy} onClick={()=>void load()} className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 px-3 py-2 text-xs text-zinc-300 hover:bg-zinc-900 disabled:opacity-40"><RefreshCw size={14} className={busy?'animate-spin':''} aria-hidden="true"/>{busy?'Refreshing…':'Refresh account'}</button></header>
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
     <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4"><dt className="text-xs text-zinc-400">Open positions</dt><dd className="mt-2 text-xl font-semibold tabular-nums">{data?.positions?data.positions.length:'Unknown'}</dd></div>
     <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4"><dt className="text-xs text-zinc-400">Orders &amp; protection</dt><dd className="mt-2 text-xl font-semibold tabular-nums">{data?.orders?data.orders.length:'Unknown'}</dd></div>
     <div className="col-span-2 rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 sm:col-span-1"><dt className="text-xs text-zinc-400">Observed drawdown</dt><dd className="mt-2 text-xl font-semibold tabular-nums">{drawdown===null?'Unknown':`${drawdown.toFixed(2)}%`}</dd><p className="mt-1 text-[10px] text-zinc-500">From available equity observations</p></div>
    </dl>
    {equityPoints.length>1&&<figure className="rounded-xl border border-zinc-800 p-4"><figcaption className="mb-3 text-xs text-zinc-400">{data?.equityHistory?.length?'Recent provider equity observations':'Equity observations this session'}</figcaption><svg role="img" aria-label="Account equity trend" viewBox="0 0 300 60" preserveAspectRatio="none" className="h-20 w-full"><polyline fill="none" stroke="currentColor" strokeWidth="2" className="text-cyan-400" points={equityPoints.map((point,index)=>`${index*300/(equityPoints.length-1)},${5+(peak-point.equity)*50/range}`).join(' ')}/></svg></figure>}
    {progress!==null&&<div><p className="mb-2 text-sm">{rules?.account_stage==='FUNDED'?'Funded harvest':String(rules?.account_stage??'').replaceAll('_',' ')} · {progress.toFixed(2)}% / {(target*100).toFixed(2)}%</p>
     <progress aria-label="Closed-balance stage progress" max={target*100} value={Math.max(0,Math.min(progress,target*100))} className="h-2 w-full accent-blue-500"/>
    </div>}
    <Rows title="Open positions" rows={data?.positions??null} initiallyOpen/>
    <Rows title="Orders & protection" rows={data?.orders??null}/>
    <Rows title="Recent closed results" rows={data?.outcomes??null}/>
    {!admin&&compactAccount.account_mode?.startsWith('PROP')&&<PropProfitCycle accountId={accountId} customerId={customerId}/>}
    {Object.values(data?.truncated??{}).some(Boolean)&&<p className="text-xs text-amber-300">This is a bounded recent report. Additional records may exist.</p>}
   </section>
   {admin&&<details className="rounded-2xl border border-zinc-800 bg-zinc-950 p-5"><summary className="cursor-pointer text-sm font-semibold text-zinc-200"><Shield size={15} className="mr-2 inline text-blue-300" aria-hidden="true"/>Account diagnostics &amp; advanced stop</summary><div className="mt-4 space-y-4">
    <p className="text-xs text-zinc-400">Recorded readiness: {data?.runtime?.readiness?.replaceAll('_',' ')??'Awaiting service check'} · Provider health: {data?.runtime?.providerHealth??'Unknown'} · {when(data?.observedAt??null)}.</p>
    <button type="button" disabled={controlPending||controlsDisabled} onClick={()=>void changeRuntime('STOP_AFTER_FLAT')} className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 px-4 py-2 text-sm disabled:opacity-40"><Square size={15} aria-hidden="true"/>Stop after positions close</button>
    <p className="text-xs text-zinc-400">Stops new entries and preserves position management until the account is flat.</p>
    <Rows title="Risk phase & applied risk" rows={data?.riskState?[data.riskState]:null}/><Rows title="Recent execution decisions" rows={data?.decisions??null}/><Rows title="Provider dispatch receipts" rows={data?.dispatches??null}/><Rows title="Demo certification evidence" rows={data?.certifications??null}/>
    <PropProfitCycle accountId={accountId} customerId={customerId} admin/>
   </div></details>}
  </div>;
 }
 return <section className="mt-4 space-y-4 rounded-xl border border-zinc-700 bg-zinc-950 p-4"><header className="flex items-center justify-between gap-3"><h3 className="font-semibold">Account report</h3><button disabled={busy} onClick={()=>void load()} className="rounded border border-zinc-700 px-3 py-2 text-xs disabled:opacity-40">{busy?'Refreshing…':'Refresh report'}</button></header><PropProfitCycle accountId={accountId} customerId={customerId} admin={admin}/>{error&&<p role="alert" className="text-sm text-amber-300">{error}</p>}{data?<>{data.capitalSuitability?.warning&&<p role="alert" className="text-sm text-amber-200">{data.capitalSuitability.notice}</p>}<p className={`text-xs ${stale?'text-amber-300':'text-emerald-300'}`}>{stale?'Stale or unavailable':'Recent provider observation'} · {when(data.observedAt)} · {data.source??'Unknown source'}. Refreshes every 15 seconds while visible.</p><dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">{[['balance','Balance'],['equity','Equity'],['freeMargin','Available margin'],['usedMargin','Used margin'],['unrealizedPnl','Open P&L'],['currency','Currency']].map(([key,label])=><div className="rounded border border-zinc-800 p-3" key={key}><dt className="text-xs text-zinc-400">{label}</dt><dd className="mt-1 break-all font-mono">{display(data.finance?.[key])}</dd></div>)}</dl><div><h4 className="font-semibold">Execution access</h4>{data.entitlements.length?data.entitlements.map(e=><p className="mt-2 text-xs" key={e.id}>{e.valid_until&&Date.parse(e.valid_until)<=now?'EXPIRED':e.state} · Expires {when(e.valid_until)} · {e.source}</p>):<p className="mt-2 text-xs text-zinc-400">No account access recorded.</p>}</div><p className="text-sm">Assigned strategies: {(data.assignedStrategies??[]).join(", ")||"Awaiting Admin assignment"}</p><Rows title="Risk phase & applied risk" rows={data.riskState?[data.riskState]:null}/><Rows title="Positions" rows={data.positions}/><Rows title="Orders & protection" rows={data.orders}/><Rows title="Recent closed results" rows={data.outcomes}/><Rows title="Recent execution decisions" rows={data.decisions}/><Rows title="Provider dispatch receipts" rows={data.dispatches??null}/><Rows title="Demo certification evidence" rows={data.certifications??null}/>{Object.values(data.truncated??{}).some(Boolean)&&<p className="text-xs text-amber-300">This is a bounded recent report. Additional records may exist.</p>}</>:!error&&<p className="text-sm text-zinc-400">Loading this account’s report…</p>}</section>
}
function Rows({title,rows,initiallyOpen=false}:{title:string;rows:Record<string,unknown>[]|null;initiallyOpen?:boolean}){const columns=[...new Set((rows??[]).flatMap(r=>Object.keys(r).filter(k=>r[k]!==null)))];return <details open={initiallyOpen||undefined} className="min-w-0 rounded-xl border border-zinc-800 p-4"><summary className="cursor-pointer text-sm font-semibold">{title} · {rows===null?'Unknown':rows.length}</summary>{rows===null?<p className="mt-3 text-xs text-amber-300">No complete provider observation is available.</p>:!rows.length?<p className="mt-3 text-xs text-zinc-400">No records in this observation.</p>:<div className="mt-3 max-h-80 overflow-auto"><table className="w-full text-xs"><thead><tr>{columns.map(k=><th key={k} className="whitespace-nowrap p-2 text-left text-zinc-500">{k.replace(/_/g,' ')}</th>)}</tr></thead><tbody>{rows.map((r,i)=><tr key={String(r.id??r.ticket??i)} className="border-t border-zinc-800">{columns.map(k=><td key={k} className="max-w-64 break-words p-2">{display(r[k])}</td>)}</tr>)}</tbody></table></div>}</details>}
