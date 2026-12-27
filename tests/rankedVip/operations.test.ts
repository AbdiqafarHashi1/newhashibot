import test from 'node:test';
import assert from 'node:assert/strict';
import {forwardProp,type ForwardRow} from '../../src/components/operations/forwardProp.ts';
import {operatingHorizon,rangeHold} from '../../supabase/functions/_shared/operating-horizon.ts';
import {operatingChoice} from '../../supabase/functions/_shared/operating-choice.ts';
import {AI_DEFAULT_CONSUMER_CATALOG} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
import {entryHold,shortlisted} from '../../supabase/functions/_shared/vip-focus.ts';

const start='2026-12-27T00:00:00Z',now='2026-12-27T18:00:00Z';
const clock=(s:number)=>new Date(Date.parse(start)+s*1000).toISOString();
function signal(id:string,t=300,exit=103):ForwardRow {
 return {id,sent:clock(t),observed:clock(t-2),entry:100,stop:99,target:103,fraction:1,track:'INTRADAY',side:'buy',
 symbol:'XAUUSDT',method:'BREAKOUT_RETEST',closed:clock(t+120),missing:null,
 events:[{kind:exit>=100?'TP1':'SL',at:clock(t+120),seen:clock(t+121),price:exit}]};
}
const run=(...rows:ForwardRow[])=>forwardProp(rows,start,now);
test('only fresh published signals since cutover, no forced trades or stale results',()=>{
 assert.equal(run().balance,25000);
 assert.equal(run(signal('old',-50),{...signal('late'),observed:start},{...signal('bad'),symbol:'BTCUSDT'}).days,0);
 assert.equal(run({...signal('scalp'),track:'SCALP'}).days,0);
 assert.equal(run({...signal('loss',300,99)}).balance,24937.5);
 assert.equal(run(signal('a'),signal('b',360)).closed,1);
 assert.throws(()=>run(signal('duplicate'),signal('duplicate')));
});
test('a missing exit holds the position, a partial is only credited once and a gap cannot turn into a win',()=>{
 const p=signal('a');p.fraction=.5;
 assert.equal(run({...p,closed:null}).closed,0);
 p.events.push({kind:'BREAK_EVEN',price:100,seen:clock(700),at:clock(690)});
 const a=run(p);assert.equal(a.closed,1);assert.equal(a.balance,25072.20);
 assert.equal(run({...p,events:[{...p.events[0],kind:'DATA_GAP'}]}).wins,0);
 const fast=signal('fast');fast.events[0].at=clock(325);
 assert.match(run(fast).status,/Quick Strike/);
});
test('two losses pause only the simulated day and an unobserved exit never unlocks another trade',()=>{
 const r=run(signal('a',300,99),signal('b',600,99),signal('c',900));
 assert.equal(r.closed,2);assert.match(r.status,/paused/);
 const a=signal('open');a.events[0].seen=clock(3000);assert.equal(run(a,signal('later',900)).closed,1);
});
test('two step estimates require targets and five entry days in each phase, reset phase capital',()=>{
 const rows=Array.from({length:10},(_,i)=>signal(String(i),86400*i+300,111));
 const end=clock(11*86400);
 const first=forwardProp(rows.slice(0,4),start,end);assert.equal(first.phase,1);
 const result=forwardProp(rows,start,end);assert.equal(result.phase,2);assert.equal(result.days,5);
 assert.ok(result.phase1!>27000);assert.match(result.status,/verification required/);
});
test('one buyer selection per account, high costs and concentration reduce its score',()=>{
 for(const mode of ['PROP','PERSONAL'] as const){
  assert.ok(operatingChoice(mode,'SWING',2,.1,.1)>operatingChoice(mode,'SWING',2,.3,.2));
  assert.equal(operatingChoice(mode,'SCALP',Infinity,0,0),-Infinity);
 }
});
test('all three frames are usable for four native markets, gold still needs a defended pullback',()=>{
 for(const f of ['5m','15m','1h'])for(const s of ['XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT'])
  for(const m of ['BREAKOUT_RETEST','TREND_PULLBACK'])assert.ok(shortlisted('forex',s,m,f));
 const bars=Array.from({length:21},(_,i)=>({open:99,low:98.8,close:i<12?96:100,high:100.1,at:i}));
 const c={strategyId:'TREND_PULLBACK',sourceSymbol:'XAUUSDT',side:'buy' as const,atr:1,timeframe:'5m',confirmedAt:20,
  stop:98,tp1:104,confirmationBoundary:99};
 bars[20]={at:20,open:99.8,low:99.7,high:101.1,close:101};
 assert.equal(entryHold(c,bars,101,1.5),null);
 bars[20].low=100.4;bars[20].open=100.5;
 assert.equal(entryHold(c,bars,101,1.5),'PULLBACK_NOT_DEFENDED');
});
test('new positions use the authorized horizon, existing signed plans stay unchanged',()=>{
 const c={maxHoldBars:16,track:'INTRADAY',market:'forex'} as const;
 const v=operatingHorizon(c as any,AI_DEFAULT_CONSUMER_CATALOG);
 assert.equal(v.maxHoldBars,24);assert.equal(c.maxHoldBars,16);
 const scalp={track:'SCALP' as const,market:'crypto',maxHoldBars:12,side:'buy' as const,atr:1};
 assert.equal(operatingHorizon(scalp as any,AI_DEFAULT_CONSUMER_CATALOG).maxHoldBars,12);
 assert.equal(rangeHold(scalp,100,104),'TARGET_OUTSIDE_HORIZON');
 assert.equal(rangeHold(scalp,100,102),null);
 assert.equal(rangeHold({...scalp,side:'sell'},100,99),null);
});

