import { metrics, type Outcome } from './arbitration_engine.ts';
import { advance, assetClass, baseline, initialState, type EngineInput } from './state_manager.ts';
import type { Params, Strategy } from './types.ts';

type Window = Omit<EngineInput, 'publication' | 'selectedStrategies' | 'parameters' | 'onOutcome'>;
type Key = keyof Params;
const limits: Record<Key, readonly [number, number]> = {
  buffer: [0.4, 0.9], volume: [1.3, 3], adx: [18, 28], tp1: [0.75, 1],
};
export function boundedParams(candidate: Params, base: Params, strategy: Strategy) {
  return (Object.keys(limits) as Key[]).every(k => {
    const value = candidate[k], [lo, hi] = limits[k];
    if ((k === 'volume' && !strategy.volume) || (k === 'buffer' && strategy.fixedStopAtr !== undefined) ||
        (k === 'adx' && !['FX-1', 'FX-2', 'FX-5', 'CR-5'].includes(strategy.id))) return value === base[k];
    return Number.isFinite(value) && value >= Math.max(lo, base[k] * 0.8) - 1e-10 &&
      value <= Math.min(hi, base[k] * 1.2) + 1e-10;
  });
}

function candidateGrid(base: Params, strategy: Strategy) {
  const grid = [base];
  // One changed parameter at a time keeps the in-sample search small and attributable.
  for (const k of Object.keys(limits) as Key[]) {
    const [lo, hi] = limits[k];
    const values = [Math.max(lo, base[k] * 0.8), Math.min(hi, base[k] * 1.2)];
    for (const value of values) {
      const candidate = { ...base, [k]: Number(value.toFixed(8)) };
      if (candidate[k] !== base[k] && boundedParams(candidate, base, strategy)) grid.push(candidate);
    }
  }
  return grid;
}

/** Choose exactly one challenger on the 70% development prefix, then compare it
 * with the frozen baseline on the 30% suffix. Outcomes spanning the split are purged. */
export function optimize(windows: readonly Window[], strategy: Strategy, scope: ReturnType<typeof assetClass>) {
  if (windows.length < 10 || windows.some((w, i) => i > 0 && w.at <= windows[i - 1].at))
    throw Error('VIP_OPTIMIZER_REQUIRES_ORDERED_HISTORY');
  const split = Math.floor(windows.length * 0.70);
  const universe = new Set<string>();
  for (const window of windows) for (const market of window.markets) {
    if (assetClass(market.symbol) === scope) universe.add(market.symbol);
  }
  const symbol = [...universe][0];
  if (!symbol) throw Error('VIP_OPTIMIZER_ASSET_CLASS_EMPTY');
  const base = baseline(strategy, symbol);
  function run(period: readonly Window[], params: Params) {
    let state = initialState();
    const outcomes: Outcome[] = [];
    for (const window of period) {
      state = advance(state, { ...window, universe, publication: false, selectedStrategies: [strategy],
        parameters: () => params, onOutcome: sample => outcomes.push(sample) }).state;
    }
    return metrics(outcomes);
  }
  const development = windows.slice(0, split);
  const validation = windows.slice(split);
  const grid = candidateGrid(base, strategy);
  let challenger = base, fitted = run(development, base);
  for (const params of grid.slice(1)) {
    const sample = run(development, params);
    if (sample.count && (!fitted.count || sample.profitFactor > fitted.profitFactor ||
        sample.profitFactor === fitted.profitFactor && sample.expectancy > fitted.expectancy)) {
      challenger = params;
      fitted = sample;
    }
  }
  const reference = run(validation, base);
  const holdout = challenger === base ? reference : run(validation, challenger);
  const accepted = challenger !== base && reference.count > 0 && holdout.count > 0 &&
    holdout.profitFactor >= reference.profitFactor && holdout.winRate >= 0.63;
  return { strategy: strategy.id, assetClass: scope, splitAt: validation[0].at, variants: grid.length,
    baseline: base, challenger, fitted, reference, holdout, accepted, parameters: accepted ? challenger : base };
}
