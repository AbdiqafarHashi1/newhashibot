import type {StrategyCandidate} from './strategy-gpt-candidates.ts';
import {getAiConsumerProfile,type AiConsumerCatalog} from './ai-consumer-profiles.ts';

// Only new, unpriced candidates. The saved profile is authoritative. Every
// duration is fixed before deriving the funding reserve and signing the plan.
export function operatingHorizon(c:StrategyCandidate,catalog:AiConsumerCatalog):StrategyCandidate {
 if(c.track==='SWING')return c;
 const profile=getAiConsumerProfile(c.market==='crypto'?'SIGNAL_CRYPTO':'SIGNAL_FOREX',catalog);
 const seconds=profile?.maximumHoldingSeconds[c.track]??0;
 const bars=c.track==='SCALP'?(seconds>=7200?24:12):(seconds>=21600?24:16);
 return bars===c.maxHoldBars?c:{...c,maxHoldBars:bars};
}
// A structural target far beyond recent price travel should not be turned
// into a forced timer exit. Use the actual first monetizable level, never
// compress a target, extend a deadline on an open trade or ignore fees.
export function rangeHold(c:Pick<StrategyCandidate,'track'|'atr'|'maxHoldBars'|'side'>,entry:number,first:number){
 const distance=(c.side==='buy'?1:-1)*(first-entry);
 if(!Number.isFinite(distance)||distance<=0||!Number.isFinite(c.atr)||c.atr<=0||
    !Number.isInteger(c.maxHoldBars)||c.maxHoldBars<1)return 'INVALID_TARGET_GEOMETRY';
 // Explicit heuristic, not a probability or a fitted return assumption.
 const room=c.atr*Math.sqrt(c.maxHoldBars)*(c.track==='SCALP'?.85:1);
 return distance>room?'TARGET_OUTSIDE_HORIZON':null;
}
