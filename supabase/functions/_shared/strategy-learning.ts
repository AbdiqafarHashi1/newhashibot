import type { StrategyCandidate, StrategyFamily, StrategyTrack } from './strategy-gpt-candidates.ts';

type Group = {track: StrategyTrack; family: StrategyFamily; n: number};
export type LearningBrief = {
  schema: 'signal-learning/v1'; asOf: number;
  rows: (Group & {bucket: string; version: 'prior' | 'current'; wins: number; meanR: number; wideDelta: number; splitDelta: number})[];
  priorities: (Group & {days: number; symbols: number; trainN: number; testN: number; trainR: number; testR: number})[];
};
const keys = (x: any, list: string): boolean => !!x && typeof x === 'object' && !Array.isArray(x)
  && Object.keys(x).sort().join(' ') === list;
const count = (v: number) => Number.isSafeInteger(v) && v >= 0 && v <= 10_000_000;
const metric = (v: number) => Number.isFinite(v) && Math.abs(v) <= 1000;
const group = (x: Group) => ['SCALP', 'INTRADAY', 'SWING'].includes(x.track)
  && ['FAILED_BREAKOUT', 'TREND_PULLBACK', 'BREAKOUT_RETEST'].includes(x.family) && count(x.n) && x.n > 0;

// Only numerical aggregates with known group labels may cross the prompt boundary.
export function validLearning(x: any, now: number): x is LearningBrief {
  return keys(x, 'asOf priorities rows schema') && x.schema === 'signal-learning/v1' && Number.isSafeInteger(x.asOf)
    && now >= x.asOf && now - x.asOf <= 36 * 3600000
    && Array.isArray(x.rows) && x.rows.length <= 72 && x.rows.every((r: any) =>
      keys(r, 'bucket family meanR n splitDelta track version wideDelta wins') && group(r)
      && ['published','held','local','reward'].includes(r.bucket) && ['prior','current'].includes(r.version)
      && count(r.wins) && r.wins <= r.n && [r.meanR,r.wideDelta,r.splitDelta].every(metric))
    && Array.isArray(x.priorities) && x.priorities.length <= 9 && x.priorities.every((r: any) =>
      keys(r, 'days family n symbols testN testR track trainN trainR') && group(r)
      && [r.days,r.symbols,r.trainN,r.testN].every(count) && r.n >= 30 && r.days >= 7 && r.symbols >= 3
      && r.trainN >= 10 && r.testN >= 10 && r.trainN + r.testN === r.n
      && [r.trainR, r.testR].every(v => metric(v) && v > 0));
}

// A small, bounded change in review order. All normal checks still run.
export function learningPriority(x: unknown, c: StrategyCandidate, now: number): number {
  return c.market === 'crypto' && c.evidence.spacingModel === 'range-wick/v1' && validLearning(x, now)
    && x.priorities.some(r => r.family === c.strategyId && r.track === c.track) ? 1 : 0;
}
