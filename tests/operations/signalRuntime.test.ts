import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {build} from 'esbuild';
import {loadSignalRuntimeSettings,resolveSignalRuntimeSettings,effectiveSignalMarkets,boundSignalCandidates,signalPublicationHold,runSignalDiscoveryLane} from '../../supabase/functions/_shared/signal-runtime-settings.ts';
import {assessSignalModeReadiness,SIGNAL_MODE_SCHEDULES} from '../../supabase/functions/_shared/signal-mode-readiness.ts';
import {standardProfileReadiness} from '../aiPolicy/standardProfileReadiness.fixtures.ts';
import {parseSignalModeReadiness} from '../../src/hooks/useSignalModeReadiness.ts';
import {signalConnectionInspection} from '../../supabase/functions/_shared/signal-connection-inspection.ts';

const saved=(changes:Record<string,unknown>={})=>({revision:1,lane:'PUBLISH',source_mode:'AI_ONLY',markets:['crypto'],crypto_symbol_budget:5,...changes});
const policy=(changes:Record<string,unknown>={})=>resolveSignalRuntimeSettings(saved(changes),()=>undefined);

test('missing lane is paused, explicit valid environment survives only a never-saved row, and unavailable settings never fall back',async()=>{
 assert.equal(resolveSignalRuntimeSettings(null,()=>undefined).lane,'OFF');
 assert.equal(resolveSignalRuntimeSettings(null,key=>key==='VIP_ARBITRATION_MODE'?'PUBLISH':undefined).lane,'PUBLISH');
 assert.equal(resolveSignalRuntimeSettings(saved({lane:'OFF'}),()=> 'PUBLISH').lane,'OFF');
 for(const result of [{data:null,error:Error('failed')},{data:[]},{data:{}},{data:undefined},{data:saved({crypto_symbol_budget:99})}]){
  await assert.rejects(loadSignalRuntimeSettings({rpc:async()=>result},()=> 'PUBLISH'),/SIGNAL_RUNTIME_SETTINGS/);
 }
 const enabled={scan_crypto_enabled:true,scan_forex_enabled:true,signal_enable_forex:true};
 assert.deepEqual(effectiveSignalMarkets(policy(),enabled,'all'),['crypto']);
 assert.deepEqual(effectiveSignalMarkets(policy(),enabled,'forex'),[]);
 assert.deepEqual(effectiveSignalMarkets(policy(),{...enabled,scan_crypto_enabled:false},'crypto'),[]);
});

test('AI-only dispatch and candidate acquisition do not enter native, legacy or Forex lanes',async()=>{
 const calls:string[]=[];const run={aiOnly:async()=>{calls.push('AI');return 1;},hybrid:async()=>{calls.push('HYBRID');return 2;}};
 assert.equal(await runSignalDiscoveryLane(policy({lane:'OFF'}),run),null);assert.deepEqual(calls,[]);
 assert.equal(await runSignalDiscoveryLane(policy(),run),1);assert.deepEqual(calls,['AI']);
 const candidates=[...Array.from({length:15},(_,i)=>({row:{market:'crypto' as const},symbol:String(i)})),{row:{market:'forex' as const},symbol:'EURUSD'}];
 assert.deepEqual(boundSignalCandidates(candidates,policy()).map(c=>c.symbol),['0','1','2','3','4']);
 assert.equal(signalPublicationHold(policy({lane:'OFF'}),'AI_OPPORTUNITY',{event_type:'ACTIVE',market:'crypto'},'vip_crypto'),'SIGNAL_RUNTIME_NEW_PUBLICATION_PAUSED');
 assert.equal(signalPublicationHold(policy(),'VIP_CONDITIONAL',{lifecycle:{signal_status:'CONFIRMED',symbol:'BTCUSDT'}},'vip_crypto'),'SIGNAL_RUNTIME_AI_ONLY');
 assert.equal(signalPublicationHold(policy(),'AI_OPPORTUNITY',{event_type:'WATCH',market:'forex'},'vip_forex_gold'),'SIGNAL_RUNTIME_MARKET_PAUSED');
 for(const event_type of ['TP1','SL','TIMEOUT','INVALIDATED'])assert.equal(signalPublicationHold(policy({lane:'OFF'}),'AI_OPPORTUNITY',{event_type,market:'forex'},'vip_forex_gold'),null);
});

