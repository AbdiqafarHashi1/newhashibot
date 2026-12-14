import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AI_CONTEXT_FRAMES,AI_CONTEXT_FRAME_MS,buildAiMultiTimeframeContext,compactAiPriceCandles,validateAiMultiTimeframeContexts,contextObservation,type AiContextFrame} from '../../supabase/functions/_shared/ai-opportunity-multiframe.ts';
import {AI_OPPORTUNITY_INSTRUCTIONS,AI_OPPORTUNITY_MAX_INPUT_BYTES,aiOpportunityWirePayload,buildAiOpportunityInput,generateAiOpportunities,opportunityPlansFromResponse,aiOpportunityEvidenceScope} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {aiOpportunityHash,canonicalAiValue} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {AI_DEFAULT_CONSUMER_CATALOG} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
import {multiNow,multiAsset,multiInput,multiSymbols} from './aiOpportunityMultiframe.fixtures.ts';
import {opportunityConsumerOptions,opportunityResponse,opportunityPolicy} from './aiOpportunity.fixtures.ts';
import {generateAi} from '../../supabase/functions/_shared/ai-generation.ts';
import {discoverAiOpportunities} from '../../supabase/functions/_shared/ai-opportunity-runtime.ts';

test('sixteen assets with32 trigger windows and all10 profiles serialize losslessly within one paid packet',async t=>{
 const {input,assets,policy}=await multiInput({precision:true}),wire=aiOpportunityWirePayload(input),bytes=new TextEncoder().encode(JSON.stringify(wire)).length;
 assert.equal(input.schema,'ai-opportunity-input/v2');assert.equal(input.coverage.available,16);assert.equal(input.observations.length,32);assert.equal(input.consumerProfiles.length,10);
 assert.equal(wire.sharedReference.consumerProfiles.length,10);assert.equal((wire.input as any).assets.length,16);assert(!('consumerProfiles'in wire.input));assert(!('observations'in wire.input));
 assert(bytes<=AI_OPPORTUNITY_MAX_INPUT_BYTES);t.diagnostic(`Fixture wire data ${bytes}bytes; canonical stored input ${new TextEncoder().encode(canonicalAiValue(input)).length}bytes. These are byte measurements, not token or cost receipts.`);
 for(const [i,asset]of (wire.input as any).assets.entries()){
  assert.equal(asset.frames.length,4);assert.deepEqual(asset.frames.map((f:any)=>f.frame),AI_CONTEXT_FRAMES);
  for(const f of asset.frames){
   const actual=contextObservation(input.multiTimeframe!,input.observations,f.observationId)!;
   assert.deepEqual(f.bars,compactAiPriceCandles(actual.bars,actual.frame as AiContextFrame,actual.closedAt).bars);
   assert.deepEqual(f.bars.map((b:number[])=>({at:f.closedAt+b[0]*AI_CONTEXT_FRAME_MS[f.frame as AiContextFrame],open:f.priceScale?(b[4]+b[1])/f.priceScale:b[1],high:f.priceScale?(b[4]+b[2])/f.priceScale:b[2],low:f.priceScale?(b[4]+b[3])/f.priceScale:b[3],close:f.priceScale?b[4]/f.priceScale:b[4],volume:b[5]})),actual.bars);
   assert.deepEqual(Object.fromEntries(wire.sharedReference.factColumns!.map((c,j)=>[c,f.facts[j]])),actual.facts);
   assert.equal(f.bars.length,f.kind==='TRIGGER'?32:8);
  }
  assert(assets[i].acquired.every(a=>a.bars.length===60));
 }
 let calls=0;
 await generateAiOpportunities({},input,policy,async(_db,request)=>{calls++;assert.deepEqual(request.input,wire.input);assert.deepEqual(request.sharedReference,wire.sharedReference);
  const response=await opportunityResponse(input);response.structured={classification:'NO_OPPORTUNITY',assessment:'No eligible conditional setup is supported by this test fixture.',uncertainty:'This fixture cannot establish performance or production fill quality.',plans:[]};return response;},()=>multiNow);
 assert.equal(calls,1);assert.match(AI_OPPORTUNITY_INSTRUCTIONS,/not four compulsory trend-alignment gates/);
});

