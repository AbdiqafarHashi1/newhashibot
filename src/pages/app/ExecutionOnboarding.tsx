import {useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {AppLayout} from '../../components/layout/AppLayout';
import {usePreviewViewer} from '../../contexts/OwnerPreviewContext';
import {phaseHApi} from '../../lib/phaseHApi';
import {usePortalAccess} from '../../lib/portalAccess';
import {isOwnerPreview} from '../../lib/ownerPreview/state';
import {TelegramAccessCard} from './TelegramSetup';
import {PHASE3_PROP_PROGRAMS,type Phase3Program} from '../../../supabase/functions/_shared/phase3-prop-programs';
import {CFT_BYBIT_PROGRAM,CRYPTO_PROP_PLATFORM_LABELS} from '../../../supabase/functions/_shared/crypto-prop-program-binding';

const presets:Array<{id:string;label:string;provider:'MT5'|'BYBIT'|'TELEGRAM';program?:Phase3Program}>=[
 ...Object.entries(PHASE3_PROP_PROGRAMS).map(([id,p])=>({id,label:p.label,provider:'MT5' as const,program:id as Phase3Program})),
 {id:CFT_BYBIT_PROGRAM,label:CRYPTO_PROP_PLATFORM_LABELS[CFT_BYBIT_PROGRAM],provider:'BYBIT'},
 {id:'CFT_2STEP',label:CRYPTO_PROP_PLATFORM_LABELS.CFT_2STEP,provider:'MT5'},
 {id:'BRIGHT_2STEP',label:CRYPTO_PROP_PLATFORM_LABELS.BRIGHT_2STEP,provider:'MT5'},
 {id:'HYRO_BYBIT_2STEP',label:CRYPTO_PROP_PLATFORM_LABELS.HYRO_BYBIT_2STEP,provider:'BYBIT'},
 {id:'BREAKOUT_1STEP_MANUAL',label:'Breakout · Telegram orders',provider:'TELEGRAM'},
];
const button='rounded-xl bg-blue-500 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-40';
const field='mt-1 block w-full rounded-xl border border-zinc-700 bg-zinc-950 p-3';
const card='space-y-5 rounded-2xl border border-zinc-800 bg-zinc-900 p-5 sm:p-7';

async function downloadMt5Agent(){
 const [{default:Zip},files]=await Promise.all([import('jszip'),import('../../lib/mt5AgentPackage')]);
 const zip=new Zip();
 for(const [path,read] of Object.entries(files.agentFiles))zip.file(path.slice(1),await read());
 const url=URL.createObjectURL(await zip.generateAsync({type:'blob'}));
 const link=document.createElement('a');link.href=url;link.download='HashiBot-MT5-Agent.zip';link.click();
 window.setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export default function ExecutionOnboarding(){
 const {subject,isAdmin}=usePreviewViewer(),access=usePortalAccess(subject?.id);
 const [step,setStep]=useState(1),[mode,setMode]=useState<'PERSONAL'|'PROP'>('PERSONAL');
 const [personalProvider,setPersonalProvider]=useState<'BINANCE'|'BYBIT'|'MT5'>('BYBIT');
 const [presetId,setPresetId]=useState<string>(presets[0].id);
 const [stage,setStage]=useState<'CHALLENGE'|'VERIFICATION'|'FUNDED'|'INSTANT'>('CHALLENGE');
 const [environment,setEnvironment]=useState<'sandbox'|'live'>('sandbox');
 const [apiKey,setApiKey]=useState(''),[apiSecret,setApiSecret]=useState('');
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[done,setDone]=useState(false);
 const [pairing,setPairing]=useState<{code:string;expires_at:string}|null>(null),[accountId,setAccountId]=useState('');
 const key=useRef<string|null>(null);
 const preset=presets.find(row=>row.id===presetId)??presets[0];
 const provider=mode==='PROP'?preset.provider:personalProvider;
 const venue=environment==='live'?'live':provider==='BINANCE'?'testnet':'demo';
 const interactive=(access.execution||isAdmin)&&!isOwnerPreview();
 function back(){setAccountId('');setPairing(null);setDone(false);setNotice('');setApiKey('');setApiSecret('');key.current=null;setStep(step-1);}
 async function connect(){
  if(!interactive||busy||provider==='TELEGRAM')return;
  setBusy(true);setNotice('');
  try{
   key.current??=crypto.randomUUID();
   const draft=await phaseHApi.createAccountDraft({
    provider,mode:provider==='MT5'?mode:'PERSONAL',environment:venue,
    ...(provider==='MT5'&&mode==='PROP'?{prop_phase:stage,...(preset.program?{prop_program:preset.program}:{})}:{}),
    display_label:mode==='PROP'?preset.id+' · '+stage:provider+' · Personal',idempotency_key:key.current,
   });
   const id=draft.data?.execution_account_id;
   if(draft.state!=='DRAFT'||typeof id!=='string')throw new Error(draft.reason??'Account setup could not be recorded.');
   setAccountId(id);
   if(provider==='MT5'){
    const result=await phaseHApi.pairing(id);
    if(!result.data?.code)throw new Error(result.reason??'The pairing code could not be created.');
    setPairing(result.data);
   }else{
    const result=await phaseHApi.submitCredentials(provider,id,{apiKey:apiKey.trim(),apiSecret:apiSecret.trim()},key.current);
    if(result.state!=='CONNECTED')throw new Error(result.reason??'The provider connection could not be verified.');
    setDone(true);
   }
  }catch(error){setNotice(error instanceof Error?error.message.replaceAll('_',' '):'Connection unavailable.');}
  finally{setBusy(false);setApiKey('');setApiSecret('');}
 }
 return <AppLayout><div className="mx-auto max-w-3xl space-y-6 pb-12">
  <header><h1 className="text-3xl font-bold">Connect your bot</h1><p className="mt-2 text-sm text-zinc-400">Choose an account mode, confirm the setup and connect your provider.</p></header>
  <ol className="grid grid-cols-3 gap-2 text-sm">{['Account mode','Setup','Connection'].map((label,index)=><li key={label} aria-current={step===index+1?'step':undefined} className={`rounded-lg border p-3 ${step===index+1?'border-blue-500 bg-blue-500/10 text-blue-200':'border-zinc-800 text-zinc-400'}`}>{index+1}. {label}</li>)}</ol>
  {step===1&&<section className={card}><h2 className="text-lg font-semibold">What are you trading?</h2><div className="grid gap-3 sm:grid-cols-2">{(['PERSONAL','PROP'] as const).map(item=><button key={item} type="button" aria-pressed={mode===item} className={`rounded-xl border p-4 text-left ${mode===item?'border-blue-500 bg-blue-500/10':'border-zinc-700'}`} onClick={()=>setMode(item)}><strong>{item==='PERSONAL'?'Personal account':'Prop firm account'}</strong><p className="mt-1 text-sm text-zinc-400">{item==='PERSONAL'?'Trade through your own provider account.':'Connect an evaluation, funded or Instant account.'}</p></button>)}</div><button type="button" className={button} onClick={()=>setStep(2)}>Continue</button></section>}
  {step===2&&<section className={card}><h2 className="text-lg font-semibold">{mode==='PROP'?'Choose your firm preset':'Choose your provider'}</h2>
   {mode==='PROP'?<><label className="block text-sm">Firm preset<select className={field} value={presetId} onChange={e=>{const selected=presets.find(p=>p.id===e.target.value);setPresetId(e.target.value);setStage(selected?.program&&PHASE3_PROP_PROGRAMS[selected.program].targets.length===0?'INSTANT':'CHALLENGE');}}>{presets.map(item=><option key={item.id} value={item.id}>{item.label} · {item.id}</option>)}</select></label>
    <label className="block text-sm">Account stage<select className={field} value={stage} onChange={e=>setStage(e.target.value as typeof stage)}>{preset.program&&PHASE3_PROP_PROGRAMS[preset.program].targets.length===0?<option value="INSTANT">Instant funded account</option>:<><option value="CHALLENGE">Phase 1</option>{provider!=='TELEGRAM'&&<option value="VERIFICATION">Phase 2</option>}<option value="FUNDED">Funded</option></>}</select></label></>
    :<label className="block text-sm">Provider<select className={field} value={personalProvider} onChange={e=>setPersonalProvider(e.target.value as typeof personalProvider)}><option>BYBIT</option><option>BINANCE</option><option>MT5</option></select></label>}
   {mode==='PROP'&&provider!=='TELEGRAM'&&<p className="text-sm text-cyan-200">{provider==='BYBIT'?'Exchange account · Bybit USDT futures. Use the exact Bybit account and environment issued or approved for your purchased programme.':'Broker account · MT5. Crypto presets trade broker crypto CFDs; Forex programmes use their permitted Forex and gold instruments.'}</p>}
   {provider!=='TELEGRAM'&&<label className="block text-sm">Environment<select className={field} value={environment} onChange={e=>setEnvironment(e.target.value as typeof environment)}><option value="sandbox">{provider==='BINANCE'?'Testnet':'Demo'}</option><option value="live">Live</option></select></label>}
   <div className="flex gap-3"><button type="button" className="px-3 text-sm" onClick={back}>Back</button><button type="button" className={button} onClick={()=>setStep(3)}>Continue</button></div>
  </section>}
  {step===3&&<section className={card}><h2 className="text-lg font-semibold">{mode==='PROP'?preset.label:provider} connection</h2>
   {provider==='TELEGRAM'?<><TelegramAccessCard compact/><p className="text-sm text-zinc-400">Your operator assigns the Breakout preset to your account before manual orders can be sent.</p></>:provider==='MT5'?<div className="space-y-4">
    <p className="text-sm text-zinc-400">Install the Windows agent on your VPS and use the pairing code on the provisioned bridge. The download contains the agent and installation instructions.</p>
    <div className="flex flex-wrap gap-3"><button type="button" className="rounded-lg border border-zinc-700 px-3 py-2 text-sm" onClick={()=>void downloadMt5Agent().catch(()=>setNotice('Agent download failed.'))}>Download Windows MT5 agent</button>
    <button type="button" className={button} disabled={!interactive||busy} onClick={()=>void connect()}>{busy?'Creating…':'Create pairing code'}</button></div>
    {pairing&&<div className="rounded-lg border border-blue-800 bg-blue-950/50 p-4 text-sm"><p>Pairing code <strong className="ml-2 font-mono">{pairing.code}</strong></p><p className="mt-1 text-zinc-400">Expires {new Date(pairing.expires_at).toLocaleString('en-KE',{timeZone:'Africa/Nairobi'})}</p><button className="mt-3 text-blue-300" type="button" onClick={()=>void phaseHApi.pairingStatus(accountId).then(result=>setNotice(result.state.replaceAll('_',' '))).catch(()=>setNotice('Pairing status is unavailable.'))}>Check pairing status</button></div>}
   </div>:done?<p role="status" className="text-emerald-300">Provider credentials verified.</p>:<form onSubmit={e=>{e.preventDefault();void connect();}} className="space-y-4">
    <label className="block text-sm">API key<input className={field} type="password" autoComplete="off" value={apiKey} onChange={e=>setApiKey(e.target.value)} required/></label>
    <label className="block text-sm">API secret<input className={field} type="password" autoComplete="new-password" value={apiSecret} onChange={e=>setApiSecret(e.target.value)} required/></label>
    <button type="submit" className={button} disabled={busy||!interactive||!apiKey.trim()||!apiSecret.trim()}>{busy?'Verifying…':`Verify ${venue} credentials`}</button>
   </form>}
   {!interactive&&provider!=='TELEGRAM'&&<p className="text-sm text-amber-200">Active execution access is required to connect a trading account. <Link to="/app/billing" className="underline">Review billing</Link></p>}
   {mode==='PROP'&&provider!=='TELEGRAM'&&<p className="text-sm text-zinc-400">An operator approves your requested firm preset and stage before execution.</p>}
   {notice&&<p role="status" className="text-sm text-amber-200">{notice}</p>}
   <div className="flex gap-4"><button type="button" disabled={busy} className="text-sm" onClick={back}>Back</button><Link to="/app/readiness" className="text-sm font-semibold text-blue-300">View trading accounts</Link></div>
  </section>}
 </div></AppLayout>;
}
