import test from 'node:test';
import assert from 'node:assert/strict';
import {launchCoverageInput,launchSymbols} from './launchCoverage.fixtures.ts';
import {AI_CONTEXT_FRAME_MS,AI_NATIVE_TRIGGER_RAW_BARS,contextObservation} from '../../supabase/functions/_shared/ai-opportunity-multiframe.ts';
import {AI_NATIVE_MAX_INPUT_BYTES,BYBIT_INSTRUCTIONS,aiOpportunityWirePayload,buildAiOpportunityInput,generateAiOpportunities} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {aiOpportunityHash,canonicalAiValue} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {AI_DEFAULT_CONSUMER_CATALOG} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
import {generateAi} from '../../supabase/functions/_shared/ai-generation.ts';
import {discoverAiOpportunities} from '../../supabase/functions/_shared/ai-opportunity-runtime.ts';
import {BYBIT_AI_MAX_SYMBOLS_PER_PASS,nativeMarket} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import {opportunityResponse} from './aiOpportunity.fixtures.ts';
import {resolveSignalRuntimeSettings} from '../../supabase/functions/_shared/signal-runtime-settings.ts';

function expand(frame:any,width:number){return frame.bars.map((b:number[])=>({at:frame.closedAt+b[0]*width,
 open:frame.priceScale?(b[4]+b[1])/frame.priceScale:b[1],high:frame.priceScale?(b[4]+b[2])/frame.priceScale:b[2],
 low:frame.priceScale?(b[4]+b[3])/frame.priceScale:b[3],close:frame.priceScale?b[4]/frame.priceScale:b[4],volume:b[5]}));}

test('fourteen native markets retain full canonical evidence and explicitly bound the model view with exact prices',async t=>{
 const {input}=await launchCoverageInput(undefined,['5m','15m']),before=canonicalAiValue(input),hash=await aiOpportunityHash(input);
 const wire=aiOpportunityWirePayload(input),assets=(wire.input as any).assets;
 assert.equal(BYBIT_AI_MAX_SYMBOLS_PER_PASS,14);assert.equal(assets.length,14);assert.equal(input.observations.length,28);
 assert.deepEqual(new Set(assets.map((a:any)=>a.symbol)),new Set(launchSymbols));
 for(const asset of assets)for(const frame of asset.frames){
  const actual=contextObservation(input.multiTimeframe!,input.observations,frame.observationId)!;
  const expected=frame.kind==='TRIGGER'?actual.bars.slice(-AI_NATIVE_TRIGGER_RAW_BARS):actual.bars;
  assert.deepEqual(expand(frame,AI_CONTEXT_FRAME_MS[frame.frame as keyof typeof AI_CONTEXT_FRAME_MS]),expected);
  assert.deepEqual(Object.fromEntries(wire.sharedReference.factColumns!.map((name,i)=>[name,frame.facts[i]])),actual.facts);
  if(frame.kind==='TRIGGER'){
   assert.equal(actual.bars.length,32);assert.equal(frame.observedBars,32);assert.equal(frame.rawBars,16);
   assert.equal(frame.rawWindowStart,expected[0].at);assert.equal(frame.windowStart,actual.windowStart);
  }else{assert.equal(frame.bars.length,8);assert.equal(frame.historyBars,60);}
 }
 for(const [i,book] of wire.input.bybit!.entries()){
  assert.deepEqual(book.book,input.bybit![i].book);
  assert.deepEqual(expand(book.daily,86_400_000),input.bybit![i].daily);
 }
 assert.equal(canonicalAiValue(input),before);assert.equal(await aiOpportunityHash(input),hash);
 assert.match(BYBIT_INSTRUCTIONS,/observedBars/);assert.match(BYBIT_INSTRUCTIONS,/Never infer unseen individual candles/);
 assert.match(BYBIT_INSTRUCTIONS,/not use a fixed percentage goal/);assert.match(BYBIT_INSTRUCTIONS,/missing optional context alone does not invalidate/);
 t.diagnostic(`Fourteen-market model view ${Buffer.byteLength(JSON.stringify(wire))} bytes; complete immutable input ${Buffer.byteLength(before)} bytes. Byte measurements are not token or billing receipts.`);
});