test('full source request plus8000-character guidance and maximum optional context fits the actual gateway',async t=>{
 let {input,policy}=await multiInput({precision:true});const content='Owner review observations. '.repeat(400).slice(0,8000);
 input.ownerGuidance={revision:2,active:{id:'11111111-1111-4111-8111-111111111111',version:1,title:'Historical fixture review',content,
  profileIds:input.consumerProfiles.map(p=>p.id),periodStart:'2029-12-17T21:00:00.000Z',periodEnd:'2029-12-24T21:00:00.000Z',sourceFilename:'review.md',sha256:'a'.repeat(64),createdAt:'2029-12-25T09:00:00.000Z'}};
 assert.equal(content.length,8000);
 const guidanceOnlyBytes=new TextEncoder().encode(JSON.stringify(aiOpportunityWirePayload(input))).length;
 const evidence=(id:string,kind:string,facts:Record<string,string|number|null>,observed=multiNow)=>({id,kind,source:'Configured observed fixture evidence',url:null,symbol:null,observedAt:new Date(observed).toISOString(),expiresAt:new Date(multiNow+120000).toISOString(),facts});
 const optional=[...Array.from({length:8},(_,i)=>evidence('calendar:'+i,'CALENDAR',{currency:'USD',eventAt:new Date(multiNow+i*300000).toISOString(),scope:'Scheduled high-impact fixture event, not an observed surprise.'})),
  evidence('calendar:coverage','CALENDAR_COVERAGE',{scheduledEvents:8,scope:'Only supplied scheduled high-impact events are known; unscheduled news remains unknown'}),
  ...['crypto','forex','crypto','forex'].map((market,i)=>evidence('web-research:'+i,'WEB_RESEARCH',{market,researchMemo:'m'.repeat(2400),sourceUrls:'https://www.example.com/'.padEnd(2400,'x'),contentScope:'SEARCH_ASSISTED_SUMMARY'},multiNow-i*1000)),
  ...Array.from({length:6},(_,i)=>evidence('article:'+i,'ARTICLE_EXCERPT',{headline:'h'.repeat(120),excerpt:'e'.repeat(2400),contentHash:'a'.repeat(64)}))];
 const markers=multiSymbols.slice(5,10).map((symbol,i)=>{const screen=input.observations.find(o=>o.symbol===symbol&&o.frame==='15m')!;return {...evidence('trend-candidate:'+screen.id,'AI_TREND_CANDIDATE',{role:'ROTATING_TREND',direction:'buy',observationId:screen.id,quoteVolume24h:100000000,efficiency:.9,screeningRank:i+1}),symbol,source:'HASHIBOT_OBSERVED_TREND_SCREEN'};});
 input=await buildAiOpportunityInput(input.observations,policy,multiNow,{requested:16,failed:[],consumerCatalog:AI_DEFAULT_CONSUMER_CATALOG,consumerProfileIds:input.consumerProfiles.map(p=>p.id),consumerScopes:input.consumerScopes,multiTimeframe:input.multiTimeframe,ownerGuidance:input.ownerGuidance,context:[...optional,...markers]});
 assert.equal(input.evidence.filter(e=>e.kind==='AI_TREND_CANDIDATE').length,5);assert.equal(input.evidence.filter(e=>e.kind.startsWith('CALENDAR')).length,9);
 assert.equal(input.coverage.optionalContext!.requested,19);assert.equal(input.coverage.optionalContext!.omittedCount,input.coverage.optionalContext!.omitted.length);
 assert.equal(input.coverage.optionalContext!.available+input.coverage.optionalContext!.omittedCount,19);
 assert.deepEqual(input.coverage.optionalContext!.omitted.filter(e=>e.reason==='SUPERSEDED_MARKET_REPORT').map(e=>e.id),['web-research:2','web-research:3']);
 assert(input.coverage.optionalContext!.omitted.some(e=>e.reason==='CONTEXT_BYTE_BUDGET'));assert.equal(input.observations.length,32);assert.equal(input.ownerGuidance.active!.content.length,8000);
 const wireBytes=new TextEncoder().encode(JSON.stringify(aiOpportunityWirePayload(input))).length;let bodyBytes=0,reservationBound=0,dispatches=0;
 const db={from(table:string){const q:any={select(){return q;},eq(){return q;},async single(){return {data:table==='phase_o_agent_configurations'
  ?{provider:'openai',analysis_model:'gpt-6.2-sol',enabled:true,paused_at:null,timeout_ms:30000}
  :{enabled:true,valid_until:'2031-01-01T00:00:00Z',reasoning_effort:'low',cache_write_microusd_per_token:5},error:null};}};return q;},
  async rpc(name:string,args:any){if(name==='reserve_ai_generation'){reservationBound=args.p_input_token_bound;return {data:{generation_id:'22222222-2222-4222-8222-222222222222',reservation_token:'33333333-3333-4333-8333-333333333333'},error:null};}
   assert.equal(name,'settle_ai_generation');return {data:{state:args.p_status,charged_cost_microusd:0,charged_units:args.p_total_tokens},error:null};}};
 const result=await generateAiOpportunities(db,input,policy,(d,request)=>generateAi(d,request,{env:()=> 'fixture-only-key',now:multiNow,
  fetcher:async(_url,init)=>{dispatches++;bodyBytes=new TextEncoder().encode(String(init?.body)).length;const body=JSON.parse(String(init?.body));
   assert.equal(body.input[0].role,'developer');assert.equal(body.input[1].role,'user');assert.equal(body.input[2].role,'user');assert.equal(body.text.format.strict,true);
   assert.equal(JSON.parse(body.input[2].content[0].text).ownerGuidance,undefined);assert.equal(JSON.parse(body.input[1].content[0].text.split('\n').slice(1).join('\n')).ownerGuidance.active.content.length,8000);
   return new Response(JSON.stringify({id:'resp-fixture',model:'gpt-6.2-sol',status:'completed',service_tier:'default',output:[{type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:JSON.stringify({classification:'NO_OPPORTUNITY',assessment:'No qualifying setup is established by these fixture observations.',uncertainty:'This fixture provides no evidence of performance.',plans:[]})}]}],usage:{input_tokens:100,output_tokens:80,total_tokens:180,input_tokens_details:{cached_tokens:0,cache_write_tokens:0},output_tokens_details:{reasoning_tokens:0}}}),{headers:{'x-request-id':'fixture-request'}});}}),()=>multiNow);
 assert.equal(dispatches,1);assert.deepEqual(result.plans,[]);assert.equal(reservationBound,bodyBytes+4096);assert(reservationBound<=131072);assert(wireBytes<=110000);
 t.diagnostic(`Active8000-character guidance alone: ${guidanceOnlyBytes} wire bytes. With maximum optional context: ${wireBytes} wire-data bytes, ${bodyBytes} complete provider-body bytes, ${reservationBound} with gateway margin; ${input.coverage.optionalContext!.available}/${input.coverage.optionalContext!.requested} optional records admitted with exact omission reasons. Transport and token usage are fixtures; no paid call occurred.`);
});

