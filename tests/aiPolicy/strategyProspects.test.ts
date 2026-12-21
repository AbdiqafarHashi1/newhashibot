import test from 'node:test';
import assert from 'node:assert/strict';
import {paperRows,type PaperIdea} from '../../supabase/functions/_shared/strategy-prospects.ts';
import {BYBIT_SOURCE,BYBIT_BASIS,BYBIT_IDENTITY,type BybitBook} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import {scannerObservation,type ScannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import {WIDTH} from '../../supabase/functions/_shared/vip-engine/types.ts';

const at=Date.parse('2026-12-16T23:00Z'),run='bed052e8-2284-46c4-9c92-eb888bd52bba';
const source={source:BYBIT_SOURCE,provider:'BYBIT',identity:BYBIT_IDENTITY,url:null,priceBasis:BYBIT_BASIS} as const;
function chart(frame:'5m'|'15m'|'1h'='5m',symbol='BTCUSDT'){
  const bars=Array.from({length:60},(_,i)=>({at:at-(59-i)*WIDTH[frame],
    open:100,high:101,low:99,close:100,volume:10}));
  const o=scannerObservation(symbol,symbol==='BTCUSDT'?'vip_crypto':'vip_forex_gold',frame,bars,source,[],at)!;
  return {...o,bars};
}
function sweep(){
  const o=chart();
  o.bars.at(-10)!.high=105;
  Object.assign(o.bars.at(-1)!,{open:99.7,low:98.5,high:100.3,close:100.1});
  return o;
}
const book:BybitBook={symbol:'BTCUSDT',at:at+900,bid:100.09,ask:100.11,bidSize:300,askSize:100,
  nextFunding:at+240000,fundingRate:.0005,fundingMinutes:480,spreadBps:2,mark:100.1,
  tick:.01,step:.01,minQty:.01,maxQty:500,minValue:5,maxLeverage:10,turnover:500000,openInterest:1000};

test('RULE capture uses only current native candles and emits the exact opening-time receipt',()=>{
  const o=sweep(),prior=structuredClone(o);
  const rows=paperRows([o,o],{},new Map(),at+90000);
  assert.deepEqual(o,prior);
  assert.equal(rows.filter(x=>x.method==='LIQUIDITY_SWEEP_REVERSAL').length,1);
  const row=rows.find(x=>x.method==='LIQUIDITY_SWEEP_REVERSAL')!;
  assert.deepEqual(Object.keys(row).sort(),'bar_ms cost_bps entry feed frame method origin regime session side stop symbol target variant'.split(' '));
  assert.equal(row.origin,'RULE');
  assert.equal(row.cost_bps,19);
  assert.equal(row.bar_ms,at-WIDTH['5m']);
  assert.equal(row.entry,100.1);
  assert.equal(row.target,105);
  assert(row.target-row.entry>=row.entry-row.stop+2*row.cost_bps*row.entry/10000);
  for(const change of [{identity:'other'},{provider:'BINANCE'},{sourceSymbol:'ETHUSDT'},
    {priceBasis:'mark'},{channel:'vip_forex_gold' as const},{frame:'4h' as const}])
    assert.deepEqual(paperRows([{...o,...change}],{},new Map(),at),[]);
  for(const now of [at-1,at+90001])assert.deepEqual(paperRows([o],{},new Map(),now),[]);
  assert.deepEqual(paperRows([o],{},new Map(),at,[],run),[]);
  o.bars.at(-10)!.high=101;
  assert.deepEqual(paperRows([o],{},new Map(),at),[]);
});

test('fresh top of book raises cost for spread and funding, stale or crossed quotes cannot support a reversal',()=>{
  const rows=(q:BybitBook)=>paperRows([sweep()],{},new Map([[book.symbol,q]]),at+1000);
  const plan=rows(book).find(x=>x.method==='BOOK_SUPPORTED_REVERSAL');
  assert(plan);
  assert.equal(plan.entry,book.ask);
  assert.equal(plan.cost_bps,23);
  for(const change of [{at:at-1},{at:at+1001},{symbol:'ETHUSDT'},{ask:100}])
    assert(!rows({...book,...change}).some(x=>x.method==='BOOK_SUPPORTED_REVERSAL'));
  assert.deepEqual(rows({...book,fundingRate:.02}),[]);
});

test('hourly close archives extend a short native tail only with contiguous undisputed history',()=>{
  const o=chart('1h');
  Object.assign(o.bars.at(-1)!,{low:100,high:101.8,open:100.1,close:101.7});
  const older=Array.from({length:12},(_,i)=>[at-(71-i)*WIDTH['1h'],100,101,i===7?91:99,100]);
  const find=(rows:number[][])=>paperRows([o],{BTCUSDT:rows},new Map(),at).find(x=>x.method==='MULTI_DAY_RANGE_BREAKOUT');
  assert(!find([]));
  const plan=find([...older,[at,100,250,1,100],[at+WIDTH['1h'],100,250,1,100]]);
  assert(plan);
  assert.equal(plan.cost_bps,28);
  assert.equal(plan.target,111);
  assert.equal(plan.bar_ms,at-WIDTH['1h']);
  assert(!find(older.slice(0,-1)));
  assert(!find([...older,[older[9][0],100,109,99,100]]));
  assert.equal(o.bars.length,60);
});

function nomination(frame:'5m'|'15m'|'1h',inverse=false){
  const o=chart(frame);
  for(const bar of o.bars.slice(-21,-6))Object.assign(bar,{open:108,high:109,low:107,close:108});
  if(inverse)for(const b of o.bars)Object.assign(b,{open:200-b.open,high:200-b.low,low:200-b.high,close:200-b.close});
  return o;
}
const ideas:PaperIdea[]=['RECLAIM_BUY','PULLBACK_BUY','BREAKOUT_BUY','NONE','UNKNOWN','RECLAIM_BUY']
  .map(idea=>({symbol:'BTCUSDT',track:'SCALP',idea}));
test('GPT reads only bound track nominations, including on a doji with no scanner trigger',()=>{
  for(const frame of ['5m','15m','1h'] as const){
    const track=frame==='5m'?'SCALP':frame==='15m'?'INTRADAY':'SWING';
    for(const inverse of [false,true]){
      const o=nomination(frame,inverse);
      const choices:PaperIdea[]=ideas.map(x=>({...x,track,idea:inverse?x.idea.replace('_BUY','_SELL'):x.idea}));
      const rows=paperRows([o],{},new Map(),at+3600000,choices,run);
      assert.deepEqual(paperRows([o],{},new Map(),at),[]);
      assert.equal(rows.length,3);
      assert.deepEqual(rows.map(x=>x.target),inverse?[94,91,81]:[106,109,119]);
      for(const x of rows){
        assert.equal(x.run_id,run);
        assert.equal(x.origin,'GPT');
        assert.equal(x.bar_ms,at-WIDTH[frame]);
        assert.equal(x.side,inverse?'sell':'buy');
        assert.equal(x.entry,100);
        assert(inverse?x.stop>100:x.stop<100);
      }
    }
  }
});

test('unbound, stale, wrong-symbol and unsupported GPT ideas cannot become rules',()=>{
  const o:ScannerObservation=nomination('5m');
  assert.deepEqual(paperRows([o],{},new Map(),at,ideas),[]);
  assert.deepEqual(paperRows([o],{},new Map(),at+3600001,ideas,run),[]);
  const mismatches:PaperIdea[]=[{...ideas[0],symbol:'ETHUSDT'},{...ideas[0],track:'SWING'},
    {...ideas[0],idea:'RECLAIM_SELL'},{...ideas[0],idea:'NONE'},{...ideas[0],idea:'TRADE'}];
  assert.deepEqual(paperRows([o],{},new Map(),at,mismatches,run),[]);
  assert.deepEqual(paperRows([chart()],{},new Map(),at,ideas.filter(x=>x.idea!=='BREAKOUT_BUY'),run),[]);
});
