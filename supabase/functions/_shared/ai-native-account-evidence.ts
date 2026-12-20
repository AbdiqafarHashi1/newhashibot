import {sameNativeInstant} from './native-utc-instant.ts';
import {internalDemoPropForAccount,internalDemoPhaseConfirmed,internalDemoTerms} from './internal-demo-prop.ts';
import type { AccountExecutionContext, AccountPolicy } from './account-execution-brain/types.ts';
import { isAiExecutionSelected, parseAiExecutionAccountPolicy } from './ai-execution-account-policy.ts';
import { deriveAccountObjectiveEvidence, type AccountObjectiveEvidenceInput, type AccountObjectiveLedger, type AccountObjectiveScope } from './account-objective-evidence.ts';
import type { PersonalCapitalInput } from './personal-capital-envelope.ts';
import { isSourceBoundPhase3PropRules } from './prop-program.ts';
import { isHyroInstantRules, HYRO_INSTANT_PROGRAM, HYRO_INSTANT_VERSION } from './hyro-instant-program.ts';
import type { AiExchangePropDayEvidence } from './ai-exchange-prop-day-evidence.ts';

export interface AiNativeCostEvidence {
  receiptId: string; observedAt: string; costPerQuantity: number;
  binanceFunding?: import('./binance-demo-sampling.ts').BinanceTestnetFunding;
  funding?: import('./ai-bybit-funding.ts').AiBybitFundingEvidence;
  minimumClosingQuantity: number; minimumClosingNotionalAmount: number;
  leverageStep: number; minimumLeverage: number; bracketMaximumLeverage: number; bracketMaximumNotionalAmount: number;
  marginEvidenceId: string; providerCalculatedMarginPerQuantity?: number;
  source: string; sourceIds: readonly string[];
}
export interface AiNativeQuoteEvidence {
  price: number; bid: number; ask: number; observedAt: string; identity: string;
  bidSize?: number; askSize?: number;
  demoDepth?: import('./demo-depth.ts').DemoDepth;
  demoUsdcReference?: number;
  priceBasis: string; instrumentType: string; quoteCurrency: string;
}
export interface AiReconciledNativeLedger {
  receiptId: string; from: string; through: string; baselineBalance: number;
  netRealizedTradingProfitAmount: number; creditedTradingProfitAmount: number;
  depositsAmount: number; withdrawalsAmount: number; nonTradingAdjustmentsAmount: number;
  /** Sum of positive adjustments before netting; a debit cannot conceal a new bonus. */
  positiveNonTradingAdjustmentsAmount: number;
  qualifyingDayIds: readonly string[]; entryDayIds: readonly string[]; providerDayAtStart: string; providerDayAtObservation: string;
  tradingDayBasis: AccountObjectiveLedger['tradingDayBasis'];
  sourceIds: readonly string[];
}
export interface AiNativeAccountEvidence {
  schema: 'ai-native-account-evidence/v1';
  objective: AccountObjectiveEvidenceInput;
  personalCapital: PersonalCapitalInput | null;
  cost: AiNativeCostEvidence | null;
  quote: AiNativeQuoteEvidence | null;
  management: { schema: 'ai-execution-management/v1'; version: '1'; sourceReference: string; kinds: readonly ('FULL_TARGET' | 'TP1_THEN_RUNNER')[]; breakEven: boolean; maximumHoldingSeconds: number } | null;
  orderSummary: { total: number; pendingEntries: number; protection: number };
  pendingEntryOrders: number;
  unrecognizedOrders: number;
  quoteConversion?: { verified: true; sourceReference: string; fromCurrency: string; toCurrency: string; rate: number; observedAt: string; expiresAt: string } | null;
  unavailableReasons: readonly string[];
}
export interface AssembleAiNativeEvidenceInput {
  account: any; proof: any; tracking: any; policy: AccountPolicy; context: AccountExecutionContext; snapshotId: string;
  ledger: AiReconciledNativeLedger | null; profitCycle?: any; phase3?: any; hyroReview?: any;
  exchangePropDay?: AiExchangePropDayEvidence | null;
  cost: AiNativeCostEvidence | null; quote: AiNativeQuoteEvidence | null;
  management: AiNativeAccountEvidence['management'];
  orderSummary: AiNativeAccountEvidence['orderSummary'];
  balanceCreditAmount: number | null; equityCreditAmount: number | null;
  accountToUsdRate: number | null; conversionEvidenceId: string | null;
}
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const number = (v: unknown): number => typeof v === 'number' && Number.isFinite(v) ? v : NaN;
const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/** Provider phase confirmation is independently stored; selecting a plan does not prove enrollment. */
function phaseConfirmation(a: any, scope: AccountObjectiveScope, programId: string, revision: string, phase: string, now: number): boolean {
  if (scope.accountMode === 'PERSONAL') return true;
  const p = a.policy_overrides?.provider_phase_confirmation;
  const at = Date.parse(p?.confirmed_at);
  return !!p && p.verified === true && p.execution_account_id === scope.accountId && p.customer_id === scope.customerId &&
    p.provider_account_identity === scope.providerAccountIdentity && p.program_id === programId && p.program_version === revision && p.phase === phase &&
    p.policy_version === scope.accountPolicyVersion && text(p.reference) && text(p.verified_by) && Number.isFinite(at) && at <= now;
}

