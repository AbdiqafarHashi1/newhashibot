import type {StrategyAdmissionPolicy, StrategyCandidate, StrategySide, StrategyTrack} from './strategy-gpt-candidates.ts';
import type {Bar} from './vip-engine/types.ts';
import {BYBIT_TRADFI} from './bybit-opportunity-market.ts';
import {nativeFeesBps, nativeSlippageBps} from './strategy-blocks.ts';
import {structuralStop} from './strategy-spacing.ts';
import {rangeHold} from './operating-horizon.ts';

const minimumNetR=(symbol:string)=>symbol==='XAUUSDT'?1.25:1;

/** Apply the VIP chase limit and gold's minimum payoff to the whole signed
 * quote interval. Fees, slippage, spread, funding and price ticks still come
 * from the pinned native policy and the current instrument's order book. */
export function nativeFxPolicy(c:StrategyCandidate,policy:StrategyAdmissionPolicy):StrategyAdmissionPolicy{
 if(c.market!=='forex'||c.source.source!=='BYBIT_LINEAR_KLINES'||c.source.provider!=='BYBIT'||
   c.sourceSymbol!==c.symbol||!BYBIT_TRADFI.includes(c.sourceSymbol))return policy;
 const maximumAdverseAtr=Math.min(policy.maximumAdverseAtr,.25,.20*Math.abs(c.referenceEntry-c.stop)/c.atr);
 return {...policy,maximumAdverseAtr,minimumNetRewardR:Math.max(policy.minimumNetRewardR,minimumNetR(c.sourceSymbol))};
}

const period={SCALP:300000,INTRADAY:900000,SWING:3600000};
const mean=(bars:readonly Bar[])=>bars.reduce((sum,b)=>sum+b.close,0)/bars.length;
type Pullback={
 family:'TREND_PULLBACK';side:StrategySide;boundary:number;stop:number;target:number;
 thesis:string;evidence:Record<string,number|string|boolean>;
};

/** A directional drive left a visible extreme. A controlled retreat then
 * closed inside the 8/20 mean band and the very next candle recovered the
 * faster mean. Use the actual drive extreme, never an extrapolated target. */
export function nativeFxPullback(bars:readonly Bar[],atr:number,symbol:string,track:StrategyTrack):Pullback|null{
 if(!BYBIT_TRADFI.includes(symbol)||bars.length<32||!Number.isFinite(atr)||atr<=0)return null;
 const rows=bars.slice(-32),last=rows[31],prev=rows[30],span=last.high-last.low;
 if(rows.some((b,i)=>![b.low,b.high,b.open,b.close].every(x=>Number.isFinite(x)&&x>0)||
  b.low>Math.min(b.open,b.close)||b.high<Math.max(b.open,b.close)||
  !Number.isSafeInteger(b.at)||b.at!==last.at-(31-i)*period[track]))return null;
 const d=Math.sign(last.close-last.open),gold=symbol==='XAUUSDT';
 if(!d||span<=0||span>2*atr)return null;
 const side=d>0?'buy':'sell',favorable=(b:Bar)=>d>0?b.high:b.low,adverse=(b:Bar)=>d>0?b.low:b.high;
 const fast=mean(rows.slice(23,31)),slow=mean(rows.slice(11,31)),wick=adverse(last);
 // Prev must already be a pullback into value, so the current full-body
 // recovery cannot be inferred from a touch or from the prior impulse.
 if(d*(fast-slow)<=0||d*(slow-mean(rows.slice(7,27)))<=0||
    d*(prev.close-fast)>=0||d*(prev.close-slow)<=0||d*(prev.close-rows[29].close)>=0||
    d*(last.close-fast)<=0||d*(last.close-prev.close)<=0||d*(wick-fast)>.15*atr||
    d*(last.close-wick)<(gold?.75:.65)*span||gold&&d*(last.open-wick)<.20*span)return null;
 const leg=rows.slice(11,31);
 const impulse=leg.reduce((best,b)=>d*(favorable(b)-favorable(best))>0?b:best);
 const i=rows.indexOf(impulse),target=favorable(impulse);
 if(i<25||i>29||d*(impulse.close-impulse.open)<.5*atr||
    d*(impulse.close-adverse(impulse))<.65*(impulse.high-impulse.low))return null;
 const pullback=rows.slice(i+1);
 if(pullback.some((b,j)=>d*(favorable(b)-target)>=0||d*(adverse(b)-slow)<0||
    (j<pullback.length-2&&d*(b.close-fast)<=0)))return null;
 // An opposing swing made on the retreat is a nearer barrier. Never skip
 // over it to meet a cost hurdle. A fresh setup must then be observed.
 if(pullback.slice(1,-1).some((b,k)=>d*(favorable(b)-last.close)>0&&
    d*(favorable(b)-favorable(pullback[k]))>=0&&d*(favorable(b)-favorable(pullback[k+2]))>=0))return null;
 const anchor=pullback.map(adverse).reduce((x,y)=>d*(x-y)<0?x:y);
 const stop=anchor-d*.1*atr;
 if(stop<=0)return null;
 const geometry={market:'forex',strategyId:'TREND_PULLBACK',referenceEntry:last.close,confirmedAt:last.at,
   confirmationBoundary:fast,track,side,atr,stop,evidence:{}} as const;
 let spaced:number;
 try{spaced=structuralStop(geometry,rows).stop;}catch{return null;}
 const risk=d*(last.close-spaced),reward=d*(target-last.close);
 const baseCost=last.close*(nativeFeesBps+nativeSlippageBps)/10000;
 // Feasibility at the closed price only. Exact native tick rounding, spread,
 // funding and the installed profile horizon are checked again on admission.
 if(!(risk>0&&reward-baseCost>=minimumNetR(symbol)*(risk+baseCost))||
    rangeHold({...geometry,maxHoldBars:{SCALP:12,INTRADAY:24,SWING:48}[track]},last.close,target))return null;
 return {family:'TREND_PULLBACK',side,boundary:fast,stop,target,
  thesis:'The pullback held the 20-bar mean and reclaimed the eight-bar mean. The objective is the untouched impulse extreme.',
  evidence:{trigger:'NATIVE_MEAN_RECOVERY',fastMean:fast,slowMean:slow,impulseAt:impulse.at,
   trendWindowStart:leg[0].at,trendWindowEnd:prev.at,targetSource:'OBSERVED_PRIOR_EXTREME'}};
}
