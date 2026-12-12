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
};
export function phase3PropReview(s:Phase3Evidence){
 const p=PHASE3_PROP_PROGRAMS[s.program],instant=s.stage==='INSTANT',evaluation=s.stage==='PHASE_1'||s.stage==='PHASE_2';
 const base={dispatchAllowed:false as const,provider:s.program};
 const unavailable={...base,state:'EVIDENCE_REQUIRED',riskHeadroom:0,maximumFloor:null,dailyFloor:null,growth:null,quickStrikePct:null,consistencyPct:null,quickStrikeWarning:false,internalObjectivePct:null,requiresProviderReview:true};
 if(!p||instant!==(p.targets.length===0)||!['PHASE_1','PHASE_2','FUNDED','INSTANT'].includes(s.stage)||
 ![s.initial,s.balance,s.equity,s.dayOpenBalance,s.highestBookedBalance,s.cycleStartBalance,s.netCycleProfit,s.bestDayProfit,s.quickStrikeProfit,s.openRisk,s.now,s.observedAt,s.elapsedDays].every(Number.isFinite)||
 Math.min(s.initial,s.balance,s.equity,s.dayOpenBalance,s.cycleStartBalance)<=0||s.highestBookedBalance<Math.max(s.initial,s.balance)||
 s.bestDayProfit<0||s.quickStrikeProfit<0||s.openRisk<0||s.elapsedDays<0||!s.providerAccountId||s.providerAccountId!==s.accountId||
 !s.contractVerified||!s.historyComplete||s.now<s.observedAt||s.now-s.observedAt>60000||
 ![s.profitableDaysAtOnePct,s.tradingDays,s.openPositions,s.pendingOrders].every(x=>Number.isInteger(x)&&x>=0))return unavailable;
 const maximumFloor=p.floor==='STATIC'?s.initial*(1-p.total/100):p.floor==='BOOKED_TRAILING'?s.highestBookedBalance-s.initial*p.total/100:Math.min(s.initial,s.highestBookedBalance-s.initial*p.total/100);
 const dailyFloor=p.daily===null?null:s.dayOpenBalance-s.initial*p.daily/100;
 const floor=Math.max(maximumFloor,dailyFloor??-Infinity);
 const buffer=.005*s.initial; // operational buffer, not a firm rule
 const headroom=Math.max(0,s.equity-floor-buffer-s.openRisk);
 const riskCeiling=evaluation?.0125:instant?.0035:.005;
 const firmRiskRoom=p.firm==='FundedNext'&&!evaluation?Math.max(0,.03*s.initial-s.openRisk):Infinity;
 const riskHeadroom=Math.min(headroom,firmRiskRoom,s.equity*riskCeiling);
 const flat=s.openPositions===0&&s.pendingOrders===0;
 const growth=100*s.netCycleProfit/s.cycleStartBalance;
 const quickRatio=s.quickStrikeProfit===0?0:s.netCycleProfit>0?100*s.quickStrikeProfit/s.netCycleProfit:Infinity;
 const consistency=s.netCycleProfit>0?100*s.bestDayProfit/s.netCycleProfit:Infinity;
 const compliance=p.quickStrike&&quickRatio>=30;
 const target=evaluation?(p.targets[s.stage==='PHASE_1'?0:1]??null):null;
 let eligible=false;
 if(evaluation)eligible=flat&&target!==null&&s.balance>=s.initial*(1+target/100)&&s.tradingDays>=p.days;
 else if(s.program==='FUNDEDNEXT_STELLAR_INSTANT')eligible=flat&&((growth>=5&&s.eodConfirmed)||(growth>=1&&s.elapsedDays>=14));
 else if(s.program==='FUNDEDNEXT_STELLAR_TWO_STEP'){
  eligible=flat&&growth>0&&(s.rewardOption==='TIMED'?s.elapsedDays>=(s.repeatCycle?14:21):s.rewardOption==='THREE_PROFIT_DAYS'?s.profitableDaysAtOnePct>=3&&s.eodConfirmed:s.rewardOption==='ON_DEMAND'&&growth>=2&&consistency<=40&&s.eodConfirmed);
 }else eligible=flat&&growth>0&&s.elapsedDays>=14&&(p.consistency===null||consistency<=p.consistency);
 const internalObjectivePct=evaluation?target:instant?3:5;
 const state=s.providerBreach||s.equity<=floor?'BREACH_OR_FLOOR_LOCK':
 compliance?'QUICK_STRIKE_REVIEW':!s.automationPermitted?'AUTOMATION_PERMISSION_REQUIRED':
 eligible&&(evaluation||s.providerRewardEligible)?evaluation?'PHASE_REVIEW':'REWARD_REVIEW':
 !evaluation&&internalObjectivePct!==null&&growth>=internalObjectivePct?'OBJECTIVE_REVIEW':
 riskHeadroom<=0||s.pendingOrders>0||!s.newsClear?'HOLD':'RESEARCH_ENTRY_CANDIDATE';
 return {...base,state,maximumFloor,dailyFloor,riskHeadroom:state==='RESEARCH_ENTRY_CANDIDATE'?riskHeadroom:0,growth,quickStrikePct:Number.isFinite(quickRatio)?quickRatio:null,consistencyPct:Number.isFinite(consistency)?consistency:null,quickStrikeWarning:p.quickStrike&&quickRatio>=20,internalObjectivePct,requiresProviderReview:true};
}
