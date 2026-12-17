import {isInternalDemoPropRules,internalDemoMode,internalDemoTerms} from './internal-demo-prop.ts';
import type { AccountExecutionContext, BrainAccountType, BrainEnvironment, BrainProvider } from './account-execution-brain/types.ts';
import type { AiExecutionAccountPolicy } from './ai-execution-account-policy.ts';
import { isSourceBoundPhase3PropRules } from './prop-program.ts';
import { HYRO_INSTANT_PROGRAM, HYRO_INSTANT_TERMS, HYRO_INSTANT_VERSION, isHyroInstantRules } from './hyro-instant-program.ts';
import {CFT_BYBIT_PROGRAM,cryptoPropProgramMatchesProvider} from './crypto-prop-program-binding.ts';
import {exchangePropDay,type AiExchangePropDayEvidence} from './ai-exchange-prop-day-evidence.ts';

/** These receipts are supplied by an authenticated provider/account loader, never a request body. */
export interface AccountObjectiveScope {
  accountId: string;
  customerId: string;
  provider: BrainProvider;
  providerAccountIdentity: string;
  environment: BrainEnvironment;
  market: 'crypto' | 'forex';
  accountMode: BrainAccountType;
  accountCurrency: string;
  accountPolicyVersion: string;
  aiSourceVersion: number;
}
export type AccountObjectivePhase = 'PERSONAL' | 'PHASE_1' | 'PHASE_2' | 'FUNDED' | 'INSTANT';
export interface AccountObjectiveReceipt {
  scope: AccountObjectiveScope;
  receiptId: string;
  observedAt: string;
}
export interface AccountObjectivePhaseReceipt extends AccountObjectiveReceipt {
  programId: string;
  profileRevision: string;
  phase: AccountObjectivePhase;
  cycleId: string;
  cycleNumber: number;
  startedAt: string;
  initialBalance: number;
  /** Current verified phase/cycle starting balance; withdrawals never reset it implicitly. */
  cycleStartBalance: number;
  /** Actual provider enrollment/phase/cycle evidence, not a locally inferred target pass. */
  providerConfirmed: boolean;
  /** Native demo rehearsal approval, never evidence of a provider-issued phase. */
  internalDemoConfirmed?: boolean;
}
export interface AccountObjectiveLedger extends AccountObjectiveReceipt {
  snapshotId: string;
  phaseReceiptId: string;
  from: string;
  through: string;
  complete: boolean;
  cashflowsReconciled: boolean;
  feesIncluded: boolean;
  fundingAndSwapIncluded: boolean;
  netRealizedTradingProfitAmount: number;
  /** Provider-creditable booked trading profit. Deposits and floating P&L never count. */
  creditedTradingProfitAmount: number;
  depositsAmount: number;
  withdrawalsAmount: number;
  nonTradingAdjustmentsAmount: number;
  qualifyingDayIds: readonly string[];
  entryDayIds: readonly string[];
  tradingDayBasis: 'ENTRY_DAY' | 'PROFITABLE_DAY' | 'QUALIFYING_CLOSED_POSITION_DAY';
  providerDayAtStart: string;
  providerDayAtObservation: string;
}
export interface AccountObjectiveRiskReceipt extends AccountObjectiveReceipt {
  snapshotId: string;
  exposureComplete: boolean;
  maximumFloorAmount: number;
  dailyFloorAmount: number | null;
  /** Explicit source-backed absence of a daily floor; missing is not zero. */
  dailyFloorNotApplicable: boolean;
  safetyReserveAmount: number;
  openRiskAmount: number;
  pendingRiskAmount: number;
  uncertainRiskAmount: number;
  maximumPortfolioRiskAmount: number;
  /** Provider review headroom already net of its own current restrictions. */
  providerRemainingRiskAmount: number;
  approvedRiskPerTradePct: number;
  availablePositionSlots: number;
  providerBreach: boolean;
  providerEntryAllowed: boolean;
  providerReasonCodes: readonly string[];
  /** Current exact archive projection for programmes with a purchased reset clock. */
  exchangePropDay?: AiExchangePropDayEvidence | null;
}
export interface AccountObjectiveRewardReceipt extends AccountObjectiveReceipt {
  snapshotId: string;
  cycleId: string;
  programId: string;
  numericConditionsMet: boolean;
  providerConfirmed: boolean;
  reasonCodes: readonly string[];
}
/** Current account-scoped purchased terms. A platform preset is not a contract. */
export interface AccountObjectiveProgramTerms {
  schema: 'ai-execution-program-terms/v1';
  sourceReference: string;
  profileRevision: string;
  phase: 'PHASE_1' | 'PHASE_2' | 'FUNDED';
  dailyLossPct: number;
  /** Explicit purchased daily-loss clock and denominator for exchange programmes. */
  dailyResetUtcMinutes?: number;
  dailyLossBasis?: 'INITIAL_BALANCE' | 'RESET_BALANCE';
  /** Qualifying trading days need their own confirmed boundary. */
  tradingDayResetUtcMinutes?: number;
  totalLossPct: number;
  targetPct: number | null;
  minimumTradingDays: number;
  tradingDayBasis: 'ENTRY_DAY' | 'PROFITABLE_DAY';
  profitableDayMinimumPct: number | null;
  newsTradingAllowed: boolean;
  weekendHoldingAllowed: boolean;
  accountId: string;
  customerId: string;
  policyVersion: string;
  accountCurrency: string;
  verifiedBy: string;
  verifiedAt: string;
}
export interface AccountObjectiveProgramEvidence {
  approvedRules: unknown;
  approvalReceiptId: string;
  approvedBy: string;
  approvedAt: string;
  programTerms?: AccountObjectiveProgramTerms | null;
}
export interface AccountObjectiveEvidenceInput {
  scope: AccountObjectiveScope;
  policy: AiExecutionAccountPolicy;
  context: AccountExecutionContext;
  snapshotId: string;
  phase: AccountObjectivePhaseReceipt;
  program: AccountObjectiveProgramEvidence | null;
  ledger: AccountObjectiveLedger | null;
  risk: AccountObjectiveRiskReceipt;
  reward: AccountObjectiveRewardReceipt | null;
}
export interface VerifiedAccountObjectiveEvidence {
  schema: 'verified-account-objective/v1';
  scope: AccountObjectiveScope;
  snapshotId: string;
  phaseReceiptId: string;
  ledgerReceiptId: string | null;
  riskReceiptId: string;
  rewardReceiptId: string | null;
  programId: string;
  profileRevision: string;
  sourceReference: string | null;
  phase: AccountObjectivePhase;
  cycleId: string;
  cycleNumber: number;
  initialBalance: number;
  cycleStartBalance: number;
  balance: number;
  equity: number;
  creditedTradingProfitAmount: number | null;
  evaluationTargetPct: number | null;
  evaluationTargetAmount: number | null;
  minimumTradingDays: number;
  qualifyingTradingDays: number | null;
  qualifyingDayIds: readonly string[] | null;
  entryDayIds: readonly string[] | null;
  currentProviderDay: string | null;
  tradingDayBasis: AccountObjectiveLedger['tradingDayBasis'];
  profitableDayMinimumPct: number | null;
  maximumFloorAmount: number;
  dailyFloorAmount: number | null;
  riskHeadroomAmount: number;
  approvedRiskPerTradePct: number;
  availablePositionSlots: number;
  providerBreach: boolean;
  providerEntryAllowed: boolean;
  providerReasonCodes: readonly string[];
  providerRewardConditionsMet: boolean | null;
  providerRewardConfirmed: boolean | null;
  rewardReasonCodes: readonly string[];
  observedAt: string;
  expiresAt: string;
}
export type AccountObjectiveEvidenceResult =
  | { state: 'VERIFIED'; evidence: VerifiedAccountObjectiveEvidence; reasonCodes: readonly [] }
  | { state: 'WAIT'; evidence: null; reasonCodes: readonly string[] };