test('read-only status returns the exact saved authority and never invokes generation or changes configuration',async()=>{
 const calls:string[]=[],db={rpc:async(name:string)=>{calls.push(name);return{data:name==='load_hashibot_signal_runtime_settings'?saved({lane:'OFF'}):name==='load_hashibot_signal_forex_connection'?null:{},error:null};},from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:null,error:null})})})})};
 const result=await signalConnectionInspection(db,{action:'connection_status'},()=>undefined,async()=>{throw Error('NETWORK_NOT_ALLOWED')});
 assert.equal(result?.runtime?.lane,'OFF');assert.equal(result?.runtime?.source,'DATABASE');assert.equal(result?.runtime?.crypto_symbol_budget,5);
 assert.equal(result?.no_generation,true);assert.equal(result?.no_configuration_change,true);assert.equal(result?.forex.state,'UNCONFIGURED');
 assert.deepEqual(calls,['load_hashibot_signal_connections','load_hashibot_signal_runtime_settings','load_hashibot_signal_forex_connection']);
});

test('one-room AI-only readiness reports actual required evidence and rejects old schema or expired programme',()=>{
 const now=Date.now(),basis=standardProfileReadiness(now),snapshot:any={...basis,runtime:policy(),scanner:{is_enabled:false,schedule_enabled:true,scan_crypto_enabled:true,scan_forex_enabled:false},controls:[],
  channels:[{audience:'VIP_CRYPTO',chat_id:'-100111',enabled:true,bot_permission_verified_at:new Date(now).toISOString()}],
  schedules:['scanner','watch','reporting'].map(key=>({name:SIGNAL_MODE_SCHEDULES[key as 'scanner'],active:true,actual_schedule:key==='scanner'?'*/5 * * * *':'* * * * *'})),
  scheduleAuth:{token_present:true,jobs:['scanner','watch','reporting'].map(key=>({name:SIGNAL_MODE_SCHEDULES[key as 'scanner'],uses_saved_token:true}))},
  roles:[{role:'CONTENT_PROOF',provider:'openai',analysis_model:'fixture-model',enabled:true,paused_at:null,permitted_tasks:['MARKET_CONTEXT']}],
  aiBudget:{enabled:true,credit_period_start:new Date(now-3600000).toISOString(),credit_period_end:new Date(now+3600000).toISOString(),daily_cost_cap_microusd:1,period_cost_cap_microusd:1,daily_token_cap:1,period_token_cap:1},
  destinations:[],guides:[],campaigns:[],feeds:[],unavailable:[]};
 snapshot.aiSource={...snapshot.aiSource,min_interval_seconds:3600,daily_generation_limit:24};
 const env=(key:string)=>['OPENAI_API_KEY','TELEGRAM_BOT_TOKEN'].includes(key)?'synthetic':undefined;
 const report=assessSignalModeReadiness(snapshot,env,now);assert.equal(report.scannerOnlyConfigurationReady,true,JSON.stringify(report.checks.filter(c=>!c.ready)));
 assert.equal(report.connectedDeliveryProven,false);assert.equal(report.finalSwitch.enabled,false);
 for(const key of ['approved_strategy_scope','channel.FREE','channel.VIP_FOREX_GOLD','channel.ADMIN','SIGNAL_FOREX_PROVIDER','VIP_FX_CALENDAR_URL','schedule.intelligence','schedule.outcomes','ai.strategy.review'])assert(!report.checks.some(c=>c.key===key),key);
 assert.equal(report.features.membership.inScope,false);assert.equal(report.features.membership.configured,false);
 assert.equal(parseSignalModeReadiness({state:'OK',data:report}).scope.source_mode,'AI_ONLY');
 const old={...report,scope:undefined};assert.throws(()=>parseSignalModeReadiness({state:'OK',data:old}),/readiness response/);
 snapshot.aiSource.valid_until=new Date(now-1000).toISOString();assert.equal(assessSignalModeReadiness(snapshot,env,now).checks.find(c=>c.key==='ai.source.program')?.ready,false);
 snapshot.channels[0].enabled=false;assert.equal(assessSignalModeReadiness(snapshot,env,now).checks.find(c=>c.key==='channel.VIP_CRYPTO')?.ready,false);
});

