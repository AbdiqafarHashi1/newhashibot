import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SIGNAL_PILOT_JOBS,signalDiscoveryCadence,signalServiceJobs,signalDiscoveryScheduled,signalSetupBlockers,startPreparedSignalMode,pauseSignalMode,runSignalSetupCheck,type SignalSetupApi,type SignalSetupSnapshot} from '../../src/lib/signalSetupFlow.ts';

const now=Date.parse('2026-12-16T12:00:00Z');
const iso=(days:number)=>new Date(now+days*86_400_000).toISOString();
const clone=<T>(value:T):T=>structuredClone(value);
function fixture():SignalSetupSnapshot {
 return {state:'OK',observed_at:iso(0),unavailable:[],
  connections:['OPENAI','TELEGRAM'].map(service=>({service:service as 'OPENAI'|'TELEGRAM',source:'VAULT',state:'AUTH_VERIFIED',revision:2,configured:true,verified_at:iso(0),identity:{},last_error:null,fields:{}})),
  runtime:{lane:'OFF',source_mode:'AI_ONLY',markets:['crypto'],crypto_symbol_budget:5,revision:1,source:'SAVED',explicit_budget:true},
  scanner:{is_enabled:false,schedule_enabled:false,scan_crypto_enabled:false,scan_forex_enabled:false,signal_enable_forex:false,scan_interval_minutes:5,updated_at:iso(0)},budget_confirmed:true,hourly_bounded:true,
  budget:{enabled:true,daily_cost_cap_microusd:500000,period_cost_cap_microusd:5000000,daily_token_cap:100000,period_token_cap:1000000,credit_period_start:iso(-1),credit_period_end:iso(9)},
  program:{mode:'OFF',version:3,min_interval_seconds:3600,daily_generation_limit:24,max_symbols_per_pass:5,max_plans_per_run:1,max_output_tokens:2000,enabled_markets:['crypto'],valid_until:null},
  model:{provider:'openai',model:'routine-test',analysis_model:'analysis-test',enabled:false,paused_at:iso(-1),monthly_budget_units:40000000,languages:['en'],permitted_tasks:['MARKET_CONTEXT'],content_mix:{MARKET_CONTEXT:1},timeout_ms:25000},
  model_prices:['routine-test','analysis-test'].map(model=>({provider:'openai',model,enabled:true,valid_until:iso(28),input_microusd_per_token:2,output_microusd_per_token:10,cached_input_microusd_per_token:.1,cache_write_microusd_per_token:5,reasoning_effort:'low',source_url:'https://developers.openai.com/api/docs/pricing'})),
  rooms:[{audience:'VIP_CRYPTO',chat_id:'-100123',enabled:false,bot_permission_verified_at:iso(0)},{audience:'VIP_FOREX_GOLD',chat_id:'-100456',enabled:false,bot_permission_verified_at:null}],
  content:['VIP_CRYPTO','VIP_FOREX_GOLD','FREE','ADMIN'].map(audience=>({audience,enabled:false,content:{new_signals:true,conditional_setups:false,outcomes:true,education:false},tp1_image_daily_cap:2,version:1})),
  schedules:SIGNAL_PILOT_JOBS.map(job=>({name:job.name,active:false,actual_schedule:job.cadence})),minimum_jobs:SIGNAL_PILOT_JOBS.map(job=>job.name),optional_jobs:{},generation:[],runs:[],delivery:[],outcomes:[],feed:[]};
}
type Call={name:string;body:Record<string,unknown>};
function harness(snapshot=fixture()) {
 const calls:Call[]=[];
 let readinessCount=0,overviewCount=0;
 const state={snapshot,failedVerification:'',blockedReadiness:'',failedJob:'',scannerConflict:false,finalReadback:false,manualResult:{success:true,run_id:'real-run',vip_batch:{arbitration:{discovery:{status:'NO_OPPORTUNITY'}}}} as unknown,watcherResult:{success:true,ai:{status:'OK'}} as unknown};
 const api:SignalSetupApi={
  async phase(name,body={}){
   calls.push({name,body:clone(body)});
   if(name==='SIGNAL_SETUP_OVERVIEW'){overviewCount++;return clone(snapshot);}
   if(name==='AI_OPPORTUNITY_OVERVIEW')return {program:{...snapshot.program,frames:['5m','15m'],scalp_enabled:true,intraday_enabled:true,timeout_ms:25000,free_sample_every:5},profile_ready:true,roster:[{market:'crypto',symbol:'BTCUSDT',source_symbol:'BTCUSDT',enabled:true},{market:'forex',symbol:'XAUUSD',source_symbol:'XAU_USD',enabled:true}]};
   if(name==='VERIFY_SIGNAL_CONNECTION')return {state:body.service===state.failedVerification?'CHECK_FAILED':'AUTH_VERIFIED'};
   if(name==='SAVE_CONFIG'){Object.assign(snapshot.model!,body,{paused_at:body.resume_paused_role?null:snapshot.model!.paused_at});return {state:'SAVED'};}
   if(name==='SAVE_TELEGRAM_CONTENT_POLICY'){const row=snapshot.content!.find(row=>row.audience===body.audience)!;assert.equal(body.expected_version,row.version);Object.assign(row,body,{version:row.version+1});return {state:'SAVED'};}
   if(name==='SAVE_CHANNEL'){const row=snapshot.rooms!.find(row=>row.audience===body.audience)!;assert.equal(body.expected_chat_id,row.chat_id);Object.assign(row,{enabled:body.enabled});return {state:'SAVED_VERIFY_REQUIRED'};}
   if(name==='SAVE_AI_OPPORTUNITY_PROGRAM'){assert.equal(body.expected_version,snapshot.program!.version);Object.assign(snapshot.program!,body.program,{version:snapshot.program!.version+1});return {state:'SAVED'};}
   if(name==='SAVE_SIGNAL_RUNTIME_SETTINGS'){assert.equal(body.expected_revision,snapshot.runtime!.revision);Object.assign(snapshot.runtime!,body.settings,{revision:snapshot.runtime!.revision+1});return {state:'SAVED'};}
   if(name==='SIGNAL_MODE_READINESS'){
    readinessCount++;
    const checks=[{key:'ai.source.program',ready:snapshot.program!.mode==='PUBLISH',reason:'Source approval required'},
     {key:'phase_o.CONTENT_PROOF',ready:snapshot.model!.enabled&&!snapshot.model!.paused_at,reason:'Analysis role is paused'},
     {key:'channel.VIP_CRYPTO',ready:snapshot.rooms![0].enabled,reason:'Channel is paused'},
     ...['scanner_config.schedule_enabled','scanner_config.markets','schedule.scanner','schedule.watch','schedule.reporting'].map(key=>({key,ready:readinessCount>1,reason:'Pending switch'}))];
    if(state.blockedReadiness)checks.push({key:'VIP_FX_CALENDAR_URL',ready:false,reason:state.blockedReadiness});
    return {state:'OK',data:{checks,scannerOnlyConfigurationReady:!state.finalReadback&&readinessCount>1,finalSwitch:{enabled:snapshot.scanner!.is_enabled}}};
   }
   throw Error('Unexpected action '+name);
  },
  async invoke(name,body){
   calls.push({name,body:clone(body)});
   if(name==='admin-scheduler-action'){
    if(body.name===state.failedJob)throw Error('Schedule update unavailable');
    const job=snapshot.schedules!.find(row=>row.name===body.name);assert(job);job.active=body.enabled===true;
    return {success:true,jobs:clone(snapshot.schedules)};
   }
   if(name==='market-scanner')return clone(state.manualResult);
   if(name==='conditional-watch')return clone(state.watcherResult);
   if(name==='canonical-reporting-worker')return {success:true};
   throw Error('Unexpected function '+name);
  },
  async saveScanner(expected,next){
   calls.push({name:'scanner',body:clone(next)});
   if(state.scannerConflict)throw Error('Scanner changed in another session');
   assert.equal(expected.updated_at,snapshot.scanner!.updated_at);
   Object.assign(snapshot.scanner!,next,{updated_at:new Date(now+calls.length).toISOString()});
   return clone(snapshot.scanner!);
  },
 };
 return {api,state,calls,get overviewCount(){return overviewCount}};
}
const mutations=(calls:Call[])=>calls.filter(call=>call.name.startsWith('SAVE_')||call.name==='scanner'||call.name==='admin-scheduler-action');

