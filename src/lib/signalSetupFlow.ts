import {signalDiscoveryCadence,SIGNAL_DISCOVERY_WAKE_SCHEDULE} from '../../supabase/functions/_shared/signal-discovery-cadence';
export {signalDiscoveryCadence};
import {parseAiOpportunitySourceUse,type AiOpportunitySourceUse} from '../../supabase/functions/_shared/ai-source-use';
export type SignalService = 'OPENAI' | 'TELEGRAM';
export type SignalRuntimeDraft = {lane:'OFF'|'SHADOW'|'PUBLISH';source_mode:'AI_ONLY'|'AI_PLUS_APPROVED';markets:('crypto'|'forex')[];crypto_symbol_budget:number};
export type SignalSetupConnection = {service:SignalService;source:string;state:string;revision:number;configured:boolean;verified_at:string|null;identity:Record<string,string>;last_error:string|null;fields:Record<string,{present:boolean}>};
export type SignalSetupScanner = {is_enabled:boolean;schedule_enabled:boolean;scan_crypto_enabled:boolean;scan_forex_enabled:boolean;signal_enable_forex:boolean;scan_interval_minutes:number;updated_at:string};
export type SignalModelPrice = {provider:string;model:string;enabled:boolean;valid_until:string;input_microusd_per_token:number;output_microusd_per_token:number;cached_input_microusd_per_token:number;cache_write_microusd_per_token:number;reasoning_effort:string|null;source_url:string};
export type SignalSetupModel = {provider:string;model:string;analysis_model:string;enabled:boolean;paused_at:string|null;monthly_budget_units:number;languages:string[];permitted_tasks:string[];content_mix:Record<string,number>;timeout_ms:number};
export type SignalSetupSnapshot = {
 state:string;observed_at:string;unavailable:string[];connections:SignalSetupConnection[];
 runtime:(SignalRuntimeDraft&{revision:number;source:string;explicit_budget:boolean})|null;
 scanner:SignalSetupScanner|null;budget_confirmed:boolean;hourly_bounded:boolean;
 budget:{enabled:boolean;daily_cost_cap_microusd:number;period_cost_cap_microusd:number;daily_token_cap:number;period_token_cap:number;credit_period_start:string|null;credit_period_end:string|null}|null;
 program:{strategy_gpt_enabled?:boolean;bybit_first?:boolean;source_use?:AiOpportunitySourceUse;mode:string;version:number;min_interval_seconds:number;daily_generation_limit:number;max_symbols_per_pass:number;max_plans_per_run:number;max_output_tokens:number;enabled_markets:string[];valid_until:string|null}|null;
 model:SignalSetupModel|null;model_prices:SignalModelPrice[]|null;
 rooms:{audience:string;chat_id:string;enabled:boolean;bot_permission_verified_at:string|null}[]|null;
 content:{audience:string;enabled:boolean;content:Record<string,boolean>;tp1_image_daily_cap:number;version:number}[]|null;
 schedules:{name:string;active:boolean;actual_schedule:string}[]|null;minimum_jobs:string[];optional_jobs:Record<string,string>;
 generation:{id:string;status:string;model:string;settled_at:string|null;charged_cost_microusd:number|null}[]|null;
 runs:{id:string;status:string;generation_id:string|null;finished_at:string|null}[]|null;
 delivery:{id:string;destination:string;status:string;updated_at:string}[]|null;
 outcomes:{event_type:string;occurred_at:string;opportunity_id:string}[]|null;
 feed:{symbol:string;timeframe:string;source:string;open_time:string}[]|null;
};
export type SignalSetupBlocker = {message:string;to:string};
export const SIGNAL_PILOT_JOBS = [
 {name:'hashibot_conditional_watch_1m',cadence:'* * * * *',label:'Follow saved plans'},
 {name:'hashibot_reporting_1m',cadence:'* * * * *',label:'Deliver messages and updates'},
 {name:'hashibot_scheduled_market_scanner_5m',cadence:SIGNAL_DISCOVERY_WAKE_SCHEDULE,label:'Check the review clock every five minutes'},
] as const;
export function signalServiceJobs(program:SignalSetupSnapshot['program']) {
 const cadence=signalDiscoveryCadence(program);
 return SIGNAL_PILOT_JOBS.map(job=>job.name===SIGNAL_PILOT_JOBS[2].name?{...job,cadence:cadence?.schedule??''}:job);
}
/** Scheduled eligibility is separate from the editable pre-Start draft. A live
 * cron alone cannot make a paused or expired source available for review. */
