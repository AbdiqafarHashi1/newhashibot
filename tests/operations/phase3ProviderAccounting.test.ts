import { test } from 'node:test';
import assert from 'node:assert/strict';
import { phase3PropReview, type Phase3Evidence } from '../../supabase/functions/_shared/phase3-prop-programs.ts';

const now = Date.parse('2026-12-12T12:00:00Z');
const base: Phase3Evidence = {
  program: 'FTMO_TWO_STEP', stage: 'PHASE_1', initial: 10000,
  balance: 10000, equity: 10000, dayOpenBalance: 10000,
  highestBookedBalance: 10000, cycleStartBalance: 10000,
  netCycleProfit: 0, bestDayProfit: 0, quickStrikeProfit: 0,
  profitableDaysAtOnePct: 0, tradingDays: 0, elapsedDays: 0,
  openRisk: 0, openPositions: 0, pendingOrders: 0,
  observedAt: now, now, contractVerified: true, historyComplete: true,
  providerAccountId: 'account', accountId: 'account',
  automationPermitted: true, providerBreach: false, rewardOption: 'TIMED',
  repeatCycle: false, eodConfirmed: true, newsClear: true,
  providerRewardEligible: false,
};
const fn: Phase3Evidence = {
  ...base, program: 'FUNDEDNEXT_STELLAR_TWO_STEP',
  grossPositiveCycleProfit: 0, automationPlatform: 'MT5',
  accountSizeUsd: 10000, eaEntitlementVerified: true,
};

test('Quick Strike uses positive-trade profits despite losing trades in the same cycle', () => {
  // Profitable trades total 1,000, losses total 200; Quick Strike is 240/1,000,
  // not 240/800. The latter would incorrectly block this completed phase.
  const result = phase3PropReview({
    ...fn, balance: 10800, equity: 10800, highestBookedBalance: 10800,
    netCycleProfit: 800, grossPositiveCycleProfit: 1000,
    quickStrikeProfit: 240, bestDayProfit: 250, tradingDays: 5,
  });
  assert.equal(result.quickStrikePct, 24);
  assert.equal(result.quickStrikeWarning, true);
  assert.equal(result.state, 'PHASE_REVIEW');
  assert.equal(result.dispatchAllowed, false);
});

test('Quick Strike requires the positive-profit ledger instead of a net-profit fallback', () => {
  for (const grossPositiveCycleProfit of [undefined, NaN, -1, 99]) {
    const result = phase3PropReview({
      ...fn, balance: 10100, equity: 10100, highestBookedBalance: 10100,
      netCycleProfit: 100, bestDayProfit: 100, grossPositiveCycleProfit,
    });
    assert.equal(result.state, 'EVIDENCE_REQUIRED');
    assert.deepEqual(result.reviewReasons, ['FUNDEDNEXT_GROSS_POSITIVE_PROFIT_REQUIRED']);
  }
  assert.equal(phase3PropReview(fn).quickStrikePct, 0);
  assert.equal(phase3PropReview({ ...fn, quickStrikeProfit: 1 }).state, 'EVIDENCE_REQUIRED');
});

test('Quick Strike still locks at its actual 30 percent gross-positive threshold', () => {
  const result = phase3PropReview({
    ...fn, balance: 10500, equity: 10500, highestBookedBalance: 10500,
    netCycleProfit: 500, grossPositiveCycleProfit: 1000,
    quickStrikeProfit: 300, bestDayProfit: 250,
  });
  assert.equal(result.quickStrikePct, 30);
  assert.equal(result.state, 'QUICK_STRIKE_REVIEW');
  assert.equal(result.riskHeadroom, 0);
});

const withdrawnInstant: Phase3Evidence = {
  ...fn, program: 'FUNDEDNEXT_STELLAR_INSTANT', stage: 'INSTANT',
  balance: 10350, equity: 10350, highestBookedBalance: 10450,
  cycleStartBalance: 10350, repeatCycle: true,
  instantCycleStartFloor: 9850, instantCycleHighestBookedBalance: 10350,
};

test('FundedNext Instant trails the smaller post-withdrawal gap from the first new dollar', () => {
  assert.equal(phase3PropReview(withdrawnInstant).maximumFloor, 9850);
  const firstDollar = phase3PropReview({
    ...withdrawnInstant, balance: 10351, equity: 10351,
    netCycleProfit: 1, grossPositiveCycleProfit: 1, bestDayProfit: 1,
    instantCycleHighestBookedBalance: 10351,
  });
  assert.equal(firstDollar.maximumFloor, 9851);
  // The original lifetime-high minus 600 calculation would wrongly stay 9850.
  assert.equal(firstDollar.state, 'RESEARCH_ENTRY_CANDIDATE');
  assert.equal(firstDollar.dispatchAllowed, false);
});

