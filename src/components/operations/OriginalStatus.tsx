import {SignalOperations} from "./SignalOperations";
import {sameAiOpportunitySourceUse,type AiOpportunitySourceUse} from '../../../supabase/functions/_shared/ai-source-use';
import {useEffect,useState} from 'react';
import {supabase} from '../../lib/supabase';
import {BYBIT_TRADFI} from '../../../supabase/functions/_shared/bybit-opportunity-market';

type Worker={observed_at:string;status:string;reason:string|null;skipped:number};
type Account={id:string;provider:string;account_mode:string;environment:string;provider_health:string;last_synchronized_at:string|null;
 runtime_control:string;locked:boolean;demoSignalMirror?:boolean;used:number;bonus:boolean;bonusReady:boolean;uncertain:number;occupied:number;permissions:Record<string,string>|null};
type Source={venue:string;licensed:boolean;observed:string|null;status:string|null;reason:string|null;lastGood:number;calls:number;weight:number;endpoints:Record<string,number>|null};
type Status={signalLimitMode?:'UNLIMITED';signalDailyLimit?:null;sourceUse?:AiOpportunitySourceUse;privateScopeAllowed?:boolean;privateAccountLabel?:string;model?:string;sources?:Source[];day:string;crypto:number;forex:number;accounts:Account[];workers:Record<string,Worker>|null;
 usage:{calls:number;unsettled:number;input:number;output:number;cached:number;settled:number;remaining:number;todayRemaining:number;todayTokens:number;periodTokens:number;end:string|null;enabled:boolean}};
type Program={source_use?:AiOpportunitySourceUse;mode:string;version:number;min_interval_seconds?:number;swing_enabled?:boolean;event_cooldown_seconds?:number|null};
const money=(n:number)=>(n/1000000).toLocaleString('en-US',{style:'currency',currency:'USD',maximumFractionDigits:5});
const stamp=(at:string|null|undefined)=>at?new Date(at).toLocaleString('en-GB',{timeZone:'Africa/Nairobi'})+' EAT':'Unavailable';
const fresh=(at:string|null|undefined,maxAge=300000)=>at&&Date.parse(at)<=Date.now()&&Date.parse(at)>Date.now()-maxAge;
const button='rounded-lg border border-teal-700 px-3 py-2 text-teal-200 disabled:opacity-40';

