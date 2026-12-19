import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateIntelligence,generateForexIntelligence,type IntelligenceOutput} from '../../supabase/functions/_shared/intelligence-engine.ts';
import {intelligencePublication} from '../../supabase/functions/_shared/intelligence-publication.ts';
import {editorialDestinations} from '../../supabase/functions/_shared/telegram-product.ts';
import {BYBIT_IDENTITY,BYBIT_BASIS} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import {acquireBybitIntelligence,selectBybitIntelligenceSource} from '../../supabase/functions/_shared/bybit-intelligence.ts';
import type {IntelligenceGenerator} from '../../supabase/functions/_shared/grounded-intelligence-runtime.ts';
import type {AiRosterRow} from '../../supabase/functions/_shared/ai-opportunity-feed.ts';
import type {MarketReceipt} from '../../supabase/functions/_shared/opportunity-transport.ts';
import {fixtureGroundedOutput,fixtureIntelligenceGenerator} from '../fixtures/groundedIntelligence.ts';

const now=Date.parse('2026-12-18T06:07:00Z'),hour=3_600_000,open=Math.floor(now/hour)*hour;
const symbols=['BTCUSDT','ETHUSDT','SOLUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','AVAXUSDT','LINKUSDT','DOTUSDT','PEPEUSDT','XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT'];
const roster:AiRosterRow[]=symbols.map((symbol,position)=>({symbol,source_symbol:symbol==='PEPEUSDT'?'1000PEPEUSDT':symbol,
 market:position<10?'crypto':'forex',enabled:true,position}));
const raw=(at=open)=>Array.from({length:61},(_,i)=>[String(at-i*hour),'100','103','99',String(100+(60-i)/100),'50','5000']);
function fixture(){
 const program={bybit_first:true,enabled_markets:['crypto','forex'],source_use:{kind:'COMMERCIAL'} as any};
 const context={sourceUse:{kind:'COMMERCIAL'} as any,rights:{BYBIT:true},health:{} as {BYBIT?:Partial<MarketReceipt>&{status?:string}},windows:Object.fromEntries(roster.map(r=>['BYBIT:'+r.source_symbol+':1h',{open,rows:raw()}]))};
 const tables:string[]=[],rpcs:Array<{name:string;args:any}>=[],events:IntelligenceOutput[]=[];
 let readError=false,saveError=false;
 let webKey='';
 const db={from(table:string){
  tables.push(table);const filters:Record<string,unknown>={};const q:any={};
  for(const name of ['select','order','limit'])q[name]=()=>q;
  q.eq=(key:string,value:unknown)=>{filters[key]=value;return q;};
  const result=()=>{
   if(readError&&table==='ai_opportunity_program')return {data:null,error:{message:'private failure detail'}};
   if(table==='ai_opportunity_program')return {data:program,error:null};
   if(table==='ai_opportunity_roster')return {data:roster.filter(r=>r.market===filters.market&&r.enabled===filters.enabled),error:null};
   if(table==='intelligence_events')return {data:events.filter(e=>e.market===filters.market&&e.event_type===filters.event_type),error:null};
   if(table==='web_news_research_policy')return {data:{enabled:true,version:1,approved_by:'owner',approved_at:new Date(now-1000).toISOString(),
    valid_until:new Date(now+86400000).toISOString(),price_valid_until:new Date(now+86400000).toISOString(),max_output_tokens:1200,timeout_ms:30000},error:null};
   if(table==='web_news_research_results')return {data:null,error:null};
   throw Error('Unexpected table: '+table);
  };
  q.then=(resolve:any)=>resolve(result());q.maybeSingle=async()=>result();return q;
 },async rpc(name:string,args:any){
  rpcs.push({name,args});
  if(name==='ai_market_context')return {data:structuredClone(context),error:null};
  if(name==='save_ai_market_context'){
   if(saveError)return {data:null,error:{message:'unavailable'}};
   Object.assign(context.windows,args.p_windows);Object.assign(context.health,args.p_health);return {data:null,error:null};
  }
  if(name==='persist_web_news_research')return {data:{generation_id:args.p_generation_id,request_key:webKey,market:'forex',report:args.p_report,sources:args.p_sources,
   as_of:new Date(now).toISOString(),expires_at:new Date(now+1800000).toISOString()},error:null};
  throw Error('Unexpected RPC: '+name);
 }};
 return {db,program,context,tables,rpcs,events,setReadError(){readError=true;},setSaveError(){saveError=true;},setWebKey(key:string){webKey=key;}};
}
const noFetch:typeof fetch=async()=>{throw Error('Unexpected external fetch');};