test('FundedNext Instant carried floor never falls on losses and remains capped at initial', () => {
  assert.equal(phase3PropReview({
    ...withdrawnInstant, balance: 10300, equity: 10300, netCycleProfit: -50,
  }).maximumFloor, 9850);
  assert.equal(phase3PropReview({
    ...withdrawnInstant, balance: 10600, equity: 10600, highestBookedBalance: 10600,
    instantCycleHighestBookedBalance: 10600, netCycleProfit: 250,
    grossPositiveCycleProfit: 250, bestDayProfit: 250,
  }).maximumFloor, 10000);
});

test('FundedNext Instant requires reconciled post-withdrawal cycle floor evidence', () => {
  for (const patch of [
    { instantCycleStartFloor: undefined },
    { instantCycleHighestBookedBalance: undefined },
    { instantCycleStartFloor: 10001 },
    { instantCycleStartFloor: 9399 },
    { instantCycleHighestBookedBalance: 10300 },
    { instantCycleHighestBookedBalance: 10451 },
  ]) {
    const result = phase3PropReview({ ...withdrawnInstant, ...patch });
    assert.equal(result.state, 'EVIDENCE_REQUIRED');
    assert.deepEqual(result.reviewReasons, ['FUNDEDNEXT_INSTANT_CYCLE_FLOOR_REQUIRED']);
  }
});

test('provider reward eligibility alone does not stop a funded account below its 5 percent objective', () => {
  const result = phase3PropReview({
    ...base, stage: 'FUNDED', balance: 10200, equity: 10200,
    highestBookedBalance: 10200, netCycleProfit: 200, bestDayProfit: 100,
    elapsedDays: 14, providerRewardEligible: true,
  });
  assert.equal(result.internalObjectivePct, 5);
  assert.equal(result.objectiveReached, false);
  assert.equal(result.providerRewardConditionsMet, true);
  assert.equal(result.providerRewardConfirmed, true);
  assert.equal(result.state, 'RESEARCH_ENTRY_CANDIDATE');
  assert.ok(result.riskHeadroom > 0);
});

test('FundedNext Instant biweekly eligibility does not stop below the 3 percent objective', () => {
  const result = phase3PropReview({
    ...fn, program: 'FUNDEDNEXT_STELLAR_INSTANT', stage: 'INSTANT',
    balance: 10200, equity: 10200, highestBookedBalance: 10200,
    netCycleProfit: 200, grossPositiveCycleProfit: 200, bestDayProfit: 100,
    elapsedDays: 14, providerRewardEligible: true,
  });
  assert.equal(result.internalObjectivePct, 3);
  assert.equal(result.providerRewardConfirmed, true);
  assert.equal(result.objectiveReached, false);
  assert.equal(result.state, 'RESEARCH_ENTRY_CANDIDATE');
});

test('an explicit early harvest requests review but never authorizes a payout', () => {
  const early = {
    ...base, stage: 'FUNDED' as const, balance: 10200, equity: 10200,
    highestBookedBalance: 10200, netCycleProfit: 200, bestDayProfit: 100,
    elapsedDays: 14, providerRewardEligible: true, harvestRequested: true,
  };
  const ready = phase3PropReview(early);
  assert.equal(ready.state, 'REWARD_REVIEW');
  assert.equal(ready.objectiveReached, false);
  assert.equal(ready.riskHeadroom, 0);
  assert.equal(ready.dispatchAllowed, false);
  const unconfirmed = phase3PropReview({ ...early, providerRewardEligible: false });
  assert.equal(unconfirmed.state, 'HARVEST_REVIEW');
  assert.ok(unconfirmed.reviewReasons.includes('PROVIDER_REWARD_NOT_CONFIRMED'));
});

test('FTMO Instant at 3 percent reports unmet consistency instead of reward readiness', () => {
  const atTarget = {
    ...base, program: 'FTMO_INSTANT' as const, stage: 'INSTANT' as const,
    balance: 10300, equity: 10300, highestBookedBalance: 10300,
    netCycleProfit: 300, bestDayProfit: 100, elapsedDays: 14,
    providerRewardEligible: true,
  };
  const blocked = phase3PropReview(atTarget);
  assert.equal(blocked.objectiveReached, true);
  assert.equal(blocked.state, 'OBJECTIVE_REVIEW');
  assert.equal(blocked.providerRewardConditionsMet, false);
  assert.equal(blocked.providerRewardConfirmed, false);
  assert.ok(blocked.reviewReasons.includes('CONSISTENCY_REQUIREMENT_NOT_MET'));
  assert.equal(blocked.riskHeadroom, 0);
  assert.equal(blocked.dispatchAllowed, false);
  assert.equal(phase3PropReview({ ...atTarget, bestDayProfit: 90 }).state, 'REWARD_REVIEW');
});

