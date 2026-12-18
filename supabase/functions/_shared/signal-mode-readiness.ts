import {signalDiscoveryCadence} from './signal-discovery-cadence.ts';
import {parseAiOpportunitySourceUse} from './ai-source-use.ts';
import {BYBIT_TRADFI,bybitSymbol,nativeMarket} from './bybit-opportunity-market.ts';
import {loadSignalRuntimeSettings,resolveSignalRuntimeSettings,signalRuntimeEnvironment,type SignalRuntimeSettings} from './signal-runtime-settings.ts';
import { customerSignalSymbols, signalCatalog, SIGNAL_VERSION } from './vip-engine/release-catalog.ts';
import { nativeSignalCatalog } from './vip-engine/native-catalog.ts';
import { signalForexConfiguration } from './signal-forex-feed.ts';
import {signalForexConnection, resolveSignalForexEnvironment, signalForexVerificationError, signalForexStatus} from './signal-forex-settings.ts';
import type {AiConsumerCatalog} from './ai-consumer-profiles.ts';
import {parseAiConsumerCatalog} from './ai-consumer-catalog.ts';
import {activeAiOpportunityPolicy} from './ai-opportunity-generation.ts';
import {activeScannerAiPolicy} from './scanner-ai-review.ts';
import {parseAiConsumerDemand} from './ai-consumer-demand.ts';

/** Source release scope, not an assertion about a connected database or returns. */
export const SIGNAL_MODE_RELEASE_SCOPE = Object.entries({
 ...customerSignalSymbols,
 ...Object.fromEntries(Object.entries(nativeSignalCatalog).map(([id,spec])=>[id,spec.symbols])),
}).map(([id,symbols])=>({id,version:SIGNAL_VERSION,symbols:[...symbols],frame:signalCatalog[id].frame,
 channel:id.startsWith('FX-')?'VIP_FOREX_GOLD':'VIP_CRYPTO',lane: nativeSignalCatalog[id]?'native':'legacy'} as const));

export const SIGNAL_MODE_SCHEDULES = {
 scanner:'hashibot_scheduled_market_scanner_5m',outcomes:'hashibot_outcomes_5m',
 reporting:'hashibot_reporting_1m',watch:'hashibot_conditional_watch_1m',
 intelligence:'hashibot_intelligence_5m',incentives:'hashibot_agents_5m',membership:'hashibot_telegram_membership_1m',
} as const;
const schedules:Record<string,string>={scanner:'*/5 * * * *',outcomes:'1-59/5 * * * *',reporting:'* * * * *',watch:'* * * * *',intelligence:'4-59/5 * * * *',incentives:'3-59/5 * * * *',membership:'* * * * *'};
const audiences=['VIP_CRYPTO','VIP_FOREX_GOLD','FREE','ADMIN'] as const;
type Row=Record<string,any>;
export type SignalReadinessSnapshot={scanner:Row|null;controls:Row[]|null;channels:Row[]|null;schedules:Row[]|null;
 roles:Row[]|null;destinations:Row[]|null;guides:Row[]|null;campaigns:Row[]|null;feeds:Row[]|null;program?:Row|null;aiBudget?:Row|null;
 runtime?:SignalRuntimeSettings|null;scheduleAuth?:Row|null;forexConnection?:Row|null;forexConfigurationError?:string|null;aiSource?:Row|null;aiRoster?:Row[]|null;aiReviewer?:Row|null;aiCatalog?:unknown;aiDemand?:unknown;aiModelPrices?:Row[]|null;nativeMarketContext?:Row|null;unavailable?:string[]};
type Feature='signals'|'intelligence'|'incentives'|'membership';
type Check={key:string;feature:Feature;ready:boolean;reason:string};
const enabled=(value:string|undefined)=>value===undefined||!['false','0','off','no'].includes(value.toLowerCase());

/** Checks preparation without changing an administrator's pause, strategy scope,
 * approval, channel, campaign, schedule or scanner state. Configuration readiness
 * never substitutes for observed source freshness or a Telegram receipt. */
