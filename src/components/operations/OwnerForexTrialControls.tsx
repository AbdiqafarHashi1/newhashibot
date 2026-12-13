import {useEffect,useMemo,useState} from 'react';
import {supabase} from '../../lib/supabase';
import {adminRequestError} from '../../lib/adminRequestError';
import {ownerForexTrialAccountEligible,ownerForexTrialChoices,ownerForexTrialRiskCeiling,ownerForexTrialProfile} from '../../../supabase/functions/_shared/owner-forex-phase3-trial';

type Account={id:string;customer_id:string;provider_account_identity:string;provider:string;environment:string;account_mode:string;policy_version:string|null;runtime_control:string;execution_enabled:boolean;policy_overrides:Record<string,unknown>};
type TrialStatus={created_at?:string;permitted?:boolean;permission_reason?:string;safe_metadata?:{state?:string;published?:number;reasons?:string[];profile_revision?:string}};
export function OwnerForexTrialControls({account,onSaved}:{account:Account;onSaved:()=>Promise<void>}){
 const current=account.policy_overrides?.owner_forex_phase3_trial as {profile_revision?:string;expires_at?:string;risk_pct?:number;strategies?:{id:string}[]}|undefined;
 const key=JSON.stringify(current??null),choices=useMemo(()=>ownerForexTrialChoices(account),[account]),maximum=ownerForexTrialRiskCeiling(account);
 const defaults=useMemo(()=>choices.filter(c=>c.id==='forex.custom-replacement-gold-rsi-h1-v1').map(c=>c.id),[choices]);
 const [owner,setOwner]=useState<string|null>(null),[ids,setIds]=useState<string[]>(defaults),[risk,setRisk]=useState(Math.min(.25,maximum)),[days,setDays]=useState(7),[pending,setPending]=useState(false),[notice,setNotice]=useState(''),[status,setStatus]=useState<TrialStatus|null>(null);
 useEffect(()=>{let active=true;void supabase.auth.getUser().then(({data})=>{if(active)setOwner(data.user?.id??null)});return()=>{active=false}},[]);
 useEffect(()=>{const p=JSON.parse(key);setIds(Array.isArray(p?.strategies)?p.strategies.map((s:{id:string})=>s.id):defaults);setRisk(typeof p?.risk_pct==='number'?p.risk_pct:Math.min(.25,maximum));setDays(7);setStatus(null);setNotice('')},[account.id,key,defaults,maximum]);
 if(account.policy_overrides?.ai_execution||!ownerForexTrialAccountEligible(account)||owner!==account.customer_id)return null;
 const running=['START','RESUME'].includes(account.runtime_control);
 const expired=!!current&&Date.parse(current.expires_at??'')<=Date.now(),profileValid=!!ownerForexTrialProfile(account);
 const save=async()=>{setPending(true);setNotice('');try{
  const {data,error}=await supabase.functions.invoke('phase-h-authority',{body:{action:'configure_owner_forex_phase3_trial',execution_account_id:account.id,strategies:ids,risk_pct:risk,valid_days:days}});
  if(error||data?.state!=='SAVED')throw Error(await adminRequestError(data,error));
  await onSaved();setNotice('Owner trial saved with a new revision. Entries remain paused. Use the account start control when the connected account is ready.');
 }catch(e){setNotice(e instanceof Error?e.message:'Owner trial was not saved')}finally{setPending(false)}};
 const revoke=async()=>{setPending(true);setNotice('');try{
  const {data,error}=await supabase.functions.invoke('phase-h-authority',{body:{action:'revoke_owner_forex_phase3_trial',execution_account_id:account.id}});
  if(error||data?.state!=='REVOKED')throw Error(await adminRequestError(data,error));
  await onSaved();setNotice('Owner trial revoked. New entries are paused and existing position management continues. Select the normal strategy configuration before starting again.');
 }catch(e){setNotice(e instanceof Error?e.message:'Owner trial was not revoked')}finally{setPending(false)}};
 const refresh=async()=>{setPending(true);setNotice('');try{
  const {data,error}=await supabase.functions.invoke('phase-h-authority',{body:{action:'owner_forex_trial_status',execution_account_id:account.id}});
  if(error||data?.state!=='LOADED')throw Error(await adminRequestError(data,error));
  setStatus(data.data);if(!data.data)setNotice('No private trial scan is recorded for this account yet.');
 }catch(e){setNotice(e instanceof Error?e.message:'Trial status unavailable')}finally{setPending(false)}};
 return <details className="mt-5 rounded-lg border border-cyan-800 p-4">
  <summary className="cursor-pointer font-semibold">Owner Forex &amp; Gold trial · {account.environment} · {account.account_mode.replaceAll('_',' ')}</summary>
  <p className="mt-2 text-xs text-zinc-400">Test the selected development strategies on this account with its ordinary AccountBrain, margin limits and native protection. Trial signals are private to this account. These strategies remain performance unqualified.</p>
  {account.environment==='live'&&<p className="mt-2 text-xs text-zinc-400">The account's existing live permission, approved equity ceiling and risk limit still apply. Selecting a trial does not create live permission.</p>}
  <fieldset disabled={pending} className="mt-4 space-y-4">
   <div className="grid gap-2 sm:grid-cols-2">{choices.map(c=><label key={c.id} className="text-sm"><input type="checkbox" checked={ids.includes(c.id)} onChange={e=>setIds(previous=>e.target.checked?[...previous,c.id]:previous.filter(id=>id!==c.id))}/> {c.label}<span className="ml-2 text-xs text-zinc-400">{c.frozen_strategy.timeframes.join(', ')} · {c.frozen_strategy.symbols.join(', ')}</span></label>)}</div>
   <div className="grid gap-3 sm:grid-cols-2"><label className="text-sm">Trial risk ceiling (%)<input aria-label="Owner Forex trial risk ceiling" className="mt-1 block rounded bg-zinc-900 p-2" type="number" min=".01" max={maximum} step=".01" value={risk} onChange={e=>setRisk(Number(e.target.value))}/></label><label className="text-sm">Valid for days<input aria-label="Owner Forex trial duration days" className="mt-1 block rounded bg-zinc-900 p-2" type="number" min="1" max="30" step="1" value={days} onChange={e=>setDays(Number(e.target.value))}/></label></div>
   <p className="text-xs text-zinc-400">The trial ceiling is further limited by the account's policy, current equity, provider rules and any live approval. Each save freezes the exact strategy versions and settings for this account.</p>
   {running&&<p className="text-xs text-amber-200">Pause new entries with the account controls before replacing the trial configuration.</p>}
   <button type="button" disabled={running||!ids.length||!Number.isFinite(risk)||risk<.01||risk>maximum||!Number.isInteger(days)||days<1||days>30} onClick={()=>void save()} className="rounded bg-cyan-700 px-4 py-2 text-sm disabled:opacity-40">Save owner trial · keep entries paused</button>
  </fieldset>
  {current&&<div className="mt-3 text-xs text-zinc-400"><p className="break-all">{expired?'Expired · trial entries inactive':!profileValid?'Inactive · trial profile no longer matches this account':status?.permitted===false?'Inactive · current account permission is unavailable':!running||!account.execution_enabled?'Configured · trial entries paused':'Configured · account entry controls enabled'} · Revision {current.profile_revision??'Unavailable'} · expires {current.expires_at?new Date(current.expires_at).toLocaleString('en-KE',{timeZone:'Africa/Nairobi'}):'Unavailable'}</p><button type="button" disabled={pending} onClick={()=>void revoke()} className="mt-2 rounded border border-zinc-700 px-3 py-2">Revoke owner trial &amp; pause entries</button><p className="mt-2">Revoking removes this trial selection so you can return to the normal strategy configuration. Existing positions keep their management.</p></div>}
  <button type="button" disabled={pending} onClick={()=>void refresh()} className="mt-4 rounded border border-zinc-700 px-3 py-2 text-xs">Refresh latest private trial scan</button>
  {status&&<p className="mt-2 text-xs text-zinc-300">Current trial permission: {status.permitted?'active':'inactive'}{status.permission_reason?` · ${status.permission_reason}`:''} · Last scan: {status.safe_metadata?.state??'Not recorded'} · {status.safe_metadata?.published??0} new private candidates · {status.created_at?new Date(status.created_at).toLocaleString('en-KE',{timeZone:'Africa/Nairobi'}):'Time unavailable'}{status.safe_metadata?.reasons?.length?` · ${status.safe_metadata.reasons.join(', ')}`:''}</p>}
  {notice&&<p role="status" className="mt-3 text-sm text-cyan-200">{notice}</p>}
 </details>;
}