export function signalDiscoveryScheduled(data:SignalSetupSnapshot|null,now=Date.now()) {
 return !!data&&data.scanner?.is_enabled===true&&data.scanner.schedule_enabled===true&&data.runtime?.lane==='PUBLISH'
  &&data.program?.mode==='PUBLISH'&&data.program.source_use?.kind!=='PRIVATE_OWNER_DEMO'&&Date.parse(data.program.valid_until??'')>now
  &&data.model?.enabled===true&&!data.model.paused_at&&!!signalDiscoveryCadence(data.program)
  &&signalServiceJobs(data.program).every(job=>data.schedules?.filter(row=>row.name===job.name&&row.active&&row.actual_schedule===job.cadence).length===1);
}
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const object=(value:unknown)=>{if(!record(value))throw Error('Setup returned an incomplete response. Refresh before continuing.');return value;};
export function readSignalSetup(value:unknown):SignalSetupSnapshot {
 const data=object(value);
 if(!Array.isArray(data.connections)||!Array.isArray(data.minimum_jobs)||!Array.isArray(data.unavailable))throw Error('Signal setup is unavailable. Refresh after the matching backend is deployed.');
 return data as unknown as SignalSetupSnapshot;
}
export const selectedSignalAudiences=(data:SignalSetupSnapshot)=>Array.isArray(data.runtime?.markets)?data.runtime.markets.map(m=>m==='crypto'?'VIP_CRYPTO':'VIP_FOREX_GOLD'):[];
const setup='/admin/telegram?tab=setup',content='/admin/telegram?tab=content',channels='/admin/telegram?tab=channels';

/** Setup requirements exclude switches the explicit Start action changes. The
 * downstream workers still enforce their current permissions on every run. */
export function signalSetupBlockers(data:SignalSetupSnapshot,now=Date.now(),requireAuthentication=true):SignalSetupBlocker[] {
 const blockers:SignalSetupBlocker[]=[],add=(message:string,to:string)=>blockers.push({message,to});
 if(data.unavailable.some(key=>['budget','program','model','rooms','schedules','model_prices','content','scanner','runtime'].includes(key)))
  add('Some required settings could not be checked. Refresh setup before starting.',setup);
 for(const [service,label,anchor] of [['OPENAI','OpenAI API key','signal-openai-connection'],['TELEGRAM','Telegram bot token','signal-telegram-connection']] as const){
  const connection=data.connections.find(row=>row.service===service);
  if(!connection?.configured)add(`Add your ${label} in the secure form below.`,`${setup}#${anchor}`);
  else if(requireAuthentication&&connection.state!=='AUTH_VERIFIED')add(`Check the saved ${service==='OPENAI'?'OpenAI model access':'Telegram bot identity'} below.`,`${setup}#${anchor}`);
 }
 if(!data.runtime||data.runtime.source_mode!=='AI_ONLY'||!data.runtime.explicit_budget||!Array.isArray(data.runtime.markets)||!data.runtime.markets.length
  ||data.runtime.markets.some(market=>!['crypto','forex'].includes(market))||!Number.isSafeInteger(data.runtime.crypto_symbol_budget)||data.runtime.crypto_symbol_budget<1||data.runtime.crypto_symbol_budget>15)
  add('Prepare the AI-only signal settings below.',`${setup}#signal-runtime-settings`);
 const audiences=selectedSignalAudiences(data);
 for(const audience of audiences){
  const label=audience==='VIP_CRYPTO'?'Crypto VIP':'Forex & Gold VIP',room=data.rooms?.find(row=>row.audience===audience),policy=data.content?.find(row=>row.audience===audience);
  if(!room?.chat_id)add(`Save the ${label} channel ID, then verify the bot permissions.`,channels);
  else if(!room.bot_permission_verified_at)add(`Verify the bot permissions for ${label}. Posting can stay paused until Start.`,channels);
  if(!policy||!Number.isSafeInteger(policy.version)||typeof policy.enabled!=='boolean'||!record(policy.content))add(`Refresh the saved content choices for ${label}.`,content);
  else if(!policy.content.new_signals&&!policy.content.conditional_setups)add(`Allow new signals or conditional setups for ${label}.`,content);
 }
 const rooms=audiences.map(audience=>data.rooms?.find(row=>row.audience===audience)?.chat_id).filter(Boolean);
 if(rooms.length>1&&new Set(rooms).size!==rooms.length)add('Use separate Crypto VIP and Forex & Gold VIP channels.',channels);
 const budget=data.budget;
 const starts=Date.parse(budget?.credit_period_start??''),ends=Date.parse(budget?.credit_period_end??'');
 if(!budget?.enabled||!Number.isFinite(starts)||!Number.isFinite(ends)||starts>now||ends<=now
  ||![budget.daily_cost_cap_microusd,budget.period_cost_cap_microusd,budget.daily_token_cap,budget.period_token_cap].every(n=>Number.isFinite(n)&&n>0))
  add('Confirm your API spending cap and credit-period dates. Your saved key does not approve spending.',`${content}#api-allowance`);
 const model=data.model;
 if(!model||model.provider!=='openai'||!model.model||!model.analysis_model||!model.permitted_tasks?.includes('MARKET_CONTEXT')||!Number.isSafeInteger(model.monthly_budget_units)||model.monthly_budget_units<=0)
  add('Review the prepared analysis model and its token allowance.',`${setup}#signal-model-settings`);
 else if(![model.model,model.analysis_model].every(name=>data.model_prices?.some(price=>price.provider==='openai'&&price.model===name&&price.enabled&&Date.parse(price.valid_until)>now)))
  add('The saved model prices need a current verified price record.',`${setup}#signal-model-settings`);
 if(!signalDiscoveryCadence(data.program))add('Choose a bounded 15, 30 or 60 minute review cadence with its matching daily request limit.',`${content}#ai-opportunity-program`);
 if(data.program?.source_use?.kind==='PRIVATE_OWNER_DEMO')add('Channel delivery needs the shared Signal Mode source. Review its source settings first.',`${content}#ai-opportunity-program`);
 for(const job of signalServiceJobs(data.program)){
  const rows=data.schedules?.filter(row=>row.name===job.name)??[];
  if(rows.length!==1||rows[0].actual_schedule!==job.cadence)add('Prepare the three service schedules with five-minute discovery checks. Paid reviews keep their separate saved interval; jobs remain paused until Start.',`${setup}#signal-service-start`);
 }
 if(!data.scanner||typeof data.scanner.is_enabled!=='boolean'||!data.scanner.updated_at)add('Refresh the scanner settings before starting.',setup);
 return blockers.filter((blocker,index,all)=>all.findIndex(other=>other.message===blocker.message)===index);
}

