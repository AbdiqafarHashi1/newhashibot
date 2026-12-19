import type {AccountObjectivePlan} from './account-objective-planner.ts';
import type {AccountObjectiveScope} from './account-objective-evidence.ts';
import {aiManagementForOpportunity,type AiOpportunityPlan} from './ai-opportunity-contract.ts';
import type {AiCapacityPolicy} from './ai-execution-capacity.ts';

/** Service-loaded, privately stored opt-in. It is not accepted from a client request. */
export interface AdminDemoMirrorReceipt {
 schema:'admin-demo-signal-mirror/v1';approvalId:string;version:number;enabled:true;
 accountId:string;customerId:string;executionInstanceId:string;providerAccountIdentity:string;
 provider:'BYBIT';environment:'DEMO';accountMode:'PERSONAL';accountPolicyVersion:string;
 approvedBy:string;approvedFrom:string;validUntil:string;
 source:'SUBSCRIBER_SIGNALS';discretionaryLimits:'BYPASS_FOR_DEMO_SAMPLING';
}
const stamp=(x:unknown)=>typeof x==='string'?Date.parse(x):NaN;
const id=(x:unknown)=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
function validReceipt(r:AdminDemoMirrorReceipt,now:number){
 return !!r&&r.schema==='admin-demo-signal-mirror/v1'&&r.enabled===true&&id(r.approvalId)&&id(r.accountId)&&id(r.customerId)&&id(r.executionInstanceId)&&
 Number.isSafeInteger(r.version)&&r.version>0&&r.approvedBy===r.customerId&&r.source==='SUBSCRIBER_SIGNALS'&&r.discretionaryLimits==='BYPASS_FOR_DEMO_SAMPLING'&&
 r.provider==='BYBIT'&&r.environment==='DEMO'&&r.accountMode==='PERSONAL'&&typeof r.providerAccountIdentity==='string'&&r.providerAccountIdentity.trim().length>0&&
 typeof r.accountPolicyVersion==='string'&&r.accountPolicyVersion.trim().length>0&&Number.isFinite(now)&&Number.isFinite(stamp(r.approvedFrom))&&stamp(r.approvedFrom)<=now&&
 Number.isFinite(stamp(r.validUntil))&&stamp(r.validUntil)>now&&stamp(r.validUntil)>stamp(r.approvedFrom);
}
export function assertAdminDemoMirrorReceipt(receipt:unknown,account:any,now=Date.now()):AdminDemoMirrorReceipt {
 const r=receipt as AdminDemoMirrorReceipt;
 if(!validReceipt(r,now)||
 !account||String(account.provider).toUpperCase()!=='BYBIT'||String(account.environment).toUpperCase()!=='DEMO'||account.account_mode!=='PERSONAL'||
 r.accountId!==account.id||r.customerId!==account.customer_id||r.approvedBy!==account.customer_id||r.executionInstanceId!==account.execution_instance_id||
 r.providerAccountIdentity!==account.provider_account_identity||r.accountPolicyVersion!==account.policy_version||
 !Number.isFinite(now)||!Number.isFinite(stamp(r.approvedFrom))||stamp(r.approvedFrom)>now||!Number.isFinite(stamp(r.validUntil))||stamp(r.validUntil)<=now)
 throw Error('ADMIN_DEMO_MIRROR_SCOPE_REQUIRED');
 return r;
}
/** A populated but invalid mirror receipt fails closed instead of falling back. */
export function adminDemoMirror(x:any,now=Date.now()):AdminDemoMirrorReceipt|null {
 return x?.admin_demo_mirror==null?null:assertAdminDemoMirrorReceipt(x.admin_demo_mirror,x.account,now);
}
export function assertAdminDemoMirrorEvaluation(r:AdminDemoMirrorReceipt,account:any,context:any,now:number){
 if(!validReceipt(r,now)||
 account.provider!=='BYBIT'||context.environment!=='DEMO'||account.accountType!=='PERSONAL'||context.account_type!=='PERSONAL'||
 account.id!==r.accountId||account.customerId!==r.customerId||context.account_id!==r.accountId||context.user_id!==r.customerId||
 account.policyVersion!==r.accountPolicyVersion||stamp(r.approvedFrom)>now||stamp(r.validUntil)<=now||!Number.isFinite(stamp(r.validUntil)))
 throw Error('ADMIN_DEMO_MIRROR_SCOPE_REQUIRED');
}
// A finite ceiling for serialization. There is no discretionary portfolio/count
// throttle in this exact demo mode; native free margin, lot limits and same-symbol
// one-way netting remain binding and are independently checked before submission.
export const DEMO_MIRROR_CAPACITY=1_000_000;
export function demoMirrorCapacityPolicy():AiCapacityPolicy {
 return {baseMaximum:DEMO_MIRROR_CAPACITY,presetMaximum:DEMO_MIRROR_CAPACITY,configuredMaximum:DEMO_MIRROR_CAPACITY,
 maximumPositions:DEMO_MIRROR_CAPACITY,maximumPerSymbol:1,portfolioRiskPct:DEMO_MIRROR_CAPACITY,correlatedRiskPct:DEMO_MIRROR_CAPACITY};
}
export function demoMirrorObjective(input:{receipt:AdminDemoMirrorReceipt;scope:AccountObjectiveScope;plan:AiOpportunityPlan;signalId:string;
 now:string;equity:number;riskAmount:number;minimumRiskAmount:number;netRewardR:number;reasons:string[];snapshotId:string;providerEvidenceId:string;costEvidenceId:string}):AccountObjectivePlan {
 const {scope:s,plan:p}=input;
 const reasons=[...input.reasons];
 if(!(Number.isFinite(input.riskAmount)&&input.riskAmount>0&&input.riskAmount>=input.minimumRiskAmount))reasons.push('ADMIN_DEMO_PROVIDER_MINIMUM_EXCEEDS_RISK');
 if(!(Number.isFinite(input.netRewardR)&&input.netRewardR>0))reasons.push('ACCOUNT_OBJECTIVE_COSTS_CONSUME_PLANNED_REWARD');
 const allowed=reasons.length===0;
 return {schema:'account-objective-plan/v1',executionAuthorized:false,existingManagementAffected:false,accountId:s.accountId,customerId:s.customerId,
 signalId:input.signalId,opportunityId:p.id,planHash:p.provenance.planHash,decision:allowed?'TAKE':'WAIT',reasonCodes:allowed?['ADMIN_DEMO_SUBSCRIBER_MIRROR']:reasons,
 objective:'PERSONAL_GROWTH',market:p.market,accountMode:'PERSONAL',accountPolicyVersion:s.accountPolicyVersion,aiSourceVersion:s.aiSourceVersion,sourcePolicyVersion:p.policyVersion,
 accountCurrency:s.accountCurrency,programId:null,profileRevision:null,phase:'PERSONAL',cycleId:null,cycleNumber:null,targetProgressPct:null,remainingTargetAmount:null,
 harvestProgressPct:null,qualifyingTradingDays:null,minimumTradingDays:null,providerRewardConditionsMet:null,providerRewardConfirmed:null,riskHeadroomAmount:input.riskAmount,
 authorizedRiskAmount:allowed?input.riskAmount:0,authorizedRiskPct:allowed?input.riskAmount/input.equity*100:0,rank:allowed?1:null,rankedOpportunityIds:[p.id],
 plannedNetRewardToRisk:input.netRewardR,management:aiManagementForOpportunity(p),
 evidence:{snapshotId:input.snapshotId,ledgerReceiptId:null,riskReceiptId:input.receipt.approvalId,providerEvidenceId:input.providerEvidenceId,costEvidenceId:input.costEvidenceId},
 observedAt:input.now,expiresAt:new Date(Math.min(Date.parse(input.now)+30000,Date.parse(p.expiresAt),Date.parse(input.receipt.validUntil))).toISOString()};
}
