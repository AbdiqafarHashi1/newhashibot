import test from 'node:test';
import assert from 'node:assert/strict';
import { observeStrategyComparison } from '../../supabase/functions/_shared/strategy-gpt-comparison.ts';
import { discoverStrategyCandidates, admitStrategyCandidate, type StrategyCandidate } from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
import { scannerObservation } from '../../supabase/functions/_shared/scanner-observation.ts';
import type { Bar } from '../../supabase/functions/_shared/vip-engine/types.ts';

const AT = Date.parse('2026-12-18T12:00:00Z'), NOW = AT + 10_000, WIDTH = 300_000;

function fixture(sell = false) {
  const bars: Bar[] = Array.from({ length: 60 }, (_, i) => ({ at: AT - (59 - i) * WIDTH, open: 100, high: 101, low: 99, close: 100, volume: 100 }));
  Object.assign(bars[56], { open: 100.7, high: 101.6, low: 100.6, close: 101.4 });
  Object.assign(bars[57], { open: 101.4, high: 101.7, low: 101.1, close: 101.6 });
  Object.assign(bars[58], { open: 101.6, high: 101.7, low: 101.2, close: 101.5 });
  Object.assign(bars[59], { open: 101.1, high: 101.6, low: 100.95, close: 101.4 });
  if (sell) bars.forEach(b => { const { open, high, low, close } = b;
    Object.assign(b, { open: 300 - open, high: 300 - low, low: 300 - high, close: 300 - close }); });
  const o = scannerObservation('BTCUSDT', 'vip_crypto', '5m', bars,
    { source: 'BYBIT_LINEAR_KLINES', provider: 'BYBIT', identity: 'fixture:bybit:linear', priceBasis: 'LAST_TRADE', url: null }, [], NOW)!;
  const c = discoverStrategyCandidates(o, { now: NOW, tracks: ['SCALP'] }).candidates.find(c => c.strategyId === 'BREAKOUT_RETEST')!;
  const quote = { sourceSymbol: c.sourceSymbol, provider: c.source.provider, identity: c.source.identity, priceBasis: c.source.priceBasis,
    observedAt: NOW - 1000, bid: sell ? c.referenceEntry : c.referenceEntry - 0.01, ask: sell ? c.referenceEntry + 0.01 : c.referenceEntry, tickSize: 0.001 };
  const admission = admitStrategyCandidate(c, quote, { roundTripFeeBps: 11, slippageBps: 5, fundingBps: 1, spreadReserveFraction: 1,
    costEvidenceId: 'fixture:observed-book-cost-policy', minimumNetRewardR: 1, maximumSpreadBps: 10,
    maximumAdverseAtr: 0.5, quoteMaxAgeMs: 15_000 }, NOW);
  assert.equal(admission.eligible, true);
  return { c, admission };
}
function quiet(c: StrategyCandidate, index: number): Bar {
  return { at: AT + index * WIDTH, open: c.referenceEntry, high: c.referenceEntry + 0.05,
    low: c.referenceEntry - 0.05, close: c.referenceEntry, volume: 100 };
}
function hit(c: StrategyCandidate, index: number, both = false): Bar {
  return { ...quiet(c, index), high: c.side === 'buy' ? c.tp1 + 0.1 : both ? c.stop + 0.1 : c.referenceEntry + 0.05,
    low: c.side === 'sell' ? c.tp1 - 0.1 : both ? c.stop - 0.1 : c.referenceEntry - 0.05 };
}

test('comparison starts from a frozen economically eligible source quote and ignores future bars', () => {
  const { c, admission } = fixture();
  const result = observeStrategyComparison(c, admission, [hit(c, 2)], NOW);
  assert.equal(result.state, 'PENDING'); assert.equal(result.final, false); assert.equal(result.grossR, null);
  assert.equal(result.entryAt, admission.evidence!.quote.observedAt); assert.equal(result.entryPrice, admission.entryPrice);
  assert.equal(result.modeledCostPerUnit, admission.modeledCostPerUnit); assert.equal(result.basis, 'REFERENCE_BARS_NOT_PROVIDER_FILLS');
  assert.equal(result.expectedExitAt, AT + c.maxHoldBars * WIDTH);
});

test('pre-entry extrema in the first partial bar cannot settle a target or stop', () => {
  const { c, admission } = fixture();
  const result = observeStrategyComparison(c, admission, [hit(c, 1, true)], AT + WIDTH + 1000);
  assert.equal(result.state, 'PENDING'); assert.equal(result.partialEntryBarCloseOnly, true);
  assert.equal(result.ambiguousStopFirst, false); assert.equal(result.barsObserved, 1);
});

for (const sell of [false, true]) {
  test(`${sell ? 'sell' : 'buy'} full bars settle ambiguity stop first and retain exact original costs`, () => {
    const { c, admission } = fixture(sell);
    const result = observeStrategyComparison(c, admission, [quiet(c, 1), hit(c, 2, true)], AT + 2 * WIDTH + 1000);
    assert.equal(result.state, 'SL'); assert.equal(result.final, true); assert.equal(result.exitPrice, c.stop);
    assert.equal(result.ambiguousStopFirst, true); assert.equal(result.grossR, -1); assert.equal(result.netR, -1);
    assert.equal(result.netReturnPerUnit, result.grossReturnPerUnit! - admission.modeledCostPerUnit!);
  });

  test(`${sell ? 'sell' : 'buy'} targets use the original full target and cost-adjusted R without assuming a fill`, () => {
    const { c, admission } = fixture(sell);
    const result = observeStrategyComparison(c, admission, [quiet(c, 1), hit(c, 2)], AT + 2 * WIDTH + 1000);
    assert.equal(result.state, 'TP'); assert.equal(result.exitPrice, c.tp1); assert.equal(result.final, true);
    assert.equal(result.netR, admission.netRewardR);
    assert.ok(result.netR! < result.grossR!); assert.equal(result.basis, 'REFERENCE_BARS_NOT_PROVIDER_FILLS');
  });
}

