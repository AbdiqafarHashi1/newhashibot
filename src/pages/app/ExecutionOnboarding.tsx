import {INTERNAL_DEMO_PROP_PRESETS} from '../../../supabase/functions/_shared/internal-demo-prop';
import {useEffect,useRef,useState} from 'react';
import {Link,useLocation} from 'react-router-dom';
import {AppLayout} from '../../components/layout/AppLayout';
import {usePreviewViewer} from '../../contexts/OwnerPreviewContext';
import {phaseHApi} from '../../lib/phaseHApi';
import {usePortalAccess} from '../../lib/portalAccess';
import {isOwnerPreview} from '../../lib/ownerPreview/state';
import {purchaseIntentFromPath} from '../../lib/authJourney';
import {executionSetupRequestLabel,executionSetupPreferences,validateExecutionSetupRequest,type RequestedExecutionPreferences} from '../../../supabase/functions/_shared/execution-setup-request';
import {TelegramAccessCard} from './TelegramSetup';
import {PHASE3_PROP_PROGRAMS,type Phase3Program} from '../../../supabase/functions/_shared/phase3-prop-programs';
import {CFT_BYBIT_PROGRAM,CRYPTO_PROP_PLATFORM_LABELS} from '../../../supabase/functions/_shared/crypto-prop-program-binding';
import {HYRO_INSTANT_PRESET} from '../../../supabase/functions/_shared/hyro-instant-program';