const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === 'string' && v.trim() === v && v.length > 0 && v.length <= 500;
const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e12;
const nonnegative = (v: unknown): v is number => number(v) && v >= 0;
const positive = (v: unknown): v is number => number(v) && v > 0;
const pct = (v: unknown): v is number => positive(v) && v < 100;
const time = (v: unknown): number => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) ? Date.parse(v) : NaN;
const fresh = (v: unknown, now: number) => Number.isFinite(time(v)) && time(v) <= now && now - time(v) <= 60_000;
const codes = (v: unknown): v is readonly string[] => Array.isArray(v) && v.length <= 100 && v.every(x => text(x) && /^[A-Z0-9_]+$/.test(x));
const count = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 1_000_000;
const day = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
export function isAccountObjectiveProgramTerms(value: unknown): value is AccountObjectiveProgramTerms {
  if (!object(value)) return false;
  const t = value;
  return t.schema === 'ai-execution-program-terms/v1' && text(t.sourceReference) && /^https:\/\//.test(t.sourceReference) && text(t.profileRevision) &&
    ['PHASE_1', 'PHASE_2', 'FUNDED'].includes(t.phase) && pct(t.dailyLossPct) && pct(t.totalLossPct) &&
    (t.phase === 'FUNDED' ? t.targetPct === null : pct(t.targetPct)) && count(t.minimumTradingDays) && t.minimumTradingDays <= 366 &&
    ['ENTRY_DAY', 'PROFITABLE_DAY'].includes(t.tradingDayBasis) && (t.tradingDayBasis === 'ENTRY_DAY' ? t.profitableDayMinimumPct === null : pct(t.profitableDayMinimumPct)) &&
    (t.dailyResetUtcMinutes===undefined||count(t.dailyResetUtcMinutes)&&t.dailyResetUtcMinutes<1440) &&
    (t.tradingDayResetUtcMinutes===undefined||count(t.tradingDayResetUtcMinutes)&&t.tradingDayResetUtcMinutes<1440) &&
    (t.dailyLossBasis===undefined||['INITIAL_BALANCE','RESET_BALANCE'].includes(t.dailyLossBasis)) &&
    typeof t.newsTradingAllowed === 'boolean' && typeof t.weekendHoldingAllowed === 'boolean' &&
    [t.accountId, t.customerId, t.policyVersion, t.verifiedBy].every(text) && typeof t.accountCurrency === 'string' && /^[A-Z]{3,10}$/.test(t.accountCurrency) && Number.isFinite(time(t.verifiedAt));
}
const scopeKeys: readonly (keyof AccountObjectiveScope)[] = ['accountId', 'customerId', 'provider', 'providerAccountIdentity', 'environment', 'market', 'accountMode', 'accountCurrency', 'accountPolicyVersion', 'aiSourceVersion'];
export function sameAccountObjectiveScope(a: AccountObjectiveScope, b: AccountObjectiveScope): boolean {
  return object(a) && object(b) && scopeKeys.every(key => a[key] === b[key]);
}
function validScope(s: AccountObjectiveScope): boolean {
  return object(s) && ['accountId', 'customerId', 'providerAccountIdentity', 'accountPolicyVersion'].every(k => text(s[k as keyof AccountObjectiveScope])) &&
    ['BINANCE', 'BYBIT', 'MT5_PERSONAL', 'MT5_PROP'].includes(s.provider) && ['DEMO', 'TESTNET', 'LIVE'].includes(s.environment) &&
    ['PERSONAL', 'PROP_EVALUATION', 'PROP_FUNDED', 'PROP_INSTANT'].includes(s.accountMode) && ['crypto', 'forex'].includes(s.market) &&
    typeof s.accountCurrency === 'string' && /^[A-Z]{3,10}$/.test(s.accountCurrency) && Number.isInteger(s.aiSourceVersion) && s.aiSourceVersion > 0 &&
    (!['BINANCE', 'BYBIT'].includes(s.provider) || s.market === 'crypto') &&
    (s.provider !== 'MT5_PERSONAL' || s.accountMode === 'PERSONAL') && (s.provider !== 'MT5_PROP' || s.accountMode !== 'PERSONAL');
}
function bound(r: AccountObjectiveReceipt, s: AccountObjectiveScope, now: number): boolean {
  return object(r) && sameAccountObjectiveScope(r.scope, s) && text(r.receiptId) && fresh(r.observedAt, now);
}
function modeMatches(s: AccountObjectiveScope, phase: AccountObjectivePhase): boolean {
  return s.accountMode === 'PERSONAL' ? phase === 'PERSONAL' : s.accountMode === 'PROP_INSTANT' ? phase === 'INSTANT' :
    s.accountMode === 'PROP_FUNDED' ? phase === 'FUNDED' : phase === 'PHASE_1' || phase === 'PHASE_2';
}
interface ResolvedTerms {
  programId: string; profileRevision: string; sourceReference: string | null;
  targetPct: number | null; days: number; dayBasis: AccountObjectiveLedger['tradingDayBasis'];
  dailyLossPct: number | null; totalLossPct: number | null;
  profitableDayMinimumPct: number | null;
}
function terms(x: AccountObjectiveEvidenceInput, now: number): ResolvedTerms | null {
  const { scope: s, phase: phase, program: a } = x;
  if (s.accountMode === 'PERSONAL') return a === null && phase.programId === 'PERSONAL' ?
    { programId: 'PERSONAL', profileRevision: phase.profileRevision, sourceReference: null, targetPct: null, days: 0, dayBasis: 'ENTRY_DAY', dailyLossPct: null, totalLossPct: null, profitableDayMinimumPct: null } : null;
  if (!a || !text(a.approvalReceiptId) || !text(a.approvedBy) || !Number.isFinite(time(a.approvedAt)) || time(a.approvedAt) > now || !object(a.approvedRules)) return null;
  const r = a.approvedRules;
  // The approved rules must bind this exact tenant/account/policy. A familiar
  // preset name or an account's provider alone is not official program evidence.
  if (r.execution_account_id !== s.accountId || r.customer_id !== s.customerId || r.policy_version !== s.accountPolicyVersion) return null;
  if(isInternalDemoPropRules(r)){
    if(s.environment!=='DEMO'||s.provider!==r.provider||s.providerAccountIdentity!==r.provider_account_identity||s.accountMode!==internalDemoMode(r.account_stage)||s.market!==(r.provider==='BYBIT'?'crypto':'forex')||phase.phase!==r.account_stage||phase.programId!==r.program_id||phase.profileRevision!==r.profile_revision||phase.initialBalance!==r.initial_balance||phase.providerConfirmed!==false||phase.internalDemoConfirmed!==true)return null;
    const t=internalDemoTerms(r);return{programId:r.program_id,profileRevision:r.profile_revision,sourceReference:t.sourceReference,targetPct:t.targetPct,days:t.minimumTradingDays,dayBasis:'ENTRY_DAY',dailyLossPct:t.dailyLossPct,totalLossPct:t.totalLossPct,profitableDayMinimumPct:null};
  }
  if (isSourceBoundPhase3PropRules(r)) {
    const p = r.program_phase === 'CHALLENGE' ? 'PHASE_1' : r.program_phase === 'VERIFICATION' ? 'PHASE_2' : r.program_phase;
    if (s.provider !== 'MT5_PROP' || s.market !== 'forex' || phase.phase !== p || phase.programId !== r.program_id || phase.profileRevision !== r.profile_version || r.initial_balance !== phase.initialBalance) return null;
    return { programId: r.program_id, profileRevision: r.profile_version, sourceReference: r.source_reference, targetPct: r.profit_target_pct, days: r.min_trading_days, dayBasis: 'ENTRY_DAY', dailyLossPct: r.daily_loss_cap_pct, totalLossPct: r.total_loss_cap_pct, profitableDayMinimumPct: null };
  }
  if (isHyroInstantRules(r)) {
    if (s.provider !== 'BYBIT' || s.market !== 'crypto' || s.accountMode !== 'PROP_INSTANT' || s.accountCurrency !== 'USDT' || phase.programId !== HYRO_INSTANT_PROGRAM || phase.profileRevision !== HYRO_INSTANT_VERSION || r.initial_balance !== phase.initialBalance) return null;
    return { programId: HYRO_INSTANT_PROGRAM, profileRevision: HYRO_INSTANT_VERSION, sourceReference: HYRO_INSTANT_TERMS.sources[0], targetPct: null,
      days: phase.cycleNumber === 1 ? HYRO_INSTANT_TERMS.first_reward_qualifying_days : 0, dayBasis: 'QUALIFYING_CLOSED_POSITION_DAY', dailyLossPct: 100 * HYRO_INSTANT_TERMS.daily_loss_limit, totalLossPct: 100 * HYRO_INSTANT_TERMS.static_loss_limit, profitableDayMinimumPct: null };
  }
  const t = a.programTerms;
  if (!cryptoPropProgramMatchesProvider(r,s.provider) || s.market !== 'crypto' || !isAccountObjectiveProgramTerms(t) ||
    (r.firm_profile===CFT_BYBIT_PROGRAM&&(!count(t.dailyResetUtcMinutes)||t.dailyResetUtcMinutes>=1440||!count(t.tradingDayResetUtcMinutes)||t.tradingDayResetUtcMinutes>=1440||!['INITIAL_BALANCE','RESET_BALANCE'].includes(t.dailyLossBasis??''))) ||
    t.accountId !== s.accountId || t.customerId !== s.customerId || t.policyVersion !== s.accountPolicyVersion || t.accountCurrency !== s.accountCurrency ||
    !text(t.verifiedBy) || !Number.isFinite(time(t.verifiedAt)) || time(t.verifiedAt) > now || !text(t.sourceReference) || !/^https:\/\//.test(t.sourceReference) ||
    !text(t.profileRevision) || !text(r.profile_revision) || t.profileRevision !== r.profile_revision || t.profileRevision !== phase.profileRevision || phase.programId !== r.firm_profile || t.phase !== phase.phase || r.account_stage !== phase.phase ||
    !pct(t.dailyLossPct) || !pct(t.totalLossPct) || (phase.phase === 'FUNDED' ? t.targetPct !== null : !pct(t.targetPct)) ||
    !count(t.minimumTradingDays) || t.minimumTradingDays > 366 || !['ENTRY_DAY', 'PROFITABLE_DAY'].includes(t.tradingDayBasis) ||
    (t.tradingDayBasis === 'ENTRY_DAY' ? t.profitableDayMinimumPct !== null : !pct(t.profitableDayMinimumPct)) ||
    typeof t.newsTradingAllowed !== 'boolean' || typeof t.weekendHoldingAllowed !== 'boolean' || r.initial_balance !== phase.initialBalance) return null;
  return { programId: r.firm_profile, profileRevision: t.profileRevision, sourceReference: t.sourceReference, targetPct: t.targetPct,
    days: t.minimumTradingDays, dayBasis: t.tradingDayBasis, dailyLossPct: t.dailyLossPct, totalLossPct: t.totalLossPct, profitableDayMinimumPct: t.profitableDayMinimumPct };
}

