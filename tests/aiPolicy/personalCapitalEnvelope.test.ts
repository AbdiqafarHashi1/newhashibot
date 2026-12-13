import test from "node:test";
import assert from "node:assert/strict";
import {
  assessPersonalCapitalCandidate,
  evaluatePersonalCapitalEnvelope,
  type CapitalScope,
  type PersonalCapitalInput,
  type PersonalCapitalCandidate,
} from "../../supabase/functions/_shared/personal-capital-envelope.ts";

const NOW = Date.parse("2026-12-14T12:00:20.000Z");
const OBSERVED = "2026-12-14T12:00:15.000Z";
function input(capital = 100): PersonalCapitalInput {
  const scope: CapitalScope = {
    accountId: "account-a", customerId: "customer-a", accountType: "PERSONAL", provider: "BINANCE",
    environment: "TESTNET", accountCurrency: "USD", accountPolicyVersion: "owner-personal/2026-12/revision-7", capitalPolicyVersion: 3,
  };
  return {
    scope,
    approval: {
      scope: { ...scope }, approvalId: "approval-3", approvedBy: "verified-owner",
      approvedAt: "2026-12-14T08:00:00.000Z", baselineId: "funding-checkpoint-1",
      baselineAt: "2026-12-14T07:59:00.000Z", baselineCashBalanceAmount: capital, approvedPrincipalAmount: capital,
      riskPerTradePct: 0.5, profitReinvestmentFraction: 0.5, maximumTradingCapitalAmount: 10000,
      hardPerTradeRiskAmount: 100, hardPortfolioRiskAmount: 200, hardDailyLossAmount: 100,
      maximumMarginUtilizationPct: 80, minimumFreeMarginReservePct: 20, maximumCryptoLeverage: 10,
      maximumGrossExposureMultiple: 10, maximumConcurrentPositions: 10,
    },
    snapshot: {
      scope: { ...scope }, snapshotId: "snapshot-17", observedAt: OBSERVED,
      balance: capital, equity: capital, balanceCreditAmount: 0, equityCreditAmount: 0,
      freeMargin: capital, usedMargin: 0, reservedMarginAmount: 0,
      openRiskAmount: 0, pendingRiskAmount: 0, uncertainRiskAmount: 0, dailyLossUsedAmount: 0,
      grossNotionalAmount: 0, reservedNotionalAmount: 0, activeOrReservedPositionCount: 0,
      supportedMaximumPositions: 4, exposureComplete: true, accountLeverage: 10,
      accountToUsdRate: 1, conversionEvidenceId: "native-usd-currency",
      principalEvidence: { scope: { ...scope }, evidenceId: "principal-reconciliation-17", snapshotId: "snapshot-17",
        baselineId: "funding-checkpoint-1", baselineAt: "2026-12-14T07:59:00.000Z", observedAt: OBSERVED,
        cashflowsReconciled: true, principalCapAmount: capital },
    },
  };
}
function candidate(x: PersonalCapitalInput): PersonalCapitalCandidate {
  return {
    scope: { ...x.scope }, accountSnapshotId: x.snapshot.snapshotId, opportunityId: "opportunity-42",
    planHash: "sha256:" + "a".repeat(64), observedAt: OBSERVED, contractEvidenceId: "contract-22",
    costEvidenceId: "costs-9", minimumExecutableEvidenceId: "provider-minimum-whole-plan-22",
    management: { kind: "FULL_TARGET", tp1Fraction: 1 }, quantityStep: 0.1,
    minimumEntryQuantity: 0.1, maximumQuantity: 100, minimumEntryNotionalAmount: 5,
    minimumClosingQuantity: 0.1, minimumClosingNotionalAmount: 0,
    minimumExecutable: { quantity: 0.1, notionalAmount: 5, riskAmountIncludingCosts: 0.05,
      children: [{ role: "FULL_TARGET", quantity: 0.1, notionalAmount: 5.2 }] },
    proposed: { quantity: 1, notionalAmount: 50, riskAmountIncludingCosts: 0.5,
      children: [{ role: "FULL_TARGET", quantity: 1, notionalAmount: 52 }] },
    costReserveAmount: 0.1,
    margin: { kind: "LINEAR_CRYPTO", mode: "ISOLATED", minimumLeverage: 1, maximumLeverage: 20,
      leverageStep: 1, bracketMaximumLeverage: 10, bracketMaximumNotionalAmount: 1000, evidenceId: "margin-bracket-12" },
  };
}
function settled(x: PersonalCapitalInput, net: number, deposits = 0, withdrawals = 0, adjustments = 0): void {
  x.snapshot.balance = x.approval.baselineCashBalanceAmount + net + deposits - withdrawals + adjustments;
  x.snapshot.equity = x.snapshot.balance;
  x.snapshot.freeMargin = x.snapshot.balance;
  x.settledProfit = {
    scope: { ...x.scope }, receiptId: "closed-net-ledger-8", baselineId: x.approval.baselineId,
    baselineAt: x.approval.baselineAt, through: x.snapshot.observedAt, complete: true, cashflowsReconciled: true,
    feesIncluded: true, fundingAndSwapIncluded: true, netTradingPnlAmount: net, depositsAmount: deposits,
    withdrawalsAmount: withdrawals, nonTradingAdjustmentsAmount: adjustments,
  };
}
function changeScope(x: PersonalCapitalInput, patch: Partial<CapitalScope>): void {
  Object.assign(x.scope, patch);
  x.approval.scope = { ...x.scope };
  x.snapshot.scope = { ...x.scope };
  if (x.snapshot.principalEvidence) x.snapshot.principalEvidence.scope = { ...x.scope };
}

