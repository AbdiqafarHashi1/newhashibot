import {demoPropChoices} from '../../../supabase/functions/_shared/cell47-demo-engine-selection';
import {CELL47_ENGINES as LEGACY_CELL47_LINEUP} from '../../../supabase/functions/_shared/cell47-profile';
import {CryptoDemoStrategyLab} from './CryptoDemoStrategyLab';
import {HyroInstantControls} from './HyroInstantControls';
import {HYRO_INSTANT_PRESET} from '../../../supabase/functions/_shared/hyro-instant-program';
import {CFT_BYBIT_PROGRAM,CRYPTO_PROP_PLATFORM_LABELS} from '../../../supabase/functions/_shared/crypto-prop-program-binding';
import {useCallback,useEffect,useState} from 'react';
import { CELL47_PRESETS, CELL47_STAGES, type Cell47Preset } from '../../../supabase/functions/_shared/cell47-profile';
import { supabase } from '../../lib/supabase';
import { adminRequestError } from '../../lib/adminRequestError';

export interface Cell47Account {
  id:string;
  customer_id:string;
  provider:string;
  account_mode?:string;
  environment?:string;
  policy_overrides?:{prop_setup?:{phase?:string;program_id?:string};ai_execution?:Record<string,unknown>;approved_prop_rules?:{firm_profile?:string;account_stage?:string;initial_balance?:number;strategy_lineup?:string[];demo_product?:string}};
}

