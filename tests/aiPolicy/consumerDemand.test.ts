import {resolveSignalRuntimeSettings} from '../../supabase/functions/_shared/signal-runtime-settings.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseAiConsumerDemand} from '../../supabase/functions/_shared/ai-consumer-demand.ts';
import {aiOpportunityCandidates,discoverAiOpportunities} from '../../supabase/functions/_shared/ai-opportunity-runtime.ts';
import {opportunityPolicy,opportunityResponse,SOURCE_AT} from './aiOpportunity.fixtures.ts';
import {generateAiOpportunities} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {AI_DEFAULT_CONSUMER_CATALOG as catalog,AI_CONSUMER_PROFILES} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
import {createAiOpportunityFeed} from '../../supabase/functions/_shared/ai-opportunity-feed.ts';
import {AI_CORE_CRYPTO_SYMBOLS,AI_FOCUSED_FOREX_SYMBOLS} from '../../supabase/functions/_shared/ai-opportunity-universe.ts';
import {AI_CONTEXT_FRAME_MS,type AiContextFrame} from '../../supabase/functions/_shared/ai-opportunity-multiframe.ts';

const policy=opportunityPolicy(),now=SOURCE_AT+10000;
const roster=[{market:'crypto' as const,symbol:'BTCUSDT',source_symbol:'BTCUSDT',enabled:true,position:0},{market:'crypto' as const,symbol:'ETHUSDT',source_symbol:'ETHUSDT',enabled:true,position:1}];
const demand=()=>({revision:1,shadow:false,scopes:[{profileId:'EVALUATION_CRYPTO',symbols:['BTCUSDT'],consumerCount:1,audienceCount:0,accountCount:1}]});

test('account demand restricts research to its assets and compatible frames',()=>{
 const current=parseAiConsumerDemand(demand(),policy,roster,catalog);
 for(let i=0;i<10;i++){
  const selected=aiOpportunityCandidates(policy,roster,now+i*60000,current.scopes,catalog);
  assert.equal(selected.length,1);assert.equal(selected[0].row.symbol,'BTCUSDT');assert(['15m','1h'].includes(selected[0].frame));
 }
 assert.deepEqual(aiOpportunityCandidates({...policy,frames:['5m']},roster,now,current.scopes,catalog),[]);
});

test('unknown, cross-market, unconfigured, duplicate or stale profile demand cannot become all-consumer scope',()=>{
 for(const alter of [
  (d:any)=>{d.revision=2;},(d:any)=>{d.shadow=true;},(d:any)=>{d.scopes[0].profileId='EVALUATION_FOREX';},
  (d:any)=>{d.scopes[0].symbols=['SOLUSDT'];},(d:any)=>{d.scopes[0].consumerCount=0;},
  (d:any)=>{d.scopes.push(structuredClone(d.scopes[0]));},(d:any)=>{d.scopes[0].symbols=['BTCUSDT','BTCUSDT'];},
 ]){const value=demand();alter(value);assert.throws(()=>parseAiConsumerDemand(value,policy,roster,catalog),/AI_CONSUMER_DEMAND/);}
 const shadow=demand();shadow.shadow=true;shadow.scopes[0].consumerCount=0;shadow.scopes[0].accountCount=0;
 assert.equal(parseAiConsumerDemand(shadow,{...policy,mode:'SHADOW'},roster,catalog).shadow,true);
});