export function OriginalStatus({program,demand,reload}:{program:Program;demand:boolean;reload:()=>Promise<unknown>}){
 const [data,setData]=useState<Status>(),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);

 async function load(){
  const r=await supabase.rpc('admin_original_status');
  setData(!r.error&&r.data?.usage&&Array.isArray(r.data.accounts)?r.data:undefined);
 }
 useEffect(()=>{void load();},[program]);
 async function save(name:string,args:Record<string,unknown>){
  setBusy(true);setMessage('');
  try{
   const r=await supabase.rpc(name,args);if(r.error)throw Error();
   await reload();await load();setMessage('Policy saved. Activation controls are unchanged.');return true;
  }catch{setMessage('Policy change unconfirmed. Check paused state, current evidence and administrator access.');return false;}finally{setBusy(false);}
 }
 if(!data)return <p className="text-sm text-amber-200">Live signal counts and model receipts unavailable.</p>;
 const {usage:u,workers}=data,w=workers?.watcher,g=workers?.discovery;
 const privateDemo=program.source_use?.kind==='PRIVATE_OWNER_DEMO';
 let privateVerified=false;try{privateVerified=privateDemo&&data.privateScopeAllowed===true&&sameAiOpportunitySourceUse(program.source_use,data.sourceUse);}catch{/* An incomplete status receipt never authorizes private use. */}
 const status=program.mode==='OFF'?'Paused':privateDemo&&!privateVerified?'Held · private demo scope unverified':!privateDemo&&!data.sources?.find(s=>s.venue==='BYBIT')?.licensed?'Held · commercial permission unverified':!demand?'Sleeping · no eligible consumers':!u.enabled?'Sleeping · inactive budget':
  !u.remaining||!u.todayRemaining||!u.todayTokens||!u.periodTokens?'Sleeping · allowance exhausted':!fresh(g?.observed_at,((program.min_interval_seconds??3600)+300)*1000)?'Configured · recent worker receipt unavailable':
  g?.status==='COMPLETE'?'Running · last analysis complete':g?.reason?.replaceAll('_',' ')??g?.status;
 return <section aria-label="Original discovery status" className="space-y-3 rounded-xl border border-zinc-700 p-4 text-sm">
  <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">GPT discovery · {status}</h3><button className={button} onClick={()=>void load()}>Refresh receipts</button></div>
  {privateDemo&&<p className="text-xs text-teal-200">Private demo account: {data.privateAccountLabel||"Your linked Bybit demo account"}</p>}
  <p className="text-xs text-zinc-400">Bybit model {data.model??'unavailable'} · Last pass {stamp(g?.observed_at)} · {g?.skipped??0} skipped passes · Watcher {fresh(w?.observed_at)?w?.status:'unverified'} · {stamp(w?.observed_at)}</p>
  {data.sources?.filter(s=>!privateDemo||s.venue==='BYBIT').map(s=><div key={s.venue} className="rounded-lg bg-zinc-900 p-3 text-xs">
   <strong>{s.venue} · {s.venue==='BYBIT'?(s.status==='FALLBACK_HEALTHY'?'Official Bybit backup':'Primary'):'Shadow analysis only'}</strong> · {privateDemo?(privateVerified?'Private demo scope verified · ':'Private demo scope unverified · '):''}{s.licensed?'Commercial permission recorded':'Commercial use disabled'}
   <p>Last discovery check {stamp(s.observed)} · {s.status?.replaceAll('_',' ')??'Unavailable'} · {s.reason?.replaceAll('_',' ')}</p>
   <p>Last candle {stamp(s.lastGood?new Date(s.lastGood).toISOString():null)} · {s.calls??0} discovery reads · {s.weight??0} request weight</p>
   {s.endpoints&&<p>Latest pass {Object.entries(s.endpoints).map(([k,v])=>k+' × '+v).join(' · ')}</p>}
  </div>)}
  <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
   {[...(!privateDemo?[[data.day+' · Nairobi VIP signal admissions',data.crypto+' Crypto · '+data.forex+' Forex & Gold · '+(data.signalLimitMode==='UNLIMITED'&&data.signalDailyLimit===null?'No daily limit':'Publication policy unverified')]]:[]),['Settled calls this period',u.calls+' successful · '+u.unsettled+' unsettled'],
     ['Input / output tokens',u.input.toLocaleString()+' / '+u.output.toLocaleString()],['Settled spend',money(u.settled)],['Remaining today',money(u.todayRemaining)],['Remaining in period',money(u.remaining)],
     ['Tokens remaining today',u.todayTokens?.toLocaleString()??'Unavailable'],['Tokens remaining in period',u.periodTokens?.toLocaleString()??'Unavailable']].map(([label,value])=>
    <div key={label} className="rounded-lg bg-zinc-900 p-3"><dt className="text-xs text-zinc-400">{label}</dt><dd className="mt-1 font-semibold">{value}</dd></div>)}
  </dl>
  <p className="text-xs text-zinc-400">Configured allowance through {stamp(u.end)}. Remaining limits include reservations. These figures do not establish an OpenAI credit balance. {u.cached.toLocaleString()} cached input tokens.</p>
  <SignalOperations/>
  <fieldset className="flex flex-wrap gap-3" disabled={program.mode!=='OFF'||busy}>
   <button className={button} onClick={()=>void save('admin_original_policy',{p_version:program.version,p_swing:!program.swing_enabled,p_cooldown:program.event_cooldown_seconds??null})}>{program.swing_enabled?'Disable':'Allow'} 48–72 hour swing</button>
   <button className={button} onClick={()=>void save('admin_original_policy',{p_version:program.version,p_swing:program.swing_enabled,p_cooldown:program.event_cooldown_seconds?null:1800})}>{program.event_cooldown_seconds?'Disable':'Allow'} volatility review · 30 min cooldown</button>
  </fieldset>
  <p className="text-xs text-zinc-400">Change these options while paused. Swing requires 1h triggers. Volatility reviews require 5m triggers, current demand and budget.</p>
  {!privateDemo&&<details><summary>Account limits, risk locks and verification · {data.accounts.length} accounts</summary>
   {data.accounts.map(a=><article key={a.id} className="mt-3 space-y-2 border-t border-zinc-800 pt-3 text-xs">
    <p className="break-all">{a.provider} · {a.environment} · {a.account_mode} · {a.id}</p>
    <p>{a.runtime_control} · {a.locked?'Risk lock active':'No objective stop recorded'} · {fresh(a.last_synchronized_at)?a.provider_health:'Provider health unverified'} · {stamp(a.last_synchronized_at)}</p>
    <p>{a.occupied} open or reserved · {a.uncertain} uncertain · {a.demoSignalMirror===true?'Admin demo sampling · no daily entry limit':a.account_mode==='PERSONAL'?Math.min(3,a.used)+'/3 normal · '+(a.used>3?1:0)+'/1 bonus':'Firm policy applies'}</p>
    {a.provider.toLowerCase()==='bybit'&&a.account_mode==='PERSONAL'&&<AccountVerification account={a} busy={busy} save={save}/>}
   </article>)}
  </details>}
  {message&&<p role="status" className="text-amber-200">{message}</p>}
 </section>;
}