const presets:Array<{id:string;label:string;provider:'MT5'|'BYBIT'|'TELEGRAM';program?:Phase3Program}>=[
 ...Object.entries(PHASE3_PROP_PROGRAMS).map(([id,p])=>({id,label:p.label,provider:'MT5' as const,program:id as Phase3Program})),
 {id:CFT_BYBIT_PROGRAM,label:CRYPTO_PROP_PLATFORM_LABELS[CFT_BYBIT_PROGRAM],provider:'BYBIT'},
 {id:'CFT_2STEP',label:CRYPTO_PROP_PLATFORM_LABELS.CFT_2STEP,provider:'MT5'},
 {id:'HYRO_BYBIT_2STEP',label:CRYPTO_PROP_PLATFORM_LABELS.HYRO_BYBIT_2STEP,provider:'BYBIT'},
 {id:HYRO_INSTANT_PRESET,label:CRYPTO_PROP_PLATFORM_LABELS[HYRO_INSTANT_PRESET],provider:'BYBIT'},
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
 const location=useLocation(),selectedMode=purchaseIntentFromPath(location.pathname+location.search)?.mode;
 const params=new URLSearchParams(location.search),linkedAccount=params.get('account')??'',linkedCustomer=params.get('customer')??'';
 const validId=(value:string)=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
 const invalidLink=!!linkedAccount&&!validId(linkedAccount)||!!linkedCustomer&&!validId(linkedCustomer);
 const customerId=isAdmin&&linkedCustomer&&!invalidLink?linkedCustomer:subject?.id;
 const ownAccount=!!subject?.id&&customerId===subject.id;
 const [step,setStep]=useState(1),[mode,setMode]=useState<'PERSONAL'|'PROP'>(selectedMode==='prop'?'PROP':'PERSONAL');
 const [personalProvider,setPersonalProvider]=useState<'BINANCE'|'BYBIT'|'MT5'>(selectedMode==='mt5'?'MT5':'BYBIT');
 const [presetId,setPresetId]=useState<string>(presets[0].id);
 const [stage,setStage]=useState<'CHALLENGE'|'VERIFICATION'|'FUNDED'|'INSTANT'>('CHALLENGE');
 const [environment,setEnvironment]=useState<'sandbox'|'live'>('sandbox');
 const [apiKey,setApiKey]=useState(''),[apiSecret,setApiSecret]=useState('');
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[done,setDone]=useState(false);
 const [pairing,setPairing]=useState<{code:string;expires_at:string}|null>(null),[accountId,setAccountId]=useState('');
 const key=useRef<string|null>(null),preparedSelectionKey=useRef(''),connectionInFlight=useRef(false);
 const [restoring,setRestoring]=useState(false),[savedSelection,setSavedSelection]=useState<RequestedExecutionPreferences|null>(null);
 const [ownerDemoUntil,setOwnerDemoUntil]=useState('');
 const requestInFlight=useRef(false),[requestedSelection,setRequestedSelection]=useState('');
 const ownerPresets=isAdmin&&ownAccount?[...presets,{id:'HASHIBOT_DEMO_BYBIT_PROP',label:INTERNAL_DEMO_PROP_PRESETS.HASHIBOT_DEMO_BYBIT_PROP,provider:'BYBIT' as const},{id:'HASHIBOT_DEMO_MT5_PROP',label:INTERNAL_DEMO_PROP_PRESETS.HASHIBOT_DEMO_MT5_PROP,provider:'MT5' as const}]:presets;
 const displayedPresets=presetId==='BRIGHT_2STEP'?[...ownerPresets,{id:'BRIGHT_2STEP',label:CRYPTO_PROP_PLATFORM_LABELS.BRIGHT_2STEP,provider:'MT5' as const}]:ownerPresets;
 const preset=displayedPresets.find(row=>row.id===presetId)??presets[0];
 const provider=mode==='PROP'?preset.provider:personalProvider;
 const rehearsal=Object.hasOwn(INTERNAL_DEMO_PROP_PRESETS,preset.id);
 const instantPreset=preset.id===HYRO_INSTANT_PRESET||!!preset.program&&PHASE3_PROP_PROGRAMS[preset.program].targets.length===0;
 const venue=environment==='live'?'live':provider==='BINANCE'?'testnet':'demo';
 const requestInput={provider,mode,environment:venue,stage:mode==='PROP'?stage:null,firm_preset:mode==='PROP'?preset.id:null};
 const selectionKey=JSON.stringify(requestInput);
 // The backend reserves connection/configuration actions for administrators.
 // Owner demo setup keeps its existing payment-free path.
 const interactive=isAdmin&&!isOwnerPreview()&&!invalidLink&&!restoring;
 useEffect(()=>{
  if(!linkedAccount||!customerId||!isAdmin||isOwnerPreview()||invalidLink)return;
  let current=true;setRestoring(true);setNotice('');
  void phaseHApi.executionSetup(linkedAccount,customerId).then(result=>{
   const selected=executionSetupPreferences(result.data?.requested_preferences);
   if(result.state!=='LOADED'||!selected||result.data?.execution_account_id!==linkedAccount||result.data?.customer_id!==customerId)throw Error('Saved account setup could not be verified.');
   if(!current)return;setMode(selected.mode);setPersonalProvider(selected.provider);if(selected.firm_preset)setPresetId(selected.firm_preset);setStage(selected.stage??'CHALLENGE');setEnvironment(selected.environment==='live'?'live':'sandbox');setAccountId(linkedAccount);setSavedSelection(selected);setStep(3);setDone(['CONNECTED','VERIFIED'].includes(result.data.connection_state));
  }).catch(()=>{if(current)setNotice('This saved setup could not be loaded. Open the account from Admin → Onboarding and try again.');}).finally(()=>{if(current)setRestoring(false);});
  return ()=>{current=false;};
 },[linkedAccount,customerId,isAdmin,invalidLink]);
 async function prepareAndContinue(){
  if(!isAdmin||provider==='TELEGRAM'){setStep(3);return;}
  if(!interactive||connectionInFlight.current)return;
  connectionInFlight.current=true;setBusy(true);setNotice('');
  try{
   const checked=validateExecutionSetupRequest(requestInput);if(preparedSelectionKey.current!==selectionKey){key.current=crypto.randomUUID();preparedSelectionKey.current=selectionKey;}key.current??=crypto.randomUUID();
   const result=await phaseHApi.prepareExecutionSetup({provider:checked.provider,mode:checked.mode,environment:checked.environment,stage:checked.stage,firm_preset:checked.firm_preset},key.current,customerId);
   const saved=executionSetupPreferences(result.data?.requested_preferences);
   if(result.state!=='DRAFT'||!result.data||!saved||JSON.stringify(saved)!==JSON.stringify(checked)||result.data.customer_id!==customerId||result.data.execution_enabled!==false)throw Error('Paused account setup could not be confirmed.');
   setAccountId(result.data.execution_account_id);setSavedSelection(saved);setOwnerDemoUntil(result.data.owner_demo_access?.expires_at??'');setStep(3);
  }catch(error){setNotice(error instanceof Error?error.message.replaceAll('_',' '):'Account setup could not be prepared.');}
  finally{connectionInFlight.current=false;setBusy(false);}
 }
 async function requestSetup(){
  if(requestInFlight.current||requestedSelection===selectionKey||provider==='TELEGRAM'||isOwnerPreview())return;
  requestInFlight.current=true;setBusy(true);setNotice('');
  try{const checked=validateExecutionSetupRequest(requestInput);const result=await phaseHApi.additionalAccount({provider:checked.provider,mode:checked.mode,environment:checked.environment,stage:checked.stage,firm_preset:checked.firm_preset});if(!['AWAITING_ENTITLEMENT','AWAITING_SLOT','READY_FOR_SETUP'].includes(result.state)||!result.data)throw Error('Setup request could not be confirmed.');setRequestedSelection(selectionKey);setNotice(`${result.data.reused?'Your existing setup request is saved':'Setup request recorded'}: ${executionSetupRequestLabel(result.data.requested_preferences)}. Your operator reviews this selection before account assignment and checkout.`);}
  catch{setNotice('Your setup request could not be confirmed. Contact support before sending another request.');}
  finally{requestInFlight.current=false;setBusy(false);}
 }
 function back(){if(busy)return;setAccountId('');setSavedSelection(null);setOwnerDemoUntil('');setPairing(null);setDone(false);setNotice('');setApiKey('');setApiSecret('');key.current=null;preparedSelectionKey.current='';setStep(step-1);}
 async function connect(){
  if(!interactive||connectionInFlight.current||provider==='TELEGRAM'||!accountId||!savedSelection)return;
  connectionInFlight.current=true;setBusy(true);setNotice('');
  try{
   if(provider==='MT5'){
    const result=await phaseHApi.pairing(accountId,customerId);
    if(result.state!=='AWAITING_PAIRING'||!result.data?.code)throw new Error(result.reason??'The pairing code could not be created.');
    setPairing(result.data);
   }else{
    const result=await phaseHApi.submitCredentials(provider,accountId,{apiKey:apiKey.trim(),apiSecret:apiSecret.trim()},key.current??accountId,false,customerId);
    if(result.state!=='CONNECTED')throw new Error(result.reason??'The provider connection could not be verified.');
    setDone(true);setNotice('Connection verified. Review the native balance and account policy before starting this account.');
   }
  }catch(error){setNotice(error instanceof Error?error.message.replaceAll('_',' '):'Connection unavailable.');}
  finally{connectionInFlight.current=false;setBusy(false);setApiKey('');setApiSecret('');}
 }
 return <AppLayout><div className="mx-auto max-w-3xl space-y-6 pb-12">
  <header><h1 className="text-3xl font-bold">Connect your bot</h1><p className="mt-2 text-sm text-zinc-400">{isAdmin?'Prepare an account, connect its provider and review its trading policy. Your own demo or testnet setup needs no purchase.':'Choose your account mode and provider. Your operator assigns the account before checkout and guides the connection steps.'}</p></header>
  {invalidLink&&<p role="alert" className="text-amber-200">The account setup link is invalid. Open the account through Admin → Onboarding.</p>}
  {restoring&&<p role="status">Loading saved account setup…</p>}{step===1&&notice&&<p role="alert" className="text-amber-200">{notice}</p>}
  <ol className="grid grid-cols-3 gap-2 text-sm">{['Account mode','Setup',isAdmin?'Connection':'Arrange setup'].map((label,index)=><li key={label} aria-current={step===index+1?'step':undefined} className={`rounded-lg border p-3 ${step===index+1?'border-blue-500 bg-blue-500/10 text-blue-200':'border-zinc-800 text-zinc-400'}`}>{index+1}. {label}</li>)}</ol>
  {step===1&&<section className={card}><h2 className="text-lg font-semibold">What are you trading?</h2><div className="grid gap-3 sm:grid-cols-2">{(['PERSONAL','PROP'] as const).map(item=><button key={item} type="button" aria-pressed={mode===item} className={`rounded-xl border p-4 text-left ${mode===item?'border-blue-500 bg-blue-500/10':'border-zinc-700'}`} onClick={()=>setMode(item)}><strong>{item==='PERSONAL'?'Personal account':'Prop firm account'}</strong><p className="mt-1 text-sm text-zinc-400">{item==='PERSONAL'?'Trade through your own provider account.':'Connect an evaluation, funded or Instant account.'}</p></button>)}</div><button type="button" className={button} onClick={()=>setStep(2)}>Continue</button></section>}
  {step===2&&<section className={card}><fieldset disabled={busy||restoring||invalidLink} className="space-y-5"><h2 className="text-lg font-semibold">{mode==='PROP'?'Choose your firm preset':'Choose your provider'}</h2>
   {mode==='PROP'?<><label className="block text-sm">Firm preset<select className={field} value={presetId} onChange={e=>{const selected=presets.find(p=>p.id===e.target.value);setPresetId(e.target.value);setStage(selected?.id===HYRO_INSTANT_PRESET||selected?.program&&PHASE3_PROP_PROGRAMS[selected.program].targets.length===0?'INSTANT':'CHALLENGE');if(selected?.id===HYRO_INSTANT_PRESET||Object.hasOwn(INTERNAL_DEMO_PROP_PRESETS,selected?.id??''))setEnvironment('sandbox');}}>{displayedPresets.map(item=><option key={item.id} value={item.id}>{item.label} · {item.id}</option>)}</select></label>
    <label className="block text-sm">Account stage<select className={field} value={stage} onChange={e=>setStage(e.target.value as typeof stage)}>{instantPreset?<option value="INSTANT">Instant funded account</option>:<><option value="CHALLENGE">Phase 1</option>{provider!=='TELEGRAM'&&<option value="VERIFICATION">Phase 2</option>}<option value="FUNDED">Funded</option>{rehearsal&&<option value="INSTANT">Instant rehearsal</option>}</>}</select></label></>
    :<label className="block text-sm">Provider<select className={field} value={personalProvider} onChange={e=>setPersonalProvider(e.target.value as typeof personalProvider)}><option>BYBIT</option><option>BINANCE</option><option>MT5</option></select></label>}
   {mode==='PROP'&&provider!=='TELEGRAM'&&<p className="text-sm text-cyan-200">{rehearsal?'Internal rules on your ordinary demo account. No firm purchase or issued-account claim is needed. The account remains paused until fresh native evidence and its rehearsal policy are attached.':provider==='BYBIT'?'Exchange account · Bybit USDT futures. Use the exact Bybit account and environment issued or approved for your purchased programme.':'Broker account · MT5. Crypto presets trade broker crypto CFDs; Forex programmes use their permitted Forex and gold instruments.'}</p>}
   {provider!=='TELEGRAM'&&<label className="block text-sm">Environment<select className={field} value={environment} onChange={e=>setEnvironment(e.target.value as typeof environment)}><option value="sandbox">{provider==='BINANCE'?'Testnet':'Demo'}</option>{!(mode==='PROP'&&(preset.id===HYRO_INSTANT_PRESET||rehearsal))&&<option value="live">Live</option>}</select></label>}
   {notice&&<p role="status" className="text-sm text-amber-200">{notice}</p>}
   <div className="flex gap-3"><button type="button" disabled={busy} className="px-3 text-sm" onClick={back}>Back</button><button type="button" className={button} disabled={busy||restoring||invalidLink||isOwnerPreview()} onClick={()=>void prepareAndContinue()}>{busy?'Preparing…':isAdmin&&provider!=='TELEGRAM'?'Prepare paused account':'Continue'}</button></div>
  </fieldset></section>}
  {step===3&&<section className={card}>
   {isAdmin&&savedSelection&&<div className="rounded-xl border border-cyan-900 bg-cyan-950/20 p-4 text-sm"><strong>{executionSetupRequestLabel(savedSelection)}</strong><p className="mt-2 text-zinc-300">Account prepared with entries paused. {ownerDemoUntil?`Your demo access runs until ${new Date(ownerDemoUntil).toLocaleDateString('en-KE',{timeZone:'Africa/Nairobi'})}; no payment was created.`:ownAccount&&venue!=='live'?'Your own demo account uses owner access.':'Connection and account checks come next.'}</p>{!ownAccount&&<p className="mt-1 text-zinc-400">You are setting up the selected customer's account.</p>}</div>}
   <h2 className="text-lg font-semibold">{mode==='PROP'?preset.label:provider} connection</h2>
   {!isAdmin&&provider!=='TELEGRAM'?<div className="space-y-4"><p className="text-sm leading-6 text-zinc-300">Your selection is {mode==='PROP'?`${preset.label} · ${stage}`:`${provider} · Personal`} · {venue}. Your operator assigns the matching account before you can pay for it. Connection and trading settings are managed through the secure operator setup.</p><p className="text-sm text-zinc-400">{access.execution?'Your existing execution access remains available for its assigned accounts.':'Creating your HashiBot account is free. Wait for your assigned account and confirmed price before paying.'}</p><div className="flex flex-wrap gap-3"><button type="button" className={button} disabled={busy||requestedSelection===selectionKey||isOwnerPreview()} onClick={()=>void requestSetup()}>{requestedSelection===selectionKey?'Provider setup requested':busy?'Requesting…':`Request ${provider} setup`}</button><Link to="/contact" className="rounded-lg border border-zinc-700 px-4 py-2.5 text-sm">Contact setup support</Link></div><p className="text-xs leading-5 text-zinc-500">Submitting saves your selected provider, account mode, firm preset, stage and environment for review. Repeating the same pending selection reuses its request. Keep passwords, API secrets and pairing codes in secure setup forms.</p></div>:provider==='TELEGRAM'?<><TelegramAccessCard compact/><p className="text-sm text-zinc-400">Your operator assigns the Breakout preset to your account before manual orders can be sent.</p></>:provider==='MT5'?<div className="space-y-4">
    <p className="text-sm text-zinc-400">Enter the broker, server, account number and trading password in the secure MT5 account screen. Pair the Windows agent on your PC or VPS with this account; its current balance and positions then appear in HashiBot.</p><Link className="text-sm font-semibold text-blue-300" to={`/admin/providers/mt5?tab=accounts&customer=${customerId??''}&account=${accountId}`}>Open secure MT5 account setup</Link>
    <div className="flex flex-wrap gap-3"><button type="button" className="rounded-lg border border-zinc-700 px-3 py-2 text-sm" onClick={()=>void downloadMt5Agent().catch(()=>setNotice('Agent download failed.'))}>Download Windows MT5 agent</button>
    <button type="button" className={button} disabled={!interactive||busy||!accountId} onClick={()=>void connect()}>{busy?'Creating…':'Create pairing code'}</button></div>
    {pairing&&<div className="rounded-lg border border-blue-800 bg-blue-950/50 p-4 text-sm"><p>Pairing code <strong className="ml-2 font-mono">{pairing.code}</strong></p><p className="mt-1 text-zinc-400">Expires {new Date(pairing.expires_at).toLocaleString('en-KE',{timeZone:'Africa/Nairobi'})}</p><button className="mt-3 text-blue-300" type="button" onClick={()=>void phaseHApi.pairingStatus(accountId,customerId).then(result=>setNotice(result.state.replaceAll('_',' '))).catch(()=>setNotice('Pairing status is unavailable.'))}>Check pairing status</button></div>}
   </div>:done?<p role="status" className="text-emerald-300">Provider credentials verified.</p>:<form onSubmit={e=>{e.preventDefault();void connect();}} className="space-y-4">
    <label className="block text-sm">API key<input className={field} type="password" autoComplete="off" value={apiKey} onChange={e=>setApiKey(e.target.value)} required/></label>
    <label className="block text-sm">API secret<input className={field} type="password" autoComplete="new-password" value={apiSecret} onChange={e=>setApiSecret(e.target.value)} required/></label>
    <button type="submit" className={button} disabled={busy||!interactive||!accountId||!apiKey.trim()||!apiSecret.trim()}>{busy?'Verifying…':`Verify ${venue} credentials`}</button>
   </form>}
   {isAdmin&&isOwnerPreview()&&provider!=='TELEGRAM'&&<p className="text-sm text-amber-200">Connection changes are unavailable in preview mode.</p>}
   {mode==='PROP'&&provider!=='TELEGRAM'&&(savedSelection||requestedSelection===selectionKey)&&<p className="text-sm text-zinc-400">{rehearsal?'Your internal rehearsal and stage are saved. Attach the internal rule policy to a fresh native demo balance in the account policy screen. This does not certify or enroll a firm account.':'The selected firm and stage are saved for review. Review the applicable program rules and native starting balance in the account policy screen before execution.'}</p>}
   {isAdmin&&accountId&&<section className="space-y-3 rounded-xl border border-zinc-700 p-4"><h3 className="font-semibold">Finish this account</h3><ol className="list-decimal space-y-2 pl-5 text-sm text-zinc-300"><li>{provider==='MT5'?'Pair the terminal and confirm a fresh balance, positions and heartbeat.':'Verify the matching demo, testnet or live API connection above.'}</li><li>{mode==='PROP'?(rehearsal?'Attach the internal rehearsal rules to the native demo baseline.':'Review the saved firm program and stage, then confirm its rules and starting balance.'):'Confirm the native balance and choose how much capital the AI account brain may use.'}</li><li>Check the account readiness result, acknowledge its risk settings and start it when Signal Mode is ready.</li></ol><Link className="inline-flex rounded-lg border border-cyan-700 px-3 py-2 text-sm font-semibold text-cyan-200" to={`/admin/risk?customer=${customerId??''}&account=${accountId}`}>Open this account’s policy and readiness</Link></section>}
   {notice&&<p role="status" className="text-sm text-amber-200">{notice}</p>}
   <div className="flex gap-4"><button type="button" disabled={busy} className="text-sm" onClick={back}>Back</button><Link to="/app/readiness" className="text-sm font-semibold text-blue-300">View trading accounts</Link></div>
  </section>}
 </div></AppLayout>;
}