async function edgeFixture(name:'market-scanner'|'conditional-watch'|'scheduled-market-scanner'){
 const g=globalThis as any,previous={Deno:g.Deno,fetch:g.fetch,fixture:g.__signalRuntimeFixture,EdgeRuntime:g.EdgeRuntime};
 const state:any={runtime:saved(),runtimeError:null,config:{is_enabled:true,schedule_enabled:true,scan_crypto_enabled:true,scan_forex_enabled:true,signal_enable_forex:true},reads:[],writes:[],requests:[],ai:[],legacy:0,native:0,discovery:[],open:[],env:{},strategyEnabled:false,paidContext:false,flow:[]};
 const db={from(table:string){state.reads.push(table);const q:any={};for(const method of ['select','eq','in','gte','gt','order','limit'])q[method]=()=>q;
  q.update=(value:any)=>{state.writes.push({table,value});return q};q.insert=q.update;q.single=q.maybeSingle=async()=>({data:table==='scanner_config'?state.config:table==='scanner_runs'?{id:'run'}:null,error:null});
  q.then=(resolve:any)=>Promise.resolve({data:table==='conditional_signal_setups'?state.open:[],error:null}).then(resolve);return q;},
  async rpc(name:string){if(name==='load_hashibot_signal_runtime_settings')return {data:state.runtime,error:state.runtimeError};if(name==='load_hashibot_signal_connections')return{data:{},error:null};throw Error('UNEXPECTED_RPC:'+name)}};
 state.db=db;g.__signalRuntimeFixture=state;let handler:any;
 g.Deno={env:{get:(key:string)=>({SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'fixture-service',BYBIT_PROP_WAKE_URL:'https://fixture-prop.test/tick',BYBIT_PROP_WAKE_SECRET:'fixture-token-with-more-than-24-chars',...state.env}[key])},serve:(fn:any)=>{handler=fn;}};
 g.fetch=async(url:any)=>{state.requests.push(String(url));return Response.json({success:true})};g.EdgeRuntime={waitUntil:()=>{}};
 try{
  const outfile=`.tmp/signal-runtime/${name}.mjs`;await mkdir('.tmp/signal-runtime',{recursive:true});
  await build({entryPoints:[`supabase/functions/${name}/index.ts`],outfile,bundle:true,platform:'node',format:'esm',logLevel:'silent',plugins:[{name:'offline',setup(b){
   b.onResolve({filter:/^(npm:|jsr:)/},args=>({path:args.path,namespace:'packages'}));b.onLoad({filter:/.*/,namespace:'packages'},args=>({contents:args.path.startsWith('npm:')?'export const createClient=()=>globalThis.__signalRuntimeFixture.db;':'',loader:'js'}));
   const stubs:Record<string,string>={
    'ai-opportunity-runtime.ts':"export async function discoverAiOpportunities(db,options){globalThis.__signalRuntimeFixture.flow.push('ai');globalThis.__signalRuntimeFixture.ai.push({kind:'discover',runtime:options.runtime});return {status:'NO_OPPORTUNITY',created:0,coverage:{requested:5}};} export async function watchAiOpportunities(db,options){globalThis.__signalRuntimeFixture.ai.push({kind:'watch',runtime:options.runtime});return {status:'WATCHED'};} export async function loadAiOpportunityProgram(){return {program:{mode:'PUBLISH',bybit_first:true,strategy_gpt_enabled:globalThis.__signalRuntimeFixture.strategyEnabled},roster:[]}} export async function aiOpportunityOccupiedSymbols(){return new Set()}",
    'strategy-gpt-runtime.ts':"export async function discoverStrategyGptOpportunities(db,options){const s=globalThis.__signalRuntimeFixture;s.flow.push(options.rankedVip===true?'ranked':'strategy');return {status:s.strategyEnabled?'COMPLETE':'OFF',created:0,confirmed:0,candidates:0,candles:0,coverage:{requested:0,available:0,failed:[]},holds:{},context:{state:'CACHED',paidAttempted:s.paidContext}}}",
    'strategy-gpt-observer.ts':"export async function observeStrategyGptComparisons(){globalThis.__signalRuntimeFixture.flow.push('compare');return {updated:0}}",
    'scanner-lease.ts':'export async function withScannerLease(db,run){return run()}',
    'runtime.ts':'export async function runVipBatch(){globalThis.__signalRuntimeFixture.legacy++;throw Error("UNEXPECTED_LEGACY");}',
    'native-runtime.ts':'export async function runNativeSignalBatch(){globalThis.__signalRuntimeFixture.native++;throw Error("UNEXPECTED_NATIVE");}',
    'paper-learning.ts':'export async function loadPaperLearning(){return {available:true,asOf:0};}',
    'watched-strategy-catalog.ts':'export function watchedStrategyCatalog(){return [];}',
    'conditional-watch.ts':'export async function runConditionalWatch(deps){globalThis.__signalRuntimeFixture.discovery.push({streams:deps.streams,entries:deps.allowEntries,discovery:deps.discovery});return {assets:0,streams:0};}',
   };
   b.onResolve({filter:/\.ts$/},args=>{const key=args.path.split('/').at(-1)!;return args.importer.endsWith(`/${name}/index.ts`)&&stubs[key]?{path:key,namespace:'runtime-stubs'}:undefined;});
   b.onLoad({filter:/.*/,namespace:'runtime-stubs'},args=>({contents:stubs[args.path],loader:'js'}));
  }}]});await import(`../../${outfile}`);
  return {state,call:async(body:any={})=>{const response=await handler(new Request('https://fixture.supabase.co/'+name,{method:'POST',headers:{Authorization:'Bearer fixture-service','Content-Type':'application/json'},body:JSON.stringify(body)}));return {status:response.status,body:await response.json()};},restore(){g.Deno=previous.Deno;g.fetch=previous.fetch;g.__signalRuntimeFixture=previous.fixture;g.EdgeRuntime=previous.EdgeRuntime;}};
 }catch(error){g.Deno=previous.Deno;g.fetch=previous.fetch;g.__signalRuntimeFixture=previous.fixture;g.EdgeRuntime=previous.EdgeRuntime;throw error;}
}

