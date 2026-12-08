import {phaseHApi} from '../../lib/phaseHApi';
import {isOwnerPreview} from '../../lib/ownerPreview/state';
import {PropProfitCycle} from './PropProfitCycle';
import {useCallback,useEffect,useRef,useState} from 'react';
import {supabase} from '../../lib/supabase';

type Snapshot={equityHistory?:{at:string;equity:number}[];capitalSuitability?:{warning:boolean;notice?:string|null};assignedStrategies?:string[];riskState?:Record<string,unknown>|null;dispatches?:Record<string,unknown>[];certifications?:Record<string,unknown>[];observedAt:string|null;source:string|null;finance:Record<string,number|string|null>|null;positions:Record<string,unknown>[]|null;orders:Record<string,unknown>[]|null;outcomes:Record<string,unknown>[];entitlements:{id:string;state:string;source:string;valid_until:string|null;product_code:string}[];decisions:Record<string,unknown>[];truncated?:Record<string,boolean>};
type CompactAccount={runtime_control:string;account_mode:string;policy_overrides?:{approved_prop_rules?:Record<string,unknown>}};
const display=(value:unknown)=>value===null||value===undefined?'Unknown':typeof value==='number'?value.toLocaleString('en-KE',{maximumFractionDigits:4}):typeof value==='object'?JSON.stringify(value):String(value);
const when=(value:string|null)=>value?new Date(value).toLocaleString('en-KE',{timeZone:'Africa/Nairobi',hour12:true})+' EAT':'No observation';
/** Each selection loads only its own server-authorized account. Older responses cannot replace a newer selection. */
export function AccountSnapshot({accountId,customerId,admin=false,compactAccount}:{accountId:string;customerId?:string;admin?:boolean;compactAccount?:CompactAccount}){
 const [data,setData]=useState<Snapshot|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[now,setNow]=useState(Date.now());const generation=useRef(0),lock=useRef(false);
 const [equityPoints,setEquityPoints]=useState<{at:string;equity:number}[]>([]);
 const [controlPending,setControlPending]=useState(false),[controlMessage,setControlMessage]=useState(''),[runtime,setRuntime]=useState<string>();
 const load=useCallback(async()=>{if(lock.current)return;lock.current=true;const run=generation.current;setBusy(true);try{const result=await supabase.functions.invoke('phase-h-authority',{body:{action:admin?'admin_account_detail':'account_detail',execution_account_id:accountId,...(admin?{customer_id:customerId}:{})}});if(result.error||result.data?.state!=='LOADED')throw Error('Account report is unavailable.');if(run===generation.current){const fresh=result.data.data as Snapshot;setData(fresh);
 const equity=fresh.finance?.equity,at=fresh.observedAt;
 if(fresh.equityHistory?.length)setEquityPoints(fresh.equityHistory);
 else if(typeof equity==='number'&&Number.isFinite(equity)&&at)setEquityPoints(points=>points.at(-1)?.at===at?points:[...points.slice(-47),{at,equity}]);
 setError('');setNow(Date.now())}}catch{if(run===generation.current)setError('Account report could not be refreshed. Any displayed report is the last saved observation.')}finally{if(run===generation.current){lock.current=false;setBusy(false)}}},[accountId,customerId,admin]);
 useEffect(()=>{generation.current++;lock.current=false;setData(null);setEquityPoints([]);setRuntime(undefined);setError('');void load();const timer=setInterval(()=>{setNow(Date.now());if(document.visibilityState==='visible')void load()},15000);return()=>{generation.current++;clearInterval(timer)}},[load]);
 const stale=!data?.observedAt||!Number.isFinite(Date.parse(data.observedAt))||now-Date.parse(data.observedAt)>90000||Date.parse(data.observedAt)>now;
 if(compactAccount){
  const activeRuntime=runtime??compactAccount.runtime_control;
  const running=activeRuntime==='START'||activeRuntime==='RESUME';
  const rules=compactAccount.policy_overrides?.approved_prop_rules;
  const target=Number(rules?.account_stage==='FUNDED'?(rules.payout_harvest as {mid_month?:number}|undefined)?.mid_month:rules?.evaluation_target);
  const initial=Number(rules?.initial_balance);
  const realized=data?.finance?.balance;
  const progress=typeof realized==='number'&&initial>0&&target>0?(realized/initial-1)*100:null;
  const currentEquity=data?.finance?.equity;
  const peak=equityPoints.length?Math.max(...equityPoints.map(point=>point.equity)):0;
  const drawdown=peak>0&&typeof currentEquity==='number'?Math.max(0,(peak-currentEquity)/peak*100):null;
  const range=Math.max(1,peak-Math.min(...equityPoints.map(point=>point.equity)));
  async function changeRuntime(){
   setControlPending(true);setControlMessage('');
   try{
    const result=await phaseHApi.control(accountId,running?'PAUSE_NEW_ENTRIES':'START');
    if(!['RECORDED','SAVED'].includes(result.state))throw Error(result.reason??'Account control was declined.');
    setRuntime(running?'PAUSE_NEW_ENTRIES':'START');await load();
   }catch(e){setControlMessage(e instanceof Error?e.message.replaceAll('_',' '):'Account control was unavailable.');}
   finally{setControlPending(false);}
  }
  return <div className="mt-4 space-y-4 rounded-xl border border-zinc-800 bg-zinc-950 p-4">
   <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-semibold">Provider telemetry</h3>
    <p className={`text-xs ${stale?'text-amber-200':'text-zinc-400'}`}>{stale?'Awaiting a fresh provider observation':when(data?.observedAt??null)}</p></div>
    {!admin&&<button type="button" disabled={controlPending||isOwnerPreview()||(!running&&stale)} onClick={()=>void changeRuntime()} className="rounded-lg border border-blue-600 px-3 py-2 text-sm font-semibold text-blue-300 disabled:opacity-50">{controlPending?'Updating…':running?'Pause new entries':'Start bot'}</button>}
   </div>
   {error&&<p role="alert" className="text-sm text-amber-200">{error}</p>}
   {controlMessage&&<p role="status" className="text-sm text-amber-200">{controlMessage}</p>}
   <dl className="grid gap-3 sm:grid-cols-3">{[['Balance',data?.finance?.balance],['Equity',currentEquity],['Observed drawdown',drawdown===null?null:`${drawdown.toFixed(2)}%`]].map(([label,value])=><div key={label} className="rounded-lg border border-zinc-800 p-3"><dt className="text-xs text-zinc-400">{label}</dt><dd className="mt-1 text-lg font-semibold">{display(value)}</dd></div>)}</dl>
   {equityPoints.length>1&&<figure><figcaption className="mb-2 text-xs text-zinc-400">{data?.equityHistory?.length?'Recent provider equity observations':'Equity observations this session'}</figcaption><svg role="img" aria-label="Account equity trend" viewBox="0 0 300 60" preserveAspectRatio="none" className="h-16 w-full"><polyline fill="none" stroke="currentColor" strokeWidth="2" className="text-cyan-400" points={equityPoints.map((point,index)=>`${index*300/(equityPoints.length-1)},${5+(peak-point.equity)*50/range}`).join(' ')}/></svg></figure>}
   {progress!==null&&<div><p className="mb-2 text-sm">{rules?.account_stage==='FUNDED'?'Funded harvest':String(rules?.account_stage??'').replaceAll('_',' ')} · {progress.toFixed(2)}% / {(target*100).toFixed(2)}%</p>
    <progress aria-label="Closed-balance stage progress" max={target*100} value={Math.max(0,Math.min(progress,target*100))} className="h-2 w-full accent-blue-500"/>
   </div>}
   <Rows title="Open positions" rows={data?.positions??null}/>
  </div>;
 }
 return <section className="mt-4 space-y-4 rounded-xl border border-zinc-700 bg-zinc-950 p-4"><header className="flex items-center justify-between gap-3"><h3 className="font-semibold">Account report</h3><button disabled={busy} onClick={()=>void load()} className="rounded border border-zinc-700 px-3 py-2 text-xs disabled:opacity-40">{busy?'Refreshing…':'Refresh report'}</button></header><PropProfitCycle accountId={accountId} customerId={customerId} admin={admin}/>{error&&<p role="alert" className="text-sm text-amber-300">{error}</p>}{data?<>{data.capitalSuitability?.warning&&<p role="alert" className="text-sm text-amber-200">{data.capitalSuitability.notice}</p>}<p className={`text-xs ${stale?'text-amber-300':'text-emerald-300'}`}>{stale?'Stale or unavailable':'Recent provider observation'} · {when(data.observedAt)} · {data.source??'Unknown source'}. Refreshes every 15 seconds while visible.</p><dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">{[['balance','Balance'],['equity','Equity'],['freeMargin','Available margin'],['usedMargin','Used margin'],['unrealizedPnl','Open P&L'],['currency','Currency']].map(([key,label])=><div className="rounded border border-zinc-800 p-3" key={key}><dt className="text-xs text-zinc-400">{label}</dt><dd className="mt-1 break-all font-mono">{display(data.finance?.[key])}</dd></div>)}</dl><div><h4 className="font-semibold">Execution access</h4>{data.entitlements.length?data.entitlements.map(e=><p className="mt-2 text-xs" key={e.id}>{e.valid_until&&Date.parse(e.valid_until)<=now?'EXPIRED':e.state} · Expires {when(e.valid_until)} · {e.source}</p>):<p className="mt-2 text-xs text-zinc-400">No account access recorded.</p>}</div><p className="text-sm">Assigned strategies: {(data.assignedStrategies??[]).join(", ")||"Awaiting Admin assignment"}</p><Rows title="Risk phase & applied risk" rows={data.riskState?[data.riskState]:null}/><Rows title="Positions" rows={data.positions}/><Rows title="Orders & protection" rows={data.orders}/><Rows title="Recent closed results" rows={data.outcomes}/><Rows title="Recent execution decisions" rows={data.decisions}/><Rows title="Provider dispatch receipts" rows={data.dispatches??null}/><Rows title="Demo certification evidence" rows={data.certifications??null}/>{Object.values(data.truncated??{}).some(Boolean)&&<p className="text-xs text-amber-300">This is a bounded recent report. Additional records may exist.</p>}</>:!error&&<p className="text-sm text-zinc-400">Loading this account’s report…</p>}</section>
}
function Rows({title,rows}:{title:string;rows:Record<string,unknown>[]|null}){const columns=[...new Set((rows??[]).flatMap(r=>Object.keys(r).filter(k=>r[k]!==null)))];return <details className="rounded border border-zinc-800 p-3"><summary className="cursor-pointer text-sm font-semibold">{title} · {rows===null?'Unknown':rows.length}</summary>{rows===null?<p className="mt-3 text-xs text-amber-300">No complete provider observation is available.</p>:!rows.length?<p className="mt-3 text-xs text-zinc-400">No records in this observation.</p>:<div className="mt-3 max-h-80 overflow-auto"><table className="w-full text-xs"><thead><tr>{columns.map(k=><th key={k} className="whitespace-nowrap p-2 text-left text-zinc-500">{k.replace(/_/g,' ')}</th>)}</tr></thead><tbody>{rows.map((r,i)=><tr key={String(r.id??r.ticket??i)} className="border-t border-zinc-800">{columns.map(k=><td key={k} className="max-w-64 break-words p-2">{display(r[k])}</td>)}</tr>)}</tbody></table></div>}</details>}