test('both editorial markets reuse all 10+4 native windows without old feeds, account reads or extra market requests',async()=>{
 const f=fixture(),inputs:any[]=[];
 const generate:IntelligenceGenerator=async(db,request)=>{inputs.push(request.input);return fixtureIntelligenceGenerator(db,request);};
 const crypto=await generateIntelligence(f.db as never,'morning_brief',{now,fetcher:noFetch,generate});
 const forex=await generateForexIntelligence(f.db as never,'morning_brief',now,{fetcher:noFetch,generate});
 assert.equal(crypto.status,'generated');assert.equal(forex.status,'generated');assert.equal(inputs.length,2);
 assert.deepEqual(crypto.symbols,symbols.slice(0,10));assert.deepEqual(forex.symbols,symbols.slice(10));
 for(const output of [crypto,forex]){
  assert.equal(output.metadata.signal_feed,BYBIT_IDENTITY);assert.equal(output.metadata.price_basis,BYBIT_BASIS);
  assert.deepEqual(output.metadata.source_use,{kind:'COMMERCIAL'});assert.equal((output.metadata.market_acquisition as any).weight,0);
  assert.equal((output.metadata.market_acquisition as any).cacheWindows,output.symbols.length);
  const candles=(output.metadata.analysis_input_evidence as any[]).filter(e=>e.kind==='CLOSED_CANDLES');
  assert.equal(candles.length,output.symbols.length);
  for(const evidence of candles){assert.equal(evidence.source,'BYBIT_LINEAR_KLINES');assert.equal(new URL(evidence.url).hostname,'api.bybit.com');
   assert.equal(evidence.observedAt,new Date(open).toISOString());assert.equal(evidence.facts.priceBasis,BYBIT_BASIS);}
  assert.doesNotMatch(JSON.stringify(output),/BINANCE|OANDA|tracked_setups|candidate|private-era-plan/);
 }
 const pepe=(crypto.metadata.analysis_input_evidence as any[]).find(e=>e.symbol==='PEPEUSDT');
 assert.equal(new URL(pepe.url).searchParams.get('symbol'),'1000PEPEUSDT');assert.equal(pepe.facts.nativeSymbol,'1000PEPEUSDT');
 assert.deepEqual(editorialDestinations(intelligencePublication(crypto,'vip',now)),['vip_crypto']);
 assert.deepEqual(editorialDestinations(intelligencePublication(forex,'vip',now)),['vip_forex_gold']);
 assert.ok(f.tables.every(t=>['ai_opportunity_program','ai_opportunity_roster','intelligence_events'].includes(t)));
 assert.ok(f.rpcs.every(r=>r.name==='ai_market_context'));
});

test('current source permission is checked before cached publication, news research and analysis',async()=>{
 for(const setup of [
  (f:ReturnType<typeof fixture>)=>{f.program.source_use={kind:'PRIVATE_OWNER_DEMO',scopeId:'00000000-0000-4000-8000-000000000001'};},
  (f:ReturnType<typeof fixture>)=>{f.context.sourceUse={kind:'PRIVATE_OWNER_DEMO',scopeId:'00000000-0000-4000-8000-000000000001'};},
  (f:ReturnType<typeof fixture>)=>{f.context.rights.BYBIT=false;},
  (f:ReturnType<typeof fixture>)=>{f.program.enabled_markets=['crypto'];},
  (f:ReturnType<typeof fixture>)=>{f.setReadError();},
 ]){
  const f=fixture();f.events.push(await fixtureGroundedOutput({now,market:'forex',kind:'news_digest'}));setup(f);let paid=0;
  const output=await generateForexIntelligence(f.db as never,'news_digest',now,{fetcher:noFetch,
   generate:async()=>{paid++;throw Error('Forbidden paid call');},webResearch:async()=>{paid++;throw Error('Forbidden research');}});
  assert.equal(paid,0);assert.equal(output.status,'partial');assert.equal(output.summary,'');
  assert.match((output.metadata.analysis as any).holdReason,/^INTELLIGENCE_(?:COMMERCIAL_SOURCE|BYBIT_PERMISSION)_REQUIRED$|^INTELLIGENCE_(?:MARKET_NOT_ENABLED|SOURCE_CONFIGURATION_UNAVAILABLE)$/);
  assert.throws(()=>intelligencePublication(output,'vip',now));
 }
});