test('FundedNext requires explicit platform, USD account size, and EA entitlement evidence', () => {
  for (const patch of [
    { automationPlatform: undefined }, { accountSizeUsd: undefined },
    { accountSizeUsd: NaN }, { eaEntitlementVerified: undefined },
  ]) {
    const result = phase3PropReview({ ...fn, ...patch });
    assert.equal(result.state, 'AUTOMATION_PERMISSION_REQUIRED');
    assert.ok(result.reviewReasons.includes('FUNDEDNEXT_AUTOMATION_EVIDENCE_REQUIRED'));
    assert.equal(result.riskHeadroom, 0);
  }
  assert.equal(phase3PropReview(fn).state, 'RESEARCH_ENTRY_CANDIDATE');
});

test('FundedNext honors the specific platform, size, and entitlement restrictions', () => {
  const cases: [Partial<Phase3Evidence>, string][] = [
    [{ automationPlatform: 'CTRADER' }, 'FUNDEDNEXT_PLATFORM_AUTOMATION_NOT_PERMITTED'],
    [{ automationPlatform: 'MATCH_TRADER' }, 'FUNDEDNEXT_PLATFORM_AUTOMATION_NOT_PERMITTED'],
    [{ accountSizeUsd: 50000 }, 'FUNDEDNEXT_ACCOUNT_SIZE_AUTOMATION_NOT_PERMITTED'],
    [{ eaEntitlementVerified: false }, 'FUNDEDNEXT_EA_ENTITLEMENT_REQUIRED'],
    [{ automationPermitted: false }, 'ACCOUNT_AUTOMATION_PERMISSION_REQUIRED'],
  ];
  for (const [patch, reason] of cases) {
    const result = phase3PropReview({ ...fn, ...patch });
    assert.equal(result.state, 'AUTOMATION_PERMISSION_REQUIRED');
    assert.ok(result.reviewReasons.includes(reason));
    assert.equal(result.riskHeadroom, 0);
  }
});


test('a provider breach or reached equity floor never advertises confirmed reward eligibility', () => {
  const cashEligible: Phase3Evidence = {
    ...base, stage: 'FUNDED', balance: 10500, equity: 10500,
    highestBookedBalance: 10500, netCycleProfit: 500, bestDayProfit: 100,
    elapsedDays: 14, providerRewardEligible: true,
  };
  for (const patch of [{ providerBreach: true }, { equity: 9500 }, { equity: 9499 }]) {
    const result = phase3PropReview({ ...cashEligible, ...patch });
    assert.equal(result.state, 'BREACH_OR_FLOOR_LOCK');
    assert.equal(result.providerRewardConditionsMet, false);
    assert.equal(result.providerRewardConfirmed, false);
    assert.equal(result.riskHeadroom, 0);
  }
});


test('independent profitable-trade sums tolerate only floating-point ledger dust', () => {
  const singleWin = phase3PropReview({
    ...fn, balance: 10100.000000000004, equity: 10100.000000000004,
    highestBookedBalance: 10100.000000000004,
    grossPositiveCycleProfit: 100, netCycleProfit: 100.000000000003,
    bestDayProfit: 100,
  });
  assert.equal(singleWin.state, 'RESEARCH_ENTRY_CANDIDATE');
  let balance = fn.initial;
  let gross = 0;
  for (let count = 1; count <= 40; count++) {
    balance += 100.83849;
    gross += 100.83849;
    const result = phase3PropReview({
      ...fn, balance, equity: balance, highestBookedBalance: balance,
      grossPositiveCycleProfit: gross, netCycleProfit: balance - fn.initial,
      bestDayProfit: gross,
    });
    assert.equal(result.state, 'RESEARCH_ENTRY_CANDIDATE', `After winning trade ${count}`);
  }
  for (const patch of [{ netCycleProfit: 100.0001 }, { quickStrikeProfit: 100.0001 }]) {
    assert.equal(phase3PropReview({
      ...fn, balance: 10100, equity: 10100, highestBookedBalance: 10100,
      grossPositiveCycleProfit: 100, netCycleProfit: 100, bestDayProfit: 100,
      ...patch,
    }).state, 'EVIDENCE_REQUIRED');
  }
});

test('ledger tolerance never relaxes the Quick Strike threshold', () => {
  const atThreshold = phase3PropReview({
    ...fn, balance: 10100, equity: 10100, highestBookedBalance: 10100,
    grossPositiveCycleProfit: 100, netCycleProfit: 100.000000000003,
    quickStrikeProfit: 30, bestDayProfit: 100,
  });
  assert.equal(atThreshold.quickStrikePct, 30);
  assert.equal(atThreshold.state, 'QUICK_STRIKE_REVIEW');
  const nearEqualLedgers = phase3PropReview({
    ...fn, balance: 10100, equity: 10100, highestBookedBalance: 10100,
    grossPositiveCycleProfit: 100, netCycleProfit: 100,
    quickStrikeProfit: 100.000000000003, bestDayProfit: 100,
  });
  assert.equal(nearEqualLedgers.state, 'QUICK_STRIKE_REVIEW');
  assert.ok(nearEqualLedgers.quickStrikePct! >= 100);
  assert.equal(phase3PropReview({ ...fn, quickStrikeProfit: 1e-12 }).state, 'EVIDENCE_REQUIRED');
});