test('explicit Start verifies keys, preserves choices, starts tracking and delivery first, then checks the saved service',async()=>{
 const h=harness(),before=clone(h.state.snapshot),messages:string[]=[];
 assert.deepEqual(signalSetupBlockers(before,now),[]);
 const started=await startPreparedSignalMode(h.api,message=>messages.push(message),now);
 assert.equal(started.scanner!.is_enabled,true);assert.equal(started.runtime!.lane,'PUBLISH');assert.equal(h.overviewCount,2);
 const order=h.calls.map(call=>call.name==='admin-scheduler-action'?String(call.body.name):call.name);
 assert(order.indexOf('VERIFY_SIGNAL_CONNECTION')<order.indexOf('SAVE_CONFIG'));
 assert(order.indexOf(SIGNAL_PILOT_JOBS[0].name)<order.indexOf(SIGNAL_PILOT_JOBS[1].name));
 assert(order.indexOf(SIGNAL_PILOT_JOBS[1].name)<order.indexOf('scanner'));
 assert(order.indexOf('scanner')<order.indexOf(SIGNAL_PILOT_JOBS[2].name));
 assert.deepEqual(started.content!.find(row=>row.audience==='VIP_CRYPTO')!.content,before.content![0].content);
 assert.deepEqual(started.content!.slice(1),before.content!.slice(1));assert.deepEqual(started.rooms!.slice(1),before.rooms!.slice(1));
 assert.equal(started.model!.paused_at,null);assert.equal(started.program!.valid_until,iso(9));
 assert.equal(started.scanner!.scan_forex_enabled,false);assert.equal(started.scanner!.signal_enable_forex,false);
 assert.equal(h.calls.filter(call=>call.name==='admin-scheduler-action').length,3);
 assert(!h.calls.some(call=>['market-scanner','conditional-watch','canonical-reporting-worker'].includes(call.name)));
 assert(messages.length>=3);
});

