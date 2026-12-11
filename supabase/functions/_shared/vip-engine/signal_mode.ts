import { WIDTH, type Bar, type Direction, type Market } from './types.ts';
import { directional, high, low, sign } from './indicators.ts';

// Dated ten-contract liquidity panel used in the subscriber replay.
export const SIGNAL_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', '1000PEPEUSDT', 'XRPUSDT',
  'DOGEUSDT', 'SUIUSDT', 'ADAUSDT', 'AAVEUSDT', 'TAOUSDT'] as const;
export const SIGNAL_FRAMES = {
  'SM-trend-pullback': '30m', 'SM-range-rotation': '1h', 'SM-session-break': '15m',
  'SM-inside-flag': '1h', 'SM-failed-extreme': '4h',
} as const;
export type SignalFamily = keyof typeof SIGNAL_FRAMES;
export const SIGNAL_FAMILIES = Object.keys(SIGNAL_FRAMES) as SignalFamily[];
// Independent release decisions are explicit. Research receipts and scanner settings cannot grant one.
export const RELEASED_SIGNAL_FAMILIES: readonly SignalFamily[] = Object.freeze([]);
const Q = WIDTH['15m'];
export type SignalWatch = {
  id: string; family: SignalFamily; symbol: string; direction: Direction; at: number;
  entry: number; low: number; high: number; stop: number; target: number; atr: number;
  efficiency: number; aligned: boolean; retest?: number;
};

/** Require exact close timestamps. Stale/partial candles and missing history cannot form a setup. */
function window(rows: readonly Bar[], end: number, count: number, width: number) {
  const slice = rows.slice(-count);
  return slice.length === count && slice.every((b, i) => b.at === end - (count - i - 1) * width &&
    [b.open, b.high, b.low, b.close, b.volume].every(Number.isFinite) && b.low > 0 && b.volume > 0 &&
    b.high >= Math.max(b.open, b.close) && b.low <= Math.min(b.open, b.close)) ? slice : [];
}

function halfHours(quarters: readonly Bar[]): Bar[] {
  const bars: Bar[] = [];
  for (let i = 1; i < quarters.length; i++) {
    const a = quarters[i - 1], b = quarters[i];
    if (b.at % (2 * Q) === 0 && a.at + Q === b.at)
      bars.push({ at: b.at, open: a.open, high: Math.max(a.high, b.high), low: Math.min(a.low, b.low),
        close: b.close, volume: a.volume + b.volume });
  }
  return bars;
}

function efficiency(rows: readonly Bar[]) {
  let path = 0;
  for (let i = 1; i < rows.length; i++) path += Math.abs(rows[i].close - rows[i - 1].close);
  return path ? (rows.at(-1)!.close - rows[0].close) / path : 0;
}

function caseFor(family: SignalFamily, rows: readonly Bar[], atr: number) {
  const b = rows.at(-1)!, prior = rows.slice(0, -1);
  switch (family) {
    case 'SM-trend-pullback': {
      const move = prior.slice(-8);
      const middle = (high(move) + low(move)) / 2;
      if (move.at(-1)!.close > middle && b.low <= middle && b.close >= middle && b.close > b.open) {
        return { entry: b.close, stop: Math.min(b.low, low(prior.slice(-2))) - .2 * atr,
          objective: high(move), aligned: (e: number) => e >= .30 };
      }
      break;
    }
    case 'SM-range-rotation': {
      const range = prior.slice(-20), floor = low(range), top = high(range);
      const test = range.findIndex(c => c.low <= floor + .35 * atr);
      if (test < range.length - 3 && top - floor >= 3 * atr && b.low <= floor + .35 * atr &&
          b.close > floor && b.close > b.open && b.close < (floor + top) / 2) {
        return { entry: b.close, stop: Math.min(b.low, floor) - .25 * atr,
          objective: (floor + top) / 2, aligned: (e: number) => Math.abs(e) <= .30 };
      }
      break;
    }
    case 'SM-session-break': {
      const session = Math.floor((b.at - Q) / (8 * WIDTH['1h'])) * 8 * WIDTH['1h'];
      const opening = prior.filter(c => c.at > session && c.at <= session + WIDTH['1h']);
      if (opening.length !== 4 || b.at + Q > session + 8 * WIDTH['1h']) break;
      const level = high(opening), size = level - low(opening);
      if (prior.at(-1)!.close <= level && b.close > level && b.close <= level + .6 * atr &&
          b.close > b.open && size >= atr) {
        return { entry: b.close, stop: Math.min(b.low, level - .35 * atr), objective: level + size,
          retest: level, aligned: (e: number) => e >= -.30 };
      }
      break;
    }
    case 'SM-inside-flag': {
      const [pole, a, flag] = rows.slice(-3);
      if (pole.close - pole.open >= atr && Math.max(a.high, flag.high) <= pole.high &&
          Math.min(a.low, flag.low) >= (pole.high + pole.low) / 2) {
        const entry = Math.max(a.high, flag.high);
        return { entry, stop: Math.min(a.low, flag.low) - .2 * atr, objective: entry + pole.close - pole.open,
          aligned: (e: number) => e >= .30 };
      }
      break;
    }
    case 'SM-failed-extreme': {
      const old = prior.slice(-20, -4), recent = prior.slice(-4), floor = low(old);
      if (low(recent) > floor && b.low < floor && b.close > floor && b.close > (b.high + b.low) / 2) {
        return { entry: b.close, stop: b.low - .15 * atr, objective: (high(old) + floor) / 2,
          aligned: (e: number) => e <= -.20 };
      }
    }
  }
}

