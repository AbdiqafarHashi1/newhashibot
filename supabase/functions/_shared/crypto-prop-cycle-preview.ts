/**
 * Provider-neutral Funded/Instant account policy preview.
 * This does not replace Cell47's measured Funded state machine, establish provider
 * permission, create a profile, authorize an order or request a payout.
 */
export type CycleRules={
 provider:string;contractId:string;accountId:string;mode:'FUNDED'|'INSTANT';
 targetPct:number;maxRiskPct:number;dailyLossPct:number;totalLossPct:number;
 drawdown:'STATIC'|'TRAILING';providerFloor:number;verifiedAt:number;
};
export type CycleState={
 accountId:string;contractId:string;cycleId:string;cycleStartBalance:number;
 initialBalance:number;dailyStartBalance:number;peakEquity:number;
 state:'ACTIVE'|'CLOSING'|'PAYOUT_LOCKED'|'BREACH_LOCKED';
};
export type CycleExitQuote={positionId:string;accountId:string;contractId:string;observedAt:number;side:1|-1;units:number;mark:number;bid:number;ask:number;feePerSide:number;slippageReserve:number};
export type CycleObservation={
 accountId:string;contractId:string;observedAt:number;balance:number;equity:number;
 openStopRiskCash:number;positions:number;pendingOrders:number;bookedCycleProfit:number;
 exitQuotes?:readonly CycleExitQuote[];
};
const positive=(x:number)=>Number.isFinite(x)&&x>0;
/** Conservative quote-based estimate; never a booked balance or payout receipt.
 * No favorable-price credits, and no partial/missing quote sets. The caller must
 * establish ownership and authenticity of the observed provider records. */
export function estimateCycleLiquidation(o:CycleObservation,now:number):number|null{
 if(!Number.isSafeInteger(now)||!Number.isSafeInteger(o.observedAt)||now-o.observedAt<0||now-o.observedAt>5000||!positive(o.equity)||o.pendingOrders!==0||!Number.isSafeInteger(o.positions)||o.positions<0||!o.exitQuotes||o.exitQuotes.length!==o.positions)return null;
 const seen=new Set<string>();let estimate=o.equity;
 for(const q of o.exitQuotes){
  if(!q.positionId||seen.has(q.positionId)||q.accountId!==o.accountId||q.contractId!==o.contractId||!Number.isSafeInteger(q.observedAt)||now-q.observedAt<0||now-q.observedAt>5000||Math.abs(q.observedAt-o.observedAt)>5000||![1,-1].includes(q.side)||![q.units,q.mark,q.bid,q.ask].every(positive)||q.ask<q.bid||![q.feePerSide,q.slippageReserve].every(x=>Number.isFinite(x)&&x>=0&&x<=.02))return null;
  seen.add(q.positionId);const exit=(q.side===1?q.bid:q.ask)*(1-q.side*q.slippageReserve);
  estimate-=q.units*(Math.max(0,q.side*(q.mark-exit))+q.feePerSide*exit);
 }
 return Number.isFinite(estimate)&&estimate>0?estimate:null;
}
export function previewCryptoPropCycle(r:CycleRules,s:CycleState,o:CycleObservation,now:number){
 const stop=(reason:string,state:CycleState['state']=s.state)=>({action:'HOLD' as const,reason,state,riskPct:0});
 if(!r.provider||!r.contractId||!r.accountId||!s.cycleId||
  r.accountId!==s.accountId||r.accountId!==o.accountId||r.contractId!==s.contractId||r.contractId!==o.contractId||
  !['FUNDED','INSTANT'].includes(r.mode)||!['STATIC','TRAILING'].includes(r.drawdown)||
  !Number.isSafeInteger(now)||!Number.isSafeInteger(r.verifiedAt)||now-r.verifiedAt<0||now-r.verifiedAt>7*86400000||
  !Number.isSafeInteger(o.observedAt)||now-o.observedAt<0||now-o.observedAt>60_000)return stop('VERIFIED_PROVIDER_CONTRACT_AND_OBSERVATION_REQUIRED');
 if(![r.targetPct,r.maxRiskPct,r.dailyLossPct,r.totalLossPct,r.providerFloor,s.cycleStartBalance,s.initialBalance,s.dailyStartBalance,s.peakEquity,o.balance,o.equity].every(positive)||
  r.targetPct>100||r.maxRiskPct>2||r.dailyLossPct>=100||r.totalLossPct>=100||s.peakEquity<o.equity||
  !Number.isFinite(o.openStopRiskCash)||o.openStopRiskCash<0||!Number.isFinite(o.bookedCycleProfit)||
  !Number.isInteger(o.positions)||o.positions<0||!Number.isInteger(o.pendingOrders)||o.pendingOrders<0)return stop('INCOMPLETE_RISK_EVIDENCE');
 const exposure=o.positions>0||o.pendingOrders>0;
 const floor=Math.max(r.providerFloor,s.dailyStartBalance-s.initialBalance*r.dailyLossPct/100,
  (r.drawdown==='TRAILING'?s.peakEquity:s.initialBalance)-s.initialBalance*r.totalLossPct/100);
 if(s.state==='BREACH_LOCKED'||o.equity<=floor)return {action:exposure?'FLATTEN' as const:'HOLD' as const,reason:'DRAWDOWN_LOCK',state:'BREACH_LOCKED' as const,riskPct:0};
 if(s.state==='PAYOUT_LOCKED')return {action:exposure?'FLATTEN' as const:'HOLD' as const,reason:'PAYOUT_CYCLE_LOCKED',state:'PAYOUT_LOCKED' as const,riskPct:0};
 const target=s.cycleStartBalance*r.targetPct/100;
 const estimated=exposure?estimateCycleLiquidation(o,now):null;
 const targetAtClose=estimated!==null&&estimated-s.cycleStartBalance>=target;
 if(s.state==='CLOSING'||targetAtClose||Math.min(o.bookedCycleProfit,o.balance-s.cycleStartBalance,o.equity-s.cycleStartBalance)>=target){
  if(exposure)return {action:'FLATTEN' as const,reason:targetAtClose&&s.state!=='CLOSING'?'ESTIMATED_NET_TARGET':'TARGET_OR_CLOSING',state:'CLOSING' as const,riskPct:0};
  // A final exit can reduce booked profit below target; do not claim a payout.
  if(Math.min(o.bookedCycleProfit,o.balance-s.cycleStartBalance,o.equity-s.cycleStartBalance)<target)return stop('TARGET_SETTLEMENT_SHORTFALL','CLOSING');
  return stop('PAYOUT_REVIEW_REQUIRED','PAYOUT_LOCKED');
 }
 if(o.pendingOrders>0)return stop('RECONCILIATION_REQUIRED');
 const available=.9*(o.equity-floor)-o.openStopRiskCash;
 const riskPct=Math.max(0,Math.min(r.maxRiskPct,100*available/o.equity));
 return riskPct>0?{action:'PREVIEW_ENTRY' as const,reason:'WITHIN_VERIFIED_CUSHION',state:'ACTIVE' as const,riskPct}:stop('NO_RISK_HEADROOM');
}
