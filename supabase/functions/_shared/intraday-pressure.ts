import type {ScannerObservation} from './scanner-observation.ts';
import type {StrategyCandidate} from './strategy-gpt-candidates.ts';

// All comparisons are made on the signal feed. Exclude the trigger from the
// run and from the prior range. In particular a red candle after a rally
// cannot erase the run-in that makes a short reversal questionable.
export function intradayPressure(o:ScannerObservation){
 if(o.frame!=='15m'||o.channel!=='vip_crypto')return;
 const b=o.bars,atr=o.facts.atr14,last=b.at(-1)!,prior=b.at(-2)!;
 if(b.length<21||!Number.isFinite(atr)||atr<=0||
   b.some((bar,i)=>bar.at!==o.closedAt-(b.length-1-i)*900000))return;
 const range=b.slice(-21,-1);
 const sign=Math.sign(prior.close-b.at(-3)!.close);
 let run=0;
 for(let i=b.length-2;i>0&&sign*(b[i].close-b[i-1].close)>0;i--)run+=sign;
 const high=Math.max(...range.map(x=>x.high)),low=Math.min(...range.map(x=>x.low));
 return {
  run,above:Math.max(0,(last.high-high)/atr),below:Math.max(0,(low-last.low)/atr),
  through:last.close>prior.high?1:last.close<prior.low?-1:0
 };
}
export type IntradayPressure=NonNullable<ReturnType<typeof intradayPressure>>;
export function validPressure(p:IntradayPressure){
 return !!p&&typeof p==='object'&&Object.keys(p).sort().join(' ')==='above below run through'&&
  Number.isSafeInteger(p.run)&&Math.abs(p.run)<=498&&[-1,0,1].includes(p.through)&&
  [p.above,p.below].every(x=>Number.isFinite(x)&&x>=0&&x<=15);
}

// Only the immediate reversal can inherit an approval from before the sweep.
// A two-bar reclaim already has a separate completed confirmation candle.
export function needsReversalReview(c:Pick<StrategyCandidate,'market'|'track'|'strategyId'|'side'|'evidence'>,
 pressure:IntradayPressure|undefined){
 if(c.market!=='crypto'||c.track!=='INTRADAY'||c.strategyId!=='FAILED_BREAKOUT'||c.evidence.sweepAt!==undefined)return false;
 if(!pressure||!validPressure(pressure))return true;
 const d=c.side==='buy'?1:-1;
 return d*pressure.run<=-4&&(d===1?pressure.below:pressure.above)<0.2-1e-10&&pressure.through!==d;
}