test('fourteen markets, all ten profiles, full owner guidance and prioritized optional context fit one actual gateway request',async t=>{
 const prepared=await launchCoverageInput(undefined,['5m','15m']),{policy,at}=prepared;let {input}=prepared;
 const evidence=(id:string,kind:string,facts:Record<string,string|number|null>)=>({id,kind,source:'Configured fixture evidence',url:null,symbol:null,observedAt:new Date(at).toISOString(),expiresAt:new Date(at+120000).toISOString(),facts});
 const guidance={revision:2,active:{id:'11111111-1111-4111-8111-111111111111',version:1,title:'Historical owner fixture review',content:'Historical review observations. '.repeat(400).slice(0,8000),profileIds:input.consumerProfiles.map(p=>p.id),periodStart:'2029-12-17T21:00:00.000Z',periodEnd:'2029-12-24T21:00:00.000Z',sourceFilename:'review.md',sha256:'a'.repeat(64),createdAt:'2029-12-25T09:00:00.000Z'}};
 const context=[...Array.from({length:8},(_,i)=>evidence('calendar:'+i,'CALENDAR',{currency:'USD',eventAt:new Date(at+i*300000).toISOString(),scope:'Observed scheduled event fixture.'})),
  evidence('calendar:coverage','CALENDAR_COVERAGE',{scheduledEvents:8,scope:'Only supplied scheduled events are known.'}),
  ...['crypto','forex'].map(market=>evidence('research:'+market,'WEB_RESEARCH',{market,researchMemo:'m'.repeat(2400),sourceUrls:'https://example.com/'.padEnd(2400,'x'),contentScope:'SEARCH_ASSISTED_SUMMARY'})),
  ...Array.from({length:9},(_,i)=>evidence('article:'+i,'ARTICLE_EXCERPT',{headline:'Observed fixture headline',excerpt:'e'.repeat(2400),contentHash:'a'.repeat(64)}))];
 input=await buildAiOpportunityInput(input.observations,policy,at,{requested:14,failed:[],consumerCatalog:AI_DEFAULT_CONSUMER_CATALOG,consumerProfileIds:input.consumerProfiles.map(p=>p.id),consumerScopes:input.consumerScopes,multiTimeframe:input.multiTimeframe,bybit:input.bybit,ownerGuidance:guidance,context});
 assert.equal(input.consumerProfiles.length,10);assert.equal(input.ownerGuidance.active!.content.length,8000);
 assert.equal(input.evidence.filter(e=>e.kind.startsWith('CALENDAR')).length,9);
 assert(input.coverage.optionalContext!.omitted.some(e=>e.reason==='CONTEXT_BYTE_BUDGET'));
 const wireBytes=Buffer.byteLength(JSON.stringify(aiOpportunityWirePayload(input)));let calls=0,bodyBytes=0,reservationBound=0;
 const db={from(table:string){const q:any={select:()=>q,eq:()=>q,single:async()=>({data:table==='phase_o_agent_configurations'?{provider:'openai',model:'gpt-6.2-sol',enabled:true,paused_at:null,timeout_ms:30000}:{enabled:true,valid_until:'2031-01-01T00:00:00Z',reasoning_effort:'low',cache_write_microusd_per_token:5},error:null})};return q;},
  async rpc(name:string,args:any){if(name==='reserve_ai_generation'){reservationBound=args.p_input_token_bound;return {data:{generation_id:'22222222-2222-4222-8222-222222222222',reservation_token:'33333333-3333-4333-8333-333333333333'},error:null};}
   assert.equal(name,'settle_ai_generation');return {data:{state:args.p_status,charged_cost_microusd:0,charged_units:args.p_total_tokens},error:null};}};
 const result=await generateAiOpportunities(db,input,policy,(d,request)=>generateAi(d,request,{env:()=> 'fixture-only-key',now:at,fetcher:async(_url,init)=>{
  calls++;bodyBytes=Buffer.byteLength(String(init?.body));const body=JSON.parse(String(init?.body));assert.equal(body.text.format.strict,true);
  const dynamic=JSON.parse(body.input[2].content[0].text);assert.equal(dynamic.assets.length,14);assert.equal(dynamic.bybit.length,14);
  return Response.json({id:'resp-fixture',model:'gpt-6.2-sol',status:'completed',service_tier:'default',output:[{type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:JSON.stringify({classification:'NO_OPPORTUNITY',assessment:'No supported setup exists in this deterministic fixture.',uncertainty:'Fixture data establish no trading performance.',plans:[]})}]}],usage:{input_tokens:100,output_tokens:80,total_tokens:180,input_tokens_details:{cached_tokens:0,cache_write_tokens:0},output_tokens_details:{reasoning_tokens:0}}});}}),()=>at);
 assert.equal(calls,1);assert.deepEqual(result.plans,[]);assert.equal(reservationBound,bodyBytes+4096);
 assert(reservationBound<=131072);assert(wireBytes<=AI_NATIVE_MAX_INPUT_BYTES);
 t.diagnostic(`With full guidance and optional context: ${wireBytes} wire bytes, ${bodyBytes} actual provider body bytes, ${reservationBound} bounded gateway bytes; omitted ${input.coverage.optionalContext!.omittedCount} explicit optional records. No paid network call.`);
});