export interface SignalSetupApi {
 phase(action:string,payload?:Record<string,unknown>):Promise<unknown>;
 invoke(name:string,body:Record<string,unknown>):Promise<unknown>;
 saveScanner(expected:SignalSetupScanner,next:Partial<SignalSetupScanner>):Promise<SignalSetupScanner>;
}
const acknowledgement=(value:unknown,state:string)=>{const result=object(value);if(result.state!==state||result.error)throw Error('The setting was not confirmed. Refresh its saved state before continuing.');return result;};
const checkSchedules=(value:unknown,name:string,enabled:boolean)=>{
 const result=object(value),jobs=Array.isArray(result.jobs)?result.jobs:[];
 if(result.success!==true||jobs.filter(job=>record(job)&&job.name===name&&job.active===enabled).length!==1)
  throw Error('The schedule change was not confirmed. Refresh the service state before trying again.');
};

/** One explicit owner action. Never call on mount or retry an uncertain mutation.
 * Existing content choices, account controls, payment settings and other jobs
 * are preserved. Lifecycle and delivery start before new discovery. */
export async function startPreparedSignalMode(api:SignalSetupApi,progress:(message:string)=>void=()=>{},now=Date.now()) {
 const initial=readSignalSetup(await api.phase('SIGNAL_SETUP_OVERVIEW'));
 const blockers=signalSetupBlockers(initial,now,false);
 if(blockers.length)throw Error(blockers[0].message);
 if(initial.scanner!.is_enabled)throw Error('New discovery is already enabled. Refresh its current state, or pause it before changing the startup settings.');
 const source=object(await api.phase('AI_OPPORTUNITY_OVERVIEW')),program=object(source.program);
 if(source.profile_ready!==true||!Array.isArray(source.roster)||!Number.isSafeInteger(program.version))throw Error('The saved trading profiles could not be verified. Refresh the source settings.');
 const cadence=signalDiscoveryCadence(program as SignalSetupSnapshot['program']);
 if(!cadence||program.min_interval_seconds!==initial.program?.min_interval_seconds||program.daily_generation_limit!==initial.program?.daily_generation_limit)
  throw Error('The source cadence changed. Refresh its review limits and schedules before starting.');
 if(parseAiOpportunitySourceUse(program.source_use).kind!=='COMMERCIAL')throw Error('Channel delivery needs the shared Signal Mode source. Review its source settings first.');
 const jobs=signalServiceJobs(initial.program);
 const markets=initial.runtime!.markets,roster=source.roster;
 if(!markets.every(market=>roster.some(row=>record(row)&&row.market===market&&row.enabled===true)))throw Error('Enable at least one watch asset for each selected market.');
 progress('Checking the current OpenAI and Telegram connections…');
 for(const service of ['OPENAI','TELEGRAM'] as const){
  const saved=initial.connections.find(connection=>connection.service===service)!;
  const checked=object(await api.phase('VERIFY_SIGNAL_CONNECTION',{service,expected_revision:saved.revision}));
  if(checked.state!=='AUTH_VERIFIED')throw Error(`${service==='OPENAI'?'OpenAI':'Telegram'} authentication did not pass. Check the saved credential before starting.`);
 }
 const model=initial.model!,priceExpiry=Math.min(...[model.model,model.analysis_model].map(name=>Date.parse(initial.model_prices!.find(price=>price.provider==='openai'&&price.model===name&&price.enabled)!.valid_until)));
 const until=new Date(Math.min(Date.parse(initial.budget!.credit_period_end!),priceExpiry,now+30*86400_000)).toISOString();
 if(Date.parse(until)<=now)throw Error('The allowance or model-price approval has expired. Refresh it before starting.');
 progress('Saving the approved analysis and selected channel settings…');
 if(!model.enabled||model.paused_at)acknowledgement(await api.phase('SAVE_CONFIG',{role:'CONTENT_PROOF',enabled:true,resume_paused_role:true,provider:model.provider,model:model.model,analysis_model:model.analysis_model,
  languages:model.languages,permitted_tasks:model.permitted_tasks,content_mix:model.content_mix,monthly_budget_units:model.monthly_budget_units,timeout_ms:model.timeout_ms}),'SAVED');
 for(const audience of selectedSignalAudiences(initial)){
  const policy=initial.content!.find(row=>row.audience===audience)!,room=initial.rooms!.find(row=>row.audience===audience)!;
  if(!policy.enabled)acknowledgement(await api.phase('SAVE_TELEGRAM_CONTENT_POLICY',{audience,expected_version:policy.version,enabled:true,content:policy.content,tp1_image_daily_cap:policy.tp1_image_daily_cap}),'SAVED');
  if(!room.enabled)acknowledgement(await api.phase('SAVE_CHANNEL',{audience,chat_id:room.chat_id,expected_chat_id:room.chat_id,enabled:true}),'SAVED_VERIFY_REQUIRED');
 }
 const keys=['frames','scalp_enabled','intraday_enabled','max_symbols_per_pass','max_plans_per_run','daily_generation_limit','min_interval_seconds','timeout_ms','max_output_tokens','free_sample_every'];
 const desired={...Object.fromEntries(keys.map(key=>[key,program[key]])),source_use:{kind:'COMMERCIAL'},mode:'PUBLISH',enabled_markets:markets,valid_until:until};
 acknowledgement(await api.phase('SAVE_AI_OPPORTUNITY_PROGRAM',{expected_version:program.version,program:desired,
  roster:roster.map(value=>{const row=object(value);return {market:row.market,symbol:row.symbol,source_symbol:row.source_symbol,enabled:row.enabled};})}),'SAVED');
 acknowledgement(await api.phase('SAVE_SIGNAL_RUNTIME_SETTINGS',{settings:{lane:'PUBLISH',source_mode:'AI_ONLY',markets,crypto_symbol_budget:initial.runtime!.crypto_symbol_budget},expected_revision:initial.runtime!.revision,override_environment:true}),'SAVED');
 const readiness=object(object(await api.phase('SIGNAL_MODE_READINESS')).data);
 if(!Array.isArray(readiness.checks))throw Error('The final readiness check is unavailable. No new scanner schedule was started.');
 const pendingControls=new Set(['scanner_config.schedule_enabled','scanner_config.markets','schedule.scanner','schedule.watch','schedule.reporting']);
 const unmet=readiness.checks.find(check=>!record(check)||check.ready!==true&&!pendingControls.has(String(check.key)));
 if(unmet)throw Error(record(unmet)&&typeof unmet.reason==='string'?unmet.reason:'A required service check did not pass. Refresh setup.');
 progress('Starting plan tracking and delivery before scheduled discovery…');
 for(const job of jobs.slice(0,2))checkSchedules(await api.invoke('admin-scheduler-action',{action:'set_release_schedule',name:job.name,enabled:true}),job.name,true);
 const scanner=await api.saveScanner(initial.scanner!,{is_enabled:true,schedule_enabled:true,scan_crypto_enabled:markets.includes('crypto'),scan_forex_enabled:markets.includes('forex'),signal_enable_forex:markets.includes('forex'),scan_interval_minutes:cadence.wakeMinutes});
 if(scanner.is_enabled!==true||scanner.schedule_enabled!==true||scanner.scan_crypto_enabled!==markets.includes('crypto')||scanner.scan_forex_enabled!==markets.includes('forex')||scanner.signal_enable_forex!==markets.includes('forex')||scanner.scan_interval_minutes!==cadence.wakeMinutes)
  throw Error('The scanner settings did not match the selected markets. Refresh before continuing.');
 const scannerJob=jobs[2];
 checkSchedules(await api.invoke('admin-scheduler-action',{action:'set_release_schedule',name:scannerJob.name,enabled:true}),scannerJob.name,true);
 const current=readSignalSetup(await api.phase('SIGNAL_SETUP_OVERVIEW'));
 const final=object(object(await api.phase('SIGNAL_MODE_READINESS')).data);
 if(final.scannerOnlyConfigurationReady!==true||object(final.finalSwitch).enabled!==true||current.scanner?.is_enabled!==true||current.scanner.schedule_enabled!==true||current.scanner.scan_interval_minutes!==cadence.wakeMinutes
  ||jobs.some(job=>current.schedules?.filter(row=>row.name===job.name&&row.active&&row.actual_schedule===job.cadence).length!==1))
  throw Error('Some startup settings were saved, but the final readback did not confirm the complete service. Refresh setup; no automatic retry was sent.');
 return current;
}

