import {useEffect, useRef, useState} from 'react';
import {Link} from 'react-router-dom';
import {phaseOAction} from '../../lib/phaseOAgents';
import {SignalModeReadinessPanel} from '../admin/SignalModeReadinessPanel';
import ForexDataSetupPanel from './ForexDataSetupPanel';
import {BYBIT_TRADFI} from '../../../supabase/functions/_shared/bybit-opportunity-market';

import {useAuth} from '../../contexts/AuthContext';
import {SignalModelSettings} from './SignalModelSettings';
import {SignalMembershipSetupPanel} from './SignalMembershipSetupPanel';
import {signalSetupClient} from '../../lib/signalSetupClient';
import {readSignalSetup,signalSetupBlockers,startPreparedSignalMode,pauseSignalMode,runSignalSetupCheck,signalDiscoveryCadence,signalDiscoveryScheduled,
 type SignalService as Service,type SignalRuntimeDraft as RuntimeDraft,type SignalSetupConnection as Connection,type SignalSetupSnapshot as Snapshot} from '../../lib/signalSetupFlow';

const input = 'mt-2 block w-full rounded-lg border border-zinc-700 bg-zinc-950 p-3 text-sm';
const button = 'rounded-lg border border-zinc-700 px-4 py-2.5 text-sm disabled:opacity-40';
const at = (value:string|null|undefined) => value ? new Date(value).toLocaleString('en-GB',{timeZone:'Africa/Nairobi'})+' EAT' : 'Not yet recorded';
const dollars = (value:number|undefined) => '$'+((value??0)/1_000_000).toFixed(2);
type ConnectionFeedback = {kind:'pending'|'success'|'error';action:'save'|'verify'|'refresh';message:string};
function ConnectionNotice({id,feedback}:{id:string;feedback:ConnectionFeedback}) {
 const element=useRef<HTMLParagraphElement>(null);
 useEffect(()=>{
  const notice=element.current;if(!notice)return;
  const bounds=notice.getBoundingClientRect();
  // A failed overview can move the card after Save. Reveal the result without moving focus.
  if(bounds.top<0||bounds.bottom>window.innerHeight)notice.scrollIntoView({block:'nearest',inline:'nearest'});
 },[feedback]);
 return <p ref={element} id={id} role={feedback.kind==='error'?'alert':'status'} aria-atomic="true" className={`break-words rounded-lg border p-3 text-sm leading-6 ${feedback.kind==='success'?'border-teal-700/50 text-teal-200':feedback.kind==='error'?'border-amber-600/50 text-amber-100':'border-zinc-700 text-zinc-300'}`}>{feedback.message}</p>;
}
const errorText:Record<string,string> = {
 SIGNAL_CONNECTION_CHANGED_RELOAD_REQUIRED:'The connection changed in another session. Refresh before saving again.',
 SIGNAL_CONNECTION_FIELDS_INVALID:'Check the credential format. Blank fields preserve existing credentials.',
 SIGNAL_CONNECTIONS_UNAVAILABLE:'Secure connection settings are unavailable. The matching server deployment is required.',
 SIGNAL_RUNTIME_CHANGED_RELOAD_REQUIRED:'Runtime settings changed in another session. Refresh before saving.',
 SIGNAL_RUNTIME_SETTINGS_UNAVAILABLE:'Runtime settings cannot be read or saved. Check the matching backend deployment.',
 SIGNAL_RUNTIME_SETTINGS_INVALID:'Select a supported lane, source, market scope and a whole number from 1 to 15.',
 CURRENT_MATCHING_AI_PROGRAM_REQUIRED:'Approve a current source programme in the same lane before enabling this runtime.',
 CURRENT_GPT_STRATEGY_APPROVAL_REQUIRED:'AI plus approved strategies requires current GPT strategy-review approval.',
 LEGACY_SIGNAL_LIFECYCLES_MUST_FINISH:'Published legacy strategy plans are still open. Finish their lifecycle before changing runtime controls.',
 CONFIRMED_HASHIBOT_ADMIN_REQUIRED:'Sign in with the confirmed HashiBot administrator account.',
 OPENAI_MODEL_CONFIGURATION_REQUIRED:'Choose the OpenAI analysis model in the content agent settings before checking model access.',
};
function connectionErrorText(service:Service, reason:string) {
 const telegram=service==='TELEGRAM';
 if(reason==='SIGNAL_CONNECTION_FIELDS_INVALID')return telegram
  ?'Enter the complete bot token from BotFather, including the numbers before the colon. Paste only the token, then save again.'
  :'Enter the complete OpenAI API key. Paste only the key, then save again.';
 if(reason==='KEY_REJECTED')return telegram
  ?'Telegram rejected the saved bot token. Get the current token from BotFather, save it here, then check the bot identity again.'
  :'OpenAI rejected the saved API key. Check the key and its project permissions, save it here, then check model access again.';
 if(reason==='CONNECTION_MISSING')return telegram?'Save a Telegram bot token before checking its identity.':'Save an OpenAI API key before checking model access.';
 if(reason==='MODEL_UNAVAILABLE')return 'OpenAI could not access the configured analysis model. Review the model and this key’s project permissions, then check again.';
 if(reason==='CONNECTION_CHECK_FAILED')return telegram?'Telegram could not confirm the bot identity. Try Check bot identity again.':'OpenAI could not confirm model access. Try Check model access again.';
 if(reason==='SIGNAL_CONNECTIONS_UNAVAILABLE')return 'Secure connection settings are unavailable. Refresh the saved status before trying again.';
 // Only known messages may reach the page; provider errors can contain credential-bearing URLs.
 return errorText[reason]??`${telegram?'Telegram':'OpenAI'} connection change was not confirmed. Refresh the saved status before trying again.`;
}

