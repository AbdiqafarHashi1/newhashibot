import { validAccountHarvestObjective, type AccountHarvestObjective } from './account-harvest-objective.ts';

/** Provider-specific Phase 3 rule evaluation. A review result never authorizes
 * an order, an account transition, or a payout; all input must be reconciled
 * with the actual signed program and provider history before runtime use.
 */
export const PHASE3_PROP_PROGRAMS={
 FTMO_TWO_STEP:{label:'FTMO 2-Step',firm:'FTMO',daily:5,total:10,floor:'STATIC',targets:[10,5],days:4,consistency:null,quickStrike:false,firstWait:14,source:'https://ftmo.com/en/2-step-challenge/',reset:'Europe/Prague'},
 FUNDEDNEXT_STELLAR_TWO_STEP:{label:'FundedNext Stellar 2-Step',firm:'FundedNext',daily:5,total:10,floor:'STATIC',targets:[8,5],days:5,consistency:null,quickStrike:true,firstWait:21,source:'https://help.fundednext.com/en/articles/17255124-stellar-2-step-challenge',reset:'BROKER_SERVER'},
 FTMO_INSTANT:{label:'FTMO Instant',firm:'FTMO',daily:3,total:10,floor:'BOOKED_TRAILING',targets:[],days:0,consistency:30,quickStrike:false,firstWait:14,source:'https://ftmo.com/en/instant-account/',reset:'Europe/Prague'},
 FUNDEDNEXT_STELLAR_INSTANT:{label:'FundedNext Stellar Instant',firm:'FundedNext',daily:null,total:6,floor:'CAPPED_BOOKED_TRAILING',targets:[],days:0,consistency:null,quickStrike:true,firstWait:14,source:'https://help.fundednext.com/en/articles/17253243-stellar-instant-account',reset:'BROKER_SERVER'},
} as const;
export type Phase3Program=keyof typeof PHASE3_PROP_PROGRAMS;
export type Phase3Stage='PHASE_1'|'PHASE_2'|'FUNDED'|'INSTANT';
export type Phase3RewardOption='TIMED'|'THREE_PROFIT_DAYS'|'ON_DEMAND';
export type Phase3Evidence={
 program:Phase3Program;stage:Phase3Stage;initial:number;balance:number;equity:number;dayOpenBalance:number;
 highestBookedBalance:number;cycleStartBalance:number;netCycleProfit:number;bestDayProfit:number;
 quickStrikeProfit:number;profitableDaysAtOnePct:number;tradingDays:number;elapsedDays:number;
 openRisk:number;openPositions:number;pendingOrders:number;observedAt:number;now:number;
 contractVerified:boolean;historyComplete:boolean;providerAccountId:string;accountId:string;
 automationPermitted:boolean;providerBreach:boolean;rewardOption:Phase3RewardOption;repeatCycle:boolean;
 eodConfirmed:boolean;newsClear:boolean;providerRewardEligible:boolean;
 /** Sum of positive closed-trade profits in this cycle, using the provider's
  * ledger measure. Losing trades are not subtracted from this denominator. */
 grossPositiveCycleProfit?:number;
 /** FundedNext Instant evidence after a withdrawal. The carried floor and
  * cycle-start balance define the reduced trailing gap for the next cycle. */
 instantCycleStartFloor?:number;instantCycleHighestBookedBalance?:number;
 /** Contract-specific EA evidence. Account size is USD-equivalent; do not
  * compare a non-USD balance directly with the provider's $50,000 threshold. */
 automationPlatform?:'MT4'|'MT5'|'CTRADER'|'MATCH_TRADER'|'OTHER';
 accountSizeUsd?:number;eaEntitlementVerified?:boolean;
 /** Explicit early-harvest intent. Mere provider eligibility is not an
  * instruction to stop before the configured internal growth objective. */
 harvestRequested?:boolean;
};
export function phase3PropReview(s:Phase3Evidence, ownerObjective?:AccountHarvestObjective){
 const p=PHASE3_PROP_PROGRAMS[s.program],instant=s.stage==='INSTANT',evaluation=s.stage==='PHASE_1'||s.stage==='PHASE_2';
 const base={dispatchAllowed:false as const,provider:s.program};
 const unavailable=(reason:string)=>({...base,state:'EVIDENCE_REQUIRED',riskHeadroom:0,maximumFloor:null,dailyFloor:null,growth:null,quickStrikePct:null,consistencyPct:null,quickStrikeWarning:false,internalObjectivePct:null,objectiveReached:false,providerRewardConditionsMet:false,providerRewardConfirmed:false,harvestRequested:s.harvestRequested===true,reviewReasons:[reason],requiresProviderReview:true});
 if((ownerObjective!==undefined&&!validAccountHarvestObjective(ownerObjective))||!p||instant!==(p.targets.length===0)||!['PHASE_1','PHASE_2','FUNDED','INSTANT'].includes(s.stage)||
 ![s.initial,s.balance,s.equity,s.dayOpenBalance,s.highestBookedBalance,s.cycleStartBalance,s.netCycleProfit,s.bestDayProfit,s.quickStrikeProfit,s.openRisk,s.now,s.observedAt,s.elapsedDays].every(Number.isFinite)||
 Math.min(s.initial,s.balance,s.equity,s.dayOpenBalance,s.cycleStartBalance)<=0||s.highestBookedBalance<Math.max(s.initial,s.balance)||
 s.bestDayProfit<0||s.quickStrikeProfit<0||s.openRisk<0||s.elapsedDays<0||!s.providerAccountId||s.providerAccountId!==s.accountId||
 !s.contractVerified||!s.historyComplete||s.now<s.observedAt||s.now-s.observedAt>60000||
 (s.harvestRequested!==undefined&&typeof s.harvestRequested!=='boolean')||
 ![s.profitableDaysAtOnePct,s.tradingDays,s.openPositions,s.pendingOrders].every(x=>Number.isInteger(x)&&x>=0))return unavailable('ACCOUNT_HISTORY_REQUIRED');
 // FundedNext calculates Quick Strike from profitable trades only, not net
 // cycle profit. Never silently substitute net results when that ledger is absent.
 // https://help.fundednext.com/en/articles/14702484-understanding-the-quick-strike-parameter-on-fundednext
 const gross=s.grossPositiveCycleProfit;
 // Independent sums and balance differences can differ by floating-point dust.
 // This tolerance is only for ledger consistency, never for the 30% threshold.
 const moneyTolerance=Math.max(1e-8,s.initial*1e-12);
 if(p.quickStrike&&(typeof gross!=='number'||!Number.isFinite(gross)||gross<0||
  (gross===0&&s.quickStrikeProfit>0)||gross+moneyTolerance<s.quickStrikeProfit||
  // A still-open position may already have realized a profitable partial close.
  // Its P&L enters balance, while Quick Strike counts fully closed positions.
  // Only a flat position book guarantees closed-positive profit >= net profit.
  (s.openPositions===0&&gross+moneyTolerance<s.netCycleProfit)))return unavailable('FUNDEDNEXT_GROSS_POSITIVE_PROFIT_REQUIRED');
 let maximumFloor=p.floor==='STATIC'?s.initial*(1-p.total/100):p.floor==='BOOKED_TRAILING'?s.highestBookedBalance-s.initial*p.total/100:Math.min(s.initial,s.highestBookedBalance-s.initial*p.total/100);
 if(s.program==='FUNDEDNEXT_STELLAR_INSTANT'&&s.repeatCycle){
  const startFloor=s.instantCycleStartFloor,cycleHigh=s.instantCycleHighestBookedBalance;
  // A withdrawal preserves the floor, reduces the gap, and restarts trailing
  // immediately from the first new dollar of profit, still capped at initial.
  // https://help.fundednext.com/en/articles/17253243-stellar-instant-account
  if(typeof startFloor!=='number'||typeof cycleHigh!=='number'||
   !Number.isFinite(startFloor)||!Number.isFinite(cycleHigh)||startFloor<s.initial*(1-p.total/100)||
   startFloor>Math.min(s.initial,s.cycleStartBalance)||
   cycleHigh<Math.max(s.cycleStartBalance,s.balance)||cycleHigh>s.highestBookedBalance)return unavailable('FUNDEDNEXT_INSTANT_CYCLE_FLOOR_REQUIRED');
  const remainingGap=s.cycleStartBalance-startFloor;
  maximumFloor=Math.min(s.initial,Math.max(startFloor,cycleHigh-remainingGap));
 }
 const dailyFloor=p.daily===null?null:s.dayOpenBalance-s.initial*p.daily/100;
 const floor=Math.max(maximumFloor,dailyFloor??-Infinity);
 const buffer=.005*s.initial; // operational buffer, not a firm rule
 const headroom=Math.max(0,s.equity-floor-buffer-s.openRisk);
 const riskCeiling=evaluation?.0125:instant?.0035:.005;
 const firmRiskRoom=p.firm==='FundedNext'&&!evaluation?Math.max(0,.03*s.initial-s.openRisk):Infinity;
 const riskHeadroom=Math.min(headroom,firmRiskRoom,s.equity*riskCeiling);
 const flat=s.openPositions===0&&s.pendingOrders===0;
 const growth=100*s.netCycleProfit/s.cycleStartBalance;
 const quickRatio=p.quickStrike&&typeof gross==='number'&&gross>0?100*s.quickStrikeProfit/gross:0;
 const consistency=s.netCycleProfit>0?100*s.bestDayProfit/s.netCycleProfit:Infinity;
 const compliance=p.quickStrike&&quickRatio>=30;
 const target=evaluation?(p.targets[s.stage==='PHASE_1'?0:1]??null):null;
 let eligible=false;
 if(evaluation)eligible=flat&&target!==null&&s.balance>=s.initial*(1+target/100)&&s.tradingDays>=p.days;
 else if(s.program==='FUNDEDNEXT_STELLAR_INSTANT')eligible=flat&&((growth>=5&&s.eodConfirmed)||(growth>=1&&s.elapsedDays>=14));
 else if(s.program==='FUNDEDNEXT_STELLAR_TWO_STEP'){
  eligible=flat&&growth>0&&(s.rewardOption==='TIMED'?s.elapsedDays>=(s.repeatCycle?14:21):s.rewardOption==='THREE_PROFIT_DAYS'?s.profitableDaysAtOnePct>=3&&s.eodConfirmed:s.rewardOption==='ON_DEMAND'&&growth>=2&&consistency<=40&&s.eodConfirmed);
 }else eligible=flat&&growth>0&&s.elapsedDays>=14&&(p.consistency===null||consistency<=p.consistency);
 // The immutable provider profile retains its historical defaults. A separately
 // approved AI owner objective changes only the stop on NEW entries; provider
 // reward conditions, source terms and existing position management stay intact.
 const internalObjectivePct=evaluation?target:ownerObjective?.mode==='PROVIDER_MINIMUM'?null:ownerObjective?.targetPct??(instant?3:5);
 const harvestRequested=s.harvestRequested===true;
 const providerRewardConditionsMet=!evaluation&&eligible&&!compliance&&!s.providerBreach&&s.equity>floor;
 const providerRewardConfirmed=providerRewardConditionsMet&&s.providerRewardEligible;
 const objectiveReached=!evaluation&&(ownerObjective?.mode==='PROVIDER_MINIMUM'?providerRewardConditionsMet:internalObjectivePct!==null&&growth>=internalObjectivePct);
 // Provider EA permission is account-specific, not implied by the MT5 protocol.
 // https://help.fundednext.com/en/articles/8020763-is-ea-allowed-in-fundednext
 const automationReasons:string[]=[];
 if(!s.automationPermitted)automationReasons.push('ACCOUNT_AUTOMATION_PERMISSION_REQUIRED');
 if(p.firm==='FundedNext'){
  if(!['MT4','MT5','CTRADER','MATCH_TRADER','OTHER'].includes(s.automationPlatform??'')||typeof s.accountSizeUsd!=='number'||!Number.isFinite(s.accountSizeUsd)||s.accountSizeUsd<=0||typeof s.eaEntitlementVerified!=='boolean')automationReasons.push('FUNDEDNEXT_AUTOMATION_EVIDENCE_REQUIRED');
  else{
   if(s.automationPlatform!=='MT4'&&s.automationPlatform!=='MT5')automationReasons.push('FUNDEDNEXT_PLATFORM_AUTOMATION_NOT_PERMITTED');
   if(s.accountSizeUsd>=50000)automationReasons.push('FUNDEDNEXT_ACCOUNT_SIZE_AUTOMATION_NOT_PERMITTED');
   if(!s.eaEntitlementVerified)automationReasons.push('FUNDEDNEXT_EA_ENTITLEMENT_REQUIRED');
  }
 }
 const reviewReasons:string[]=[];
 if(s.providerBreach||s.equity<=floor)reviewReasons.push('PROVIDER_BREACH_OR_FLOOR_REACHED');
 if(compliance)reviewReasons.push('QUICK_STRIKE_THRESHOLD_REACHED');
 reviewReasons.push(...automationReasons);
 if(!evaluation&&(objectiveReached||harvestRequested)){
  if(!flat)reviewReasons.push('OPEN_POSITIONS_OR_PENDING_ORDERS');
  if(p.consistency!==null&&consistency>p.consistency)reviewReasons.push('CONSISTENCY_REQUIREMENT_NOT_MET');
  if(!eligible)reviewReasons.push('PROVIDER_REWARD_CONDITIONS_NOT_MET');
  if(!s.providerRewardEligible)reviewReasons.push('PROVIDER_REWARD_NOT_CONFIRMED');
 }
 const state=s.providerBreach||s.equity<=floor?'BREACH_OR_FLOOR_LOCK':
 compliance?'QUICK_STRIKE_REVIEW':automationReasons.length?'AUTOMATION_PERMISSION_REQUIRED':
 evaluation&&eligible?'PHASE_REVIEW':
 !evaluation&&(objectiveReached||harvestRequested)?providerRewardConfirmed?'REWARD_REVIEW':objectiveReached?'OBJECTIVE_REVIEW':'HARVEST_REVIEW':
 riskHeadroom<=0||s.pendingOrders>0||!s.newsClear?'HOLD':'RESEARCH_ENTRY_CANDIDATE';
 return {...base,state,maximumFloor,dailyFloor,riskHeadroom:state==='RESEARCH_ENTRY_CANDIDATE'?riskHeadroom:0,growth,quickStrikePct:quickRatio,consistencyPct:Number.isFinite(consistency)?consistency:null,quickStrikeWarning:p.quickStrike&&quickRatio>=20,internalObjectivePct,objectiveReached,providerRewardConditionsMet,providerRewardConfirmed,harvestRequested,reviewReasons,requiresProviderReview:true};
}
