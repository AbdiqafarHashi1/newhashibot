/** Hyro Instant policy preview, public rules reviewed 2026-12-11.
 * Not an account entitlement, order authority or payout request. Account-specific
 * signed contract, verified provider records and commercial automation permission
 * must be established separately before use in a dispatcher. */
import {previewCryptoPropCycle,type CycleObservation,type CycleState} from './crypto-prop-cycle-preview.ts';
export const HYRO_INSTANT_LIMITS=Object.freeze({dailyLossPct:3,totalLossPct:5,drawdown:'STATIC' as const,marginPct:25,notionalMultiple:2,firstPayoutDays:3,maxGrossPayoutPct:5,minimumNetPayout:25,tradeWarningPct:2});
export type HyroInstantEvidence={
 accountId:string;contractId:string;verifiedAt:number;contractVerified:boolean;automationPermissionVerified:boolean;
 dayStartEquity:number;providerFloor:number;usedMargin:number;grossNotional:number;
 warnings:number;qualifyingDays:readonly string[];firstPayoutCompleted:boolean;verifiedPayoutSplit:number;
};
export function previewHyroInstant(s:CycleState,o:CycleObservation,e:HyroInstantEvidence,now:number){
 const hold=(reason:string)=>({action:'HOLD' as const,reason,state:s.state,riskPct:0,payoutReview:false});
 if(!e.contractVerified||!e.automationPermissionVerified||e.accountId!==s.accountId||e.contractId!==s.contractId||
 !Number.isSafeInteger(e.verifiedAt)||now-e.verifiedAt<0||now-e.verifiedAt>7*86400000)return hold('HYRO_CONTRACT_AND_AUTOMATION_PERMISSION_REQUIRED');
 if(![e.dayStartEquity,e.providerFloor,s.initialBalance].every(x=>Number.isFinite(x)&&x>0)||
 ![e.usedMargin,e.grossNotional].every(x=>Number.isFinite(x)&&x>=0)||!Number.isSafeInteger(e.warnings)||e.warnings<0||
 !Number.isFinite(e.verifiedPayoutSplit)||e.verifiedPayoutSplit<=0||e.verifiedPayoutSplit>1||
 !Array.isArray(e.qualifyingDays)||e.qualifyingDays.some(d=>!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Number.isFinite(Date.parse(d))||Date.parse(d)>now))return hold('HYRO_PROVIDER_EVIDENCE_REQUIRED');
 if(e.warnings>=2)return hold('HYRO_REPEATED_WARNING_REVIEW');
 const r=previewCryptoPropCycle({provider:'HYRO',accountId:e.accountId,contractId:e.contractId,verifiedAt:e.verifiedAt,mode:'INSTANT',targetPct:3,maxRiskPct:.35,dailyLossPct:3,totalLossPct:5,drawdown:'STATIC',providerFloor:e.providerFloor},{...s,dailyStartBalance:e.dayStartEquity},o,now);
 // Do not override the cycle's exit/lock instructions with an entry-margin check.
 if(r.action==='PREVIEW_ENTRY'&&(e.usedMargin>=s.initialBalance*.25||e.grossNotional>=2*s.initialBalance))return hold('HYRO_ENTRY_EXPOSURE_LIMIT');
 const days=new Set(e.qualifyingDays).size;
 const eligibleGross=Math.max(0,Math.min(o.bookedCycleProfit,s.initialBalance*.05));
 const flat=o.positions===0&&o.pendingOrders===0;
 const settled=Math.min(o.bookedCycleProfit,o.balance-s.cycleStartBalance,o.equity-s.cycleStartBalance)>=.03*s.cycleStartBalance;
 // Previously locked accounts can acquire verified eligibility later, without reopening entries.
 const review=r.state==='PAYOUT_LOCKED'&&['PAYOUT_REVIEW_REQUIRED','PAYOUT_CYCLE_LOCKED'].includes(r.reason)&&flat&&settled&&
 (e.firstPayoutCompleted||days>=3)&&eligibleGross*e.verifiedPayoutSplit>=25;
 return {...r,payoutReview:review};
}