test('an adverse fully observed opening gap uses the worse opening reference', () => {
  for (const sell of [false, true]) {
    const { c, admission } = fixture(sell), open = c.stop + (sell ? 0.5 : -0.5);
    const gap = { at: AT + 2 * WIDTH, open, high: open + 0.1, low: open - 0.1, close: open, volume: 100 };
    const result = observeStrategyComparison(c, admission, [quiet(c, 1), gap], AT + 2 * WIDTH + 1000);
    assert.equal(result.state, 'SL'); assert.equal(result.exitPrice, open); assert.ok(result.netR! < -1);
    assert.equal(result.reason, 'STRATEGY_COMPARISON_ADVERSE_OPEN_GAP');
  }
});

test('a complete quiet holding window exits only at its actual observed terminal close', () => {
  const { c, admission } = fixture(), bars = Array.from({ length: c.maxHoldBars }, (_, i) => quiet(c, i + 1));
  bars.at(-1)!.close += 0.02;
  const result = observeStrategyComparison(c, admission, bars, AT + c.maxHoldBars * WIDTH + 1000);
  assert.equal(result.state, 'TIME'); assert.equal(result.exitAt, result.expectedExitAt); assert.equal(result.exitPrice, bars.at(-1)!.close);
  assert.equal(result.netReturnPerUnit, result.grossReturnPerUnit! - admission.modeledCostPerUnit!);
});

test('a missing candle is explicitly censored and can be repaired by genuine backfill', () => {
  const { c, admission } = fixture(), now = AT + 2 * WIDTH + 1000;
  const gap = observeStrategyComparison(c, admission, [hit(c, 2)], now);
  assert.equal(gap.state, 'CENSORED'); assert.equal(gap.final, false); assert.equal(gap.reason, 'STRATEGY_COMPARISON_DATA_GAP');
  assert.equal(gap.netR, null); assert.equal(gap.exitPrice, null); assert.equal(gap.lastObservedAt, AT);
  const restored = observeStrategyComparison(c, admission, [quiet(c, 1), hit(c, 2)], now + 1000, gap);
  assert.equal(restored.state, 'TP'); assert.equal(restored.final, true);
});

test('elapsed wall time without the exit candle cannot invent a flat or profitable timeout', () => {
  const { c, admission } = fixture();
  const result = observeStrategyComparison(c, admission, [quiet(c, 1)], AT + (c.maxHoldBars + 1) * WIDTH);
  assert.equal(result.state, 'CENSORED'); assert.equal(result.final, false); assert.equal(result.reason, 'STRATEGY_COMPARISON_EXIT_CLOSE_UNOBSERVED');
  assert.equal(result.grossR, null); assert.equal(result.netR, null); assert.equal(result.exitAt, null);
});

test('streaming observation agrees with batch replay, and an immutable terminal result never changes', () => {
  const { c, admission } = fixture(), bars = [quiet(c, 1), quiet(c, 2), hit(c, 3)];
  const first = observeStrategyComparison(c, admission, [bars[0]], AT + WIDTH + 1000);
  const second = observeStrategyComparison(c, admission, [bars[0], bars[1]], AT + 2 * WIDTH + 1000, first);
  const third = observeStrategyComparison(c, admission, bars.slice(1), AT + 3 * WIDTH + 1000, second);
  const batch = observeStrategyComparison(c, admission, bars, AT + 3 * WIDTH + 1000);
  assert.deepEqual(third, batch);
  const later = observeStrategyComparison(c, admission, [hit(c, 4, true)], AT + 4 * WIDTH + 1000, third);
  assert.deepEqual(later, third);
});

test('changed costs, ineligible admissions and fabricated prior returns never enter a settled comparison', () => {
  const { c, admission } = fixture();
  const changed = observeStrategyComparison(c, { ...admission, modeledCostPerUnit: admission.modeledCostPerUnit! / 2 }, [], NOW);
  assert.equal(changed.state, 'CENSORED'); assert.equal(changed.final, true); assert.equal(changed.reason, 'STRATEGY_COMPARISON_ADMISSION_CHANGED');
  const ineligible = observeStrategyComparison(c, { ...admission, eligible: false }, [], NOW);
  assert.equal(ineligible.final, true); assert.equal(ineligible.netR, null);
  const outcome = observeStrategyComparison(c, admission, [quiet(c, 1), hit(c, 2)], AT + 2 * WIDTH + 1000);
  const tampered = observeStrategyComparison(c, admission, [], AT + 3 * WIDTH + 1000, { ...outcome, netR: 20 });
  assert.equal(tampered.state, 'CENSORED'); assert.equal(tampered.reason, 'STRATEGY_COMPARISON_PRIOR_OUTCOME_INVALID');
});

test('conflicting bars cannot pick a favorable revision; identical repeated bars are idempotent', () => {
  const { c, admission } = fixture(), bar = quiet(c, 1), now = AT + WIDTH + 1000;
  const conflict = observeStrategyComparison(c, admission, [bar, { ...bar, close: bar.close + 0.01 }], now);
  assert.equal(conflict.state, 'CENSORED'); assert.equal(conflict.reason, 'STRATEGY_COMPARISON_CONFLICTING_BAR');
  const duplicate = observeStrategyComparison(c, admission, [bar, bar], now);
  assert.equal(duplicate.state, 'PENDING'); assert.equal(duplicate.barsObserved, 1);
});
