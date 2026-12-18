import { canonicalAiValue } from './ai-opportunity-contract.ts';
import { consecutiveMarketBars } from './conditional-market.ts';
import { WIDTH, type Bar } from './vip-engine/types.ts';
import { admitStrategyCandidate, validateStrategyCandidate, type StrategyAdmission, type StrategyCandidate } from './strategy-gpt-candidates.ts';

export interface StrategyComparisonOutcome {
  schema: 'strategy-comparison-outcome/v1';
  basis: 'REFERENCE_BARS_NOT_PROVIDER_FILLS';
  candidateKey: string;
  observationId: string;
  state: 'PENDING' | 'TP' | 'SL' | 'TIME' | 'CENSORED';
  final: boolean;
  entryAt: number | null;
  exitAt: number | null;
  entryPrice: number | null;
  exitPrice: number | null;
  grossR: number | null;
  netR: number | null;
  modeledCostPerUnit: number | null;
  grossRiskPerUnit: number | null;
  netRiskPerUnit: number | null;
  grossReturnPerUnit: number | null;
  netReturnPerUnit: number | null;
  reason: string;
  lastObservedAt: number;
  evaluatedAt: number;
  expectedExitAt: number;
  barsObserved: number;
  partialEntryBarCloseOnly: boolean;
  ambiguousStopFirst: boolean;
  binding: Readonly<{
    strategyId: string;
    version: string;
    side: 'buy' | 'sell';
    sourceSymbol: string;
    timeframe: string;
    source: StrategyCandidate['source'];
    stop: number;
    target: number;
    entryAt: number | null;
    entryPrice: number | null;
    modeledCostPerUnit: number | null;
    costEvidenceId: string | null;
  }>;
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const positive = (value: unknown): value is number => finite(value) && value > 0;
const object = (value: unknown): value is Record<string, any> => !!value && typeof value === 'object' && !Array.isArray(value);
const equal = (a: unknown, b: unknown) => canonicalAiValue(a) === canonicalAiValue(b);

/** One observed outcome is shared by the frozen rules-only baseline and GPT
 * selection labels. This observer never creates an order, signal or paid call.
 * Costs are the exact entry-time reserve, not hindsight-adjusted costs. */
export function observeStrategyComparison(candidate: StrategyCandidate, admission: StrategyAdmission,
  bars: readonly Bar[], now: number, prior?: unknown): StrategyComparisonOutcome {
  const width = WIDTH[candidate.timeframe], direction = candidate.side === 'buy' ? 1 : -1;
  const entryAt = admission.evidence?.quote.observedAt ?? null;
  const entryPrice = admission.entryPrice;
  const cost = admission.modeledCostPerUnit;
  const risk = positive(entryPrice) ? direction * (entryPrice - candidate.stop) : null;
  const expectedExitAt = candidate.confirmedAt + candidate.maxHoldBars * width;
  const binding = { strategyId: candidate.strategyId, version: candidate.version, side: candidate.side,
    sourceSymbol: candidate.sourceSymbol, timeframe: candidate.timeframe, source: { ...candidate.source },
    stop: candidate.stop, target: candidate.tp1, entryAt, entryPrice, modeledCostPerUnit: cost,
    costEvidenceId: admission.costEvidenceId };
  let out: StrategyComparisonOutcome = { schema: 'strategy-comparison-outcome/v1', basis: 'REFERENCE_BARS_NOT_PROVIDER_FILLS',
    candidateKey: candidate.id, observationId: candidate.observationId, state: 'PENDING', final: false,
    entryAt, exitAt: null, entryPrice, exitPrice: null, grossR: null, netR: null, modeledCostPerUnit: cost,
    grossRiskPerUnit: risk, netRiskPerUnit: positive(risk) && finite(cost) ? risk + cost : null,
    grossReturnPerUnit: null, netReturnPerUnit: null, reason: 'STRATEGY_COMPARISON_AWAITING_CLOSED_BARS',
    lastObservedAt: candidate.confirmedAt, evaluatedAt: now, expectedExitAt, barsObserved: 0,
    partialEntryBarCloseOnly: false, ambiguousStopFirst: false, binding };
  const censor = (reason: string, final = false): StrategyComparisonOutcome => ({ ...out, state: 'CENSORED', final,
    reason, exitAt: null, exitPrice: null, grossR: null, netR: null, grossReturnPerUnit: null, netReturnPerUnit: null });
  try {
    validateStrategyCandidate(candidate);
    if (!admission.eligible || !admission.evidence || !positive(entryAt) || !positive(entryPrice) || !positive(risk) ||
      !finite(cost) || cost < 0 || admission.evidence.candidateId !== candidate.id ||
      admission.evidence.observationId !== candidate.observationId || !equal(admission.evidence.source, candidate.source))
      return censor('STRATEGY_COMPARISON_ELIGIBLE_FROZEN_ADMISSION_REQUIRED', true);
    const replayed = admitStrategyCandidate(candidate, admission.evidence.quote, admission.evidence.policy, admission.evidence.evaluatedAt);
    if (!equal(replayed, admission)) return censor('STRATEGY_COMPARISON_ADMISSION_CHANGED', true);
    if (!finite(now) || now < admission.evidence.evaluatedAt) return censor('STRATEGY_COMPARISON_CLOCK_INVALID');
    if (prior !== undefined && prior !== null && !(object(prior) && prior.state === 'PENDING' && prior.final === false &&
      Object.keys(prior).every(k => ['state', 'final', 'basis'].includes(k)))) {
      if (!object(prior) || prior.schema !== out.schema || prior.basis !== out.basis || prior.candidateKey !== candidate.id ||
        prior.observationId !== candidate.observationId || !equal(prior.binding, binding) ||
        !Number.isSafeInteger(prior.lastObservedAt) || prior.lastObservedAt % width !== 0 || prior.lastObservedAt < candidate.confirmedAt || prior.lastObservedAt > now ||
        !Number.isSafeInteger(prior.barsObserved) || prior.barsObserved < 0 || !finite(prior.evaluatedAt) || prior.evaluatedAt > now ||
        prior.expectedExitAt !== expectedExitAt || prior.entryAt !== entryAt || prior.entryPrice !== entryPrice ||
        prior.modeledCostPerUnit !== cost || prior.grossRiskPerUnit !== risk || prior.netRiskPerUnit !== risk + cost ||
        !['PENDING', 'TP', 'SL', 'TIME', 'CENSORED'].includes(prior.state) || typeof prior.final !== 'boolean' ||
        prior.evaluatedAt < prior.lastObservedAt || prior.final && prior.state === 'PENDING' ||
        !prior.final && ['TP', 'SL', 'TIME'].includes(prior.state) ||
        typeof prior.partialEntryBarCloseOnly !== 'boolean' || typeof prior.ambiguousStopFirst !== 'boolean')
        return censor('STRATEGY_COMPARISON_PRIOR_BINDING_INVALID', true);
      if (['TP', 'SL', 'TIME'].includes(prior.state)) {
        if (!positive(prior.exitAt) || prior.exitAt !== prior.lastObservedAt || prior.exitAt <= entryAt || !positive(prior.exitPrice) ||
          prior.grossReturnPerUnit !== direction * (prior.exitPrice - entryPrice) || prior.netReturnPerUnit !== prior.grossReturnPerUnit - cost ||
          prior.grossR !== prior.grossReturnPerUnit / risk || prior.netR !== prior.netReturnPerUnit / (risk + cost) ||
          prior.state === 'TP' && prior.exitPrice !== candidate.tp1 || prior.state === 'SL' && direction * (prior.exitPrice - candidate.stop) > 0 ||
          prior.state === 'TIME' && prior.exitAt < expectedExitAt) return censor('STRATEGY_COMPARISON_PRIOR_OUTCOME_INVALID', true);
      } else if ([prior.exitAt, prior.exitPrice, prior.grossR, prior.netR, prior.grossReturnPerUnit, prior.netReturnPerUnit].some(v => v !== null)) {
        return censor('STRATEGY_COMPARISON_PRIOR_OUTCOME_INVALID', true);
      }
      if (prior.final) return structuredClone(prior) as StrategyComparisonOutcome;
      out = { ...structuredClone(prior) as StrategyComparisonOutcome, state: 'PENDING', reason: 'STRATEGY_COMPARISON_AWAITING_CLOSED_BARS', evaluatedAt: now };
    }
    if (!Array.isArray(bars)) return censor('STRATEGY_COMPARISON_HISTORY_UNAVAILABLE');
    const observed = new Map<number, Bar>();
    for (const bar of bars) {
      // A forming/future candle can never settle a reference outcome.
      if (!object(bar) || !finite(bar.at)) return censor('STRATEGY_COMPARISON_BAR_INVALID');
      if (bar.at > now || bar.at <= out.lastObservedAt) continue;
      if (!Number.isSafeInteger(bar.at) || bar.at % width !== 0 ||
        ![bar.open, bar.high, bar.low, bar.close, bar.volume].every(finite) || bar.low <= 0 || bar.volume < 0 ||
        bar.high < Math.max(bar.open, bar.close) || bar.low > Math.min(bar.open, bar.close)) return censor('STRATEGY_COMPARISON_BAR_INVALID');
      const actual = { at: bar.at, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume };
      if (observed.has(bar.at) && !equal(observed.get(bar.at), actual)) return censor('STRATEGY_COMPARISON_CONFLICTING_BAR');
      observed.set(bar.at, actual);
    }
    const finish = (state: 'TP' | 'SL' | 'TIME', bar: Bar, exitPrice: number, reason: string): StrategyComparisonOutcome => {
      const grossReturnPerUnit = direction * (exitPrice - entryPrice), netReturnPerUnit = grossReturnPerUnit - cost;
      return { ...out, state, final: true, exitAt: bar.at, exitPrice, grossReturnPerUnit, netReturnPerUnit,
        grossR: grossReturnPerUnit / risk, netR: netReturnPerUnit / (risk + cost), reason };
    };
    for (const bar of [...observed.values()].sort((a, b) => a.at - b.at)) {
      if (!consecutiveMarketBars(candidate.symbol, out.lastObservedAt - width, bar.at - width, width, candidate.source.source))
        return censor('STRATEGY_COMPARISON_DATA_GAP');
      out.lastObservedAt = bar.at; out.barsObserved++;
      if (bar.at <= entryAt) continue;
      const partial = bar.at - width < entryAt;
      out.partialEntryBarCloseOnly ||= partial;
      const high = partial ? bar.close : bar.high, low = partial ? bar.close : bar.low;
      const stopHit = direction === 1 ? low <= candidate.stop : high >= candidate.stop;
      const targetHit = direction === 1 ? high >= candidate.tp1 : low <= candidate.tp1;
      if (stopHit) {
        out.ambiguousStopFirst ||= targetHit;
        // A fully observed adverse opening gap uses that worse opening reference.
        // First partial-bar extrema/open are not known to be after entry.
        const exit = !partial && direction * (bar.open - candidate.stop) < 0 ? bar.open : candidate.stop;
        return finish('SL', bar, exit, targetHit ? 'STRATEGY_COMPARISON_AMBIGUOUS_STOP_FIRST' :
          exit !== candidate.stop ? 'STRATEGY_COMPARISON_ADVERSE_OPEN_GAP' : 'STRATEGY_COMPARISON_STOP_OBSERVED');
      }
      if (targetHit) return finish('TP', bar, candidate.tp1, 'STRATEGY_COMPARISON_FULL_TARGET_OBSERVED');
      if (bar.at >= expectedExitAt) return finish('TIME', bar, bar.close, 'STRATEGY_COMPARISON_HOLD_LIMIT_OBSERVED');
    }
    if (now >= expectedExitAt) return censor('STRATEGY_COMPARISON_EXIT_CLOSE_UNOBSERVED');
    return out;
  } catch {
    return censor('STRATEGY_COMPARISON_IMMUTABLE_CONTRACT_INVALID', true);
  }
}
