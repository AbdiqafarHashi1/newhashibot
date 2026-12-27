import {operatingChoice} from './operating-choice.ts';
import {isSignalTradFi} from './demo-tradfi.ts';
import {assertAiDemoSamplingScope,type AiDemoSignalMirrorScope} from './ai-demo-signal-mirror.ts';
import {INTERNAL_DEMO_PROP_SOURCE} from './internal-demo-prop.ts';
import { aiManagementForOpportunity, aiTime, validateAiOpportunityPlan, verifyAiOpportunityPlanHash, type AiExecutionManagement, type AiOpportunityPlan } from './ai-opportunity-contract.ts';
import type { AiExecutionAccountPolicy } from './ai-execution-account-policy.ts';
import type { PersonalCapitalEnvelope } from './personal-capital-envelope.ts';
import {aiRequiredPositionSlots} from './ai-execution-capacity.ts';
import { sameAccountObjectiveScope, type AccountObjectiveEvidenceResult, type AccountObjectiveScope, type VerifiedAccountObjectiveEvidence } from './account-objective-evidence.ts';
import {AI_PROFILE_ENTRY_QUALITY} from './ai-consumer-profiles.ts';

export type AccountObjectiveDecision = 'TAKE' | 'REDUCE' | 'WAIT' | 'SKIP' | 'PAUSE';
export interface AccountDayCompletionIntent {providerDay:string;phase:'PHASE_1'|'PHASE_2';maximumRiskAmount:number}
/** Numeric provider evidence, scoped by a trusted loader. No free-text field is an instruction. */
export interface AccountObjectiveCandidate {
  demoSignalSampling?: AiDemoSignalMirrorScope;
  signalId: string;
  plan: AiOpportunityPlan;
  lifecycleState: 'WATCH' | 'ARMED' | 'ACTIVE' | 'INVALIDATED' | 'EXPIRED' | 'CLOSED' | 'DATA_GAP';
  scope: AccountObjectiveScope;
  accountSnapshotId: string;
  providerEvidenceId: string;
  costEvidenceId: string;
  observedAt: string;
  /** Exact asset/source/provider intersection already checked by the asset adapter. */
  assetEligible: boolean;
  assetReasonCodes: readonly string[];
  /** Fresh admission checks before objective ranking, including capacity and consumer suitability. */
  preflight: {eligible: boolean; reasonCodes: readonly string[]};
  /** Latest admissible source-domain entry; provider-domain mapping remains a separate gate. */
  entryPrice: number;
  /** Includes all evidenced entry/exit fees, spread and slippage reserve. */
  proposedRiskAmount: number;
  minimumRiskAmount: number;
  /** Fraction of proposed all-in risk consumed by evidenced costs, never a guessed fee. */
  costRiskFraction: number;
  correlatedOpenRiskAmount: number;
  correlatedRiskLimitAmount: number;
  personalCapital?: PersonalCapitalEnvelope | null;
}
export interface AccountObjectivePlan {
  schema: 'account-objective-plan/v1';
  executionAuthorized: false;
  existingManagementAffected: false;
  accountId: string;
  customerId: string;
  signalId: string;
  opportunityId: string;
  planHash: string;
  decision: AccountObjectiveDecision;
  reasonCodes: readonly string[];
  objective: AiExecutionAccountPolicy['objective'];
  market: 'crypto' | 'forex';
  accountMode: AccountObjectiveScope['accountMode'];
  accountPolicyVersion: string;
  aiSourceVersion: number;
  sourcePolicyVersion: number;
  accountCurrency: string;
  programId: string | null;
  profileRevision: string | null;
  phase: VerifiedAccountObjectiveEvidence['phase'] | null;
  cycleId: string | null;
  cycleNumber: number | null;
  /** Evaluation target completion, not return, win probability, or a promise. */
  targetProgressPct: number | null;
  /** Evaluation or selected percentage harvest amount; null for provider-minimum mode. */
  remainingTargetAmount: number | null;
  harvestProgressPct: number | null;
  qualifyingTradingDays: number | null;
  minimumTradingDays: number | null;
  providerRewardConditionsMet: boolean | null;
  providerRewardConfirmed: boolean | null;
  riskHeadroomAmount: number | null;
  authorizedRiskAmount: number;
  authorizedRiskPct: number;
  rank: number | null;
  rankedOpportunityIds: readonly string[];
  plannedNetRewardToRisk: number | null;
  management: AiExecutionManagement | null;
  evidence: { snapshotId: string; ledgerReceiptId: string | null; riskReceiptId: string; providerEvidenceId: string; costEvidenceId: string } | null;
  observedAt: string;
  expiresAt: string;
  /** Requires a separate atomic one-new-entry/provider-day reservation before dispatch. */
  dayCompletion?: AccountDayCompletionIntent;
}
export interface AccountObjectivePlannerInput {
  scope: AccountObjectiveScope;
  policy: AiExecutionAccountPolicy;
  evidence: AccountObjectiveEvidenceResult;
  candidates: readonly AccountObjectiveCandidate[];
  now: string;
}
export interface AccountObjectiveBatch {
  schema: 'account-objective-batch/v1';
  executionAuthorized: false;
  existingManagementAffected: false;
  selectedOpportunityId: string | null;
  rankedOpportunityIds: readonly string[];
  accountDecision: AccountObjectiveDecision;
  reasonCodes: readonly string[];
  decisions: readonly AccountObjectivePlan[];
}
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e12;
const positive = (v: unknown): v is number => finite(v) && v > 0;
const nonnegative = (v: unknown): v is number => finite(v) && v >= 0;
const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= 500;
const fresh = (v: unknown, now: number, limit = 30_000): boolean => Number.isFinite(aiTime(v)) && aiTime(v) <= now && now - aiTime(v) <= limit;