test('each asset needs real closed history at all four frames without lookahead or source mixing',()=>{
 const baseline=multiAsset('BTCUSDT');
 for(const [name,mutate]of [
  ['missing4h',(a:any)=>{a[3].error='SOURCE_UNAVAILABLE';a[3].observation=null;}],
  ['shortwarmup',(a:any)=>{a[2].bars=a[2].bars.slice(-32);}],
  ['unknown gap',(a:any)=>{a[3].bars.splice(24,1);}],
  ['futurecandle',(a:any)=>{a[2].bars.push({...a[2].bars.at(-1),at:multiNow+3600000});}],
  ['source',(a:any)=>{a[3].observation.identity='other-provider';}],
  ['facts',(a:any)=>{a[2].observation.facts.mean50=1;}],
 ]as const){const acquired=structuredClone(baseline.acquired);mutate(acquired);assert.throws(()=>buildAiMultiTimeframeContext(acquired,baseline.triggers,multiNow),/MULTIFRAME/,name);}
 const stale=structuredClone(baseline.context),f=stale.frames[3]as any;f.closedAt-=AI_CONTEXT_FRAME_MS['4h'];assert.throws(()=>validateAiMultiTimeframeContexts([stale],baseline.triggers,multiNow),/MULTIFRAME/);
 const copied=structuredClone(baseline.context);(copied.frames[0]as any).bars=[];assert.throws(()=>validateAiMultiTimeframeContexts([copied],baseline.triggers,multiNow),/TRIGGER_INVALID/);
 assert.equal(baseline.context.frames[3].kind,'CONTEXT');assert.equal((baseline.context.frames[3]as any).historyBars,60);
 assert.equal((baseline.context.frames[3]as any).historyStart,(baseline.context.frames[3]as any).closedAt-59*AI_CONTEXT_FRAME_MS['4h']);
});

