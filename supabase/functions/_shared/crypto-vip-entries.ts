import type { Bar } from './vip-engine/types.ts';
import type { Proposal, StrategyCandidate, StrategyFamily, StrategyTrack } from './strategy-gpt-candidates.ts';
import { costHeadroomBps, nativeFeesBps, nativeSlippageBps } from './strategy-blocks.ts';
import { spaceCryptoSetup } from './strategy-spacing.ts';
import { entryHold } from './vip-focus.ts';
import { cryptoSignalConfirmation } from './crypto-signal-confirmation.ts';
import { rangeHold } from './operating-horizon.ts';

type Direction = 1 | -1;
const edge = (bar:Bar,d:Direction) => d===1 ? bar.high : bar.low;
const back = (bar:Bar,d:Direction) => d===1 ? bar.low : bar.high;

// Strict two-sided pivot formed before the setup. Select the nearest barrier
// above/below the entry. Never skip it to satisfy a fee or reward threshold.
function barrier(rows:readonly Bar[],d:Direction,before:number) {
  const entry=rows.at(-1)!.close;
  let best:Bar|undefined;
  for(let i=2;i+2<before;i++){
    const value=edge(rows[i],d);
    if(d*(value-entry)<=0||best&&d*(value-edge(best,d))>=0)continue;
    if(rows.slice(i-2,i).some(b=>d*(edge(b,d)-value)>=0)||
       rows.slice(i+1,-1).some(b=>d*(edge(b,d)-value)>=0))continue;
    best=rows[i];
  }
  return best;
}

// Inside the preceding hour's move, look for a six-bar pause, then a
// directional break and immediate first defence. Use an actual earlier
// pivot as the objective, even if the pause's own width was very small.
function pauseRetest(rows:readonly Bar[],atr:number,d:Direction):Proposal|null {
  const last=rows.at(-1)!, impulse=rows.at(-2)!, base=rows.slice(-8,-2);
  const high=Math.max(...base.map(b=>b.high)),low=Math.min(...base.map(b=>b.low));
  const level=d===1?high:low, touch=back(last,d);
  if(!(high>low)||high-low>2*atr||d*(impulse.open-level)>0||
     d*(impulse.close-level)<.2*atr||d*(impulse.close-impulse.open)<.5*atr||
     d*(touch-level)>.12*atr||d*(touch-level)<-.3*atr||
     d*(last.close-level)<=0||d*(last.close-level)>.85*atr||
     d*(last.close-rows.at(-13)!.close)<=0)return null;
  const pivot=barrier(rows,d,rows.length-8);
  if(!pivot)return null;
  return {family:'BREAKOUT_RETEST',side:d===1?'buy':'sell',boundary:level,
    stop:d*Math.min(d*touch,d*level)-d*.1*atr,target:edge(pivot,d),
    thesis:'Price broke a six-bar pause in the hourly direction. The next five-minute candle defended the break. The nearest untouched swing is the objective.',
    evidence:{trigger:'PAUSE_FIRST_RETEST',breakoutAt:impulse.at,rangeWindowStart:base[0].at,
      rangeWindowEnd:base.at(-1)!.at,rangeHigh:high,rangeLow:low,pivotAt:pivot.at,targetSource:'OBSERVED_PRIOR_EXTREME'}};
}

// A 15m pullback tests a confirmed higher low (lower high for a short).
// Both pivots precede the pullback. A close through the counter-bar's body
// confirms resumption. A spent first defence or broken shelf invalidates it.
function defendedSwing(rows:readonly Bar[],atr:number,d:Direction):Proposal|null {
  const last=rows.at(-1)!,prior=rows.at(-2)!,touch=back(last,d);
  if(d*(prior.close-prior.open)>=0||d*(last.close-prior.open)<=0||
     d*(last.close-rows.at(-5)!.close)<=0)return null;
  const pivots:number[]=[];
  for(let i=2;i+2<rows.length-2;i++){
    const level=back(rows[i],d);
    if(rows.slice(i-2,i+3).every((b,j)=>j===2||d*(back(b,d)-level)>0))pivots.push(i);
  }
  if(pivots.length<2)return null;
  const i=pivots.at(-1)!,shelf=back(rows[i],d),previous=back(rows[pivots.at(-2)!],d);
  const test=d*Math.min(d*touch,d*back(prior,d));
  if(d*(shelf-previous)<.25*atr||d*(test-shelf)>.25*atr||d*(test-shelf)<-.25*atr||
     d*(prior.close-shelf)<0||rows.slice(i+3,-2).some(b=>d*(back(b,d)-shelf)<=.25*atr))return null;
  const pivot=barrier(rows,d,rows.length-1);
  if(!pivot||pivot.at<=rows[i].at)return null;
  return {family:'TREND_PULLBACK',side:d===1?'buy':'sell',boundary:prior.open,
    stop:d*Math.min(d*shelf,d*test)-d*.1*atr,target:edge(pivot,d),
    thesis:d===1
      ?'The pullback defended a higher low and closed above the previous red candle’s open. The intervening high is the objective.'
      :'The bounce rejected a lower high and closed below the previous green candle’s open. The intervening low is the objective.',
    evidence:{trigger:'DEFENDED_SWING_PULLBACK',shelfAt:rows[i].at,shelf,previousShelf:previous,
      pivotAt:pivot.at,targetSource:'OBSERVED_PRIOR_EXTREME'}};
}

// Consider each additional detector once, before quoting. The existing
// detector retains priority when it can qualify at the reference close.
// Do not persist the preview, reuse it as approval, or alter a quoted setup.
export function cryptoVipEntry(family:StrategyFamily,track:StrategyTrack,primary:Proposal|null,
  bars:readonly Bar[],atr:number,build:(p:Proposal)=>StrategyCandidate):Proposal|null {
  const scalp=track==='SCALP'&&family==='BREAKOUT_RETEST';
  if(!scalp&&!(track==='INTRADAY'&&family==='TREND_PULLBACK'))return primary;
  const rows=bars.slice(-32),last=rows.at(-1);
  if(!last||rows.length!==32||!Number.isFinite(atr)||atr<=0||last.high<=last.low||last.close===last.open)return primary;
  const d=last.close>last.open?1:-1;
  if((primary&&primary.side!==(d===1?'buy':'sell'))||
     d*(last.close-back(last,d))<.67*(last.high-last.low))return primary;
  const next=scalp?pauseRetest(rows,atr,d):defendedSwing(rows,atr,d);
  if(!next||next.family!==family)return primary;
  const entry=last.close,cost=entry*(nativeFeesBps+nativeSlippageBps)/10000;
  const viable=(p:Proposal)=>{
    if(![p.stop,p.target,p.boundary].every(v=>Number.isFinite(v)&&v>0)||
       d*(entry-p.stop)<=0||d*(p.target-entry)<=0)return false;
    // A single unpriceable preview cannot interrupt discovery on other symbols.
    let c:StrategyCandidate;
    try { c=spaceCryptoSetup(build(p),rows); }
    catch(error){
      if(error instanceof Error&&error.message==='STRATEGY_SPACING_INVALID')return false;
      throw error;
    }
    const netR=(d*(c.tp1-entry)-cost)/(d*(entry-c.stop)+cost);
    return costHeadroomBps(c)>=0&&entryHold(c,rows,entry,netR)===null&&
      !cryptoSignalConfirmation(c,rows,{entryPrice:entry,modeledCostPerUnit:cost}).length;
  };
  if(primary&&viable(primary))return primary;
  if(!viable(next)||rangeHold(build(next),entry,next.target))return primary;
  return next;
}