test('real discovery acquires all ten crypto plus four TradFi markets in one bounded request',async()=>{
 const prepared=await launchCoverageInput(undefined,['5m','15m']),{at,fetcher}=prepared,program={...prepared.policy,min_interval_seconds:1800,daily_generation_limit:48};
 const roster=launchSymbols.map((symbol,position)=>({symbol,source_symbol:symbol,market:nativeMarket(symbol)!,enabled:true,position}));
 const scopes=AI_DEFAULT_CONSUMER_CATALOG.profiles.map(p=>({profileId:p.id,symbols:launchSymbols.filter(s=>nativeMarket(s)===p.market),consumerCount:1,audienceCount:p.mode==='SIGNAL'?1:0,accountCount:p.mode==='SIGNAL'?0:1}));
 const requests:string[]=[],inputs:any[]=[];let paid=0;
 const db={from(table:string){const q:any={};for(const name of ['select','eq','in','gt','gte','order','limit','single','maybeSingle'])q[name]=()=>q;
  q.then=(resolve:any)=>Promise.resolve({data:table==='ai_opportunity_program'?program:table==='ai_opportunity_roster'?roster:[],error:null}).then(resolve);return q;},
  async rpc(name:string,args:any){switch(name){
   case 'ai_consumer_profile_catalog':return {data:AI_DEFAULT_CONSUMER_CATALOG.profiles};
   case 'ai_consumer_profile_demand':return {data:{revision:1,shadow:false,sourceUse:{kind:'COMMERCIAL'},scopes}};
   case 'load_ai_owner_guidance':return {data:{revision:1,active:null}};
   case 'ai_market_context':assert.equal(args.p_symbols.length,14);return {data:{rights:{BYBIT:true},sourceUse:{kind:'COMMERCIAL'}}};
   case 'save_ai_market_context':return {data:null};
   case 'ai_unreviewed_opportunity_observations':return {data:args.p_observations.map((o:any)=>o.id)};
   case 'begin_ai_opportunity_generation':inputs.push(args.p_input);return {data:{state:'CLAIMED',run:{id:'fixture-run',claim_token:'fixture-claim'}}};
   case 'finish_ai_opportunity_generation':assert.deepEqual(args.p_plans,[]);assert.equal(args.p_reason,null);return {data:{state:'NO_OPPORTUNITY',opportunity_ids:[]}};
   default:throw Error('UNEXPECTED_RPC:'+name);
  }}};
 const epoch=Date.now(),clock=()=>at+Date.now()-epoch;
 const runtime=resolveSignalRuntimeSettings({revision:1,lane:'PUBLISH',source_mode:'AI_ONLY',markets:['crypto','forex'],crypto_symbol_budget:10},()=>undefined);
 const result=await discoverAiOpportunities(db,{now:clock,runtime,fetcher:async(url,init)=>{requests.push(String(url));return fetcher(url,init);},generate:async(d,input,p)=>generateAiOpportunities(d,input,p,async()=>{
  paid++;const response=await opportunityResponse(input);response.structured={classification:'NO_OPPORTUNITY',assessment:'No eligible market setup is established by these deterministic fixtures.',uncertainty:'Future observed candles may change the available evidence.',plans:[]};return response;
 },clock)});
 assert.equal(result.status,'NO_OPPORTUNITY',JSON.stringify(result));assert.equal(paid,1);assert.equal(inputs.length,1);
 assert.equal(inputs[0].coverage.available,14);assert.equal(inputs[0].observations.length,28);
 assert.deepEqual(new Set(inputs[0].observations.map((o:any)=>o.symbol)),new Set(launchSymbols));
 assert.equal(new Set(requests.map(url=>new URL(url).searchParams.get('symbol'))).size,14);
 assert.equal(requests.length,98);assert.equal(new Set(requests).size,requests.length);
});

