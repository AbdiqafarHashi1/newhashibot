import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir} from 'node:fs/promises';
import {build} from 'esbuild';
import {cell47TelegramCallback} from '../../supabase/functions/_shared/cell47-telegram.ts';
import {sendCell47ManualIntent} from '../../supabase/functions/_shared/cell47-dispatch.ts';

const intentId='674ea64c-8477-42a5-9f5a-12d78b9cbc90';
function telegramFixture(options:{enabled?:boolean;missing?:boolean;error?:boolean;account?:Record<string,unknown>}={}){
 const effects:any[]=[],item={id:intentId,state:'CLAIMED',customer_id:'customer',execution_account_id:'account',profile_revision:1,
  venue_execution:{entry:{symbol:'BTCUSDT',side:1,engine:'C2_DONCHIAN',reference:100,stop:98,quantity:1,risk:.01,takeProfit:103,runner:false}}};
 const account={enabled:true,execution_enabled:true,runtime_control:'START',policy_overrides:{approved_prop_rules:{firm_profile:'BREAKOUT_1STEP_MANUAL',profile_revision:1,account_stage:'PHASE_1'}},...options.account};
 const db={from(table:string){let patch:any;
  const q:any={select:()=>q,eq:()=>q,not:()=>q,update(value:any){patch=value;return q;},
   async maybeSingle(){if(patch){effects.push({kind:'write',table,patch});Object.assign(item,patch);return {data:{id:intentId}};}
    return table==='scanner_config'?{data:options.missing?null:{operator_telegram_enabled:options.enabled??true},error:options.error?{message:'unavailable'}:null}:
     {data:table==='telegram_links'?{telegram_user_id:'44'}:table==='connected_execution_accounts'?account:item};},
   single:()=>q.maybeSingle(),then(resolve:any){return q.maybeSingle().then(resolve);}};return q;},
  async rpc(name:string,args:any){effects.push({kind:'rpc',name,args});return {data:true};}};
 const request:typeof fetch=async(url,init)=>{effects.push({kind:'telegram',url:String(url),body:JSON.parse(String(init?.body))});return Response.json({ok:true,result:{message_id:9}});};
 return {db,effects,request,item};
}
const callback=(action:'p'|'c')=>({callback_query:{data:`c47:${action}:${intentId}`,from:{id:44},id:'callback',message:{chat:{id:44,type:'private'}}}});

test('paused, missing, and unavailable Telegram controls stop manual entry before claiming or sending',async()=>{
 for(const options of [{enabled:false},{missing:true},{error:true}]){
  const f=telegramFixture(options);
  await assert.rejects(sendCell47ManualIntent(f.db,'fixture-token',intentId,f.request),/CELL47_TELEGRAM_PAUSED/);
  assert.deepEqual(f.effects,[]);assert.equal(f.item.state,'CLAIMED');
 }
});
test('manual entry cannot dispatch to paused, disabled, or execution-disabled accounts',async()=>{
 for(const account of [{runtime_control:'PAUSE_NEW_ENTRIES'},{runtime_control:'STOP_NEW_ENTRIES'},{runtime_control:'EMERGENCY_STOP'},{enabled:false},{execution_enabled:false}]){
  const f=telegramFixture({account});
  await assert.rejects(sendCell47ManualIntent(f.db,'fixture-token',intentId,f.request),/CELL47_ACCOUNT_ENTRIES_PAUSED/);
  assert.deepEqual(f.effects,[]);assert.equal(f.item.state,'CLAIMED');
 }
});
test('explicitly enabled START and RESUME accounts retain the claimed-send-receipt sequence',async()=>{
 for(const runtime_control of ['START','RESUME']){
  const f=telegramFixture({account:{runtime_control}});
  assert.deepEqual(await sendCell47ManualIntent(f.db,'fixture-token',intentId,f.request),{success:true});
  assert.deepEqual(f.effects.map(e=>e.kind),['write','telegram','write']);
  assert.equal(f.effects[0].patch.state,'UNCERTAIN');assert.equal(f.effects[1].body.chat_id,'44');assert.equal(f.item.state,'DISPATCHED');
 }
});
test('paused callbacks cannot confirm a new placement or send Telegram, but preserve scoped close evidence',async()=>{
 for(const options of [{enabled:false},{missing:true},{error:true}]){
  const f=telegramFixture(options);
  assert.equal(await cell47TelegramCallback(f.db,'fixture-token',callback('p'),f.request),true);
  assert.deepEqual(f.effects,[]);
  assert.equal(await cell47TelegramCallback(f.db,'fixture-token',callback('c'),f.request),true);
  assert.deepEqual(f.effects,[{kind:'rpc',name:'confirm_cell47_manual_intent',args:{p_intent:intentId,p_user:'44',p_action:'closed'}}]);
 }
});
test('enabled callback retains private-chat validation and its normal acknowledgement',async()=>{
 const f=telegramFixture(),wrong=callback('c');wrong.callback_query.message.chat.id=99;
 assert.equal(await cell47TelegramCallback(f.db,'fixture-token',wrong,f.request),true);assert.deepEqual(f.effects,[]);
 assert.equal(await cell47TelegramCallback(f.db,'fixture-token',callback('p'),f.request),true);
 assert.deepEqual(f.effects.map(e=>e.kind),['rpc','telegram']);assert.equal(f.effects[0].args.p_action,'placed');
 assert.match(f.effects[1].url,/answerCallbackQuery$/);
});

