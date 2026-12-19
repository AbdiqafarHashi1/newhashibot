/**
 * Pure PERSONAL capital proposal. No I/O, activation, order authorization or
 * account mutation. A trusted loader must supply approvals/provider evidence.
 * The AI admission path passes budget.newEntryRiskAmount and candidate margin/
 * size limits into the existing capital calculator, followed by source,
 * account, atomic reservation and provider preflight gates. This pure module
 * remains a proposal; it never replaces context.balance with eligible capital.
 */
import {demoLeverageLevels,demoLeverageFor} from './demo-leverage.ts';
import {assertAiDemoSamplingScope,type AiDemoSignalMirrorScope} from './ai-demo-signal-mirror.ts';

export const PERSONAL_CAPITAL_SCHEMA = "personal-capital-envelope/v1" as const;
export type CapitalProvider = "BINANCE" | "BYBIT" | "MT5_PERSONAL";
export interface CapitalScope {
  accountId: string;
  customerId: string;
  accountType: "PERSONAL";
  provider: CapitalProvider;
  environment: "DEMO" | "TESTNET" | "LIVE";
  accountCurrency: "USD" | "USDT";
  accountPolicyVersion: string;
  capitalPolicyVersion: number;
}
export interface PersonalCapitalApproval {
  scope: CapitalScope;
  approvalId: string;
  approvedBy: string;
  approvedAt: string;
  baselineId: string;
  baselineAt: string;
  baselineCashBalanceAmount: number;
  approvedPrincipalAmount: number;
  riskPerTradePct: number;
  profitReinvestmentFraction: number;
  maximumTradingCapitalAmount: number;
  hardPerTradeRiskAmount: number;
  hardPortfolioRiskAmount: number;
  hardDailyLossAmount: number;
  /** Optional percentage caps tighten fixed cash ceilings as approved capital changes. */
  maximumPortfolioRiskPct?: number;
  maximumDailyLossPct?: number;
  maximumMarginUtilizationPct: number;
  minimumFreeMarginReservePct: number;
  maximumCryptoLeverage: number;
  maximumGrossExposureMultiple: number;
  maximumConcurrentPositions: number;
}
export interface ReconciledPrincipalEvidence {
  scope: CapitalScope;
  evidenceId: string;
  snapshotId: string;
  baselineId: string;
  baselineAt: string;
  observedAt: string;
  cashflowsReconciled: boolean;
  /** Trusted baseline reconciliation after losses/withdrawals. Unallocated deposits never restore this cap. */
  principalCapAmount: number;
}
export interface PersonalCapitalSnapshot {
  scope: CapitalScope;
  snapshotId: string;
  observedAt: string;
  balance: number;
  equity: number;
  /** Explicit provider-known credit included in each reported field; zero must be known. */
  balanceCreditAmount: number;
  equityCreditAmount: number;
  freeMargin: number;
  usedMargin: number;
  reservedMarginAmount: number;
  openRiskAmount: number;
  pendingRiskAmount: number;
  uncertainRiskAmount: number;
  /** Current loss budget used, including applicable floating loss and costs; no profit offset. */
  dailyLossUsedAmount: number;
  grossNotionalAmount: number;
  reservedNotionalAmount: number;
  activeOrReservedPositionCount: number;
  supportedMaximumPositions: number;
  exposureComplete: boolean;
  accountLeverage: number;
  accountToUsdRate: number;
  conversionEvidenceId: string;
  principalEvidence?: ReconciledPrincipalEvidence | null;
}
export interface SettledPersonalProfit {
  scope: CapitalScope;
  receiptId: string;
  baselineId: string;
  baselineAt: string;
  through: string;
  complete: boolean;
  cashflowsReconciled: boolean;
  feesIncluded: boolean;
  fundingAndSwapIncluded: boolean;
  netTradingPnlAmount: number;
  depositsAmount: number;
  withdrawalsAmount: number;
  /** Bonuses and other non-trading cash adjustments; not trading profit. */
  nonTradingAdjustmentsAmount: number;
}
export interface PersonalCapitalInput {
  demoSignalSampling?: AiDemoSignalMirrorScope;
  scope: CapitalScope;
  approval: PersonalCapitalApproval;
  snapshot: PersonalCapitalSnapshot;
  settledProfit?: SettledPersonalProfit | null;
}
export type CapitalTier = "UP_TO_100_USD" | "UP_TO_250_USD" | "UP_TO_500_USD" | "UP_TO_1000_USD" | "ABOVE_1000_USD";
/** Reference limits only: no tier changes the approved risk percentage. */
export const PERSONAL_CAPITAL_TIERS = Object.freeze([
  Object.freeze({ tier: "UP_TO_100_USD" as const, upperUsd: 100, maximumPositions: 1, maximumMarginPct: 20 }),
  Object.freeze({ tier: "UP_TO_250_USD" as const, upperUsd: 250, maximumPositions: 1, maximumMarginPct: 25 }),
  Object.freeze({ tier: "UP_TO_500_USD" as const, upperUsd: 500, maximumPositions: 2, maximumMarginPct: 25 }),
  Object.freeze({ tier: "UP_TO_1000_USD" as const, upperUsd: 1000, maximumPositions: 3, maximumMarginPct: 30 }),
  Object.freeze({ tier: "ABOVE_1000_USD" as const, upperUsd: null, maximumPositions: 4, maximumMarginPct: 30 }),
]);
export interface PersonalCapitalBudget {
  approvalId: string;
  snapshotId: string;
  baselineId: string;
  eligibleCapitalAmount: number;
  eligibleCapitalUsd: number;
  tier: CapitalTier;
  approvedRiskPct: number;
  profitEvidence: "VERIFIED_SETTLED_NET" | "UNAVAILABLE";
  settledNetTradingPnlAmount: number | null;
  profitReceiptId: string | null;
  principalEvidenceId: string;
  reinvestedProfitAmount: number;
  retainedNetAfterWithdrawalsAmount: number | null;
  principalAfterReconciledReductionsAmount: number;
  reservedRiskAmount: number;
  portfolioRiskRemainingAmount: number;
  dailyRiskRemainingAmount: number;
  newEntryRiskAmount: number;
  marginUtilizationLimitPct: number;
  freeMarginReserveAmount: number;
  newEntryMarginBudgetAmount: number;
  newEntryNotionalBudgetAmount: number;
  maximumConcurrentPositions: number;
  availablePositionSlots: number;
  maximumCryptoLeverage: number;
}
export interface ExitChildEvidence {
  role: "FULL_TARGET" | "TP1" | "TP2";
  quantity: number;
  notionalAmount: number;
}
export interface CapitalQuantityEvidence {
  quantity: number;
  notionalAmount: number;
  riskAmountIncludingCosts: number;
  children: readonly ExitChildEvidence[];
}
export interface PersonalCapitalCandidate {
  scope: CapitalScope;
  accountSnapshotId: string;
  opportunityId: string;
  planHash: string;
  observedAt: string;
  contractEvidenceId: string;
  costEvidenceId: string;
  minimumExecutableEvidenceId: string;
  management: { kind: "FULL_TARGET" | "TP1_THEN_RUNNER"; tp1Fraction: number };
  quantityStep: number;
  minimumEntryQuantity: number;
  maximumQuantity: number;
  minimumEntryNotionalAmount: number;
  minimumClosingQuantity: number;
  /** Provider-specific closing-order minimum; explicit zero is allowed for an evidenced exemption. */
  minimumClosingNotionalAmount: number;
  minimumExecutable: CapitalQuantityEvidence;
  proposed: CapitalQuantityEvidence;
  /** Included in proposed.riskAmountIncludingCosts; also held out of usable margin. */
  costReserveAmount: number;
  margin:
    | { kind: "LINEAR_CRYPTO"; mode: "ISOLATED" | "CROSS"; minimumLeverage: number; maximumLeverage: number; leverageStep: number; bracketMaximumLeverage: number; bracketMaximumNotionalAmount: number; evidenceId: string }
    | { kind: "MT5_PRECONFIGURED"; providerCalculatedMarginAmount: number; evidenceId: string };
}
export interface CapitalCandidateProposal {
  opportunityId: string;
  planHash: string;
  minimumAllInLossAmount: number;
  minimumExecutableQuantity: number;
  minimumRiskAffordable: boolean;
  proposedQuantity: number;
  proposedRiskAmountIncludingCosts: number;
  proposedNotionalAmount: number;
  costReserveAmount: number;
  selectedLeverage: number | null;
  estimatedInitialMarginAmount: number | null;
  maximumNotionalAtPermittedLeverage: number | null;
  leverageAction: "VERIFY_OR_SET_BEFORE_ENTRY" | "KEEP_ACCOUNT_LEVERAGE" | null;
  marginBasis: "LINEAR_NOTIONAL_OVER_LEVERAGE_ESTIMATE" | "PROVIDER_CALCULATED" | null;
}
export interface PersonalCapitalEnvelope {
  schema: typeof PERSONAL_CAPITAL_SCHEMA;
  executionAuthority: false;
  status: "PROPOSED" | "REDUCE_REQUIRED" | "WAIT" | "SKIP" | "PAUSE";
  evaluatedAt: string | null;
  scope: CapitalScope | null;
  reasonCodes: readonly string[];
  notes: readonly string[];
  budget: PersonalCapitalBudget | null;
  candidate: CapitalCandidateProposal | null;
  requiredPreflight: readonly string[];
}
const REQUIRED_PREFLIGHT = Object.freeze([
  "CURRENT_ACCOUNT_AND_SOURCE_AUTHORIZATION",
  "IMMUTABLE_MANAGEMENT_AND_PROVIDER_QUANTITY_VALIDATION",
  "ATOMIC_RISK_MARGIN_AND_EXPOSURE_RESERVATION",
  "CURRENT_FEES_QUOTES_CONTRACT_AND_MARGIN_EVIDENCE",
  "PROVIDER_LIQUIDATION_OR_STOP_OUT_HEADROOM",
  "PROVIDER_CONFIGURATION_AND_ORDER_CHECK_READBACK",
]);
const MAX_AMOUNT = 1_000_000_000_000;
const MAX_ACCOUNT_AGE_MS = 60_000;
const MAX_CANDIDATE_AGE_MS = 30_000;
const record = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === "object" && !Array.isArray(x);
const text = (x: unknown): x is string => typeof x === "string" && x.trim().length > 0 && x.length <= 256;
const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && Math.abs(x) <= MAX_AMOUNT;
const nonnegative = (x: unknown): x is number => finite(x) && x >= 0;
const positive = (x: unknown): x is number => finite(x) && x > 0;
const integer = (x: unknown, low: number, high: number): x is number => typeof x === "number" && Number.isInteger(x) && x >= low && x <= high;
const time = (x: unknown): number => typeof x === "string" && x.length <= 64 && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(x) ? Date.parse(x) : Number.NaN;
const fresh = (x: unknown, now: number, maximumAge: number): boolean => Number.isFinite(time(x)) && time(x) <= now && now - time(x) <= maximumAge;
const moneyDown = (x: number): number => Math.max(0, Math.floor(x * 100) / 100);
function requireCondition(ok: unknown, reason: string): asserts ok { if (!ok) throw new Error(reason); }
function validScope(x: unknown): x is CapitalScope {
  if (!record(x)) return false;
  return text(x.accountId) && text(x.customerId) && x.accountType === "PERSONAL"
    && typeof x.provider === "string" && ["BINANCE", "BYBIT", "MT5_PERSONAL"].includes(x.provider)
    && typeof x.environment === "string" && ["DEMO", "TESTNET", "LIVE"].includes(x.environment)
    && typeof x.accountCurrency === "string" && ["USD", "USDT"].includes(x.accountCurrency)
    && text(x.accountPolicyVersion) && integer(x.capitalPolicyVersion, 1, 2_147_483_647);
}
function sameScope(a: unknown, b: CapitalScope): boolean {
  return validScope(a) && a.accountId === b.accountId && a.customerId === b.customerId
    && a.accountType === b.accountType && a.provider === b.provider && a.environment === b.environment
    && a.accountCurrency === b.accountCurrency && a.accountPolicyVersion === b.accountPolicyVersion
    && a.capitalPolicyVersion === b.capitalPolicyVersion;
}
function copyScope(s: CapitalScope): CapitalScope {
  return { accountId: s.accountId, customerId: s.customerId, accountType: s.accountType, provider: s.provider,
    environment: s.environment, accountCurrency: s.accountCurrency, accountPolicyVersion: s.accountPolicyVersion,
    capitalPolicyVersion: s.capitalPolicyVersion };
}
function clock(now: number): string | null {
  return Number.isFinite(now) && now >= 0 && now <= 8_640_000_000_000_000 ? new Date(now).toISOString() : null;
}
function result(now: number, status: PersonalCapitalEnvelope["status"], reasons: string[], scope: CapitalScope | null = null,
  budget: PersonalCapitalBudget | null = null, notes: string[] = [], candidate: CapitalCandidateProposal | null = null): PersonalCapitalEnvelope {
  return { schema: PERSONAL_CAPITAL_SCHEMA, executionAuthority: false, status, evaluatedAt: clock(now),
    scope: scope ? copyScope(scope) : null, reasonCodes: reasons, notes, budget, candidate, requiredPreflight: [...REQUIRED_PREFLIGHT] };
}
function validateInput(value: unknown, now: number): asserts value is PersonalCapitalInput {
  requireCondition(clock(now) !== null, "CAPITAL_CLOCK_INVALID");
  requireCondition(record(value) && validScope(value.scope) && record(value.approval) && record(value.snapshot), "CAPITAL_INPUT_INVALID");
  const x = value as unknown as PersonalCapitalInput, a = x.approval, s = x.snapshot;
  requireCondition(sameScope(a.scope, x.scope) && sameScope(s.scope, x.scope), "CAPITAL_SCOPE_MISMATCH");
  requireCondition(text(a.approvalId) && text(a.approvedBy) && text(a.baselineId)
    && Number.isFinite(time(a.approvedAt)) && time(a.approvedAt) <= now
    && Number.isFinite(time(a.baselineAt)) && time(a.baselineAt) <= time(a.approvedAt), "CAPITAL_APPROVAL_INVALID");
  requireCondition(positive(a.baselineCashBalanceAmount) && positive(a.approvedPrincipalAmount)
    && a.approvedPrincipalAmount <= a.baselineCashBalanceAmount, "CAPITAL_PRINCIPAL_BASELINE_INVALID");
  requireCondition(positive(a.riskPerTradePct) && a.riskPerTradePct <= 5
    && finite(a.profitReinvestmentFraction) && a.profitReinvestmentFraction >= 0 && a.profitReinvestmentFraction <= 1
    && [a.maximumTradingCapitalAmount, a.hardPerTradeRiskAmount, a.hardPortfolioRiskAmount, a.hardDailyLossAmount].every(positive)
    && positive(a.maximumMarginUtilizationPct) && a.maximumMarginUtilizationPct <= 100
    && nonnegative(a.minimumFreeMarginReservePct) && a.minimumFreeMarginReservePct <= 100
    && positive(a.maximumCryptoLeverage) && a.maximumCryptoLeverage >= 1 && a.maximumCryptoLeverage <= 1000
    && positive(a.maximumGrossExposureMultiple) && a.maximumGrossExposureMultiple <= 100
    && integer(a.maximumConcurrentPositions, 1, 20), "CAPITAL_APPROVED_LIMITS_INVALID");
  requireCondition([a.maximumPortfolioRiskPct,a.maximumDailyLossPct].every(v=>v===undefined||(positive(v)&&v<=100)), "CAPITAL_APPROVED_LIMITS_INVALID");
  requireCondition(text(s.snapshotId) && fresh(s.observedAt, now, MAX_ACCOUNT_AGE_MS)
    && time(s.observedAt) >= time(a.approvedAt), "CAPITAL_ACCOUNT_SNAPSHOT_STALE_OR_INVALID");
  requireCondition(nonnegative(s.balance) && finite(s.equity)
    && [s.balanceCreditAmount, s.equityCreditAmount, s.freeMargin, s.usedMargin, s.reservedMarginAmount,
      s.openRiskAmount, s.pendingRiskAmount, s.uncertainRiskAmount, s.dailyLossUsedAmount,
      s.grossNotionalAmount, s.reservedNotionalAmount].every(nonnegative)
    && s.balanceCreditAmount <= s.balance, "CAPITAL_ACCOUNT_AMOUNTS_INVALID");
  requireCondition(s.exposureComplete === true && integer(s.activeOrReservedPositionCount, 0, 1000)
    && integer(s.supportedMaximumPositions, 1, 20), "CAPITAL_EXPOSURE_INCOMPLETE");
  requireCondition(positive(s.accountLeverage) && s.accountLeverage <= 10000
    && positive(s.accountToUsdRate) && text(s.conversionEvidenceId)
    && (x.scope.accountCurrency !== "USD" || s.accountToUsdRate === 1), "CAPITAL_CURRENCY_OR_LEVERAGE_EVIDENCE_INVALID");
}
function verifiedProfit(x: PersonalCapitalInput, now: number): SettledPersonalProfit | null {
  const p = x.settledProfit;
  if (!record(p) || !sameScope(p.scope, x.scope) || !text(p.receiptId) || p.baselineId !== x.approval.baselineId
    || time(p.baselineAt) !== time(x.approval.baselineAt) || !fresh(p.through, now, MAX_ACCOUNT_AGE_MS)
    || time(p.through) !== time(x.snapshot.observedAt) || p.complete !== true || p.cashflowsReconciled !== true
    || p.feesIncluded !== true || p.fundingAndSwapIncluded !== true || !finite(p.netTradingPnlAmount)
    || !nonnegative(p.depositsAmount) || !nonnegative(p.withdrawalsAmount) || !finite(p.nonTradingAdjustmentsAmount)) return null;
  const expectedCash = x.approval.baselineCashBalanceAmount + p.netTradingPnlAmount
    + p.depositsAmount - p.withdrawalsAmount + p.nonTradingAdjustmentsAmount;
  const actualCash = x.snapshot.balance - x.snapshot.balanceCreditAmount;
  if (!Number.isFinite(expectedCash) || Math.abs(expectedCash - actualCash) > 0.01) return null;
  return p as unknown as SettledPersonalProfit;
}
function reconciledPrincipal(x: PersonalCapitalInput, now: number): ReconciledPrincipalEvidence | null {
  const p = x.snapshot.principalEvidence;
  if (!record(p) || !sameScope(p.scope, x.scope) || !text(p.evidenceId)
    || p.snapshotId !== x.snapshot.snapshotId || p.baselineId !== x.approval.baselineId
    || time(p.baselineAt) !== time(x.approval.baselineAt) || !fresh(p.observedAt, now, MAX_ACCOUNT_AGE_MS)
    || time(p.observedAt) !== time(x.snapshot.observedAt) || p.cashflowsReconciled !== true
    || !nonnegative(p.principalCapAmount) || p.principalCapAmount > x.approval.approvedPrincipalAmount) return null;
  return p as unknown as ReconciledPrincipalEvidence;
}
/** Growth requires the exact cashflow-reconciled ledger. Its absence is never reported as verified zero PnL. */
export function evaluatePersonalCapitalEnvelope(value: unknown, nowMs: number): PersonalCapitalEnvelope {
  try { validateInput(value, nowMs); const x=value as PersonalCapitalInput;if(x.demoSignalSampling)assertAiDemoSamplingScope(x.demoSignalSampling,x.scope); }
  catch (error) { return result(nowMs, "WAIT", [error instanceof Error ? error.message : "CAPITAL_INPUT_INVALID"]); }
  const x = value as PersonalCapitalInput, a = x.approval, s = x.snapshot, p = verifiedProfit(x, nowMs);
  const principal = p ? null : reconciledPrincipal(x, nowMs);
  if (!p && !principal) return result(nowMs, "WAIT", ["CAPITAL_PRINCIPAL_CASHFLOW_RECONCILIATION_REQUIRED"], x.scope,
    null, ["PROFIT_GROWTH_DISABLED_WITHOUT_VERIFIED_SETTLED_LEDGER"]);
  // Conservative allocation policy: withdrawals/non-trading debits consume retained
  // gains first, then principal. Replacement deposits never restore either amount.
  // Keep original trading PnL separate; a withdrawal is not reported as a trading loss.
  const retainedNet = p ? p.netTradingPnlAmount - p.withdrawalsAmount - Math.max(0, -p.nonTradingAdjustmentsAmount) : null;
  const principalAfterLoss = retainedNet !== null
    ? Math.max(0, a.approvedPrincipalAmount + Math.min(retainedNet, 0))
    : principal!.principalCapAmount;
  const reinvested = retainedNet !== null ? Math.max(0, retainedNet) * a.profitReinvestmentFraction : 0;
  const eligible = moneyDown(Math.min(principalAfterLoss + reinvested, s.balance - s.balanceCreditAmount,
    s.equity - s.equityCreditAmount, a.maximumTradingCapitalAmount));
  const eligibleUsd = eligible * s.accountToUsdRate;
  const tier = PERSONAL_CAPITAL_TIERS.find(t => t.upperUsd === null || eligibleUsd <= t.upperUsd)!;
  const reservedRisk = s.openRiskAmount + s.pendingRiskAmount + s.uncertainRiskAmount;
  const portfolioLimit = Math.min(a.hardPortfolioRiskAmount,a.maximumPortfolioRiskPct===undefined?Infinity:eligible*a.maximumPortfolioRiskPct/100);
  const dailyLimit = Math.min(a.hardDailyLossAmount,a.maximumDailyLossPct===undefined?Infinity:eligible*a.maximumDailyLossPct/100);
  const sampling=!!x.demoSignalSampling,perTrade=moneyDown(Math.min(eligible*a.riskPerTradePct/100,a.hardPerTradeRiskAmount));
  const portfolioRemaining = sampling?perTrade:moneyDown(portfolioLimit - reservedRisk);
  // Full committed residual risk is conservative even if dailyLossUsed already includes part of a floating loss.
  const dailyRemaining = sampling?perTrade:moneyDown(dailyLimit - s.dailyLossUsedAmount - reservedRisk);
  const risk = moneyDown(Math.min(eligible * a.riskPerTradePct / 100, a.hardPerTradeRiskAmount, portfolioRemaining, dailyRemaining));
  const marginPct = sampling?100:Math.min(a.maximumMarginUtilizationPct, tier.maximumMarginPct);
  const freeReserve = sampling?0:eligible * a.minimumFreeMarginReservePct / 100;
  const margin = sampling?moneyDown(s.freeMargin-s.reservedMarginAmount):moneyDown(Math.min(eligible * marginPct / 100 - s.usedMargin - s.reservedMarginAmount,
    s.freeMargin - s.reservedMarginAmount - freeReserve));
  const notional = sampling?moneyDown(margin*a.maximumCryptoLeverage):moneyDown(eligible * a.maximumGrossExposureMultiple - s.grossNotionalAmount - s.reservedNotionalAmount);
  const positions = sampling?s.activeOrReservedPositionCount+1:Math.min(a.maximumConcurrentPositions, tier.maximumPositions, s.supportedMaximumPositions);
  const slots = Math.max(0, positions - s.activeOrReservedPositionCount);
  const budget: PersonalCapitalBudget = {
    approvalId: a.approvalId, snapshotId: s.snapshotId, baselineId: a.baselineId,
    eligibleCapitalAmount: eligible, eligibleCapitalUsd: eligibleUsd, tier: tier.tier, approvedRiskPct: a.riskPerTradePct,
    profitEvidence: p ? "VERIFIED_SETTLED_NET" : "UNAVAILABLE", settledNetTradingPnlAmount: p?.netTradingPnlAmount ?? null,
    profitReceiptId: p?.receiptId ?? null, principalEvidenceId: p?.receiptId ?? principal!.evidenceId, reinvestedProfitAmount: moneyDown(reinvested),
    retainedNetAfterWithdrawalsAmount: retainedNet, principalAfterReconciledReductionsAmount: moneyDown(principalAfterLoss), reservedRiskAmount: reservedRisk,
    portfolioRiskRemainingAmount: portfolioRemaining, dailyRiskRemainingAmount: dailyRemaining,
    newEntryRiskAmount: risk, marginUtilizationLimitPct: marginPct, freeMarginReserveAmount: freeReserve,
    newEntryMarginBudgetAmount: margin, newEntryNotionalBudgetAmount: notional,
    maximumConcurrentPositions: positions, availablePositionSlots: slots, maximumCryptoLeverage: a.maximumCryptoLeverage,
  };
  const notes = p ? [] : ["PROFIT_GROWTH_DISABLED_WITHOUT_VERIFIED_SETTLED_LEDGER"];
  if (eligible <= 0) return result(nowMs, "PAUSE", ["NO_ELIGIBLE_TRADING_CAPITAL"], x.scope, budget, notes);
  if (dailyRemaining <= 0) return result(nowMs, "PAUSE", ["PERSONAL_DAILY_LOSS_BUDGET_EXHAUSTED"], x.scope, budget, notes);
  if (risk <= 0) return result(nowMs, "WAIT", ["PERSONAL_RISK_BUDGET_UNAVAILABLE"], x.scope, budget, notes);
  if (slots <= 0) return result(nowMs, "WAIT", ["PERSONAL_POSITION_CAPACITY_REACHED"], x.scope, budget, notes);
  if (margin <= 0) return result(nowMs, "WAIT", ["PERSONAL_MARGIN_RESERVE_REQUIRED"], x.scope, budget, notes);
  if (notional <= 0) return result(nowMs, "WAIT", ["PERSONAL_NOTIONAL_BUDGET_UNAVAILABLE"], x.scope, budget, notes);
  return result(nowMs, "PROPOSED", ["CAPITAL_PROPOSAL_REQUIRES_PREFLIGHT"], x.scope, budget, notes);
}
function aligned(quantity: number, step: number): boolean {
  const units = quantity / step;
  return Number.isFinite(units) && units <= Number.MAX_SAFE_INTEGER && Math.abs(units - Math.round(units)) <= 1e-7;
}
function quantityEvidenceValid(q: unknown): q is CapitalQuantityEvidence {
  return record(q) && positive(q.quantity) && positive(q.notionalAmount) && positive(q.riskAmountIncludingCosts)
    && Array.isArray(q.children) && q.children.length >= 1 && q.children.length <= 2
    && q.children.every(c => record(c) && ["FULL_TARGET", "TP1", "TP2"].includes(String(c.role)) && positive(c.quantity) && positive(c.notionalAmount));
}
function validChildren(q: CapitalQuantityEvidence, c: PersonalCapitalCandidate): boolean {
  const expected = c.management.kind === "FULL_TARGET"
    ? [{ role: "FULL_TARGET", fraction: 1 }]
    : [{ role: "TP1", fraction: c.management.tp1Fraction }, { role: "TP2", fraction: 1 - c.management.tp1Fraction }];
  return q.children.length === expected.length && q.children.every((child, i) => child.role === expected[i].role
    && child.quantity >= c.minimumClosingQuantity && child.quantity <= c.maximumQuantity
    && child.notionalAmount >= c.minimumClosingNotionalAmount && aligned(child.quantity, c.quantityStep)
    && Math.abs(child.quantity - q.quantity * expected[i].fraction) <= Math.max(1e-12, c.quantityStep * 1e-7));
}
function validateCandidate(value: unknown, x: PersonalCapitalInput, now: number): asserts value is PersonalCapitalCandidate {
  requireCondition(record(value) && record(value.management) && record(value.margin), "CAPITAL_CANDIDATE_INVALID");
  const c = value as unknown as PersonalCapitalCandidate;
  requireCondition(sameScope(c.scope, x.scope) && c.accountSnapshotId === x.snapshot.snapshotId, "CAPITAL_CANDIDATE_SCOPE_MISMATCH");
  requireCondition(text(c.opportunityId) && text(c.planHash) && text(c.contractEvidenceId) && text(c.costEvidenceId) && text(c.minimumExecutableEvidenceId)
    && fresh(c.observedAt, now, MAX_CANDIDATE_AGE_MS) && time(c.observedAt) >= time(x.snapshot.observedAt), "CAPITAL_CANDIDATE_EVIDENCE_STALE_OR_INVALID");
  requireCondition((c.management.kind === "FULL_TARGET" && c.management.tp1Fraction === 1)
    || (c.management.kind === "TP1_THEN_RUNNER" && positive(c.management.tp1Fraction) && c.management.tp1Fraction < 1),
    "CAPITAL_MANAGEMENT_CONTRACT_INVALID");
  requireCondition([c.quantityStep, c.minimumEntryQuantity, c.maximumQuantity, c.minimumClosingQuantity].every(positive)
    && c.maximumQuantity >= c.minimumEntryQuantity && c.maximumQuantity >= c.minimumClosingQuantity
    && nonnegative(c.minimumEntryNotionalAmount) && nonnegative(c.minimumClosingNotionalAmount)
    && nonnegative(c.costReserveAmount) && quantityEvidenceValid(c.minimumExecutable) && quantityEvidenceValid(c.proposed)
    && c.costReserveAmount <= c.proposed.riskAmountIncludingCosts, "CAPITAL_PROVIDER_SIZE_EVIDENCE_INVALID");
  const m = c.margin;
  if (m.kind === "LINEAR_CRYPTO") {
    requireCondition(x.scope.provider !== "MT5_PERSONAL" && ["ISOLATED", "CROSS"].includes(m.mode)
      && [m.minimumLeverage, m.maximumLeverage, m.leverageStep, m.bracketMaximumLeverage, m.bracketMaximumNotionalAmount].every(positive)
      && m.minimumLeverage >= 1 && m.maximumLeverage <= 1000 && m.maximumLeverage >= m.minimumLeverage
      && m.leverageStep >= 0.0001 && text(m.evidenceId), "CAPITAL_CRYPTO_MARGIN_EVIDENCE_INVALID");
  } else {
    requireCondition(m.kind === "MT5_PRECONFIGURED" && x.scope.provider === "MT5_PERSONAL"
      && positive(m.providerCalculatedMarginAmount) && text(m.evidenceId), "CAPITAL_MT5_MARGIN_EVIDENCE_INVALID");
  }
}
/**
 * Provider-computed minimum and child-order evidence are required. This function
 * never invents contract minima, rounds risk up, rewrites the source management,
 * or treats a proposed leverage setting as acknowledged by the provider.
 */