test('an hourly packet can choose a5m scalp while retaining independent15m and higher context',async()=>{
 const {input}=await multiInput({symbols:['BTCUSDT']}),response=await opportunityResponse(input);
 const plans=await opportunityPlansFromResponse(input,response,multiNow);assert.equal(plans[0].timeframe,'5m');assert.equal(plans[0].track,'SCALP');assert.equal(plans[0].maxHoldBars,6);
 assert.deepEqual(plans[0].consumerProfile!.profileIds,['PERSONAL_CRYPTO','SIGNAL_CRYPTO']);
 const raw=structuredClone(response.structured)as any;raw.plans[0].evidenceIds.push(input.multiTimeframe![0].frames[3].observationId);
 assert.equal((await opportunityPlansFromResponse(input,{...response,structured:raw},multiNow)).length,1);
 raw.plans[0].profileIds=['EVALUATION_CRYPTO'];await assert.rejects(opportunityPlansFromResponse(input,{...response,structured:raw},multiNow),/CONSUMER_PROFILE_INCOMPATIBLE/);
 raw.plans[0].profileIds=['SIGNAL_CRYPTO'];raw.plans[0].observationId=input.multiTimeframe![0].frames[3].observationId;
 await assert.rejects(opportunityPlansFromResponse(input,{...response,structured:raw},multiNow),/OUTPUT_SCOPE/);
});

test('reviewed trigger candles remain context only and do not change the stable market evidence scope',async()=>{
 const asset=multiAsset('BTCUSDT'),trigger=asset.triggers.filter(o=>o.frame==='5m'),context=buildAiMultiTimeframeContext(asset.acquired,trigger,multiNow);
 assert.equal(context.frames[1].kind,'CONTEXT');assert.equal(contextObservation([context],trigger,asset.triggers[1].id)!.facts.mean50,asset.triggers[1].facts.mean50);
 const input=await buildAiOpportunityInput(trigger,opportunityPolicy(),multiNow,{requested:1,failed:[],...opportunityConsumerOptions(),multiTimeframe:[context]});
 const changed=structuredClone(input);changed.ownerGuidance.revision=2;assert.notEqual(await aiOpportunityHash(input),await aiOpportunityHash(changed));assert.deepEqual(aiOpportunityEvidenceScope(input),aiOpportunityEvidenceScope(changed));
 const response=await opportunityResponse(input);(response.structured as any).plans[0].observationId=asset.triggers[1].id;
 await assert.rejects(opportunityPlansFromResponse(input,response,multiNow),/OUTPUT_SCOPE/);
});