/** Produces the exact service-only envelope consumed by the admission adapter. */
export function assembleAiNativeAccountEvidence(x: AssembleAiNativeEvidenceInput): AiNativeAccountEvidence | null {
  const a = x.account;
  if (!isAiExecutionSelected(a)) return null;
  const owner = parseAiExecutionAccountPolicy(a.policy_overrides.ai_execution), c = x.context, rules = a.policy_overrides?.approved_prop_rules;
  const currency = x.proof.currency ?? (c.provider === 'BYBIT' ? x.context.provider_contract?.account_currency : x.proof.account_state?.provider_account_currency);
  const scope: AccountObjectiveScope = { accountId: a.id, customerId: a.customer_id, provider: c.provider, providerAccountIdentity: String(a.provider_account_identity ?? a.account_id), environment: c.environment, market: owner.market, accountMode: c.account_type, accountCurrency: currency, accountPolicyVersion: a.policy_version, aiSourceVersion: owner.version };
  const rehearsal=internalDemoPropForAccount(a);
  const personal = c.account_type === 'PERSONAL', phase3 = isSourceBoundPhase3PropRules(rules), hyro = isHyroInstantRules(rules), official = rehearsal?internalDemoTerms(rehearsal):owner.program_terms;
  const phase = personal ? 'PERSONAL' : c.account_type === 'PROP_INSTANT' ? 'INSTANT' : c.account_type === 'PROP_FUNDED' ? 'FUNDED' : phase3 ? rules.program_phase === 'CHALLENGE' ? 'PHASE_1' : 'PHASE_2' : rules?.account_stage;
  const programId = personal ? 'PERSONAL' : hyro ? HYRO_INSTANT_PROGRAM : phase3 ? rules.program_id : rules?.firm_profile;
  const revision = personal ? `capital/${owner.personal_capital?.scope.capitalPolicyVersion ?? 'UNCONFIGURED'}` : hyro ? HYRO_INSTANT_VERSION : phase3 ? rules.profile_version : official?.profileRevision;
  const cycle = x.profitCycle, evaluated = phase === 'PHASE_1' || phase === 'PHASE_2';
  const baselineAt = personal ? owner.personal_capital?.baselineAt : evaluated ? x.tracking.inception_at : cycle?.baseline_observed_at;
  const baseline = personal ? x.ledger?.baselineBalance ?? owner.personal_capital?.baselineCashBalanceAmount : evaluated ? rules?.initial_balance : cycle?.baseline_balance;
  const phaseReceiptId = personal ? owner.personal_capital?.approvalId ?? 'PERSONAL_CAPITAL_SETUP_REQUIRED' : (rehearsal?a.policy_overrides?.internal_demo_phase?.receipt_id:a.policy_overrides?.provider_phase_confirmation?.reference) ?? 'PROVIDER_PHASE_CONFIRMATION_REQUIRED';
  const cycleId = personal ? owner.personal_capital?.baselineId : evaluated ? `${a.id}:${phase}:${baselineAt}` : cycle?.id;
  const phaseScope = { scope: { ...scope }, receiptId: phaseReceiptId, observedAt: c.updated_at };
  const nativeLedger = x.ledger;
  const ledger: AccountObjectiveLedger | null = nativeLedger ? {
    scope: { ...scope }, receiptId: nativeLedger.receiptId, observedAt: c.updated_at, snapshotId: x.snapshotId, phaseReceiptId,
    // Keep the proof's wire format for downstream snapshot equality only
    // when the archive and the wallet observation denote the same instant.
    from: nativeLedger.from, through: sameNativeInstant(nativeLedger.through,c.updated_at)?c.updated_at:nativeLedger.through, complete: true, cashflowsReconciled: true, feesIncluded: true, fundingAndSwapIncluded: true,
    netRealizedTradingProfitAmount: nativeLedger.netRealizedTradingProfitAmount, creditedTradingProfitAmount: nativeLedger.creditedTradingProfitAmount,
    depositsAmount: nativeLedger.depositsAmount, withdrawalsAmount: nativeLedger.withdrawalsAmount, nonTradingAdjustmentsAmount: nativeLedger.nonTradingAdjustmentsAmount,
    qualifyingDayIds: [...nativeLedger.qualifyingDayIds], entryDayIds:[...nativeLedger.entryDayIds],providerDayAtStart: nativeLedger.providerDayAtStart, providerDayAtObservation: nativeLedger.providerDayAtObservation,
    tradingDayBasis: nativeLedger.tradingDayBasis,
  } : null;
  const r = x.phase3?.review ?? x.hyroReview;
  const maximumFloor = r?.maximumFloor ?? r?.internalStaticFloor ?? (personal||rehearsal ? Math.max(c.total_drawdown.initial_balance, c.total_drawdown.high_water_mark) - c.total_drawdown.initial_balance * c.total_drawdown.max_allowed_pct / 100 : number(rules?.initial_balance) * (1 - number(official?.totalLossPct) / 100));
  const dailyFloor = x.exchangePropDay?.dailyFloorAmount ?? r?.dailyFloor ?? r?.internalDailyFloor ?? (personal||rehearsal ? Math.max(c.daily_drawdown.starting_balance, c.daily_drawdown.peak_equity) - c.daily_drawdown.starting_balance * c.daily_drawdown.max_allowed_pct / 100 : c.daily_drawdown.starting_balance - number(rules?.initial_balance) * number(official?.dailyLossPct) / 100);
  const knownDailyAbsent = phase3 && rules.daily_loss_cap_pct === null;
  const policyDailyFloor = Math.max(c.daily_drawdown.starting_balance, personal ? c.daily_drawdown.peak_equity : c.daily_drawdown.starting_balance) - c.total_drawdown.initial_balance * x.policy.max_daily_drawdown_pct / 100;
  const effectiveDailyFloor = knownDailyAbsent ? policyDailyFloor : Math.max(number(dailyFloor), policyDailyFloor);
  const effectiveMaximumFloor = Math.max(number(maximumFloor), (personal||rehearsal ? Math.max(c.total_drawdown.initial_balance, c.total_drawdown.high_water_mark) : c.total_drawdown.initial_balance) - c.total_drawdown.initial_balance * x.policy.max_total_drawdown_pct / 100);
  const risk = c.exposure.total_open_risk_usd;
  const available = Math.max(0, Math.min(c.equity - Math.max(effectiveDailyFloor, effectiveMaximumFloor) - risk, c.equity * x.policy.max_risk_per_trade_pct / 100));
  const reviewAllowed = r ? (r.entryAllowed === true || r.state === 'RESEARCH_ENTRY_CANDIDATE') : true;
  const objective: AccountObjectiveEvidenceInput = {
    scope, policy: owner, context: c, snapshotId: x.snapshotId,
    phase: { ...phaseScope, programId, profileRevision: revision, phase, cycleId, cycleNumber: personal || evaluated ? 1 : number(cycle?.cycle_number), startedAt: baselineAt, initialBalance: personal ? number(baseline) : number(rules?.initial_balance), cycleStartBalance: number(baseline), providerConfirmed: rehearsal?false:phaseConfirmation(a, scope, programId, revision, phase, Date.parse(c.updated_at)),...(rehearsal?{internalDemoConfirmed:internalDemoPhaseConfirmed(a,Date.parse(c.updated_at))}:{}) },
    program: personal ? null : { approvedRules: rules, approvalReceiptId: `${a.id}:${rules?.policy_version}:${rules?.approved_at}`, approvedBy: rules?.approved_by, approvedAt: rules?.approved_at, programTerms: rehearsal?null:owner.program_terms??null },
    ledger,
    risk: { scope: { ...scope }, receiptId: `native-risk:${x.snapshotId}`, observedAt: c.updated_at, snapshotId: x.snapshotId, exposureComplete: x.orderSummary.pendingEntries === 0,
      maximumFloorAmount: effectiveMaximumFloor, dailyFloorAmount: effectiveDailyFloor, dailyFloorNotApplicable: false,
      ...(x.exchangePropDay?{exchangePropDay:structuredClone(x.exchangePropDay)}:{}),
      safetyReserveAmount: r && phase3 ? c.total_drawdown.initial_balance * 0.005 : 0,
      openRiskAmount: risk, pendingRiskAmount: 0, uncertainRiskAmount: 0, maximumPortfolioRiskAmount: c.equity * x.policy.max_portfolio_risk_pct / 100,
      providerRemainingRiskAmount: r?.riskHeadroom ?? (r?.maximumRiskFraction !== undefined ? r.maximumRiskFraction * c.equity : available), approvedRiskPerTradePct: x.policy.max_risk_per_trade_pct,
      availablePositionSlots: Math.max(0, x.policy.max_open_positions_total - c.open_positions.length - x.orderSummary.pendingEntries),
      providerBreach: c.daily_drawdown.is_violated || c.total_drawdown.is_violated || r?.state === 'PROVIDER_BREACH' || r?.state === 'BREACH_OR_FLOOR_LOCK',
      providerEntryAllowed: reviewAllowed && x.orderSummary.pendingEntries === 0, providerReasonCodes: r?.reviewReasons ?? r?.reasons ?? [] },
    reward: r ? { scope: { ...scope }, receiptId: `native-reward:${x.snapshotId}`, observedAt: c.updated_at, snapshotId: x.snapshotId, cycleId, programId,
      numericConditionsMet: r.providerRewardConditionsMet ?? r.providerNumericConditionsMet ?? false, providerConfirmed: r.providerRewardConfirmed === true, reasonCodes: r.reviewReasons ?? r.reasons ?? [] } : null,
  };
  const reasons: string[] = [];
  let personalCapital: PersonalCapitalInput | null = null;
  const approval = owner.personal_capital;
  if (personal) {
    if (!approval || !ledger || !finite(x.balanceCreditAmount) || x.balanceCreditAmount < 0 || !finite(x.equityCreditAmount) || x.equityCreditAmount < 0 || !finite(x.accountToUsdRate) || x.accountToUsdRate <= 0 || !text(x.conversionEvidenceId)) reasons.push('AI_PERSONAL_COMPLETE_CAPITAL_BASELINE_CREDIT_AND_LEDGER_REQUIRED');
    else {
      const cs = approval.scope;
      personalCapital = { scope: { ...cs }, approval, snapshot: { scope: { ...cs }, snapshotId: x.snapshotId, observedAt: c.updated_at, balance: c.balance, equity: c.equity,
        balanceCreditAmount: x.balanceCreditAmount, equityCreditAmount: x.equityCreditAmount, freeMargin: c.free_margin, usedMargin: c.used_margin,
        reservedMarginAmount: 0, openRiskAmount: risk, pendingRiskAmount: 0, uncertainRiskAmount: 0, dailyLossUsedAmount: c.daily_drawdown.current_drawdown_amount,
        grossNotionalAmount: c.exposure.total_notional_usd, reservedNotionalAmount: 0, activeOrReservedPositionCount: c.open_positions.length,
        supportedMaximumPositions: x.policy.max_open_positions_total, exposureComplete: x.orderSummary.pendingEntries === 0, accountLeverage: c.leverage,
        accountToUsdRate: x.accountToUsdRate, conversionEvidenceId: x.conversionEvidenceId },
        settledProfit: { scope: { ...cs }, receiptId: ledger.receiptId, baselineId: approval.baselineId, baselineAt: approval.baselineAt, through: ledger.through,
          complete: true, cashflowsReconciled: true, feesIncluded: true, fundingAndSwapIncluded: true, netTradingPnlAmount: ledger.netRealizedTradingProfitAmount,
          depositsAmount: ledger.depositsAmount, withdrawalsAmount: ledger.withdrawalsAmount,
          nonTradingAdjustmentsAmount: ledger.nonTradingAdjustmentsAmount - (x.balanceCreditAmount - (nativeLedger!.baselineBalance - approval.baselineCashBalanceAmount)) } };
    }
  }
  if (!x.cost) reasons.push('AI_NATIVE_COST_EVIDENCE_REQUIRED');
  if (!x.quote) reasons.push('AI_NATIVE_QUOTE_EVIDENCE_REQUIRED');
  if (c.provider.startsWith('MT5') && !x.management) reasons.push('AI_NATIVE_MANAGEMENT_VERSION_REQUIRED');
  const checked = deriveAccountObjectiveEvidence(objective, c.updated_at);
  if (checked.state !== 'VERIFIED') reasons.push(...checked.reasonCodes);
  return { schema: 'ai-native-account-evidence/v1', objective, personalCapital, cost: x.cost, quote: x.quote, management: x.management, orderSummary: x.orderSummary,
    pendingEntryOrders: (x.orderSummary as any).pendingEntryOrders ?? x.orderSummary.pendingEntries,
    unrecognizedOrders: (x.orderSummary as any).unrecognizedOrders ?? 0, unavailableReasons: [...new Set(reasons)] };
}

export function deriveAiAccountObjectiveEvidence(input: AccountObjectiveEvidenceInput, now: string) {
  return deriveAccountObjectiveEvidence(input, now);
}