test("reference capital tiers retain one approved percentage while changing only capacity and margin limits", () => {
  const expected = [
    [100, "UP_TO_100_USD", 0.5, 1, 20],
    [250, "UP_TO_250_USD", 1.25, 1, 25],
    [500, "UP_TO_500_USD", 2.5, 2, 25],
    [1000, "UP_TO_1000_USD", 5, 3, 30],
    [1500, "ABOVE_1000_USD", 7.5, 4, 30],
  ] as const;
  for (const [capital, tier, risk, positions, margin] of expected) {
    const r = evaluatePersonalCapitalEnvelope(input(capital), NOW);
    assert.equal(r.status, "PROPOSED");
    assert.equal(r.budget?.tier, tier);
    assert.equal(r.budget?.approvedRiskPct, 0.5);
    assert.equal(r.budget?.newEntryRiskAmount, risk);
    assert.equal(r.budget?.maximumConcurrentPositions, positions);
    assert.equal(r.budget?.marginUtilizationLimitPct, margin);
  }
});

test("crossing a capital boundary does not produce a risk-percentage jump", () => {
  const before = evaluatePersonalCapitalEnvelope(input(999.99), NOW).budget!;
  const after = evaluatePersonalCapitalEnvelope(input(1000.01), NOW).budget!;
  assert.equal(before.approvedRiskPct, after.approvedRiskPct);
  assert.ok(after.newEntryRiskAmount - before.newEntryRiskAmount <= 0.011);
  assert.equal(before.tier, "UP_TO_1000_USD");
  assert.equal(after.tier, "ABOVE_1000_USD");
});

test("scope uses opaque account policy revisions separately from numeric capital policy versions", () => {
  const x = input();
  assert.equal(evaluatePersonalCapitalEnvelope(x, NOW).scope?.accountPolicyVersion, x.scope.accountPolicyVersion);
  for (const key of ["accountId", "customerId", "environment", "accountCurrency", "accountPolicyVersion", "capitalPolicyVersion"] as const) {
    const altered = structuredClone(x) as any;
    altered.approval.scope[key] = key === "capitalPolicyVersion" ? 4 : "other-scope";
    const r = evaluatePersonalCapitalEnvelope(altered, NOW);
    assert.equal(r.status, "WAIT", key);
    assert.equal(r.budget, null, key);
    assert.ok(r.reasonCodes.includes("CAPITAL_SCOPE_MISMATCH"), key);
  }
});