test('a current native cached report is shared, but older venue and private-era reports are never relabelled',async()=>{
 const f=fixture();let generated=0;
 const generate:IntelligenceGenerator=async(db,request)=>{generated++;return fixtureIntelligenceGenerator(db,request);};
 const first=await generateIntelligence(f.db as never,'morning_brief',{now,fetcher:noFetch,generate});f.events.push(first);
 const reused=await generateIntelligence(f.db as never,'morning_brief',{now,fetcher:noFetch,generate});
 assert.equal(reused.event_id,first.event_id);assert.equal(reused.metadata.analysis_cache_hit,true);assert.equal(generated,1);
 f.events[0]=await fixtureGroundedOutput({now});
 const replaced=await generateIntelligence(f.db as never,'morning_brief',{now,fetcher:noFetch,generate});
 assert.equal(replaced.status,'generated');assert.equal(generated,2);assert.notEqual(replaced.event_id,f.events[0].event_id);
 f.events[0]={...first,metadata:{...first.metadata,source_use:{kind:'PRIVATE_OWNER_DEMO',scopeId:'00000000-0000-4000-8000-000000000001'}}};
 await generateIntelligence(f.db as never,'morning_brief',{now,fetcher:noFetch,generate});assert.equal(generated,3);
 assert.equal((f.events[0].metadata.source_use as any).kind,'PRIVATE_OWNER_DEMO');
 // The real shared reservation may already own this hour's request key. Keep
 // that budget/idempotency decision: a rejected old cache is never a fallback.
 const reserved=await generateIntelligence(f.db as never,'morning_brief',{now,fetcher:noFetch,
  generate:async()=>{throw Error('AI_REQUEST_ALREADY_RESERVED');}});
 assert.equal(reserved.status,'partial');assert.equal(reserved.summary,'');assert.equal((reserved.metadata.analysis as any).holdReason,'AI_REQUEST_ALREADY_RESERVED');
 assert.equal((f.events[0].metadata.source_use as any).kind,'PRIVATE_OWNER_DEMO');
});

test('rolled windows acquire exact Bybit deltas, retain original candle clocks, and persist only changed windows',async()=>{
 const f=fixture(),key='BYBIT:BTCUSDT:1h';f.context.windows[key]={open:open-hour,rows:raw(open-hour)};
 const calls:URL[]=[];
 const fetcher:typeof fetch=async(input,init)=>{
  const url=new URL(String(input));calls.push(url);assert.equal(url.hostname,'api.bybit.com');assert.equal(url.pathname,'/v5/market/kline');
  assert.equal(url.searchParams.get('category'),'linear');assert.equal(url.searchParams.get('symbol'),'BTCUSDT');
  assert.equal(url.searchParams.get('interval'),'60');assert.equal(url.searchParams.get('limit'),'2');assert.equal(init?.redirect,'error');
  assert.equal(init?.method,'GET');assert.equal(init?.headers,undefined);
  return new Response(JSON.stringify({retCode:0,time:now,result:{category:'linear',symbol:'BTCUSDT',list:raw().slice(0,2)}}));
 };
 const result=await generateIntelligence(f.db as never,'market_wrap',{now,fetcher,generate:fixtureIntelligenceGenerator});
 assert.equal(result.status,'generated');assert.equal(calls.length,1);assert.equal((result.metadata.market_acquisition as any).weight,1);
 const save=f.rpcs.find(r=>r.name==='save_ai_market_context')!;assert.deepEqual(Object.keys(save.args.p_windows),[key]);assert.deepEqual(save.args.p_health,{});
 assert.equal((result.metadata.snapshots as any[])[0].observedAt,new Date(open).toISOString());
 const missingReceipt=fixture();missingReceipt.context.windows[key]={open:open-hour,rows:raw(open-hour)};missingReceipt.setSaveError();
 const unpersisted=await generateIntelligence(missingReceipt.db as never,'market_wrap',{now,fetcher,generate:async()=>{throw Error('No unrecorded source generation');}});
 assert.equal(unpersisted.status,'partial');assert.equal((unpersisted.metadata.analysis as any).holdReason,'INTELLIGENCE_MARKET_RECEIPT_UNAVAILABLE');
 const fail=fixture();for(const key of ['BYBIT:BTCUSDT:1h','BYBIT:ETHUSDT:1h'])fail.context.windows[key]={open:open-hour,rows:raw(open-hour)};
 let paid=0;
 const stale:typeof fetch=async(input)=>new Response(JSON.stringify({retCode:0,time:now,result:{category:'linear',symbol:new URL(String(input)).searchParams.get('symbol'),list:raw(open-hour).slice(0,2)}}));
 const held=await generateIntelligence(fail.db as never,'morning_brief',{now,fetcher:stale,generate:async()=>{paid++;throw Error('No stale generation');}});
 assert.equal(paid,0);assert.equal(held.status,'partial');assert.ok((held.metadata.missing_symbols as string[]).includes('BTCUSDT'));
});