test('a rate-limited fourteen-market pass reports failed screens and histories without paying for incomplete evidence',async()=>{
 const {at,fetcher,policy}=await launchCoverageInput(undefined,['5m','15m']);
 const program={...policy,min_interval_seconds:1800,daily_generation_limit:48};
 const roster=launchSymbols.map((symbol,position)=>({symbol,source_symbol:symbol,market:nativeMarket(symbol)!,enabled:true,position}));
 const scopes=AI_DEFAULT_CONSUMER_CATALOG.profiles.filter(p=>p.mode==='SIGNAL').map(p=>({profileId:p.id,
  symbols:launchSymbols.filter(s=>nativeMarket(s)===p.market),consumerCount:1,audienceCount:1,accountCount:0}));
 const requests:URL[]=[],contextSymbols:string[]=[];let receipt:any,paid=0;
 const db={from(table:string){const q:any={};for(const name of ['select','eq','in','gt','order','limit','single','maybeSingle'])q[name]=()=>q;
  q.then=(resolve:any)=>Promise.resolve({data:table==='ai_opportunity_program'?program:table==='ai_opportunity_roster'?roster:[],error:null}).then(resolve);return q;},
  async rpc(name:string,args:any){switch(name){
   case 'ai_consumer_profile_catalog':return {data:AI_DEFAULT_CONSUMER_CATALOG.profiles};
   case 'ai_consumer_profile_demand':return {data:{revision:1,shadow:false,sourceUse:{kind:'COMMERCIAL'},scopes}};
   case 'load_ai_owner_guidance':return {data:{revision:1,active:null}};
   case 'ai_market_context':contextSymbols.push(...args.p_symbols);return {data:{rights:{BYBIT:true},sourceUse:{kind:'COMMERCIAL'}}};
   case 'save_ai_market_context':receipt=args;return {data:null};
   default:throw Error('UNEXPECTED_RPC:'+name);
  }}};
 const runtime=resolveSignalRuntimeSettings({revision:1,lane:'PUBLISH',source_mode:'AI_ONLY',markets:['crypto','forex'],crypto_symbol_budget:10},()=>undefined);
 const result=await discoverAiOpportunities(db,{now:()=>at,runtime,fetcher:async(url,init)=>{
  requests.push(new URL(String(url)));
  return requests.length===4?new Response('rate limited',{status:429}):fetcher(url,init);
 },generate:async()=>{paid++;throw Error('UNEXPECTED_PAID_REQUEST');}});
 assert.equal(result.reason,'AI_OPPORTUNITY_MULTIFRAME_EVIDENCE_UNAVAILABLE');assert.equal(result.status,'HELD');assert.equal(result.created,0);
 assert.equal(paid,0);assert.deepEqual(new Set(contextSymbols),new Set(launchSymbols));
 assert.equal(requests.length,4);assert.ok(requests.every(url=>url.pathname.endsWith('/kline')&&url.searchParams.get('interval')==='15'));
 assert.equal(Object.keys(receipt.p_windows).length,3,'The three successful screening windows remain recorded');
 assert.equal(receipt.p_health.BYBIT.reason,'MARKET_RATE_LIMIT');assert.equal(receipt.p_health.BYBIT.blockedUntil,at+60_000);
 assert.equal(result.coverage!.requested,14);assert.equal(result.coverage!.available,0);assert.equal(result.coverage!.failed.length,14);
 assert.deepEqual(new Set(result.coverage!.failed.map((failure:string)=>failure.split(':')[0])),new Set(launchSymbols));
 const rejected=requests[3].searchParams.get('symbol');
 assert.ok(result.coverage!.failed.includes(rejected+':BYBIT_EVIDENCE_UNAVAILABLE'));
 assert.equal(result.coverage!.failed.filter((failure:string)=>failure.endsWith(':BYBIT_EVIDENCE_UNAVAILABLE')).length,11);
 for(const url of requests.slice(0,3))assert.ok(result.coverage!.failed.includes(url.searchParams.get('symbol')+':MARKET_CIRCUIT_OPEN'));
});