test("invalid input, nonfinite amounts and coercible scope objects fail without an executable proposal", () => {
  const malformed: unknown[] = [null, undefined, [], {}, { scope: null }];
  for (const amount of [NaN, Infinity, -1]) {
    const x = input(); x.snapshot.balance = amount; malformed.push(x);
  }
  const coerced = input() as any;
  coerced.scope.provider = { toString: () => "BINANCE" };
  malformed.push(coerced);
  for (const x of malformed) {
    const r = evaluatePersonalCapitalEnvelope(x, NOW);
    assert.equal(r.executionAuthority, false);
    assert.equal(r.status, "WAIT");
    assert.equal(r.budget, null);
    assert.doesNotThrow(() => JSON.stringify(r));
  }
});

test("freshness requires current provider evidence and an approval preceding the snapshot", () => {
  for (const observed of ["2026-12-14T11:59:00.000Z", "2026-12-14T12:00:21.000Z", "2026-12-14T12:00:15", "not-a-date"]) {
    const x = input(); x.snapshot.observedAt = observed;
    assert.ok(evaluatePersonalCapitalEnvelope(x, NOW).reasonCodes.includes("CAPITAL_ACCOUNT_SNAPSHOT_STALE_OR_INVALID"));
  }
  const x = input(); x.approval.approvedAt = "2026-12-14T12:00:18.000Z";
  assert.equal(evaluatePersonalCapitalEnvelope(x, NOW).status, "WAIT");
  assert.equal(evaluatePersonalCapitalEnvelope(input(), NaN).evaluatedAt, null);
});

test("approved allocation cannot exceed its verified funding baseline", () => {
  const x = input(); x.approval.approvedPrincipalAmount = 101;
  const r = evaluatePersonalCapitalEnvelope(x, NOW);
  assert.equal(r.status, "WAIT");
  assert.ok(r.reasonCodes.includes("CAPITAL_PRINCIPAL_BASELINE_INVALID"));
});

test("an absent profit ledger permits principal-based sizing but never reports verified zero profit", () => {
  const x = input(); x.snapshot.balance = 140; x.snapshot.equity = 180; x.snapshot.freeMargin = 140;
  const r = evaluatePersonalCapitalEnvelope(x, NOW);
  assert.equal(r.status, "PROPOSED");
  assert.equal(r.budget?.eligibleCapitalAmount, 100);
  assert.equal(r.budget?.profitEvidence, "UNAVAILABLE");
  assert.equal(r.budget?.settledNetTradingPnlAmount, null);
  assert.equal(r.budget?.profitReceiptId, null);
  assert.ok(r.notes.includes("PROFIT_GROWTH_DISABLED_WITHOUT_VERIFIED_SETTLED_LEDGER"));
});

test("only the approved fraction of reconciled net profit expands capital and never doubles percentage risk", () => {
  const x = input(); settled(x, 20); x.snapshot.equity = 180;
  const r = evaluatePersonalCapitalEnvelope(x, NOW);
  assert.equal(r.budget?.eligibleCapitalAmount, 110);
  assert.equal(r.budget?.reinvestedProfitAmount, 10);
  assert.equal(r.budget?.settledNetTradingPnlAmount, 20);
  assert.equal(r.budget?.newEntryRiskAmount, 0.55);
  assert.equal(r.budget?.approvedRiskPct, 0.5);
});

test("settled losses reduce capital fully and current floating losses tighten it further", () => {
  const x = input(); settled(x, -20);
  assert.equal(evaluatePersonalCapitalEnvelope(x, NOW).budget?.newEntryRiskAmount, 0.4);
  x.snapshot.equity = 60;
  assert.equal(evaluatePersonalCapitalEnvelope(x, NOW).budget?.eligibleCapitalAmount, 60);
  assert.equal(evaluatePersonalCapitalEnvelope(x, NOW).budget?.newEntryRiskAmount, 0.3);
});