import {nativePivotRetest, discoverStrategyCandidates} from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
import type {ScannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import {costHeadroomBps} from '../../supabase/functions/_shared/strategy-blocks.ts';
function exampleRetest(){
 const bars=Array.from({length:60},(_,i)=>({at:Date.parse('2026-12-22T12:00:00Z')-(59-i)*900000,open:99.6,high:100,low:99,close:99.7,volume:50}));
 bars[8].high=105;bars[20].high=104;
 Object.assign(bars[58],{open:99.8,high:101,low:99.6,close:100.7});
 Object.assign(bars[59],{open:100.15,high:100.7,low:99.9,close:100.6});
 return bars;
}
test('native retest uses only nearest unspent swing, all four symbols and both directions',()=>{
 for(const symbol of ['XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT']){
  const bars=exampleRetest();
  const r=nativePivotRetest(bars,1,symbol,'INTRADAY');
  assert.equal(r?.target,104);assert.equal(r?.boundary,100);
  const inverse=bars.map(b=>({...b,high:200-b.low,low:200-b.high,open:200-b.open,close:200-b.close}));
  assert.equal(nativePivotRetest(inverse,1,symbol,'INTRADAY')?.target,96);
  const o={id:'fixture',symbol,sourceSymbol:symbol,channel:'vip_forex_gold',source:'BYBIT_LINEAR_KLINES',
   provider:'BYBIT',identity:'fixture',priceBasis:'LAST_TRADE',frame:'15m',closedAt:bars[59].at,bars} as ScannerObservation;
  const detect=(rankedVip:boolean)=>discoverStrategyCandidates(o,{now:o.closedAt+1000,tracks:['INTRADAY'],rankedVip}).candidates.some(c=>c.evidence.trigger==='NATIVE_PIVOT_RETEST');
  assert.ok(detect(true));assert.ok(!detect(false));
 }
});
test('pivot rejects late or uneconomic entries without substituting a farther target',()=>{
 const check=(bars:ReturnType<typeof exampleRetest>,symbol='XAUUSDT')=>nativePivotRetest(bars,1,symbol,'INTRADAY');
 const bars=exampleRetest();assert.equal(check(bars,'BTCUSDT'),null);
 bars[20].high=101.5;assert.equal(check(bars),null);
 bars[20].high=104;bars[58].high=104;assert.equal(check(bars),null);
 bars[58].high=101;bars[59].open=99.91;assert.equal(check(bars),null);
 assert.ok(check(bars,'EURUSDUSDT'));
 const input={market:'forex',referenceEntry:100,stop:99,tp1:102,side:'buy',track:'INTRADAY',
  source:{source:'BYBIT_LINEAR_KLINES',provider:'BYBIT',identity:'fixture',priceBasis:'LAST_TRADE'}} as const;
 assert.ok(costHeadroomBps({...input,sourceSymbol:'XAUUSDT'})<costHeadroomBps({...input,sourceSymbol:'EURUSDUSDT'}));
});