export function assessPersonalCapitalCandidate(input: unknown, candidate: unknown, nowMs: number): PersonalCapitalEnvelope {
  const envelope = evaluatePersonalCapitalEnvelope(input, nowMs);
  if (envelope.status !== "PROPOSED" || !envelope.budget) return envelope;
  const x = input as PersonalCapitalInput;
  try { validateCandidate(candidate, x, nowMs); }
  catch (error) { return result(nowMs, "WAIT", [error instanceof Error ? error.message : "CAPITAL_CANDIDATE_INVALID"],
    envelope.scope, envelope.budget, [...envelope.notes]); }
  const c = candidate as PersonalCapitalCandidate, b = envelope.budget, min = c.minimumExecutable, proposed = c.proposed;
  const receipt: CapitalCandidateProposal = {
    opportunityId: c.opportunityId, planHash: c.planHash,
    minimumAllInLossAmount: min.riskAmountIncludingCosts, minimumExecutableQuantity: min.quantity,
    minimumRiskAffordable: min.riskAmountIncludingCosts <= b.newEntryRiskAmount,
    proposedQuantity: proposed.quantity, proposedRiskAmountIncludingCosts: proposed.riskAmountIncludingCosts,
    proposedNotionalAmount: proposed.notionalAmount, costReserveAmount: c.costReserveAmount,
    selectedLeverage: null, estimatedInitialMarginAmount: null, maximumNotionalAtPermittedLeverage: null,
    leverageAction: null, marginBasis: null,
  };
  const finish = (status: PersonalCapitalEnvelope["status"], reason: string) =>
    result(nowMs, status, [reason], envelope.scope, b, [...envelope.notes], receipt);
  if (min.quantity < c.minimumEntryQuantity || min.quantity > c.maximumQuantity
    || min.notionalAmount < c.minimumEntryNotionalAmount || !aligned(min.quantity, c.quantityStep) || !validChildren(min, c)) {
    return finish("SKIP", "MINIMUM_EXECUTABLE_CHILD_ORDERS_INVALID");
  }
  if (!receipt.minimumRiskAffordable) return finish("SKIP", "MINIMUM_EXECUTABLE_RISK_EXCEEDS_BUDGET");
  if (proposed.quantity < min.quantity || proposed.notionalAmount < min.notionalAmount
    || proposed.riskAmountIncludingCosts < min.riskAmountIncludingCosts) return finish("SKIP", "PROPOSED_SIZE_BELOW_VERIFIED_MINIMUM");
  if (proposed.quantity > c.maximumQuantity || !aligned(proposed.quantity, c.quantityStep) || !validChildren(proposed, c)) {
    return finish("REDUCE_REQUIRED", "PROVIDER_QUANTITY_OR_EXIT_FRACTION_RECALCULATION_REQUIRED");
  }
  if (proposed.riskAmountIncludingCosts > b.newEntryRiskAmount) return finish("REDUCE_REQUIRED", "CAPITAL_RISK_RECALCULATION_REQUIRED");
  if (proposed.notionalAmount > b.newEntryNotionalBudgetAmount) return finish("REDUCE_REQUIRED", "CAPITAL_NOTIONAL_RECALCULATION_REQUIRED");
  const usableMargin = Math.max(0, b.newEntryMarginBudgetAmount - c.costReserveAmount), m = c.margin;
  if (usableMargin <= 0) return finish("WAIT", "COST_RESERVE_CONSUMES_MARGIN_BUDGET");
  if (m.kind === "MT5_PRECONFIGURED") {
    receipt.selectedLeverage = x.snapshot.accountLeverage;
    receipt.leverageAction = "KEEP_ACCOUNT_LEVERAGE";
    receipt.marginBasis = "PROVIDER_CALCULATED";
    receipt.estimatedInitialMarginAmount = m.providerCalculatedMarginAmount;
    if (m.providerCalculatedMarginAmount > usableMargin) return finish("REDUCE_REQUIRED", "MT5_PROVIDER_MARGIN_RECALCULATION_REQUIRED");
  } else {
    const ceiling = Math.min(b.maximumCryptoLeverage, m.maximumLeverage, m.bracketMaximumLeverage);
    const levels = x.demoSignalSampling ? demoLeverageLevels(m.minimumLeverage,m.leverageStep,ceiling) : undefined;
    const maximumGridLeverage = levels ? (levels.at(-1)??0) : m.minimumLeverage + Math.floor((ceiling - m.minimumLeverage) / m.leverageStep) * m.leverageStep;
    receipt.leverageAction = "VERIFY_OR_SET_BEFORE_ENTRY";
    receipt.marginBasis = "LINEAR_NOTIONAL_OVER_LEVERAGE_ESTIMATE";
    receipt.maximumNotionalAtPermittedLeverage = Math.max(0, Math.min(b.newEntryNotionalBudgetAmount,
      m.bracketMaximumNotionalAmount, usableMargin * Math.max(0, maximumGridLeverage)));
    if (ceiling < m.minimumLeverage || proposed.notionalAmount > receipt.maximumNotionalAtPermittedLeverage) {
      return finish("REDUCE_REQUIRED", "CRYPTO_MARGIN_OR_BRACKET_RECALCULATION_REQUIRED");
    }
    let leverage:number;
    if (levels) {
      leverage=demoLeverageFor(levels,proposed.notionalAmount,usableMargin)??0;
    } else {
      const required = Math.max(m.minimumLeverage, proposed.notionalAmount / usableMargin);
      leverage = m.minimumLeverage + Math.ceil((required - m.minimumLeverage) / m.leverageStep) * m.leverageStep;
      leverage = Number(leverage.toFixed(8));
      if (proposed.notionalAmount / leverage > usableMargin) leverage = Number((leverage + m.leverageStep).toFixed(8));
    }
    if (!positive(leverage) || leverage > ceiling || leverage < m.minimumLeverage) {
      return finish("REDUCE_REQUIRED", "CRYPTO_MARGIN_OR_BRACKET_RECALCULATION_REQUIRED");
    }
    receipt.selectedLeverage = leverage;
    receipt.estimatedInitialMarginAmount = proposed.notionalAmount / leverage;
  }
  return finish("PROPOSED", "CAPITAL_AND_MARGIN_PROPOSAL_REQUIRES_PREFLIGHT");
}