test("deposits, bonuses and floating profit are not trading profit", () => {
  for (const [deposits, adjustments] of [[100, 0], [0, 50], [100, 50]]) {
    const x = input(); settled(x, 0, deposits, 0, adjustments); x.snapshot.equity += 75;
    const r = evaluatePersonalCapitalEnvelope(x, NOW);
    assert.equal(r.budget?.eligibleCapitalAmount, 100);
    assert.equal(r.budget?.settledNetTradingPnlAmount, 0);
    assert.equal(r.budget?.reinvestedProfitAmount, 0);
    assert.equal(r.budget?.newEntryRiskAmount, 0.5);
  }
});

test("provider-known non-trading credits are removed from balance and equity independently", () => {
  const x = input(); x.snapshot.balance = 140; x.snapshot.balanceCreditAmount = 40;
  x.snapshot.equity = 180; x.snapshot.equityCreditAmount = 80;
  const r = evaluatePersonalCapitalEnvelope(x, NOW);
  assert.equal(r.budget?.eligibleCapitalAmount, 100);
  x.snapshot.equityCreditAmount = 130;
  assert.equal(evaluatePersonalCapitalEnvelope(x, NOW).budget?.eligibleCapitalAmount, 50);
});

test("withdrawals and owner capital ceilings constrain growth despite recorded gains", () => {
  const x = input(); settled(x, 20, 0, 60);
  assert.equal(evaluatePersonalCapitalEnvelope(x, NOW).budget?.eligibleCapitalAmount, 60);
  settled(x, 20);
  x.approval.maximumTradingCapitalAmount = 105;
  assert.equal(evaluatePersonalCapitalEnvelope(x, NOW).budget?.eligibleCapitalAmount, 105);
});

test("foreign, stale, incomplete or unbalanced profit ledgers disable growth without inventing verified zero", () => {
  for (const mutation of [
    (x: PersonalCapitalInput) => { x.settledProfit!.scope.customerId = "someone-else"; },
    (x: PersonalCapitalInput) => { x.settledProfit!.through = "2026-12-14T11:59:00.000Z"; },
    (x: PersonalCapitalInput) => { x.settledProfit!.complete = false; },
    (x: PersonalCapitalInput) => { x.settledProfit!.feesIncluded = false; },
    (x: PersonalCapitalInput) => { x.settledProfit!.fundingAndSwapIncluded = false; },
    (x: PersonalCapitalInput) => { x.settledProfit!.netTradingPnlAmount = 200; },
    (x: PersonalCapitalInput) => { x.settledProfit!.baselineId = "different-baseline"; },
  ]) {
    const x = input(); settled(x, 20); mutation(x);
    const r = evaluatePersonalCapitalEnvelope(x, NOW);
    assert.equal(r.status, "PROPOSED");
    assert.equal(r.budget?.eligibleCapitalAmount, 100);
    assert.equal(r.budget?.profitEvidence, "UNAVAILABLE");
    assert.equal(r.budget?.settledNetTradingPnlAmount, null);
  }
});

test("USDT tier conversion is explicit and never assumed to be one USD", () => {
  const x = input(101); changeScope(x, { accountCurrency: "USDT" });
  x.snapshot.accountToUsdRate = 0.99;
  x.snapshot.conversionEvidenceId = "observed-usdt-usd-17";
  const r = evaluatePersonalCapitalEnvelope(x, NOW);
  assert.equal(r.budget?.tier, "UP_TO_100_USD");
  assert.equal(r.budget?.eligibleCapitalAmount, 101);
  assert.ok(Math.abs(r.budget!.eligibleCapitalUsd - 99.99) < 1e-8);
  x.snapshot.accountToUsdRate = NaN;
  assert.equal(evaluatePersonalCapitalEnvelope(x, NOW).status, "WAIT");
});

