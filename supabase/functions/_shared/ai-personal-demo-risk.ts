import type {PersonalCapitalApproval} from './personal-capital-envelope.ts';
import type {AccountExecutionContext} from './account-execution-brain/types.ts';

/** Explicit reviewed demo authority. This is not a new general-purpose preset. */
export const AI_PERSONAL_DEMO_RISK_PROFILE='DEMO_AGGRESSIVE_COMPOUND_V1' as const;
export const AI_PERSONAL_DEMO_RISK_BOUNDS=Object.freeze({risk:3,open:5,daily:6,total:15,positions:2,leverage:20});
export type AiPersonalDemoCapitalLimits=Omit<PersonalCapitalApproval,'scope'|'approvalId'|'approvedBy'|'approvedAt'|'baselineId'|'baselineAt'|'baselineCashBalanceAmount'>;
const amount=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&x>=.01&&x<=1e9;
const text=(x:unknown):x is string=>typeof x==='string'&&x.trim().length>0;
const cashCeiling=(maximum:number,pct:number)=>Math.floor(maximum*pct)/100;

/** The operator supplies both allocation and its explicit growth ceiling. */
export function buildAiPersonalDemoCapitalLimits(approvedPrincipalAmount:number,maximumTradingCapitalAmount:number):AiPersonalDemoCapitalLimits{
 if(!amount(approvedPrincipalAmount)||!amount(maximumTradingCapitalAmount)||maximumTradingCapitalAmount<approvedPrincipalAmount)throw Error('AI_DEMO_CAPITAL_CEILING_REQUIRED');
 const hardPerTradeRiskAmount=cashCeiling(maximumTradingCapitalAmount,3);
 if(hardPerTradeRiskAmount<.01)throw Error('AI_DEMO_CAPITAL_CEILING_REQUIRED');
 return {approvedPrincipalAmount,maximumTradingCapitalAmount,riskPerTradePct:3,profitReinvestmentFraction:1,
  hardPerTradeRiskAmount,hardPortfolioRiskAmount:cashCeiling(maximumTradingCapitalAmount,5),hardDailyLossAmount:cashCeiling(maximumTradingCapitalAmount,6),
  maximumPortfolioRiskPct:5,maximumDailyLossPct:6,maximumMarginUtilizationPct:50,minimumFreeMarginReservePct:25,
  maximumCryptoLeverage:20,maximumGrossExposureMultiple:6,maximumConcurrentPositions:2};
}
export interface AiPersonalDemoRiskPolicy {
 risk_profile?:string;
 source:string;
 market?:string;
 objective?:string;
 personal_capital:PersonalCapitalApproval|null;
}
export interface AiPersonalDemoStoredAccount {
 id:string;customer_id:string;provider:string;account_mode:string;environment:string;policy_version:string;
}
/** Checks canonical approval identity and profile limits, never just an opt-in flag. */
export function assertAiPersonalDemoRiskScope(policy:AiPersonalDemoRiskPolicy,account:AiPersonalDemoStoredAccount):PersonalCapitalApproval{
 const a=policy.personal_capital,s=a?.scope;
 const venue=account.provider.toUpperCase(),network=account.environment.toUpperCase();
 const approvedTestnet=venue==='BINANCE'&&network==='TESTNET'&&a?.approvedBy===account.customer_id;
 if(policy.risk_profile!==AI_PERSONAL_DEMO_RISK_PROFILE||policy.source!=='AI_ONLY'||policy.market!=='crypto'||policy.objective!=='PERSONAL_GROWTH'
  ||!((venue==='BYBIT'&&network==='DEMO')||approvedTestnet)||account.account_mode!=='PERSONAL'
  ||!a||!s||s.accountId!==account.id||s.customerId!==account.customer_id||s.accountType!=='PERSONAL'||s.provider!==venue||s.environment!==network
  ||s.accountCurrency!=='USDT'||s.accountPolicyVersion!==account.policy_version||!Number.isSafeInteger(s.capitalPolicyVersion)||s.capitalPolicyVersion<1
  ||![a.approvalId,a.approvedBy,a.baselineId].every(text)||!Number.isFinite(Date.parse(a.approvedAt))||!Number.isFinite(Date.parse(a.baselineAt))
  ||Date.parse(a.baselineAt)>Date.parse(a.approvedAt)||!amount(a.baselineCashBalanceAmount)||a.approvedPrincipalAmount>a.baselineCashBalanceAmount)throw Error('AI_ACCOUNT_RISK_PROFILE_SCOPE_REQUIRED');
 const expected=buildAiPersonalDemoCapitalLimits(a.approvedPrincipalAmount,a.maximumTradingCapitalAmount);
 if(Object.entries(expected).some(([key,value])=>(a as unknown as Record<string,unknown>)[key]!==value))throw Error('AI_ACCOUNT_RISK_PROFILE_LIMITS_REQUIRED');
 return a;
}
/** Trusted authorization loaders pass canonical saved policy with the actual observed context. */
export interface AiPersonalDemoRiskAuthority {
 policy:AiPersonalDemoRiskPolicy;
 context:Pick<AccountExecutionContext,'account_id'|'user_id'|'provider'|'account_type'|'environment'>;
}
export function assertAiPersonalDemoRiskAuthority(authority:AiPersonalDemoRiskAuthority,account:{id:string;customerId:string;provider:string;accountType:string;policyVersion:string}):void{
 const c=authority.context;
 if(!c||c.account_id!==account.id||c.user_id!==account.customerId||c.provider!==account.provider||c.account_type!==account.accountType||!(c.environment==='DEMO'||c.provider==='BINANCE'&&c.environment==='TESTNET'))throw Error('AI_ACCOUNT_RISK_PROFILE_CONTEXT_REQUIRED');
 assertAiPersonalDemoRiskScope(authority.policy,{id:account.id,customer_id:account.customerId,provider:account.provider,account_mode:account.accountType,environment:c.environment,policy_version:account.policyVersion});
}