function accountState(x: AccountObjectivePlannerInput, now: number): { decision: AccountObjectiveDecision | null; reasons: readonly string[]; remaining: number | null; evaluationProgress: number | null; harvestProgress: number | null;dayCompletion:AccountDayCompletionIntent|null } {
  const state = (decision: AccountObjectiveDecision | null, reasons: readonly string[], remaining: number | null = null, evaluationProgress: number | null = null, harvestProgress: number | null = null,dayCompletion:AccountDayCompletionIntent|null=null) => ({ decision, reasons, remaining, evaluationProgress, harvestProgress,dayCompletion });
  const p = x.policy;
  if (!p || p.schema !== 'ai-execution-account/v1' || p.source !== 'AI_ONLY' || p.version !== x.scope.aiSourceVersion || p.market !== x.scope.market ||
    p.objective !== (x.scope.accountMode === 'PERSONAL' ? 'PERSONAL_GROWTH' : x.scope.accountMode === 'PROP_INSTANT' ? 'PROP_INSTANT' : 'PROP_TWO_STEP') ||
    !['PERCENT_TARGET', 'PROVIDER_MINIMUM'].includes(p.harvest_mode) || ![2, 3, 4, 5].includes(p.harvest_target_pct)) return state('WAIT', ['AI_ACCOUNT_POLICY_REQUIRED']);
  if (p.enabled !== true) return state('PAUSE', ['AI_ACCOUNT_NEW_ENTRIES_DISABLED']);
  if (!Number.isFinite(now) || x.evidence?.state !== 'VERIFIED') return state('WAIT', x.evidence?.reasonCodes?.length ? x.evidence.reasonCodes : ['ACCOUNT_OBJECTIVE_EVIDENCE_REQUIRED']);
  const e = x.evidence.evidence;
  if (e.schema !== 'verified-account-objective/v1' || !sameAccountObjectiveScope(e.scope, x.scope) || !fresh(e.observedAt, now, 60_000) || aiTime(e.expiresAt) <= now ||
    !positive(e.equity) || !nonnegative(e.riskHeadroomAmount) || !positive(e.approvedRiskPerTradePct)) return state('WAIT', ['ACCOUNT_OBJECTIVE_CURRENT_EVIDENCE_REQUIRED']);
  if (e.providerBreach) return state('PAUSE', ['ACCOUNT_OBJECTIVE_PROVIDER_FLOOR_OR_BREACH']);
  let remaining: number | null = null, evaluationProgress: number | null = null, harvestProgress: number | null = null,dayCompletion:AccountDayCompletionIntent|null=null;
  if (e.phase === 'PHASE_1' || e.phase === 'PHASE_2') {
    if (!positive(e.evaluationTargetAmount) || !finite(e.creditedTradingProfitAmount) || e.qualifyingTradingDays === null) return state('WAIT', ['ACCOUNT_OBJECTIVE_EVALUATION_TARGET_REQUIRED']);
    remaining = Math.max(0, e.evaluationTargetAmount - e.creditedTradingProfitAmount);
    evaluationProgress = 100 * e.creditedTradingProfitAmount / e.evaluationTargetAmount;
    if (remaining === 0) {
      if(e.qualifyingTradingDays>=e.minimumTradingDays)return state('WAIT',[e.sourceReference===INTERNAL_DEMO_PROP_SOURCE?'INTERNAL_DEMO_STAGE_COMPLETE_STOP_NEW_ENTRIES':'TARGET_REACHED_PROVIDER_PHASE_CONFIRMATION_REQUIRED'],remaining,evaluationProgress);
      if(p.day_completion_enabled!==true)return state('WAIT',['TARGET_REACHED_MINIMUM_DAYS_PENDING'],remaining,evaluationProgress);
      if(!e.currentProviderDay||!Array.isArray(e.entryDayIds)||!Array.isArray(e.qualifyingDayIds))return state('WAIT',['ACCOUNT_OBJECTIVE_CURRENT_PROVIDER_DAY_REQUIRED'],remaining,evaluationProgress);
      if(e.entryDayIds.includes(e.currentProviderDay)||e.qualifyingDayIds.includes(e.currentProviderDay))return state('WAIT',['ACCOUNT_OBJECTIVE_DAY_COMPLETION_ALREADY_ATTEMPTED'],remaining,evaluationProgress);
      const cushion=e.creditedTradingProfitAmount-e.evaluationTargetAmount;
      if(cushion<=0)return state('WAIT',['TARGET_REACHED_NO_DAY_COMPLETION_CUSHION'],remaining,evaluationProgress);
      dayCompletion={providerDay:e.currentProviderDay,phase:e.phase,maximumRiskAmount:cushion/2};
    }
  } else if (e.phase === 'FUNDED' || e.phase === 'INSTANT') {
    if (!finite(e.creditedTradingProfitAmount) || !positive(e.cycleStartBalance)) return state('WAIT', ['ACCOUNT_OBJECTIVE_CYCLE_LEDGER_REQUIRED']);
    if (p.harvest_mode === 'PROVIDER_MINIMUM') {
      if (e.providerRewardConditionsMet === null) return state('WAIT', ['ACCOUNT_OBJECTIVE_PROVIDER_MINIMUM_REVIEW_REQUIRED']);
      if (e.providerRewardConditionsMet) return state('PAUSE', ['PROVIDER_MINIMUM_REACHED_STOP_NEW_ENTRIES']);
    } else {
      const target = e.cycleStartBalance * p.harvest_target_pct / 100;
      remaining = Math.max(0, target - e.creditedTradingProfitAmount);
      harvestProgress = 100 * e.creditedTradingProfitAmount / target;
      if (remaining === 0) return state('PAUSE', ['HARVEST_TARGET_REACHED_STOP_NEW_ENTRIES'], remaining, null, harvestProgress);
    }
  }
  if (!e.providerEntryAllowed) return state('WAIT', e.providerReasonCodes.length ? e.providerReasonCodes : ['ACCOUNT_OBJECTIVE_PROVIDER_REVIEW_HOLD'], remaining, evaluationProgress, harvestProgress);
  if (e.availablePositionSlots <= 0) return state('WAIT', ['ACCOUNT_OBJECTIVE_POSITION_CAPACITY_REACHED'], remaining, evaluationProgress, harvestProgress);
  if (e.riskHeadroomAmount <= 0) return state('PAUSE', ['ACCOUNT_OBJECTIVE_RISK_HEADROOM_EXHAUSTED'], remaining, evaluationProgress, harvestProgress);
  return state(null, dayCompletion?['ACCOUNT_OBJECTIVE_BOUNDED_DAY_COMPLETION']:[], remaining, evaluationProgress, harvestProgress,dayCompletion);
}