/** Normalizes current authenticated evidence. It never manufactures missing profit, days, phases or risk. */
export function deriveAccountObjectiveEvidence(x: AccountObjectiveEvidenceInput, nowIso: string): AccountObjectiveEvidenceResult {
  const wait = (reason: string): AccountObjectiveEvidenceResult => ({ state: 'WAIT', evidence: null, reasonCodes: [reason] });
  const now = time(nowIso), s = x?.scope, c = x?.context, p = x?.phase, r = x?.risk;
  if (!Number.isFinite(now) || !validScope(s) || !object(x.policy) || x.policy.schema !== 'ai-execution-account/v1' || x.policy.source !== 'AI_ONLY' ||
    x.policy.version !== s.aiSourceVersion || x.policy.market !== s.market ||
    x.policy.objective !== (s.accountMode === 'PERSONAL' ? 'PERSONAL_GROWTH' : s.accountMode === 'PROP_INSTANT' ? 'PROP_INSTANT' : 'PROP_TWO_STEP')) return wait('ACCOUNT_OBJECTIVE_SCOPE_REQUIRED');
  if (!object(c) || c.account_id !== s.accountId || c.provider !== s.provider || c.environment !== s.environment || c.account_type !== s.accountMode ||
    !fresh(c.updated_at, now) || !text(x.snapshotId) || !positive(c.balance) || !positive(c.equity)) return wait('ACCOUNT_OBJECTIVE_CURRENT_SNAPSHOT_REQUIRED');
  if (!bound(p, s, now) || !modeMatches(s, p.phase) || (p.providerConfirmed !== true&&!(p.providerConfirmed===false&&p.internalDemoConfirmed===true&&s.environment==='DEMO'&&isInternalDemoPropRules(x.program?.approvedRules))) || !text(p.programId) || !text(p.profileRevision) || !text(p.cycleId) ||
    !Number.isInteger(p.cycleNumber) || p.cycleNumber < 1 || !positive(p.initialBalance) || !positive(p.cycleStartBalance) ||
    (s.accountMode === 'PROP_EVALUATION' && p.cycleStartBalance !== p.initialBalance) || !Number.isFinite(time(p.startedAt)) || time(p.startedAt) > time(c.updated_at)) return wait('ACCOUNT_OBJECTIVE_PROVIDER_PHASE_REQUIRED');
  const t = terms(x, now);
  if (!t) return wait('ACCOUNT_OBJECTIVE_OFFICIAL_PROGRAM_TERMS_REQUIRED');
  if (!bound(r, s, now) || r.snapshotId !== x.snapshotId || r.observedAt !== c.updated_at || r.exposureComplete !== true ||
    !nonnegative(r.maximumFloorAmount) || (r.dailyFloorAmount !== null && !nonnegative(r.dailyFloorAmount)) || typeof r.dailyFloorNotApplicable !== 'boolean' ||
    (r.dailyFloorAmount === null && (!r.dailyFloorNotApplicable || t.dailyLossPct !== null)) ||
    ![r.safetyReserveAmount, r.openRiskAmount, r.pendingRiskAmount, r.uncertainRiskAmount, r.maximumPortfolioRiskAmount, r.providerRemainingRiskAmount].every(nonnegative) ||
    !pct(r.approvedRiskPerTradePct) || !count(r.availablePositionSlots) || typeof r.providerBreach !== 'boolean' || typeof r.providerEntryAllowed !== 'boolean' || !codes(r.providerReasonCodes)) return wait('ACCOUNT_OBJECTIVE_CURRENT_RISK_REQUIRED');
  // A provider's dynamic/trailing floor can be tighter, never below its original
  // source-backed maximum-loss floor. The provider review validates its full clock/trailing model.
  if (t.totalLossPct !== null && r.maximumFloorAmount + 1e-8 < p.initialBalance * (1 - t.totalLossPct / 100)) return wait('ACCOUNT_OBJECTIVE_PROVIDER_FLOOR_MISMATCH');
  let profit: number | null = null, days: number | null = null, ledgerId: string | null = null;
  if (s.accountMode !== 'PERSONAL' || x.ledger !== null) {
    const l = x.ledger;
    if (!l || !bound(l, s, now) || l.snapshotId !== x.snapshotId || l.phaseReceiptId !== p.receiptId || l.through !== c.updated_at ||
      !Number.isFinite(time(l.from)) || time(l.from) > time(p.startedAt) || time(l.from) > time(l.through) || l.complete !== true || l.cashflowsReconciled !== true ||
      l.feesIncluded !== true || l.fundingAndSwapIncluded !== true || ![l.netRealizedTradingProfitAmount, l.creditedTradingProfitAmount, l.nonTradingAdjustmentsAmount].every(number) ||
      !nonnegative(l.depositsAmount) || !nonnegative(l.withdrawalsAmount) || l.creditedTradingProfitAmount > l.netRealizedTradingProfitAmount + 1e-8 ||
      l.tradingDayBasis !== t.dayBasis || !day(l.providerDayAtStart) || !day(l.providerDayAtObservation) || l.providerDayAtStart > l.providerDayAtObservation ||
      ![l.qualifyingDayIds,l.entryDayIds].every(ids=>Array.isArray(ids)&&new Set(ids).size===ids.length&&ids.length<=10000&&ids.every(d=>day(d)&&d>=l.providerDayAtStart&&d<=l.providerDayAtObservation))) return wait('ACCOUNT_OBJECTIVE_COMPLETE_RECONCILED_LEDGER_REQUIRED');
    const reconciled = p.cycleStartBalance + l.netRealizedTradingProfitAmount + l.depositsAmount - l.withdrawalsAmount + l.nonTradingAdjustmentsAmount;
    if (Math.abs(reconciled - c.balance) > Math.max(1e-6, p.initialBalance * 1e-10)) return wait('ACCOUNT_OBJECTIVE_BOOKED_BALANCE_MISMATCH');
    profit = l.creditedTradingProfitAmount; days = l.qualifyingDayIds.length; ledgerId = l.receiptId;
  }
  if(t.programId===CFT_BYBIT_PROGRAM){
    const d=r.exchangePropDay,official=x.program?.programTerms,l=x.ledger;
    if(!d||!official||!l||d.schema!=='ai-exchange-prop-day-evidence/v1'||d.programId!==CFT_BYBIT_PROGRAM||!d.scope||
      d.scope.executionAccountId!==s.accountId||d.scope.customerId!==s.customerId||d.scope.provider!==s.provider||d.scope.environment!==s.environment||
      d.scope.providerAccountIdentity!==s.providerAccountIdentity||d.scope.accountPolicyVersion!==s.accountPolicyVersion||d.scope.currency!==s.accountCurrency||
      time(d.scope.baselineAt)!==time(p.startedAt)||d.scope.baselineBalance!==p.cycleStartBalance||!text(d.archiveId)||!text(d.receiptId)||!Number.isInteger(d.archiveVersion)||d.archiveVersion<1||
      l.receiptId!==`native-archive:${d.archiveId}:${d.archiveVersion}:${d.receiptId}`||time(d.observedAt)!==time(c.updated_at)||d.sourceReference!==t.sourceReference||d.profileRevision!==t.profileRevision||
      d.programInitialBalance!==p.initialBalance||d.dailyResetUtcMinutes!==official.dailyResetUtcMinutes||d.tradingDayResetUtcMinutes!==official.tradingDayResetUtcMinutes||
      d.dailyLossBasis!==official.dailyLossBasis||d.dailyLossPct!==official.dailyLossPct||d.tradingDayBasis!==l.tradingDayBasis||
      !positive(d.resetBalance)||!positive(d.balance)||!number(d.cashChangeSinceReset)||!nonnegative(d.dailyFloorAmount)||
      Math.abs(d.balance-c.balance)>1e-7||Math.abs(d.resetBalance+d.cashChangeSinceReset-d.balance)>1e-7||
      Math.abs(d.dailyFloorAmount-(d.resetBalance-(d.dailyLossBasis==='RESET_BALANCE'?d.resetBalance:p.initialBalance)*d.dailyLossPct/100))>1e-7||
      time(d.resetAt)!==Math.floor((time(c.updated_at)-d.dailyResetUtcMinutes*60_000)/86_400_000)*86_400_000+d.dailyResetUtcMinutes*60_000||time(p.startedAt)>time(d.resetAt)||
      d.providerDayAtStart!==exchangePropDay(p.startedAt,d.tradingDayResetUtcMinutes)||d.providerDayAtObservation!==exchangePropDay(c.updated_at,d.tradingDayResetUtcMinutes)||
      l.providerDayAtStart!==d.providerDayAtStart||l.providerDayAtObservation!==d.providerDayAtObservation||JSON.stringify(l.entryDayIds)!==JSON.stringify(d.entryDayIds)||JSON.stringify(l.qualifyingDayIds)!==JSON.stringify(d.qualifyingDayIds)||
      r.dailyFloorAmount===null||r.dailyFloorAmount+1e-8<d.dailyFloorAmount)return wait('ACCOUNT_OBJECTIVE_EXCHANGE_RESET_EVIDENCE_REQUIRED');
  }
  const w = x.reward;
  if (w !== null && (!bound(w, s, now) || w.observedAt !== c.updated_at || w.snapshotId !== x.snapshotId || w.cycleId !== p.cycleId || w.programId !== p.programId ||
    typeof w.numericConditionsMet !== 'boolean' || typeof w.providerConfirmed !== 'boolean' || (w.providerConfirmed && !w.numericConditionsMet) || !codes(w.reasonCodes))) return wait('ACCOUNT_OBJECTIVE_REWARD_SCOPE_REQUIRED');
  const reserved = r.openRiskAmount + r.pendingRiskAmount + r.uncertainRiskAmount;
  const floorHeadroom = Math.max(0, c.equity - Math.max(r.maximumFloorAmount, r.dailyFloorAmount ?? -Infinity) - r.safetyReserveAmount - reserved);
  const riskHeadroom = Math.max(0, Math.min(floorHeadroom, r.providerRemainingRiskAmount, r.maximumPortfolioRiskAmount - reserved));
  return { state: 'VERIFIED', reasonCodes: [], evidence: {
    schema: 'verified-account-objective/v1', scope: structuredClone(s), snapshotId: x.snapshotId, phaseReceiptId: p.receiptId, ledgerReceiptId: ledgerId,
    riskReceiptId: r.receiptId, rewardReceiptId: w?.receiptId ?? null, programId: t.programId, profileRevision: t.profileRevision, sourceReference: t.sourceReference,
    phase: p.phase, cycleId: p.cycleId, cycleNumber: p.cycleNumber, initialBalance: p.initialBalance, cycleStartBalance: p.cycleStartBalance, balance: c.balance, equity: c.equity,
    creditedTradingProfitAmount: profit, evaluationTargetPct: t.targetPct, evaluationTargetAmount: t.targetPct === null ? null : p.initialBalance * t.targetPct / 100,
    minimumTradingDays: t.days, qualifyingTradingDays: days, qualifyingDayIds:x.ledger?[...x.ledger.qualifyingDayIds]:null,entryDayIds:x.ledger?[...x.ledger.entryDayIds]:null,currentProviderDay:x.ledger?.providerDayAtObservation??null,tradingDayBasis:t.dayBasis,profitableDayMinimumPct:t.profitableDayMinimumPct,
    maximumFloorAmount: r.maximumFloorAmount, dailyFloorAmount: r.dailyFloorAmount,
    riskHeadroomAmount: riskHeadroom, approvedRiskPerTradePct: r.approvedRiskPerTradePct, availablePositionSlots: r.availablePositionSlots,
    providerBreach: r.providerBreach || c.equity <= Math.max(r.maximumFloorAmount, r.dailyFloorAmount ?? -Infinity), providerEntryAllowed: r.providerEntryAllowed,
    providerReasonCodes: [...r.providerReasonCodes], providerRewardConditionsMet: w?.numericConditionsMet ?? null, providerRewardConfirmed: w?.providerConfirmed ?? null,
    rewardReasonCodes: w ? [...w.reasonCodes] : [], observedAt: c.updated_at, expiresAt: new Date(time(c.updated_at) + 60_000).toISOString(),
  } };
}