test('an editorial rate limit persists its new provider hold even when no window changed',async()=>{
 for(const status of [429,200]){
  const f=fixture(),key='BYBIT:BTCUSDT:1h';f.context.windows[key]={open:open-hour,rows:raw(open-hour)};
  const source=await selectBybitIntelligenceSource(f.db,'crypto');assert.ok(source);assert.equal(source.holdReason,null);
  let calls=0;
  const fetcher:typeof fetch=async(input)=>{calls++;assert.equal(new URL(String(input)).pathname,'/v5/market/kline');
   return Response.json({retCode:10006},{status,headers:{'Retry-After':'120'}});};
  const result=await acquireBybitIntelligence(f.db,source,()=>now,fetcher);
  assert.equal(calls,1);assert.equal(result.acquisition.changedWindows,0);assert.equal(result.failures.length,1);
  const saves=f.rpcs.filter(r=>r.name==='save_ai_market_context');assert.equal(saves.length,1);
  assert.deepEqual(saves[0].args.p_windows,{});
  assert.deepEqual(saves[0].args.p_health.BYBIT,{status:'DEGRADED',calls:{kline:1},weight:1,
   blockedUntil:now+120000,failures:1,reason:'MARKET_RATE_LIMIT',lastGood:0});
  assert.deepEqual(f.context.health.BYBIT,saves[0].args.p_health.BYBIT);
  // A second worker obtains the saved hold and must not repeat the missing read.
  const next=await selectBybitIntelligenceSource(f.db,'crypto');assert.ok(next);
  await acquireBybitIntelligence(f.db,next,()=>now+1000,fetcher);
  assert.equal(calls,1);assert.equal(f.rpcs.filter(r=>r.name==='save_ai_market_context').length,1);
 }
});

test('a saved provider cooldown prevents editorial HTTP and is not cleared by partial cached coverage',async()=>{
 const f=fixture(),key='BYBIT:BTCUSDT:1h';f.context.windows[key]={open:open-hour,rows:raw(open-hour)};
 const prior={status:'UNAVAILABLE',calls:{kline:7},weight:7,blockedUntil:now+600000,failures:4,
  reason:'MARKET_ACCESS_DENIED',lastGood:open};f.context.health.BYBIT=structuredClone(prior);
 const source=await selectBybitIntelligenceSource(f.db,'crypto');assert.ok(source);
 let calls=0;const fetcher:typeof fetch=async()=>{calls++;throw Error('Cooldown forbids provider acquisition');};
 const result=await acquireBybitIntelligence(f.db,source,()=>now,fetcher);
 assert.equal(calls,0);assert.equal(result.failures.length,1);assert.equal(result.acquisition.cacheWindows,9);
 assert.deepEqual(result.acquisition.calls,{});assert.equal(result.acquisition.weight,0);
 assert.deepEqual(f.context.health.BYBIT,prior);assert.equal(f.rpcs.filter(r=>r.name==='save_ai_market_context').length,0);
});

test('healthy cached editorial windows do not issue HTTP or replace a prior provider failure with healthy scanner status',async()=>{
 const f=fixture(),prior={status:'DEGRADED',calls:{kline:3},weight:3,blockedUntil:now+60000,failures:3,
  reason:'MARKET_RATE_LIMIT',lastGood:open};f.context.health.BYBIT=structuredClone(prior);
 const source=await selectBybitIntelligenceSource(f.db,'crypto');assert.ok(source);
 let calls=0;const fetcher:typeof fetch=async()=>{calls++;throw Error('Current windows must be reused');};
 const result=await acquireBybitIntelligence(f.db,source,()=>now,fetcher);
 assert.equal(calls,0);assert.equal(result.candles.length,10*48);assert.deepEqual(result.failures,[]);
 assert.equal(result.acquisition.cacheWindows,10);assert.equal(result.acquisition.changedWindows,0);
 assert.deepEqual(f.context.health.BYBIT,prior);assert.equal(f.rpcs.filter(r=>r.name==='save_ai_market_context').length,0);
});