test('actual scanner endpoint holds OFF/missing/failed settings and AI-only runs exactly one discovery without the full/forward strategy scans',async()=>{
 const f=await edgeFixture('market-scanner');try{
  for(const value of [null,saved({lane:'OFF'})]){f.state.runtime=value;const r=await f.call();assert.equal(r.body.skipped,true);assert.equal(f.state.ai.length,0);assert.equal(f.state.legacy,0);assert.equal(f.state.native,0);}
  f.state.runtimeError={message:'unavailable'};f.state.env.VIP_ARBITRATION_MODE='PUBLISH';assert.equal((await f.call()).status,500);assert.equal(f.state.ai.length,0);
  f.state.runtimeError=null;f.state.runtime=saved();const active=await f.call({market_mode:'all'});assert.equal(active.status,200,JSON.stringify(active.body));assert.equal(active.body.source_mode,'AI_ONLY');assert.equal(f.state.ai.length,1);assert.deepEqual(f.state.ai[0].runtime.markets,['crypto']);assert.equal(f.state.legacy,0);assert.equal(f.state.native,0);assert.deepEqual(f.state.requests,[]);
  assert.equal((await f.call({market_mode:'forex'})).body.reason,'SIGNAL_RUNTIME_MARKETS_PAUSED');assert.equal(f.state.ai.length,1);
  assert.equal((await f.call({debug_forex_fetch:true})).body.reason,'SIGNAL_RUNTIME_FOREX_NOT_SELECTED');assert.deepEqual(f.state.requests,[]);
  const info=await f.call({debug_provider_config:true});assert.equal(info.body.runtime.source_mode,'AI_ONLY');assert.equal(info.body.signal_enable_forex,false);
  f.state.strategyEnabled=true;f.state.paidContext=true;f.state.flow=[];const before=f.state.ai.length;
  assert.equal((await f.call()).status,200);assert.equal(f.state.ai.length,before);assert.deepEqual(f.state.flow,['ranked']);
  f.state.paidContext=false;f.state.flow=[];assert.equal((await f.call()).status,200);
  assert.equal(f.state.ai.length,before+1);assert.deepEqual(f.state.flow,['ranked','ai']);
  assert.equal(f.state.legacy,0);assert.equal(f.state.native,0);assert.deepEqual(f.state.requests,[]);
 }finally{f.restore();}
});

test('actual minute watcher preserves management when master/runtime paused and starts no legacy discovery in AI-only mode',async()=>{
 const f=await edgeFixture('conditional-watch');try{
  f.state.config.is_enabled=false;assert.equal((await f.call()).body.status,'LIFECYCLE_ONLY');assert.equal(f.state.ai.at(-1).runtime.lane,'OFF');assert.deepEqual(f.state.discovery,[]);
  f.state.config.is_enabled=true;f.state.runtimeError={message:'unavailable'};await f.call();assert.equal(f.state.ai.at(-1).runtime.lane,'OFF');assert.deepEqual(f.state.discovery,[]);
  f.state.runtimeError=null;f.state.open=[{symbol:'BTCUSDT',timeframe:'15m',state:{status:'ACTIVE',source:'BINANCE_SPOT_KLINES'}}];await f.call();
  assert.deepEqual(f.state.discovery.at(-1),{streams:[],entries:{crypto:false,forex:false},discovery:{crypto:false,forex:false}});assert.deepEqual(f.state.requests,[]);
 }finally{f.restore();}
});

test('actual hourly wrapper skips isolated Prop work for AI-only and holds before all work if runtime is paused',async()=>{
 const f=await edgeFixture('scheduled-market-scanner');try{
  f.state.runtime=saved({lane:'OFF'});assert.equal((await f.call()).body.reason,'SIGNAL_RUNTIME_PAUSED');assert.deepEqual(f.state.requests,[]);
  f.state.runtime=saved();assert.equal((await f.call()).status,200);assert.deepEqual(f.state.requests,['https://fixture.supabase.co/functions/v1/market-scanner']);
 }finally{f.restore();}
});
