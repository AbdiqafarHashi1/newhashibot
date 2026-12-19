import {test} from 'node:test';
import assert from 'node:assert/strict';
import {observeStrategyGptComparisons} from '../../supabase/functions/_shared/strategy-gpt-observer.ts';
import {discoverStrategyCandidates,admitStrategyCandidate} from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
import {scannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import {BYBIT_BASIS,BYBIT_IDENTITY,BYBIT_SOURCE} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import type {Bar} from '../../supabase/functions/_shared/vip-engine/types.ts';

const AT=Date.parse('2030-01-01T12:00:00Z'),WIDTH=300000,ENTRY=AT+10000;
function fixture(failed=false,finish=true,options:{cached?:boolean;blockedForMs?:number;rateLimit?:boolean;contextFailure?:boolean;saveFailure?:boolean}={}){
 const history:Bar[]=Array.from({length:60},(_,i)=>({at:AT-(59-i)*WIDTH,open:100,high:101,low:99,close:100,volume:100}));
 Object.assign(history[56],{open:100.7,high:101.6,low:100.6,close:101.4});
 Object.assign(history[57],{open:101.4,high:101.7,low:101.1,close:101.6});
 Object.assign(history[58],{open:101.6,high:101.7,low:101.2,close:101.5});
 Object.assign(history[59],{open:101.1,high:101.6,low:100.95,close:101.4});
 const observation=scannerObservation('BTCUSDT','vip_crypto','5m',history,{source:BYBIT_SOURCE,provider:'BYBIT',identity:BYBIT_IDENTITY,priceBasis:BYBIT_BASIS,url:null},[],ENTRY)!;
 const candidate=discoverStrategyCandidates(observation,{now:ENTRY,tracks:['SCALP']}).candidates.find(c=>c.strategyId==='BREAKOUT_RETEST')!;
 const admission=admitStrategyCandidate(candidate,{sourceSymbol:candidate.sourceSymbol,provider:candidate.source.provider,identity:candidate.source.identity,priceBasis:candidate.source.priceBasis,
  observedAt:ENTRY-1000,bid:101.39,ask:101.4,tickSize:0.01},{roundTripFeeBps:11,slippageBps:5,fundingBps:0,spreadReserveFraction:1,costEvidenceId:'EXPLICIT_BOOK_RESERVE',
  minimumNetRewardR:1,maximumSpreadBps:10,maximumAdverseAtr:0.5,quoteMaxAgeMs:15000},ENTRY);
 assert(admission.eligible);
 const row:any={candidate_key:candidate.id,candidate,baseline_admission:{...admission,marketEvidence:{nativeReceipt:true}},outcome:null};
 const writes:any[]=[],receipts:any[]=[],calls:string[]=[],paths:string[]=[],limits:string[]=[];let now=AT+2*WIDTH+10000,rateLimit=options.rateLimit===true;
 const quiet=(at:number):Bar=>({at,open:101.4,high:101.5,low:101.3,close:101.4,volume:100});
 const future=[quiet(AT+WIDTH),{...quiet(AT+2*WIDTH),...(finish?{high:candidate.tp1+0.01}:{} )}];
 const all=[...history,...future].slice(-60);
 const list=[quiet(AT+3*WIDTH),...all.slice().reverse()].map(b=>[String(b.at-WIDTH),String(b.open),String(b.high),String(b.low),String(b.close),String(b.volume),'10000']);
 const market:any={windows:options.cached?{'BYBIT:BTCUSDT:5m':{open:AT+2*WIDTH,rows:list}}:{},
  health:options.blockedForMs?{BYBIT:{blockedUntil:now+options.blockedForMs,failures:3,reason:'MARKET_RATE_LIMIT',lastGood:AT,calls:{kline:4},weight:4,status:'DEGRADED'}}:{}};
 const db={async rpc(name:string,args:any){calls.push(name);
  if(name==='list_strategy_gpt_comparison_candidates'){assert.equal(args.p_limit,24);return {data:[structuredClone(row)],error:null};}
  if(name==='ai_market_context'){assert.deepEqual(args.p_symbols,['BTCUSDT']);return options.contextFailure?{data:null,error:{message:'unavailable'}}:{data:structuredClone(market),error:null};}
  if(name==='save_ai_market_context'){
   receipts.push(structuredClone(args));if(options.saveFailure)return {data:null,error:{message:'unavailable'}};
   Object.assign(market.windows,structuredClone(args.p_windows));Object.assign(market.health,structuredClone(args.p_health));return {data:null,error:null};
  }
  assert.equal(name,'record_strategy_gpt_outcome');writes.push(args);row.outcome=structuredClone(args.p_outcome);return {data:{saved:true},error:null};
 }};
 const fetcher:typeof fetch=async url=>{
  const u=new URL(String(url));paths.push(u.pathname);assert(u.pathname.endsWith('/kline'));assert.equal(u.searchParams.get('symbol'),'BTCUSDT');
  limits.push(u.searchParams.get('limit')!);
  if(rateLimit)return new Response('',{status:429,headers:{'Retry-After':'120'}});
  return Response.json({retCode:failed?10001:0,time:now,result:{category:'linear',symbol:'BTCUSDT',list}});
 };
 return {run:()=>observeStrategyGptComparisons(db,{now:()=>now,fetcher}),advance:(ms=1000)=>{now+=ms;},recover:()=>{rateLimit=false;},writes,receipts,calls,paths,limits,candidate,market,row};
}

test('crypto confirmation metadata does not change the baseline economics on approved or held setups',async()=>{
 for(const reasons of [[],['CRYPTO_WEAK_TRIGGER_CLOSE']]){
  const f=fixture(),a=f.row.baseline_admission;
  a.confirmation={schema:'crypto-signal-confirmation/v1',contextDecision:'APPROVE',reasons};
  const before=structuredClone(a);
  await f.run();
  assert.equal(f.writes[0].p_outcome.state,'TP');
  assert.deepEqual(a,before);
 }
});

test('comparison with confirmation still rejects changed costs and unknown admission fields',async()=>{
 for(const patch of [{modeledCostPerUnit:0},{extraReceipt:true}]){
  const f=fixture();
  Object.assign(f.row.baseline_admission,{confirmation:{schema:'crypto-signal-confirmation/v1',contextDecision:'HOLD',reasons:[]}},patch);
  await f.run();
  assert.equal(f.writes[0].p_outcome.reason,'STRATEGY_COMPARISON_ADMISSION_CHANGED');
  assert.equal(f.writes[0].p_outcome.netR,null);
 }
});

test('comparison observer strips native receipt metadata and records the immutable reference target without any execution call',async()=>{
 const f=fixture(),out=await f.run();assert.equal(out.state,'COMPLETE');assert.equal(out.observed,1);assert.equal(out.finished,1);
 assert.equal(f.writes[0].p_outcome.state,'TP');assert.equal(f.writes[0].p_outcome.exitPrice,f.candidate.tp1);
 assert.equal(f.writes[0].p_outcome.basis,'REFERENCE_BARS_NOT_PROVIDER_FILLS');assert(f.writes[0].p_outcome.netR>=1);
 assert.deepEqual(f.calls,['list_strategy_gpt_comparison_candidates','ai_market_context','record_strategy_gpt_outcome','save_ai_market_context']);
 assert(f.paths.every(path=>path.endsWith('/kline')));
});

test('failed comparison feeds keep a repairable outcome and record each check so the pending page can rotate',async()=>{
 const f=fixture(true),first=await f.run();f.advance();const second=await f.run();
 assert.equal(first.state,'PARTIAL');assert.equal(second.state,'PARTIAL');assert.equal(f.writes.length,2);
 assert(f.writes.every(write=>write.p_outcome.final===false&&write.p_outcome.netR===null));
 assert(f.writes[1].p_outcome.evaluatedAt>f.writes[0].p_outcome.evaluatedAt);
 assert(f.calls.every(name=>['list_strategy_gpt_comparison_candidates','ai_market_context','record_strategy_gpt_outcome'].includes(name)));
});

test('healthy unchanged comparison bars avoid needless writes and a failed candidate read never starts acquisition',async()=>{
 const f=fixture(false,false);assert.equal((await f.run()).state,'COMPLETE');assert.equal(f.writes.length,1);f.advance();
 assert.equal((await f.run()).state,'COMPLETE');assert.equal(f.writes.length,1);assert.equal(f.paths.length,1);
 const held=await observeStrategyGptComparisons({rpc:async()=>{throw Error('unavailable');}},{fetcher:async()=>{throw Error('NETWORK_NOT_ALLOWED');}});
 assert.equal(held.state,'HELD');assert.equal(held.reason,'STRATEGY_COMPARISON_READ_UNAVAILABLE');
});

test('persisted provider cooldown prevents observer HTTP and missing history repairs only after expiry',async()=>{
 const f=fixture(false,true,{blockedForMs:60000}),prior=structuredClone(f.market.health);
 const held=await f.run();assert.equal(held.state,'PARTIAL');assert.equal(held.held,1);assert.equal(f.paths.length,0);
 assert.equal(f.writes[0].p_outcome.final,false);assert.equal(f.writes[0].p_outcome.netR,null);
 assert.deepEqual(f.market.health,prior);assert.equal(f.receipts.length,0);
 f.advance(60001);const recovered=await f.run();assert.equal(recovered.state,'COMPLETE');assert.equal(f.paths.length,1);
 assert.equal(f.writes.at(-1).p_outcome.state,'TP');assert.equal(f.writes.at(-1).p_outcome.final,true);
 assert.deepEqual(f.market.health,prior,'a comparison must not clear the scanner/provider failure');
});

test('current shared windows remain usable during cooldown without an HTTP call or altered candle time',async()=>{
 const f=fixture(false,true,{cached:true,blockedForMs:60000}),before=structuredClone(f.market);
 assert.equal((await f.run()).state,'COMPLETE');assert.equal(f.paths.length,0);assert.equal(f.receipts.length,0);
 assert.equal(f.writes[0].p_outcome.state,'TP');assert.deepEqual(f.market,before);
});

test('new observer rate limits persist the provider cooldown and the next wrapped reader cannot retry it',async()=>{
 const f=fixture(false,true,{rateLimit:true});assert.equal((await f.run()).state,'PARTIAL');assert.equal(f.paths.length,1);
 const receipt=f.receipts[0].p_health.BYBIT;assert.equal(receipt.reason,'MARKET_RATE_LIMIT');assert.equal(receipt.failures,1);
 assert.equal(receipt.blockedUntil,AT+2*WIDTH+130000);assert.equal(receipt.calls.kline,1);assert.equal(receipt.status,'DEGRADED');
 f.recover();f.advance();assert.equal((await f.run()).state,'PARTIAL');assert.equal(f.paths.length,1);assert.equal(f.receipts.length,1);
 f.advance(120000);assert.equal((await f.run()).state,'COMPLETE');assert.equal(f.paths.length,2);assert.equal(f.writes.at(-1).p_outcome.state,'TP');
 assert.deepEqual(f.market.health.BYBIT,receipt,'successful reference reads cannot reset the provider receipt');
});

test('shared context failure prevents native HTTP and rolled windows must reacquire actual completed bars',async()=>{
 const unavailable=fixture(false,true,{contextFailure:true}),held=await unavailable.run();
 assert.equal(held.state,'HELD');assert.equal(held.reason,'STRATEGY_COMPARISON_MARKET_CONTEXT_UNAVAILABLE');assert.equal(unavailable.paths.length,0);
 const stale=fixture(false,true,{cached:true});stale.advance(WIDTH);
 assert.equal((await stale.run()).state,'PARTIAL');assert.equal(stale.paths.length,1);assert.deepEqual(stale.limits,['2']);
 assert.equal(stale.writes[0].p_outcome.final,false,'an old open bar is never promoted to completed evidence');
 const unsaved=fixture(false,true,{saveFailure:true});assert.equal((await unsaved.run()).state,'PARTIAL');
});
