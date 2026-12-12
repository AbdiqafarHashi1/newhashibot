import { customerSignalSymbols, signalCatalog, SIGNAL_VERSION } from './vip-engine/release-catalog.ts';
import { nativeSignalCatalog } from './vip-engine/native-catalog.ts';
import { signalForexConfiguration } from './signal-forex-feed.ts';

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
 roles:Row[]|null;destinations:Row[]|null;guides:Row[]|null;campaigns:Row[]|null;feeds:Row[]|null;unavailable?:string[]};
type Feature='signals'|'intelligence'|'incentives'|'membership';
type Check={key:string;feature:Feature;ready:boolean;reason:string};
const enabled=(value:string|undefined)=>value===undefined||!['false','0','off','no'].includes(value.toLowerCase());

/** Checks preparation without changing an administrator's pause, strategy scope,
 * approval, channel, campaign, schedule or scanner state. Configuration readiness
 * never substitutes for observed source freshness or a Telegram receipt. */
export function assessSignalModeReadiness(snapshot:SignalReadinessSnapshot,env:(key:string)=>string|undefined,now=Date.now()){
 const checks:Check[]=[];
 const check=(key:string,feature:Feature,ready:boolean,reason:string)=>checks.push({key,feature,ready,reason});
 const configuredSchedule=(key:keyof typeof SIGNAL_MODE_SCHEDULES,feature:Feature)=>{
  const row=snapshot.schedules?.find(x=>x.name===SIGNAL_MODE_SCHEDULES[key]);
  check(`schedule.${key}`,feature,!!row?.active&&row.actual_schedule===schedules[key],`Requires active ${SIGNAL_MODE_SCHEDULES[key]} at ${schedules[key]}.`);
 };
 check('VIP_ARBITRATION_MODE','signals',env('VIP_ARBITRATION_MODE')==='PUBLISH','PUBLISH selects the shared native/legacy arbitration and canonical publication path. SHADOW remains private.');
 check('CONDITIONAL_SIGNALS_ENABLED','signals',env('CONDITIONAL_SIGNALS_ENABLED')!=='FALSE','The explicit FALSE pause must be cleared for Signal Mode.');
 check('scanner_config.schedule_enabled','signals',snapshot.scanner?.schedule_enabled===true,'Prepare scheduled scanning before using is_enabled as the final scanner switch.');
 check('scanner_config.markets','signals',!!snapshot.scanner&&snapshot.scanner.scan_crypto_enabled!==false&&snapshot.scanner.scan_forex_enabled!==false&&enabled(env('SIGNAL_ENABLE_CRYPTO'))&&enabled(env('SIGNAL_ENABLE_FOREX')),'Both Crypto and Forex/Gold market switches must be prepared.');
 check('VIP_CRYPTO_SYMBOL_BUDGET','signals',env('VIP_CRYPTO_SYMBOL_BUDGET')===undefined||Number(env('VIP_CRYPTO_SYMBOL_BUDGET'))===15,'Use the full 15-instrument approved Spot roster; a smaller budget leaves approved instrument cells idle.');
 check('TELEGRAM_BOT_TOKEN','signals',!!env('TELEGRAM_BOT_TOKEN'),'A bot token must be configured; its value is never returned.');
 const channelRows=audiences.map(audience=>{
  const row=snapshot.channels?.find(x=>x.audience===audience);
  const ready=!!row?.chat_id&&row.enabled===true&&!!row.bot_permission_verified_at;
  check(`channel.${audience}`,'signals',ready,'Requires a saved, enabled, permission-verified channel mapping. Legacy environment hints do not verify split VIP delivery.');
  return {audience,chatId:row?.chat_id??null,enabled:row?.enabled===true,verifiedAt:row?.bot_permission_verified_at??null,ready};
 });
 const ids=channelRows.map(r=>r.chatId).filter(Boolean);
 check('channel.distinct_audiences','signals',ids.length===audiences.length&&new Set(ids).size===ids.length,'Free, VIP Crypto, VIP Forex/Gold and Admin must be distinct destinations.');
 const strategies=SIGNAL_MODE_RELEASE_SCOPE.map(spec=>{
  const row=snapshot.controls?.find(x=>x.strategy_id===spec.id&&x.version===spec.version);
  const scopeReady=!!row&&spec.symbols.every(s=>row.enabled_symbols?.includes(s)&&row.publication_symbols?.includes(s));
  const ready=scopeReady&&row.release_status==='ELIGIBLE'&&row.publication_enabled===true;
  return {...spec,ready,state:!row?'MISSING':!scopeReady?'SCOPE_INCOMPLETE':row.release_status!=='ELIGIBLE'?'RELEASE_HELD':!row.publication_enabled?'PAUSED_BY_ADMIN':'PREPARED',shadowEnabled:row?.shadow_enabled===true};
 });
 check('approved_strategy_scope','signals',strategies.every(s=>s.ready),'All 21 source-approved IDs and their exact instrument scopes must be prepared; pauses remain explicit and are not overridden.');
 const feed=signalForexConfiguration(env),feedId=env('MT5_MARKET_DATA_FEED_ID');
 check('SIGNAL_FOREX_PROVIDER','signals',!feed.error,'Choose an explicit signal-analysis provider and configure its owner feed. MT5 execution remains independent.');
 if(feed.provider==='mt5'){
  check('VIP_MARKET_DATA','signals',env('VIP_MARKET_DATA')==='TRUE','The MT5 analysis source uses the dedicated owner-controlled feed.');
  check('MT5_MARKET_DATA_FEED_ID','signals',!!feedId&&!!snapshot.feeds?.some(f=>f.feed_identity===feedId&&f.enabled===true&&f.owner_controlled===true&&f.execution_account_id==null),'A matching enabled owner analysis feed must exist independently of customer execution accounts.');
 }else if(feed.provider==='oanda'){
  check('OANDA_SIGNAL_CONFIGURATION','signals',!feed.error,'Requires an eligible v20 account, server-side token and named feed. Connected checks must confirm instrument coverage, UTC bid/ask candles, quotes and permitted publication use.');
 }
 let calendarUrl=false;try{calendarUrl=new URL(env('VIP_FX_CALENDAR_URL')??'').protocol==='https:'}catch{}
 check('VIP_FX_CALENDAR_URL','signals',calendarUrl,'Configure a source-attributed HTTPS calendar; current completeness and freshness are checked on every scan.');
 check('SCANNER_CRON_SECRET','signals',!!(env('SCANNER_CRON_SECRET')||env('HASHIBOT_CRON_TOKEN')),'Scheduled scanner requests need their existing configured authorization.');
 check('HASHIBOT_CRON_TOKEN','signals',!!env('HASHIBOT_CRON_TOKEN'),'Reporting, outcome and conditional-watch workers require the scheduled authorization configured during deployment.');
 for(const key of ['scanner','outcomes','reporting','watch'] as const)configuredSchedule(key,'signals');
 configuredSchedule('intelligence','intelligence');
 configuredSchedule('incentives','incentives');
 check('PHASE_O_WORKER_SECRET','incentives',!!env('PHASE_O_WORKER_SECRET'),'The approved editorial worker uses its own secret.');
 const growth=snapshot.roles?.find(r=>r.role==='GROWTH_ENGAGEMENT');
 check('phase_o.GROWTH_ENGAGEMENT','incentives',growth?.enabled===true&&!growth.paused_at&&growth.permitted_tasks?.includes('UPGRADE_POST'),'Prepare the Growth role and permitted upgrade task; this report never enables an agent.');
 const freeGuide=snapshot.guides?.some(g=>g.enabled===true&&Date.parse(g.valid_until)>now&&Number(g.prepared_templates)===6&&
  snapshot.campaigns?.some(c=>c.id===g.campaign_id&&c.status==='ACTIVE')&&
  snapshot.destinations?.some(d=>d.id===g.destination_id&&d.platform==='TELEGRAM'&&d.audience==='FREE'&&d.enabled===true&&d.configuration_state==='READY'&&d.permission_verified_at&&
   (!d.external_identity_ref||d.external_identity_ref===channelRows.find(c=>c.audience==='FREE')?.chatId)));
 check('phase_o.free_guide','incentives',!!freeGuide,'Prepare an approved, unexpired four-hour Free guide, active campaign and matching verified Free destination. Other campaigns retain their individual approvals.');
 configuredSchedule('membership','membership');
 check('TELEGRAM_WORKER_SECRET','membership',!!env('TELEGRAM_WORKER_SECRET'),'VIP membership fulfillment needs its worker authorization.');
 check('TELEGRAM_WEBHOOK_SECRET','membership',!!env('TELEGRAM_WEBHOOK_SECRET'),'The membership webhook must use its configured shared secret.');
 for(const key of snapshot.unavailable??[])check(`unavailable.${key}`,'signals',false,'Read failed or source is unavailable; readiness cannot be inferred.');
 const features=Object.fromEntries((['signals','intelligence','incentives','membership'] as const).map(feature=>{
  const own=checks.filter(c=>c.feature===feature);return [feature,{configured:own.every(c=>c.ready),blockers:own.filter(c=>!c.ready).map(c=>c.key)}];
 }));
 const prepared=checks.every(c=>c.ready);
 return {schema:'signal-mode-readiness/v1',observedAt:new Date(now).toISOString(),readOnly:true,
  scannerOnlyConfigurationReady:prepared,state:!prepared?'PREPARATION_REQUIRED':snapshot.scanner?.is_enabled?'CONFIGURED_SCANNER_ON':'PREPARED_SCANNER_PAUSED',
  finalSwitch:{key:'scanner_config.is_enabled',enabled:snapshot.scanner?.is_enabled===true},
  sourceApprovedStrategyIds:strategies.length,preparedStrategyIds:strategies.filter(s=>s.ready).length,
  signalForexFeed:{provider:feed.provider,environment:feed.provider==='oanda'?feed.environment:null,configurationError:feed.error,connectedProven:false},
  channels:channelRows,strategies,features,checks,
  connectedDeliveryProven:false,
  remainingLiveEvidence:['Current Spot and perpetual source continuity','Owner Forex/Gold feed, mappings, closed candles and calendar freshness','Authenticated schedule execution receipts','Bot permissions, webhook registration and membership fulfillment','Canonical Telegram receipt and duplicate/retry rehearsal'],
  phaseOrder:['Performance and strategy selection','Phase 4 Admin UI and market-ready customer journeys','Phase 5 Supabase restoration, reconciliation and connected setup','Connected rehearsal and explicit scanner activation'],
 };
}

