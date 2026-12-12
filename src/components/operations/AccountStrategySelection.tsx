import {EXPANDED_GROWTH_20_ID} from '../../../supabase/functions/_shared/crypto-expanded-growth';
import {GoldTurboControls} from './GoldTurboControls';
import {useEffect,useState} from 'react';
import {executionCandidateModeAllowed,executionStrategyChoices,isExecutionCandidateSelection,isRetiredCryptoExecutionSelection} from '../../../supabase/functions/_shared/execution-strategy-selection';
import {executionCandidatePresets,executionStrategyPresets,executionStrategyDisplayName,executionStrategyEvidence} from '../../../supabase/functions/_shared/execution-strategy-presets';
import {supabase} from '../../lib/supabase';
import {adminRequestError} from '../../lib/adminRequestError';
type Account={id:string;customer_id:string;provider:string;environment:string;account_mode?:string;policy_overrides:Record<string,unknown>};
export function AccountStrategySelection({account,onSaved}:{account:Account;onSaved:()=>Promise<void>}){
 const configuration=account.policy_overrides?.policy_configuration as {allowedStrategies?:string[]}|undefined;
 const trialProfile=account.policy_overrides?.owner_crypto_personal_trial as {strategy_lineup?:string[];risk_pct?:number}|undefined;
 const hasPrivateTrial=!!trialProfile||!!account.policy_overrides?.owner_forex_phase3_trial;
 const [replacePrivateTrial,setReplacePrivateTrial]=useState(false);
 useEffect(()=>setReplacePrivateTrial(false),[account.id,hasPrivateTrial]);
 const [trial,setTrial]=useState(!!trialProfile);
 const [trialRisk,setTrialRisk]=useState(String(trialProfile?.risk_pct??(account.environment==='live'?.25:1)));
 const initial=trial?trialProfile?.strategy_lineup??[]:configuration?.allowedStrategies??[];
 const initialKey=JSON.stringify(initial);
 const[selected,setSelected]=useState(initial),[pending,setPending]=useState(false),[notice,setNotice]=useState('');
 // A different account must never inherit the preceding customer's unsaved draft.
 useEffect(()=>{setSelected(JSON.parse(initialKey) as string[]);setNotice('')},[account.id,initialKey]);
 useEffect(()=>{setTrial(!!trialProfile);setTrialRisk(String(trialProfile?.risk_pct??(account.environment==='live'?.25:1)));},[account.id,account.environment,trialProfile?.risk_pct,!!trialProfile]);
 const [releaseChoices,setReleaseChoices]=useState<{accountId:string;choices:ReturnType<typeof executionStrategyChoices>;releasedIds:string[];ownerApprovedIds:string[];trialChoices:ReturnType<typeof executionStrategyChoices>;trialAvailable:boolean}>();
 useEffect(()=>{
  const accountId=account.id;
  let active=true;
  void supabase.functions.invoke('phase-h-authority',{body:{action:'admin_strategy_choices',
   customer_id:account.customer_id,execution_account_id:accountId}}).then(({data,error})=>{
   if(active&&!error&&data?.state==='LOADED'&&Array.isArray(data.data))setReleaseChoices({accountId,choices:data.data,releasedIds:Array.isArray(data.released_ids)?data.released_ids:[],ownerApprovedIds:Array.isArray(data.owner_approved_ids)?data.owner_approved_ids:[],trialChoices:Array.isArray(data.owner_trial_choices)?data.owner_trial_choices:[],trialAvailable:data.owner_trial_available===true});
  });
  return ()=>{active=false};
 },[account.id,account.customer_id,account.environment]);
 const release=releaseChoices?.accountId===account.id?releaseChoices:undefined;
 const mode=account.account_mode??(account.provider.toUpperCase()==='MT5_PROP'?'PROP_EVALUATION':'PERSONAL');
 const crypto=['BINANCE','BYBIT'].includes(account.provider.toUpperCase());
 const choices=(trial?(release?.trialChoices??[]):(release?.choices??(account.environment==='live'?[]:
  executionStrategyChoices(account.provider,account.environment).filter(c=>executionCandidateModeAllowed(c.id,mode))))).filter(c=>!isRetiredCryptoExecutionSelection(c.id));
 const reviewed=choices.filter(c=>executionStrategyEvidence(c.id));
 const other=choices.filter(c=>!executionStrategyEvidence(c.id));
 const isUnreleased=(id:string)=>!trial&&isExecutionCandidateSelection(id)&&!release?.releasedIds.includes(id)&&!release?.ownerApprovedIds.includes(id);
 const presets=trial?choices.map(c=>({id:c.id,label:c.label,ids:[c.id]})):[...executionStrategyPresets(account.provider,account.environment,mode,release?.ownerApprovedIds??[]),
  ...choices.filter(c=>release?.ownerApprovedIds.includes(c.id)).map(c=>({id:'owner-approved:'+c.id,label:c.label+' · owner-approved',ids:[c.id]})),
  ...executionCandidatePresets(account.provider,mode,choices.filter(c=>release?.releasedIds.includes(c.id)).map(c=>c.id),account.environment)].filter(p=>p.ids.every(id=>choices.some(c=>c.id===id)&&!isUnreleased(id)));
 const retired=selected.filter(isRetiredCryptoExecutionSelection);
 const save=async()=>{setPending(true);setNotice('');try{
  const{data,error}=await supabase.functions.invoke('phase-h-authority',{body:{action:'admin_account_strategies',customer_id:account.customer_id,execution_account_id:account.id,expected_strategies:configuration?.allowedStrategies??[],strategies:selected,...(trial?{owner_trial:true,risk_pct:Number(trialRisk)}:{replace_private_trial:replacePrivateTrial})}});
  if(error||data?.state!=='SAVED')throw Error(await adminRequestError(data,error));
  await onSaved();setNotice('Strategy selection saved for this account. Start execution from account controls when ready.');
 }catch(e){setNotice(e instanceof Error?e.message:'Strategy selection was not saved.')}finally{setPending(false)}};
 const applyDefault=async()=>{setPending(true);setNotice('');try{const {data,error}=await supabase.functions.invoke('phase-h-authority',{body:{action:'admin_apply_tier_preset',customer_id:account.customer_id,execution_account_id:account.id,expected_strategies:configuration?.allowedStrategies??[],replace_private_trial:replacePrivateTrial}});if(error||data?.state!=='SAVED')throw Error(await adminRequestError(data,error));await onSaved()}catch(e){setNotice(e instanceof Error?e.message:'Default preset was not saved.')}finally{setPending(false)}};
 const toggle=(id:string,checked:boolean)=>setSelected(checked?[...new Set([...selected,id])]:selected.filter(s=>s!==id));
 return <section className="mt-6 rounded-lg border border-zinc-700 p-4">
  <h3 className="font-semibold">{crypto?(mode==='PERSONAL'?'Crypto Personal · configurations':'Crypto Prop · configurations'):'Strategy deployment for this account'}</h3>
  {hasPrivateTrial&&<label className="mt-3 block rounded border border-amber-800 p-3 text-sm"><input type="checkbox" checked={replacePrivateTrial} disabled={pending} onChange={e=>{setReplacePrivateTrial(e.target.checked);setTrial(e.target.checked?false:!!trialProfile);setSelected([]);}}/> Replace this private trial with the approved customer selection when saved. New entries stay paused; unresolved execution must be settled first.</label>}
  {!trial&&<div className="mt-3 rounded border border-cyan-900 p-3 text-sm"><p>Customer availability: {release?`${release.ownerApprovedIds.length} owner-approved configurations for this account mode and environment`:'Checking current release authority…'}</p><p className="mt-1 text-xs text-zinc-400">Performance evidence: external testing reported by the owner; no independently verified return is assigned by this approval. Recorded research results remain separate. Saving a selection keeps new entries paused.</p></div>}
  {release?.trialAvailable&&<div className="mt-3 rounded border border-cyan-700 p-3 text-sm space-y-2"><label className="flex gap-2 items-center"><input type="checkbox" checked={trial} disabled={pending||!!trialProfile} onChange={e=>{setTrial(e.target.checked);setSelected([])}}/> Owner strategy trial (no profitability-release requirement)</label>{trial&&<><p className="text-xs text-zinc-400">Uses native Bybit orders, account-specific selection, hard risk limits and protection. Live accounts need explicit bounded consent and protected demo settlement for the selected strategy IDs. No profitability is claimed.</p><label className="block">Risk per trade (%)<input className="ml-2 rounded bg-zinc-900 p-2" type="number" min="0.1" max={account.environment==='live'?.25:2} step="0.05" value={trialRisk} onChange={e=>setTrialRisk(e.target.value)}/></label></>}</div>}
  {!trial&&crypto&&mode==='PERSONAL'&&<div className="mt-3 rounded border border-zinc-700 p-3 text-sm"><p className="font-medium">H4 pullback · 20 assets · {selected.includes(EXPANDED_GROWTH_20_ID)?'included in this selection':'available research reference'}</p><p className="mt-1 text-xs text-zinc-400">Native H4 entry replay: full 2025 +81.30%, Jan–Oct 2026 +11.08%; adverse costs +60.80% and +4.81%. The later period averaged 1.06% monthly geometrically at ordinary costs. The growth goals were not reached.</p><p className="mt-1 text-xs text-zinc-400">Reference settings: fixed 1% equity risk, two slots, 4% open risk, 6% daily and 20% peak guards, 5R target. The replay uses 15-minute execution estimates. This selection keeps the account’s existing risk policy; these returns do not describe that account or a mixed lineup.</p><p className="mt-1 text-xs text-amber-200">{release?.ownerApprovedIds.includes(EXPANDED_GROWTH_20_ID)?'Owner-approved for customer selection. Account permissions and risk limits apply.':release?.releasedIds.includes(EXPANDED_GROWTH_20_ID)?'Measured release present. Account permissions and risk limits apply.':'No current release authority is available for this account.'}</p></div>}
  {retired.length>0&&<p className="mt-2 text-xs text-amber-200">This account has a retired Turbo selection. Choose a retained configuration or <button type="button" className="underline" onClick={()=>setSelected(selected.filter(id=>!isRetiredCryptoExecutionSelection(id)))}>remove retired selection</button>. Existing trades are not changed by editing this draft.</p>}<button disabled={pending} className="mt-2 rounded border border-cyan-700 p-2 text-xs" onClick={()=>{setPending(true);void supabase.functions.invoke('phase-h-authority',{body:{action:'activate_growth_product_engines'}}).then(({data,error})=>{setNotice(error||data?.state!=='INSTALLED'?'Activation was not confirmed.':'13 scanner engines activated: eight VIP sources, focused Personal defaults and separate Prop presets.')}).finally(()=>setPending(false))}}>Activate product strategy lineup</button>
  <p className="mt-2 text-xs leading-6 text-zinc-400">Default selections use the retained H4 Crypto or H1 Gold reference when approved for this account. All other approved configurations remain selectable. Choose a preset or individual configurations. Presets replace this draft selection and keep the account’s risk settings; a historical strategy result does not describe a different risk policy or a combined lineup. Saving pauses new entries until you start the account again.</p>
  <button disabled={trial||pending||!release} type="button" onClick={()=>void applyDefault()} className="mt-3 rounded border border-cyan-700 p-2 text-sm">Apply default account tier preset</button><label className="mt-3 block text-sm">Choose a configuration<select aria-label="Strategy configuration" value="" disabled={pending||!presets.length} onChange={e=>{const p=presets.find(x=>x.id===e.target.value);if(p)setSelected([...p.ids]);}} className="mt-1 block w-full rounded border border-zinc-700 bg-zinc-900 p-2"><option value="">{presets.length?'Select a configuration':'No eligible configuration available'}</option>{presets.map(p=><option key={p.id} value={p.id}>{p.label} · {p.ids.length}</option>)}</select></label>
  <fieldset disabled={pending} className="mt-4 grid gap-3 sm:grid-cols-2"><legend className="mb-2 text-sm">Reviewed configurations · {selected.length} selected</legend>
   {reviewed.map(c=>{const review=executionStrategyEvidence(c.id)!;return <label key={c.id} className="rounded border border-zinc-700 p-3 text-sm">
    <span className="flex items-start gap-2"><input type="checkbox" checked={selected.includes(c.id)} onChange={e=>toggle(c.id,e.target.checked)}/><span>{executionStrategyDisplayName(c.id,c.label)}</span></span>
    <span className="mt-2 block text-xs leading-5 text-zinc-400">{review.periods.map(p=><span key={p.reportSha256} className="block">{p.start.slice(0,10)} → {p.end.slice(0,10)} · net {p.metrics.netReturnPct.toFixed(2)}% · DD {p.metrics.maximumDrawdownPct.toFixed(2)}% · {p.metrics.closedTrades} closed · risk {p.riskPct}%</span>)}</span>
   </label>})}
  </fieldset>
  {reviewed.length>0&&<p className="mt-3 text-xs leading-5 text-zinc-400">Historical results use the displayed period and risk. Target R describes the planned reward, not realized returns. Combining selections has different exposure. Exact releases, provider compatibility and account limits still apply to each order.</p>}
  {other.length>0&&<details className="mt-4 rounded border border-zinc-800 p-3"><summary className="cursor-pointer text-sm">Other configurations · {selected.filter(id=>other.some(c=>c.id===id)).length} selected</summary><fieldset disabled={pending} className="mt-3 grid gap-3 sm:grid-cols-2">{other.map(c=><label key={c.id} className="text-sm"><input type="checkbox" disabled={isUnreleased(c.id)&&!selected.includes(c.id)} checked={selected.includes(c.id)} onChange={e=>toggle(c.id,e.target.checked)}/> {c.label}{c.demoOnly&&account.environment!=='live'&&<span className="ml-2 text-xs text-zinc-400">{isExecutionCandidateSelection(c.id)?(release?.ownerApprovedIds.includes(c.id)?'Owner-approved · external test reported':release?.releasedIds.includes(c.id)?'Measured demo release':'Release authority required'):'Cost-positive hourly reference'}</span>}</label>)}</fieldset></details>}
  <button disabled={pending||!selected.length||selected.some(isUnreleased)||retired.length>0||trial&&(!Number.isFinite(Number(trialRisk))||Number(trialRisk)<.1||Number(trialRisk)>(account.environment==='live'?.25:2))} onClick={()=>void save()} className="mt-4 rounded bg-cyan-700 px-4 py-2 text-sm disabled:opacity-40">{pending?'Saving…':'Save selected strategies'}</button>
  <GoldTurboControls account={account} onSaved={onSaved}/>
  {notice&&<p role="status" className="mt-3 text-sm text-cyan-200">{notice}</p>}
 </section>;
}
