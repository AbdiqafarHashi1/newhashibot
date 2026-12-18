import assert from 'node:assert/strict';
import test from 'node:test';
import { assessSignalModeReadiness, loadSignalModeReadiness, SIGNAL_MODE_RELEASE_SCOPE, SIGNAL_MODE_SCHEDULES, type SignalReadinessSnapshot } from '../../supabase/functions/_shared/signal-mode-readiness.ts';
import { queueApprovedChannelText } from '../../supabase/functions/_shared/channel-agent-publication.ts';
import { freeGuideMessages } from '../../supabase/functions/_shared/free-guide.ts';
import { getContextualCTA } from '../../supabase/functions/_shared/telegram-incentive-engine.ts';
import { renderCanonicalTruth, SupabasePublicationStore } from '../../supabase/functions/_shared/canonical-publication-runtime.ts';
import { processCanonicalPublicationBatch } from '../../supabase/functions/_shared/canonical-publication-worker.ts';
import { selectVipCandidates } from '../../supabase/functions/_shared/vip-engine/unified-arbitration.ts';
import { nativeSignalCatalog } from '../../supabase/functions/_shared/vip-engine/native-catalog.ts';
import {standardProfileReadiness} from '../aiPolicy/standardProfileReadiness.fixtures.ts';
import {AI_DEFAULT_CONSUMER_CATALOG} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
import {applyAiConsumerProfileChanges} from '../../supabase/functions/_shared/ai-consumer-profile-editing.ts';
import {resolveSignalRuntimeSettings} from '../../supabase/functions/_shared/signal-runtime-settings.ts';
import {BYBIT_TRADFI} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import {parseSignalModeReadiness} from '../../src/hooks/useSignalModeReadiness.ts';

const now=Date.now();
const environment:Record<string,string>={VIP_ARBITRATION_MODE:'PUBLISH',CONDITIONAL_SIGNALS_ENABLED:'TRUE',VIP_MARKET_DATA:'TRUE',MT5_MARKET_DATA_FEED_ID:'owner-feed',VIP_FX_CALENDAR_URL:'https://example.test/calendar',TELEGRAM_BOT_TOKEN:'secret-token-do-not-expose',HASHIBOT_CRON_TOKEN:'cron-secret',PHASE_O_WORKER_SECRET:'agent-secret',TELEGRAM_WORKER_SECRET:'member-secret',TELEGRAM_WEBHOOK_SECRET:'webhook-secret',OPENAI_API_KEY:'api-fixture'};
function prepared():SignalReadinessSnapshot{return {
 ...standardProfileReadiness(now),
 scanner:{is_enabled:false,schedule_enabled:true,scan_crypto_enabled:true,scan_forex_enabled:true},
 controls:SIGNAL_MODE_RELEASE_SCOPE.map(s=>({strategy_id:s.id,version:s.version,enabled_symbols:s.symbols,publication_symbols:s.symbols,publication_enabled:true,shadow_enabled:false,release_status:'ELIGIBLE'})),
 channels:['VIP_CRYPTO','VIP_FOREX_GOLD','FREE','ADMIN'].map((audience,i)=>({audience,chat_id:'-100'+i,enabled:true,bot_permission_verified_at:new Date(now).toISOString()})),
 schedules:Object.entries(SIGNAL_MODE_SCHEDULES).map(([key,name])=>({name,active:true,actual_schedule:key==='scanner'?'*/5 * * * *':key==='outcomes'?'1-59/5 * * * *':key==='intelligence'?'4-59/5 * * * *':key==='incentives'?'3-59/5 * * * *':'* * * * *'})),
 roles:[{role:'CONTENT_PROOF',provider:'openai',analysis_model:'fixture-model',enabled:true,paused_at:null,permitted_tasks:['MARKET_CONTEXT']}],
 destinations:[{id:'free-destination',platform:'TELEGRAM',audience:'FREE',enabled:true,configuration_state:'READY',permission_verified_at:new Date(now).toISOString(),external_identity_ref:'-1002'}],
 guides:[{destination_id:'free-destination',campaign_id:'approved-campaign',enabled:false,prepared_templates:6,valid_until:new Date(now+86400000).toISOString()}],campaigns:[{id:'approved-campaign',status:'ACTIVE'}],
 program:{enabled:true,education_enabled:true,free_enabled:true,approved_at:new Date(now-1000).toISOString(),valid_until:new Date(now+86400000).toISOString()},
 aiBudget:{enabled:true,credit_period_start:new Date(now-86400000).toISOString(),credit_period_end:new Date(now+86400000).toISOString(),daily_cost_cap_microusd:5000000,period_cost_cap_microusd:75000000,daily_token_cap:800000,period_token_cap:10000000},
 feeds:[{feed_identity:'owner-feed',enabled:true,owner_controlled:true,execution_account_id:null}],unavailable:[],
};}