export async function runSignalSetupCheck(api:SignalSetupApi,kind:'analysis'|'followups') {
 if(kind==='analysis'){
  const result=object(await api.invoke('market-scanner',{run_type:'manual',source:'signal_setup_manual'}));
  const discovery=record(result.vip_batch)&&record(result.vip_batch.arbitration)&&record(result.vip_batch.arbitration.discovery)?result.vip_batch.arbitration.discovery:null;
  if(discovery?.status==='HELD')throw Error(String(discovery.reason??'The model review was held; no completed analysis is claimed.'));
  if(result.success!==true||result.error||result.skipped)throw Error(String(result.error??result.reason??'The market review was not confirmed. Inspect its recorded reason.'));
  return discovery?.status==='NO_OPPORTUNITY'?'The review completed with no qualified opportunity. No signal was forced.':`Market review recorded${typeof result.run_id==='string'?' · '+result.run_id:''}. Check the analysis and delivery receipts below.`;
 }
 const watcher=object(await api.invoke('conditional-watch',{source:'signal_setup_manual'}));
 if(watcher.success!==true||record(watcher.ai)&&watcher.ai.status==='HELD')throw Error(String(record(watcher.ai)?watcher.ai.reason??watcher.error??'Plan tracking was held.':watcher.error??'Plan tracking was not confirmed.'));
 const delivery=object(await api.invoke('canonical-reporting-worker',{action:'work',limit:5,workerId:'signal-setup-'+crypto.randomUUID()}));
 if(delivery.success!==true)throw Error(String(delivery.error??'Delivery processing was not confirmed.'));
 return 'Plan tracking and the delivery queue were checked. A sent-message receipt and a market outcome are shown separately below.';
}

