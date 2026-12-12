import assert from 'node:assert/strict';
import test from 'node:test';
import { advanceNative, emptyNativeState,renderNativeSignal,type NativeSeries } from '../../supabase/functions/_shared/vip-engine/native-reference.ts';
import type { Bar } from '../../supabase/functions/_shared/vip-engine/types.ts';
const five=300000,quarter=3*five,at=Date.UTC(2026,1,3,9);
const bar=(t:number,price:number,spread:number):Bar=>({at:t,open:price,high:price+spread,low:price-spread,close:price,volume:100});
const id='EXT-SPOT-PowerTower',symbol='DOGEUSDT',k=id+':'+symbol;
const spot=(bars:Bar[],nextOpen?:number):NativeSeries=>({venue:'SPOT',frame:'5m',symbol,bars,nextOpen});
const history=Array.from({length:40},(_,i)=>bar(at-(39-i)*five,.1,.001));
const start=()=>advanceNative(emptyNativeState(),{at,series:[spot(history,.1)],allows:(s,p)=>s===id&&p===symbol});
test('source ROI, stop-first ambiguity, pause and duplicate scan',()=>{
 const first=start(),confirmed=first.events.find(e=>e.signal_status==='CONFIRMED');
 assert.ok(confirmed);assert.equal(confirmed.tp1,undefined);assert.ok(Math.abs(first.state.positions[k].stop-.0712)<1e-10);
 assert.match(renderNativeSignal(confirmed),/Strategy exit schedule/);
 assert.equal(advanceNative(first.state,{at,series:[],allows:()=>true}).events.length,0);
 const hit={...bar(at+five,.1,.001),high:.13,close:.12};
 const result=advanceNative(first.state,{at:at+five,series:[spot([...history,hit])],allows:()=>false});
 assert.equal(result.results[0].outcome,'TP1');assert.equal(result.events.length,0);assert.equal(result.state.positions[k],undefined);
 const both=advanceNative(first.state,{at:at+five,series:[spot([...history,{...hit,low:.06}])],allows:()=>false});
 assert.equal(both.results[0].outcome,'STOP');assert.ok(Math.abs(both.results[0].exitPrice!-.0712)<1e-10);
});
test('missing reference bars leave position active',()=>{
 const first=start(),r=advanceNative(first.state,{at:at+2*five,series:[spot([...history,bar(at+2*five,.1,.001)])],allows:()=>false});
 assert.ok(r.state.positions[k]);assert.equal(r.results.length,0);assert.ok(r.gaps.some(g=>g.includes('MISSING_REFERENCE_BARS')));
});
test('USDJPY session breakout has six-hour exit and requires clear calendar',()=>{
 const t=Date.UTC(2026,1,3,7,15),sym='USDJPY',strategy='FX-EXT-LONDON';
 const bars=Array.from({length:55},(_,i)=>bar(t-(54-i)*quarter,150,.1));
 bars[bars.length-1]=bar(t,150.3,.02);
 const series:NativeSeries={symbol:sym,venue:'FX_BID',frame:'15m',bars};
 const allow=(s:string,p:string)=>s===strategy&&p===sym;
 assert.equal(advanceNative(emptyNativeState(),{at:t,series:[series],allows:allow}).events.length,0);
 const a=advanceNative(emptyNativeState(),{at:t,series:[series],allows:allow,fxCalendarClear:()=>true});
 const e=a.events.find(x=>x.signal_status==='CONFIRMED');assert.ok(e);assert.equal(e.tp1,undefined);
 const end=t+360*60000,observed=Array.from({length:72},(_,i)=>bar(t+(i+1)*five,150.3,.02));
 const b=advanceNative(a.state,{at:end,series:[{symbol:sym,venue:'FX_BID',frame:'5m',bars:observed}],allows:()=>false});
 assert.equal(b.results[0].outcome,'TIME_EXIT');assert.equal(b.results[0].closedAt,end);
});