test('readiness distinguishes prepared scanner pause from connected proof and returns the exact 21-ID release',()=>{
 const snapshot=prepared(),before=structuredClone(snapshot),report=assessSignalModeReadiness(snapshot,k=>environment[k],now);
 assert.equal(report.sourceApprovedStrategyIds,21);assert.equal(report.preparedStrategyIds,21);
 assert.equal(report.strategies.reduce((n,s)=>n+s.symbols.length,0),109);
 assert.equal(report.state,'PREPARED_SCANNER_PAUSED');assert.equal(report.scannerOnlyConfigurationReady,true);
 assert.equal(report.connectedDeliveryProven,false);assert.equal(report.finalSwitch.enabled,false);
 assert.deepEqual(snapshot,before);assert.doesNotMatch(JSON.stringify(report),/secret-token|cron-secret|agent-secret/);
 snapshot.scanner!.is_enabled=true;
 assert.equal(assessSignalModeReadiness(snapshot,k=>environment[k],now).state,'CONFIGURED_SCANNER_ON');
});

test('an admin pause, wrong channel, missing schedule or disabled incentive cannot become scanner-only ready',()=>{
 const mutations:[(s:SignalReadinessSnapshot)=>void,string][]=[
  [s=>s.controls![0].publication_enabled=false,'approved_strategy_scope'],
  [s=>s.channels![1].chat_id=s.channels![0].chat_id,'channel.distinct_audiences'],
  [s=>s.channels![0].bot_permission_verified_at=null,'channel.VIP_CRYPTO'],
  [s=>s.schedules!.find(r=>r.name===SIGNAL_MODE_SCHEDULES.reporting)!.active=false,'schedule.reporting'],
  [s=>s.roles![0].paused_at=new Date(now).toISOString(),'phase_o.CONTENT_PROOF'],
  [s=>s.guides![0].enabled=true,'professional.legacy_guide_paused'],
  [s=>s.program!.education_enabled=false,'professional.education'],
  [s=>s.aiBudget!.enabled=false,'ai.credit_period'],
  [s=>s.aiSource!.mode='SHADOW','ai.source.program'],
  [s=>s.aiReviewer!.mode='RERANK','ai.strategy.review'],
  [s=>s.aiCatalog=[],'ai.source.profiles'],
  [s=>s.aiDemand={revision:1,shadow:false,scopes:[]},'ai.source.consumers'],
  [s=>s.aiModelPrices=[],'ai.analysis.model'],
 ];
 for(const [mutate,key] of mutations){const snapshot=prepared();mutate(snapshot);const report=assessSignalModeReadiness(snapshot,k=>environment[k],now);assert.equal(report.scannerOnlyConfigurationReady,false,key);assert.equal(report.checks.find(c=>c.key===key)?.ready,false,key);}
 const shadow=assessSignalModeReadiness(prepared(),k=>k==='VIP_ARBITRATION_MODE'?'SHADOW':environment[k],now);
 assert.equal(shadow.scannerOnlyConfigurationReady,false);
});