/** Pause admissions and future discovery. Existing plan tracking, message
 * delivery and account protection are deliberately left available. */
export async function pauseSignalMode(api:SignalSetupApi) {
 const current=readSignalSetup(await api.phase('SIGNAL_SETUP_OVERVIEW'));
 if(!current.scanner||!current.runtime)throw Error('Current controls are unavailable. Refresh before pausing.');
 const scanner=await api.saveScanner(current.scanner,{is_enabled:false});
 if(scanner.is_enabled!==false)throw Error('The scanner pause was not confirmed. Refresh its status.');
 const job=SIGNAL_PILOT_JOBS[2];
 checkSchedules(await api.invoke('admin-scheduler-action',{action:'set_release_schedule',name:job.name,enabled:false}),job.name,false);
 acknowledgement(await api.phase('SAVE_SIGNAL_RUNTIME_SETTINGS',{settings:{lane:'OFF',source_mode:current.runtime.source_mode,markets:current.runtime.markets,crypto_symbol_budget:current.runtime.crypto_symbol_budget},expected_revision:current.runtime.revision,override_environment:true}),'SAVED');
 const paused=readSignalSetup(await api.phase('SIGNAL_SETUP_OVERVIEW'));
 if(paused.scanner?.is_enabled!==false||paused.runtime?.lane!=='OFF'||paused.schedules?.filter(row=>row.name===job.name&&!row.active).length!==1)
  throw Error('The pause request was saved, but its current state could not be confirmed. Refresh before continuing.');
 return 'New discovery paused. Existing plan tracking, outcomes and account protection remain available.';
}
