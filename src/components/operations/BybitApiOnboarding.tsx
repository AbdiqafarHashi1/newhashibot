import {useState,type FormEvent} from 'react';
import {supabase} from '../../lib/supabase';
import {adminRequestError} from '../../lib/adminRequestError';

export function BybitApiOnboarding({customerId,onSaved,allowBinance=false}:{customerId?:string;onSaved:()=>Promise<void>;allowBinance?:boolean}){
  const [provider,setProvider]=useState<'BYBIT'|'BINANCE'>('BYBIT');
  const [environment,setEnvironment]=useState('demo');
  const name=provider==='BYBIT'?'Bybit':'Binance';
  const venue=environment==='live'?'live':provider==='BYBIT'?'demo':'testnet';
  const [apiKey,setApiKey]=useState(''),[apiSecret,setApiSecret]=useState('');
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState('');
  async function save(event:FormEvent){
    event.preventDefault();
    setBusy(true);setNotice('');
    try {
      const common=customerId?{customer_id:customerId}:{};
      const {data:draft,error:draftError}=await supabase.functions.invoke('phase-h-authority',{body:{
        ...common,action:'create_account_draft',provider,mode:'PERSONAL',environment:venue,
        display_label:`${name} · ${venue}`,
        idempotency_key:`admin-api-setup:${provider}:${venue}`,
      }});
      const id=draft?.data?.execution_account_id;
      if(draftError||!id)throw Error(await adminRequestError(draft,draftError));
      const {data,error}=await supabase.functions.invoke('phase-h-authority',{body:{
        ...common,action:'submit_credentials',provider,execution_account_id:id,
        credentials:{apiKey:apiKey.trim(),apiSecret:apiSecret.trim()},
      }});
      if(error||data?.state!=='CONNECTED')throw Error(await adminRequestError(data,error));
      await onSaved();setNotice(`${name} credentials verified. Review the account before enabling entries.`);
    }catch(error){setNotice(error instanceof Error?error.message:`${name} connection could not be verified`);}
    finally{setApiKey('');setApiSecret('');setBusy(false);}
  }
  return <form onSubmit={event=>void save(event)} className="mb-4 space-y-3 rounded-lg border border-zinc-700 p-4">
    <h3 className="font-semibold">Connect a trading API account</h3>
    {allowBinance&&<label className="block text-sm">Provider<select value={provider} onChange={event=>{setProvider(event.target.value as typeof provider);setApiKey('');setApiSecret('');setNotice('');}} className="mt-1 block w-full rounded bg-zinc-900 p-2"><option value="BYBIT">Bybit</option><option value="BINANCE">Binance</option></select></label>}
    <div className="grid gap-3 md:grid-cols-3">
      <label className="text-sm">Environment<select value={environment} onChange={event=>setEnvironment(event.target.value)} className="mt-1 block w-full rounded bg-zinc-900 p-2"><option value="demo">{provider==='BINANCE'?'Testnet':'Demo'}</option><option value="live">Live</option></select></label>
      <label className="text-sm">API Key<input type="password" required autoComplete="off" value={apiKey} onChange={event=>setApiKey(event.target.value)} className="mt-1 block w-full rounded bg-zinc-900 p-2" /></label>
      <label className="text-sm">API Secret<input type="password" required autoComplete="new-password" value={apiSecret} onChange={event=>setApiSecret(event.target.value)} className="mt-1 block w-full rounded bg-zinc-900 p-2" /></label>
    </div>
    <button type="submit" disabled={busy||!apiKey.trim()||!apiSecret.trim()} className="rounded border border-cyan-700 px-3 py-2 text-sm disabled:opacity-50">{busy?'Verifying…':'Verify and connect'}</button>
    {notice&&<p role="status" className="text-sm text-amber-200">{notice}</p>}
  </form>;
}
