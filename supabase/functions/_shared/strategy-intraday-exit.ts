import type {StrategyCandidate,StrategyAdmission} from './strategy-gpt-candidates.ts';
import type {AiOpportunityManagement} from './ai-opportunity-contract.ts';

/** The reference candidate always retains its original structural target.
 * Split only the approved live plan when both the first exit and the blended
 * payoff are executable. Never extend a target to manufacture headroom. */
export function intradayExit(c:StrategyCandidate,a:StrategyAdmission):{tp1:number;tp2:number;management:AiOpportunityManagement}{
 const full={tp1:c.tp1,tp2:c.tp2,management:{...c.management}};
 if(c.evidence.ownerTrial==='vip-demo/v1')return full;
 const tick=a.evidence?.quote.tickSize,entry=a.entryPrice,cost=a.modeledCostPerUnit;
 if(c.market!=='crypto'||(c.track!=='INTRADAY'&&c.evidence.spacingModel!=='range-wick/v1')||c.source.source!=='BYBIT_LINEAR_KLINES'||
    !a.eligible||!tick||tick<=0||!entry||cost===null||a.entryHigh===null||a.entryLow===null)return full;
 const sign=c.side==='buy'?1:-1,risk=sign*(c.referenceEntry-c.stop);
 const final=sign*(c.tp2-c.referenceEntry);
 if(!(risk>0&&final>=2*risk))return full;
 // Bank earlier on a fast scalp. Give a swing longer to develop.
 const fraction=c.track==='SCALP'?0.45:c.track==='SWING'?0.6:0.5;
 const units=(c.referenceEntry+(c.tp2-c.referenceEntry)*fraction)/tick;
 // Nearest tick, ties upwards. Both base inputs are native prices.
 const tp1=Number((Math.floor(units+0.5+1e-8)*tick).toPrecision(14));
 if(!(sign*(tp1-c.referenceEntry)>=risk&&sign*(c.tp2-tp1)>0&&
   (sign===1?tp1>a.entryHigh:tp1<a.entryLow)&&sign*(tp1-entry)>2*cost&&
   sign*((tp1+c.tp2)/2-entry)>=sign*(entry-c.stop)+2*cost))return full;
 return {tp1,tp2:c.tp2,management:{kind:'TP1_THEN_RUNNER',tp1Fraction:0.5,breakEvenAfterTp1:true}};
}
