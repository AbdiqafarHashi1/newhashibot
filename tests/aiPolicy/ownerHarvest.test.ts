import test from 'node:test';
import assert from 'node:assert/strict';
import { phase3PropReview, type Phase3Evidence } from '../../supabase/functions/_shared/phase3-prop-programs.ts';
import { reviewHyroInstant, HYRO_INSTANT_PROGRAM, HYRO_INSTANT_VERSION, type HyroInstantEvidence } from '../../supabase/functions/_shared/hyro-instant-program.ts';
const NOW = '2026-12-14T12:00:20.000Z';
function phase3(): Phase3Evidence { return { program: 'FTMO_INSTANT', stage: 'INSTANT', initial: 10000, balance: 10300, equity: 10300, dayOpenBalance: 10000, highestBookedBalance: 10300, cycleStartBalance: 10000, netCycleProfit: 300, bestDayProfit: 50, quickStrikeProfit: 0, profitableDaysAtOnePct: 0, tradingDays: 4, elapsedDays: 20, openRisk: 0, openPositions: 0, pendingOrders: 0, observedAt: Date.parse(NOW), now: Date.parse(NOW), contractVerified: true, historyComplete: true, providerAccountId: 'native-a', accountId: 'native-a', automationPermitted: true, providerBreach: false, rewardOption: 'TIMED', repeatCycle: false, eodConfirmed: true, newsClear: true, providerRewardEligible: false }; }
function hyro(): HyroInstantEvidence { return {
  binding: { execution_account_id: 'a', customer_id: 'c', provider_account_identity: 'native-a', program_id: HYRO_INSTANT_PROGRAM, program_version: HYRO_INSTANT_VERSION, initial_balance: 10000, currency: 'USDT', issued_at: '2026-12-01T00:00:00.000Z', contract_reference: 'actual-contract', contract_verified: true, automation_permission_reference: 'actual-account-automation-permission', automation_permission_verified: true, verified_at: '2026-12-01T00:00:00.000Z' },
  execution_account_id: 'a', customer_id: 'c', provider_account_identity: 'native-a', cycle_id: 'cycle-a', cycle_number: 1, cycle_baseline_balance: 10000, prior_payout_confirmed: false, withdrawal_reconciled: false, snapshot_id: 'native-snapshot', observed_at: NOW, now: NOW, currency: 'USDT', balance: 10300, equity: 10300, provider_day: '2026-12-14', day_start_equity: 10000, day_start_equity_verified: true, day_start_equity_reference: 'actual-start-equity', gross_notional: 0, initial_margin: 0, open_positions: 0, open_orders: 0, open_stop_risk_cash: 0, history_complete: true, history_from: '2026-12-01T00:00:00.000Z',
  closed_positions: [2, 3, 4].map(day => ({ position_key: 'p' + day, entry_order_id: 'e' + day, ids: ['c' + day], opened_at: `2026-12-0${day}T08:00:00.000Z`, closed_at: `2026-12-0${day}T09:00:00.000Z`, entry_notional: 500, gross_pnl: 100, open_fee: 0, close_fee: 0, net_pnl: 100 })), lifetime_position_loss_warning_count: 0, lifetime_margin_warning_count: 0, lifetime_notional_warning_count: 0, margin_breach_latched: false, notional_breach_latched: false, provider_breach: false, objective_locked: false, profit_split: 0.8, reward_usd_per_usdt: 0.99, reward_conversion_verified: true, reward_conversion_observed_at: NOW,
}; }
test('source-bound Forex review accepts the separately chosen five percent objective without changing legacy defaults', () => {
  const e = phase3(); assert.equal(phase3PropReview(e).state, 'OBJECTIVE_REVIEW');
  const r = phase3PropReview(e, { mode: 'PERCENT_TARGET', targetPct: 5 }); assert.equal(r.internalObjectivePct, 5); assert.equal(r.objectiveReached, false); assert.equal(r.state, 'RESEARCH_ENTRY_CANDIDATE');
  e.balance = 10500; e.equity = 10500; e.highestBookedBalance = 10500; e.netCycleProfit = 500;
  const reached = phase3PropReview(e, { mode: 'PERCENT_TARGET', targetPct: 5 }); assert.equal(reached.objectiveReached, true); assert.equal(reached.riskHeadroom, 0); assert.equal(reached.providerRewardConfirmed, false);
});
test('Forex owner provider-minimum is an explicit choice and does not rewrite provider payout conditions', () => {
  const e = phase3(), r = phase3PropReview(e, { mode: 'PROVIDER_MINIMUM', targetPct: 5 }); assert.equal(r.internalObjectivePct, null); assert.equal(r.providerRewardConditionsMet, true); assert.equal(r.objectiveReached, true); assert.equal(r.providerRewardConfirmed, false);
  e.elapsedDays = 2; assert.equal(phase3PropReview(e, { mode: 'PROVIDER_MINIMUM', targetPct: 5 }).objectiveReached, false);
});
test('HYRO AI harvest uses booked profit and pauses new entries without replacing immutable position management', () => {
  const e = hyro(); e.equity = 10500; e.open_positions = 1; e.gross_notional = 1000; e.initial_margin = 100;
  const before = reviewHyroInstant(e, { mode: 'PERCENT_TARGET', targetPct: 5 }); assert.equal(before.internalTargetReached, false); assert.equal(before.shouldFlatten, false);
  e.balance = 10500; const reached = reviewHyroInstant(e, { mode: 'PERCENT_TARGET', targetPct: 5 }); assert.equal(reached.internalTargetReached, true); assert.equal(reached.entryAllowed, false); assert.equal(reached.shouldFlatten, false); assert.equal(reached.state, 'OBJECTIVE_REVIEW');
  assert.equal(reviewHyroInstant(e).shouldFlatten, true);
});
test('HYRO provider minimum remains separate from provider confirmation and hard breach management', () => {
  const e = hyro(), r = reviewHyroInstant(e, { mode: 'PROVIDER_MINIMUM', targetPct: 5 }); assert.equal(r.providerNumericConditionsMet, true); assert.equal(r.internalTargetReached, true); assert.equal(r.entryAllowed, false); assert.equal(r.providerRewardConfirmed, false);
  e.open_positions = 1; e.provider_breach = true; assert.equal(reviewHyroInstant(e, { mode: 'PERCENT_TARGET', targetPct: 5 }).shouldFlatten, true);
});