test('unknown allowance dates, missing credential and stale prices block before any mutation',async()=>{
 for(const alter of [(s:SignalSetupSnapshot)=>{s.budget!.credit_period_end='not-a-date'},(s:SignalSetupSnapshot)=>{s.connections[0].configured=false},(s:SignalSetupSnapshot)=>{s.model_prices![0].valid_until=iso(-1)}]){
  const h=harness();alter(h.state.snapshot);
  await assert.rejects(startPreparedSignalMode(h.api,undefined,now));assert.deepEqual(mutations(h.calls),[]);
 }
});

test('Start rechecks authentication; stale visual proof never enables content or schedules',async()=>{
 const h=harness();h.state.failedVerification='TELEGRAM';
 await assert.rejects(startPreparedSignalMode(h.api,undefined,now),/Telegram authentication did not pass/);
 assert.deepEqual(mutations(h.calls),[]);
});

test('a required final prerequisite stops before any schedule or scanner is enabled',async()=>{
 const h=harness();h.state.blockedReadiness='Connect the owner Forex feed';
 await assert.rejects(startPreparedSignalMode(h.api,undefined,now),/Connect the owner Forex feed/);
 assert(!h.calls.some(call=>call.name==='scanner'||call.name==='admin-scheduler-action'));
 assert.equal(h.state.snapshot.scanner!.is_enabled,false);
});

test('delivery schedule failure never enables discovery and does not retry an uncertain write',async()=>{
 const h=harness();h.state.failedJob=SIGNAL_PILOT_JOBS[1].name;
 await assert.rejects(startPreparedSignalMode(h.api,undefined,now),/Schedule update unavailable/);
 assert.equal(h.calls.filter(call=>call.body.name===SIGNAL_PILOT_JOBS[1].name).length,1);
 assert(!h.calls.some(call=>call.name==='scanner'||call.body.name===SIGNAL_PILOT_JOBS[2].name));
});

test('concurrent scanner changes stop before discovery job activation',async()=>{
 const h=harness();h.state.scannerConflict=true;
 await assert.rejects(startPreparedSignalMode(h.api,undefined,now),/Scanner changed/);
 assert(!h.calls.some(call=>call.body.name===SIGNAL_PILOT_JOBS[2].name));
});

test('an incomplete final readback cannot report a successful start',async()=>{
 const h=harness();h.state.finalReadback=true;
 await assert.rejects(startPreparedSignalMode(h.api,undefined,now),/final readback did not confirm/);
 assert.equal(h.state.snapshot.scanner!.is_enabled,true);
 assert.equal(h.calls.filter(call=>call.body.name===SIGNAL_PILOT_JOBS[2].name).length,1);
});

test('Pause confirms admissions and runtime are off while retaining lifecycle and delivery jobs',async()=>{
 const h=harness();await startPreparedSignalMode(h.api,undefined,now);h.calls.length=0;
 assert.match(await pauseSignalMode(h.api),/Existing plan tracking/);
 assert.equal(h.state.snapshot.runtime!.lane,'OFF');assert.equal(h.state.snapshot.scanner!.is_enabled,false);
 assert(h.state.snapshot.schedules!.slice(0,2).every(job=>job.active));assert.equal(h.state.snapshot.schedules![2].active,false);
 assert.deepEqual(mutations(h.calls).map(call=>call.name),['scanner','admin-scheduler-action','SAVE_SIGNAL_RUNTIME_SETTINGS']);
});