async function edgeFixture(name:'conditional-watch'|'scheduled-market-scanner'|'telegram-orchestrator'|'commerce-checkout'){
 const g=globalThis as any,previous={Deno:g.Deno,fixture:g.__pausedEdgeFixture,fetch:g.fetch,EdgeRuntime:g.EdgeRuntime};
 const state:any={runtime:{revision:1,lane:'PUBLISH',source_mode:'AI_PLUS_APPROVED',markets:['crypto','forex'],crypto_symbol_budget:15},aiRuntimes:[],config:{is_enabled:false,schedule_enabled:false,scan_crypto_enabled:true,scan_forex_enabled:true,signal_enable_crypto:true,signal_enable_forex:true},configError:null,reads:[],writes:[],ai:0,discovery:[],requests:[],waits:[],env:{},contentAllowed:false,policies:[],generated:0,persisted:0,commerceConfig:null,rpcs:[]};
 const db={auth:{getUser:async()=>({data:{user:{id:'fixture-customer',email_confirmed_at:'2026-12-16T00:00:00Z'}}})},from(table:string){state.reads.push(table);let write=false;
  const q:any={select:()=>q,eq:()=>q,in:()=>q,gte:()=>q,order:()=>q,limit:()=>q,
   insert:()=>{write=true;state.writes.push({table,action:'insert'});return q;},update:()=>{write=true;state.writes.push({table,action:'update'});return q;},
   async single(){return {data:table==='hashibot_profiles'?{id:'fixture-customer'}:table==='scanner_config'?state.config:table==='scanner_runs'?{id:'run'}:table==='commerce_provider_configuration'?state.commerceConfig:null,error:table==='scanner_config'?state.configError:null};},
   maybeSingle:()=>q.single(),then(resolve:any){return Promise.resolve({data:write?null:[],error:null}).then(resolve);}};return q;},
  async rpc(name:string,args:any){state.rpcs.push(name);if(name==='load_hashibot_signal_runtime_settings')return{data:state.runtime,error:null};if(name==='load_commerce_provider_configuration')return {data:null};if(name==='market_sales_readiness')return {data:null,error:{message:'fixture readiness blocked'}};
   assert.equal(name,'check_telegram_content_policy');state.policies.push(args);return {data:{allowed:state.contentAllowed,reason:state.contentAllowed?undefined:'TELEGRAM_CHANNEL_PAUSED'}};}};
 state.db=db;g.__pausedEdgeFixture=state;let handler:(req:Request)=>Promise<Response>;
 g.Deno={env:{get:(key:string)=>({SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_ANON_KEY:'fixture-anon',SUPABASE_SERVICE_ROLE_KEY:'fixture-service',BYBIT_PROP_WAKE_URL:'https://fixture-worker.example/internal/crypto-prop/tick',BYBIT_PROP_WAKE_SECRET:'fixture-secret-longer-than-24-characters',...state.env}[key])},serve:(fn:any)=>{handler=fn;}};
 g.EdgeRuntime={waitUntil:(p:Promise<unknown>)=>state.waits.push(p)};
 g.fetch=async(url:unknown)=>{state.requests.push(String(url));return Response.json({success:true});};
 try{
  const outfile=`.tmp/paused-edge-http/${name}.mjs`;await mkdir('.tmp/paused-edge-http',{recursive:true});
  await build({entryPoints:[`supabase/functions/${name}/index.ts`],outfile,bundle:true,platform:'node',format:'esm',logLevel:'silent',plugins:[{name:'offline-fixture',setup(b){
   b.onResolve({filter:/^(npm:|jsr:)/},args=>({path:args.path,namespace:'package-fixture'}));
   b.onLoad({filter:/.*/,namespace:'package-fixture'},args=>({contents:args.path.startsWith('npm:')?'export const createClient=()=>globalThis.__pausedEdgeFixture.db;':'',loader:'js'}));
   // Keep the actual endpoint, auth and pause order. Only expensive downstream
   // watch/strategy work is replaced with an observable in-memory continuation.
   const stubs:Record<string,string>={
    'ai-opportunity-runtime.ts':"export async function watchAiOpportunities(db,options){globalThis.__pausedEdgeFixture.ai++;globalThis.__pausedEdgeFixture.aiRuntimes.push(options.runtime);return {status:'WATCHED'};}",
    'paper-learning.ts':"export async function loadPaperLearning(){return {available:true,asOf:0};}",
    'watched-strategy-catalog.ts':"export function watchedStrategyCatalog(){return [];}",
    'conditional-watch.ts':"export async function runConditionalWatch(deps){globalThis.__pausedEdgeFixture.discovery.push(deps.discovery);return {assets:0,streams:0};}",
   };
   b.onResolve({filter:/\.ts$/},args=>{const key=args.path.split('/').at(-1)!;return args.importer.endsWith('/conditional-watch/index.ts')&&stubs[key]?{path:key,namespace:'watch-fixture'}:undefined;});
   b.onLoad({filter:/.*/,namespace:'watch-fixture'},args=>({contents:stubs[args.path],loader:'js'}));
   b.onResolve({filter:/intelligence-engine\.ts$/},args=>args.importer.endsWith('/telegram-orchestrator/index.ts')?{path:args.path,namespace:'generation-fixture'}:undefined);
   b.onLoad({filter:/.*/,namespace:'generation-fixture'},()=>({contents:"export async function generateIntelligence(){globalThis.__pausedEdgeFixture.generated++;return {status:'partial',event_id:'fixture',summary:''};} export async function storeIntelligenceEvent(){globalThis.__pausedEdgeFixture.persisted++;}",loader:'js'}));
  }}]});
  await import(`../../${outfile}`);
  return {state,async call(body:Record<string,unknown>={}){return handler!(new Request(`https://fixture.supabase.co/functions/v1/${name}`,{method:'POST',headers:{Authorization:'Bearer fixture-service','Content-Type':'application/json','x-idempotency-key':'fixture-checkout'},body:JSON.stringify(body)}));},restore(){Object.assign(g,{Deno:previous.Deno,__pausedEdgeFixture:previous.fixture,fetch:previous.fetch,EdgeRuntime:previous.EdgeRuntime});}};
 }catch(error){Object.assign(g,{Deno:previous.Deno,__pausedEdgeFixture:previous.fixture,fetch:previous.fetch,EdgeRuntime:previous.EdgeRuntime});throw error;}
}