test('a5m pullback can use the original15m trend screen without forcing four aligned frames',async()=>{
 const asset=multiAsset('BTCUSDT',multiNow,{triggers:['5m'],downFrames:['5m'],upFrames:['15m']}),screen=asset.acquired[1].observation!;
 assert.equal(asset.triggers[0].facts.meanAlignment,'DOWNWARD_ALIGNMENT');assert.equal(screen.facts.meanAlignment,'UPWARD_ALIGNMENT');
 const marker={id:'trend-candidate:'+screen.id,kind:'AI_TREND_CANDIDATE',source:'HASHIBOT_OBSERVED_TREND_SCREEN',url:null,symbol:screen.symbol,observedAt:new Date(multiNow).toISOString(),expiresAt:new Date(multiNow+120000).toISOString(),facts:{role:'ROTATING_TREND',direction:'buy',observationId:screen.id,quoteVolume24h:100000000,efficiency:.9,screeningRank:1}};
 const input=await buildAiOpportunityInput(asset.triggers,opportunityPolicy(),multiNow,{requested:1,failed:[],...opportunityConsumerOptions(),multiTimeframe:[asset.context],context:[marker]});
 const response=await opportunityResponse(input);assert.equal((await opportunityPlansFromResponse(input,response,multiNow))[0].timeframe,'5m');
 (response.structured as any).plans[0].side='sell';await assert.rejects(opportunityPlansFromResponse(input,response,multiNow),/ROTATING_TREND_REQUIRED/);
});

test('a packet above the byte bound is held intact rather than trimming candles or profiles',async()=>{
 const {input}=await multiInput({precision:true});const copy=structuredClone(input);
 copy.coverage.failed=Array.from({length:40},()=> 'SOURCE_'+ 'x'.repeat(4000));
 assert.throws(()=>aiOpportunityWirePayload(copy),/INPUT_TOO_LARGE/);assert.equal(copy.observations.length,32);assert.equal(copy.multiTimeframe!.length,16);assert.equal(copy.consumerProfiles.length,AI_DEFAULT_CONSUMER_CATALOG.profiles.length);
 assert.deepEqual(copy.observations,input.observations);assert.equal(multiSymbols.length,16);
});

test('three configured trigger frames retain48 observations and explicitly mark an omitted calendar unknown',async()=>{
 const {input:base,policy}=await multiInput({frames:['5m','15m','1h'],precision:true});
 const calendar={id:'calendar:bounded-fixture',kind:'CALENDAR',source:'Configured observed calendar',url:null,symbol:null,observedAt:new Date(multiNow).toISOString(),expiresAt:new Date(multiNow+120000).toISOString(),facts:{currency:'USD',eventAt:new Date(multiNow+3600000).toISOString(),scope:'x'.repeat(2400)}};
 const input=await buildAiOpportunityInput(base.observations,policy,multiNow,{requested:16,failed:[],consumerCatalog:AI_DEFAULT_CONSUMER_CATALOG,consumerProfileIds:base.consumerProfiles.map(p=>p.id),consumerScopes:base.consumerScopes,multiTimeframe:base.multiTimeframe,ownerGuidance:base.ownerGuidance,context:[calendar]});
 assert.equal(input.observations.length,48);assert.deepEqual(input.coverage.optionalContext!.omitted,[{id:calendar.id,kind:'CALENDAR',reason:'CONTEXT_BYTE_BUDGET'}]);
 assert.match(input.coverage.calendar,/Calendar unavailable.*partial.*not be called clear/);assert(!input.evidence.some(e=>e.id===calendar.id));
 assert(new TextEncoder().encode(JSON.stringify(aiOpportunityWirePayload(input))).length<=110000);
});

test('unsafe integer tick scaling falls back to the exact absolute price rows',()=>{
 const at=multiNow-10000,bar={at,open:99.12345678901234,high:102,low:98,close:100,volume:.000000000000001};
 const compact=compactAiPriceCandles([bar],'5m',at);assert.equal(compact.priceScale,undefined);assert.deepEqual(compact.bars,[[0,bar.open,bar.high,bar.low,bar.close,bar.volume]]);
});

