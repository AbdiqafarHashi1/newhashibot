import {test} from 'node:test';
import assert from 'node:assert/strict';
import {intradayPressure,needsReversalReview,validPressure} from '../../supabase/functions/_shared/intraday-pressure.ts';
import type {ScannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';

const candidate={market:'crypto',track:'INTRADAY',side:'sell',strategyId:'FAILED_BREAKOUT',evidence:{}} as const;
function chart(){
 const bars=Array.from({length:32},(_,i)=>({at:900000*(i+1),open:7.827,high:7.841,low:7.814,close:7.827,volume:1}));
 bars[16].high=7.873;
 [7.836,7.844,7.854,7.858,7.864,7.865,7.870].forEach((close,i)=>{
  Object.assign(bars[24+i],{open:bars[23+i].close,close,high:close,low:bars[23+i].close-.012});
 });
 Object.assign(bars[31],{open:7.870,high:7.874,low:7.856,close:7.860});
 return {bars,frame:'15m',closedAt:bars[31].at,channel:'vip_crypto',facts:{atr14:.020857142857143}} as ScannerObservation;
}
test('LINK-shaped one-tick sweep keeps the seven preceding closes separate from the trigger',()=>{
 const o=chart(),p=intradayPressure(o)!;
 assert.equal(p.run,7);assert.equal(p.through,0);
 assert(Math.abs(p.above-.0479452)<1e-6);assert(validPressure(p));
 assert(needsReversalReview(candidate,p));
 assert(!needsReversalReview(candidate,{...p,above:.2}));
 assert(!needsReversalReview(candidate,{...p,run:3}));
 assert(!needsReversalReview(candidate,{...p,through:-1}));
 assert(!needsReversalReview({...candidate,evidence:{sweepAt:o.bars[30].at}},p));
 assert(!needsReversalReview({...candidate,side:'buy'},p));
 assert(!needsReversalReview({...candidate,strategyId:'BREAKOUT_RETEST'},p));
 assert(!needsReversalReview({...candidate,market:'forex'},p));
 assert(!needsReversalReview({...candidate,track:'SCALP'},p));
 assert(!needsReversalReview({...candidate,track:'SWING'},p));
 assert(!validPressure({...p,above:Infinity}));
 assert(!validPressure({...p,run:2.2}));
 assert(!validPressure({...p,extra:'text'} as typeof p));
 assert.equal(intradayPressure({...o,frame:'5m'}),undefined);
 assert.equal(intradayPressure({...o,channel:'vip_forex_gold'}),undefined);
 const mirror={...o,bars:o.bars.map(b=>({...b,open:16-b.open,close:16-b.close,high:16-b.low,low:16-b.high}))};
 const m=intradayPressure(mirror)!;
 assert.equal(m.run,-7);assert(needsReversalReview({...candidate,side:'buy'},m));
 const gap={...o,bars:o.bars.filter((_,i)=>i!==25)};
 assert.equal(intradayPressure(gap),undefined);
});