test('conditional endpoint keeps existing lifecycle observation under master/runtime pause but never starts new discovery',async()=>{
 const f=await edgeFixture('conditional-watch');try{
  for(const [config,error] of [[null,null],[{...f.state.config,is_enabled:true},{message:'read failed'}]]){
   f.state.config=config;f.state.configError=error;f.state.reads=[];
   const response=await f.call();assert.equal(response.status,500);
   assert.deepEqual(f.state.reads,['scanner_config']);assert.equal(f.state.ai,0);assert.deepEqual(f.state.discovery,[]);assert.deepEqual(f.state.requests,[]);
  }
  f.state.configError=null;f.state.config={is_enabled:false,scan_crypto_enabled:true,scan_forex_enabled:true,signal_enable_forex:true};
  assert.equal((await f.call()).status,200);assert.equal(f.state.ai,1);assert.equal(f.state.aiRuntimes.at(-1).lane,'OFF');assert.deepEqual(f.state.discovery,[]);
  f.state.config={is_enabled:true,scan_crypto_enabled:false,scan_forex_enabled:true,signal_enable_forex:true};
  assert.equal((await f.call()).status,200);assert.deepEqual(f.state.discovery.at(-1),{crypto:false,forex:true});
  f.state.config.scan_crypto_enabled=true;f.state.config.signal_enable_forex=false;
  assert.equal((await f.call()).status,200);assert.deepEqual(f.state.discovery.at(-1),{crypto:true,forex:false});
  f.state.runtime.lane='OFF';const before=f.state.discovery.length;
  assert.equal((await f.call()).status,200);assert.equal(f.state.aiRuntimes.at(-1).lane,'OFF');assert.equal(f.state.discovery.length,before);
  assert.equal(f.state.ai,4);assert.deepEqual(f.state.requests,[]);
 }finally{f.restore();}
});
test('scheduled endpoint cannot wake isolated Prop or scanner until both master and schedule are enabled',async()=>{
 const f=await edgeFixture('scheduled-market-scanner');try{
  for(const [config,error] of [[{is_enabled:false,schedule_enabled:true},null],[{is_enabled:true,schedule_enabled:false},null],[null,null],[{is_enabled:true,schedule_enabled:true},{message:'read failed'}]]){
   f.state.config=config;f.state.configError=error;const body=await (await f.call()).json();assert.equal(body.skipped,true);
   assert.deepEqual(f.state.requests,[]);assert.deepEqual(f.state.waits,[]);
   assert.deepEqual(f.state.writes.filter((w:any)=>w.table==='scanner_runs'),[]);
  }
  f.state.configError=null;f.state.config={is_enabled:true,schedule_enabled:true};await f.call();await Promise.all(f.state.waits);
  assert.deepEqual(f.state.requests,['https://fixture-worker.example/internal/crypto-prop/tick','https://fixture.supabase.co/functions/v1/market-scanner']);
  assert.equal(f.state.writes.filter((w:any)=>w.table==='scanner_runs'&&w.action==='insert').length,1);
 }finally{f.restore();}
});
test('legacy Telegram content requests respect the same policy pause before market or AI generation',async()=>{
 const f=await edgeFixture('telegram-orchestrator');try{
  const paused=await (await f.call()).json();assert.equal(paused.state,'SUPPRESSED');
  assert.equal(f.state.generated,0);assert.equal(f.state.persisted,0);assert.deepEqual(f.state.requests,[]);
  // Routine briefs remain off even when a channel permits other content.
  const news={kind:'news_digest'};
  assert.equal((await (await f.call(news)).json()).state,'SUPPRESSED');
  assert.ok(f.state.policies.some((p:any)=>p.p_audience==='VIP_CRYPTO'&&p.p_category==='news'));
  f.state.contentAllowed=true;
  assert.equal((await (await f.call({kind:'morning_brief'})).json()).state,'SUPPRESSED');
  assert.equal(f.state.generated,0);assert.equal(f.state.persisted,0);
  const resumed=await f.call(news);assert.equal(resumed.status,202);
  assert.equal(f.state.generated,1);assert.equal(f.state.persisted,1);assert.deepEqual(f.state.requests,[]);
 }finally{f.restore();}
});
test('legacy sales environment flags cannot activate any provider without current enabled product verification',async()=>{
 const f=await edgeFixture('commerce-checkout');try{
  f.state.env={RELEASE1_SALES_ENABLED:'true',RELEASE2_COMMERCE_ENABLED:'true'};
  for(const provider of ['WHOP','MPESA','PAYPAL'])for(const product_code of ['VIP_SIGNALS','FOUNDING_AUTO_EXECUTION']){
   for(const configuration of [null,{enabled:false,revision:1,verified_revision:1,verified_products:[product_code]},
    {enabled:true,revision:2,verified_revision:1,verified_products:[product_code]},
    {enabled:true,revision:2,verified_revision:2,verified_products:[]}]){
    f.state.commerceConfig=configuration;f.state.reads=[];
    const response=await f.call({provider,product_code,currency:provider==='MPESA'?'KES':'USD',term_days:30});
    assert.equal(response.status,409);assert.deepEqual(await response.json(),{state:'BLOCKED',reason:product_code==='VIP_SIGNALS'?'RELEASE1_SALES_PAUSED':'RELEASE2_NOT_AVAILABLE'});
    assert.deepEqual(f.state.reads,['hashibot_profiles','commerce_provider_configuration']);assert.deepEqual(f.state.rpcs,[]);assert.deepEqual(f.state.requests,[]);
   }
  }
  f.state.commerceConfig={enabled:true,revision:2,verified_revision:2,verified_products:['VIP_SIGNALS']};
  const resumed=await f.call({provider:'WHOP',product_code:'VIP_SIGNALS',currency:'USD'});
  assert.equal(resumed.status,503);assert.equal((await resumed.json()).reason,'SERVICE_READINESS_UNAVAILABLE');
  assert.equal(f.state.rpcs.at(-1),'market_sales_readiness');assert.deepEqual(f.state.requests,[]);
 }finally{f.restore();}
});
