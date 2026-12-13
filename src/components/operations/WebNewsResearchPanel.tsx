import {useEffect,useState} from 'react';
import {phaseOAction} from '../../lib/phaseOAgents';

type Policy={version:number;enabled:boolean;daily_request_limit:number;min_interval_seconds:number;max_output_tokens:number;timeout_ms:number;valid_until:string|null;price_valid_until:string};
type Overview={state:string;policy:Policy;day:{requests:number;cost_microusd:number};recent:Array<{id:string;market:string;status:string;created_at:string;charged_cost_microusd:number;safe_error:string|null}>};
const defaults:Policy={version:1,enabled:false,daily_request_limit:4,min_interval_seconds:1800,max_output_tokens:2200,timeout_ms:30000,valid_until:null,price_valid_until:''};
const input='mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 p-2 text-sm';
const dollars=(v:number)=>(Number(v||0)/1e6).toLocaleString('en-US',{style:'currency',currency:'USD',maximumFractionDigits:4});
const eat=(value:string)=>new Date(value).toLocaleString('en-GB',{timeZone:'Africa/Nairobi'})+' EAT';
const limitKeys=['daily_request_limit','min_interval_seconds','max_output_tokens','timeout_ms']as const;
function policyValid(p:Policy|undefined){return !!p&&typeof p.enabled==='boolean'&&Number.isInteger(p.version)&&p.version>0&&Number.isInteger(p.daily_request_limit)&&p.daily_request_limit>=1&&p.daily_request_limit<=12&&Number.isInteger(p.min_interval_seconds)&&p.min_interval_seconds>=900&&p.min_interval_seconds<=86400&&Number.isInteger(p.max_output_tokens)&&p.max_output_tokens>=512&&p.max_output_tokens<=4096&&Number.isInteger(p.timeout_ms)&&p.timeout_ms>=5000&&p.timeout_ms<=30000&&Number.isFinite(Date.parse(p.price_valid_until))&&(p.valid_until===null||Number.isFinite(Date.parse(p.valid_until)));}
function samePolicy(actual:Policy,expected:Policy){return actual.enabled===expected.enabled&&actual.version===expected.version&&limitKeys.every(k=>actual[k]===expected[k])&&(actual.valid_until===expected.valid_until||actual.valid_until!==null&&expected.valid_until!==null&&Date.parse(actual.valid_until)===Date.parse(expected.valid_until));}
export function WebNewsResearchPanel(){
 const[overview,setOverview]=useState<Overview|null>(null),[draft,setDraft]=useState<Policy>(defaults),[expiry,setExpiry]=useState(''),[busy,setBusy]=useState(false),[ready,setReady]=useState(false),[message,setMessage]=useState('');
 async function refresh(){setBusy(true);try{const r=await phaseOAction('WEB_NEWS_OVERVIEW')as Overview;if(r.state!=='OK'||!policyValid(r.policy)||!Array.isArray(r.recent)||!r.day||!Number.isInteger(r.day.requests)||r.day.requests<0||!Number.isFinite(r.day.cost_microusd)||r.day.cost_microusd<0)throw Error('Web research settings or usage are unavailable.');setOverview(r);setDraft(r.policy);setExpiry((r.policy.valid_until??new Date(Date.now()+7*86400000).toISOString()).slice(0,16));setReady(true);setMessage('');return r;}catch(e){setReady(false);setMessage(e instanceof Error?e.message:'Web research settings are unavailable.');throw e;}finally{setBusy(false);}}
 useEffect(()=>{void refresh().catch(()=>undefined);},[]);
 async function save(enabled:boolean){
  if(!overview||!ready)return;setBusy(true);setMessage('');
  try{const fields=enabled?draft:overview.policy;const expected:Policy={...fields,enabled,version:overview.policy.version+1,valid_until:enabled?new Date(expiry+'Z').toISOString():null};const r=await phaseOAction('SAVE_WEB_NEWS_POLICY',{...fields,expected_version:overview.policy.version,enabled,valid_until:expected.valid_until});
   if(r.state!=='SAVED'||!policyValid(r.policy)||!samePolicy(r.policy,expected))throw Error('The saved web research setting was not confirmed.');
   const readback=await refresh();if(!samePolicy(readback.policy,expected))throw Error('The policy changed during refresh. Review the current setting.');
   setMessage(enabled?'Web news research policy saved. Shared allowance, source coverage and channel news permissions still apply.':'New web research paused. Requests already submitted may finish.');
  }catch(e){setReady(false);setMessage(e instanceof Error?e.message:'Save was not confirmed. Refresh before changing again.');}finally{setBusy(false);}
 }
 const active=ready&&overview?.policy.enabled&&!!overview.policy.valid_until&&Date.parse(overview.policy.valid_until)>Date.now();
 return <section aria-label="Web news research" className="space-y-4 rounded-2xl border border-zinc-800 p-5">
  <header className="flex flex-wrap justify-between gap-3"><div><p className="text-xs uppercase tracking-widest text-blue-300">Internet research</p><h2 className="mt-1 text-xl font-bold">Fresh news with cited sources</h2><p className="mt-2 text-sm text-zinc-400">Saved policy: {!ready?'Unavailable':active?'Enabled':'Paused or expired'}. This optional step searches official sources for the scheduled news digest. It does not replace market prices or measure the whole market’s sentiment.</p></div><button disabled={busy} onClick={()=>void refresh().catch(()=>undefined)} className="text-sm text-blue-300 disabled:opacity-40">Refresh web research</button></header>
  {message&&<p role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">{message}</p>}
  <p className="text-sm leading-6 text-zinc-400">One web search tool call per request, shared results for the same news slot, and no repeated paid retries. Both search fees and model tokens count against the existing OpenAI allowance. Turning a channel’s News switch off prevents its news publication; at least one eligible audience is required before scheduled generation.</p>
  <fieldset disabled={busy||!ready} className="grid gap-3 sm:grid-cols-3 disabled:opacity-50">
   <label className="text-xs">Research requests / Nairobi day<input aria-label="Web research daily request limit" className={input} type="number" min="1" max="12" value={draft.daily_request_limit} onChange={e=>setDraft({...draft,daily_request_limit:Number(e.target.value)})}/></label>
   <label className="text-xs">Minimum minutes / market<input aria-label="Web research interval minutes" className={input} type="number" min="15" max="1440" value={draft.min_interval_seconds/60} onChange={e=>setDraft({...draft,min_interval_seconds:Number(e.target.value)*60})}/></label>
   <label className="text-xs">Approval expiry (UTC)<input aria-label="Web research approval expiry" className={input} type="datetime-local" value={expiry} onChange={e=>setExpiry(e.target.value)}/></label>
  </fieldset>
  <div className="flex flex-wrap gap-3"><button disabled={busy||!ready||!expiry} onClick={()=>void save(true)} className="rounded-lg bg-blue-600 px-4 py-2 text-sm disabled:opacity-40">Save and enable web research</button><button disabled={busy||!ready} onClick={()=>void save(false)} className="rounded-lg border border-zinc-700 px-4 py-2 text-sm disabled:opacity-40">Pause web research</button></div>
  <p className="text-xs text-zinc-400">Inputs above are drafts until saved and read back. {ready&&overview?`Today: ${overview.day.requests} requests · ${dollars(overview.day.cost_microusd)} charged or reserved. `:'Current usage unavailable. '}{active&&overview?.policy.valid_until?`Approval expires ${eat(overview.policy.valid_until)}.`:''}</p>
  <details><summary className="cursor-pointer text-sm text-blue-300">Recent research receipts and advanced limits</summary>
   <fieldset disabled={busy||!ready} className="mt-3 grid gap-3 sm:grid-cols-2"><label className="text-xs">Maximum output tokens, including reasoning<input aria-label="Web research output token limit" className={input} type="number" min="512" max="4096" value={draft.max_output_tokens} onChange={e=>setDraft({...draft,max_output_tokens:Number(e.target.value)})}/></label><label className="text-xs">Request timeout, seconds<input aria-label="Web research timeout seconds" className={input} type="number" min="5" max="30" value={draft.timeout_ms/1000} onChange={e=>setDraft({...draft,timeout_ms:Number(e.target.value)*1000})}/></label></fieldset>
   <ul className="mt-3 space-y-2 text-xs text-zinc-400">{(overview?.recent??[]).map(r=><li key={r.id}>{eat(r.created_at)} · {r.market} · {r.status} · {dollars(r.charged_cost_microusd)}{r.safe_error?` · ${r.safe_error}`:''}</li>)}</ul>
  </details>
 </section>;
}