export function Cell47AccountControls({account,onSaved}:{account:Cell47Account;onSaved:()=>Promise<void>}) {
  const ai=Boolean(account.policy_overrides?.ai_execution);
  const profile=account.policy_overrides?.approved_prop_rules;
  const saved=account.policy_overrides?.prop_setup;
  const [preset,setPreset]=useState(profile?.firm_profile??saved?.program_id??'');
  const [stage,setStage]=useState(profile?.account_stage??(saved?.phase==='VERIFICATION'?'PHASE_2':saved?.phase==='FUNDED'?'FUNDED':'PHASE_1'));
  const [lineup,setLineup]=useState<string[]>(profile?.strategy_lineup??[...LEGACY_CELL47_LINEUP]);
  const [balance,setBalance]=useState(String(profile?.initial_balance??''));
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState('');
  const [view,setView]=useState<'TWO_STEP'|'INSTANT'>(profile?.demo_product==='INSTANT'||(profile?.firm_profile??saved?.program_id)===HYRO_INSTANT_PRESET?'INSTANT':'TWO_STEP');
  const [instantKind,setInstantKind]=useState<'PROGRAM'|'REHEARSAL'>(!ai&&profile?.demo_product==='INSTANT'?'REHEARSAL':'PROGRAM');
  const provider=account.provider.toUpperCase();
  const presets=(Object.keys(CELL47_PRESETS) as Cell47Preset[]).filter(name=>{
    if(name===HYRO_INSTANT_PRESET)return false;
    // Bright is outside the current onboarding scope; preserve already configured legacy accounts.
    if(name==='BRIGHT_2STEP'&&profile?.firm_profile!==name&&saved?.program_id!==name)return false;
    const adapter=CELL47_PRESETS[name].adapter;
    return adapter==='TELEGRAM_SIGNAL'||adapter==='MT5_BRIDGE'&&provider==='MT5_PROP'||adapter==='BYBIT_API'&&provider==='BYBIT';
  });
  const sandbox=provider==='BYBIT'&&account.environment==='demo';
  const customDemo=sandbox&&(view==='INSTANT'||preset==='HYRO_BYBIT_2STEP');
  const nativeLineup=provider==='MT5_PROP'&&['demo','live'].includes(account.environment??'')&&['CFT_2STEP','BRIGHT_2STEP'].includes(preset)&&view==='TWO_STEP';
  const editableLineup=!ai&&(customDemo||nativeLineup);
  const lineupOptions=customDemo?demoPropChoices(view==='INSTANT'?'PROP_INSTANT':stage==='FUNDED'?'PROP_FUNDED':'PROP_EVALUATION'):LEGACY_CELL47_LINEUP.map(id=>({id,label:id.replaceAll('_',' ')}));
  const selectedLineup=lineup.filter(id=>lineupOptions.some(x=>x.id===id));
  const selectedProfile=presets.includes(preset as Cell47Preset)?CELL47_PRESETS[preset as Cell47Preset]:undefined;
  const cftBybit=ai&&provider==='BYBIT'&&preset===CFT_BYBIT_PROGRAM;
  const selectedStage=CELL47_STAGES.find(name=>name===stage);
  const target=selectedStage?selectedProfile?.target[selectedStage]:undefined;
  async function save(){
    if(view==='INSTANT'&&instantKind==='PROGRAM')return;
    if(view==='INSTANT'&&!sandbox)return;
    setBusy(true);setNotice('');
    try {
      const {data,error}=await supabase.functions.invoke('phase-h-authority',{body:{
        action:'admin_account_controls',customer_id:account.customer_id,execution_account_id:account.id,
        firm_profile:view==='INSTANT'?'HYRO_BYBIT_2STEP':preset,account_stage:view==='INSTANT'?'FUNDED':stage,stage_starting_balance:Number(balance),...(editableLineup?{strategy_lineup:selectedLineup,demo_product:view}:{}),
        ...(cftBybit?{expected_ai_version:account.policy_overrides?.ai_execution?.version}:{}),
      }});
      if(error||data?.state!=='SAVED')throw Error(await adminRequestError(data,error));
      if(cftBybit){
        const receipt=data.data,expected=Number(account.policy_overrides?.ai_execution?.version)+1;
        const read=await supabase.functions.invoke('phase-o-agents',{body:{action:'AI_EXECUTION_OVERVIEW',customer_id:account.customer_id,execution_account_id:account.id}});
        if(read.error||read.data?.state!=='LOADED'||receipt?.program_id!==CFT_BYBIT_PROGRAM||receipt?.ai_version!==expected||receipt?.new_entries_enabled!==false||
          read.data?.policy?.version!==expected||read.data?.policy?.enabled!==false||read.data?.account?.execution_enabled!==false||read.data?.account?.runtime_control!=='PAUSE_NEW_ENTRIES'||
          read.data?.account?.policy_overrides?.approved_prop_rules?.firm_profile!==CFT_BYBIT_PROGRAM||read.data?.account?.policy_overrides?.approved_prop_rules?.profile_revision!==receipt.profile_revision)
          throw Error('The programme was submitted, but its saved paused state could not be verified. Reload the account.');
      }
      await onSaved();
      setNotice(cftBybit?'CFT Bybit programme saved and paused. Review the purchased rules and native baseline in the AI account controls before Start.':'Saved. New entries are paused; current account checks must pass before Start.');
    }catch(error){setNotice(error instanceof Error?error.message:'Preset could not be saved');}
    finally{setBusy(false);}
  }
  return <section className="space-y-3 rounded-lg border border-zinc-700 p-4">
    <h3 className="font-semibold text-zinc-100">Crypto Prop · provider program</h3><p className="text-sm text-zinc-300">{provider==='BYBIT'?'Connected platform: Bybit USDT futures.':provider==='MT5_PROP'?'Connected platform: MT5 crypto CFDs.':'Choose a programme supported by this connected platform.'}</p>{ai&&<p className="text-sm text-cyan-200">Original AI opportunities feed this account. Choose its purchased provider and phase here; manage asset selection and harvest targets in the AI account controls.</p>}
    <p className="text-xs text-amber-200">New provider scope: CFT, HyroTrader and Breakout. Breakout Two-Step is legacy-only (closed to new purchases September 2026); its existing manual One-Step adapter is not automated. Hyro and Breakout restrict third-party strategies. No provider onboarding or trading permission is implied by this selector.</p>
    <div className="grid grid-cols-2 gap-2" role="group" aria-label="Crypto Prop product"><button type="button" aria-pressed={view==='TWO_STEP'} onClick={()=>{setView('TWO_STEP');setLineup([...LEGACY_CELL47_LINEUP]);}} className={`rounded border p-2 text-sm ${view==='TWO_STEP'?'border-cyan-600 text-cyan-200':'border-zinc-700'}`}>Evaluation / Funded</button><button type="button" aria-pressed={view==='INSTANT'} onClick={()=>{setView('INSTANT');setLineup([...LEGACY_CELL47_LINEUP]);}} className={`rounded border p-2 text-sm ${view==='INSTANT'?'border-cyan-600 text-cyan-200':'border-zinc-700'}`}>Instant</button></div>
    {view==='INSTANT'?<>
      <label className="block text-sm">Instant setup<select value={instantKind} onChange={e=>setInstantKind(e.target.value as 'PROGRAM'|'REHEARSAL')} className="ml-2 rounded bg-zinc-900 p-2"><option value="PROGRAM">Purchased Hyro Instant account</option>{!ai&&<option value="REHEARSAL">Independent demo rehearsal</option>}</select></label>
      {instantKind==='PROGRAM'?<HyroInstantControls account={account} onSaved={onSaved}/>:<div className="space-y-2 rounded border border-amber-800 p-3 text-sm"><p className="font-medium text-amber-200">Instant · independent Bybit demo</p><p className="text-xs text-zinc-400">Choose the approved Instant strategy lineup for a rehearsal account.</p><p>Internal target 3% · static loss guard 4.5% · daily guard 2.5% · risk ceiling 0.35% · exposure cap 25% of starting balance.</p><p className="text-xs text-zinc-400">This rehearsal has no purchased provider contract or provider payout cycle.</p></div>}
    </>:<>
    <div className="grid gap-3 md:grid-cols-3">
      <label className="text-sm">Firm Preset<select aria-label="Firm Preset" className="mt-1 block w-full rounded bg-zinc-900 p-2" value={preset} onChange={event=>{setPreset(event.target.value);setLineup([...LEGACY_CELL47_LINEUP]);if(event.target.value==='BREAKOUT_1STEP_MANUAL'&&stage==='PHASE_2')setStage('PHASE_1');}}>
        <option value="">Select preset</option>
        {account.account_mode==='PERSONAL'&&<option value="PERSONAL">Personal</option>}
        {ai&&provider==='BYBIT'&&<option value={CFT_BYBIT_PROGRAM}>{CRYPTO_PROP_PLATFORM_LABELS[CFT_BYBIT_PROGRAM]}</option>}
        {presets.map(name=><option key={name} value={name}>{CRYPTO_PROP_PLATFORM_LABELS[name]}</option>)}
      </select></label>
      {preset&&preset!=='PERSONAL'&&<>
        <label className="text-sm">Account Stage<select aria-label="Account Stage" className="mt-1 block w-full rounded bg-zinc-900 p-2" value={stage} onChange={event=>{setStage(event.target.value);setLineup([...LEGACY_CELL47_LINEUP]);}}>
          {CELL47_STAGES.filter(name=>name!=='PHASE_2'||preset!=='BREAKOUT_1STEP_MANUAL').map(name=><option key={name} value={name}>{name==='PHASE_1'?'Evaluation · Phase 1':name==='PHASE_2'?'Evaluation · Phase 2':'Funded account'}</option>)}
        </select></label>
        <label className="text-sm">Stage starting balance<input aria-label="Stage starting balance" type="number" min="1" max="25000" step="0.01" value={balance} onChange={event=>setBalance(event.target.value)} className="mt-1 block w-full rounded bg-zinc-900 p-2" /></label>
      </>}
    </div>
    {cftBybit&&<p className="rounded border border-cyan-900 p-3 text-sm text-cyan-100">This is CFT’s Bybit account programme. Saving assigns the AI account brain and pauses entries. It does not copy the MT5 programme’s loss rules, strategy presets or performance history. Enter the purchased terms, including the daily reset and loss basis, in the AI account controls.</p>}
    {editableLineup&&<fieldset className="space-y-2 rounded border border-zinc-700 p-3"><legend className="text-sm font-medium">Engine strategy selection · {nativeLineup?`MT5 ${account.environment}`:'Bybit demo'}</legend><p className="text-xs text-zinc-400">{nativeLineup?'Choose the approved C1/C2/C6 engines for this customer account.':'Choose original or custom engines for this customer account.'} Save while paused and flat. Account permissions, provider rules, current risk limits and native protection remain required. Owner approval and observed strategy performance are recorded separately.</p>{lineupOptions.map(x=><label key={x.id} className="block text-sm"><input type="checkbox" checked={selectedLineup.includes(x.id)} onChange={e=>setLineup(old=>e.target.checked?[...new Set([...old,x.id])]:old.filter(id=>id!==x.id))}/> {x.label}</label>)}</fieldset>}
    {!ai&&selectedProfile&&selectedStage&&<div className="rounded border border-zinc-700 p-3 text-xs leading-5 text-zinc-300">{preset==='CFT_2STEP'?(stage==='FUNDED'?'Retained protected Cell47 funded control with verified withdrawal accounting. The target is not a promise of monthly returns.':'Cell47 C1/C2/C6, 10 assets; current execution headroom cap and two-slot limits apply.') : preset==='HYRO_BYBIT_2STEP'?'Select the original or new strategy lineup for the customer Bybit demo. Provider authorization and account checks still apply.':preset==='BREAKOUT_1STEP_MANUAL'?'Manual-only One-Step route; research does not support automated enrollment.':'Legacy profile retained.'}</div>}
    {!ai&&selectedProfile&&selectedStage&&<div className="rounded bg-zinc-900 p-3 text-xs leading-6 text-zinc-300">{target!==undefined?`Evaluation target: ${(target*100).toFixed(0)}%`:`Existing funded harvest: ${(selectedProfile.harvest.mid_month*100).toFixed(0)}% mid-month / ${(selectedProfile.harvest.month_end_min*100).toFixed(0)}% month-end minimum`} · Internal daily lock: {Math.abs(selectedProfile.dailyLoss*100).toFixed(1)}% · Internal static lock: {Math.abs(selectedProfile.staticLoss*100).toFixed(1)}% · Slots: {selectedProfile.slots}. Provider confirmation and recertification remain required.</div>}
    </>}
    {view==='INSTANT'&&instantKind==='REHEARSAL'&&sandbox&&!ai&&<><label className="block text-sm">Demo starting balance<input type="number" min="1" max="25000" step="0.01" value={balance} onChange={e=>setBalance(e.target.value)} className="mt-1 block w-full rounded bg-zinc-900 p-2"/></label><fieldset className="space-y-2 rounded border border-zinc-700 p-3"><legend className="text-sm">Instant engine strategies</legend>{lineupOptions.map(x=><label key={x.id} className="block text-sm"><input type="checkbox" checked={selectedLineup.includes(x.id)} onChange={e=>setLineup(old=>e.target.checked?[...new Set([...old,x.id])]:old.filter(id=>id!==x.id))}/> {x.label}</label>)}</fieldset></>}
    {(view!=='INSTANT'||instantKind==='REHEARSAL')&&<button type="button" disabled={busy||(view==='INSTANT'?!sandbox||!(Number(balance)>0&&Number(balance)<=25000):!preset||preset!=='PERSONAL'&&(!selectedStage||(!cftBybit&&(!selectedProfile||selectedProfile.risk[selectedStage]===undefined))||!(Number(balance)>0&&Number(balance)<=25000)))||(editableLineup&&!selectedLineup.length)} onClick={()=>void save()} className="rounded border border-cyan-700 px-3 py-2 text-sm disabled:opacity-50">{cftBybit?'Save CFT Bybit programme':'Save engine configuration'}</button>}
    {!ai&&account.account_mode!=='PERSONAL'&&<CryptoDemoStrategyLab key={account.id+':'+view+':'+(profile?.account_stage??account.account_mode)} account={account} mode={view==='INSTANT'?'PROP_INSTANT':profile?.account_stage==='FUNDED'||account.account_mode==='PROP_FUNDED'?'PROP_FUNDED':'PROP_EVALUATION'}/>}
    {notice&&<p role="status" className="text-sm text-amber-200">{notice}</p>}
  </section>;
}