test('OANDA analysis configuration does not require an MT5 runner and is still not connected delivery proof',()=>{
 const env={...environment,SIGNAL_FOREX_PROVIDER:'oanda',OANDA_SIGNAL_ENVIRONMENT:'practice',OANDA_SIGNAL_TOKEN:'private-token',OANDA_SIGNAL_ACCOUNT_ID:'private-account',OANDA_SIGNAL_FEED_ID:'owner-fx'} as Record<string,string>;
 delete env.MT5_MARKET_DATA_FEED_ID;delete env.VIP_MARKET_DATA;
 const snapshot=prepared();snapshot.feeds=[];
 const report=assessSignalModeReadiness(snapshot,k=>env[k],now);
 assert.equal(report.scannerOnlyConfigurationReady,true);assert.equal(report.connectedDeliveryProven,false);
 assert.equal(report.signalForexFeed.provider,'oanda');assert.equal(report.signalForexFeed.connectedProven,false);
 assert.equal(report.checks.some(c=>c.key==='MT5_MARKET_DATA_FEED_ID'),false);
 assert.doesNotMatch(JSON.stringify(report),/private-token|private-account/);
 delete env.OANDA_SIGNAL_TOKEN;
 assert.equal(assessSignalModeReadiness(snapshot,k=>env[k],now).scannerOnlyConfigurationReady,false);
});

test('the Admin readiness loader only reads and reports a failed source instead of inventing connected state',async()=>{
 const calls:string[]=[];
 const db={from(table:string){calls.push('read:'+table);const q:any={select:()=>q,eq:()=>q,limit:async()=>({data:[],error:table==='vip_signal_strategy_controls'?{message:'offline'}:null}),maybeSingle:async()=>({data:null,error:null})};return q;},rpc:async(name:string)=>{calls.push(name);return {data:['load_hashibot_signal_runtime_settings','load_hashibot_signal_forex_connection'].includes(name)?null:[],error:null};}};
 const report=await loadSignalModeReadiness(db,k=>environment[k],now);
 assert.equal(report.scannerOnlyConfigurationReady,false);assert.equal(report.connectedDeliveryProven,false);
 assert.equal(report.checks.find(c=>c.key==='unavailable.controls')?.ready,false);
 assert.deepEqual(calls.filter(c=>!c.startsWith('read:')),['load_hashibot_signal_runtime_settings','load_hashibot_signal_forex_connection','signal_mode_schedule_state','hashibot_signal_schedule_auth_status','ai_consumer_profile_catalog','ai_consumer_profile_demand','signal_mode_free_guide_state']);
});

test('legacy preparation alone cannot claim AI readiness and source pause is separate from scanner pause',()=>{
 const snapshot=prepared();delete snapshot.aiSource;delete snapshot.aiCatalog;delete snapshot.aiReviewer;
 const missing=assessSignalModeReadiness(snapshot,k=>environment[k],now);
 assert.equal(missing.scannerOnlyConfigurationReady,false);assert.equal(missing.ai.sourceMode,'UNAVAILABLE');
 assert.equal(missing.ai.accountExecutionProven,false);
 const sourceOn=assessSignalModeReadiness(prepared(),k=>k==='VIP_ARBITRATION_MODE'?'SHADOW':environment[k],now);
 assert.equal(sourceOn.ai.sourceMode,'PUBLISH');assert.equal(sourceOn.ai.independentSourceControl,true);
 assert.match(sourceOn.checks.find(c=>c.key==='VIP_ARBITRATION_MODE')!.reason,/OFF and SHADOW hold new subscriber entries/);
});

test('the Signals feature includes shared model-role, key and allowance dependencies',()=>{
 for(const kind of ['role','key','budget']){
  const snapshot=prepared();if(kind==='role')snapshot.roles![0].paused_at=new Date(now).toISOString();if(kind==='budget')snapshot.aiBudget!.enabled=false;
  const report=assessSignalModeReadiness(snapshot,key=>kind==='key'&&key==='OPENAI_API_KEY'?undefined:environment[key],now);
  assert.equal(report.features.signals.configured,false,kind);assert(report.features.signals.blockers.includes('ai.signal.dependencies'));
 }
});

function queueDb(chat='-1002'){
 const enqueued:any[]=[];
 const db={rpc:async(name:string,args:any)=>{if(name==='check_telegram_content_policy')return {data:{allowed:true,version:1},error:null};enqueued.push({name,args});return {data:'event-id',error:null};},from(table:string){const q:any={select:()=>q,eq:()=>q,order:()=>q,limit:()=>q,maybeSingle:async()=>({data:table==='telegram_audience_configuration'?{chat_id:chat,enabled:true,bot_permission_verified_at:'verified'}:table==='signal_publication_work'?{id:'work-id',status:'pending'}:{telegram_message_id:'receipt'},error:null})};return q;}};
 return {db,enqueued};
}