test("all hard monetary caps include pending and uncertain reservations", () => {
  const x = input();
  x.approval.hardPerTradeRiskAmount = 0.4;
  assert.equal(evaluatePersonalCapitalEnvelope(x, NOW).budget?.newEntryRiskAmount, 0.4);
  x.approval.hardPortfolioRiskAmount = 1;
  x.snapshot.openRiskAmount = 0.3; x.snapshot.pendingRiskAmount = 0.3; x.snapshot.uncertainRiskAmount = 0.2;
  assert.ok(evaluatePersonalCapitalEnvelope(x, NOW).budget!.newEntryRiskAmount <= 0.2);
  x.approval.hardDailyLossAmount = 1; x.snapshot.dailyLossUsedAmount = 0.9;
  assert.ok(evaluatePersonalCapitalEnvelope(x, NOW).budget!.newEntryRiskAmount <= 0.1);
  x.snapshot.dailyLossUsedAmount = 1;
  assert.equal(evaluatePersonalCapitalEnvelope(x, NOW).status, "PAUSE");
});

test("provider position support remains tighter than an upper capital tier", () => {
  const x = input(1500); x.snapshot.supportedMaximumPositions = 1;
  assert.equal(evaluatePersonalCapitalEnvelope(x, NOW).budget?.maximumConcurrentPositions, 1);
  x.snapshot.activeOrReservedPositionCount = 1;
  assert.ok(evaluatePersonalCapitalEnvelope(x, NOW).reasonCodes.includes("PERSONAL_POSITION_CAPACITY_REACHED"));
  x.snapshot.exposureComplete = false;
  assert.equal(evaluatePersonalCapitalEnvelope(x, NOW).budget, null);
});

test("used margin, pending margin and the explicit free-margin reserve all reduce the proposal", () => {
  const x = input();
  assert.equal(evaluatePersonalCapitalEnvelope(x, NOW).budget?.newEntryMarginBudgetAmount, 20);
  x.snapshot.usedMargin = 4; x.snapshot.reservedMarginAmount = 3;
  assert.equal(evaluatePersonalCapitalEnvelope(x, NOW).budget?.newEntryMarginBudgetAmount, 13);
  x.snapshot.freeMargin = 28;
  assert.equal(evaluatePersonalCapitalEnvelope(x, NOW).budget?.newEntryMarginBudgetAmount, 5);
  x.snapshot.freeMargin = 20;
  assert.ok(evaluatePersonalCapitalEnvelope(x, NOW).reasonCodes.includes("PERSONAL_MARGIN_RESERVE_REQUIRED"));
});

test("a complete source-bound candidate selects the least sufficient crypto leverage and still cannot authorize execution", () => {
  const x = input(), c = candidate(x);
  const r = assessPersonalCapitalCandidate(x, c, NOW);
  assert.equal(r.status, "PROPOSED");
  assert.equal(r.candidate?.selectedLeverage, 3);
  assert.ok(r.candidate!.estimatedInitialMarginAmount! + c.costReserveAmount <= r.budget!.newEntryMarginBudgetAmount);
  assert.ok(c.proposed.notionalAmount / 2 + c.costReserveAmount > r.budget!.newEntryMarginBudgetAmount);
  assert.equal(r.candidate?.proposedQuantity, 1);
  assert.equal(r.candidate?.proposedRiskAmountIncludingCosts, 0.5);
  assert.equal(r.executionAuthority, false);
  assert.ok(r.requiredPreflight.includes("PROVIDER_LIQUIDATION_OR_STOP_OUT_HEADROOM"));
  assert.ok(r.requiredPreflight.includes("ATOMIC_RISK_MARGIN_AND_EXPOSURE_RESERVATION"));
});

test("whole-plan minimum all-in loss can make a small account ineligible despite ample provider leverage", () => {
  const x = input(), c = candidate(x);
  c.minimumExecutable.riskAmountIncludingCosts = 2;
  c.proposed.riskAmountIncludingCosts = 2.5;
  const r = assessPersonalCapitalCandidate(x, c, NOW);
  assert.equal(r.status, "SKIP");
  assert.ok(r.reasonCodes.includes("MINIMUM_EXECUTABLE_RISK_EXCEEDS_BUDGET"));
  assert.equal(r.candidate?.minimumAllInLossAmount, 2);
  assert.equal(r.candidate?.minimumRiskAffordable, false);
  assert.equal(r.candidate?.selectedLeverage, null);
});