/** Service client only; exposed behind the existing Admin authorization in
 * phase-o-agents. Every call below is a bounded read. */
export async function loadSignalModeReadiness(db:any,env:(key:string)=>string|undefined,now=Date.now()){
 const queries:[keyof SignalReadinessSnapshot,()=>PromiseLike<any>][]=[
  ['scanner',()=>db.from('scanner_config').select('is_enabled,schedule_enabled,scan_crypto_enabled,scan_forex_enabled').eq('id',1).maybeSingle()],
  ['controls',()=>db.from('vip_signal_strategy_controls').select('strategy_id,version,enabled_symbols,publication_symbols,publication_enabled,shadow_enabled,release_status').limit(100)],
  ['channels',()=>db.from('telegram_audience_configuration').select('audience,chat_id,enabled,bot_permission_verified_at').limit(20)],
  ['schedules',()=>db.rpc('signal_mode_schedule_state')],
  ['roles',()=>db.from('phase_o_agent_configurations').select('role,enabled,paused_at,permitted_tasks').limit(10)],
  ['destinations',()=>db.from('phase_o_destinations').select('id,platform,audience,enabled,configuration_state,permission_verified_at,external_identity_ref').limit(100)],
  ['guides',()=>db.rpc('signal_mode_free_guide_state')],
  ['campaigns',()=>db.from('phase_o_campaigns').select('id,status').limit(100)],
  ['feeds',()=>signalForexConfiguration(env).provider==='mt5'?db.from('mt5_scanner_feeds').select('feed_identity,enabled,owner_controlled,execution_account_id').limit(20):Promise.resolve({data:[],error:null})],
 ];
 const snapshot:any={unavailable:[]};
 const results=await Promise.allSettled(queries.map(([,query])=>query()));
 results.forEach((result,i)=>{const key=queries[i][0];if(result.status==='rejected'||result.value.error){snapshot[key]=null;snapshot.unavailable.push(key)}else snapshot[key]=result.value.data??null;});
 return assessSignalModeReadiness(snapshot,env,now);
}