test('no enabled consumer and missing profile deployment produce no market fetch or paid request',async()=>{
 for(const broken of [false,true]){
  const calls:string[]=[];
  const db={from(table:string){const q:any={};for(const name of ['select','eq','order','single'])q[name]=()=>q;q.then=(resolve:any)=>Promise.resolve({data:table==='ai_opportunity_program'?policy:roster,error:null}).then(resolve);return q;},
   async rpc(name:string){calls.push(name);if(name==='ai_consumer_profile_catalog')return broken?{data:null,error:{message:'function missing'}}:{data:AI_CONSUMER_PROFILES,error:null};assert.equal(name,'ai_consumer_profile_demand');return {data:{revision:1,shadow:false,scopes:[]},error:null};}};
  const result=await discoverAiOpportunities(db,{now:()=>now,fetcher:async()=>{throw Error('UNEXPECTED_MARKET_FETCH');},generate:async()=>{throw Error('UNEXPECTED_PAID_REQUEST');}});
  assert.equal(result.created,0);assert.equal(result.status,'HELD');
  assert.equal(result.reason,broken?'AI_CONSUMER_PROFILE_CATALOG_UNAVAILABLE':'AI_OPPORTUNITY_NO_ELIGIBLE_CONSUMERS');
  assert.deepEqual(calls,broken?['ai_consumer_profile_catalog']:['ai_consumer_profile_catalog','ai_consumer_profile_demand']);
 }
});

test('a completed empty result is not re-requested and a mixed batch analyzes only fresh candle evidence',async()=>{
 let clock=now,modelCalls=0;const reviewed=new Set<string>(),inputs:any[]=[];
 const program={...policy,enabled_markets:['crypto'] as 'crypto'[],frames:['15m','1h'] as ('15m'|'1h')[],min_interval_seconds:900};
 const fingerprint=(o:any)=>JSON.stringify({id:o.id,identity:o.identity,bars:o.bars});
 const db={
  from(table:string){const q:any={};for(const method of ['select','eq','in','gt','gte','order','limit','single','maybeSingle'])q[method]=()=>q;
   q.then=(resolve:any)=>Promise.resolve({data:table==='ai_opportunity_program'?program:table==='ai_opportunity_roster'?roster:['vip_engine_state','vip_native_signal_state'].includes(table)?null:[],error:null}).then(resolve);return q;},
  async rpc(name:string,args:any){
   if(name==='load_ai_owner_guidance')return {data:{revision:1,active:null},error:null};
   if(name==='ai_consumer_profile_catalog')return {data:AI_CONSUMER_PROFILES,error:null};
   if(name==='ai_consumer_profile_demand')return {data:{revision:1,shadow:false,scopes:[{profileId:'SIGNAL_CRYPTO',symbols:['BTCUSDT','ETHUSDT'],consumerCount:1,audienceCount:1,accountCount:0}]},error:null};
   if(name==='ai_unreviewed_opportunity_observations')return {data:args.p_observations.filter((o:any)=>!reviewed.has(fingerprint(o))).map((o:any)=>o.id),error:null};
   if(name==='begin_ai_opportunity_generation'){
    for(const o of args.p_input.observations){assert(!reviewed.has(fingerprint(o)));reviewed.add(fingerprint(o));}
    inputs.push(args.p_input);return {data:{state:'CLAIMED',run:{id:'run-'+inputs.length,claim_token:'fixture-claim'}},error:null};
   }
   if(name==='finish_ai_opportunity_generation'){assert.equal(args.p_reason,null);assert.deepEqual(args.p_plans,[]);return {data:{state:'NO_OPPORTUNITY',opportunity_ids:[]},error:null};}
   throw Error('UNEXPECTED_RPC:'+name);
  },
 };
 const fetcher:typeof fetch=async url=>{
  const frame=new URL(String(url)).searchParams.get('interval') as AiContextFrame,width=AI_CONTEXT_FRAME_MS[frame],closedAt=Math.floor(clock/width)*width;
  const values=Array.from({length:61},(_,i)=>{const opened=closedAt-(60-i)*width,close=100+i*.01;return [opened,close-.01,close+.5,close-.5,close,100,opened+width-1,10000,20,50,5000,'0'];});
  return new Response(JSON.stringify(values),{status:200});
 };
 const run=()=>discoverAiOpportunities(db,{now:()=>clock,fetcher,generate:async(d,input,p)=>generateAiOpportunities(d,input,p,async()=>{
  modelCalls++;const response=await opportunityResponse(input);response.structured={classification:'NO_OPPORTUNITY',assessment:'The current supplied evidence does not establish a suitable setup.',uncertainty:'Changing market conditions remain uncertain.',plans:[]};response.text=JSON.stringify(response.structured);return response;
 },()=>clock)});
 const first=await run();assert.equal(first.status,'NO_OPPORTUNITY',JSON.stringify(first));assert.equal(modelCalls,1);assert.equal(inputs[0].observations.length,4);
 clock+=20000;const repeated=await run();assert.equal(repeated.reason,'AI_MARKET_EVIDENCE_ALREADY_REVIEWED');assert.equal(modelCalls,1);
 clock=now+1800000;
 // Simulate ETH's new candle already being reviewed in another bounded batch.
 const already=await createAiOpportunityFeed(db,{now:clock,fetcher}).load(roster[1],'15m');assert(already.observation);reviewed.add(fingerprint(already.observation));
 const next=await run();assert.equal(next.status,'NO_OPPORTUNITY');assert.equal(modelCalls,2);assert.equal(inputs[1].observations.length,1);assert.equal(inputs[1].observations[0].frame,'15m');
 assert(inputs[1].coverage.failed.some((reason:string)=>reason.endsWith(':ALREADY_REVIEWED_EVIDENCE')));
});