test('an unpersisted editorial provider hold prevents use of otherwise cached candles',async()=>{
 const f=fixture(),key='BYBIT:BTCUSDT:1h';f.context.windows[key]={open:open-hour,rows:raw(open-hour)};f.setSaveError();
 const source=await selectBybitIntelligenceSource(f.db,'crypto');assert.ok(source);
 const result=await acquireBybitIntelligence(f.db,source,()=>now,async()=>new Response('',{status:429}));
 assert.equal(result.acquisition.changedWindows,0);assert.equal(result.holdReason,'INTELLIGENCE_MARKET_RECEIPT_UNAVAILABLE');
 assert.deepEqual(result.candles,[]);assert.equal(f.rpcs.filter(r=>r.name==='save_ai_market_context').length,1);
});

test('native news digests retain the existing paid research receipt and cite its primary sources',async()=>{
 const f=fixture(),operations:string[]=[],url='https://www.federalreserve.gov/newsevents/pressreleases/monetary20261217a.htm';
 const generate:IntelligenceGenerator=async(db,request)=>{
  operations.push(request.operation);
  if(request.operation==='web_news_research'){
   f.setWebKey(request.requestKey);
   return {text:'The cited official publication provides policy context; its date and market relevance require separate assessment.',provider:'openai',model:'fixture-model',
    responseId:'web-response',requestId:'web-request',requestKey:request.requestKey,generationId:'web-generation',inputTokens:100,outputTokens:100,totalTokens:200,
    reasoningTokens:0,cachedInputTokens:0,cacheWriteTokens:0,latencyMs:10,estimatedCostUsd:.01,generatedAt:new Date(now).toISOString(),
    webResearch:{toolCalls:1,searchCalls:1,sources:[{url,title:'Federal Reserve publication'}]}};
  }
  const response=await fixtureIntelligenceGenerator(db,request),web=(request.input as any).evidence.find((e:any)=>e.kind==='WEB_RESEARCH');
  (response.structured as any).interpretation.push({text:'The cited policy context may influence expectations; the price response remains conditional.',sourceIds:[web.id],factRefs:[]});
  return response;
 };
 const result=await generateForexIntelligence(f.db as never,'news_digest',now,{fetcher:noFetch,generate});
 assert.equal(result.status,'generated');assert.deepEqual(operations,['web_news_research','market_intelligence']);
 assert.ok(f.rpcs.some(r=>r.name==='persist_web_news_research'&&r.args.p_generation_id==='web-generation'));
 const publication=JSON.stringify(intelligencePublication(result,'vip',now));assert.match(publication,/federalreserve.gov/);assert.match(publication,/search-assisted summary/);
 assert.equal((result.metadata.web_news_research as any).generationId,'web-generation');
 assert.equal((result.metadata.analysis_input_evidence as any[]).filter(e=>e.kind==='NEWS_HEADLINE').length,0,'No model-written headline becomes a raw news source');
 const held=await generateForexIntelligence(f.db as never,'news_digest',now,{fetcher:noFetch,generate:async()=>{throw Error('Forbidden analysis');},webResearch:async()=>({state:'OFF',evidence:[]})});
 assert.equal(held.status,'partial');assert.equal((held.metadata.analysis as any).holdReason,'INTELLIGENCE_NEWS_REQUIRED');
});

test('configuration-read latency advances native source freshness while retaining the request slot',async t=>{
 const originalNow=Date.now;let current=now;Date.now=()=>current;t.after(()=>{Date.now=originalNow;});
 const f=fixture(),rpc=f.db.rpc.bind(f.db);f.context.windows['BYBIT:BTCUSDT:1h']={open:open-hour,rows:raw(open-hour)};
 f.db.rpc=async(name,args)=>{if(name==='ai_market_context')current+=60_000;return rpc(name,args);};
 let calls=0;
 const fetcher:typeof fetch=async(input)=>{calls++;return new Response(JSON.stringify({retCode:0,time:current,result:{category:'linear',
  symbol:new URL(String(input)).searchParams.get('symbol'),list:raw().slice(0,2)}}));};
 const result=await generateIntelligence(f.db as never,'morning_brief',{now,requestAt:now,fetcher,generate:fixtureIntelligenceGenerator});
 assert.equal(calls,1);assert.equal(result.status,'generated');
 assert.equal((result.metadata.analysis as any).asOf,new Date(now+60_000).toISOString());
 assert.equal((result.metadata.snapshots as any[])[0].observedAt,new Date(open).toISOString());
});