/** Keep a receipt draft inside its own account row, including after a refresh. */
function AccountVerification({account:a,busy,save}:{account:Account;busy:boolean;save:(name:string,args:Record<string,unknown>)=>Promise<boolean>}){
 const [symbol,setSymbol]=useState(BYBIT_TRADFI[0]),[ref,setRef]=useState('');
 return <><ul className="grid gap-1 text-xs sm:grid-cols-2">{BYBIT_TRADFI.map(s=><li key={s} className={a.permissions?.[s]?'text-emerald-300':'text-amber-300'}>{s} · {a.permissions?.[s]==='infinity'?'Until revoked or reconnected':a.permissions?.[s]?stamp(a.permissions[s]):'Copy blocked · verification missing or expired'}</li>)}</ul>
    <fieldset className="space-y-2" disabled={busy||['START','RESUME'].includes(a.runtime_control)}>
     {a.demoSignalMirror!==true&&<><button className={button} onClick={()=>void save('admin_bybit_policy',{p_account:a.id,p_bonus:!a.bonus})}>{a.bonus?'Disable':'Authorize'} conditional fourth entry</button>
     <p>{a.bonus?(a.bonusReady?'Daily prerequisites met. Final setup and risk review required.':'Fourth entry held pending daily prerequisites.'):'Fourth entry disabled.'}</p></>}
     <p>Record only verified agreement, account and region eligibility.  {a.demoSignalMirror===true&&a.environment==='demo'?'Owner demo confirmations stay valid until revoked or the connection changes. Expired receipts need fresh verification.':'This account requires renewal after seven days.'} Never enter credentials.</p>
     <div className="flex flex-wrap gap-2"><select aria-label="Contract verification" className="bg-zinc-900" value={symbol} onChange={e=>{setSymbol(e.target.value);setRef('');}}>{BYBIT_TRADFI.map(s=><option key={s}>{s}</option>)}</select>
      <input className="rounded bg-zinc-900 p-2" aria-label="Verification receipt ID" placeholder="Verification receipt ID" value={ref} onChange={e=>setRef(e.target.value)}/>
      <button className={button} disabled={!a.permissions?.[symbol]&&!/^[a-zA-Z0-9._:-]{6,100}$/.test(ref)} onClick={()=>void save('admin_bybit_policy',{p_account:a.id,p_symbol:symbol,p_reference:a.permissions?.[symbol]?null:ref,p_bonus:a.bonus}).then(ok=>{if(ok)setRef('');})}>{a.permissions?.[symbol]?'Revoke approval':'Record verification'}</button>
     </div><p>{a.permissions?.[symbol]==='infinity'?'Verified for this connection':a.permissions?.[symbol]?'Verified until '+stamp(a.permissions[symbol]):'No current verification'}</p>
    </fieldset></>;
}
