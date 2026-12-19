import {livePermissionRiskCeiling} from './live-permission-policy.ts';
import {assertAdminDemoMirrorEvaluation,DEMO_MIRROR_CAPACITY,type AdminDemoMirrorReceipt} from './admin-demo-signal-mirror.ts';
import {isSourceBoundPhase3PropRules} from './prop-program.ts';
import {PERSONAL_RISK_PROFILES,personalRiskProfile,validatePersonalGrowthScope,concurrentCryptoRiskMultiplier,personalCryptoGuardEnabled,assertSmartGrowthHistory,type ForwardHistoryEvidence,type PersonalRiskProfile} from './personal-growth-policy.ts';
import {houseMoneyRisk,equityMode,topHourlyConfig,type HouseMoneyFacts} from './house-money-risk.ts';
import {rotationEntry} from './conditional-market.ts';
import {isForexWeekendClosed} from './forex-market-session.ts';
import {portfolioRiskGate} from './portfolio-exposure.ts';
import {AI_PERSONAL_DEMO_RISK_BOUNDS,assertAiPersonalDemoRiskAuthority,type AiPersonalDemoRiskAuthority,type AiPersonalDemoRiskPolicy} from './ai-personal-demo-risk.ts';
/** Phase D multi-tenant authority. Pure decision code only; it never submits orders. */
import {accountPerformanceGate,type LossResponsePolicy,type AccountPerformanceEvidence} from "./account-performance-policy.ts";
import { decideAccountExecution, type AccountRuntimeControl } from "./account-execution-controller.ts";
import { getExecutionBrain } from "./runtime-orchestrator/registries.ts";
import { composeAccountPolicy } from "./account-execution-brain/contracts.ts";
import type { AccountExecutionContext, AccountPolicy, BrainProvider, SignalContract } from "./account-execution-brain/types.ts";
import type { EligibilityDecision, EligibilityProduct } from "./trading-domain/production-eligibility-router.ts";

export const ACCOUNT_POLICY_AUTHORITY_VERSION = "account-policy-authority/v1" as const;
export type PolicyPreset = "CONSERVATIVE" | "BALANCED" | "GROWTH" | "PROP_SAFE";
export type BrainFamily = "PERSONAL" | "PROP";
export type EntitlementState = "ACTIVE" | "INACTIVE" | "EXPIRED";

export interface OwnedExecutionAccount {
  readonly id: string;
  readonly immutableIdentity: string;
  readonly customerId: string;
  readonly provider: BrainProvider;
  readonly accountType: "PERSONAL" | "PROP_EVALUATION" | "PROP_FUNDED" | "PROP_INSTANT";
  readonly active: boolean;
  readonly executionEnabled: boolean;
  readonly runtimeControl: AccountRuntimeControl;
  readonly policyProfileId: string;
  readonly policyVersion: string;
  /** Opaque reference only. It is deliberately excluded from all authority outputs. */
  readonly credentialRef?: string;
}

export interface PolicyConfiguration {
  readonly concurrentCryptoGuard?:boolean;
  readonly personalRiskProfile?:PersonalRiskProfile;
  readonly houseMoney?: "house-money/v1";
  readonly historicalPropStudy?: "SIZING_AND_STATIC_20261113";
  readonly historicalStaticBasis?: boolean;
  readonly preset: PolicyPreset;
  readonly lossResponse?: LossResponsePolicy;
  readonly riskPerTradePct?: number;
  readonly maxOpenRiskPct?: number;
  readonly maxCorrelatedRiskPct?: number;
  readonly maxLeverage?: number;
  readonly maxConcurrentPositions?: number;
  readonly maxDailyDrawdownPct?: number;
  readonly maxTotalDrawdownPct?: number;
  readonly allowedSymbols?: readonly string[] | null;
  readonly allowedStrategies?: readonly string[] | null;
  readonly allowedSessions?: readonly string[] | null;
}