/** Pure watch discovery. Market frames contain only closed bars, newest last. */
export function signalWatches(market: Market, at: number, families: readonly SignalFamily[]): SignalWatch[] {
  if (!families.length || !(SIGNAL_SYMBOLS as readonly string[]).includes(market.symbol) || at % Q) return [];
  const quarters = window(market.bars['15m'] ?? [], at, 96, Q);
  const contextEnd = Math.floor(at / WIDTH['4h']) * WIDTH['4h'];
  const context = window(market.bars['4h'] ?? [], contextEnd, 13, WIDTH['4h']);
  const turnover = quarters.reduce((sum, b) => sum + (b.quoteVolume ?? NaN), 0);
  if (!context.length || !Number.isFinite(turnover) || turnover < 20_000_000) return [];
  const regime = efficiency(context);
  const watches: SignalWatch[] = [];
  for (const family of families) {
    const tf = SIGNAL_FRAMES[family];
    const width = tf === '30m' ? 2 * Q : WIDTH[tf];
    if (at % width) continue;
    const input = tf === '30m' ? halfHours(quarters) : market.bars[tf] ?? [];
    const bars = window(input, at, tf === '15m' ? 33 : 21, width);
    if (!bars.length) continue;
    const ranges = bars.slice(-15, -1).map((b, i) => {
      const previous = bars[bars.length - 16 + i].close;
      return Math.max(b.high - b.low, Math.abs(b.high - previous), Math.abs(b.low - previous));
    });
    const atr = ranges.reduce((sum, r) => sum + r, 0) / ranges.length;
    if (!(atr > 0)) continue;
    for (const direction of ['LONG', 'SHORT'] as const) {
      const side = sign(direction);
      const plan = caseFor(family, directional(bars, direction), atr);
      if (!plan) continue;
      const risk = plan.entry - plan.stop;
      // A full exit inside the observed objective. Prevent narrow stops from being dominated by fees.
      const reward = Math.min(plan.objective - plan.entry, 1.6 * risk);
      if (risk < .5 * atr || risk > 3 * atr || reward < risk ||
          reward < .0032 * Math.abs(plan.entry)) continue;
      const entry = plan.entry * side, stop = plan.stop * side, target = (plan.entry + reward) * side;
      if (Math.min(entry, stop, target) <= 0) continue;
      watches.push({ id: ['vip-v1', family, market.symbol, direction, at].join(':'), family, symbol: market.symbol,
        direction, at, entry, low: entry - .35 * risk, high: entry + .35 * risk, stop, target, atr,
        efficiency: regime, aligned: plan.aligned(side * regime),
        ...(plan.retest !== undefined ? { retest: plan.retest * side } : {}) });
    }
  }
  return watches;
}

export function confirmSignalWatch(w: SignalWatch, bar: Bar | undefined, at: number) {
  if (!bar || !window([bar], at, 1, Q).length || at !== w.at + Q) return 'EXPIRED';
  const side = sign(w.direction);
  const adverse = side === 1 ? bar.low : bar.high, favorable = side === 1 ? bar.high : bar.low;
  if (side * (favorable - w.target) >= 0) return 'FRONT_RUN_TP1';
  if (side * (adverse - w.stop) <= 0 || bar.close < w.low || bar.close > w.high ||
      side * (bar.close - bar.open) <= 0 || side * (bar.close - w.entry) < 0) return 'EXPIRED';
  if (w.retest !== undefined && (side * (adverse - w.retest) > 0 || side * (bar.close - w.retest) <= 0))
    return 'EXPIRED';
  return 'CONFIRMED';
}

export function signalReferenceExit(direction: Direction, stop: number, target: number, deadline: number, bar: Bar) {
  const long = direction === 'LONG';
  if (long ? bar.low <= stop : bar.high >= stop)
    return { outcome: 'STOP' as const, price: long ? Math.min(stop, bar.open) : Math.max(stop, bar.open) };
  if (long ? bar.high >= target : bar.low <= target) return { outcome: 'TP1' as const, price: target };
  if (bar.at === deadline) return { outcome: 'TIME_EXIT' as const, price: bar.close };
}

export type EntryChoice = { id: string; symbol: string; direction: Direction };

/** One idea per coin. Opposite confirmations at the same time abstain; same-side ties use the stable ID. */
export function selectSignalEntries<T extends EntryChoice>(candidates: readonly T[], occupied: ReadonlySet<string>): T[] {
  const bySymbol = new Map<string, T[]>();
  for (const c of candidates) {
    if (!occupied.has(c.symbol)) bySymbol.set(c.symbol, [...(bySymbol.get(c.symbol) ?? []), c]);
  }
  return [...bySymbol.keys()].sort().flatMap(symbol => {
    const group = bySymbol.get(symbol)!;
    if (group.some(c => c.direction !== group[0].direction)) return [];
    return [group.reduce((a, b) => a.id < b.id ? a : b)];
  });
}
