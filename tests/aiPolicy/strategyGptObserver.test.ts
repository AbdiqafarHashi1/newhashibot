import {test} from 'node:test';
import assert from 'node:assert/strict';
import {observeStrategyGptComparisons} from '../../supabase/functions/_shared/strategy-gpt-observer.ts';
import {discoverStrategyCandidates,admitStrategyCandidate} from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
import {scannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import {BYBIT_BASIS,BYBIT_IDENTITY,BYBIT_SOURCE} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import type {Bar} from '../../supabase/functions/_shared/vip-engine/types.ts';

const AT=Date.parse('2030-01-01T12:00:00Z'),WIDTH=300000,ENTRY=AT+10000;
function fixture(failed=false,finish=true){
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
 const writes:any[]=[],calls:string[]=[],paths:string[]=[];let now=AT+2*WIDTH+10000;
 const quiet=(at:number):Bar=>({at,open:101.4,high:101.5,low:101.3,close:101.4,volume:100});
 const future=[quiet(AT+WIDTH),{...quiet(AT+2*WIDTH),...(finish?{high:candidate.tp1+0.01}:{} )}];
 const all=[...history,...future].slice(-60);
 const db={async rpc(name:string,args:any){calls.push(name);
  if(name==='list_strategy_gpt_comparison_candidates'){assert.equal(args.p_limit,24);return {data:[structuredClone(row)],error:null};}
  assert.equal(name,'record_strategy_gpt_outcome');writes.push(args);row.outcome=structuredClone(args.p_outcome);return {data:{saved:true},error:null};
 }};
 const fetcher:typeof fetch=async url=>{
  const u=new URL(String(url));paths.push(u.pathname);assert(u.pathname.endsWith('/kline'));assert.equal(u.searchParams.get('symbol'),'BTCUSDT');
  const list=[quiet(AT+3*WIDTH),...all.slice().reverse()].map(b=>[String(b.at-WIDTH),String(b.open),String(b.high),String(b.low),String(b.close),String(b.volume),'10000']);
  return Response.json({retCode:failed?10001:0,time:now,result:{category:'linear',symbol:'BTCUSDT',list}});
 };
 return {run:()=>observeStrategyGptComparisons(db,{now:()=>now,fetcher}),advance:()=>{now+=1000;},writes,calls,paths,candidate};
}

test('comparison observer strips native receipt metadata and records the immutable reference target without any execution call',async()=>{
 const f=fixture(),out=await f.run();assert.equal(out.state,'COMPLETE');assert.equal(out.observed,1);assert.equal(out.finished,1);
 assert.equal(f.writes[0].p_outcome.state,'TP');assert.equal(f.writes[0].p_outcome.exitPrice,f.candidate.tp1);
 assert.equal(f.writes[0].p_outcome.basis,'REFERENCE_BARS_NOT_PROVIDER_FILLS');assert(f.writes[0].p_outcome.netR>=1);
 assert.deepEqual(f.calls,['list_strategy_gpt_comparison_candidates','record_strategy_gpt_outcome']);
 assert(f.paths.every(path=>path.endsWith('/kline')));
});

test('failed comparison feeds keep a repairable outcome and record each check so the pending page can rotate',async()=>{
 const f=fixture(true),first=await f.run();f.advance();const second=await f.run();
 assert.equal(first.state,'PARTIAL');assert.equal(second.state,'PARTIAL');assert.equal(f.writes.length,2);
 assert(f.writes.every(write=>write.p_outcome.final===false&&write.p_outcome.netR===null));
 assert(f.writes[1].p_outcome.evaluatedAt>f.writes[0].p_outcome.evaluatedAt);
 assert(f.calls.every(name=>['list_strategy_gpt_comparison_candidates','record_strategy_gpt_outcome'].includes(name)));
});

test('healthy unchanged comparison bars avoid needless writes and a failed candidate read never starts acquisition',async()=>{
 const f=fixture(false,false);assert.equal((await f.run()).state,'COMPLETE');assert.equal(f.writes.length,1);f.advance();
 assert.equal((await f.run()).state,'COMPLETE');assert.equal(f.writes.length,1);
 const held=await observeStrategyGptComparisons({rpc:async()=>{throw Error('unavailable');}},{fetcher:async()=>{throw Error('NETWORK_NOT_ALLOWED');}});
 assert.equal(held.state,'HELD');assert.equal(held.reason,'STRATEGY_COMPARISON_READ_UNAVAILABLE');
});