/** One admission proposal per observed account snapshot; reserve/reload before choosing another. */
export async function planAccountObjective(x: AccountObjectivePlannerInput): Promise<AccountObjectiveBatch> {
  const now = aiTime(x.now), state = accountState(x, now), e = x.evidence?.state === 'VERIFIED' ? x.evidence.evidence : null;
  const candidates = Array.isArray(x.candidates) ? x.candidates.slice(0, 64) : [];
  const counts = new Map<string, number>();
  for (const c of candidates) if (text(c?.plan?.id)) counts.set(c.plan.id, (counts.get(c.plan.id) ?? 0) + 1);
  const rows: { receipt: AccountObjectivePlan; score: number; risk: number; generation?:string; sourceRank?:number }[] = [];
  for (const c of candidates) {
    let management: AiExecutionManagement | null = null, validPlan = false;
    try { validateAiOpportunityPlan(c.plan); validPlan = await verifyAiOpportunityPlanHash(c.plan); if (validPlan) management = aiManagementForOpportunity(c.plan); } catch { /* malformed source is held */ }
    const p = c?.plan;
    const receipt: AccountObjectivePlan = {
      schema: 'account-objective-plan/v1', executionAuthorized: false, existingManagementAffected: false,
      accountId: x.scope.accountId, customerId: x.scope.customerId, signalId: text(c?.signalId) ? c.signalId : '', opportunityId: text(p?.id) ? p.id : '', planHash: text(p?.provenance?.planHash) ? p.provenance.planHash : '',
      decision: state.decision ?? 'WAIT', reasonCodes: state.reasons, objective: x.policy?.objective, market: x.scope.market, accountMode: x.scope.accountMode,
      accountPolicyVersion: x.scope.accountPolicyVersion, aiSourceVersion: x.scope.aiSourceVersion, sourcePolicyVersion: p?.policyVersion ?? 0,
      accountCurrency: x.scope.accountCurrency, programId: e?.programId ?? null, profileRevision: e?.profileRevision ?? null, phase: e?.phase ?? null, cycleId: e?.cycleId ?? null, cycleNumber: e?.cycleNumber ?? null,
      targetProgressPct: state.evaluationProgress, remainingTargetAmount: state.remaining, harvestProgressPct: state.harvestProgress,
      qualifyingTradingDays: e?.qualifyingTradingDays ?? null, minimumTradingDays: e?.minimumTradingDays ?? null, providerRewardConditionsMet: e?.providerRewardConditionsMet ?? null, providerRewardConfirmed: e?.providerRewardConfirmed ?? null,
      riskHeadroomAmount: e?.riskHeadroomAmount ?? null, authorizedRiskAmount: 0, authorizedRiskPct: 0, rank: null, rankedOpportunityIds: [], plannedNetRewardToRisk: null,
      management, evidence: null, observedAt: x.now, expiresAt: Number.isFinite(now) ? new Date(Math.min(now + 30_000, e ? aiTime(e.expiresAt) : now + 30_000, validPlan ? aiTime(p.expiresAt) : now + 30_000)).toISOString() : x.now,
    };
    const row = { receipt, score: -Infinity, risk: 0, generation:p?.provenance?.generationId, sourceRank:p?.decision?.rank }; rows.push(row);
    const hold = (decision: AccountObjectiveDecision, reasons: readonly string[]) => { receipt.decision = decision; receipt.reasonCodes = reasons; };
    if (state.decision) continue;
    if (!validPlan || !p || !management) { hold('WAIT', ['ACCOUNT_OBJECTIVE_IMMUTABLE_SOURCE_REQUIRED']); continue; }
    const requiredPositions = aiRequiredPositionSlots(x.scope.provider, management);
    if (e!.availablePositionSlots < requiredPositions) { hold('WAIT', ['ACCOUNT_OBJECTIVE_PHYSICAL_POSITION_CAPACITY_REACHED']); continue; }
    if (x.candidates.length > 64) { hold('WAIT', ['ACCOUNT_OBJECTIVE_CANDIDATE_BOUND_EXCEEDED']); continue; }
    if ((counts.get(p.id) ?? 0) !== 1) { hold('WAIT', ['ACCOUNT_OBJECTIVE_DUPLICATE_CANDIDATE']); continue; }
    if (c.lifecycleState !== 'ACTIVE') { hold(['INVALIDATED', 'EXPIRED', 'CLOSED'].includes(c.lifecycleState) ? 'SKIP' : 'WAIT', ['ACCOUNT_OBJECTIVE_ACTIVE_SOURCE_REQUIRED']); continue; }
    if (aiTime(p.expiresAt) <= now || aiTime(p.provenance.generatedAt) > now) { hold('SKIP', ['ACCOUNT_OBJECTIVE_SOURCE_EXPIRED']); continue; }
    if (p.decision && aiTime(p.decision.rankExpiresAt)<=now) { hold('SKIP',['AI_COMPARISON_EXPIRED']);continue; }
    // A Bybit Personal buyer has one chosen market. Only an authenticated
    // mirror may sample a different one on the very same connection.
    let ownerCopy=false;
    if(c.demoSignalSampling){
      try{
        assertAiDemoSamplingScope(c.demoSignalSampling,x.scope);
        ownerCopy=c.demoSignalSampling.providerAccountIdentity===x.scope.providerAccountIdentity&&
          c.demoSignalSampling.aiSourceVersion===x.scope.aiSourceVersion&&aiTime(c.demoSignalSampling.approvedAt)<=now;
      }catch{ /* invalid grants never extend scope */ }
    }
    const personalBybit=ownerCopy&&x.scope.accountMode==='PERSONAL'&&x.scope.provider==='BYBIT'&&p.source.source==='BYBIT_LINEAR_KLINES';
    const sandboxTradFi=ownerCopy&&x.scope.provider==='BINANCE'&&x.scope.environment==='TESTNET'&&isSignalTradFi(p);
    if ((!personalBybit && !sandboxTradFi && p.market !== x.scope.market) || !sameAccountObjectiveScope(c.scope, x.scope) || c.accountSnapshotId !== e!.snapshotId ||
      !text(c.signalId) || !text(c.providerEvidenceId) || !text(c.costEvidenceId) || !fresh(c.observedAt, now)) { hold('WAIT', ['ACCOUNT_OBJECTIVE_SCOPED_PROVIDER_COST_EVIDENCE_REQUIRED']); continue; }
    if (c.assetEligible !== true) { hold('SKIP', c.assetReasonCodes?.length ? c.assetReasonCodes : ['ACCOUNT_OBJECTIVE_ASSET_NOT_ELIGIBLE']); continue; }
    // Keep every candidate review, including account-wide PAUSE/target latches above.
    // A candidate blocked by capacity or consumer policy must not occupy rank one
    // and prevent an admissible alternative from reaching final authorization.
    if (!c.preflight || typeof c.preflight.eligible !== 'boolean' || !Array.isArray(c.preflight.reasonCodes) ||
      c.preflight.reasonCodes.some((reason:unknown) => !text(reason)) || c.preflight.eligible !== (c.preflight.reasonCodes.length === 0)) {
      hold('WAIT', ['ACCOUNT_OBJECTIVE_PREFLIGHT_REQUIRED']); continue;
    }
    if (!c.preflight.eligible) { hold('WAIT', [...c.preflight.reasonCodes]); continue; }
    if (![c.entryPrice, c.proposedRiskAmount, c.minimumRiskAmount, c.correlatedRiskLimitAmount].every(positive) || !nonnegative(c.correlatedOpenRiskAmount) ||
      !nonnegative(c.costRiskFraction) || c.costRiskFraction >= 1 || c.minimumRiskAmount > c.proposedRiskAmount) { hold('WAIT', ['ACCOUNT_OBJECTIVE_COST_AND_EXPOSURE_EVIDENCE_REQUIRED']); continue; }
    const direction = p.side === 'buy' ? 1 : -1, initialRisk = Math.abs(p.confirmation.price - p.stop), entryRisk = direction * (c.entryPrice - p.stop);
    const tp1Gain = direction * (p.tp1 - c.entryPrice), tp2Gain = direction * (p.tp2 - c.entryPrice);
    if (entryRisk <= 0 || tp1Gain <= 0 || tp2Gain <= 0 || direction * (c.entryPrice - p.confirmation.price) > initialRisk * p.entry.maxChaseR) { hold('SKIP', ['ACCOUNT_OBJECTIVE_ORIGINAL_GEOMETRY_NO_LONGER_ADMISSIBLE']); continue; }
    const fraction = management.tp1Fraction, grossR = (fraction * tp1Gain + (1 - fraction) * tp2Gain) / entryRisk;
    const netR = grossR * (1 - c.costRiskFraction) - c.costRiskFraction;
    if (!positive(netR)) { hold('SKIP', ['ACCOUNT_OBJECTIVE_COSTS_CONSUME_PLANNED_REWARD']); continue; }
    if (netR < AI_PROFILE_ENTRY_QUALITY.minimumNetRewardR) { hold('SKIP', ['AI_STANDARD_PROFILE_NET_REWARD_TOO_SMALL']); continue; }
    let available = Math.min(c.proposedRiskAmount, e!.equity * e!.approvedRiskPerTradePct / 100, e!.riskHeadroomAmount,
      Math.max(0, c.correlatedRiskLimitAmount - c.correlatedOpenRiskAmount));
    if(state.dayCompletion)available=Math.min(available,state.dayCompletion.maximumRiskAmount);
    else if (state.remaining !== null) available = Math.min(available, state.remaining / netR);
    if (x.scope.accountMode === 'PERSONAL') {
      const capital = c.personalCapital, cs = capital?.scope, b = capital?.budget, proposed = capital?.candidate;
      if (!capital || capital.schema !== 'personal-capital-envelope/v1' || capital.executionAuthority !== false || !cs || !b || !fresh(capital.evaluatedAt, now, 60_000) ||
        cs.accountId !== x.scope.accountId || cs.customerId !== x.scope.customerId || cs.provider !== x.scope.provider || cs.environment !== x.scope.environment ||
        cs.accountCurrency !== x.scope.accountCurrency || cs.accountPolicyVersion !== x.scope.accountPolicyVersion || b.snapshotId !== e!.snapshotId ||
        (proposed && (proposed.opportunityId !== p.id || proposed.planHash !== p.provenance.planHash || Math.abs(proposed.proposedRiskAmountIncludingCosts - c.proposedRiskAmount) > 1e-8 ||
        Math.abs(proposed.minimumAllInLossAmount - c.minimumRiskAmount) > 1e-8))) { hold('WAIT', ['ACCOUNT_OBJECTIVE_PERSONAL_CAPITAL_ENVELOPE_REQUIRED']); continue; }
      if (!['PROPOSED', 'REDUCE_REQUIRED'].includes(capital.status)) { hold(capital.status === 'PAUSE' ? 'PAUSE' : capital.status === 'SKIP' ? 'SKIP' : 'WAIT', capital.reasonCodes); continue; }
      if (b.availablePositionSlots < requiredPositions) { hold('WAIT', ['ACCOUNT_OBJECTIVE_PHYSICAL_POSITION_CAPACITY_REACHED']); continue; }
      available = Math.min(available, b.newEntryRiskAmount);
    }
    if (!positive(available) || available + 1e-10 < c.minimumRiskAmount) { hold('SKIP', ['ACCOUNT_OBJECTIVE_PROVIDER_MINIMUM_EXCEEDS_AVAILABLE_RISK']); continue; }
    if(state.dayCompletion&&e!.tradingDayBasis==='PROFITABLE_DAY'&&(!positive(e!.profitableDayMinimumPct)||available*netR<e!.initialBalance*e!.profitableDayMinimumPct/100)){
      hold('SKIP',['ACCOUNT_OBJECTIVE_PLAN_CANNOT_REACH_REQUIRED_PROFITABLE_DAY']);continue;
    }
    receipt.plannedNetRewardToRisk = netR;
    receipt.evidence = { snapshotId: e!.snapshotId, ledgerReceiptId: e!.ledgerReceiptId, riskReceiptId: e!.riskReceiptId, providerEvidenceId: c.providerEvidenceId, costEvidenceId: c.costEvidenceId };
    row.risk = available;
    // This is a transparent deterministic comparison of plan geometry and current
    // cost/exposure. It is not a win probability, model confidence or expected P&L.
    const concentration = c.correlatedOpenRiskAmount / c.correlatedRiskLimitAmount;
    row.score = ownerCopy?netR / (1 + concentration + c.costRiskFraction):
      operatingChoice(x.scope.accountMode==='PERSONAL'?'PERSONAL':'PROP',p.track,netR,c.costRiskFraction,concentration);
    receipt.decision = available + 1e-10 < c.proposedRiskAmount ? 'REDUCE' : 'TAKE';
    receipt.reasonCodes = [receipt.decision === 'REDUCE' ? 'ACCOUNT_OBJECTIVE_RISK_REDUCED_TO_CURRENT_LIMIT' : 'ACCOUNT_OBJECTIVE_PLAN_FITS_CURRENT_LIMITS'];
  }
  // Ranks are ordinal within one request. Compare the best eligible member
  // of each batch on current account geometry and costs, then merge the queues.
  const eligible=rows.filter(r=>Number.isFinite(r.score));
  const ranked:typeof rows=[];
  const compare=(a:typeof rows[number],b:typeof rows[number])=>b.score-a.score||a.receipt.opportunityId.localeCompare(b.receipt.opportunityId);
  while(eligible.length){
    const heads=eligible.filter(a=>!eligible.some(b=>a.generation===b.generation&&a.sourceRank&&b.sourceRank&&b.sourceRank<a.sourceRank));
    const best=heads.sort(compare)[0];ranked.push(best);eligible.splice(eligible.indexOf(best),1);
  }
  const rankedIds = ranked.map(r => r.receipt.opportunityId);
  ranked.forEach((r, index) => {
    r.receipt.rank = index + 1;
    if (index === 0) { r.receipt.authorizedRiskAmount = r.risk; r.receipt.authorizedRiskPct = 100 * r.risk / e!.equity;if(state.dayCompletion)r.receipt.dayCompletion={...state.dayCompletion,maximumRiskAmount:r.risk}; }
    else { r.receipt.decision = 'WAIT'; r.receipt.reasonCodes = ['ACCOUNT_OBJECTIVE_HIGHER_RANKED_OPPORTUNITY']; }
  });
  for (const r of rows) r.receipt.rankedOpportunityIds = [...rankedIds];
  return { schema: 'account-objective-batch/v1', executionAuthorized: false, existingManagementAffected: false,
    selectedOpportunityId: rankedIds[0] ?? null, rankedOpportunityIds: rankedIds,
    accountDecision: state.decision ?? ranked[0]?.receipt.decision ?? 'WAIT', reasonCodes: state.reasons.length ? state.reasons : ranked[0]?.receipt.reasonCodes ?? ['ACCOUNT_OBJECTIVE_NO_ADMISSIBLE_OPPORTUNITY'],
    decisions: rows.map(r => r.receipt) };
}
export async function decideAccountObjective(input: Omit<AccountObjectivePlannerInput, 'candidates'> & { candidate: AccountObjectiveCandidate }): Promise<AccountObjectivePlan> {
  const result = await planAccountObjective({ ...input, candidates: [input.candidate] });
  return result.decisions[0];
}
