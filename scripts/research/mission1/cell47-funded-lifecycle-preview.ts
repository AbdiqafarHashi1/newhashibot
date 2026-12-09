/** Cash and risk calculations for the offline V2 Funded comparison. */
const startingCapital = 25_000;
const secondsPerDay = 86_400;
const epsilon = 1e-7;

export function mayRequestModeledReward(now: number, cycleStart: number, entryDays: readonly number[]): boolean {
  return now - cycleStart >= 30 * secondsPerDay || new Set(entryDays).size >= 15;
}

export function modeledRewardDebit(
  bookedNet: number,
  liquidatableNet: number,
  expectedFlatBalance: number,
  reserveFloor: number,
  minimumProfit: number,
  retentionFraction: number,
): number {
  const distributable = Math.min(bookedNet, liquidatableNet);
  if (distributable < minimumProfit - epsilon) return 0;
  const debit = Math.min(distributable * (1 - retentionFraction), expectedFlatBalance - reserveFloor);
  return debit >= 0.0075 * startingCapital - epsilon ? debit : 0;
}

export function additionalStopBudget(budget: number, committed: number, requested: number): number {
  return Math.min(requested, Math.max(0, budget - committed));
}
