import {ownerReversal} from './owner-vip-methods.ts';
import type {StrategyAdmission,StrategyCandidate} from './strategy-gpt-candidates.ts';
import type {Bar} from './vip-engine/types.ts';

/** A cached context approval is permission to look for a setup. Reconfirm
 * direction on the candidate's own completed bars, at the executable quote.
 * Neither a stale context nor a large theoretical target can repair a weak
 * trigger. No future bars, outcome labels or exchange account inputs. */
export function cryptoSignalConfirmation(
 candidate:Pick<StrategyCandidate,'market'|'track'|'timeframe'|'confirmedAt'|'strategyId'|'side'|'stop'>,
 bars:readonly Bar[],admission:Pick<StrategyAdmission,'entryPrice'|'modeledCostPerUnit'>
):string[]{
 if(candidate.market!=='crypto'||candidate.track==='SWING')return [];
 const count=candidate.track==='SCALP'?12:4;
 const width=3600000/count,window=bars.slice(-(count+1));
 if(candidate.timeframe!==(count===12?'5m':'15m')||window.length!==count+1||
    window.some((b,i)=>b.at!==candidate.confirmedAt-(count-i)*width||
      ![b.open,b.high,b.low,b.close].every(x=>Number.isFinite(x)&&x>0)||
      b.high<Math.max(b.open,b.close)||b.low>Math.min(b.open,b.close)))
   return ['CRYPTO_CONFIRMATION_HISTORY_REQUIRED'];
 const {entryPrice:entry,modeledCostPerUnit:cost}=admission;
 if(entry===null||cost===null||!Number.isFinite(entry)||entry<=0||!Number.isFinite(cost)||cost<0)
   return ['CRYPTO_CONFIRMATION_COST_REQUIRED'];
 const last=window.at(-1)!,prior=window.at(-2)!,direction=candidate.side==='buy'?1:-1;
 const holds:string[]=[];
 if(!(direction*(entry-candidate.stop)>cost))holds.push('CRYPTO_COST_CONSUMES_STOP_DISTANCE');
 else if(candidate.track==='SCALP'&&direction*(entry-candidate.stop)<2*cost)
   holds.push('CRYPTO_SCALP_COST_OVER_HALF_STOP');
 // The signal candle must finish in its directional half. A close fading
 // back through the midpoint is weak even when the candle body is positive.
 if(direction*(last.close-(last.high+last.low)/2)<=0)holds.push('CRYPTO_WEAK_TRIGGER_CLOSE');
 if(candidate.strategyId==='FAILED_BREAKOUT'||ownerReversal(candidate.strategyId)){
   // A reversal can oppose the preceding hour. Require a clear rejecting
   // wick or a body reclaiming the preceding candle's midpoint.
   const wick=direction>0?last.open-last.low:last.high-last.open;
   if(wick<Math.abs(last.close-last.open)&&direction*(last.close-(prior.high+prior.low)/2)<=0)
     holds.push('CRYPTO_SWEEP_REJECTION_REQUIRED');
 }else if(direction*(last.close-window[0].close)<=0||direction*(entry-window[0].close)<=0){
   holds.push('CRYPTO_CONTINUATION_LOST_HOURLY_DIRECTION');
 }
 return holds;
}