test('approved Free upgrades retain their task and original binding across recurring days',async()=>{
 const {db,enqueued}=queueDb();const approvedAt=new Date(now-10*86400000).toISOString();
 const result=await queueApprovedChannelText(db,{identity:'phase-o:standing:day11',text:'Approved VIP access guide',audience:'FREE',task:'UPGRADE_POST',draftId:'draft',approvedAt,expectedChatId:'-1002'});
 assert.equal(result.kind,'retry');assert.equal(enqueued.length,1);
 const editorial=enqueued[0].args.p_payload.editorial;
 assert.equal(editorial.content_type,'VIP_INVITATION');assert.equal(editorial.generated_at,approvedAt);
 assert.equal(editorial.expires_at,undefined);assert.deepEqual(enqueued[0].args.p_destinations,['free']);
});

test('paid-channel promotions, stale market copy and mismatched campaign channels never reach the canonical queue',async()=>{
 for(const [audience,task,approvedAt,expectedChatId,reason] of [
  ['VIP_CRYPTO','UPGRADE_POST',new Date(now).toISOString(),undefined,'VIP_SALES_CONTENT_BLOCKED'],
  ['VIP_FOREX_GOLD','SOCIAL_EXPORT',new Date(now).toISOString(),undefined,'VIP_SALES_CONTENT_BLOCKED'],
  ['FREE','MARKET_CONTEXT',new Date(now-86400000).toISOString(),undefined,'CONTENT_STALE'],
  ['FREE','EDUCATION',new Date(now).toISOString(),'-another','CHANNEL_DESTINATION_MISMATCH'],
 ] as const){const {db,enqueued}=queueDb();const result=await queueApprovedChannelText(db,{identity:'phase-o:policy',text:'Approved copy',audience,task,draftId:'draft',approvedAt,expectedChatId});assert.equal(result.kind,'permanent');assert.equal('reason' in result&&result.reason,reason);assert.equal(enqueued.length,0);}
});

test('subscriber guides describe strategy-specific confirmation and do not invent automatic account management',()=>{
 const guide=freeGuideMessages('https://hashibot.app/vip');assert.equal(guide.length,6);
 assert.match(guide[2],/reference entry and entry deadline/);assert.match(guide[5],/each strategy|Each strategy/);
 assert.doesNotMatch(guide.join('\n'),/PAPER ENTRY|outcomes feed future setup priority/);
 assert.doesNotMatch(getContextualCTA('after_tp1'),/had SL moved|Breakeven automatically|automatic break-even/);
});

