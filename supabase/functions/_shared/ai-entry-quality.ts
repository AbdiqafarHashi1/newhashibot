import type {AiOpportunityPlan} from './ai-opportunity-contract.ts';

/** An account-selected entry filter, never a probability or permission to trade. */
export type AiEntryQualityProfile = 'STANDARD' | 'A_PLUS_V1';
export const AI_A_PLUS_LIMITS = Object.freeze({maximumRank:2,minimumGrossRewardR:2,minimumNetRewardR:1.5,maximumChaseR:.1,maximumSpreadBps:5});
export interface AiEntryQualityReceipt {
 schema:'ai-entry-quality/v1';profile:'A_PLUS_V1';eligible:boolean;reasonCodes:string[];
 metrics:{rank:number|null;grossRewardR:number|null;netRewardR:number|null;chaseR:number|null;spreadBps:number|null};
}
export interface AiEntryQualityInput {
 plan:AiOpportunityPlan;
 /** Native prices already checked against the immutable source mapping. */
 entryPrice:number;stopPrice:number;tp1Price:number;tp2Price:number;
 bid:number;ask:number;sourceToExecutionRate:number;
 riskPerPriceUnit:number;
 /** Existing native cost evidence, including the plan's complete funding reserve. */
 costPerQuantity:number;
}
const positive=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>0;
const tolerance=1e-10;

/** Called only after normal source, hash, account and quote validation. Actual
 * native geometry and costs own the ratios; GPT's declared rewardR is unused. */
export function assessAiAPlusEntry(input:AiEntryQualityInput):AiEntryQualityReceipt {
 const {plan}=input,decision=plan.decision,reasonCodes:string[]=[];
 const receipt:AiEntryQualityReceipt={schema:'ai-entry-quality/v1',profile:'A_PLUS_V1',eligible:false,reasonCodes,
  metrics:{rank:null,grossRewardR:null,netRewardR:null,chaseR:null,spreadBps:null}};
 if(plan.source.source!=='BYBIT_LINEAR_KLINES'||plan.source.provider!=='BYBIT'||plan.source.instrumentType!=='USDT_PERPETUAL'||decision?.schema!=='bybit-decision/v1'){
  reasonCodes.push('AI_A_PLUS_ORIGINAL_BYBIT_REQUIRED');return receipt;
 }
 const fraction=plan.management.tp1Fraction,sign=plan.side==='buy'?1:-1;
 if(!Number.isInteger(decision.rank)||decision.rank<1||!positive(decision.maxSpreadBps)||
  ![input.entryPrice,input.stopPrice,input.tp1Price,input.tp2Price,input.bid,input.ask,input.sourceToExecutionRate,input.riskPerPriceUnit,plan.confirmation.price,plan.stop].every(positive)||
  input.ask<input.bid||typeof input.costPerQuantity!=='number'||!Number.isFinite(input.costPerQuantity)||input.costPerQuantity<0||
  !positive(fraction)||fraction>1||!['buy','sell'].includes(plan.side)){
  reasonCodes.push('AI_A_PLUS_CURRENT_GEOMETRY_AND_COSTS_REQUIRED');return receipt;
 }
 const nativeRisk=sign*(input.entryPrice-input.stopPrice),reward1=sign*(input.tp1Price-input.entryPrice),reward2=sign*(input.tp2Price-input.entryPrice);
 const confirmation=plan.confirmation.price*input.sourceToExecutionRate,originalRisk=Math.abs(plan.confirmation.price-plan.stop)*input.sourceToExecutionRate;
 if(!positive(nativeRisk)||!positive(reward1)||reward2<reward1||!positive(originalRisk)){
  reasonCodes.push('AI_A_PLUS_CURRENT_GEOMETRY_AND_COSTS_REQUIRED');return receipt;
 }
 const reward=fraction*reward1+(1-fraction)*reward2;
 const stopCash=nativeRisk*input.riskPerPriceUnit,rewardCash=reward*input.riskPerPriceUnit;
 const grossRewardR=reward/nativeRisk,netRewardR=(rewardCash-input.costPerQuantity)/(stopCash+input.costPerQuantity);
 const chaseR=Math.abs(input.entryPrice-confirmation)/originalRisk,spreadBps=(input.ask-input.bid)/input.bid*10000;
 if(![grossRewardR,netRewardR,chaseR,spreadBps].every(Number.isFinite)){
  reasonCodes.push('AI_A_PLUS_CURRENT_GEOMETRY_AND_COSTS_REQUIRED');return receipt;
 }
 receipt.metrics={rank:decision.rank,grossRewardR,netRewardR,chaseR,spreadBps};
 if(decision.rank>AI_A_PLUS_LIMITS.maximumRank)reasonCodes.push('AI_A_PLUS_RANK_REQUIRED');
 if(grossRewardR+tolerance<AI_A_PLUS_LIMITS.minimumGrossRewardR)reasonCodes.push('AI_A_PLUS_GROSS_REWARD_REQUIRED');
 if(netRewardR+tolerance<AI_A_PLUS_LIMITS.minimumNetRewardR)reasonCodes.push('AI_A_PLUS_NET_REWARD_REQUIRED');
 if(chaseR>AI_A_PLUS_LIMITS.maximumChaseR+tolerance)reasonCodes.push('AI_A_PLUS_ENTRY_CHASE_LIMIT');
 if(spreadBps>Math.min(decision.maxSpreadBps,AI_A_PLUS_LIMITS.maximumSpreadBps)+tolerance)reasonCodes.push('AI_A_PLUS_SPREAD_LIMIT');
 receipt.eligible=reasonCodes.length===0;return receipt;
}
