import {useCallback,useEffect,useState} from 'react';
import { CELL47_PRESETS, CELL47_STAGES, type Cell47Preset } from '../../../supabase/functions/_shared/cell47-profile';
import { supabase } from '../../lib/supabase';
import { adminRequestError } from '../../lib/adminRequestError';

export interface Cell47Account {
  id:string;
  customer_id:string;
  provider:string;
  account_mode?:string;
  policy_overrides?:{approved_prop_rules?:{firm_profile?:string;account_stage?:string;initial_balance?:number}};
}

export function Cell47AccountControls({account,onSaved}:{account:Cell47Account;onSaved:()=>Promise<void>}) {
  const profile=account.policy_overrides?.approved_prop_rules;
  const [preset,setPreset]=useState(profile?.firm_profile??'');
  const [stage,setStage]=useState(profile?.account_stage??'PHASE_1');
  const [balance,setBalance]=useState(String(profile?.initial_balance??''));
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState('');
  const provider=account.provider.toUpperCase();
  const presets=(Object.keys(CELL47_PRESETS) as Cell47Preset[]).filter(name=>{
    const adapter=CELL47_PRESETS[name].adapter;
    return adapter==='TELEGRAM_SIGNAL'||adapter==='MT5_BRIDGE'&&provider==='MT5_PROP'||adapter==='BYBIT_API'&&provider==='BYBIT';
  });
  async function save(){
    setBusy(true);setNotice('');
    try {
      const {data,error}=await supabase.functions.invoke('phase-h-authority',{body:{
        action:'admin_account_controls',customer_id:account.customer_id,execution_account_id:account.id,
        firm_profile:preset,account_stage:stage,stage_starting_balance:Number(balance),
      }});
      if(error||data?.state!=='SAVED')throw Error(await adminRequestError(data,error));
      await onSaved();
      setNotice('Saved. New entries are paused until recertification.');
    }catch(error){setNotice(error instanceof Error?error.message:'Preset could not be saved');}
    finally{setBusy(false);}
  }
  return <section className="space-y-3 rounded-lg border border-zinc-700 p-4">
    <h3 className="font-semibold text-zinc-100">Crypto Prop preset</h3>
    <div className="grid gap-3 md:grid-cols-3">
      <label className="text-sm">Firm Preset<select className="mt-1 block w-full rounded bg-zinc-900 p-2" value={preset} onChange={event=>{setPreset(event.target.value);if(event.target.value==='BREAKOUT_1STEP_MANUAL'&&stage==='PHASE_2')setStage('PHASE_1');}}>
        <option value="">Select preset</option>
        {account.account_mode==='PERSONAL'&&<option value="PERSONAL">Personal</option>}
        {presets.map(name=><option key={name}>{name}</option>)}
      </select></label>
      {preset&&preset!=='PERSONAL'&&<>
        <label className="text-sm">Account Stage<select className="mt-1 block w-full rounded bg-zinc-900 p-2" value={stage} onChange={event=>setStage(event.target.value)}>
          {CELL47_STAGES.filter(name=>name!=='PHASE_2'||preset!=='BREAKOUT_1STEP_MANUAL').map(name=><option key={name} value={name}>{name.replace('_',' ')}</option>)}
        </select></label>
        <label className="text-sm">Stage starting balance<input type="number" min="1" max="25000" step="0.01" value={balance} onChange={event=>setBalance(event.target.value)} className="mt-1 block w-full rounded bg-zinc-900 p-2" /></label>
      </>}
    </div>
    <button type="button" disabled={busy||!preset||preset!=='PERSONAL'&&!(Number(balance)>0&&Number(balance)<=25000)} onClick={()=>void save()} className="rounded border border-cyan-700 px-3 py-2 text-sm disabled:opacity-50">Save preset</button>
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
    <label className="block text-sm">Account for Crypto Prop
      <select value={accountId} onChange={event=>setAccountId(event.target.value)} className="mt-1 block w-full rounded bg-zinc-900 p-2">
        <option value="">Select an account</option>
        {accounts.map(row=><option key={row.id} value={row.id}>{row.display_label} · {row.environment}</option>)}
      </select>
    </label>
    {account&&<Cell47AccountControls key={account.id} account={account} onSaved={load}/>}
    {notice&&<p role="status" className="text-sm text-amber-200">{notice}</p>}
  </div>;
}