test("runner minimum and proposed child quantities must preserve the declared fraction and venue steps", () => {
  const x = input(), c = candidate(x);
  c.management = { kind: "TP1_THEN_RUNNER", tp1Fraction: 0.5 };
  c.minimumExecutable = { quantity: 0.2, notionalAmount: 10, riskAmountIncludingCosts: 0.1,
    children: [{ role: "TP1", quantity: 0.1, notionalAmount: 5.2 }, { role: "TP2", quantity: 0.1, notionalAmount: 5.4 }] };
  c.proposed.children = [{ role: "TP1", quantity: 0.5, notionalAmount: 26 }, { role: "TP2", quantity: 0.5, notionalAmount: 27 }];
  assert.equal(assessPersonalCapitalCandidate(x, c, NOW).status, "PROPOSED");
  c.proposed.children = [{ role: "TP1", quantity: 0.4, notionalAmount: 26 }, { role: "TP2", quantity: 0.6, notionalAmount: 27 }];
  assert.ok(assessPersonalCapitalCandidate(x, c, NOW).reasonCodes.includes("PROVIDER_QUANTITY_OR_EXIT_FRACTION_RECALCULATION_REQUIRED"));
  c.minimumExecutable.children = [{ role: "TP1", quantity: 0.05, notionalAmount: 5.2 }, c.minimumExecutable.children[1]];
  assert.ok(assessPersonalCapitalCandidate(x, c, NOW).reasonCodes.includes("MINIMUM_EXECUTABLE_CHILD_ORDERS_INVALID"));
});

test("closing-order minima and a missing target child cannot be silently dropped", () => {
  const x = input(), c = candidate(x);
  c.minimumClosingNotionalAmount = 6;
  assert.equal(assessPersonalCapitalCandidate(x, c, NOW).status, "SKIP");
  c.minimumClosingNotionalAmount = 0;
  c.management = { kind: "TP1_THEN_RUNNER", tp1Fraction: 0.5 };
  assert.equal(assessPersonalCapitalCandidate(x, c, NOW).status, "SKIP");
});

test("fees remain inside risk and margin budgets rather than being added after authorization", () => {
  const x = input(), c = candidate(x);
  c.proposed.riskAmountIncludingCosts = 0.51;
  const r = assessPersonalCapitalCandidate(x, c, NOW);
  assert.equal(r.status, "REDUCE_REQUIRED");
  assert.ok(r.reasonCodes.includes("CAPITAL_RISK_RECALCULATION_REQUIRED"));
  assert.equal(r.candidate?.selectedLeverage, null);
});

test("owner leverage ceilings and provider brackets reduce a proposal instead of increasing loss risk", () => {
  const x = input(), c = candidate(x);
  x.approval.maximumCryptoLeverage = 2;
  let r = assessPersonalCapitalCandidate(x, c, NOW);
  assert.equal(r.status, "REDUCE_REQUIRED");
  assert.ok(Math.abs(r.candidate!.maximumNotionalAtPermittedLeverage! - 39.8) < 1e-8);
  assert.equal(r.budget?.newEntryRiskAmount, 0.5);
  x.approval.maximumCryptoLeverage = 10;
  if (c.margin.kind === "LINEAR_CRYPTO") c.margin.bracketMaximumNotionalAmount = 45;
  r = assessPersonalCapitalCandidate(x, c, NOW);
  assert.equal(r.status, "REDUCE_REQUIRED");
  assert.equal(r.candidate?.maximumNotionalAtPermittedLeverage, 45);
});

test("fractional leverage grids select the lowest sufficient representable value", () => {
  const x = input(), c = candidate(x);
  if (c.margin.kind === "LINEAR_CRYPTO") c.margin.leverageStep = 0.5;
  const r = assessPersonalCapitalCandidate(x, c, NOW);
  assert.equal(r.candidate?.selectedLeverage, 3);
  c.proposed.notionalAmount = 49;
  const less = assessPersonalCapitalCandidate(x, c, NOW);
  assert.equal(less.candidate?.selectedLeverage, 2.5);
  assert.ok(49 / 2 + 0.1 > less.budget!.newEntryMarginBudgetAmount);
});