export function assessSignalModeReadiness(snapshot:SignalReadinessSnapshot,env:(key:string)=>string|undefined,now=Date.now()){
 const runtime=snapshot.runtime,pilot=runtime?.source_mode==='AI_ONLY',nativeBybit=pilot&&snapshot.aiSource?.bybit_first===true;
 const discoveryCadence=signalDiscoveryCadence(snapshot.aiSource);
 if(runtime)env=signalRuntimeEnvironment(runtime,env);
 const markets=runtime?.markets??['crypto','forex'];
 const requiredAudiences=pilot?audiences.filter(a=>a==='VIP_CRYPTO'&&markets.includes('crypto')||a==='VIP_FOREX_GOLD'&&markets.includes('forex')):audiences;
 const checks:Check[]=[];
 const check=(key:string,feature:Feature,ready:boolean,reason:string)=>checks.push({key,feature,ready,reason});
 const configuredSchedule=(key:keyof typeof SIGNAL_MODE_SCHEDULES,feature:Feature)=>{
  const rows=snapshot.schedules?.filter(x=>x.name===SIGNAL_MODE_SCHEDULES[key])??[],row=rows[0],cadence=pilot&&key==='scanner'?discoveryCadence?.schedule:null;
  const expected=cadence??schedules[key];
  check(`schedule.${key}`,feature,rows.length===1&&!!row?.active&&row.actual_schedule===expected&&(!pilot||key!=='scanner'||!!discoveryCadence),`Requires one active ${SIGNAL_MODE_SCHEDULES[key]} at ${expected}.`);
 };
 check('VIP_ARBITRATION_MODE','signals',env('VIP_ARBITRATION_MODE')==='PUBLISH','The runtime lane must be PUBLISH and the separate AI source programme must have current matching approval. OFF and SHADOW hold new subscriber entries.');
 check('CONDITIONAL_SIGNALS_ENABLED','signals',env('CONDITIONAL_SIGNALS_ENABLED')!=='FALSE','The explicit FALSE pause must be cleared for Signal Mode.');
 check('scanner_config.schedule_enabled','signals',snapshot.scanner?.schedule_enabled===true,'Prepare scheduled scanning before using is_enabled as the final scanner switch.');
 check('scanner_config.markets','signals',!!snapshot.scanner&&markets.length>0&&markets.every(m=>m==='crypto'?snapshot.scanner!.scan_crypto_enabled!==false&&enabled(env('SIGNAL_ENABLE_CRYPTO')):snapshot.scanner!.scan_forex_enabled!==false&&snapshot.scanner!.signal_enable_forex!==false&&enabled(env('SIGNAL_ENABLE_FOREX'))),'The selected runtime markets must also be enabled in the scanner. Request parameters cannot widen this scope.');
 check('VIP_CRYPTO_SYMBOL_BUDGET','signals',pilot?!!runtime.explicit_budget&&runtime.crypto_symbol_budget>=1&&runtime.crypto_symbol_budget<=15:env('VIP_CRYPTO_SYMBOL_BUDGET')===undefined||Number(env('VIP_CRYPTO_SYMBOL_BUDGET'))===15,pilot?'Save an explicit 1–15 crypto symbol ceiling. It bounds screening before market-data requests; the saved ceiling applies to each shared review.':'Use the full 15-instrument approved Spot roster; a smaller budget leaves approved instrument cells idle.');
 check('TELEGRAM_BOT_TOKEN','signals',!!env('TELEGRAM_BOT_TOKEN'),'A bot token must be configured; its value is never returned.');
 const channelRows=audiences.map(audience=>{
  const row=snapshot.channels?.find(x=>x.audience===audience);
  const ready=!!row?.chat_id&&row.enabled===true&&!!row.bot_permission_verified_at;
  if(requiredAudiences.includes(audience))check(`channel.${audience}`,'signals',ready,'Requires a saved, enabled, permission-verified channel mapping. Legacy environment hints do not verify split VIP delivery.');
  return {audience,chatId:row?.chat_id??null,enabled:row?.enabled===true,verifiedAt:row?.bot_permission_verified_at??null,ready};
 });
 const ids=channelRows.filter(r=>requiredAudiences.includes(r.audience)).map(r=>r.chatId).filter(Boolean);
 check('channel.distinct_audiences','signals',ids.length===requiredAudiences.length&&new Set(ids).size===ids.length,pilot?'Each selected market needs its own permission-verified VIP room. Free and Admin retain their own saved delivery controls.':'Free, VIP Crypto, VIP Forex/Gold and Admin must be distinct destinations.');
 const strategies=SIGNAL_MODE_RELEASE_SCOPE.map(spec=>{
  const row=snapshot.controls?.find(x=>x.strategy_id===spec.id&&x.version===spec.version);
  const scopeReady=!!row&&spec.symbols.every(s=>row.enabled_symbols?.includes(s)&&row.publication_symbols?.includes(s));
  const ready=scopeReady&&row.release_status==='ELIGIBLE'&&row.publication_enabled===true;
  return {...spec,ready,state:!row?'MISSING':!scopeReady?'SCOPE_INCOMPLETE':row.release_status!=='ELIGIBLE'?'RELEASE_HELD':!row.publication_enabled?'PAUSED_BY_ADMIN':'PREPARED',shadowEnabled:row?.shadow_enabled===true};
 });
 if(!pilot)check('approved_strategy_scope','signals',strategies.every(s=>s.ready),'Source-approved strategy controls must be prepared; every actual candidate still needs standard-profile suitability and current GPT approval.');
 const configuredFeed=signalForexConfiguration(env),feed={...configuredFeed,error:snapshot.forexConfigurationError??configuredFeed.error},feedId=env('MT5_MARKET_DATA_FEED_ID');
 if(markets.includes('forex')&&!nativeBybit){
 check('SIGNAL_FOREX_PROVIDER','signals',!feed.error,'Choose an explicit signal-analysis provider and configure its owner feed. MT5 execution remains independent.');
 if(feed.provider==='mt5'){
  check('VIP_MARKET_DATA','signals',env('VIP_MARKET_DATA')==='TRUE','The MT5 analysis source uses the dedicated owner-controlled feed.');
  check('MT5_MARKET_DATA_FEED_ID','signals',!!feedId&&!!snapshot.feeds?.some(f=>f.feed_identity===feedId&&f.enabled===true&&f.owner_controlled===true&&f.execution_account_id==null),'A matching enabled owner analysis feed must exist independently of customer execution accounts.');
 }else if(feed.provider==='oanda'){
  check('OANDA_SIGNAL_CONFIGURATION','signals',!feed.error,'Requires an eligible v20 account, server-side token and named feed. Connected checks must confirm instrument coverage, UTC bid/ask candles, quotes and permitted publication use.');
 }
 if(!pilot){
  let calendarUrl=false;try{calendarUrl=new URL(env('VIP_FX_CALENDAR_URL')??'').protocol==='https:'}catch{}
  check('VIP_FX_CALENDAR_URL','signals',calendarUrl,'Configure a source-attributed HTTPS calendar; current completeness and freshness are checked on every legacy strategy scan.');
 }
 }
 let commercialSource=false;try{commercialSource=parseAiOpportunitySourceUse(snapshot.aiSource?.source_use).kind==='COMMERCIAL'&&parseAiOpportunitySourceUse(snapshot.nativeMarketContext?.sourceUse).kind==='COMMERCIAL';}catch{}
 const nativeHealth=snapshot.nativeMarketContext?.health?.BYBIT;
 if(nativeBybit){
  const nativeRoster=snapshot.aiRoster?.filter(row=>row.enabled===true&&markets.includes(row.market));
  check('ai.source.bybit.permission','signals',commercialSource&&snapshot.nativeMarketContext?.rights?.BYBIT===true,'Record current commercial permission for the shared Bybit source before subscriber publication.');
  check('ai.source.bybit.roster','signals',!!nativeRoster?.length&&nativeRoster.every(row=>nativeMarket(bybitSymbol(row.symbol))===row.market&&row.source_symbol===bybitSymbol(row.symbol))
   &&(!markets.includes('forex')||nativeRoster.some(row=>row.market==='forex'&&BYBIT_TRADFI.includes(row.symbol))),'Use exact native Bybit contracts for every enabled source row. Forex and Gold use the selected USDT-settled contracts.');
  check('ai.source.bybit.access','signals',!!snapshot.nativeMarketContext&&nativeHealth?.status!=='UNAVAILABLE'&&!(Number(nativeHealth?.blockedUntil)>now),'The native source context must be available with no recorded provider outage or active rate-limit hold. Each review still verifies fresh contract data.');
 }
 const savedCron=snapshot.scheduleAuth?.token_present===true&&['scanner','watch','reporting'].every(key=>snapshot.scheduleAuth?.jobs?.some((job:Row)=>job.name===SIGNAL_MODE_SCHEDULES[key as 'scanner']&&job.uses_saved_token===true));
 check('SCANNER_CRON_SECRET','signals',savedCron||!!(env('SCANNER_CRON_SECRET')||env('HASHIBOT_CRON_TOKEN')),'Scheduled scanner requests need their existing configured authorization.');
 check('HASHIBOT_CRON_TOKEN','signals',savedCron||!!env('HASHIBOT_CRON_TOKEN'),'Reporting, outcome and conditional-watch workers require the scheduled authorization configured during deployment.');
 for(const key of ['scanner','reporting','watch'] as const)configuredSchedule(key,'signals');
 if(!pilot){configuredSchedule('outcomes','signals');configuredSchedule('intelligence','intelligence');}
 check('OPENAI_API_KEY','intelligence',!!env('OPENAI_API_KEY'),'Configure the server-side OpenAI key; a successful connected response and API credits still require verification.');
 const analyst=snapshot.roles?.find(r=>r.role==='CONTENT_PROOF');
 check('phase_o.CONTENT_PROOF','intelligence',analyst?.enabled===true&&!analyst.paused_at&&analyst.permitted_tasks?.includes('MARKET_CONTEXT'),'Enable the bounded analysis role and its permitted market-context task.');
 const aiSource=snapshot.aiSource,sourceActive=activeAiOpportunityPolicy(aiSource,now);
 check('ai.source.program','signals',sourceActive&&aiSource.mode==='PUBLISH','Original AI discovery needs its own current PUBLISH approval. OFF or SHADOW cannot authorize subscriber entries.');
 let catalog:AiConsumerCatalog|null=null;try{catalog=parseAiConsumerCatalog(Array.isArray(snapshot.aiCatalog)?{revision:snapshot.aiCatalog[0]?.revision,profiles:snapshot.aiCatalog}:snapshot.aiCatalog);}catch{}
 const catalogReady=catalog!==null;
 check('ai.source.profiles','signals',catalogReady,'The current saved profile catalog must be complete, valid and available to the source and account brains.');
 const roster=snapshot.aiRoster;
 check('ai.source.roster','signals',!!roster&&markets.length>0&&markets.every(m=>aiSource?.enabled_markets?.includes(m)&&roster.some(r=>r.market===m&&r.enabled===true)),'Configure an enabled source roster for each selected subscriber market; the runtime ceiling may narrow the saved programme.');
 const reviewer=snapshot.aiReviewer;
 if(!pilot)check('ai.strategy.review','signals',reviewer?.mode==='REVIEW'&&activeScannerAiPolicy(reviewer as any,now),'The hybrid strategy lane requires current REVIEW approval. OFF, SHADOW and RERANK do not authorize an AI-reviewed signal.');
 const modelPrice=snapshot.aiModelPrices?.find(p=>p.provider==='openai'&&p.model===analyst?.analysis_model&&p.enabled===true&&Date.parse(p.valid_until)>now);
 check('ai.analysis.model','signals',analyst?.provider==='openai'&&typeof analyst.analysis_model==='string'&&!!modelPrice,'Configure the current OpenAI analysis model and its valid price record before paid discovery.');
 let demand:ReturnType<typeof parseAiConsumerDemand>|null=null;
 try{if(aiSource&&roster&&catalog)demand=parseAiConsumerDemand(snapshot.aiDemand,{...aiSource,mode:'PUBLISH'} as any,roster as any,catalog);}catch{}
 check('ai.source.consumers','signals',!!demand&&markets.map(m=>m==='crypto'?'SIGNAL_CRYPTO':'SIGNAL_FOREX').every(id=>demand!.scopes.some(s=>s.profileId===id&&s.audienceCount>0)),'Verify actual enabled room demand for each selected standard Signal profile. A saved room or account does not create demand while disabled.');
 const budget=snapshot.aiBudget;
 check('ai.credit_period','intelligence',budget?.enabled===true&&Date.parse(budget.credit_period_start)<=now&&Date.parse(budget.credit_period_end)>now&&Number(budget.daily_cost_cap_microusd)>0&&Number(budget.period_cost_cap_microusd)>0&&Number(budget.daily_token_cap)>0&&Number(budget.period_token_cap)>0,'Confirm the API credit period and set positive daily/period cost and token limits.');
 check('ai.signal.dependencies','signals',['OPENAI_API_KEY','phase_o.CONTENT_PROOF','ai.credit_period'].every(key=>checks.some(c=>c.key===key&&c.ready)),'Signal discovery also requires the active analysis role, secure API key and current shared allowance.');
 if(pilot)check('ai.discovery.bounds','signals',sourceActive&&!!discoveryCadence,'The approved source program needs a bounded 15, 30 or 60 minute cadence and its matching daily request cap.');
 const program=snapshot.program;
 if(!pilot){
 check('professional.program','intelligence',program?.enabled===true&&!!program.approved_at&&Date.parse(program.valid_until)>now,'Approve the bounded professional content program after reviewing its content and connected channels.');
 check('professional.education','incentives',program?.enabled===true&&program.education_enabled===true&&program.free_enabled===true&&Date.parse(program.valid_until)>now,'Enable the reviewed daily education and Free selection within the same content program.');
 check('professional.legacy_guide_paused','incentives',!snapshot.guides?.some(g=>g.enabled===true),'The new program replaces the old four-hour Free guide; do not run both.');
 configuredSchedule('membership','membership');
 check('TELEGRAM_WORKER_SECRET','membership',!!env('TELEGRAM_WORKER_SECRET'),'VIP membership fulfillment needs its worker authorization.');
 check('TELEGRAM_WEBHOOK_SECRET','membership',!!env('TELEGRAM_WEBHOOK_SECRET'),'The membership webhook must use its configured shared secret.');
 }
 for(const key of snapshot.unavailable??[])if(!nativeBybit||!['forexConnection','feeds'].includes(key))check(`unavailable.${key}`,'signals',false,'Read failed or source is unavailable; readiness cannot be inferred.');
 const features=Object.fromEntries((['signals','intelligence','incentives','membership'] as const).map(feature=>{
  const own=checks.filter(c=>c.feature===feature);return [feature,{inScope:own.length>0,configured:own.length>0&&own.every(c=>c.ready),blockers:own.filter(c=>!c.ready).map(c=>c.key)}];
 }));
 const prepared=checks.every(c=>c.ready);
 return {schema:'signal-mode-readiness/v2',scope:{source_mode:runtime?.source_mode??'AI_PLUS_APPROVED',markets},observedAt:new Date(now).toISOString(),readOnly:true,
  scannerOnlyConfigurationReady:prepared,state:!prepared?'PREPARATION_REQUIRED':snapshot.scanner?.is_enabled?'CONFIGURED_SCANNER_ON':'PREPARED_SCANNER_PAUSED',
  finalSwitch:{key:'scanner_config.is_enabled',enabled:snapshot.scanner?.is_enabled===true},
  sourceApprovedStrategyIds:strategies.length,preparedStrategyIds:strategies.filter(s=>s.ready).length,
  signalForexFeed:{provider:markets.includes('forex')?(nativeBybit?'bybit':feed.provider):'not_selected',environment:markets.includes('forex')?(nativeBybit?'USDT_LINEAR':feed.provider==='oanda'?feed.environment:null):null,configurationError:markets.includes('forex')&&!nativeBybit?feed.error:null,connectedProven:false,
   source:nativeBybit?'BYBIT_LINEAR_KLINES':snapshot.forexConnection?.source??null,revision:nativeBybit?aiSource?.version??0:snapshot.forexConnection?.revision??0,accessVerifiedAt:nativeBybit?null:snapshot.forexConnection?.verified_at??null,
   nativeContracts:nativeBybit?(roster??[]).filter(row=>row.enabled&&row.market==='forex'&&BYBIT_TRADFI.includes(row.symbol)).map(row=>row.source_symbol):[],
   nativeHealth:nativeBybit?{status:nativeHealth?.status??'NOT_OBSERVED',lastGoodCandleAt:Number.isFinite(nativeHealth?.lastGood)&&nativeHealth.lastGood>0?new Date(nativeHealth.lastGood).toISOString():null,blockedUntil:Number(nativeHealth?.blockedUntil)>now?new Date(Number(nativeHealth.blockedUntil)).toISOString():null}:null},
  channels:channelRows,strategies,features,checks,
  ai:{sourceMode:aiSource?.mode??'UNAVAILABLE',reviewMode:reviewer?.mode??'UNAVAILABLE',profileRevision:catalog?.revision??null,
   consumers:demand?.scopes.map(s=>({profileId:s.profileId,symbolCount:s.symbols.length,audienceCount:s.audienceCount,accountCount:s.accountCount}))??[],
   independentSourceControl:true,accountExecutionProven:false},
  connectedDeliveryProven:false,
  remainingLiveEvidence:pilot?['Fresh selected-market feed observations','Authenticated scheduled discovery and lifecycle/reporting receipts','One genuine bounded GPT result with actual source evidence','Canonical Telegram receipt, same-room reply and genuine tracked outcome','Any execution mode requires separate current account/provider demo verification']:['Current Spot and perpetual source continuity','Owner Forex/Gold feed, mappings, closed candles and calendar freshness','Authenticated schedule execution receipts','Bot permissions, webhook registration and membership fulfillment','Canonical Telegram receipt and duplicate/retry rehearsal','Genuine empty and qualified AI responses with profile-bound admission','Separate current account/provider authorization and actual demo lifecycle receipts'],
  phaseOrder:['Performance and strategy selection','Phase 4 Admin UI and market-ready customer journeys','Phase 5 Supabase restoration, reconciliation and connected setup','Connected rehearsal and explicit scanner activation'],
 };
}