test('discovery holds an incomplete asset, reuses each acquired frame and checks the hourly interval before feeds',async()=>{
 const policy={...opportunityPolicy(),frames:['5m','15m']as ('5m'|'15m')[],min_interval_seconds:3600,daily_generation_limit:24};
 const roster=['BTCUSDT','ETHUSDT'].map((symbol,position)=>({market:'crypto',symbol,source_symbol:symbol,enabled:true,position}));
 const keys:string[]=[],inputs:any[]=[];let prior=false,modelCalls=0,guidanceCalls=0;
 const db={from(table:string){const q:any={};for(const m of ['select','eq','in','gt','gte','order','limit','single','maybeSingle'])q[m]=()=>q;
  q.then=(resolve:any)=>Promise.resolve({data:table==='ai_opportunity_program'?policy:table==='ai_opportunity_roster'?roster:table==='ai_opportunity_runs'&&prior?[{created_at:new Date(multiNow-900000).toISOString()}]:['vip_engine_state','vip_native_signal_state'].includes(table)?null:[],error:null}).then(resolve);return q;},
  async rpc(name:string,args:any){
   if(name==='ai_consumer_profile_catalog')return {data:AI_DEFAULT_CONSUMER_CATALOG.profiles,error:null};
   if(name==='ai_consumer_profile_demand')return {data:{revision:1,shadow:false,scopes:[{profileId:'SIGNAL_CRYPTO',symbols:['BTCUSDT','ETHUSDT'],consumerCount:1,audienceCount:1,accountCount:0}]},error:null};
   if(name==='load_ai_owner_guidance'){guidanceCalls++;return {data:{revision:1,active:null},error:null};}
   if(name==='ai_unreviewed_opportunity_observations')return {data:args.p_observations.map((o:any)=>o.id),error:null};
   if(name==='begin_ai_opportunity_generation'){inputs.push(args.p_input);return {data:{state:'CLAIMED',run:{id:'fixture-run',claim_token:'fixture-claim'}},error:null};}
   if(name==='finish_ai_opportunity_generation'){assert.equal(args.p_reason,null);return {data:{state:'NO_OPPORTUNITY',opportunity_ids:[]},error:null};}
   throw Error('UNEXPECTED_RPC:'+name);
  }};
 const run=()=>discoverAiOpportunities(db,{now:()=>multiNow,fetcher:async url=>{const params=new URL(String(url)).searchParams,symbol=params.get('symbol')!,frame=params.get('interval')as AiContextFrame;
  keys.push(symbol+':'+frame);if(symbol==='ETHUSDT'&&frame==='4h')return new Response('{}',{status:503});
  const bars=multiAsset(symbol).acquired.find(x=>x.observation!.frame===frame)!.bars;
  return new Response(JSON.stringify(bars.map(b=>[b.at-AI_CONTEXT_FRAME_MS[frame],b.open,b.high,b.low,b.close,b.volume,b.at-1,1000000,100,50,500000,'0'])));},
  generate:async(d,input,p)=>generateAiOpportunities(d,input,p,async()=>{modelCalls++;const response=await opportunityResponse(input);response.structured={classification:'NO_OPPORTUNITY',assessment:'The available fixture evidence does not establish an eligible setup.',uncertainty:'One asset has incomplete higher-timeframe evidence.',plans:[]};return response;},()=>multiNow)});
 const first=await run();assert.equal(first.status,'NO_OPPORTUNITY',JSON.stringify(first));assert.equal(modelCalls,1);assert.equal(guidanceCalls,1);
 assert.equal(inputs[0].coverage.available,1);assert.equal(inputs[0].coverage.requested,2);assert.equal(inputs[0].multiTimeframe.length,1);assert.equal(inputs[0].observations.length,2);
 assert(inputs[0].coverage.failed.some((r:string)=>r==='ETHUSDT:AI_MULTIFRAME_4H_EVIDENCE_UNAVAILABLE'));assert.equal(keys.length,8);assert.equal(new Set(keys).size,8);
 prior=true;const again=await run();assert.equal(again.reason,'AI_OPPORTUNITY_MIN_INTERVAL');assert.equal(modelCalls,1);assert.equal(keys.length,8);assert.equal(guidanceCalls,1);
});