test("MT5 keeps real account leverage and uses supplied broker margin rather than a crypto leverage change", () => {
  const x = input(); changeScope(x, { provider: "MT5_PERSONAL", environment: "DEMO" });
  x.snapshot.accountLeverage = 500;
  const c = candidate(x);
  c.margin = { kind: "MT5_PRECONFIGURED", providerCalculatedMarginAmount: 12, evidenceId: "terminal-order-calc-17" };
  let r = assessPersonalCapitalCandidate(x, c, NOW);
  assert.equal(r.status, "PROPOSED");
  assert.equal(r.candidate?.selectedLeverage, 500);
  assert.equal(r.candidate?.leverageAction, "KEEP_ACCOUNT_LEVERAGE");
  assert.equal(r.candidate?.estimatedInitialMarginAmount, 12);
  c.margin.providerCalculatedMarginAmount = 25;
  r = assessPersonalCapitalCandidate(x, c, NOW);
  assert.equal(r.status, "REDUCE_REQUIRED");
  assert.equal(r.candidate?.selectedLeverage, 500);
});

test("candidate scope, snapshot, cost/minimum evidence and freshness cannot be borrowed from another setup", () => {
  for (const mutate of [
    (c: PersonalCapitalCandidate) => { c.scope.customerId = "other-customer"; },
    (c: PersonalCapitalCandidate) => { c.accountSnapshotId = "old-snapshot"; },
    (c: PersonalCapitalCandidate) => { c.observedAt = "2026-12-14T11:59:40.000Z"; },
    (c: PersonalCapitalCandidate) => { c.costEvidenceId = ""; },
    (c: PersonalCapitalCandidate) => { c.minimumExecutableEvidenceId = ""; },
    (c: PersonalCapitalCandidate) => { c.planHash = ""; },
    (c: PersonalCapitalCandidate) => { c.proposed.riskAmountIncludingCosts = NaN; },
  ]) {
    const x = input(), c = candidate(x); mutate(c);
    const r = assessPersonalCapitalCandidate(x, c, NOW);
    assert.equal(r.status, "WAIT");
    assert.equal(r.candidate, null);
    assert.equal(r.executionAuthority, false);
  }
});

test("current gross and reserved notional impose a separate exposure ceiling", () => {
  const x = input(), c = candidate(x);
  x.snapshot.grossNotionalAmount = 960; x.snapshot.reservedNotionalAmount = 10;
  const r = assessPersonalCapitalCandidate(x, c, NOW);
  assert.equal(r.budget?.newEntryNotionalBudgetAmount, 30);
  assert.equal(r.status, "REDUCE_REQUIRED");
  assert.ok(r.reasonCodes.includes("CAPITAL_NOTIONAL_RECALCULATION_REQUIRED"));
});

test("inputs are not mutated and all returned data can be persisted without credentials or authority", () => {
  const x = input(), c = candidate(x);
  const original = JSON.stringify({ x, c });
  const r = assessPersonalCapitalCandidate(x, c, NOW);
  assert.equal(JSON.stringify({ x, c }), original);
  const persisted = JSON.parse(JSON.stringify(r));
  assert.equal(persisted.scope.accountId, "account-a");
  assert.equal(persisted.candidate.opportunityId, c.opportunityId);
  assert.equal(persisted.candidate.planHash, c.planHash);
  assert.equal(persisted.executionAuthority, false);
  assert.equal(persisted.schema, "personal-capital-envelope/v1");
});

test("Prop accounts and malformed approval limits cannot inherit the Personal envelope", () => {
  const prop = input() as any; prop.scope.accountType = "PROP_INSTANT";
  assert.equal(evaluatePersonalCapitalEnvelope(prop, NOW).status, "WAIT");
  for (const mutate of [
    (x: PersonalCapitalInput) => { x.approval.riskPerTradePct = 0; },
    (x: PersonalCapitalInput) => { x.approval.profitReinvestmentFraction = 1.01; },
    (x: PersonalCapitalInput) => { x.approval.hardPerTradeRiskAmount = Infinity; },
    (x: PersonalCapitalInput) => { x.approval.maximumConcurrentPositions = 100000; },
  ]) {
    const x = input(); mutate(x);
    assert.equal(evaluatePersonalCapitalEnvelope(x, NOW).budget, null);
  }
});