test('manual analysis distinguishes no opportunity, held and unconfirmed responses',async()=>{
 const h=harness();assert.match(await runSignalSetupCheck(h.api,'analysis'),/no qualified opportunity/);
 assert.deepEqual(h.calls[0],{name:'market-scanner',body:{run_type:'manual',source:'signal_setup_manual'}});
 h.state.manualResult={success:true,vip_batch:{arbitration:{discovery:{status:'HELD',reason:'Allowance expired'}}}};
 await assert.rejects(runSignalSetupCheck(h.api,'analysis'),/Allowance expired/);
 h.state.manualResult={};await assert.rejects(runSignalSetupCheck(h.api,'analysis'),/not confirmed/);
});

test('follow-up checks stop at a held watcher; success only claims the queue was checked',async()=>{
 const h=harness();h.state.watcherResult={success:true,ai:{status:'HELD',reason:'Feed unavailable'}};
 await assert.rejects(runSignalSetupCheck(h.api,'followups'),/Feed unavailable/);assert.equal(h.calls.length,1);
 h.state.watcherResult={success:true,ai:{status:'OK'}};
 assert.match(await runSignalSetupCheck(h.api,'followups'),/queue were checked/);
 assert.equal(h.calls.at(-1)!.name,'canonical-reporting-worker');
});


test('Start respects each supported saved cadence and its request bound',async()=>{
 for(const minutes of [15,30,60]){
  const snapshot=fixture();Object.assign(snapshot.program!,{min_interval_seconds:minutes*60,daily_generation_limit:1440/minutes,source_use:{kind:'COMMERCIAL'}});
  snapshot.schedules=signalServiceJobs(snapshot.program).map(job=>({name:job.name,actual_schedule:job.cadence,active:false}));
  const h=harness(snapshot);assert.deepEqual(signalSetupBlockers(snapshot,now),[]);
  const current=await startPreparedSignalMode(h.api,undefined,now);
  assert.equal(current.scanner!.scan_interval_minutes,5);
  const saved=h.calls.find(call=>call.name==='SAVE_AI_OPPORTUNITY_PROGRAM')!.body.program as Record<string,unknown>;
  assert.deepEqual(saved.source_use,{kind:'COMMERCIAL'});assert.equal(saved.min_interval_seconds,minutes*60);assert.equal(saved.daily_generation_limit,1440/minutes);
  assert(current.schedules!.every(job=>job.active));
  assert.equal(current.schedules!.find(job=>job.name===SIGNAL_PILOT_JOBS[2].name)!.actual_schedule,'*/5 * * * *');
 }
});

test('cadence mismatch, excessive daily count and private source block before startup mutations',async()=>{
 const scenarios=[
  (s:SignalSetupSnapshot)=>{s.schedules!.find(job=>job.name===SIGNAL_PILOT_JOBS[2].name)!.actual_schedule='*/30 * * * *';},
  (s:SignalSetupSnapshot)=>{s.program!.daily_generation_limit=25;},
  (s:SignalSetupSnapshot)=>{s.program!.source_use={kind:'PRIVATE_OWNER_DEMO',scopeId:'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa'};},
 ];
 for(const alter of scenarios){const h=harness();alter(h.state.snapshot);await assert.rejects(startPreparedSignalMode(h.api,undefined,now));assert.deepEqual(mutations(h.calls),[]);}
 const unknown=fixture().program;unknown!.min_interval_seconds=1200;assert.equal(signalDiscoveryCadence(unknown),null);
});

test('active schedules cannot make a paused, expired or private source available for review',async()=>{
 const h=harness();assert.equal(signalDiscoveryScheduled(h.state.snapshot,now),false);
 assert.deepEqual(signalSetupBlockers(h.state.snapshot,now),[],'a paused pre-Start draft remains startable');
 const active=await startPreparedSignalMode(h.api,undefined,now);assert.equal(signalDiscoveryScheduled(active,now),true);
 for(const alter of [
  (s:SignalSetupSnapshot)=>{s.program!.mode='OFF';},
  (s:SignalSetupSnapshot)=>{s.program!.mode='SHADOW';},
  (s:SignalSetupSnapshot)=>{s.program!.valid_until=iso(-1);},
  (s:SignalSetupSnapshot)=>{s.program!.source_use={kind:'PRIVATE_OWNER_DEMO',scopeId:'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa'};},
  (s:SignalSetupSnapshot)=>{s.model!.enabled=false;},
  (s:SignalSetupSnapshot)=>{s.model!.paused_at=iso(0);},
 ]){const state=clone(active);alter(state);assert.equal(signalDiscoveryScheduled(state,now),false);}
});