export function Cell47ProviderAccounts({provider}:{provider:'MT5_PROP'|'bybit'}){
  const [accounts,setAccounts]=useState<(Cell47Account&{display_label:string;environment:string})[]>([]);
  const [accountId,setAccountId]=useState(''),[notice,setNotice]=useState('');
  const load=useCallback(async()=>{
    const {data,error}=await supabase.from('execution_accounts_safe')
      .select('id,customer_id,provider,account_mode,policy_overrides,display_label,environment')
      .eq('provider',provider).order('display_label').limit(100);
    if(error){setNotice('Account controls could not be loaded.');return;}
    setAccounts(data??[]);setNotice('');
  },[provider]);
  useEffect(()=>{void load()},[load]);
  const account=accounts.find(row=>row.id===accountId);
  return <div className="mb-4 space-y-3 rounded-lg border border-zinc-700 p-4">
    <label className="block text-sm">{provider==='bybit'?'Account for exchange Crypto Prop · Bybit':'Account for broker crypto CFDs · MT5'}
      <select value={accountId} onChange={event=>setAccountId(event.target.value)} className="mt-1 block w-full rounded bg-zinc-900 p-2">
        <option value="">Select an account</option>
        {accounts.map(row=><option key={row.id} value={row.id}>{row.display_label} · {row.environment}</option>)}
      </select>
    </label>
    {account&&<Cell47AccountControls key={account.id} account={account} onSaved={load}/>}
    {notice&&<p role="status" className="text-sm text-amber-200">{notice}</p>}
  </div>;
}
