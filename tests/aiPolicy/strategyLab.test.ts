import {ownerVipCandidates} from '../../supabase/functions/_shared/owner-vip-candidates.ts';
import {validateStrategyCandidate} from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
import {BYBIT_BASIS,BYBIT_IDENTITY,type BybitBook} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {findLabSetups,LAB_METHODS,type LabBook,type LabMethod} from '../../supabase/functions/_shared/strategy-lab.ts';
import {scannerObservation,type ScannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import {WIDTH} from '../../supabase/functions/_shared/vip-engine/types.ts';

const source={source:'BYBIT_LINEAR_KLINES' as const,provider:'BYBIT',identity:'fixture',url:null,priceBasis:'LAST_TRADE'};
function fixture(frame:'5m'|'15m'|'1h',at='2026-12-16T09:15Z',symbol='BTCUSDT',length=60){
  const end=Date.parse(at);
  const bars=Array.from({length},(_,i)=>({at:end-(length-i-1)*WIDTH[frame],
    open:100,low:99,high:101,close:100,volume:100}));
  const o=scannerObservation(symbol,symbol==='BTCUSDT'?'vip_crypto':'vip_forex_gold',frame,bars,source,[],end)!;
  return {...o,bars};
}
function put(o:ScannerObservation,ago:number,open:number,low:number,high:number,close:number,volume=100){
  Object.assign(o.bars.at(-1-ago)!,{open,low,high,close,volume});
}
function quote(o:ScannerObservation):LabBook{
  const mid=o.bars.at(-1)!.close;
  return {symbol:o.sourceSymbol,at:o.closedAt+100,now:o.closedAt+500,bid:mid-.01,ask:mid+.01,bidSize:300,askSize:100};
}
const methods=new Set<LabMethod>();
function check(o:ScannerObservation,method:LabMethod){
  const book=quote(o),snapshot=structuredClone(o);
  const all=findLabSetups(o,book);
  assert.deepEqual(o,snapshot);
  assert.equal(new Set(all.map(x=>x.method)).size,all.length);
  const setup=all.find(x=>x.method===method);
  assert(setup,method);
  methods.add(method);
  assert.equal(setup.side,'buy');
  assert(setup.atr>0&&setup.stop<setup.entry&&setup.entry<setup.target);
  const inverse=structuredClone(o);
  for(const b of inverse.bars)Object.assign(b,{open:200-b.open,high:200-b.low,low:200-b.high,close:200-b.close});
  const sell=findLabSetups(inverse,{...quote(inverse),bidSize:100,askSize:300}).find(x=>x.method===method);
  assert(sell,method+' sell');
  assert.equal(sell.side,'sell');
  for(const k of ['entry','stop','target'] as const)assert(Math.abs(sell[k]+setup[k]-200)<1e-8);
  for(const chart of [o,inverse]){
    const native={...chart,identity:BYBIT_IDENTITY,priceBasis:BYBIT_BASIS};
    const q=quote(native);
    if(chart===inverse){q.askSize=300;q.bidSize=100;}
    const c=ownerVipCandidates(native,q.now,q as unknown as BybitBook).find(x=>x.strategyId===method);
    assert(c,method);validateStrategyCandidate(c);
    assert.equal(c.side,chart===o?'buy':'sell');
    if(method==='BOOK_SUPPORTED_REVERSAL')assert(!ownerVipCandidates(native,q.now).some(x=>x.strategyId===method));
  }
  return setup;
}

test('all 15 detectors have directional mirrored fixtures including complete higher timeframes',()=>{
  const sweep=fixture('5m');
  put(sweep,0,99.5,97,100.8,100.5);
  check(sweep,'LIQUIDITY_SWEEP_REVERSAL');
  check(sweep,'VWAP_RECLAIM');
  check(sweep,'BOOK_SUPPORTED_REVERSAL');
  const expansion=fixture('5m');
  put(expansion,0,99.8,99.5,102.4,102,200);
  check(expansion,'MOMENTUM_EXPANSION');
  const recovery=fixture('5m');
  put(recovery,1,100,98,100,98.3);
  put(recovery,0,98.3,98.1,100.7,100.5);
  check(recovery,'FAILED_BREAKDOWN_RECOVERY');

  const retest=fixture('15m');
  for(let i=1;i<=3;i++)put(retest,i,101.1,101,102,101.4);
  put(retest,0,101.3,100.8,102.3,102);
  check(retest,'BREAKOUT_SUSTAINED_RETEST');
  const opening=fixture('15m');
  put(opening,0,100,99.8,102.3,102);
  check(opening,'OPENING_RANGE_BREAKOUT');
  const trend=fixture('15m');
  put(trend,9,101,99,106,100);
  put(trend,11,100,97,101,100);
  for(let i=1;i<=8;i++)put(trend,i,103,102,104,103.5);
  put(trend,1,103,102,104,103);
  put(trend,0,103,101.5,105,104.5);
  check(trend,'TREND_PULLBACK_CONTINUATION');
  check(trend,'LIQUIDITY_SWEEP_CONTINUATION');
  const momentum=fixture('15m','2026-12-16T10:00Z');
  put(momentum,7,96,95,100,99);
  put(momentum,2,100,99,101.2,101);
  put(momentum,0,100,99.7,102.3,102);
  check(momentum,'SESSION_MOMENTUM');

  const days=fixture('1h','2026-12-16T01:00Z');
  for(let i=25;i<=48;i++)put(days,i,97,96,98,97);
  put(days,11,100,99,110,101);
  put(days,2,100,99,101,100.5);
  put(days,0,100,99.5,102.5,102);
  check(days,'DAILY_TREND_CONTINUATION');
  const breakout=fixture('1h','2026-12-16T01:00Z');
  put(breakout,0,100,99.8,102.3,102);
  check(breakout,'MULTI_DAY_RANGE_BREAKOUT');
  const reversal=fixture('1h','2026-12-16T09:00Z');
  put(reversal,10,100,99,109,100);
  put(reversal,6,100,98,101,100);
  put(reversal,3,100,97,101,100);
  put(reversal,0,100,99,102.3,102);
  check(reversal,'FOUR_HOUR_STRUCTURAL_REVERSAL');
  const tight=fixture('1h','2026-12-16T09:00Z');
  for(let i=1;i<=6;i++)put(tight,i,100,99.5,100.5,100);
  put(tight,0,100,99.8,101.3,101.1);
  check(tight,'VOLATILITY_COMPRESSION_BREAKOUT');
  const support=fixture('1h','2026-12-16T09:00Z');
  put(support,6,100,98,101,100);
  put(support,0,99.5,98.2,100.8,100.5);
  check(support,'HIGHER_TIMEFRAME_SUPPORT_REJECTION');
  assert.deepEqual([...methods].sort(),[...LAB_METHODS].sort());
});

test('real exchange volume and a fresh native book are independent evidence requirements',()=>{
  const o=fixture('5m');
  put(o,0,99.5,97,100.8,100.5);
  const book=quote(o);
  const hasBook=(x:ScannerObservation,b?:LabBook)=>findLabSetups(x,b).some(s=>s.method==='BOOK_SUPPORTED_REVERSAL');
  assert(hasBook(o,book));
  assert(!hasBook(o));
  for(const change of [{symbol:'ETHUSDT'},{at:o.closedAt-1},{at:book.now+1},{now:book.at+15001},
    {now:o.closedAt+300000,at:o.closedAt+300000},{bidSize:0},{bidSize:150},{ask:book.bid-.01}])
    assert(!hasBook(o,{...book,...change}));
  assert(!hasBook({...o,provider:'BINANCE'},book));
  o.bars.at(-8)!.volume=0;
  assert(!findLabSetups(o).some(s=>s.method==='VWAP_RECLAIM'));
  assert(findLabSetups(o).some(s=>s.method==='LIQUIDITY_SWEEP_REVERSAL'));
});

test('London and New York opening ranges follow local clocks across DST changes for forex and gold',()=>{
  for(const [at,name] of [['2026-07-15T08:15Z','LONDON'],['2026-12-16T09:15Z','LONDON'],
    ['2026-07-15T14:45Z','NEW_YORK'],['2026-12-16T15:45Z','NEW_YORK']]){
    for(const symbol of ['EURUSDUSDT','XAUUSDT']){
      const o=fixture('15m',at,symbol);
      put(o,0,100,99.8,102.3,102);
      const setup=check(o,'OPENING_RANGE_BREAKOUT');
      assert.equal(setup.variant,symbol==='XAUUSDT'?'gold':'forex');
      assert.equal(setup.session,name);
      assert.equal(setup.targetSource,'MEASURED_RANGE');
      put(o,1,100,99,102.1,102);
      assert(!findLabSetups(o).some(x=>x.method==='OPENING_RANGE_BREAKOUT'));
    }
  }
});

test('a missing hour, malformed bar, future close or incomplete second day cannot be filled in',()=>{
  const o=fixture('1h','2026-12-16T01:00Z');
  put(o,0,100,99.8,102.3,102);
  const day=(x:ScannerObservation)=>findLabSetups(x).some(s=>s.method==='MULTI_DAY_RANGE_BREAKOUT');
  assert(day(o));
  assert(!day({...o,bars:o.bars.slice(-48)}));
  assert(!day({...o,bars:o.bars.filter((_,i)=>i!==14)}));
  assert(!day({...o,closedAt:o.closedAt-3600000}));
  assert(!day({...o,frame:'4h'}));
  o.bars.at(-2)!.low=NaN;
  assert(!day(o));
});

test('two full New York days use the FX roll and exclude the missing gold maintenance hour',()=>{
  for(const [at,closedHour] of [['2026-07-15T23:00Z',22],['2026-12-17T00:00Z',23]] as const){
    for(const symbol of ['USDJPYUSDT','XAUUSDT']){
      const o=fixture('1h',at,symbol,50);
      if(symbol==='XAUUSDT')o.bars=o.bars.filter(x=>new Date(x.at).getUTCHours()!==closedHour);
      put(o,0,100,99.8,102.3,102);
      const s=check(o,'MULTI_DAY_RANGE_BREAKOUT');
      assert.equal(s.variant,symbol==='XAUUSDT'?'gold':'forex');
      const partial={...o,bars:o.bars.slice(1)};
      assert(!findLabSetups(partial).some(x=>x.method===s.method));
    }
  }
});

test('no book, volume or FX session is inferred from a lookalike source',()=>{
  const fx=fixture('5m','2026-12-16T10:00Z','EURUSD');
  put(fx,0,99.5,97,100.8,100.5);
  const rows=findLabSetups({...fx,source:'SIGNAL_FOREX_READER',provider:'BROKER'},quote(fx));
  assert.deepEqual(rows.map(s=>s.method),['LIQUIDITY_SWEEP_REVERSAL']);
  assert.deepEqual(findLabSetups({...fx,channel:'vip_crypto'}),[]);
  const weekend=fixture('5m','2026-12-19T10:00Z','EURUSDUSDT');
  put(weekend,0,99.5,97,100.8,100.5);
  assert.deepEqual(findLabSetups(weekend),[]);
  const maintenance=fixture('1h','2026-12-16T23:00Z','XAUUSDT');
  put(maintenance,0,100,99.8,102.3,102);
  assert.deepEqual(findLabSetups(maintenance),[]);
});
