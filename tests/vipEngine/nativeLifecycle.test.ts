import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceNative,emptyNativeState,renderNativeSignal,NATIVE_GAP_GRACE_MS,type NativeSeries } from '../../supabase/functions/_shared/vip-engine/native-reference.ts';
import { nativeSignalCatalog,nativeKey } from '../../supabase/functions/_shared/vip-engine/native-catalog.ts';
import { yenLondonSource } from '../../supabase/functions/_shared/vip-engine/published-fx-rules.ts';
import type { Bar } from '../../supabase/functions/_shared/vip-engine/types.ts';
const five=300000;
const bar=(at:number,c:number,spread=.01):Bar=>({at,open:c,close:c,high:c+spread,low:c-spread,volume:10});
const spot='EXT-SPOT-PowerTower',symbol='DOGEUSDT';
const spotSeries=(bars:Bar[],nextOpen?:number):NativeSeries=>({symbol,venue:'SPOT',frame:'5m',bars,nextOpen});
test('native Spot entry keeps source stop, no made-up target, and original fee-adjusted ROI settlement after pause',()=>{
 const at=Date.UTC(2026,1,3,12),bars=Array.from({length:40},(_,i)=>bar(at-(39-i)*five,.1,.001));
 const a=advanceNative(emptyNativeState(),{at,series:[spotSeries(bars,.1)],allows:(id,s)=>id===spot&&s===symbol});
 const e=a.events.find(x=>x.signal_status==='CONFIRMED');assert.ok(e);
 assert.ok(Math.abs(e.sl-.0712)<1e-12);assert.equal(e.tp1,undefined);assert.match(renderNativeSignal(e),/Strategy exit schedule/);
 assert.equal(Object.keys(a.state.positions).length,1);
 const b=advanceNative(a.state,{at:at+five,series:[spotSeries([...bars,bar(at+five,.13,.001)])],allows:()=>false});
 assert.equal(b.events.length,0);assert.equal(b.results.length,1);assert.equal(b.results[0].outcome,'TP1');assert.equal(Object.keys(b.state.positions).length,0);
 assert.ok(b.results[0].netR!>0);
});
test('native references refuse missing bars and settle conservatively on replayed recovery',()=>{
 const at=Date.UTC(2026,1,3,12),bars=Array.from({length:40},(_,i)=>bar(at-(39-i)*five,.1,.001));
 const a=advanceNative(emptyNativeState(),{at,series:[spotSeries(bars,.1)],allows:(id,s)=>id===spot&&s===symbol});
 const b=advanceNative(a.state,{at:at+2*five,series:[spotSeries([bar(at+2*five,.05,.001)])],allows:()=>false});
 assert.equal(b.results.length,0);assert.ok(b.gaps.length);assert.equal(b.state.positions[nativeKey(spot,symbol)].lastAt,at);
 const c=advanceNative(b.state,{at:at+3*five,series:[spotSeries([...bars,bar(at+five,.05,.001),bar(at+2*five,.05,.001),bar(at+3*five,.05,.001)])],allows:()=>false});
 assert.equal(c.results[0].outcome,'STOP');assert.equal(c.results[0].exitPrice,.05);
});
test('symbol occupancy and disabled strategies cannot create extra native publications',()=>{
 const at=Date.UTC(2026,1,3,12),bars=Array.from({length:40},(_,i)=>bar(at-(39-i)*five,.1,.001));
 const data=[spotSeries(bars,.1)];
 assert.equal(advanceNative(emptyNativeState(),{at,series:data,allows:()=>false}).events.length,0);
 assert.equal(advanceNative(emptyNativeState(),{at,series:data,allows:()=>true,occupied:new Set([symbol])}).events.length,0);
});
test('source M5 London wide window preserves USDJPY-only scope and six-hour exit without fixed TP',()=>{
 const start=Date.UTC(2026,1,3),at=start+11*3600000+five;
 const rows=Array.from({length:(at-start)/five},(_,i)=>bar(start+(i+1)*five,150,.1));
 rows[rows.length-1]=bar(at,150.3,.05);
 const e=yenLondonSource('USDJPY',rows,undefined,'M5_WIDE');assert.ok(e);assert.equal(e.target,null);assert.equal(e.timeStopMinutes,360);
 assert.equal(yenLondonSource('EURJPY',rows,undefined,'M5_WIDE'),undefined);
 assert.equal(yenLondonSource('USDJPY',rows,at-five,'M5_WIDE'),undefined);
 assert.equal(nativeSignalCatalog['FX-EXT-LONDON-M5'].frame,'5m');
 const series:NativeSeries[]=[{symbol:'USDJPY',venue:'FX_BID',frame:'5m',bars:rows}];
 const allowed=(id:string,s:string)=>id==='FX-EXT-LONDON-M5'&&s==='USDJPY';
 assert.equal(advanceNative(emptyNativeState(),{at,series,allows:allowed}).events.length,0);
 const a=advanceNative(emptyNativeState(),{at,series,allows:allowed,fxCalendarClear:()=>true});
 const confirmed=a.events.find(x=>x.signal_status==='CONFIRMED');assert.ok(confirmed);assert.equal(confirmed.tp1,undefined);
 assert.equal(Date.parse(confirmed.exit_by!),at+360*60000);
 const later=Array.from({length:72},(_,i)=>bar(at+(i+1)*five,150.31,.01));
 const b=advanceNative(a.state,{at:at+72*five,series:[{...series[0],bars:[...rows,...later]}],allows:()=>false});
 assert.equal(b.results[0].outcome,'TIME_EXIT');assert.equal(Object.keys(b.state.positions).length,0);
});