test('canonical delivery rechecks paused roles and quiet hours after queueing approved text',async()=>{
 const calls:any[]=[];let policy:any={allowed:false,reason:'EDITORIAL_ROLE_OR_JOB_PAUSED'};
 const claim:any={id:'w',entity_type:'lifecycle_event',entity_id:'event-id',event_type:'EDITORIAL',event_version:1,destination:'free',customer_id:null,attempt_count:1,lease_token:'lease'};
 const editorial={content_id:'phase-o:queued',content_type:'VIP_INVITATION',audience:'free',title:'Approved access guide',sections:[{body:'Complete setup access'}],source_type:'HUMAN_APPROVED',source_ids:['draft'],generated_at:new Date(now-86400000).toISOString(),evidence_class:'RESEARCH',author_type:'ADMIN',requires_approval:true,approval_state:'APPROVED',compliance_state:'APPROVED',dedupe_key:'phase-o:queued'};
 const db={rpc:async(name:string,args:any)=>{calls.push({name,args});return {data:name==='claim_signal_publication_work'?[claim]:name==='phase_o_canonical_publication_policy'?policy:{allowed:true},error:null};},from(){const q:any={select:()=>q,eq:()=>q,or:()=>q,maybeSingle:async()=>({data:{id:'event-id',event_type:'EDITORIAL',event_version:1,occurred_at:editorial.generated_at,payload:{editorial}},error:null})};return q;}};
 const store=new SupabasePublicationStore(db);
 assert.equal((await store.claim({workerId:'test',limit:1,leaseSeconds:60,maxAttempts:5})).length,0);
 assert.ok(calls.some(c=>c.name==='finish_signal_publication_work'&&c.args.p_status==='suppressed'&&c.args.p_reason==='EDITORIAL_ROLE_OR_JOB_PAUSED'));
 calls.length=0;policy={allowed:false,reason:'DESTINATION_QUIET_HOURS',next_attempt_at:new Date(now+3600000).toISOString()};
 assert.equal((await store.claim({workerId:'test',limit:1,leaseSeconds:60,maxAttempts:5})).length,0);
 assert.ok(calls.some(c=>c.name==='defer_editorial_publication_work'));
 assert.equal(calls.some(c=>c.name==='reserve_editorial_channel_slot'),false);
 const truth=await store.loadTruth({id:'w',entityType:'lifecycle_event',entityId:'event-id',eventType:'EDITORIAL',eventVersion:1,destination:'free',customerId:null,attemptCount:1,leaseToken:'lease'});
 assert.throws(()=>renderCanonicalTruth(truth!,'free'),/EDITORIAL_POLICY_WAIT/);
 policy={allowed:true};assert.equal((await store.claim({workerId:'test',limit:1,leaseSeconds:60,maxAttempts:5})).length,1);
});

test('all 109 approved strategy/instrument cells have an arbitration-to-canonical channel route and acknowledged rendering',async()=>{
 // Publication contract coverage. Entry facts here are fixtures, not claims that
 // every strategy triggers, wins, or receives a real Telegram message.
 let receipts=0;
 for(const spec of SIGNAL_MODE_RELEASE_SCOPE)for(const symbol of spec.symbols){
  const channel=spec.channel==='VIP_CRYPTO'?'vip_crypto':'vip_forex_gold';
  const id=`vip-v1:${spec.id}:${symbol}:LONG:${now}`,native=nativeSignalCatalog[spec.id];
  const candidate={id,symbol,channel,lane:spec.lane,direction:'LONG',score:80} as const;
  assert.ok(selectVipCandidates([candidate]).has(id));
  const event:any={channel,strategy_id:spec.id,strategy_version:spec.version,symbol,direction:'LONG',signal_status:'CONFIRMED',parent_conditional_id:id,
   timestamp_utc:new Date(now-1000).toISOString(),entry_expires_at:new Date(now+300000).toISOString(),entry_price:100,entry_low:99,entry_high:101,sl:90,tp1:120,tp2:120,
   management:native?'NATIVE_REFERENCE':spec.id==='crypto.daily-ema-trend'?'DAILY_SPOT_TRAIL':channel==='vip_crypto'?'FULL_TARGET':undefined,
   instrument:native?.venue??(spec.id==='crypto.daily-ema-trend'?'SPOT':undefined),setup_frame:spec.frame,track:'INTRADAY',exit_by:new Date(now+3600000).toISOString()};
  if(native?.venue==='SPOT'||spec.id==='crypto.daily-ema-trend'){delete event.tp1;delete event.tp2;}
  const claim:any={id,entityType:'lifecycle_event',entityId:id,eventType:'VIP_CONDITIONAL',eventVersion:1,destination:channel,customerId:null,attemptCount:1,leaseToken:'fixture'};
  const truth:any={entityType:'lifecycle_event',entityId:id,eventType:'VIP_CONDITIONAL',eventVersion:1,occurredAt:event.timestamp_utc,payload:{channel,setup_id:id,lifecycle:event}};
  let acknowledged=false;
  const results=await processCanonicalPublicationBatch({workerId:'offline-contract',render:renderCanonicalTruth,
   store:{claim:async()=>[claim],loadTruth:async()=>truth,reservePart:async()=>({state:'SEND',deliveryId:id}),finishPart:async part=>{assert.equal(part.state,'DELIVERED');assert.equal(part.messageId,'fixture-receipt');acknowledged=true;},finishClaim:async result=>{assert.equal(result.state,'SENT');assert.equal(acknowledged,true);}},
   transport:{send:async request=>{assert.equal(request.destination,channel);assert.match(request.text,/✅ CONFIRMED/);assert.equal(request.parseMode,'HTML');receipts++;return {kind:'accepted',messageId:'fixture-receipt'};}}});
  assert.equal(results[0].state,'SENT');
 }
 assert.equal(receipts,109);
});