export interface AccountEvaluationInput {
  readonly adminDemoMirror?:AdminDemoMirrorReceipt;
  /** Canonical saved AI approval; scope is checked against the actual observed context. */
  readonly aiPersonalDemoRiskPolicy?: AiPersonalDemoRiskPolicy;
  readonly historicalResearch?: true;
  readonly liveAuthorization?: {execution_account_id:string;customer_id:string;expires_at:string;maximum_equity:number;maximum_risk_pct:number;consent_version?:string};
  /** A separate, validated account trial may only tighten the resulting risk. */
  readonly admissionRiskCeilingPct?: number;
  readonly signal: SignalContract;
  readonly account: OwnedExecutionAccount;
  readonly context: AccountExecutionContext;
  readonly basePolicy: AccountPolicy;
  readonly configuration: PolicyConfiguration;
  readonly entitlement: { readonly state: EntitlementState; readonly expiresAt: string | null };
  readonly product: EligibilityProduct;
  readonly eligibility: EligibilityDecision;
  readonly evaluatedAt: string;
  /** Loaded by a trusted service from canonical account evidence, never from a customer request. */
  readonly houseMoneyFacts?: HouseMoneyFacts;
  readonly forwardHistoryEvidence?:ForwardHistoryEvidence;
  readonly performanceEvidence?: AccountPerformanceEvidence;
  readonly duplicateSignalForAccount?: boolean;
  readonly activeSymbolConflict?: boolean;
}

export interface AccountDecisionRecord {
  readonly aiPersonalRisk?: Readonly<{profile:string;approvalId:string;capitalPolicyVersion:number}>;
  readonly aiAdmission?: ReturnType<typeof import("./ai-execution-admission.ts").aiAdmissionReceipt>;
  readonly authorityVersion: typeof ACCOUNT_POLICY_AUTHORITY_VERSION;
  readonly decisionId: string;
  readonly customerId: string;
  readonly accountId: string;
  readonly immutableAccountIdentity: string;
  readonly signalId: string;
  readonly decision: "ALLOW" | "REDUCE" | "BLOCK" | "LOCK";
  readonly reasonCodes: readonly string[];
  readonly equity_phase?: string;
  readonly base_risk_pct?:number;
  readonly applied_risk_pct?:number;
  readonly block_reason?:string|null;
  readonly ruleDiagnostics?: readonly Readonly<{ ruleId: string; category: string; severity: string; message: string }>[];
  readonly authorizedRiskPct: number;
  readonly brainFamily: BrainFamily;
  readonly brainProvider: BrainProvider;
  readonly brainVersion: string;
  readonly policyProfileId: string;
  readonly policyVersion: string;
  readonly configuration: Readonly<PolicyConfiguration>;
  readonly evaluatedAt: string;
  readonly executionIntent: null | Readonly<{ intentId: string; accountId: string; customerId: string; signalId: string; approvedQuantity: number; positionPlan: unknown }>;
}

const presetBounds: Readonly<Record<PolicyPreset, Readonly<{ risk: number; open: number; leverage: number; positions: number; daily: number; total: number }>>> = Object.freeze({
  CONSERVATIVE: Object.freeze({ risk: 0.5, open: 2, leverage: 5, positions: 2, daily: 3, total: 8 }),
  BALANCED: Object.freeze({ risk: 1, open: 3, leverage: 10, positions: 4, daily: 5, total: 12 }),
  GROWTH: Object.freeze({ risk: 2, open: 6, leverage: 20, positions: 6, daily: 8, total: 20 }),
  PROP_SAFE: Object.freeze({ risk: 0.5, open: 1.5, leverage: 5, positions: 3, daily: 4, total: 8 }),
});