export function SignalModeSetupPanel() {
 const {profile}=useAuth();
 const client=signalSetupClient(profile?.id);
 const [data,setData] = useState<Snapshot|null>(null), [busy,setBusy] = useState(false), [notice,setNotice] = useState('');
 const [runtimeDraft,setRuntimeDraft]=useState<RuntimeDraft>({lane:'OFF',source_mode:'AI_ONLY',markets:['crypto'],crypto_symbol_budget:5});
 const [runtimeOverride,setRuntimeOverride]=useState(false);
 const [values,setValues] = useState<Record<Service,string>>({OPENAI:'',TELEGRAM:''});
 const [checks,setChecks] = useState<Partial<Record<Service,{state:string;verified_at:string|null;identity:Record<string,string>;last_error:string|null}>>>({});
 const [connectionFeedback,setConnectionFeedback]=useState<Partial<Record<Service,ConnectionFeedback>>>({});
 const lastConnections=useRef<Connection[]>([]),connectionPending=useRef(false);
 async function load(required=false) {
  setBusy(true);
  try {const result = await phaseOAction('SIGNAL_SETUP_OVERVIEW');
   if (!Array.isArray(result.connections) || !Array.isArray(result.minimum_jobs)) throw Error('SIGNAL_CONNECTIONS_UNAVAILABLE');
   const snapshot=readSignalSetup(result);lastConnections.current=snapshot.connections;setData(snapshot);setChecks({});setRuntimeOverride(false);
   if(result.runtime)setRuntimeDraft({lane:result.runtime.lane,source_mode:result.runtime.source_mode,markets:result.runtime.markets,crypto_symbol_budget:result.runtime.crypto_symbol_budget});
   return snapshot;
  } catch(error) {setData(null);setNotice(errorText[error instanceof Error?error.message:'']??'Signal setup could not be read. Refresh after the backend is available.');if(required)throw Error('The saved state could not be refreshed. Review it before trying again.');return null;}
  finally {setBusy(false);}
 }
 useEffect(()=>{void load();},[]);
 async function act(connection:Connection, action:'SAVE_SIGNAL_CONNECTION'|'VERIFY_SIGNAL_CONNECTION') {
  if(busy||connectionPending.current||!data)return;
  connectionPending.current=true;
  const service=connection.service, saving=action==='SAVE_SIGNAL_CONNECTION', feedbackAction=saving?'save':'verify';
  const report=(kind:ConnectionFeedback['kind'],message:string)=>setConnectionFeedback(previous=>({...previous,[service]:{kind,action:feedbackAction,message}}));
  setBusy(true);setNotice('');
  report('pending',saving?`Saving ${service==='TELEGRAM'?'Telegram':'OpenAI'} credential securely…`:service==='TELEGRAM'?'Checking Telegram bot identity…':'Checking OpenAI model access…');
  let saved=false;
  try {
   const key=connection.service==='OPENAI'?'OPENAI_API_KEY':'TELEGRAM_BOT_TOKEN';
   const result=await phaseOAction(action,{service:connection.service,expected_revision:connection.revision,
    ...(action==='SAVE_SIGNAL_CONNECTION'?{values:{[key]:values[connection.service]}}:{})});
   if(action==='SAVE_SIGNAL_CONNECTION') {
    if(!['SAVED','UNCHANGED'].includes(result.state))throw Error('SIGNAL_CONNECTION_SAVE_UNCONFIRMED');
    saved=true;setValues(previous=>({...previous,[service]:''}));
    const snapshot=await load(true), current=snapshot?.connections.find(item=>item.service===service);
    if(!current?.configured||current.source!=='VAULT'||current.revision!==result.revision){setData(null);throw Error('SIGNAL_CONNECTION_SAVE_UNCONFIRMED');}
    report('success',result.state==='UNCHANGED'
     ?`${service==='TELEGRAM'?'Telegram':'OpenAI'} credential is already saved securely. ${service==='TELEGRAM'?'Check bot identity':'Check model access'} below when ready.`
     :service==='OPENAI'?'OpenAI credential saved securely. Check model access, then confirm the spending allowance separately. Paid generation stays paused.':'Telegram credential saved securely. Check bot identity, then verify the rooms again. Posting stays paused.');
   } else {
    if(!['AUTH_VERIFIED','CHECK_FAILED'].includes(result.state))throw Error('CONNECTION_CHECK_FAILED');
    setChecks(previous=>({...previous,[connection.service]:result}));
    report(result.state==='AUTH_VERIFIED'?'success':'error',result.state==='AUTH_VERIFIED'
     ? connection.service==='OPENAI'?'OpenAI authenticated and the configured model is accessible. No analysis was generated; billing allowance still needs confirmation.'
      :'Telegram bot identity verified with getMe. No message was sent; room permission and delivery verification remain separate.'
     :connectionErrorText(service,String(result.last_error??'CONNECTION_CHECK_FAILED')));
   }
  } catch(error) {report('error',saved?'The credential save was accepted, but its current status could not be refreshed. Use Refresh saved status below before continuing.':connectionErrorText(service,error instanceof Error?error.message:''));}
  finally {connectionPending.current=false;setBusy(false);}
 }
 async function refreshConnection(service:Service) {
  if(busy||connectionPending.current)return;
  connectionPending.current=true;
  setConnectionFeedback(previous=>({...previous,[service]:{kind:'pending',action:'refresh',message:'Refreshing saved connection status…'}}));
  const snapshot=await load();
  setConnectionFeedback(previous=>({...previous,[service]:{kind:snapshot?'success':'error',action:'refresh',message:snapshot?'Saved connection status refreshed. Review it before continuing.':'Saved connection status is still unavailable. Try refreshing again when the connection is restored.'}}));
  connectionPending.current=false;
 }
 async function saveRuntime(draft=runtimeDraft) {if(!data?.runtime)return;setBusy(true);setNotice('');try{
  await phaseOAction('SAVE_SIGNAL_RUNTIME_SETTINGS',{settings:draft,expected_revision:data.runtime.revision,override_environment:true});
  await load(true);setNotice(draft.lane==='OFF'?'Saved a paused runtime. The source programme, spending allowance, rooms and schedules still need their own approvals and proof.':'Saved the selected runtime lane. Only its approved source programme and selected markets can be used; existing budget, posting and schedule controls still apply.');
 }catch(error){setNotice(errorText[error instanceof Error?error.message:'']??'Runtime save was not confirmed. Refresh the saved settings before continuing.');}finally{setBusy(false);}}
 async function preparePilot() {setBusy(true);setNotice('');try{await phaseOAction('PREPARE_SIGNAL_PILOT');await load(true);setNotice('Prepared five-minute discovery checks and the existing tracking and delivery schedules. Paid reviews retain their saved interval. All three jobs stay paused.');}catch(error){setNotice(error instanceof Error&&error.message==='PAUSE_SELECTED_SIGNAL_JOBS_FIRST'?'Pause the three Signal service jobs before changing their cadence.':'Schedule preparation was not confirmed. Check the saved review cadence and that each service job is installed exactly once and paused.');}finally{setBusy(false);}}
 async function startService(){setBusy(true);setNotice('Checking saved settings…');try{
  await startPreparedSignalMode(client,setNotice);await load(true);
  setNotice('Signal Mode started. Market reviews, plan tracking and message delivery follow the saved schedules. The first real analysis and message receipts will appear below; a review can correctly find no opportunity.');
 }catch(error){const reason=error instanceof Error?error.message:'The start was not confirmed.';await load();setNotice(reason+' Some settings may have been saved. Review the current state before another Start.');}finally{setBusy(false);}}
 async function pauseService(){setBusy(true);setNotice('Pausing new discovery…');try{const message=await pauseSignalMode(client);await load(true);setNotice(message);}catch(error){await load();setNotice(error instanceof Error?error.message:'The pause was not confirmed. Check the current state.');}finally{setBusy(false);}}
 async function runCheck(kind:'analysis'|'followups'){setBusy(true);setNotice(kind==='analysis'?'Running one market review within the saved allowance…':'Checking saved plans and delivery…');try{const message=await runSignalSetupCheck(client,kind);await load(true);setNotice(message);}catch(error){await load();setNotice(error instanceof Error?error.message:'The check was not confirmed. Inspect the recorded receipts before retrying.');}finally{setBusy(false);}}
 const observed=data?{...data,connections:data.connections.map(connection=>({...connection,...checks[connection.service]}))}:null;
 const blockers=observed?signalSetupBlockers(observed):[];
 const cadence=signalDiscoveryCadence(data?.program??null);
 const running=signalDiscoveryScheduled(data);
 const next=!data?'Refresh the setup status.':blockers[0]?.message??(running?'Signal Mode is scheduled. Check the first analysis, delivery and outcome receipts below.':data.scanner?.is_enabled?'Discovery controls are on, but the current source approval, analysis role or service schedules need review. Check them below; pause new discovery before restarting the prepared service.':'Your owner inputs are ready. Start Signal Mode below to enable the prepared service.');
 return <section aria-label="Signal Mode setup" className="space-y-5">
  <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-2xl font-semibold">Signal Mode setup</h2><p className="mt-2 text-sm text-zinc-400">Run shared GPT analysis for Crypto VIP, Forex &amp; Gold VIP and selected Free samples. Connected execution accounts use the same qualified plans with their own risk controls.</p></div><button className={button} disabled={busy} onClick={()=>void load()}>Refresh setup</button></div>
  <div className="rounded-xl border border-blue-500/40 bg-blue-500/10 p-4"><h3 className="font-semibold">Next action</h3><p className="mt-2 text-sm leading-6">{next}</p></div>
  {notice&&<p role="status" className="rounded-xl border border-amber-600/40 p-4 text-sm leading-6 text-amber-100">{notice}</p>}
  {data?.unavailable.length? <p className="text-sm text-amber-200">Some status checks are unavailable: {data.unavailable.join(', ')}. An unavailable check is not a passed check.</p>:null}
  <div className="grid gap-4 lg:grid-cols-2">{(data?.connections??lastConnections.current).map(connection=>{
   const proof=checks[connection.service], state=proof?.state??connection.state, identity=proof?.identity??connection.identity;
   const feedback=connectionFeedback[connection.service], saving=feedback?.kind==='pending'&&feedback.action==='save', verifying=feedback?.kind==='pending'&&feedback.action==='verify';
   const id=connection.service==='OPENAI'?'signal-openai-connection':'signal-telegram-connection';
   const unsaved=!!values[connection.service].trim();
   return <article key={connection.service} id={id} aria-labelledby={`${id}-title`} className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-900 p-5">
    <div className="flex flex-wrap justify-between gap-3"><h3 id={`${id}-title`} className="text-lg font-semibold">{connection.service==='OPENAI'?'OpenAI analysis':'Telegram bot'}</h3><span className={data&&state==='AUTH_VERIFIED'?'text-sm text-teal-300':'text-sm text-amber-200'}>{!data?'Saved status unavailable':state==='AUTH_VERIFIED'?'Authentication verified':connection.configured?'Credential present · check required':'Credential missing'}</span></div>
    <p className="text-xs leading-6 text-zinc-400">Connection: {!data?'Refresh required':connection.source==='VAULT'?'Saved securely':connection.source==='EDGE_ENVIRONMENT'?'Existing server connection':'Not configured'}. {connection.service==='OPENAI'?`Analysis model: ${data?.model?.analysis_model??'Not configured'}.`:'Bot and membership secrets stay on the server.'}</p>
    {data&&Object.keys(identity).length>0&&<p className="text-sm text-teal-200">{identity.bot_username?'@'+identity.bot_username:identity.model} · {at(proof?.verified_at??connection.verified_at)}</p>}
    <label className="block text-sm">{connection.service==='OPENAI'?'OpenAI API key':'Telegram bot token'}<input type="password" autoComplete="new-password" spellCheck={false} disabled={busy||!data} aria-label={connection.service==='OPENAI'?'OpenAI API key':'Telegram bot token'} aria-describedby={`${id}-help${feedback?` ${id}-feedback`:''}`} className={input} value={values[connection.service]} placeholder={connection.configured?'Already stored. Leave blank to keep it.':'Enter securely here'} onChange={e=>{setValues(previous=>({...previous,[connection.service]:e.target.value}));setConnectionFeedback(previous=>({...previous,[connection.service]:undefined}));}}/></label>
    <p className="text-xs leading-6 text-zinc-400">{connection.service==='OPENAI'?'Saving a key pauses the shared AI allowance until you approve it again. Checking access does not call the analysis API.':'Saving or replacing a bot pauses channel posting and clears old room permissions. Missing webhook and worker secrets are generated securely.'}</p>
    <p id={`${id}-help`} className="text-xs leading-6 text-zinc-400">{unsaved||!connection.configured?connection.service==='OPENAI'?'Save this key securely before checking model access.':'Save this token securely before checking the bot identity.':'The credential field stays blank after saving; the check uses the securely stored credential.'}</p>
    {feedback&&<ConnectionNotice id={`${id}-feedback`} feedback={feedback}/>}
    <div className="flex flex-wrap gap-3"><button type="button" className={button} aria-busy={saving} disabled={busy||!data||!unsaved&&connection.source!=='EDGE_ENVIRONMENT'} onClick={()=>void act(connection,'SAVE_SIGNAL_CONNECTION')}>{saving?'Saving securely…':unsaved?'Save credential securely':'Keep existing key in secure settings'}</button><button type="button" className={button} aria-busy={verifying} disabled={busy||!data||!connection.configured||unsaved} onClick={()=>void act(connection,'VERIFY_SIGNAL_CONNECTION')}>{verifying?connection.service==='OPENAI'?'Checking model access…':'Checking bot identity…':connection.service==='OPENAI'?'Check model access':'Check bot identity'}</button></div>
    {(feedback?.kind==='error'||feedback?.action==='refresh'||!data)&&<button type="button" className={button} disabled={busy} onClick={()=>void refreshConnection(connection.service)}>{feedback?.kind==='pending'&&feedback.action==='refresh'?'Refreshing saved status…':'Refresh saved status'}</button>}
   </article>;
  })}</div>
  {data&&<>
   <SignalModelSettings model={data.model} prices={data.model_prices} onSaved={async()=>{const current=await load(true);if(!current)throw Error('The saved settings could not be read.');return current;}}/>
   <details id="signal-runtime-settings" className="space-y-4 rounded-xl border border-zinc-800 p-5">
    <summary className="cursor-pointer font-semibold">Advanced · signal source and market limits</summary>
    <p className="text-sm leading-6 text-zinc-400">Saved runtime: {data.runtime?`${data.runtime.lane} · ${data.runtime.source_mode==='AI_ONLY'?(data.program?.strategy_gpt_enabled?'Strategy + GPT':'Original AI'):'Legacy AI plus approved strategies'} · ${data.runtime.markets.join(' + ')} · ${data.runtime.crypto_symbol_budget} crypto symbols · revision ${data.runtime.revision}`:'Unavailable'}. Source: {data.runtime?.source??'Unavailable'}.</p>
    <p className="text-sm leading-6 text-zinc-400">The runtime selects the shared source and markets used by Signal Mode. Strategy + GPT checks completed candles every scheduled pass and reuses current GPT context. The original AI source serves account analysis independently. The API allowance limits paid reviews.</p>
    <div className="grid gap-4 md:grid-cols-4">
     <label className="text-sm">Runtime lane<select aria-label="Signal runtime lane" className={input} value={runtimeDraft.lane} onChange={e=>setRuntimeDraft({...runtimeDraft,lane:e.target.value as RuntimeDraft['lane']})}><option value="OFF">Off · new discovery paused</option><option value="SHADOW">Review only · no publication</option><option value="PUBLISH">On · signals and eligible accounts</option></select></label>
     <label className="text-sm">Source<select aria-label="Signal runtime source" className={input} value={runtimeDraft.source_mode} onChange={e=>setRuntimeDraft({...runtimeDraft,source_mode:e.target.value as RuntimeDraft['source_mode']})}><option value="AI_ONLY">{data.program?.strategy_gpt_enabled?'Strategy + GPT':'Original AI'}</option><option value="AI_PLUS_APPROVED">Legacy AI plus approved strategies</option></select></label>
     <label className="text-sm">Market scope<select aria-label="Signal runtime markets" className={input} value={runtimeDraft.markets.length===2?'both':runtimeDraft.markets[0]??'crypto'} onChange={e=>setRuntimeDraft({...runtimeDraft,markets:e.target.value==='both'?['crypto','forex']:[e.target.value as 'crypto'|'forex']})}><option value="crypto">Crypto only</option><option value="forex">Forex & Gold only</option><option value="both">Crypto and Forex & Gold</option></select></label>
     <label className="text-sm">Crypto screening ceiling<input aria-label="Crypto symbol ceiling" className={input} type="number" min={1} max={15} step={1} value={runtimeDraft.crypto_symbol_budget} onChange={e=>setRuntimeDraft({...runtimeDraft,crypto_symbol_budget:Number(e.target.value)})}/></label>
    </div>
    <p className="text-xs leading-6 text-zinc-400">The ceiling applies before market-data screening. A selected asset can use multiple candle timeframes; the separate monetary allowance caps GPT charges. Crypto only does not acquire Forex feeds for new discovery. Existing active plans retain their original source for outcome tracking.</p>
    <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1" checked={runtimeOverride} onChange={e=>setRuntimeOverride(e.target.checked)}/>Apply these advanced source and market settings.</label>
    <div className="flex flex-wrap gap-3"><button className={button} disabled={busy||!data.runtime} onClick={()=>void saveRuntime({lane:'OFF',source_mode:'AI_ONLY',markets:['crypto'],crypto_symbol_budget:5})}>Reset to paused Crypto defaults · 5 symbols</button><button className={button} disabled={busy||!data.runtime||!runtimeOverride||!Number.isInteger(runtimeDraft.crypto_symbol_budget)||runtimeDraft.crypto_symbol_budget<1||runtimeDraft.crypto_symbol_budget>15} onClick={()=>void saveRuntime()}>Save {runtimeDraft.lane==='OFF'?'paused':runtimeDraft.lane==='SHADOW'?'Shadow':'Publish'} runtime</button></div>
    <p className="text-xs text-zinc-500">Saving these settings does not approve spending or start the service. A request already in progress can finish within its existing allowance after a pause.</p>
   </details>
   <div className="grid gap-4 md:grid-cols-3">
    <article className="rounded-xl border border-zinc-800 p-4"><h3 className="font-semibold">1. Channel delivery</h3><ul className="mt-2 space-y-2 text-sm text-zinc-400">{[['VIP_CRYPTO','Crypto VIP'],['VIP_FOREX_GOLD','Forex & Gold VIP'],['FREE','Free samples'],['ADMIN','Admin operations']].map(([audience,label])=>{const room=data.rooms?.find(r=>r.audience===audience),policy=data.content?.find(r=>r.audience===audience);return <li key={audience}>{label}: {!room?.chat_id?'Not connected':!room.bot_permission_verified_at?'Permissions required':room.enabled&&policy?.enabled?'Enabled · permissions verified':'Verified · paused'}</li>;})}</ul><Link className="mt-3 inline-block text-sm text-blue-300" to="/admin/telegram?tab=channels">Review channels and permissions →</Link></article>
    <article className="rounded-xl border border-zinc-800 p-4"><h3 className="font-semibold">2. Confirmed spending allowance</h3><p className="mt-2 text-sm text-zinc-400">{data.budget_confirmed?'Approved and current':'Not approved for paid generation'}. Saved caps: {dollars(data.budget?.daily_cost_cap_microusd)} / day and {dollars(data.budget?.period_cost_cap_microusd)} / configured period.</p><p className="mt-2 text-xs text-zinc-500">Spending window ends: {at(data.budget?.credit_period_end)}. A saved cap does not prove prepaid credit.</p><Link className="mt-3 inline-block text-sm text-blue-300" to="/admin/telegram?tab=content#api-allowance">Review and approve allowance →</Link></article>
    <article className="rounded-xl border border-zinc-800 p-4"><h3 className="font-semibold">3. Scheduled GPT analysis</h3><p className="mt-2 text-sm text-zinc-400">{cadence?.label??'Review cadence unavailable'} · at most {data.program?.daily_generation_limit??'—'} per Nairobi day.</p><p className="mt-2 text-xs text-zinc-400">Saved source: {data.program?.mode==='PUBLISH'?'Channel publication':data.program?.mode==='SHADOW'?'Review only':data.program?.mode==='OFF'?'Paused':'Unavailable'} · approval through {at(data.program?.valid_until)}. Analysis role: {data.model?.enabled&&!data.model.paused_at?'Enabled':'Paused / unavailable'}.</p><p className="mt-2 text-xs text-zinc-500">The review clock is checked every five minutes. A paid review waits for the full saved interval and available allowance; one shared review can find no opportunity.</p><Link className="mt-3 inline-block text-sm text-blue-300" to="/admin/telegram?tab=content#ai-opportunity-program">Review source program →</Link></article>
   </div>
   <section className="rounded-xl border border-zinc-800 p-5"><h3 className="font-semibold">Actual service activity</h3><p className="mt-2 text-sm leading-6 text-zinc-400">After Start, follow the first real market review, Telegram delivery and eventual result here. A completed review may find no opportunity; signal outcomes depend on subsequent market prices.</p><dl className="mt-4 grid gap-3 md:grid-cols-2">
    {[
     ['Latest archived market candle',data.feed?.[0]?`${data.feed[0].symbol} ${data.feed[0].timeframe} · ${data.feed[0].source} · opened ${at(data.feed[0].open_time)}`:'Live source freshness is checked during each review'],
     ['Paid GPT analysis',data.generation?.[0]?`${data.generation[0].status} · ${data.generation[0].model} · ${at(data.generation[0].settled_at)}`:'No generation receipt recorded'],
     ['AI discovery result',data.runs?.[0]?`${data.runs[0].status} · ${at(data.runs[0].finished_at)}`:'No completed discovery recorded'],
     ['Telegram publication',data.delivery?.[0]?`${data.delivery[0].destination} · ${at(data.delivery[0].updated_at)}`:'No acknowledged AI signal delivery recorded'],
     ['Observed lifecycle outcome',data.outcomes?.[0]?`${data.outcomes[0].event_type} · ${at(data.outcomes[0].occurred_at)}`:'No AI outcome recorded'],
    ].map(([label,value])=><div key={label} className="rounded-lg bg-zinc-900 p-3"><dt className="text-xs text-zinc-400">{label}</dt><dd className="mt-1 text-sm">{value}</dd></div>)}
   </dl></section>
   <section id="signal-service-start" className="space-y-4 rounded-xl border border-blue-500/30 bg-blue-500/5 p-5"><h3 className="text-lg font-semibold">Start Signal Mode</h3><p className="text-sm leading-6 text-zinc-300">Start enables the selected verified VIP channels, their saved content choices and the prepared analysis role. It starts plan tracking and delivery before scheduled discovery. Reviews use your approved spending cap; no signal quota is imposed.</p><p className="text-xs leading-6 text-zinc-400">Current scope: {data.runtime?.markets.map(m=>m==='crypto'?'Crypto VIP':'Forex & Gold VIP').join(' + ')??'Unavailable'} · up to {Math.min(data.runtime?.crypto_symbol_budget??0,data.program?.max_symbols_per_pass??0)} crypto symbols per review · {data.program?.max_plans_per_run??'—'} plans per response. Trading accounts and payments keep their separate controls.</p>{blockers.length>0&&<ul className="space-y-2 text-sm text-amber-100">{blockers.map(blocker=><li key={blocker.message}>{blocker.message} <Link to={blocker.to} className="text-blue-300 underline">Open setting</Link></li>)}</ul>}<div className="flex flex-wrap gap-3"><button className="rounded-lg bg-blue-600 px-5 py-3 text-sm font-semibold disabled:opacity-40" disabled={busy||!data.runtime||blockers.length>0||!!data.scanner?.is_enabled} onClick={()=>void startService()}>{running?'Signal Mode is scheduled':'Start Signal Mode'}</button><button className={button} disabled={busy||!data.scanner||!data.runtime} onClick={()=>void pauseService()}>Pause new discovery</button></div><div className="flex flex-wrap gap-3 border-t border-zinc-800 pt-4"><button className={button} disabled={busy||!running||blockers.length>0} onClick={()=>void runCheck('analysis')}>Run one market review now</button><button className={button} disabled={busy||!data.scanner} onClick={()=>void runCheck('followups')}>Check plans and delivery now</button></div><p className="text-xs leading-6 text-zinc-400">A manual market review can use the saved API allowance. Checking plans and delivery can send already-approved queued messages. Pause stops new discovery; existing plans still need tracking to their real outcome.</p></section>
   <details className="rounded-xl border border-zinc-800 p-5"><summary className="cursor-pointer font-semibold">Service timing and delivery organization</summary><p className="mt-2 text-sm leading-6 text-zinc-400">Each plan has one primary message. Confirmation, protection and result updates reply to its recorded message in the same room. Missing originals hold the update for review. Operations alerts stay in Admin. Each audience has independent content toggles; editorial slots and message identities prevent duplicate briefs.</p><ul className="mt-3 space-y-2 text-sm">{data.minimum_jobs.map(name=><li key={name}>{name.includes('scanner')?`Discovery clock · every ${cadence?.wakeMinutes??'—'} minutes`:name.includes('conditional_watch')?'Plan conditions and outcomes · each minute':'Canonical reporting · each minute'}: <strong>{data.schedules?.find(j=>j.name===name)?.active?'Active':'Paused / not installed'}</strong><span className="ml-2 text-xs text-zinc-500">Worker schedule: {data.schedules?.find(j=>j.name===name)?.actual_schedule??'Not installed'}</span></li>)}</ul><p className="mt-3 text-xs leading-6 text-zinc-400">Paid GPT reviews stay at least {cadence?.minutes??'—'} minutes apart. Five-minute discovery checks accommodate schedule delays without shortening that interval or raising the daily cap. The watcher follows existing plans and reporting delivers their queued messages. These workers do not call GPT on every tick. Briefs, news and membership processing use their own controls; enable only the jobs needed for the selected services. Provider monitoring protects connected accounts even when their dashboard is closed.</p><button className={button+' mt-3'} disabled={busy||data.minimum_jobs.some(name=>!data.schedules?.some(job=>job.name===name&&!job.active))} onClick={()=>void preparePilot()}>Prepare saved service schedules paused</button><div className="mt-3 flex flex-wrap gap-5 text-sm text-blue-300"><Link to="/admin/telegram?tab=content">Audience content controls →</Link><Link to="/admin/telegram?tab=schedules">Review paused schedules →</Link><Link to="/admin/telegram?tab=delivery">Review delivery receipts →</Link></div></details>
   <SignalMembershipSetupPanel refreshKey={data.observed_at}/>
   <SignalModeReadinessPanel compact/>
   <p className="text-xs text-zinc-500">Status observed {at(data.observed_at)}. Opening or refreshing this page does not start the service.</p>
  </>}
  {data?.program&&<>{data.runtime?.source_mode==='AI_ONLY'&&data.program.bybit_first&&<section className="space-y-3 rounded-xl border border-zinc-800 p-5"><h3 className="text-lg font-semibold">Bybit Forex &amp; Gold market data</h3><p className="text-sm leading-6 text-zinc-400">The shared source reads these exact USDT-settled Bybit contracts directly: {BYBIT_TRADFI.join(', ')}. Their prices and contract rules remain attached to every signal. Each execution account separately checks whether it can trade the contract.</p><p className="text-xs leading-6 text-zinc-500">Normal Forex pairs use the configured OANDA or owner MT5 feed below. Bybit contracts keep their own source and costs. A feed connection does not enable a new instrument until it is selected in the shared roster.</p><Link className="text-sm text-blue-300" to="/admin/telegram?tab=content#ai-opportunity-program">Review source coverage →</Link></section>}<ForexDataSetupPanel/></>}
 </section>;
}