test('readiness accepts the validated saved revision and exposes it without assuming default profile terms',()=>{
 const snapshot=prepared(),catalog=applyAiConsumerProfileChanges(AI_DEFAULT_CONSUMER_CATALOG,'SIGNAL_CRYPTO',{maximumHoldingSeconds:{SCALP:null,INTRADAY:14400},preferredManagement:'FULL_TARGET'},4);
 snapshot.aiCatalog=catalog.profiles;snapshot.aiDemand={...(snapshot.aiDemand as Record<string,unknown>),revision:4};
 const readiness=assessSignalModeReadiness(snapshot,key=>environment[key],now);
 assert.equal(readiness.ai.profileRevision,4);assert.equal(readiness.checks.find(c=>c.key==='ai.source.profiles')!.ready,true);
 assert.equal(parseSignalModeReadiness({state:'OK',data:readiness}).ai.profileRevision,4);
 assert.throws(()=>parseSignalModeReadiness({state:'OK',data:{...readiness,ai:{...readiness.ai,profileRevision:0}}}),/readiness response/);
 snapshot.aiCatalog=undefined;
 const missing=assessSignalModeReadiness(snapshot,key=>environment[key],now);assert.equal(missing.ai.profileRevision,null);assert.equal(missing.features.signals.configured,false);
});


function nativePrepared():SignalReadinessSnapshot {
 const snapshot=prepared();
 snapshot.runtime=resolveSignalRuntimeSettings({revision:1,lane:'PUBLISH',source_mode:'AI_ONLY',markets:['crypto','forex'],crypto_symbol_budget:10},()=>undefined);
 Object.assign(snapshot.aiSource!,{bybit_first:true,source_use:{kind:'COMMERCIAL'},min_interval_seconds:1800,daily_generation_limit:48,max_symbols_per_pass:14,frames:['5m','15m'],swing_enabled:false});
 snapshot.aiRoster=[{market:'crypto',symbol:'BTCUSDT',source_symbol:'BTCUSDT',enabled:true,position:0},...BYBIT_TRADFI.map((symbol,i)=>({market:'forex',symbol,source_symbol:symbol,enabled:true,position:i+1}))];
 snapshot.aiDemand={revision:1,shadow:false,sourceUse:{kind:'COMMERCIAL'},scopes:[{profileId:'SIGNAL_CRYPTO',symbols:['BTCUSDT'],consumerCount:1,audienceCount:1,accountCount:0},{profileId:'SIGNAL_FOREX',symbols:[...BYBIT_TRADFI],consumerCount:1,audienceCount:1,accountCount:0}]};
 snapshot.schedules!.find(row=>row.name===SIGNAL_MODE_SCHEDULES.scanner)!.actual_schedule='*/5 * * * *';
 snapshot.nativeMarketContext={sourceUse:{kind:'COMMERCIAL'},rights:{BYBIT:true},health:{BYBIT:{status:'PRIMARY_HEALTHY',lastGood:now-900000,blockedUntil:0}}};
 return snapshot;
}

