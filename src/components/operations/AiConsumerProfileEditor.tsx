import {useCallback,useEffect,useRef,useState} from 'react';
import {telegramAdminAction} from '../../lib/telegramContentPolicy';
import {AI_CONSUMER_HOLDING_BOUNDS,type AiConsumerProfile,type AiConsumerProfileId} from '../../../supabase/functions/_shared/ai-consumer-profiles';
import {parseAiConsumerProfileEditState,validateAiConsumerProfileChanges,type AiConsumerProfileEditState,type AiConsumerProfileChanges} from '../../../supabase/functions/_shared/ai-consumer-profile-editing';
import {canonicalAiValue} from '../../../supabase/functions/_shared/ai-opportunity-contract';

type Track='SCALP'|'INTRADAY';
type Draft={SCALP:{enabled:boolean;minutes:string};INTRADAY:{enabled:boolean;minutes:string};management:AiConsumerProfile['preferredManagement']};
const field='mt-1 block w-full rounded border border-zinc-700 bg-zinc-950 p-2 text-zinc-100';
const button='rounded border border-cyan-800 bg-cyan-950 px-3 py-2 text-sm disabled:opacity-40';
const holding=(seconds:number|null)=>seconds===null?'Off':seconds%3600===0?`${seconds/3600}h`:`${seconds/60} min`;
const management=(kind:AiConsumerProfile['preferredManagement'])=>kind==='FULL_TARGET'?'One full target':'Half at TP1, then runner';
function draftFor(profile:AiConsumerProfile):Draft{
 const track=(key:Track)=>({enabled:profile.maximumHoldingSeconds[key]!==null,minutes:String((profile.maximumHoldingSeconds[key]??AI_CONSUMER_HOLDING_BOUNDS[key].minimum)/60)});
 return {SCALP:track('SCALP'),INTRADAY:track('INTRADAY'),management:profile.preferredManagement};
}
function changesFor(draft:Draft):AiConsumerProfileChanges{
 return {maximumHoldingSeconds:{SCALP:draft.SCALP.enabled?Number(draft.SCALP.minutes)*60:null,INTRADAY:draft.INTRADAY.enabled?Number(draft.INTRADAY.minutes)*60:null},preferredManagement:draft.management};
}
const blockerLabel=(code:string)=>({
 AI_PROFILE_SOURCE_MUST_BE_OFF:'Pause original AI discovery',AI_PROFILE_SCANNER_MUST_BE_OFF:'Pause the legacy scanner',
 AI_PROFILE_ACTIVE_EXECUTION_ACCOUNTS:'Pause AI account entry brains',
 AI_PROFILE_SOURCE_CLAIMS_PENDING:'Wait for original AI requests to finish',AI_PROFILE_HYBRID_REVIEWS_PENDING:'Wait for strategy reviews to finish',
 AI_PROFILE_AUTHORIZATION_WORK_PENDING:'Wait for account entry authorization to settle',
 AI_PROFILE_ENTRY_RESERVATIONS_PENDING:'Reconcile pending entry reservations',AI_PROFILE_MT5_ENTRIES_PENDING:'Reconcile pending MT5 entries',
 AI_PROFILE_CERTIFIED_ENTRY_CLAIMED:'Reconcile claimed execution entries',AI_PROFILE_CRYPTO_ENTRIES_PENDING:'Reconcile pending crypto entries',
 AI_PROFILE_MT5_ENTRY_RECONCILIATION:'Complete MT5 entry reconciliation',AI_PROFILE_NATIVE_ORDERS_PENDING:'Reconcile pending native orders',
 AI_PROFILE_LEGACY_ENTRY_WORK_PENDING:'Wait for legacy entry work to settle',
} as Record<string,string>)[code]??code.toLowerCase().replaceAll('_',' ');

/** Shared mode settings are edited only through the server's atomic paused-state
 * check. A local disabled button is convenience, never the permission boundary. */
