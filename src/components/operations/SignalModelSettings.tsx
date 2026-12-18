import {useEffect,useState} from 'react';
import {phaseOAction} from '../../lib/phaseOAgents';
import type {SignalModelPrice,SignalSetupModel,SignalSetupSnapshot} from '../../lib/signalSetupFlow';

const field='mt-1 block w-full rounded-lg border border-zinc-700 bg-zinc-950 p-2 text-sm';
const rates=[['input_microusd_per_token','Input'],['output_microusd_per_token','Output, including reasoning'],['cached_input_microusd_per_token','Cached input'],['cache_write_microusd_per_token','Cache write allowance']] as const;
const dateInput=(value:string)=>Number.isFinite(Date.parse(value))?new Date(Date.parse(value)+3*3600_000).toISOString().slice(0,16):'';

/** Ordinary setup uses the prepared models/prices. Maintenance stays available
 * here when an administrator later changes providers or renews price evidence. */
export function SignalModelSettings({model,prices,onSaved}:{model:SignalSetupModel|null;prices:SignalModelPrice[]|null;onSaved:()=>Promise<SignalSetupSnapshot>}) {
 const [draft,setDraft]=useState<SignalSetupModel|null>(model),[price,setPrice]=useState<SignalModelPrice|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 useEffect(()=>{setDraft(model);setPrice(prices?.find(row=>row.model===model?.analysis_model)??null);},[model,prices]);
 async function saveModel(){if(!draft)return;setBusy(true);setNotice('');try{
  const result=await phaseOAction('SAVE_CONFIG',{...draft,role:'CONTENT_PROOF',enabled:draft.enabled});
  if(result.state!=='SAVED')throw Error('The model settings were not confirmed.');
  const current=await onSaved();if(current.model?.model!==draft.model||current.model.analysis_model!==draft.analysis_model||current.model.monthly_budget_units!==draft.monthly_budget_units)throw Error('The saved model settings did not match the request. Refresh before changing them again.');
  setNotice('Analysis settings saved and refreshed. No analysis was generated.');
 }catch(error){setNotice(error instanceof Error?error.message:'Model settings could not be saved.');}finally{setBusy(false);}}
 async function savePrice(){if(!price)return;setBusy(true);setNotice('');try{
  const result=await phaseOAction('SAVE_AI_MODEL_PRICE',price);
  if(result.state!=='SAVED')throw Error('The price update was not confirmed.');
  const current=await onSaved(),saved=current.model_prices?.find(row=>row.provider===price.provider&&row.model===price.model);
  if(!saved||rates.some(([key])=>saved[key]!==price[key])||saved.enabled!==price.enabled||Date.parse(saved.valid_until)!==Date.parse(price.valid_until))throw Error('The saved price record did not match the request. Refresh before changing it again.');
  setNotice('Verified model price record saved. No API request was generated.');
 }catch(error){setNotice(error instanceof Error?error.message:'The price record could not be saved.');}finally{setBusy(false);}}
 return <details id="signal-model-settings" className="rounded-xl border border-zinc-800 p-5">
  <summary className="cursor-pointer font-semibold">Advanced · analysis model and verified prices</summary>
  <p className="mt-3 text-sm leading-6 text-zinc-400">Normal setup uses the prepared models. Your key, channel IDs and spending allowance are entered in the main setup. These controls are for later model changes and price maintenance.</p>
  <p className="mt-2 text-sm text-zinc-300">Analysis: {model?.analysis_model??'Unavailable'} · routine content and Bybit discovery: {model?.model??'Unavailable'}.</p>
  {notice&&<p role="status" className="mt-3 text-sm text-amber-200">{notice}</p>}
  {!draft?<p className="mt-3 text-sm text-amber-200">The prepared model settings could not be read. Refresh setup.</p>:<fieldset disabled={busy} className="mt-4 space-y-4">
   <div className="grid gap-3 md:grid-cols-3">
    <label className="text-sm">Analysis model<input aria-label="Signal analysis model" className={field} value={draft.analysis_model} onChange={e=>setDraft({...draft,analysis_model:e.target.value.trim()})}/></label>
    <label className="text-sm">Routine content and Bybit discovery model<input aria-label="Signal routine model" className={field} value={draft.model} onChange={e=>setDraft({...draft,model:e.target.value.trim()})}/></label>
    <label className="text-sm">Monthly token ceiling<input aria-label="Signal monthly token ceiling" type="number" min={1} max={100_000_000} className={field} value={draft.monthly_budget_units} onChange={e=>setDraft({...draft,monthly_budget_units:Number(e.target.value)})}/></label>
   </div>
   <p className="text-xs leading-6 text-zinc-400">A model change requires a new access check. The separate dollar allowance remains the spending limit. Start Signal Mode enables the prepared analysis role when the other checks pass.</p>
   <button className="rounded-lg border border-zinc-700 px-4 py-2 text-sm" onClick={()=>void saveModel()}>Save analysis settings</button>
   <details className="rounded-lg border border-zinc-800 p-4"><summary className="cursor-pointer text-sm font-semibold">Maintain verified API price records</summary>
    <p className="mt-3 text-xs leading-6 text-zinc-400">Use current official prices, quoted in USD per one million tokens. Existing price evidence is shown below. Saving a record never buys credits or enables generation.</p>
    <label className="mt-3 block text-sm">Price record<select aria-label="Signal model price record" className={field} value={price?.model??''} onChange={e=>setPrice(prices?.find(row=>row.model===e.target.value)??null)}><option value="">Select an existing model</option>{prices?.map(row=><option key={row.model} value={row.model}>{row.model}</option>)}</select></label>
    {price&&<div className="mt-3 space-y-3">
     <label className="block text-sm">Model identifier<input aria-label="Price model identifier" className={field} value={price.model} onChange={e=>setPrice({...price,model:e.target.value.trim()})}/></label>
     <div className="grid gap-3 sm:grid-cols-2">{rates.map(([key,label])=><label key={key} className="text-xs">{label} · USD / million tokens<input aria-label={`${label} price per million tokens`} className={field} type="number" min={0} step="any" value={price[key]} onChange={e=>setPrice({...price,[key]:Number(e.target.value)})}/></label>)}</div>
     <label className="block text-sm">Official price source<input aria-label="Official model price source" type="url" className={field} value={price.source_url} onChange={e=>setPrice({...price,source_url:e.target.value})}/></label>
     <div className="grid gap-3 sm:grid-cols-2"><label className="text-sm">Verify again by · Nairobi time<input aria-label="Model price expiry Nairobi time" type="datetime-local" className={field} value={dateInput(price.valid_until)} onChange={e=>setPrice({...price,valid_until:e.target.value?new Date(e.target.value+':00+03:00').toISOString():''})}/></label><label className="text-sm">Reasoning effort<select aria-label="Signal model reasoning effort" className={field} value={price.reasoning_effort??''} onChange={e=>setPrice({...price,reasoning_effort:e.target.value||null})}><option value="">Model default</option>{['none','low','medium','high'].map(value=><option key={value}>{value}</option>)}</select></label></div>
     <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={price.enabled} onChange={e=>setPrice({...price,enabled:e.target.checked})}/>Use this verified price record</label>
     <button className="rounded-lg border border-zinc-700 px-4 py-2 text-sm" onClick={()=>void savePrice()}>Save verified model prices</button>
    </div>}
   </details>
  </fieldset>}
 </details>;
}