/** Service client only; exposed behind the existing Admin authorization in
 * phase-o-agents. Every call below is a bounded read. */
export async function loadSignalModeReadiness(db:any,env:(key:string)=>string|undefined,now=Date.now()){
 const initial=await Promise.allSettled([loadSignalRuntimeSettings(db,env),db.from('ai_opportunity_program').select('*').eq('id',1).maybeSingle()]);
 const runtime:SignalRuntimeSettings|null=initial[0].status==='fulfilled'?initial[0].value:null;
 const sourceRead=initial[1],aiSource:Row|null=sourceRead.status==='fulfilled'&&!sourceRead.value.error?sourceRead.value.data??null:null;
 const sourceUnavailable=sourceRead.status==='rejected'||!!sourceRead.value.error;
 const effectiveRuntime=runtime??resolveSignalRuntimeSettings(null,()=>undefined);
 const nativeBybit=effectiveRuntime.source_mode==='AI_ONLY'&&aiSource?.bybit_first===true;
 env=signalRuntimeEnvironment(effectiveRuntime,env);
 let forexConnection:Row|null=null,forexConfigurationError:string|null=null;
 if(effectiveRuntime.markets.includes('forex')&&!nativeBybit){
  try{const saved=await signalForexConnection(db);forexConnection=signalForexStatus(saved,env);env=resolveSignalForexEnvironment(saved,env);forexConfigurationError=signalForexVerificationError(saved);}
  catch{forexConfigurationError='SIGNAL_FOREX_SETTINGS_UNAVAILABLE';}
 }
 const queries:[keyof SignalReadinessSnapshot,()=>PromiseLike<any>][]=[
  ['scanner',()=>db.from('scanner_config').select('is_enabled,schedule_enabled,scan_crypto_enabled,scan_forex_enabled,signal_enable_forex').eq('id',1).maybeSingle()],
  ['controls',()=>db.from('vip_signal_strategy_controls').select('strategy_id,version,enabled_symbols,publication_symbols,publication_enabled,shadow_enabled,release_status').limit(100)],
  ['channels',()=>db.from('telegram_audience_configuration').select('audience,chat_id,enabled,bot_permission_verified_at').limit(20)],
  ['schedules',()=>db.rpc('signal_mode_schedule_state')],
  ['scheduleAuth',()=>db.rpc('hashibot_signal_schedule_auth_status')],
  ['roles',()=>db.from('phase_o_agent_configurations').select('role,provider,analysis_model,enabled,paused_at,permitted_tasks').limit(10)],
  ['program',()=>db.from('signal_editorial_program').select('*').eq('id',1).maybeSingle()],
  ['aiBudget',()=>db.from('ai_generation_budget_policy').select('enabled,credit_period_start,credit_period_end,daily_cost_cap_microusd,period_cost_cap_microusd,daily_token_cap,period_token_cap').eq('id',1).maybeSingle()],
  ['nativeMarketContext',()=>nativeBybit?db.rpc('ai_market_context',{p_symbols:[]}):Promise.resolve({data:null,error:null})],
  ['aiRoster',()=>db.from('ai_opportunity_roster').select('market,symbol,source_symbol,enabled,position').limit(40)],
  ['aiReviewer',()=>db.from('scanner_ai_review_policy').select('*').eq('id',1).maybeSingle()],
  ['aiCatalog',()=>db.rpc('ai_consumer_profile_catalog')],
  ['aiDemand',()=>db.rpc('ai_consumer_profile_demand',{p_shadow:false})],
  ['aiModelPrices',()=>db.from('ai_generation_model_prices').select('provider,model,enabled,valid_until').eq('provider','openai').limit(100)],
  ['destinations',()=>db.from('phase_o_destinations').select('id,platform,audience,enabled,configuration_state,permission_verified_at,external_identity_ref').limit(100)],
  ['guides',()=>db.rpc('signal_mode_free_guide_state')],
  ['campaigns',()=>db.from('phase_o_campaigns').select('id,status').limit(100)],
  ['feeds',()=>effectiveRuntime.markets.includes('forex')&&!nativeBybit&&signalForexConfiguration(env).provider==='mt5'?db.from('mt5_scanner_feeds').select('feed_identity,enabled,owner_controlled,execution_account_id').limit(20):Promise.resolve({data:[],error:null})],
 ];
 const snapshot:any={runtime:effectiveRuntime,aiSource,forexConnection,forexConfigurationError,unavailable:[...(!runtime?['runtime']:[]),...(sourceUnavailable?['aiSource']:[])]};
 if(forexConfigurationError==='SIGNAL_FOREX_SETTINGS_UNAVAILABLE')snapshot.unavailable.push('forexConnection');
 const results=await Promise.allSettled(queries.map(([,query])=>query()));
 results.forEach((result,i)=>{const key=queries[i][0];if(result.status==='rejected'||result.value.error){snapshot[key]=null;snapshot.unavailable.push(key)}else snapshot[key]=result.value.data??null;});
 if(effectiveRuntime.source_mode==='AI_ONLY')snapshot.unavailable=snapshot.unavailable.filter((key:string)=>!['controls','program','aiReviewer','destinations','guides','campaigns'].includes(key));
 return assessSignalModeReadiness(snapshot,env,now);
}