export function AiConsumerProfileEditor({onSaved}:{onSaved?:()=>void|Promise<unknown>}){
 const [view,setView]=useState<AiConsumerProfileEditState|null>(null),[selected,setSelected]=useState<AiConsumerProfileId>('SIGNAL_CRYPTO');
 const [draft,setDraft]=useState<Draft|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[needsReload,setNeedsReload]=useState(false);
 const request=useRef(0),selectedRef=useRef(selected);
 const load=useCallback(async()=>{
  const generation=++request.current;setBusy(true);
  try{
   const fresh=parseAiConsumerProfileEditState(await telegramAdminAction('AI_CONSUMER_PROFILE_EDIT_STATE'));
   if(generation!==request.current)return null;
   const profile=fresh.catalog.find(p=>p.id===selectedRef.current)??fresh.catalog[0];
   selectedRef.current=profile.id;setSelected(profile.id);setDraft(draftFor(profile));setView(fresh);setNeedsReload(false);setNotice('');return fresh;
  }catch(error){if(generation===request.current){setView(null);setDraft(null);setNeedsReload(true);setNotice(error instanceof Error?error.message:'Shared profile settings are unavailable.');}return null;}
  finally{if(generation===request.current)setBusy(false);}
 },[]);
 useEffect(()=>{void load();return()=>{request.current++;};},[load]);
 const profile=view?.catalog.find(p=>p.id===selected);
 let valid=false,dirty=false;
 if(view&&profile&&draft)try{
  const changes=validateAiConsumerProfileChanges(changesFor(draft),profile.id,{revision:view.revision,profiles:view.catalog});
  valid=true;dirty=canonicalAiValue(changes)!==canonicalAiValue({maximumHoldingSeconds:profile.maximumHoldingSeconds,preferredManagement:profile.preferredManagement});
 }catch{ /* The controls show the supported bounds before submission. */ }
 const choose=(id:AiConsumerProfileId)=>{
  const row=view?.catalog.find(p=>p.id===id);if(!row)return;selectedRef.current=id;setSelected(id);setDraft(draftFor(row));setNotice('');
 };
 const save=async()=>{
  if(!view||!profile||!draft)return;
  setBusy(true);setNotice('');
  try{
   const changes=validateAiConsumerProfileChanges(changesFor(draft),profile.id,{revision:view.revision,profiles:view.catalog});
   const result=parseAiConsumerProfileEditState(await telegramAdminAction('SAVE_AI_CONSUMER_PROFILE',{expected_revision:view.revision,profile_id:profile.id,changes}));
   if(!['SAVED','UNCHANGED'].includes(result.state??''))throw Error('Profile save was not confirmed. Refresh before trying again.');
   const fresh=parseAiConsumerProfileEditState(await telegramAdminAction('AI_CONSUMER_PROFILE_EDIT_STATE'));
   if(fresh.revision!==result.revision||canonicalAiValue(fresh.catalog)!==canonicalAiValue(result.catalog))throw Error('The saved profile readback changed. Refresh before making another edit.');
   setView(fresh);setDraft(draftFor(fresh.catalog.find(p=>p.id===profile.id)!));setNeedsReload(false);
   await onSaved?.();setNotice(`Shared profile saved at revision ${fresh.revision}. New scans and entries use this revision when their controls are restarted. Existing positions keep their recorded management.`);
  }catch(error){setNeedsReload(true);setNotice((error instanceof Error?error.message:'Profile save was not confirmed.')+' Refresh the saved state before trying again.');}
  finally{setBusy(false);}
 };
 return <section id="ai-consumer-profiles" aria-label="Shared trading profiles" className="space-y-4 rounded-xl border border-cyan-900 bg-zinc-950/40 p-4">
  <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="text-lg font-semibold">Shared trading profiles</h3><button type="button" className={button} disabled={busy} onClick={()=>void load()}>{busy?'Loading profile state…':'Refresh profiles'}</button></div>
  <p className="text-sm text-zinc-400">GodMode administrators can edit these shared profiles; customers cannot. Every customer in a mode receives the same trading brief. The account brain still applies that account’s capital, provider limits and objective. These are operating settings; they do not establish profitable or optimal performance.</p>
  {notice&&<p role="status" className="rounded border border-amber-900 p-3 text-sm text-amber-200">{notice}</p>}
  {view&&<>
   <p className="text-sm">Saved catalog revision <strong>{view.revision}</strong> · {view.editable?'Ready to edit while trading is paused':'Pause new trading before editing'}</p>
   <p className="text-sm text-zinc-400">Saving requires original AI discovery, the legacy scanner and every AI account entry brain to be paused, with no pending or uncertain orders or in-flight AI requests. The server checks this again when saving. Open-position protection continues under each trade’s original terms.</p>
   {!!view.blockers.length&&<ul aria-label="Profile edit blockers" className="list-disc space-y-1 pl-5 text-sm text-amber-200">{view.blockers.map(b=><li key={b.code}>{blockerLabel(b.code)}{b.count>1?` (${b.count})`:''}</li>)}</ul>}
   <div className="overflow-x-auto"><table className="w-full text-left text-sm"><caption className="mb-2 text-left text-zinc-400">Current saved briefs for new opportunities</caption><thead><tr><th className="p-2">Mode / market</th><th className="p-2">Scalp hold</th><th className="p-2">Intraday hold</th><th className="p-2">Management preference</th></tr></thead><tbody>{view.catalog.map(p=><tr key={p.id} className="border-t border-zinc-800"><th scope="row" className="p-2 font-normal">{p.label}</th><td className="p-2">{holding(p.maximumHoldingSeconds.SCALP)}</td><td className="p-2">{holding(p.maximumHoldingSeconds.INTRADAY)}</td><td className="p-2">{management(p.preferredManagement)}</td></tr>)}</tbody></table></div>
   {profile&&draft&&<fieldset disabled={busy||!view.editable||needsReload} className="space-y-4 rounded border border-zinc-800 p-4">
    <legend className="px-1 text-sm font-medium">Edit one shared mode profile</legend>
    <label className="block text-sm">Profile<select aria-label="Shared mode profile" className={field} value={selected} onChange={e=>choose(e.target.value as AiConsumerProfileId)}>{view.catalog.map(p=><option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
    <p className="text-sm text-zinc-400">{profile.purpose}</p>
    <div className="grid gap-4 sm:grid-cols-2">{(['SCALP','INTRADAY'] as const).map(track=>{
     const bounds=AI_CONSUMER_HOLDING_BOUNDS[track],label=track==='SCALP'?'Scalp':'Intraday';
     return <div key={track} className="space-y-2 text-sm"><label className="block"><input type="checkbox" checked={draft[track].enabled} onChange={e=>setDraft({...draft,[track]:{...draft[track],enabled:e.target.checked}})}/> Enable {label.toLowerCase()} opportunities</label>
      {draft[track].enabled&&<label className="block">{label} maximum hold · minutes<input aria-label={`${label} maximum hold minutes`} className={field} type="number" min={bounds.minimum/60} max={bounds.maximum/60} step={bounds.step/60} value={draft[track].minutes} onChange={e=>setDraft({...draft,[track]:{...draft[track],minutes:e.target.value}})}/><span className="mt-1 block text-xs text-zinc-400">{bounds.minimum/60}–{bounds.maximum/60} minutes, in {bounds.step/60}-minute steps.</span></label>}
     </div>;
    })}</div>
    <label className="block text-sm">Preferred trade management<select aria-label="Preferred trade management" className={field} value={draft.management} onChange={e=>setDraft({...draft,management:e.target.value as Draft['management']})}><option value="TP1_THEN_RUNNER">Half at TP1, then a protected runner</option><option value="FULL_TARGET">One full target</option></select></label>
    <p className="text-xs text-zinc-400">Enable at least one style. Holding limits are ceilings, not promises to hold until that time. GPT may use either supported exit plan when suitable and may return no opportunity. This preference does not rewrite a native strategy’s exits or an open position.</p>
    <p className="text-xs text-zinc-400">A holding ceiling shorter than every enabled source candle interval makes that style ineligible. Enable a compatible source timeframe before restarting discovery.</p>
    <button type="button" className={button} disabled={!valid||!dirty} onClick={()=>void save()}>Save shared profile</button>
   </fieldset>}
  </>}
 </section>;
}
