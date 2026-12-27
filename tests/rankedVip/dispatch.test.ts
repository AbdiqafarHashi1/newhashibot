import {test} from 'node:test';
import assert from 'node:assert/strict';
import {quoteGroups,forexDiscoveryWindow} from '../../supabase/functions/_shared/vip-dispatch.ts';
import {rankedQueue} from '../../supabase/functions/_shared/ranked-vip.ts';
import {BYBIT_IDENTITY,BYBIT_SOURCE,BYBIT_BASIS} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import {scannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import {discoverStrategyCandidates} from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
const at=Date.parse('2026-12-22T12:00:00Z');
const bars=Array.from({length:60},(_,i)=>({at:at-(59-i)*900000,open:99.6,high:100,low:99,close:99.7,volume:50}));
bars[8].high=105;bars[20].high=104;
Object.assign(bars[58],{open:99.8,high:101,low:99.6,close:100.7});
Object.assign(bars[59],{open:100.15,high:100.7,low:99.9,close:100.6});
const feed={bars,sourceSymbol:'XAUUSDT',source:BYBIT_SOURCE,provider:'BYBIT',identity:BYBIT_IDENTITY,url:null,priceBasis:BYBIT_BASIS} as const;
const o=scannerObservation('XAUUSDT','vip_forex_gold','15m',bars,feed,[],at)!;
test('ranked FX uses the cached swing without changing the 32 compact model candles',()=>{
 assert.equal(o.bars.length,32);
 const richer=forexDiscoveryWindow(o,{...feed,bars:[...bars,{...bars[59],at:at+900000,high:107}]});
 assert.equal(richer.bars.length,60);assert.equal(richer.bars.at(-1)?.at,at);
 assert.equal(o.bars.length,32);
 const c=discoverStrategyCandidates(richer,{now:at+100,rankedVip:true,tracks:['INTRADAY']}).candidates.find(x=>x.evidence.trigger==='NATIVE_PIVOT_RETEST');
 assert.equal(c?.tp1,104);assert.equal(c?.observationId,o.id);
});
test('FX discovery cannot join a different source or symbol, missing candles or a revised history',()=>{
 for(const update of [{identity:'other'},{provider:'other'},{sourceSymbol:'XAUUSD.s'},{bars:bars.slice(1)},
   {bars:bars.map((b,i)=>i===38?{...b,high:103}:b)},{bars:bars.map((b,i)=>i===8?{...b,at:b.at+900000}:b)}]){
   assert.strictEqual(forexDiscoveryWindow(o,{...feed,...update}),o);
 }
});
test('quote by symbol, compare competing methods first, never wait behind unrelated quotes',async()=>{
 let time=at;
 const q=rankedQueue(),sent:string[]=[],holds:string[]=[];
 function item(market:'crypto'|'forex',sourceSymbol:string,id:string,score:number,decision='APPROVE'){
  return {candidate:{market,sourceSymbol},review:{decision},id,score};
 }
 const items=[item('crypto','DOGEUSDT','hold',0,'HOLD'),item('crypto','BTCUSDT','base',63),
  item('crypto','ETHUSDT','ether',75),item('forex','XAUUSDT','gold',77),item('crypto','BTCUSDT','alt',80)];
 for(const group of quoteGroups(items)){
  for(const x of group){
   const {market,sourceSymbol:symbol}=x.candidate;
   q.offer({market,symbol,id:x.id,score:x.score,expires:time+15000,dispatch:async()=>{sent.push(x.id);return true}});
   time+=6000;
  }
  await q.flush(()=>time,s=>holds.push(s));
 }
 assert.deepEqual(sent,['gold','alt','ether']);
 assert.deepEqual(holds,['VIP_DUPLICATE_OR_ACTIVE_SYMBOL']);
});