test('Bybit-first readiness uses native contract and permission evidence independently of an unavailable broker feed',()=>{
 const snapshot=nativePrepared();snapshot.forexConfigurationError='SIGNAL_FOREX_SETTINGS_UNAVAILABLE';snapshot.unavailable=['forexConnection','feeds'];snapshot.feeds=null;
 const report=assessSignalModeReadiness(snapshot,key=>['MT5_MARKET_DATA_FEED_ID','VIP_MARKET_DATA','SIGNAL_FOREX_PROVIDER'].includes(key)?undefined:environment[key],now);
 assert.equal(report.scannerOnlyConfigurationReady,true,JSON.stringify(report.checks.filter(check=>!check.ready)));
 assert.equal(report.signalForexFeed.provider,'bybit');assert.equal(report.signalForexFeed.source,'BYBIT_LINEAR_KLINES');
 assert.deepEqual(report.signalForexFeed.nativeContracts,BYBIT_TRADFI);assert.equal(report.signalForexFeed.connectedProven,false);
 assert.equal(report.connectedDeliveryProven,false);assert.equal(report.ai.accountExecutionProven,false);
 assert.equal(report.checks.some(check=>['SIGNAL_FOREX_PROVIDER','OANDA_SIGNAL_CONFIGURATION','MT5_MARKET_DATA_FEED_ID','unavailable.forexConnection'].includes(check.key)),false);
 assert.equal(report.checks.find(check=>check.key==='schedule.scanner')!.ready,true);
 assert.equal(report.checks.find(check=>check.key==='ai.discovery.bounds')!.ready,true);
 // No old receipt is upgraded to current per-contract proof.
 snapshot.nativeMarketContext!.health={};
 const firstReview=assessSignalModeReadiness(snapshot,key=>environment[key],now);
 assert.equal(firstReview.signalForexFeed.nativeHealth!.status,'NOT_OBSERVED');assert.equal(firstReview.signalForexFeed.connectedProven,false);
 assert.equal(firstReview.scannerOnlyConfigurationReady,true);
});

test('native permission, source identity, exact contracts, provider hold and cadence remain required',()=>{
 const mutations:[(snapshot:SignalReadinessSnapshot)=>void,string][]=[
  [s=>{s.nativeMarketContext!.rights.BYBIT=false;},'ai.source.bybit.permission'],
  [s=>{s.nativeMarketContext!.sourceUse={kind:'PRIVATE_OWNER_DEMO',scopeId:'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa'};},'ai.source.bybit.permission'],
  [s=>{s.aiRoster![1].source_symbol='XAUUSD';},'ai.source.bybit.roster'],
  [s=>{s.nativeMarketContext!.health.BYBIT.blockedUntil=now+60000;},'ai.source.bybit.access'],
  [s=>{s.nativeMarketContext!.health.BYBIT.status='UNAVAILABLE';},'ai.source.bybit.access'],
  [s=>{s.aiSource!.daily_generation_limit=49;},'ai.discovery.bounds'],
  [s=>{s.schedules!.find(row=>row.name===SIGNAL_MODE_SCHEDULES.scanner)!.actual_schedule='0 * * * *';},'schedule.scanner'],
 ];
 for(const [mutate,key] of mutations){const snapshot=nativePrepared();mutate(snapshot);const report=assessSignalModeReadiness(snapshot,name=>environment[name],now);assert.equal(report.checks.find(check=>check.key===key)?.ready,false,key);assert.equal(report.scannerOnlyConfigurationReady,false,key);}
});

test('native readiness loader never reads OANDA or MT5 settings and only reads permission metadata',async()=>{
 const calls:{name:string;args?:unknown}[]=[],snapshot=nativePrepared();
 const db={from(table:string){calls.push({name:'read:'+table});const result={data:table==='ai_opportunity_program'?snapshot.aiSource:[],error:null};const query:any={select:()=>query,eq:()=>query,limit:async()=>result,maybeSingle:async()=>result};return query;},rpc:async(name:string,args?:unknown)=>{
  calls.push({name,args});if(name==='load_hashibot_signal_forex_connection')throw Error('Foreign broker service is unavailable');
  return {data:name==='load_hashibot_signal_runtime_settings'?snapshot.runtime:name==='ai_market_context'?snapshot.nativeMarketContext:[],error:null};
 }};
 const report=await loadSignalModeReadiness(db,key=>environment[key],now);
 assert.equal(report.signalForexFeed.provider,'bybit');assert.equal(report.signalForexFeed.connectedProven,false);
 assert.equal(calls.some(call=>call.name==='load_hashibot_signal_forex_connection'||call.name==='read:mt5_scanner_feeds'),false);
 assert.deepEqual(calls.find(call=>call.name==='ai_market_context')!.args,{p_symbols:[]});
 assert.equal(calls.filter(call=>call.name==='read:ai_opportunity_program').length,1);
 assert.doesNotMatch(JSON.stringify(report),/secret-token|cron-secret|agent-secret/);
});