test('one request covers five core coins, five observed trend candidates and six Forex/Gold instruments with the current catalog',async()=>{
 const crypto=[...AI_CORE_CRYPTO_SYMBOLS,'DOGEUSDT','ADAUSDT','AVAXUSDT','LINKUSDT','DOTUSDT','LTCUSDT','BCHUSDT','TRXUSDT','NEARUSDT','PEPEUSDT'];
 const fullRoster=[...crypto.map((symbol,position)=>({market:'crypto' as const,symbol,source_symbol:symbol,enabled:true,position})),...AI_FOCUSED_FOREX_SYMBOLS.map((symbol,position)=>({market:'forex' as const,symbol,source_symbol:symbol,enabled:true,position:position+15}))];
 const program={...policy,frames:['15m'] as '15m'[],max_symbols_per_pass:16,min_interval_seconds:900,daily_generation_limit:96};
 const profiles=AI_CONSUMER_PROFILES.map(p=>({...p,revision:2})),scopes=[{profileId:'SIGNAL_CRYPTO',symbols:crypto,consumerCount:1,audienceCount:1,accountCount:0},{profileId:'SIGNAL_FOREX',symbols:[...AI_FOCUSED_FOREX_SYMBOLS],consumerCount:1,audienceCount:1,accountCount:0}];
 const inputs:any[]=[],queried:string[]=[];let modelCalls=0;
 const db={from(table:string){const q:any={};for(const name of ['select','eq','in','gt','gte','order','limit','single','maybeSingle'])q[name]=()=>q;q.then=(resolve:any)=>Promise.resolve({data:table==='ai_opportunity_program'?program:table==='ai_opportunity_roster'?fullRoster:['vip_engine_state','vip_native_signal_state'].includes(table)?null:[],error:null}).then(resolve);return q;},
  async rpc(name:string,args:any){
   if(name==='load_ai_owner_guidance')return {data:{revision:1,active:null},error:null};
   if(name==='ai_consumer_profile_catalog')return {data:profiles,error:null};
   if(name==='ai_consumer_profile_demand')return {data:{revision:2,shadow:false,scopes},error:null};
   if(name==='ai_unreviewed_opportunity_observations')return {data:args.p_observations.map((o:any)=>o.id),error:null};
   if(name==='begin_ai_opportunity_generation'){inputs.push(args.p_input);return {data:{state:'CLAIMED',run:{id:'fixture-run',claim_token:'fixture-claim'}},error:null};}
   if(name==='finish_ai_opportunity_generation'){assert.equal(args.p_reason,null);assert.deepEqual(args.p_plans,[]);return {data:{state:'NO_OPPORTUNITY',opportunity_ids:[]},error:null};}
   throw Error('UNEXPECTED_RPC:'+name);
  }};
 const candles=(symbol:string,frame:AiContextFrame)=>Array.from({length:100},(_,i)=>{const width=AI_CONTEXT_FRAME_MS[frame],at=Math.floor(now/width)*width-(99-i)*width,close=symbol==='PEPEUSDT'?100:100+i;return {at,open:close-.1,high:close+1,low:close-1,close,volume:10000};});
 const options:Parameters<typeof discoverAiOpportunities>[1]={now:()=>now,fetcher:async url=>{const params=new URL(String(url)).searchParams,symbol=params.get('symbol')!,frame=params.get('interval') as AiContextFrame;queried.push(symbol+':'+frame);return new Response(JSON.stringify(candles(symbol,frame).map(b=>[b.at-AI_CONTEXT_FRAME_MS[frame],b.open,b.high,b.low,b.close,b.volume,b.at-1,1000000,100,5000,500000,'0'])),{status:200});},
  forexReader:{provider:'mt5',identity:'mt5:fixture',configurationError:null,priceBasis:'MT5 owner feed bid · reference price',async load(symbol,frame){queried.push(symbol+':'+frame);return {source:'fixture',error:null,candles:candles(symbol,frame as AiContextFrame).map(b=>({...b,symbol,timeframe:frame,market_type:'forex' as const,source:'fixture',open_time:new Date(b.at-AI_CONTEXT_FRAME_MS[frame as AiContextFrame]).toISOString()}))};}},
  generate:async(d,input,p)=>generateAiOpportunities(d,input,p,async()=>{modelCalls++;const response=await opportunityResponse(input);response.structured={classification:'NO_OPPORTUNITY',assessment:'The supplied market evidence does not yet establish a qualifying conditional setup.',uncertainty:'The next completed candles may change the available evidence.',plans:[]};response.text=JSON.stringify(response.structured);return response;},()=>now)};
 const result=await discoverAiOpportunities(db,options);
 assert.equal(result.status,'NO_OPPORTUNITY',JSON.stringify(result));assert.equal(modelCalls,1);assert.equal(queried.length,69);assert.equal(new Set(queried).size,queried.length);assert.equal(inputs.length,1);
 const input=inputs[0];assert.equal(input.consumerProfileRevision,2);assert(input.consumerProfiles.every((p:any)=>p.revision===2));assert.equal(input.observations.length,16);
 const symbols=input.observations.map((o:any)=>o.symbol);for(const s of [...AI_CORE_CRYPTO_SYMBOLS,...AI_FOCUSED_FOREX_SYMBOLS])assert(symbols.includes(s));
 const trend=input.evidence.filter((e:any)=>e.kind==='AI_TREND_CANDIDATE');assert.equal(trend.length,5);assert(trend.every((e:any)=>e.facts.quoteVolume24h===96000000));assert(!symbols.includes('PEPEUSDT'));
 queried.length=0;
 const runtime=resolveSignalRuntimeSettings({revision:1,lane:'PUBLISH',source_mode:'AI_ONLY',markets:['crypto'],crypto_symbol_budget:5},()=>undefined);
 const bounded=await discoverAiOpportunities(db,{...options,runtime,forexReader:{...options.forexReader!,load:async()=>{throw Error('UNEXPECTED_FOREX_READ')}}});
 assert.equal(bounded.status,'NO_OPPORTUNITY',JSON.stringify(bounded));assert.equal(modelCalls,2);
 assert.equal(queried.length,20);assert.equal(new Set(queried.map(q=>q.split(':')[0])).size,5);
 assert(queried.every(q=>q.split(':')[0].endsWith('USDT')));assert.equal(inputs[1].consumerScopes.some((scope:any)=>scope.profileId.endsWith('_FOREX')),false);
 assert.equal(inputs[1].policyHash,inputs[0].policyHash,'The ceiling must not rewrite the saved policy/hash');
 queried.length=0;program.valid_until=new Date(now-1).toISOString();
 const expired=await discoverAiOpportunities(db,{...options,runtime});assert.equal(expired.reason,'AI_OPPORTUNITY_PROGRAM_INACTIVE');assert.equal(modelCalls,2);assert.deepEqual(queried,[]);

});
