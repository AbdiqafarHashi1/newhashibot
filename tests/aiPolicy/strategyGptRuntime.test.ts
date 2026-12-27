import {renderAiOpportunity} from '../../supabase/functions/_shared/ai-opportunity-publication.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {discoverStrategyGptOpportunities,strategyOpportunityPlan,strategyBybitMarketReasons,strategyBybitCostPolicy,strategyContextForCandidate} from '../../supabase/functions/_shared/strategy-gpt-runtime.ts';
import {buildStrategyContextInput,type StrategyContextInput,type StrategyContextResponse} from '../../supabase/functions/_shared/strategy-gpt-context.ts';
import {admitStrategyCandidate,discoverStrategyCandidates} from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
import {AI_DEFAULT_CONSUMER_CATALOG,type AiConsumerScope} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
import {aiOpportunityHash,verifyAiOpportunityPlanHash} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {scannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import {BYBIT_BASIS,BYBIT_IDENTITY,BYBIT_SOURCE,bybitBook,bybitContract} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import type {SignalForexReader} from '../../supabase/functions/_shared/signal-forex-feed.ts';
import type {AiRosterRow} from '../../supabase/functions/_shared/ai-opportunity-feed.ts';
import type {AiOpportunityPolicy} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import type {Bar} from '../../supabase/functions/_shared/vip-engine/types.ts';
import {resolveSignalRuntimeSettings} from '../../supabase/functions/_shared/signal-runtime-settings.ts';
import {instrument,ticker} from './bybitMarket.fixtures.ts';

const AT=Date.parse('2030-01-01T12:00:00Z'),NOW=AT+10000;
const W={'5m':300000,'15m':900000,'1h':3600000};
const iso=(at:number)=>new Date(at).toISOString();
const forexSource={source:'SIGNAL_FOREX_READER' as const,provider:'oanda',identity:'oanda:practice:fixture',priceBasis:'OANDA practice bid · reference price'};
const nativeSource={source:BYBIT_SOURCE,provider:'BYBIT',identity:BYBIT_IDENTITY,priceBasis:BYBIT_BASIS} as const;
const roster:AiRosterRow[]=[{market:'crypto',symbol:'BTCUSDT',source_symbol:'BTCUSDT',position:0,enabled:true},
 {market:'forex',symbol:'EURUSD',source_symbol:'EURUSD',position:1,enabled:true}];
const program:AiOpportunityPolicy={id:1,version:4,mode:'PUBLISH',source_use:{kind:'COMMERCIAL'},strategy_gpt_enabled:true,
 bybit_first:true,frames:['5m','15m','1h'],enabled_markets:['crypto','forex'],scalp_enabled:true,intraday_enabled:false,swing_enabled:false,
 max_symbols_per_pass:14,max_plans_per_run:4,daily_generation_limit:48,min_interval_seconds:3600,timeout_ms:60000,max_output_tokens:3000,free_sample_every:1,
 approved_by:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',approved_at:iso(AT-86400000),valid_until:iso(AT+86400000),
 strategy_gpt_forex_costs:{roundTripFeeBps:0,slippageBps:1,fundingBps:0,costEvidenceId:'CONFIGURED_FOREX_REFERENCE_V1'}};
const runtime=resolveSignalRuntimeSettings({revision:1,lane:'PUBLISH',source_mode:'AI_ONLY',markets:['crypto','forex'],crypto_symbol_budget:10},()=>undefined);

function bars(frame:keyof typeof W,asOf:number,forex=false):Bar[]{
 const closed=Math.floor(asOf/W[frame])*W[frame];
 const rows=Array.from({length:60},(_,i)=>({at:closed-(59-i)*W[frame],open:100,high:101,low:99,close:100,volume:100}));
 const put=(i:number,open:number,high:number,low:number,close:number)=>Object.assign(rows[i],{open,high,low,close});
 // The measured range spans a real low, with narrower interior candles.
 // A candle as large as the full range on every bar no longer has room after costs.
 if(!forex){for(let i=0;i<56;i++)rows[i].low=99.6;rows[47].low=99;}
 put(56,100.7,101.6,100.6,101.4);put(57,101.4,101.7,101.1,101.6);put(58,101.6,101.7,101.2,101.5);put(59,101.1,101.6,100.95,101.4);
 if(forex)rows.forEach(b=>{for(const field of ['open','high','low','close'] as const)b[field]=1+b[field]/1000;});
 return rows;
}
function observation(row:AiRosterRow,frame:keyof typeof W,asOf:number){
 return scannerObservation(row.source_symbol,row.market==='crypto'?'vip_crypto':'vip_forex_gold',frame,bars(frame,asOf,row.market==='forex'),
  {...(row.market==='crypto'?nativeSource:forexSource),url:null},[],asOf)!;
}
const scopesFor=(rows:AiRosterRow[]):AiConsumerScope[]=>['crypto','forex'].flatMap(market=>{
 const symbols=rows.filter(r=>r.market===market).map(r=>r.symbol);
 return symbols.length?[{profileId:market==='crypto'?'SIGNAL_CRYPTO' as const:'SIGNAL_FOREX' as const,symbols}]:[];
});
async function contextRun(rows:AiRosterRow[],asOf=NOW-600000,decision:'APPROVE'|'HOLD'='APPROVE',reviewsMissing=false,p=program){
 const observations=rows.flatMap(row=>(['5m','15m','1h'] as const).map(frame=>observation(row,frame,asOf)));
 const input=buildStrategyContextInput(observations,p,{consumerScopes:scopesFor(rows),consumerCatalog:AI_DEFAULT_CONSUMER_CATALOG},asOf);
 const input_hash=await aiOpportunityHash(input);
 const response:StrategyContextResponse={generationId:'22222222-2222-4222-8222-222222222222',responseId:'resp-actual-context',model:'fixture-model',
  generatedAt:input.asOf,inputHash:input_hash,requestKey:'ai-opportunity:'+input_hash,promptVersion:'strategy-gpt-context/v1',
  reviews:reviewsMissing?[]:rows.map(row=>({symbol:row.symbol,sourceIdentity:row.market==='crypto'?nativeSource.identity:forexSource.identity,market:row.market,
   regime:'RANGE',decision,allowedSides:decision==='APPROVE'?['buy']:[],allowedFamilies:decision==='APPROVE'?['BREAKOUT_RETEST','TREND_PULLBACK','FAILED_BREAKOUT']:[],
   allowedTracks:decision==='APPROVE'?['SCALP']:[],rank:1,reason:decision==='APPROVE'?'The observed range permits the completed retest.':'Alternating range extremes conflict with this entry.',
   evidenceIds:[input.observations.find(o=>o.symbol===row.symbol&&o.frame==='5m')!.id],invalidateBelow:null,invalidateAbove:null}))};
 return {id:'33333333-3333-4333-8333-333333333333',input_hash,policy_version:p.version,input,response,created_at:iso(asOf)};
}
type Options={roomsOnly?:boolean;rules?:boolean;trial?:'allow'|'wrong'|'off';lab?:boolean;preflight?:'divergent'|'unavailable'|'unknown';shallow?:boolean;recoveryFeed?:typeof fetch;returnPrice?:number;firstPrice?:number;sameQuote?:boolean;nativeLimit?:boolean;refresh?:'ok'|'oldBook'|'expired'|'moved'|'wrongRun'|'studyOnly'|'uncited';weakClose?:boolean;rows?:AiRosterRow[];program?:Partial<AiOpportunityPolicy>;context?:'missing'|'hold'|'empty'|'old';forexFailure?:boolean;
 nativeFailure?:boolean;nativeRights?:boolean;primaryStatus?:number;primaryQuoteStatus?:number;primaryTransportFailure?:boolean;failedSeries?:string;claim?:boolean;quoteLagMs?:number;recordDelayMs?:number;expensive?:boolean;existing?:boolean;ack?:any;accountDemandOnly?:boolean;
 contexts?:Awaited<ReturnType<typeof contextRun>>[];recordFailureMarket?:'crypto'|'forex';nativeTicker?:Partial<ReturnType<typeof ticker>>;
 flatSeries?:string;barRateLimit?:boolean;quoteRateLimit?:boolean;lateReceiptFailure?:boolean};
async function fixture(options:Options={}){
 const rows=options.rows??roster,p={...program,...options.program},calls:{name:string,args:any}[]=[],requests:string[]=[],hosts:string[]=[],records:any[]=[],admitted:any[]=[],published:string[]=[],generations:StrategyContextInput[]=[];
 let at=NOW,forexReads=0,forexQuotes=0,receiptWrites=0;
 const context=options.context==='missing'?undefined:await contextRun(rows,options.context==='old'?NOW-1860000:NOW-600000,options.context==='hold'?'HOLD':'APPROVE',options.context==='empty',p);
 if(context&&options.shallow){
  context.response.reviews[0].allowedTracks=['INTRADAY'];
  context.response.reviews[0].evidenceIds=[context.input.observations.find(o=>o.frame==='15m')!.id];
 }
 const db={from(table:string){
  const q:any={};for(const key of ['select','eq','gt','in','order','limit','single','maybeSingle'])q[key]=()=>q;
  q.then=(resolve:any)=>Promise.resolve({data:table==='ai_opportunity_program'?p:table==='ai_opportunity_roster'?rows:table==='ai_opportunity_runs'?(options.contexts??(context?[context]:[])):[],error:null}).then(resolve);return q;
 },async rpc(name:string,args:any){calls.push({name,args});
  if(name==='ai_consumer_profile_catalog')return {data:AI_DEFAULT_CONSUMER_CATALOG.profiles,error:null};
  if(name==='ai_consumer_profile_demand')return {data:{sourceUse:{kind:'COMMERCIAL'},revision:AI_DEFAULT_CONSUMER_CATALOG.revision,shadow:p.mode==='SHADOW',
   scopes:(options.accountDemandOnly?[{profileId:'PERSONAL_CRYPTO',symbols:['BTCUSDT']}]:scopesFor(rows)).map(s=>({...s,consumerCount:1,audienceCount:options.accountDemandOnly?0:1,accountCount:options.accountDemandOnly?1:0}))},error:null};
  if(options.lab&&name==='strategy_lab_context')return {data:{hours:{},feedback:[
   ['BTCUSDT','5m','buy','BREAKOUT_RETEST','TREND_UP','HOLD',9,4,5,-.18]]}};
  if(options.lab&&name==='record_strategy_lab')return {data:args.p_rows.length};
  if(name==='record_strategy_learning')return {data:{schema:'signal-learning/v1',asOf:NOW-3600000,rows:[],priorities:[]},error:null};
  if(name==='ai_market_context')return {data:{...(options.roomsOnly?{vipSignals:{schema:'vip-signals/v1',crypto:true,forex:true}}:{}),...(options.trial?{ownerVip:{schema:'owner-vip-rule/v1',authority:options.rules?'owner-rule/v1':undefined,crypto:options.trial!=='off',forex:false}}:{}),sourceUse:{kind:'COMMERCIAL'},rights:{BYBIT:options.nativeRights!==false,BINANCE:!!options.recoveryFeed||!!options.preflight},windows:{},health:{}},error:null};
  if(name==='owner_demo_preflight_status'&&options.preflight&&options.preflight!=='unknown')return {data:{bybit:'FRESH',binance:'STALE'}};
  if(name==='save_ai_market_context')return {data:null,error:++receiptWrites>1&&options.lateReceiptFailure?{message:'receipt unavailable'}:null};
  if(name==='record_strategy_gpt_candidate'){records.push(args);at+=options.recordDelayMs??0;
   if(options.recordFailureMarket===args.p_candidate.market)return {data:null,error:{message:'FIXTURE_CANDIDATE_RECEIPT_REJECTED'}};
   return {data:{candidate_key:args.p_candidate_key,candidate_hash:args.p_candidate_hash,
   context_decision:args.p_context_decision,context_reason:args.p_context_reason,opportunity_id:options.existing?'already-active':null},error:null};}
  if(name==='admit_strategy_gpt_opportunity'){admitted.push(args);return {data:options.ack??{allowed:true,opportunity_id:args.p_plan.id,created:true},error:null};}
  if(name==='publish_ai_opportunity_events'){published.push(args.p_opportunity_id);return {data:1,error:null};}
  if(name==='project_ai_opportunity_for_execution')return {data:p.mode==='PUBLISH'?1:0,error:null};
  if(name==='begin_strategy_gpt_context')return {data:options.claim?{state:'CLAIMED',run:{id:'44444444-4444-4444-8444-444444444444',claim_token:'55555555-5555-4555-8555-555555555555'}}:{state:'HELD',reason:'AI_OPPORTUNITY_DAILY_LIMIT'},error:null};
  if(name==='finish_strategy_gpt_context')return {data:{state:'COMPLETE',run_id:options.refresh==='wrongRun'?'mismatch':args.p_run_id},error:null};
  throw Error('UNEXPECTED_RPC:'+name);
 }};
 const fetcher:typeof fetch=async url=>{
  const u=new URL(String(url));requests.push(u.pathname);hosts.push(u.host);const symbol=u.searchParams.get('symbol')!,interval=u.searchParams.get('interval');
  if(u.host==='fapi.binance.com'&&options.recoveryFeed)return options.recoveryFeed(url);
  if(u.host==='demo-fapi.binance.com'&&options.preflight){
   if(options.preflight==='unavailable')return new Response('',{status:503});
   if(u.pathname.endsWith('/exchangeInfo'))return Response.json({symbols:[]});
   return Response.json({symbol,time:at,bidPrice:'99.98',askPrice:'99.99',bidQty:'10',askQty:'10'});
  }
  if(u.host==='api.bybit.com'){
   if(options.primaryTransportFailure)throw new TypeError('fixture transport unavailable');
   if(options.primaryStatus)return new Response('',{status:options.primaryStatus});
   if(options.primaryQuoteStatus&&u.pathname.endsWith('/tickers'))return new Response('',{status:options.primaryQuoteStatus});
  }
  if(options.failedSeries===symbol+':'+interval)return Response.json({retCode:0,time:at,result:{category:'linear',symbol,list:[]}});
  if(options.flatSeries===symbol+':'+interval)return Response.json({retCode:0,time:at,result:{category:'linear',symbol,
   list:Array.from({length:61},(_,i)=>[String(AT-i*300000),'161.777','161.777','161.777','161.777','0','0'])}});
  if(options.nativeLimit&&interval)return Response.json({retCode:10006});
  if(options.barRateLimit&&interval)return new Response('',{status:429,headers:{'Retry-After':'60'}});
  if(options.nativeFailure)return Response.json({retCode:10001,time:at,result:{category:'linear',symbol,list:[]}});
  if(options.quoteRateLimit&&u.pathname.endsWith('/tickers'))return new Response('',{status:429,headers:{'Retry-After':'120'}});
  let list:any[];
  if(interval){const frame=({'5':'5m','15':'15m','60':'1h'} as const)[interval as '5'|'15'|'60'],history=bars(frame,at),width=W[frame],closed=Math.floor(at/width)*width;
   if(options.shallow&&frame==='15m'){
    history.forEach((b,i)=>Object.assign(b,{open:102,close:102,low:101.6,high:i===47?104.8:102.4}));
    for(let i=55;i<=58;i++){
     const close=102-(i-54)*0.2;
     Object.assign(history[i],{open:close+0.2,close,low:close-0.2,high:close+0.4});
    }
    Object.assign(history[59],{open:101.2,close:101.4,low:100.99,high:101.45});
   }
   if(options.trial&&frame==='5m'){
    history.forEach((b,i)=>Object.assign(b,{open:100,low:99.8,high:i===49?112:100.4,close:100}));
    Object.assign(history[59],{open:100,low:98,high:101.5,close:101.4});
   }
   if(options.weakClose&&frame==='5m')history[59].high=102;
   const current={at:closed+width,open:101.4,high:101.5,low:101.3,close:101.4,volume:100};
   list=[current,...history.slice().reverse()].map(b=>[String(b.at-width),String(b.open),String(b.high),String(b.low),String(b.close),String(b.volume),'10000']);
  }else if(u.pathname.endsWith('instruments-info'))list=[instrument(symbol)];
  else {const price=options.firstPrice!==undefined?(records.length?options.returnPrice??options.firstPrice:options.firstPrice):options.expensive||options.refresh==='moved'&&generations.length>0?102.3:101.4;list=[{...ticker(symbol,at),bid1Price:String(price-0.01),ask1Price:String(price),markPrice:String(price),...options.nativeTicker}];}
  return Response.json({retCode:0,time:options.sameQuote?NOW:at-(interval?0:options.quoteLagMs??0),result:{category:'linear',symbol,list}});
 };
 const forexReader:SignalForexReader={...forexSource,configurationError:options.forexFailure?'SIGNAL_FOREX_FEED_ID_REQUIRED':null,
  async load(symbol,frame){forexReads++;const width=W[frame as keyof typeof W];return {error:null,source:'oanda_practice_bid:fixture',
   candles:bars(frame as keyof typeof W,at,true).map(b=>({symbol,market_type:'forex',timeframe:frame,open_time:iso(b.at-width),open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume,source:'oanda_practice_bid:fixture'})),
   lineage:{feed_identity:forexSource.identity,last_update_at:iso(at-1000),bid:1.1014,ask:1.10142,market_open:true,stale:false}};},
  async freshQuote(symbol){forexQuotes++;return {provider:forexSource.provider,identity:forexSource.identity,priceBasis:forexSource.priceBasis,symbol,
   observedAt:iso(at-(options.quoteLagMs??1000)),bid:1.1014,ask:1.10142,spreadBps:(1.10142-1.1014)/1.1014*10000};}
 };
 const run=(hooks:{rankedVip?:boolean;notify?:()=>Promise<unknown>;onDrain?:()=>void}={})=>discoverStrategyGptOpportunities(db,{rankedVip:hooks.rankedVip,now:()=>at,sleep:async ms=>{at+=ms;},fetcher,forexReader,notify:hooks.notify,drain:async()=>{calls.push({name:'drain_ai',args:{}});hooks.onDrain?.()},runtime:{...runtime,lane:p.mode==='SHADOW'?'SHADOW':'PUBLISH'},
  generate:async(_db,input)=>{generations.push(input);
   const response=(await contextRun(rows,at,'APPROVE',false,p)).response;
   if(options.refresh){
    at+=options.refresh==='expired'?80000:options.refresh==='oldBook'?0:5000;
    response.inputHash=await aiOpportunityHash(input);
    response.requestKey='ai-opportunity:'+response.inputHash;
    response.generatedAt=iso(at);
    for(const review of response.reviews){
     review.study='SCALP:buy';
     review.setups=[options.refresh==='studyOnly'?'SCALP:TREND_PULLBACK:buy':'SCALP:BREAKOUT_RETEST:buy'];
     if(options.shallow){
      review.allowedTracks=['INTRADAY'];review.study='NONE';
      review.setups=[options.refresh==='studyOnly'?'INTRADAY:TREND_PULLBACK:buy':'INTRADAY:FAILED_BREAKOUT:buy'];
      review.evidenceIds=[input.observations.find(o=>o.frame==='15m')!.id];
     }
     if(options.trial&&options.trial!=='off'){
      review.allowedFamilies=['LIQUIDITY_SWEEP_REVERSAL'];
      review.setups=[options.trial==='allow'?'SCALP:LIQUIDITY_SWEEP_REVERSAL:buy':'SCALP:LIQUIDITY_SWEEP_REVERSAL:sell'];
      review.evidenceIds=[input.observations.find(o=>o.frame==='5m')!.id];
     }
     if(options.refresh==='uncited')review.evidenceIds=[input.observations.find(o=>o.frame==='1h')!.id];
    }
   }
   return {response,generation:{} as any,...(options.lab?{hypotheses:[{symbol:'BTCUSDT',track:'SCALP' as const,idea:'BREAKOUT_SELL'}]}:{})};}});
 return {run,db,p,context,calls,requests,hosts,records,admitted,published,generations,forexReads:()=>forexReads,forexQuotes:()=>forexQuotes};
}

test('owner sandbox preflight stays diagnostic and private across divergent quotes, outages and unsupported RPCs',async()=>{
 const base=await fixture({rows:[roster[0]]});await base.run();
 for(const preflight of ['divergent','unavailable','unknown'] as const){
  const f=await fixture({rows:[roster[0]],preflight}),out=await f.run();
  assert.equal(out.created,1,JSON.stringify(out));assert.equal(f.published.length,1);
  assert.equal(f.hosts.filter(h=>h==='api.bybit.com').length,base.hosts.length);
  assert.equal(f.hosts.filter(h=>h==='demo-fapi.binance.com').length,preflight==='unknown'?0:2);
  const record=f.records.find(r=>r.p_admission.preflight)?.p_admission;
  assert.equal(record?.eligible,true);assert.equal(record.preflight.bybit.status,'SOURCE_BOOK');
  assert.equal(record.preflight.binance.status,preflight==='divergent'?'BASIS':preflight==='unknown'?'NOT_CHECKED':'UNAVAILABLE');
  assert.equal(JSON.stringify(f.admitted).includes('demo-preflight'),false);
  assert(await verifyAiOpportunityPlanHash(f.admitted[0].p_plan));
  assert(f.calls.findIndex(r=>r.name==='owner_demo_preflight_status')<f.calls.findIndex(r=>r.name==='admit_strategy_gpt_opportunity'));
 }
});

test('official same-venue backup restores actual Strategy+GPT publication and exact Bybit projection',async()=>{
 for(const failure of [{primaryStatus:503},{primaryTransportFailure:true}]){
  const f=await fixture({rows:[roster[0]],...failure,context:'old',claim:true}),out=await f.run();
  assert.equal(out.created,1,JSON.stringify(out));assert.equal(f.published.length,1);assert.equal(f.generations.length,1);
  const plan=f.admitted[0].p_plan;assert(await verifyAiOpportunityPlanHash(plan));
  assert.equal(plan.source.source,BYBIT_SOURCE);assert.equal(plan.source.provider,'BYBIT');assert.equal(plan.source.identity,BYBIT_IDENTITY);
  assert.equal(plan.source.priceBasis,BYBIT_BASIS);assert.equal(plan.sourceSymbol,'BTCUSDT');
  assert.equal(f.calls.filter(c=>c.name==='project_ai_opportunity_for_execution').length,1);
  assert(f.hosts.includes('api.bybit.com'));assert(f.hosts.includes('api.bytick.com'));assert(f.hosts.every(h=>['api.bybit.com','api.bytick.com'].includes(h)));
  const health=f.calls.filter(c=>c.name==='save_ai_market_context').map(c=>c.args.p_health.BYBIT);
  assert(health.every(h=>h.status==='FALLBACK_HEALTHY'&&h.reason===null));
  assert.equal(health[0].calls['api.bytick.com/kline'],3);
  assert.equal(health.at(-1).calls['api.bytick.com/tickers'],1);assert.equal(health.at(-1).calls['api.bytick.com/instruments-info'],1);
  assert.equal(health.reduce((n,h)=>n+h.weight,0),f.requests.length);
  assert(f.generations[0].observations.every(o=>o.source===BYBIT_SOURCE&&o.provider==='BYBIT'&&o.identity===BYBIT_IDENTITY));
 }
});

test('access and rate holds never try the official backup or publish from incomplete evidence',async()=>{
 for(const primaryStatus of [403,429,451]){
  const f=await fixture({rows:[roster[0]],primaryStatus}),out=await f.run();
  assert.equal(out.created,0);assert.equal(f.published.length,0);assert.equal(f.hosts.includes('api.bytick.com'),false);
  const health=f.calls.find(c=>c.name==='save_ai_market_context')!.args.p_health.BYBIT;
  assert.equal(health.reason,primaryStatus===429?'MARKET_RATE_LIMIT':'MARKET_ACCESS_DENIED');assert(health.blockedUntil>NOW);
 }
});

test('late fresh-quote failover preserves publication and checkpoints backup status without recounting candles',async()=>{
 const f=await fixture({rows:[roster[0]],primaryQuoteStatus:503}),out=await f.run();
 assert.equal(out.created,1);assert.equal(f.published.length,1);
 const health=f.calls.filter(c=>c.name==='save_ai_market_context').map(c=>c.args.p_health.BYBIT);
 assert.equal(health.length,2);assert.equal(health[0].status,'PRIMARY_HEALTHY');assert.equal(health[1].status,'FALLBACK_HEALTHY');
 assert.equal(health[0].calls.kline,3);assert.equal(health[1].calls.kline,undefined);assert.equal(health[1].calls['api.bytick.com/tickers'],1);
 assert.equal(health[0].weight+health[1].weight,f.requests.length);assert.equal(health[1].reason,null);
});

test('a missing instrument/frame leaves unrelated actual candidates and GPT observations available',async()=>{
 const f=await fixture({failedSeries:'BTCUSDT:5',context:'old',claim:true}),out=await f.run();
 assert.deepEqual(out.coverage.feeds,{crypto:1,forex:1,zeroAtr:[]});
 assert.equal(out.created,1);assert.equal(f.admitted[0].p_plan.market,'forex');assert.equal(f.published.length,1);
 assert(out.coverage.failed.some(s=>s.startsWith('BTCUSDT:5m:')));assert.equal(out.coverage.available,2);
 const observations=f.generations[0].observations;
 assert(!observations.some(o=>o.symbol==='BTCUSDT'&&o.frame==='5m'));
 assert(observations.some(o=>o.symbol==='BTCUSDT'&&o.frame==='15m'));assert(observations.some(o=>o.symbol==='EURUSD'&&o.frame==='5m'));
 assert.equal(f.hosts.includes('api.bytick.com'),false,'invalid candle evidence is not a transport outage');
});

test('flat native Forex 5m is a zero-ATR hold, not a failed feed or an entry; true errors stay visible',async()=>{
 const rows=[roster[0],{...roster[1],symbol:'USDJPYUSDT',source_symbol:'USDJPYUSDT'}];
 for(const failedSeries of [undefined,'BTCUSDT:5']){
  const f=await fixture({rows,flatSeries:'USDJPYUSDT:5',failedSeries,context:'missing'}),out=await f.run();
  assert.deepEqual(out.coverage.feeds,{crypto:1,forex:1,zeroAtr:['USDJPYUSDT:5m']});
  assert.equal(out.holds.BYBIT_ZERO_ATR,1);
  assert.equal(out.coverage.failed.length,failedSeries?1:0);
  if(failedSeries)assert.match(out.coverage.failed[0],/^BTCUSDT:5m:/);
  const inputs=f.calls.find(c=>c.name==='record_strategy_learning')!.args.p_windows;
  assert.deepEqual(inputs.filter((o:any)=>o.symbol==='USDJPYUSDT').map((o:any)=>o.frame),['15m','1h']);
  assert(!f.records.some(r=>r.p_candidate.sourceSymbol==='USDJPYUSDT'&&r.p_candidate.timeframe==='5m'));
  assert.equal(f.calls.find(c=>c.name==='save_ai_market_context')!.args.p_health.BYBIT.status,failedSeries?'DEGRADED':'PRIMARY_HEALTHY');
  assert.equal(out.candles,failedSeries?300:360);
 }
});

test('cached candidates are admitted and enqueue only ACTIVE before any paid context refresh',async()=>{
 const f=await fixture({context:'old',claim:true}),out=await f.run();
 assert.equal(out.status,'COMPLETE',JSON.stringify(out));assert.equal(out.created,2,JSON.stringify(out));assert.equal(out.confirmed,2);
 assert.equal(f.forexQuotes(),1);assert.equal(f.generations.length,1);assert.equal(out.context.state,'REFRESHED');
 assert.equal(f.generations[0].learning?.asOf,NOW-3600000);
 const refresh=f.calls.findIndex(c=>c.name==='begin_strategy_gpt_context');
 const batch=f.calls.findIndex(c=>c.name==='record_strategy_learning');
 assert(batch>0&&batch<refresh);assert(f.calls[batch].args.p_windows.every((w:any)=>w.bars.length===6));
 assert(f.calls.filter(c=>c.name==='publish_ai_opportunity_events').every(c=>f.calls.indexOf(c)<refresh));
 for(const args of f.admitted){assert.equal(args.p_plan.origin,'STRATEGY_GPT');assert.equal(args.p_event.type,'ACTIVE');assert.equal(args.p_state.status,'ACTIVE');
  assert.equal(args.p_plan.collaboration.contextRunId,f.context!.id);assert.equal(args.p_plan.provenance.responseId,f.context!.response.responseId);
  assert.equal(args.p_plan.provenance.generatedAt,f.context!.response.generatedAt);assert.equal(args.p_plan.collaboration.candidateCreatedAt,iso(NOW));
  assert.deepEqual(args.p_plan.consumerProfile.profileIds,[args.p_plan.market==='crypto'?'SIGNAL_CRYPTO':'SIGNAL_FOREX']);assert(await verifyAiOpportunityPlanHash(args.p_plan));}
 assert(f.records.find(r=>r.p_candidate.market==='crypto').p_admission.marketEvidence);
 assert.equal(f.records.find(r=>r.p_candidate.market==='forex').p_admission.marketEvidence,null);
 const projections=f.calls.filter(c=>c.name==='project_ai_opportunity_for_execution');
 assert.equal(projections.length,f.admitted.filter(a=>a.p_plan.source.source===BYBIT_SOURCE).length);
 assert(projections.every(c=>f.admitted.some(a=>a.p_plan.id===c.args.p_opportunity_id&&a.p_plan.source.source===BYBIT_SOURCE)));
 const drain=f.calls.findIndex(c=>c.name==='drain_ai');assert(drain>0&&drain<refresh);
 assert(f.calls.filter(c=>c.name==='project_ai_opportunity_for_execution').every(c=>f.calls.indexOf(c)<drain));
 assert(!f.calls.some(c=>/begin_ai_opportunity_generation/.test(c.name)));
 assert(f.generations[0].consumerScopes.every(s=>s.profileId.startsWith('SIGNAL_')));
});

test('missing, empty and HOLD context never defaults to approval or publishes after an in-pass refresh',async()=>{
 for(const context of ['missing','empty','hold'] as const){
  const f=await fixture({context,claim:true}),out=await f.run();assert(out.candidates>0);assert.equal(out.created,0,JSON.stringify(out));
  assert.equal(f.admitted.length,0);assert.equal(f.published.length,0);assert(f.records.every(r=>r.p_context_decision==='HOLD'));
  assert.equal(f.generations.length,context==='missing'?1:0);
 }
});

test('cost failure, delayed quotes and missing explicit Forex costs remain holds without publication',async()=>{
 for(const options of [
  {rows:[roster[0]],expensive:true},
  {rows:[roster[1]],quoteLagMs:30001},
  {rows:[roster[1]],recordDelayMs:31000},
  {rows:[roster[1]],program:{strategy_gpt_forex_costs:null}},
 ]){const f=await fixture(options),out=await f.run();assert(out.candidates>0);assert.equal(out.created,0,JSON.stringify(out));assert.equal(f.published.length,0);assert.equal(f.admitted.length,0);}
 const f=await fixture({rows:[roster[1]],quoteLagMs:1000}),out=await f.run();
 assert.equal(out.created,1,JSON.stringify(out));assert(Date.parse(f.admitted[0].p_state.entryObservedAt)<Date.parse(f.admitted[0].p_plan.collaboration.candidateCreatedAt));
 assert.equal(f.admitted[0].p_state.entryObservedAt,iso(NOW-1000));
});

test('a missing Forex feed cannot starve crypto; failed or unlicensed Bybit cannot starve configured Forex',async()=>{
 for(const options of [{forexFailure:true},{nativeFailure:true},{nativeRights:false}]){
  const f=await fixture(options),out=await f.run();assert.equal(out.created,1,JSON.stringify(out));assert.equal(out.coverage.available,1);
  assert.deepEqual(out.coverage.feeds,{crypto:options.forexFailure?1:0,forex:options.forexFailure?0:1,zeroAtr:[]});
  assert(out.coverage.failed.length>0);assert.equal(f.admitted[0].p_plan.market,options.forexFailure?'crypto':'forex');
  if(options.nativeRights===false)assert.equal(f.requests.length,0);
 }
});

test('only exact committed acknowledgments count and already admitted candidates are not re-published',async()=>{
 for(const ack of [{allowed:false,reason:'SYMBOL_ALREADY_ACTIVE'},{allowed:true,opportunity_id:'wrong'},{allowed:true},{}]){
  const f=await fixture({rows:[roster[0]],ack}),out=await f.run();assert.equal(out.created,0);assert.equal(out.confirmed,0);assert.equal(f.published.length,0);
 }
 const f=await fixture({existing:true}),out=await f.run();assert.equal(out.created,0);assert.equal(f.admitted.length,0);assert.equal(f.published.length,0);
});

test('saved symbol acquisition budget and signal-only demand are enforced before network',async()=>{
 const bounded=await fixture({program:{max_symbols_per_pass:1}}),out=await bounded.run();assert.equal(out.coverage.requested,1);assert.equal(out.coverage.available,1);
 const accounts=await fixture({rows:[roster[0]],accountDemandOnly:true}),held=await accounts.run();
 assert.equal(held.reason,'STRATEGY_GPT_NO_SIGNAL_DEMAND');assert.equal(accounts.requests.length,0);assert.equal(accounts.records.length,0);
 const off=await fixture({program:{strategy_gpt_enabled:false}});assert.equal((await off.run()).status,'OFF');assert.equal(off.requests.length,0);
});

test('fresh quote throttling after successful candles is persisted at exit without counting candle calls twice',async()=>{
 const f=await fixture({rows:[roster[0]],quoteRateLimit:true}),out=await f.run();
 assert.equal(out.coverage.available,1);assert.equal(out.created,0);assert.equal(f.published.length,0);
 const saves=f.calls.filter(c=>c.name==='save_ai_market_context');assert.equal(saves.length,2);
 assert.equal(saves[0].args.p_health.BYBIT.reason,null);assert.equal(saves[0].args.p_health.BYBIT.calls.kline,3);
 const final=saves[1].args.p_health.BYBIT;
 assert.equal(final.reason,'MARKET_RATE_LIMIT');assert.equal(final.blockedUntil,NOW+120000);assert.equal(final.failures,1);
 assert.equal(final.status,'DEGRADED');assert.equal(final.calls.kline,undefined);assert.equal(final.calls.tickers,1);assert.equal(final.calls['instruments-info'],1);
 assert.equal(saves[0].args.p_health.BYBIT.weight+final.weight,f.requests.length);assert.deepEqual(saves[1].args.p_windows,{});
 assert.equal(f.calls.at(-2)!.name,'save_ai_market_context');
 assert.equal(f.calls.at(-1)!.name,'record_strategy_learning');
 assert.equal(f.calls.at(-1)!.args.p_misses.length,1);
});

test('late receipt outage is visible without undoing a committed signal or retrying its publication',async()=>{
 const f=await fixture({rows:[roster[0]],lateReceiptFailure:true}),out=await f.run();
 assert.equal(out.created,1);assert.equal(out.confirmed,1);assert.equal(out.holds.AI_MARKET_RECEIPT_FAILED,1);
 assert.equal(f.admitted.length,1);assert.equal(f.published.length,1);assert.equal(f.generations.length,0);
 assert.equal(f.calls.filter(c=>c.name==='save_ai_market_context').length,2);
});

test('a fresh quote cooldown is shared before a slow paid context refresh can start',async()=>{
 const f=await fixture({rows:[roster[0]],quoteRateLimit:true,context:'old',claim:true});await f.run();
 const saves=f.calls.map((call,index)=>({call,index})).filter(x=>x.call.name==='save_ai_market_context');
 assert.equal(saves.length,2);assert.equal(saves[1].call.args.p_health.BYBIT.reason,'MARKET_RATE_LIMIT');
 assert(saves[1].index<f.calls.findIndex(c=>c.name==='begin_strategy_gpt_context'));
});

test('cached context nearing expiry shortens the plan window without discarding a valid current setup',async()=>{
 const row=roster[0],o=observation(row,'5m',NOW),candidate=discoverStrategyCandidates(o,{now:NOW,tracks:['SCALP']}).candidates[0];
 const run=await contextRun([row],NOW-44*60000);
 const q={sourceSymbol:candidate.sourceSymbol,provider:candidate.source.provider,identity:candidate.source.identity,priceBasis:candidate.source.priceBasis,
  observedAt:NOW,bid:101.39,ask:101.4,tickSize:0.01};
 const admission=admitStrategyCandidate(candidate,q,{roundTripFeeBps:11,slippageBps:5,fundingBps:0,spreadReserveFraction:1,costEvidenceId:'explicit',minimumNetRewardR:1,maximumSpreadBps:10,maximumAdverseAtr:0.5,quoteMaxAgeMs:15000},NOW);
 const plan=await strategyOpportunityPlan(candidate,o,admission,run,{reason:'Observed range context supports the completed retest.',rank:1},program,AI_DEFAULT_CONSUMER_CATALOG,NOW);
 assert.equal(plan.expiresAt,run.input.contextExpiresAt);assert.equal(plan.decision!.rankExpiresAt,plan.expiresAt);
 assert(Date.parse(plan.expiresAt)<candidate.entryExpiresAt);assert(await verifyAiOpportunityPlanHash(plan));
});

test('native market checks preserve source depth, notional, mark and actual funding assumptions before receipt admission',()=>{
 const o=observation(roster[0],'5m',NOW),c=discoverStrategyCandidates(o,{now:NOW,tracks:['SCALP']}).candidates[0];
 const book=bybitBook(bybitContract(c.sourceSymbol,instrument(c.sourceSymbol)),
  {...ticker(c.sourceSymbol,NOW),bid1Price:'101.39',ask1Price:'101.4',markPrice:'101.4'},NOW,NOW);
 const policy=strategyBybitCostPolicy(c,book,NOW),original=structuredClone({c,book,policy});
 assert.deepEqual(strategyBybitMarketReasons(c,book,policy,NOW),[]);
 assert.equal(policy.fundingBps,1);
 assert.equal(strategyBybitCostPolicy(c,{...book,nextFunding:NOW+2*3600000},NOW).fundingBps,0);
 assert.deepEqual(strategyBybitMarketReasons(c,{...book,askSize:0.001},policy,NOW),['STRATEGY_ENTRY_DEPTH_LIMIT']);
 assert.deepEqual(strategyBybitMarketReasons(c,{...book,askSize:0.02},policy,NOW),['STRATEGY_ENTRY_DEPTH_LIMIT']);
 assert.deepEqual(strategyBybitMarketReasons({...c,side:'sell'},{...book,bidSize:0.001},policy,NOW),['STRATEGY_ENTRY_DEPTH_LIMIT']);
 assert.deepEqual(strategyBybitMarketReasons(c,book,{...policy,fundingBps:31},NOW),['STRATEGY_FUNDING_COST_LIMIT']);
 assert.deepEqual(strategyBybitMarketReasons(c,{...book,mark:book.ask*1.01},policy,NOW),['STRATEGY_MARK_PRICE_DIVERGENCE']);
 assert.deepEqual({c,book,policy},original);
});

test('the existing weekend hold applies to Forex Swing without blocking crypto Swing',()=>{
 const friday=Date.parse('2030-01-04T12:00:10Z');
 const fx=scannerObservation('XAUUSDT','vip_forex_gold','1h',bars('1h',friday),{...nativeSource,url:null},[],friday)!;
 const crypto=observation(roster[0],'1h',friday);
 const find=(o:typeof fx)=>discoverStrategyCandidates(o,{now:friday,tracks:['SWING']}).candidates[0];
 for(const c of [find(fx),find(crypto)]){
  assert(c);
  const q=bybitBook(bybitContract(c.sourceSymbol,instrument(c.sourceSymbol)),
   {...ticker(c.sourceSymbol,friday),bid1Price:'101.39',ask1Price:'101.4',markPrice:'101.4'},friday,friday);
  const reasons=strategyBybitMarketReasons(c,q,strategyBybitCostPolicy(c,q,friday),friday);
  assert.deepEqual(reasons,c.market==='forex'?['STRATEGY_SWING_WEEKEND_RISK']:[]);
 }
});

test('thin or divergent native books become explicit candidate holds without starving configured Forex',async()=>{
 for(const [nativeTicker,reason] of [
  [{ask1Size:'0.001'},'STRATEGY_ENTRY_DEPTH_LIMIT'],
  [{ask1Size:'0.02'},'STRATEGY_ENTRY_DEPTH_LIMIT'],
  [{markPrice:'103'},'STRATEGY_MARK_PRICE_DIVERGENCE'],
  [{fundingRate:'0.01'},'STRATEGY_FUNDING_COST_LIMIT'],
 ] as const){
  const f=await fixture({nativeTicker}),out=await f.run();
  assert.equal(out.status,'COMPLETE',JSON.stringify(out));assert.equal(out.created,1,JSON.stringify(out));
  const native=f.records.find(r=>r.p_candidate.market==='crypto');
  assert(native);assert.equal(native.p_admission.eligible,false);assert(native.p_admission.reasons.includes(reason));
  assert.equal(f.admitted[0].p_plan.market,'forex');assert(out.holds[reason]>0);
 }
});

test('the newest exact source context is selected independently for each market',async()=>{
 const older=await contextRun(roster,NOW-20*60000),latest=await contextRun([roster[0]],NOW-60000);
 older.id='66666666-6666-4666-8666-666666666666';latest.id='77777777-7777-4777-8777-777777777777';
 const forex=discoverStrategyCandidates(observation(roster[1],'5m',NOW),{now:NOW,tracks:['SCALP']}).candidates[0];
 assert.equal(strategyContextForCandidate(forex,[latest,older])?.id,older.id);
 for(const field of ['sourceSymbol','source','provider','identity','priceBasis'] as const){
  const wrong=structuredClone(older);wrong.id='88888888-8888-4888-8888-888888888888';
  wrong.input.observations.filter(o=>o.channel==='vip_forex_gold').forEach(o=>Object.assign(o,{[field]:'DIFFERENT_SOURCE'}));
  assert.equal(strategyContextForCandidate(forex,[wrong,older])?.id,older.id,field);
 }
 const f=await fixture({contexts:[latest,older]}),out=await f.run();
 assert.equal(out.created,2,JSON.stringify(out));assert.equal(f.generations.length,0);
 assert.equal(f.admitted.find(a=>a.p_plan.market==='crypto').p_plan.collaboration.contextRunId,latest.id);
 assert.equal(f.admitted.find(a=>a.p_plan.market==='forex').p_plan.collaboration.contextRunId,older.id);
});

test('a newer covering HOLD or omitted review never falls back to an earlier approval',async()=>{
 const rows=[roster[1]],older=await contextRun(rows,NOW-20*60000);
 older.id='66666666-6666-4666-8666-666666666666';
 for(const missing of [false,true]){
  const latest=await contextRun(rows,NOW-60000,'HOLD',missing);latest.id='77777777-7777-4777-8777-777777777777';
  const c=discoverStrategyCandidates(observation(roster[1],'5m',NOW),{now:NOW,tracks:['SCALP']}).candidates[0];
  assert.equal(strategyContextForCandidate(c,[latest,older])?.id,latest.id);
  const f=await fixture({rows,contexts:[latest,older]}),out=await f.run();
  assert.equal(out.created,0,JSON.stringify(out));assert.equal(f.admitted.length,0);assert.equal(f.generations.length,0);
  assert(f.records.every(r=>r.p_context_run_id===latest.id&&r.p_context_decision==='HOLD'));
 }
});

test('a rejected crypto candidate receipt cannot stop later Forex admission or the due context refresh',async()=>{
 const f=await fixture({recordFailureMarket:'crypto',context:'old',claim:true}),out=await f.run();
 assert.equal(out.status,'COMPLETE',JSON.stringify(out));assert.equal(out.created,1);assert.equal(out.confirmed,1);
 assert.equal(f.records.length,2);assert.equal(f.admitted.length,1);assert.equal(f.admitted[0].p_plan.market,'forex');
 assert.equal(out.holds.STRATEGY_CANDIDATE_RECEIPT_FAILED,1);assert.equal(out.context.state,'REFRESHED');
 assert.equal(f.generations.length,1);assert.equal(f.published.length,1);
 assert(f.calls.findIndex(c=>c.name==='publish_ai_opportunity_events')<f.calls.findIndex(c=>c.name==='begin_strategy_gpt_context'));
});

test('a source quote one second before plan creation remains valid for Bybit after the closed confirmation',async()=>{
 const f=await fixture({rows:[roster[0]],quoteLagMs:1000}),out=await f.run();
 assert.equal(out.created,1,JSON.stringify(out));assert.equal(f.admitted.length,1);
 const {p_plan:plan,p_state:state}=f.admitted[0];
 assert.equal(state.entryObservedAt,iso(NOW-1000));
 assert(Date.parse(state.entryObservedAt)>=Date.parse(plan.source.closedAt));
 assert(Date.parse(state.entryObservedAt)<Date.parse(plan.collaboration.candidateCreatedAt));
 assert.equal(plan.provenance.generatedAt,f.context!.response.generatedAt);
});

test('delivery starts on commit and a slow Telegram response never gates execution',async()=>{
 const f=await fixture({context:'old',claim:true});
 let started=0,release!:()=>void;
 const blocked=new Promise<void>(resolve=>{release=resolve;});
 let atDispatch:string[]=[];
 const out=await f.run({
  notify:async()=>{started++;f.calls.push({name:'telegram_wakeup',args:{}});await blocked;},
  onDrain:()=>{atDispatch=f.calls.map(x=>x.name);release();},
 });
 assert.equal(out.confirmed,2);
 assert.ok(started>=1);
 const published=atDispatch.indexOf('publish_ai_opportunity_events'),wake=atDispatch.indexOf('telegram_wakeup');
 assert.ok(published>=0&&wake>published&&wake<atDispatch.indexOf('drain_ai'));
 assert.equal(atDispatch.filter(n=>n==='admit_strategy_gpt_opportunity').length,1);
 assert.equal(atDispatch.includes('begin_strategy_gpt_context'),false);
});

test('a failed Telegram worker leaves committed execution eligible and a hold emits no wake-up',async()=>{
 const f=await fixture({rows:[roster[0]],context:'old'});
 const result=await f.run({notify:async()=>{throw Error('worker offline');}});
 assert.equal(result.confirmed,1);
 assert.ok(f.calls.some(c=>c.name==='drain_ai'));
 assert.equal(result.holds.AI_PUBLICATION_WORKER_UNAVAILABLE,1);
 const held=await fixture({context:'hold'});let notified=false;
 await held.run({notify:async()=>{notified=true;}});
 assert.equal(notified,false);
});

test('a weak crypto confirmation preserves baseline economics and suppresses both delivery paths despite GPT approval',async()=>{
 const f=await fixture({rows:[roster[0]],weakClose:true}),out=await f.run();
 const held=f.records.find(x=>x.p_context_reason==='CRYPTO_WEAK_TRIGGER_CLOSE');
 assert.ok(held);
 assert.equal(held.p_admission.eligible,true);
 assert.equal(held.p_admission.confirmation.contextDecision,'APPROVE');
 assert.equal(held.p_context_decision,'HOLD');
 assert.equal(out.confirmed,0);
 assert.equal(f.published.length,0);
 assert(!f.calls.some(c=>c.name==='project_ai_opportunity_for_execution'));
});

test('all tracks detect a two-bar failed break only after a directional reclaim of the prior body',()=>{
 for(const [track,frame] of [['SCALP','5m'],['INTRADAY','15m'],['SWING','1h']] as const)for(const direction of [1,-1]){
  const o=observation(roster[0],frame,NOW);
  const put=(i:number,open:number,high:number,low:number,close:number)=>{
    const flip=(price:number)=>100+direction*(price-100);
    Object.assign(o.bars[i],{open:flip(open),high:flip(direction===1?high:low),low:flip(direction===1?low:high),close:flip(close)});
  };
  for(let i=0;i<o.bars.length;i++)put(i,100,102,98,100);
  put(o.bars.length-2,98.5,98.6,97.5,97.7);
  put(o.bars.length-1,97.7,99.2,97.6,99);
  const read=()=>discoverStrategyCandidates(o,{now:NOW,tracks:[track]}).candidates.find(c=>c.strategyId==='FAILED_BREAKOUT');
  assert.equal(read()?.side,direction===1?'buy':'sell');
  assert.equal(read()?.tp1,direction===1?102:98);
  put(o.bars.length-1,97.7,98.4,97.6,98.3);
  assert.equal(read(),undefined);
 }
});

test('a rate-limited partial universe preserves the paid refresh for recovery while existing decisions still run',async()=>{
 const f=await fixture({barRateLimit:true,context:'old',claim:true}),out=await f.run();
 assert.equal(out.context.state,'DEFERRED');
 assert.equal(out.context.paidAttempted,false);
 assert.equal(f.calls.some(c=>c.name==='begin_strategy_gpt_context'),false);
 assert.equal(f.admitted.length,1);
 assert.equal(f.admitted[0].p_plan.market,'forex');
 assert.equal(f.generations.length,0);
 const next=await fixture({context:'old',claim:true});
 assert.equal((await next.run()).context.state,'REFRESHED');
 assert.equal(next.generations[0].observations.length,6);
});

test('partial feed deferral is bounded and cannot starve an expiring or missing context',async()=>{
 const dying=await contextRun(roster,NOW-40*60000);
 for(const contexts of [[dying],[]]){
  const f=await fixture({contexts,barRateLimit:true,claim:true});
  const out=await f.run();
  assert.equal(out.context.state,'REFRESHED');
  assert.ok(f.generations[0].observations.every(o=>o.symbol==='EURUSD'));
 }
});

test('fresh paid review can catch a still-current setup once with a newer book and unchanged levels',async()=>{
 const f=await fixture({rows:[roster[0]],context:'missing',refresh:'ok',claim:true});
 const out=await f.run();
 assert.equal(out.created,1,JSON.stringify([out,f.records.map(r=>r.p_context_reason)]));
 assert.equal(f.generations.length,1);
 assert.equal(f.generations[0].setupPolicy?.current?.length,1);
 assert.equal(f.generations[0].setupPolicy!.current![0].setup,'SCALP:BREAKOUT_RETEST:buy');
 assert.equal(f.records.length,2);
 assert.deepEqual(f.records[0].p_candidate,f.records[1].p_candidate);
 assert(f.records[1].p_admission.evidence.quote.observedAt>f.records[0].p_admission.evidence.quote.observedAt);
 assert(f.records[0].p_admission.widerScalp.stop<f.records[0].p_candidate.stop);
 assert.equal(f.admitted[0].p_plan.stop,f.records[0].p_candidate.stop);
 assert.equal(f.published.length,1);
 assert.equal(f.calls.filter(x=>x.name==='project_ai_opportunity_for_execution').length,1);
});

test('paper nominations, elapsed time, old quotes, missing citations and unproven commits grant no fresh entry',async()=>{
 for(const refresh of ['studyOnly','expired','oldBook','wrongRun','uncited','moved'] as const){
  const f=await fixture({rows:[roster[0]],context:'missing',refresh,claim:true});
  const out=await f.run();
  assert.equal(out.created,0,refresh);
  assert.equal(f.admitted.length,0);
  assert.equal(f.generations.length,1);
  assert.equal(f.published.length,0);
 }
});
test('a prior admission, failed cost check, or weak close stays outside the current setup list',async()=>{
 for(const flag of [{existing:true},{weakClose:true},{expensive:true}]){
  const f=await fixture({rows:[roster[0]],context:'missing',claim:true,refresh:'ok',...flag});
  await f.run();
  assert.deepEqual(f.generations[0].setupPolicy!.current,[]);
  assert.equal(f.admitted.length,0);
 }
});

test('near miss gets one newer quote in the initial range with the same hash and one projection',async()=>{
 const f=await fixture({rows:[roster[0]],firstPrice:101.65,returnPrice:101.4}),out=await f.run();
 const [initial,current]=f.records;
 assert.equal(out.market?.priceChecks,1,JSON.stringify([initial?.p_admission?.entryHigh,initial?.p_admission?.reasons,out]));
 assert.equal(out.market?.recovered,1);assert.equal(out.created,1);assert.equal(f.published.length,1);
 assert.equal(f.admitted.length,1);assert.equal(f.generations.length,0);
 assert.equal(f.calls.filter(c=>c.name==='project_ai_opportunity_for_execution').length,1);
 assert.equal(initial.p_candidate_hash,current.p_candidate_hash);assert.deepEqual(initial.p_candidate,current.p_candidate);
 assert.equal(initial.p_admission.eligible,false);assert.equal(current.p_admission.eligible,true);
 assert(current.p_admission.entryPrice<=initial.p_admission.entryHigh&&current.p_admission.entryPrice>=initial.p_admission.entryLow);
 assert.deepEqual(out.holds,{});
});

test('unmoved, stale, late, unapproved, already taken and distant entries never reopen',async()=>{
 for(const [options,n] of [[{},1],[{returnPrice:101.4,sameQuote:true},1],[{context:'hold'},0],
  [{existing:true},0],[{recordDelayMs:82000},0],[{firstPrice:102.5},0]] as const){
  const f=await fixture({rows:[roster[0]],firstPrice:101.65,...options}),out=await f.run();
  assert.equal(out.market?.priceChecks,n,JSON.stringify([options,out]));assert.equal(f.records.length,1);
  assert.equal(out.created,0);assert.equal(f.published.length,0);assert.equal(f.admitted.length,0);
 }
});

test('provider throttle diagnostics distinguish transport from native response without crossing venues',async()=>{
 for(const nativeLimit of [false,true]){
  const f=await fixture({rows:[roster[0]],nativeLimit,barRateLimit:!nativeLimit}),out=await f.run();
  assert.equal(out.market?.limit,nativeLimit?'BYBIT_10006':'HTTP_429');assert.equal(out.market?.priceChecks,0);
  assert.deepEqual(out.coverage.feeds,{crypto:0,forex:0,zeroAtr:[]});
  const health=f.calls.find(c=>c.name==='save_ai_market_context')!.args.p_health.BYBIT;
  assert.equal(health.status,'DEGRADED');assert(health.blockedUntil>NOW);
  assert.equal(out.created,0);assert(f.hosts.every(h=>h==='api.bybit.com'));
 }
});

test('a new retest needs its own horizon and cannot replace an existing break',()=>{
 const scan=(frame:keyof typeof W,shape:'trend'|'channel'|'base')=>{
  const data=bars(frame,NOW);
  if(shape==='trend'){
   for(let i=40;i<59;i++){
    const close=100+(i-40)*.25;
    Object.assign(data[i],{open:close-.2,high:close+.4,low:close-.5,close});
   }
   data[55].high=108;Object.assign(data[59],{open:103.8,low:103.4,close:104.2,high:104.3});
  }
  if(shape==='channel'){
   data[40].high=103;
   for(let i=56;i<59;i++)Object.assign(data[i],{open:i===56?101:104,high:105,low:i===56?100:103.8,close:104.3});
   Object.assign(data[59],{open:103.2,low:102.95,high:103.8,close:103.7});
  }
  const o=scannerObservation('BTCUSDT','vip_crypto',frame,data,{...nativeSource,url:null},[],NOW)!;
  return discoverStrategyCandidates(o,{now:NOW,tracks:['SCALP','INTRADAY','SWING']}).candidates;
 };
 const retest=scan('15m','trend').find(c=>c.evidence.trigger==='VALUE_RETEST');assert.equal(retest?.tp1,108);
 const channel=scan('1h','channel').find(c=>c.evidence.trigger==='CHANNEL_RETEST');assert.equal(channel?.tp1,107);
 assert(!scan('1h','trend').some(c=>c.evidence.trigger==='VALUE_RETEST'));
 assert(!scan('15m','channel').some(c=>c.evidence.trigger==='CHANNEL_RETEST'));
 for(const frame of ['5m','15m','1h'] as const){
  const base=scan(frame,'base').filter(c=>c.strategyId==='BREAKOUT_RETEST');
  assert.equal(base.length,1);assert.equal(base[0].tp1,103);assert.equal(base[0].evidence.trigger,undefined);
 }
});

import {spaceCryptoSetup} from '../../supabase/functions/_shared/strategy-spacing.ts';
import {recoverableScalpSpread} from '../../supabase/functions/_shared/strategy-gpt-runtime.ts';
import {recoveryOrder} from '../../supabase/functions/_shared/strategy-binance-recovery.ts';

function recoveryFeed(fault?:'gap'|'contract'|'blocked'):typeof fetch {
 return async url=>{
  const u=new URL(String(url));assert.equal(u.origin,'https://fapi.binance.com');
  if(fault==='blocked')return new Response('',{status:429});
  if(u.pathname==='/fapi/v1/exchangeInfo')return Response.json({timezone:'UTC',symbols:[
   {symbol:'BTCUSDT',baseAsset:'BTC',quoteAsset:'USDT',marginAsset:'USDT',status:'TRADING',
    contractType:fault==='contract'?'CURRENT_QUARTER':'PERPETUAL',underlyingType:'COIN',filters:[{filterType:'PRICE_FILTER',tickSize:'.01'}]}]});
  assert.equal(u.pathname,'/fapi/v1/klines');assert.equal(u.searchParams.get('interval'),'5m');
  const n=Number(u.searchParams.get('limit')),series=bars('5m',NOW);
  return Response.json(Array.from({length:n},(_,i)=>{
   const at=AT+(i+1-n)*300000,row=series[Math.max(0,i+61-n)]??series[0];
   return [at,...[row.open,row.high,row.low,row.close,row.volume].map(String),at+299999+(fault==='gap'&&i===5?1:0),'10000'];
  }));
 };
}

test('licensed Binance recovery scans separate closed bars and prioritizes only the same-slot native retry',async()=>{
 const f=await fixture({rows:[roster[0]],nativeLimit:true,recoveryFeed:recoveryFeed()});
 const out=await f.run();
 assert.equal(out.binanceRecovery?.checked,1,JSON.stringify(out));assert.equal(out.binanceRecovery?.prioritized,1);
 assert.equal(out.created,0);assert.equal(out.candles,0);assert.equal(f.generations.length,0);assert.equal(f.published.length,0);
 assert.equal(f.records.length,0);assert.equal(f.admitted.length,0);
 const saved=f.calls.find(c=>c.name==='save_ai_market_context'&&c.args.p_health.BINANCE);
 assert.deepEqual(saved?.args.p_windows,{});assert.deepEqual(Object.keys(saved!.args.p_health),['BINANCE']);
 const hint=saved!.args.p_health.BINANCE.recovery;
 const eth={...roster[0],symbol:'ETHUSDT',source_symbol:'ETHUSDT'},r=[eth,roster[0]];
 assert.deepEqual(recoveryOrder(r,hint,AT+65000),[roster[0],eth]);assert.deepEqual(recoveryOrder(r,hint,AT+300000),r);
 assert.deepEqual(recoveryOrder([eth],hint,AT+65000),[eth]);
 assert.equal(f.hosts.filter(h=>h==='fapi.binance.com').length,2);
});

test('healthy primary, no rights, access denial, bad contract, gap and backup cooldown stay isolated',async()=>{
 for(const options of [{},{nativeLimit:true,nativeRights:false},{primaryStatus:403}]){
  const f=await fixture({rows:[roster[0]],recoveryFeed:recoveryFeed(),...options});await f.run();
  assert(!f.hosts.includes('fapi.binance.com'));
 }
 for(const fault of ['contract','gap','blocked'] as const){
  const f=await fixture({rows:[roster[0]],nativeLimit:true,recoveryFeed:recoveryFeed(fault),
   program:{swing_enabled:true,intraday_enabled:true}});
  const out=await f.run();
  assert.equal(out.binanceRecovery?.checked,0);assert.equal(out.binanceRecovery?.prioritized,0);
  assert.equal(out.created,0);assert.equal(f.admitted.length,0);
  if(fault==='blocked')assert.equal(f.hosts.filter(h=>h==='fapi.binance.com').length,1);
 }
});

test('spread-only recovery requires room at minimum observable costs and cannot rescue a weak candle',async()=>{
 const f=await fixture({rows:[roster[0]]});await f.run();
 const {p_admission:a,p_candidate:c}=structuredClone(f.records[0]);
 const reasons=['CRYPTO_SCALP_COST_OVER_HALF_STOP'];
 a.evidence.quote.bid=a.entryPrice-.09;
 c.stop=a.entryPrice-.4;
 assert(recoverableScalpSpread(c,a,reasons));
 assert(!recoverableScalpSpread(c,a,[...reasons,'CRYPTO_WEAK_TRIGGER_CLOSE']));
 assert(!recoverableScalpSpread({...c,stop:a.entryPrice-.3},a,reasons));
 assert(!recoverableScalpSpread({...c,track:'INTRADAY'},a,reasons));
 assert(recoverableScalpSpread({...c,side:'sell',stop:a.entryPrice+.4},a,reasons));
});

test('the new scalp keeps its two-hour target and protects both sides with completed rolling 15m ranges',()=>{
 for(const d of [1,-1]){
  const run=(target:number)=>{
   const series=bars('5m',NOW);
   for(let i=0;i<60;i++){
    const close=i<40?100:i<56?100+(i-40)*.2:[103,102.9,102.4,102.8][i-56];
    const open=i===59?102.45:i===58?102.95:close-.1;
    const high=i===50?target:Math.max(open,close)+.2,low=Math.min(open,close)-.2;
    const mirror=(p:number)=>d===1?p:200-p;
    Object.assign(series[i],{open:mirror(open),close:mirror(close),high:mirror(d>0?high:low),low:mirror(d>0?low:high)});
   }
   const o=scannerObservation('BTCUSDT','vip_crypto','5m',series,{...nativeSource,url:null},[],NOW)!;
   return {o,c:discoverStrategyCandidates(o,{now:NOW,tracks:['SCALP']}).candidates.find(x=>x.evidence.trigger==='EARLY_SCALP_PULLBACK')};
  };
  const {o,c}=run(106);assert(c);assert.equal(c.tp1,d===1?106:94);
  const spaced=spaceCryptoSetup(c,o.bars);
  assert(d*(c.referenceEntry-spaced.stop)+1e-10>=Number(c.evidence.rolling15mRange));
  assert.equal(spaced.tp1,c.tp1);assert.equal(spaced.maxHoldBars,12);
  assert.equal(run(103).c,undefined);
 }
});

test('shallow intraday reversal into a four-close impulse cannot inherit a cached permission',async()=>{
 for(const refresh of [undefined,'ok','studyOnly','uncited','expired','oldBook','wrongRun'] as const){
  const f=await fixture({rows:[roster[0]],shallow:true,program:{intraday_enabled:true,scalp_enabled:false},
   context:refresh?'old':undefined,refresh,claim:true});
  const out=await f.run();
  const first=f.records.find(r=>r.p_candidate.strategyId==='FAILED_BREAKOUT');
  assert.equal(first?.p_context_reason,'CRYPTO_INTRADAY_CURRENT_REVIEW_REQUIRED',
    JSON.stringify([refresh,out,f.records.map(r=>[r.p_context_reason,r.p_admission.reasons,r.p_admission.confirmation])]));
  assert.deepEqual(first.p_admission.confirmation.reasons,['CRYPTO_INTRADAY_CURRENT_REVIEW_REQUIRED']);
  assert.equal(first.p_admission.intraday.pressure.run,-4);
  assert.equal(first.p_admission.intraday.sameScan,false);
  assert.equal(f.generations.length,refresh?1:0);
  assert.equal(out.created,refresh==='ok'?1:0,JSON.stringify([refresh,out,f.records.map(r=>r.p_context_reason)]));
  if(refresh==='ok'){
   assert.equal(f.generations[0].setupPolicy!.current![0].setup,'INTRADAY:FAILED_BREAKOUT:buy');
   assert.equal(f.records.at(-1).p_admission.intraday.sameScan,true);
   assert.equal(f.records.at(-1).p_candidate_hash,first.p_candidate_hash);
   assert.equal(f.published.length,1);
  }
 }
});

test('a scheduled review carries market facts for each valid prior source and discards an unbound or expired receipt',async()=>{
 const rows=roster;
 for(const variant of ['fresh','unbound','expired','absent'] as const){
  const prior=await contextRun(rows,NOW-(variant==='expired'?46:31)*60000);
  if(variant==='unbound')prior.input_hash='0'.repeat(64);
  const f=await fixture({rows,contexts:variant==='absent'?[]:[prior],claim:true});
  await f.run();
  assert.equal(f.generations.length,1);
  const input=f.generations[0],views=input.setupPolicy?.previous;
  assert.equal(views?.length,variant==='fresh'?2:0,variant);
  for(const view of views!){
   assert(!('decision' in view)&&!('reason' in view)&&!('allowedTracks' in view));
   assert(input.observations.some(o=>o.id===view.observationId&&o.closedAt>view.closedAt));
   assert.equal(view.asOf,Date.parse(prior.input.asOf));
  }
 }
});

test('daily evidence reaches the existing model claim and paper studies require a completed matching run',async()=>{
 for(const refresh of ['studyOnly','wrongRun'] as const){
  const f=await fixture({rows:[roster[0]],context:'missing',claim:true,lab:true,refresh}),out=await f.run();
  assert.equal(f.generations.length,1);
  assert.equal(f.generations[0].setupPolicy?.lab?.length,1);
  const papers=f.calls.filter(x=>x.name==='record_strategy_lab').flatMap(x=>x.args.p_rows).filter(x=>x.origin==='GPT');
  assert.equal(papers.length,refresh==='studyOnly'?1:0,JSON.stringify(out));
  if(papers.length)assert.equal(papers[0].run_id,'44444444-4444-4444-8444-444444444444');
  assert.equal(out.created,0);
  assert.equal(f.published.length,0);
 }
});

test('both lab arms use the existing native scan and report confirmed writes separately',async()=>{
 const f=await fixture({rows:[roster[0]],context:'missing',claim:false,lab:true});
 const out=await f.run(),paper=out.market?.paper;
 assert(paper);
 assert.equal(paper.primary.methods,15);assert.equal(paper.shadow.methods,11);
 for(const arm of [paper.primary,paper.shadow]){
  assert.equal(arm.coverage['crypto/5m'].charts,1);
  assert.equal(arm.proposed,arm.inserted);
 }
 const saved=f.calls.filter(x=>x.name==='record_strategy_lab').flatMap(x=>x.args.p_rows);
 assert.equal(saved.length,paper.primary.proposed+paper.shadow.proposed);
 assert(saved.every(x=>x.origin==='RULE'&&!x.run_id));
 assert.equal(f.admitted.length,0);assert.equal(f.published.length,0);assert.equal(f.generations.length,0);
});

test('only specific owner method evidence can reach VIP publishing and demo projection, with a fresh quote',async()=>{
 for(const trial of ['allow','wrong','off'] as const){
  const f=await fixture({trial,rows:[roster[0]],context:'missing',claim:true,lab:true,refresh:'ok'});
  const out=await f.run();
  const demo=f.admitted.filter(a=>a.p_plan.setupFamily==='LIQUIDITY_SWEEP_REVERSAL');
  assert.equal(f.generations.length,1);
  assert.equal(f.generations[0].strategyIds.length,trial==='off'?3:29);
  assert.equal(demo.length,trial==='allow'?1:0,JSON.stringify({out,trial,records:f.records.map(r=>[r.p_candidate.strategyId,r.p_admission.reasons,r.p_context_reason])}));
  if(trial!=='allow')continue;
  const {p_plan:plan,p_state:state,p_event:event}=demo[0];
  assert.equal(plan.management.kind,'FULL_TARGET');
  assert(plan.stop<state.entryPrice&&state.entryPrice<plan.tp1);
  assert.equal(out.market?.ownerVip?.created,1);
  assert(f.published.includes(plan.id));
  assert.equal(f.calls.filter(x=>x.name==='project_ai_opportunity_for_execution'&&x.args.p_opportunity_id===plan.id).length,1);
  const payload={plan,state,event,free_sampled:false,current_status:'ACTIVE',allowed:true,opportunity_id:plan.id,plan_hash:plan.provenance.planHash,event_id:event.id};
  const message=renderAiOpportunity(payload,'vip_crypto',Date.parse(state.evaluatedAt)+100);
  assert.doesNotMatch(message,/demo|🧪/i);assert.match(message,/Strategy \+ GPT/);assert.match(message,/Liquidity Sweep Reversal/);assert.match(message,/SL/);assert.match(message,/Target/);
  assert.throws(()=>renderAiOpportunity({...payload,free_sampled:true},'free',Date.parse(state.evaluatedAt)+100),/OWNER_DEMO_VIP_ONLY/);
 }
});

test('owner rules use fresh priced evidence independently on HOLD and missing reviews',async()=>{
 for(const context of ['hold','missing'] as const){
  const f=await fixture({rules:true,trial:'wrong',context,claim:false,lab:true,rows:[roster[0]]});
  const result=await f.run();
  const demo=f.admitted.find(a=>a.p_plan.setupFamily==='LIQUIDITY_SWEEP_REVERSAL');
  assert(demo,JSON.stringify(result).slice(0,640));
  const p=demo.p_plan,r=f.records.find(x=>x.p_candidate_key===p.collaboration.candidateKey);
  assert.equal(p.provenance.provider,'owner-rule');assert.doesNotMatch(p.thesis,/demo test/i);
  assert.equal(p.provenance.generationId,null);
  assert.equal(p.collaboration.contextDecision,context==='hold'?'HOLD':'MISSING');
  const message=renderAiOpportunity({plan:p,state:demo.p_state,event:demo.p_event,free_sampled:false,current_status:'ACTIVE',
   allowed:true,opportunity_id:p.id,plan_hash:p.provenance.planHash,event_id:demo.p_event.id},'vip_crypto',Date.parse(demo.p_state.evaluatedAt)+100);
  assert.match(message,/Scanner only · Liquidity Sweep Reversal/);
  assert.doesNotMatch(message,/demo|🧪|GPT/i);
  assert.equal(r.p_context_decision,'HOLD');assert(r.p_admission.ownerRule.qualified);
  assert.equal(p.management.kind,'FULL_TARGET'); assert.equal(p.tp1,p.tp2);
  assert(p.stop<demo.p_state.entryPrice&&demo.p_state.entryPrice<p.tp1);
  assert(f.published.includes(p.id));assert.equal(f.generations.length,0);
  assert.equal(f.calls.filter(x=>x.name==='project_ai_opportunity_for_execution'&&x.args.p_opportunity_id===p.id).length,1);
  assert(await verifyAiOpportunityPlanHash(p));
  for(const patch of [{setupFamily:'TREND_PULLBACK'},{tp2:p.tp2+5},{provenance:{...p.provenance,provider:'openai'}}]){
   const q=structuredClone({...p,...patch});q.provenance.planHash='';q.provenance.planHash=await aiOpportunityHash(q);
   await assert.rejects(()=>verifyAiOpportunityPlanHash(q));
  }
  assert(!f.admitted.some(a=>a.p_plan.setupFamily==='TREND_PULLBACK'));
 }
});
test('owner rules cannot proceed on bad price, unavailable book, duplicate, missing scope or receipt',async()=>{
 for(const reject of [{expensive:true},{primaryQuoteStatus:429},{existing:true},{trial:'off' as const},{recordFailureMarket:'crypto' as const}]){
  const f=await fixture({rules:true,trial:'wrong',context:'hold',claim:false,lab:true,rows:[roster[0]],...reject});
  await f.run();assert.equal(f.admitted.length,0,JSON.stringify(reject));
 }
});

test('operating VIP skips inactive methods, comparison writes and shadow workers',async()=>{
 for(const context of ['hold','missing'] as const){
  const f=await fixture({rules:true,trial:'wrong',context,claim:false,lab:true,rows:[roster[0]]});
  const result=await f.run({rankedVip:true});
  assert.ok(!f.records.some(x=>x.p_candidate.strategyId==='LIQUIDITY_SWEEP_REVERSAL'));
  assert.ok(result.holds.VIP_METHOD_INACTIVE>0);
  assert.equal(f.calls.some(c=>['record_strategy_lab','strategy_lab_context','record_strategy_learning'].includes(c.name)),false);
  assert.equal(f.admitted.length+f.published.length,0);
  assert.equal(f.calls.some(c=>['project_ai_opportunity_for_execution','drain_ai'].includes(c.name)),false);
 }
});

test('ranked production pass compares six coins and two FX crosses before separate commitments',async()=>{
 const rows=['BTCUSDT','ETHUSDT','SOLUSDT','LINKUSDT','ADAUSDT','XRPUSDT','EURUSD','GBPUSD'].map((symbol,position)=>({
  ...roster[position>=6?1:0],symbol,source_symbol:symbol,position
 }));
 const f=await fixture({rows});
 const result=await f.run({rankedVip:true});
 assert.deepEqual(f.admitted.map(r=>r.p_plan.symbol).sort(),rows.map(r=>r.symbol).sort(),JSON.stringify(result));
 assert.ok(f.admitted.every(r=>r.p_plan.collaboration.contextDecision==='APPROVE'&&r.p_plan.provenance.provider==='openai'));
 assert.equal(f.published.length,8);
 assert.equal(result.ranked?.forex.created,2);assert.equal(result.ranked?.crypto.created,6);
 assert.ok(result.ranked.crypto.qualified>1);
 assert.equal(f.calls.filter(x=>x.name==='project_ai_opportunity_for_execution').length,6);
});
test('signal readiness keeps both specialist reviews open with no owner trial or account grant',async()=>{
 const f=await fixture({roomsOnly:true,rules:true,trial:'off',lab:true,rows:[roster[0]]});
 const pass=await f.run({rankedVip:true});
 assert.equal(pass.market?.ownerVip?.crypto,true);
 assert.equal(pass.market?.ownerVip?.forex,true);
 assert.equal(pass.market?.ownerVip?.independent,false);
 assert.ok(f.admitted.every(x=>x.p_plan.collaboration.schema==='strategy-gpt-collaboration/v1'));
});