test("a loss offset by an unallocated deposit cannot restore the principal when the profit ledger is unavailable", () => {
  const x = input();
  // Reconciled provider history: original 100, closed loss 20, external deposit 20.
  x.snapshot.balance = 100; x.snapshot.equity = 100;
  x.snapshot.principalEvidence!.principalCapAmount = 80;
  const capped = evaluatePersonalCapitalEnvelope(x, NOW);
  assert.equal(capped.budget?.eligibleCapitalAmount, 80);
  assert.equal(capped.budget?.newEntryRiskAmount, 0.4);
  assert.equal(capped.budget?.settledNetTradingPnlAmount, null);
  x.snapshot.principalEvidence = null;
  const unknownCashflows = evaluatePersonalCapitalEnvelope(x, NOW);
  assert.equal(unknownCashflows.status, "WAIT");
  assert.equal(unknownCashflows.budget, null);
  assert.ok(unknownCashflows.reasonCodes.includes("CAPITAL_PRINCIPAL_CASHFLOW_RECONCILIATION_REQUIRED"));
});

test("the daily ceiling reserves simultaneous open, pending and uncertain stop losses", () => {
  const x = input(1000);
  x.approval.hardDailyLossAmount = 10;
  x.snapshot.dailyLossUsedAmount = 4;
  x.snapshot.openRiskAmount = 3; x.snapshot.pendingRiskAmount = 1; x.snapshot.uncertainRiskAmount = 1;
  const r = evaluatePersonalCapitalEnvelope(x, NOW);
  assert.equal(r.budget?.dailyRiskRemainingAmount, 1);
  assert.equal(r.budget?.newEntryRiskAmount, 1);
  assert.ok(x.snapshot.dailyLossUsedAmount + r.budget!.reservedRiskAmount + r.budget!.newEntryRiskAmount <= 10);
  x.snapshot.uncertainRiskAmount = 2;
  assert.equal(evaluatePersonalCapitalEnvelope(x, NOW).status, "PAUSE");
});

test("explicit timezone offsets describe the same evidence instant without depending on process timezone", () => {
  const x = input();
  x.snapshot.observedAt = "2026-12-14T15:00:15.000+03:00";
  x.snapshot.principalEvidence!.observedAt = "2026-12-14T12:00:15.000Z";
  assert.equal(evaluatePersonalCapitalEnvelope(x, NOW).status, "PROPOSED");
  x.snapshot.principalEvidence!.baselineId = "other-baseline";
  assert.equal(evaluatePersonalCapitalEnvelope(x, NOW).status, "WAIT");
});

test("withdrawn gains and non-trading debits cannot be restored by replacement deposits", () => {
  for (const row of [
    { deposits: 100, withdrawals: 100, adjustment: 0, retained: 0, capital: 100 },
    { deposits: 100, withdrawals: 0, adjustment: -100, retained: 0, capital: 100 },
    { deposits: 150, withdrawals: 150, adjustment: 0, retained: -50, capital: 50 },
  ]) {
    const x = input();
    settled(x, 100, row.deposits, row.withdrawals, row.adjustment);
    assert.equal(x.snapshot.balance, 200);
    const r = evaluatePersonalCapitalEnvelope(x, NOW);
    assert.equal(r.budget?.profitEvidence, "VERIFIED_SETTLED_NET");
    assert.equal(r.budget?.settledNetTradingPnlAmount, 100);
    assert.equal(r.budget?.retainedNetAfterWithdrawalsAmount, row.retained);
    assert.equal(r.budget?.eligibleCapitalAmount, row.capital);
    assert.equal(r.budget?.reinvestedProfitAmount, 0);
    assert.equal(r.budget?.principalAfterReconciledReductionsAmount, row.capital);
  }
});