function stableId(parts: readonly string[]): string {
  let hash = 2166136261;
  for (const char of parts.join("|")) { hash ^= char.charCodeAt(0); hash = Math.imul(hash, 16777619); }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
function freezeConfig(config: PolicyConfiguration): Readonly<PolicyConfiguration> {
  return Object.freeze({ ...config, lossResponse:config.lossResponse?Object.freeze({...config.lossResponse}):undefined, allowedSymbols: config.allowedSymbols ? Object.freeze([...config.allowedSymbols]) : config.allowedSymbols, allowedStrategies: config.allowedStrategies ? Object.freeze([...config.allowedStrategies]) : config.allowedStrategies, allowedSessions: config.allowedSessions ? Object.freeze([...config.allowedSessions]) : config.allowedSessions });
}
function bounded(name: string, value: number, maximum: number): number {
  if (!Number.isFinite(value) || value <= 0 || value > maximum) throw new Error(`POLICY_BOUND_VIOLATION:${name}`);
  return value;
}

export function resolveVersionedAccountPolicy(account: OwnedExecutionAccount, base: AccountPolicy, config: PolicyConfiguration, historicalResearch=false, aiDemoRisk?:AiPersonalDemoRiskAuthority): AccountPolicy {
  if (account.policyProfileId !== base.policy_id || account.policyVersion !== base.policy_version) throw new Error("POLICY_LINEAGE_MISMATCH");
  if (account.provider !== base.provider || account.accountType !== base.account_type) throw new Error("POLICY_ACCOUNT_MISMATCH");
  if(historicalResearch&&(account.customerId!=='isolated-research-customer'||!account.immutableIdentity?.startsWith('historical:')))throw Error('ISOLATED_RESEARCH_POLICY_REQUIRED');
  if((config.historicalPropStudy||config.historicalStaticBasis||base.historical_static_loss_basis)&&!historicalResearch)throw Error("ISOLATED_RESEARCH_POLICY_REQUIRED");
  if(config.historicalStaticBasis&&!config.historicalPropStudy)throw Error("EXPLICIT_PROP_STUDY_REQUIRED");
  if(aiDemoRisk){
   assertAiPersonalDemoRiskAuthority(aiDemoRisk,account);
   if(historicalResearch||config.houseMoney||personalRiskProfile(config.personalRiskProfile)!=='STANDARD'||config.preset!=='GROWTH')throw Error('AI_ACCOUNT_RISK_PROFILE_CONFIGURATION_REQUIRED');
  }
  const declaredLimit = presetBounds[config.preset];
  const instant=account.accountType==='PROP_INSTANT';
  const limit=instant?{...declaredLimit,risk:.35,open:.7,daily:1.5,total:5,positions:2}:historicalResearch&&config.preset==='PROP_SAFE'?{...declaredLimit,risk:1,leverage:10}:declaredLimit;
  const study=historicalResearch&&config.preset==='PROP_SAFE'&&config.historicalPropStudy==='SIZING_AND_STATIC_20261113';
  const dynamic=config.houseMoney==='house-money/v1';
  const growth=personalRiskProfile(config.personalRiskProfile);if(growth!=='STANDARD'&&(account.accountType!=='PERSONAL'||!dynamic))throw Error('PERSONAL_GROWTH_DYNAMIC_PERSONAL_REQUIRED');
  const growthBounds=growth==='STANDARD'?null:{...PERSONAL_RISK_PROFILES[growth],leverage:account.provider.startsWith('MT5')?100:15};
  const cap=aiDemoRisk?{risk:Math.min(AI_PERSONAL_DEMO_RISK_BOUNDS.risk,base.max_risk_per_trade_pct),open:Math.min(AI_PERSONAL_DEMO_RISK_BOUNDS.open,base.max_portfolio_risk_pct),daily:Math.min(AI_PERSONAL_DEMO_RISK_BOUNDS.daily,base.max_daily_drawdown_pct),total:Math.min(AI_PERSONAL_DEMO_RISK_BOUNDS.total,base.max_total_drawdown_pct),positions:Math.min(AI_PERSONAL_DEMO_RISK_BOUNDS.positions,base.max_open_positions_total),leverage:Math.min(AI_PERSONAL_DEMO_RISK_BOUNDS.leverage,base.max_leverage_allowed)}:instant?limit:growthBounds?{...limit,open:growthBounds.open,risk:growthBounds.risk,daily:growthBounds.daily,total:growthBounds.peak,leverage:growthBounds.leverage}:dynamic?{...limit,open:account.accountType==='PERSONAL'?6:2,risk:account.accountType==='PERSONAL'?2.25:1,daily:4,total:account.accountType==='PERSONAL'?18:account.accountType==='PROP_FUNDED'?8:7.5}:study?{risk:2,open:3,leverage:30,positions:3,daily:4.5,total:9}:limit;
  const risk = bounded("riskPerTradePct", config.riskPerTradePct ?? (growthBounds?.risk??limit.risk), cap.risk);
  const open = bounded("maxOpenRiskPct", config.maxOpenRiskPct ?? (dynamic?cap.open:limit.open), cap.open);
  bounded("maxCorrelatedRiskPct",config.maxCorrelatedRiskPct??open,open);
  const leverage = bounded("maxLeverage", config.maxLeverage ?? (growthBounds?.leverage??(config.preset === "PROP_SAFE" ? 5 : limit.leverage)), cap.leverage);
  const positions = bounded("maxConcurrentPositions", config.maxConcurrentPositions ?? (aiDemoRisk?cap.positions:growthBounds?3:config.preset === "PROP_SAFE" ? 2 : limit.positions), aiDemoRisk?cap.positions:growthBounds?3:limit.positions);
  if (!Number.isSafeInteger(positions)) throw new Error('POLICY_BOUND_VIOLATION:maxConcurrentPositions');
  const daily = bounded("maxDailyDrawdownPct", dynamic?Math.min(config.maxDailyDrawdownPct??cap.daily,cap.daily):(config.maxDailyDrawdownPct ?? limit.daily), cap.daily);
  const total = bounded("maxTotalDrawdownPct", dynamic?Math.min(config.maxTotalDrawdownPct??cap.total,cap.total):(config.maxTotalDrawdownPct ?? limit.total), cap.total);
  if (account.accountType !== "PERSONAL" && config.preset !== "PROP_SAFE") throw new Error("PROP_ACCOUNT_REQUIRES_PROP_SAFE");
  return composeAccountPolicy(base, { historical_static_loss_basis:study&&config.historicalStaticBasis?true:undefined, max_risk_per_trade_pct: risk, max_portfolio_risk_pct: open, max_leverage_allowed: leverage, max_open_positions_total: positions, max_daily_drawdown_pct: daily, max_total_drawdown_pct: total, allowed_symbols: config.allowedSymbols === undefined ? base.allowed_symbols : config.allowedSymbols as string[] | null });
}

/** Canonical signal -> owned account -> entitlement -> mode/policy -> brain -> controller -> intent. */
export function evaluateAccountSignal(input: AccountEvaluationInput): AccountDecisionRecord {
  const signalBefore = JSON.stringify(input.signal);
  if (input.account.customerId !== input.context.user_id || input.account.id !== input.context.account_id || input.account.provider !== input.context.provider || input.account.accountType !== input.context.account_type) throw new Error("ACCOUNT_CONTEXT_OWNERSHIP_MISMATCH");
  const dynamic=input.configuration.houseMoney==='house-money/v1',instant=input.account.accountType==='PROP_INSTANT';
  const providerManaged=input.account.provider==='MT5_PROP'&&isSourceBoundPhase3PropRules(input.context.prop_rules);
  const growth=personalRiskProfile(input.configuration.personalRiskProfile);validatePersonalGrowthScope(growth,input.account.accountType,input.context.environment);
  if(growth==='SMART_GROWTH')assertSmartGrowthHistory(input.forwardHistoryEvidence,input.account.customerId,input.account.id,input.account.provider,input.evaluatedAt);
  const growthBounds=growth==='STANDARD'?null:PERSONAL_RISK_PROFILES[growth];
  const mirror=input.adminDemoMirror;
  if(mirror)assertAdminDemoMirrorEvaluation(mirror,input.account,input.context,Date.parse(input.evaluatedAt));
  const performance=accountPerformanceGate({policy:dynamic||mirror?undefined:input.configuration.lossResponse,evidence:input.performanceEvidence,customerId:input.account.customerId,accountId:input.account.id,provider:input.account.provider,evaluatedAt:input.evaluatedAt,dailyDrawdownPct:input.context.daily_drawdown.current_drawdown_pct});
  if(input.historicalResearch&&(input.account.customerId!=='isolated-research-customer'||!input.account.immutableIdentity.startsWith('historical:')||input.context.environment!=='DEMO'))throw Error('ISOLATED_RESEARCH_POLICY_REQUIRED');
  if(mirror&&(input.account.policyProfileId!==input.basePolicy.policy_id||input.account.policyVersion!==input.basePolicy.policy_version||input.basePolicy.provider!=='BYBIT'||input.basePolicy.account_type!=='PERSONAL'||dynamic||input.historicalResearch))throw Error('ADMIN_DEMO_MIRROR_POLICY_REQUIRED');
  const approvedPolicy = mirror?composeAccountPolicy(input.basePolicy,{max_risk_per_trade_pct:bounded('riskPerTradePct',input.configuration.riskPerTradePct??input.basePolicy.max_risk_per_trade_pct,input.basePolicy.max_risk_per_trade_pct),max_leverage_allowed:Math.min(input.basePolicy.max_leverage_allowed,input.configuration.maxLeverage??input.basePolicy.max_leverage_allowed),max_open_positions_total:DEMO_MIRROR_CAPACITY,max_portfolio_risk_pct:DEMO_MIRROR_CAPACITY,max_daily_drawdown_pct:100,max_total_drawdown_pct:100}):resolveVersionedAccountPolicy(input.account, input.basePolicy, input.configuration,input.historicalResearch===true,input.aiPersonalDemoRiskPolicy?{policy:input.aiPersonalDemoRiskPolicy,context:input.context}:undefined);
  let policy=performance.riskMultiplier>0&&performance.riskMultiplier<1?composeAccountPolicy(approvedPolicy,{max_risk_per_trade_pct:approvedPolicy.max_risk_per_trade_pct*performance.riskMultiplier}):approvedPolicy;
  if(input.product.endsWith('PROP'))policy=composeAccountPolicy(policy,{max_daily_drawdown_pct:Math.min(policy.max_daily_drawdown_pct,4)});
  const forexEntry=input.signal.ai_market==='forex'||input.signal.market_type==='forex'||input.signal.market_type==='metal';
  const forexClosed=forexEntry&&isForexWeekendClosed('forex',Date.parse(input.evaluatedAt));
  const rotation=forexEntry&&!input.historicalResearch?{allowed:!forexClosed,weekend:forexClosed,riskMultiplier:1,reason:forexClosed?'FOREX_WEEKEND_MARKET_CLOSED':null}:
   rotationEntry(input.signal.symbol,input.evaluatedAt,input.account.provider.startsWith('MT5')&&input.configuration.allowedSymbols?.includes(input.signal.symbol)===true,growth!=='STANDARD',input.signal.ai_management?input.signal.ai_market:undefined);
  let house:ReturnType<typeof houseMoneyRisk>|undefined;
  if(dynamic){
   const facts=input.houseMoneyFacts;
   if(!facts||facts.customerId!==input.account.customerId||facts.accountId!==input.account.id)throw Error('SCOPED_HOUSE_MONEY_EVIDENCE_REQUIRED');
   house=houseMoneyRisk(equityMode(input.account.accountType,input.product),facts,input.evaluatedAt,topHourlyConfig(input.signal.strategy_id,input.signal.timeframe),rotation.riskMultiplier,growth,providerManaged);
   if(personalCryptoGuardEnabled(growth,input.configuration.concurrentCryptoGuard)&&input.account.accountType==='PERSONAL')house={...house,applied_risk_pct:house.applied_risk_pct*concurrentCryptoRiskMultiplier(input.signal.symbol,input.context.open_positions)};
   policy=composeAccountPolicy(policy,{max_risk_per_trade_pct:((growthBounds||instant||providerManaged)?Math.min(house.applied_risk_pct,approvedPolicy.max_risk_per_trade_pct):house.applied_risk_pct)||.1,max_daily_drawdown_pct:instant?approvedPolicy.max_daily_drawdown_pct:growthBounds?Math.min(approvedPolicy.max_daily_drawdown_pct,growthBounds.daily):4,max_total_drawdown_pct:instant?approvedPolicy.max_total_drawdown_pct:growthBounds?Math.min(approvedPolicy.max_total_drawdown_pct,growthBounds.peak):input.account.accountType==='PERSONAL'?18:input.account.accountType==='PROP_EVALUATION'?7.5:8});
   if(input.liveAuthorization)policy=composeAccountPolicy(policy,{max_risk_per_trade_pct:Math.min(policy.max_risk_per_trade_pct,input.liveAuthorization.maximum_risk_pct)});
  }else if(rotation.weekend)policy=composeAccountPolicy(policy,{max_risk_per_trade_pct:policy.max_risk_per_trade_pct*rotation.riskMultiplier});
  if(rotation.weekend&&rotation.allowed&&input.account.provider.startsWith('MT5')&&(input.account.accountType==='PERSONAL'||input.context.prop_rules?.weekend_holding_allowed===true))policy=composeAccountPolicy(policy,{weekend_restriction:{mode:'ALLOW'}} as Partial<AccountPolicy>);
  if(input.admissionRiskCeilingPct!==undefined){if(!Number.isFinite(input.admissionRiskCeilingPct)||input.admissionRiskCeilingPct<=0)throw Error('ACCOUNT_ADMISSION_RISK_LIMIT_REQUIRED');policy=composeAccountPolicy(policy,{max_risk_per_trade_pct:Math.min(policy.max_risk_per_trade_pct,input.admissionRiskCeilingPct)});}
  const brain = getExecutionBrain(input.account.provider);
  const preReasons: string[] = performance.blocked?[...performance.reasonCodes]:[];
  if(!rotation.allowed)preReasons.push(rotation.reason!);
  if(house?.block_reason)preReasons.push(house.block_reason);
  if(input.context.environment==='LIVE'){
   const p=input.liveAuthorization;if(!p||p.execution_account_id!==input.account.id||p.customer_id!==input.account.customerId||!Number.isFinite(Date.parse(p.expires_at))||Date.parse(p.expires_at)<=Date.parse(input.evaluatedAt)||!Number.isFinite(p.maximum_equity)||p.maximum_equity<=0||input.context.equity>p.maximum_equity||!Number.isFinite(p.maximum_risk_pct)||p.maximum_risk_pct<=0||p.maximum_risk_pct>livePermissionRiskCeiling(input.account.accountType,p.consent_version)||policy.max_risk_per_trade_pct>p.maximum_risk_pct)preReasons.push('LIVE_ENVIRONMENT_FORBIDDEN');
  }else if(!['DEMO','TESTNET'].includes(input.context.environment))preReasons.push('LIVE_ENVIRONMENT_FORBIDDEN');
  if(![input.context.balance,input.context.equity,input.context.free_margin,input.context.exposure.total_open_risk_pct,input.context.daily_drawdown.current_drawdown_pct,input.context.total_drawdown.current_drawdown_pct].every(x=>Number.isFinite(x)&&x>=0)||input.context.equity<=0)throw new Error('INVALID_ACCOUNT_FINANCIAL_CONTEXT');
  if(!Number.isFinite(Date.parse(input.evaluatedAt))||!Number.isFinite(Date.parse(input.context.updated_at)))throw new Error('INVALID_ACCOUNT_EVIDENCE_TIME');
  if (!input.account.active) preReasons.push("ACCOUNT_INACTIVE");
  if (!input.account.executionEnabled) preReasons.push("LIVE_EXECUTION_DISABLED");
  if (input.entitlement.state !== "ACTIVE") preReasons.push(input.entitlement.state === "EXPIRED" ? "ENTITLEMENT_EXPIRED" : "ENTITLEMENT_INACTIVE");
  if (input.entitlement.expiresAt && (!Number.isFinite(Date.parse(input.entitlement.expiresAt)) || Date.parse(input.entitlement.expiresAt) <= Date.parse(input.evaluatedAt))) preReasons.push("ENTITLEMENT_EXPIRED");
  if (input.configuration.allowedStrategies && !input.configuration.allowedStrategies.includes(input.signal.strategy_id)) preReasons.push("STRATEGY_NOT_ALLOWED");
  if (input.configuration.allowedSessions && !input.configuration.allowedSessions.includes(input.context.session_state.active_session_name)) preReasons.push("SESSION_NOT_ALLOWED");
  const f=input.houseMoneyFacts;
  const brainContext=mirror?{...input.context,daily_drawdown:{...input.context.daily_drawdown,max_allowed_pct:100,is_violated:input.context.daily_drawdown.current_drawdown_pct>=100},total_drawdown:{...input.context.total_drawdown,max_allowed_pct:100,is_violated:input.context.total_drawdown.current_drawdown_pct>=100}}:dynamic&&f&&!instant&&!providerManaged?{...input.context,daily_drawdown:{...input.context.daily_drawdown,current_drawdown_pct:Math.max(0,-f.dailyPnlPct),is_violated:-f.dailyPnlPct>=policy.max_daily_drawdown_pct},total_drawdown:{...input.context.total_drawdown,current_drawdown_pct:input.account.accountType==='PERSONAL'?f.peakDrawdownPct:f.totalDrawdownPct,is_violated:(input.account.accountType==='PERSONAL'?f.peakDrawdownPct:f.totalDrawdownPct)>=policy.max_total_drawdown_pct}}:input.context;
  const brainDecision = brain.evaluateSignal(input.signal, brainContext, policy);
  if(brainDecision.authorized_risk_pct>0){const portfolio=portfolioRiskGate({symbol:input.signal.symbol,positions:[...input.context.open_positions.map(p=>({symbol:p.canonical_symbol??p.symbol,open_risk_pct:p.open_risk_pct})),...(input.context.ai_capital?.pendingExposure??[])],requestedRiskPct:brainDecision.authorized_risk_pct,portfolioLimitPct:policy.max_portfolio_risk_pct,correlatedLimitPct:mirror?DEMO_MIRROR_CAPACITY:input.configuration.maxCorrelatedRiskPct??(growthBounds?growthBounds.correlated:dynamic?(input.account.accountType==='PERSONAL'?3:1.5):policy.max_portfolio_risk_pct)});preReasons.push(...portfolio.reasons);}
  const productProvider = input.account.provider;
  const gate = decideAccountExecution({ attempt: "NEW_ENTRY", signalId: input.signal.signal_id, accountId: input.account.id, customerId: input.account.customerId, product: input.product, assignedProvider: productProvider, requestedProvider: productProvider, eligibility: input.eligibility, runtimeControl: input.account.runtimeControl, openPositions: input.context.exposure.active_position_count, pendingOrders: 0, duplicateSignalForAccount: input.duplicateSignalForAccount ?? false, activeSymbolConflict: input.activeSymbolConflict ?? false, canonicalRiskApproved: true, canonicalCapitalApproved: true, accountRuleApproved: preReasons.length === 0 && !["SKIP", "LOCK_ACCOUNT"].includes(brainDecision.decision), propDecision: input.product.endsWith("PROP") ? { decision: brainDecision.decision === "LOCK_ACCOUNT" || brainDecision.decision === "SKIP" ? "BLOCK" : brainDecision.decision === "REDUCE_RISK" ? "REDUCE" : "ALLOW", reasonCodes: [brainDecision.decision_code], riskMultiplier: policy.max_risk_per_trade_pct ? brainDecision.authorized_risk_pct / policy.max_risk_per_trade_pct : 0, managementEnabled: true } : null });
  if (JSON.stringify(input.signal) !== signalBefore) throw new Error("CANONICAL_SIGNAL_MUTATED");
  let decision:AccountDecisionRecord['decision'] = brainDecision.decision === "LOCK_ACCOUNT" ? "LOCK" : gate.decision === "BLOCK" ? "BLOCK" : brainDecision.decision === "REDUCE_RISK" || performance.riskMultiplier<1 ? "REDUCE" : "ALLOW";
  let reasons = Object.freeze([...new Set([...preReasons, ...performance.reasonCodes, ...gate.reasonCodes, brainDecision.decision_code])]);
  const lineage = [input.signal.signal_id, input.account.customerId, input.account.id, input.account.immutableIdentity, input.account.policyProfileId, input.account.policyVersion, brain.brain_version,JSON.stringify(freezeConfig(input.configuration)),JSON.stringify(input.context),JSON.stringify(input.performanceEvidence??null),JSON.stringify(input.houseMoneyFacts??null),JSON.stringify(input.entitlement),...(input.forwardHistoryEvidence?[JSON.stringify(input.forwardHistoryEvidence)]:[]),input.evaluatedAt];
  const positionPlan = decision === "ALLOW" || decision === "REDUCE" ? brain.createPositionPlan(brainDecision, input.signal, brainContext, policy) : null;
  if(growthBounds&&positionPlan&&(!Number.isFinite(positionPlan.required_margin)||(positionPlan.required_margin+input.context.used_margin)>input.context.equity*.5)){decision='BLOCK';reasons=Object.freeze([...reasons,'PERSONAL_GROWTH_MARGIN_BUDGET']);}
  if((decision==="ALLOW"||decision==="REDUCE")&&(!positionPlan||!Number.isFinite(positionPlan.quantity)||positionPlan.quantity<=0)){decision='BLOCK';reasons=Object.freeze([...reasons,'APPROVED_POSITION_PLAN_UNAVAILABLE']);}
  return Object.freeze({ ...(input.aiPersonalDemoRiskPolicy?{aiPersonalRisk:{profile:input.aiPersonalDemoRiskPolicy.risk_profile!,approvalId:input.aiPersonalDemoRiskPolicy.personal_capital!.approvalId,capitalPolicyVersion:input.aiPersonalDemoRiskPolicy.personal_capital!.scope.capitalPolicyVersion}}:{}),...(house?{...house,applied_risk_pct:decision==='ALLOW'||decision==='REDUCE'?brainDecision.authorized_risk_pct:0,block_reason:house.block_reason??(decision==='BLOCK'||decision==='LOCK'?reasons.join(','):null)}:{}),authorityVersion: ACCOUNT_POLICY_AUTHORITY_VERSION, decisionId: `decision_${stableId(lineage)}`, customerId: input.account.customerId, accountId: input.account.id, immutableAccountIdentity: input.account.immutableIdentity, signalId: input.signal.signal_id, decision, reasonCodes: reasons, ruleDiagnostics: Object.freeze(brainDecision.rule_violations.map(v=>Object.freeze({ruleId:v.rule_id,category:v.rule_category,severity:v.severity,message:v.message}))), authorizedRiskPct: decision === "ALLOW" || decision === "REDUCE" ? brainDecision.authorized_risk_pct : 0, brainFamily: input.account.accountType === "PERSONAL" ? "PERSONAL" : "PROP", brainProvider: brain.provider, brainVersion: brain.brain_version, policyProfileId: policy.policy_id, policyVersion: policy.policy_version, configuration: freezeConfig(input.configuration), evaluatedAt: input.evaluatedAt, executionIntent: positionPlan && (decision==="ALLOW"||decision==="REDUCE") ? Object.freeze({ intentId: `intent_${stableId([...lineage, "intent"])}`, accountId: input.account.id, customerId: input.account.customerId, signalId: input.signal.signal_id, approvedQuantity: positionPlan.quantity, positionPlan }) : null });
}

/** Safe customer/admin projection; credentials can never enter a read model. */
export function toSafeAccountReadModel(account: OwnedExecutionAccount) {
  const { credentialRef: _secretBoundary, ...safe } = account;
  return Object.freeze({ ...safe });
}