test('persistent rollover gap is unscored after recovery grace and releases symbol only on fresh bars',()=>{
 const at=Date.UTC(2026,1,3,22),strategy='FX-EXT-SR-RETEST',symbol='USDJPY',key=nativeKey(strategy,symbol);
 const initial=emptyNativeState();initial.at=at;initial.positions[key]={id:'rollover',strategy,symbol,direction:'LONG',channel:'vip_forex_gold',entry:150,initialStop:149,stop:149,target:151,deadline:null,openedAt:at-five,lastAt:at,peak:150,version:'1.0.0'};
 const series=(t:number):NativeSeries[]=>[{symbol,venue:'FX_BID',frame:'5m',bars:[bar(t,150)]}];
 const first=advanceNative(initial,{at:at+2*five,series:series(at+2*five),allows:()=>false});
 assert.equal(first.state.positions[key].gapSince,at+2*five);assert.equal(first.results.length,0);
 const due=at+2*five+NATIVE_GAP_GRACE_MS;
 const stale=advanceNative(first.state,{at:due,series:[],allows:()=>false});assert.ok(stale.state.positions[key]);
 const final=advanceNative(stale.state,{at:due+five,series:series(due+five),allows:()=>false});
 assert.equal(final.state.positions[key],undefined);assert.equal(final.results.length,1);assert.equal(final.results[0].outcome,'UNRESOLVED');
 assert.equal(final.results[0].exitPrice,undefined);assert.equal(final.results[0].netR,undefined);
 assert.equal(advanceNative(final.state,{at:due+2*five,series:series(due+2*five),allows:()=>false}).results.length,0);
});
test('known closed session is not a missing candle and recovery clears the gap timer',()=>{
 const at=Date.UTC(2026,1,3,22),strategy='FX-EXT-SR-RETEST',symbol='GBPUSD',key=nativeKey(strategy,symbol);
 const initial=emptyNativeState();initial.at=at;initial.positions[key]={id:'rollover',strategy,symbol,direction:'LONG',channel:'vip_forex_gold',entry:1.3,initialStop:1.2,stop:1.2,target:1.4,deadline:null,openedAt:at-five,lastAt:at,peak:1.3,version:'1.0.0'};
 const rows=[bar(at+2*five,1.3,.001)];const series:NativeSeries[]=[{symbol,venue:'FX_BID',frame:'5m',bars:rows}];
 const a=advanceNative(initial,{at:at+2*five,series,allows:()=>false,fxAdjacent:()=>true});assert.equal(a.state.positions[key].lastAt,at+2*five);assert.equal(a.state.positions[key].gapSince,undefined);
 const b=advanceNative(initial,{at:at+2*five,series,allows:()=>false});assert.ok(b.state.positions[key].gapSince);
 const c=advanceNative(b.state,{at:at+3*five,series:[{...series[0],bars:[bar(at+five,1.3,.001),...rows,bar(at+3*five,1.3,.001)]}],allows:()=>false});
 assert.equal(c.state.positions[key].gapSince,undefined);assert.equal(c.state.positions[key].lastAt,at+3*five);assert.equal(c.results.length,0);
});
