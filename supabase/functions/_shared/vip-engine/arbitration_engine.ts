import { body, ema, pivots, sign, volume } from './indicators.ts';
import type { Bar, Channel, Context, Direction, Strategy, Targets } from './types.ts';

export const MIN_QUALITY = 68;
export const DEFAULT_CRYPTO_BUDGET = 10;
export const MAX_CRYPTO_BUDGET = 35;
export const CRYPTO_CORE = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT'] as const;
export const FOREX_UNIVERSE = ['XAUUSD', 'XAGUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'GBPJPY', 'AUDUSD', 'USDCAD', 'EURJPY'] as const;

export function cryptoUniverse(tickers: readonly { symbol: string; quoteVolume: number }[], eligible: ReadonlySet<string>, budget = DEFAULT_CRYPTO_BUDGET) {
  const limit = Number.isSafeInteger(budget) && budget >= CRYPTO_CORE.length && budget <= MAX_CRYPTO_BUDGET
    ? budget : DEFAULT_CRYPTO_BUDGET;
  const candidates = tickers.filter(t => /^[A-Z0-9]+USDT$/.test(t.symbol) && eligible.has(t.symbol) &&
    !(CRYPTO_CORE as readonly string[]).includes(t.symbol) && Number.isFinite(t.quoteVolume) && t.quoteVolume > 100_000_000);
  candidates.sort((a, b) => b.quoteVolume - a.quoteVolume || a.symbol.localeCompare(b.symbol));
  return [...CRYPTO_CORE, ...Array.from(new Set(candidates.map(t => t.symbol))).slice(0, limit - CRYPTO_CORE.length)];
}

export type Outcome = { win: boolean; r: number };
export function metrics(results: readonly Outcome[], netWins = false) {
  // Older crypto rows stored the target-touch flag alongside their actual cost-adjusted R.
  const wins = results.filter(r => netWins ? r.r > 0 : r.win).length;
  const total = results.reduce((sum, r) => sum + r.r, 0);
  const grossProfit = results.reduce((sum, r) => sum + Math.max(r.r, 0), 0);
  const grossLoss = results.reduce((sum, r) => sum + Math.max(-r.r, 0), 0);
  return { count: results.length, winRate: wins / results.length, expectancy: total / results.length,
    profitFactor: grossLoss ? grossProfit / grossLoss : grossProfit ? Infinity : 0 };
}

export function shadowMode(previous: boolean, outcomes: readonly Outcome[], netWins = false) {
  if (outcomes.length < 40) return previous;
  const { winRate, expectancy } = metrics(outcomes.slice(-40), netWins);
  return previous ? !(winRate > 0.65 && expectancy > 0.18) : winRate < 0.60 || expectancy < 0.10;
}

const clamp = (x: number) => Math.max(0, Math.min(1, x));

export function quality(c: Context, strategy: Strategy, entry: number, tp1: number, history: readonly Outcome[]) {
  const h4 = c.bars('4h'), daily = c.bars('1d');
  const edge = metrics(history.slice(-60), strategy.channel === 'vip_crypto');
  const historical = edge.count
    ? (20 * clamp(edge.winRate) + 20 * clamp(edge.expectancy / 0.40)) * edge.count / 60
    : 0;
  const slope4h = ema(h4, 50) - ema(h4.slice(0, -1), 50);
  const slopeDaily = ema(daily, 50) - ema(daily.slice(0, -1), 50);
  // A named reversal module supplies the liquidity thesis. A flat EMA alone never earns alignment.
  const trend = slope4h > 0 && slopeDaily > 0 ? 25 : strategy.reversal && (slope4h < 0 || slopeDaily < 0) ? 10 : 0;
  const conviction = 10 * clamp(volume(c.rows) / 2.5) +
    10 * clamp(c.b.high > c.b.low ? body(c.b) / (c.b.high - c.b.low) : 0);
  const clear = h4.length >= 5 && !pivots(h4.slice(-55), 'high').some(b => b.high > entry && b.high <= tp1);
  return Math.round((historical + trend + conviction + (clear ? 15 : 0)) * 100) / 100;
}

export type Exposure = { channel: Channel; symbol: string; direction: Direction };
export function exposureAllowed(proposed: Exposure, active: readonly Exposure[], btcHourlyReturn: number | undefined) {
  if (proposed.channel === 'vip_forex_gold') {
    const currencies = [proposed.symbol.slice(0, 3), proposed.symbol.slice(3)];
    return currencies.every(currency => active.filter(a => a.channel === proposed.channel &&
      [a.symbol.slice(0, 3), a.symbol.slice(3)].includes(currency)).length < 2);
  }
  if (proposed.symbol === 'BTCUSDT') return true;
  if (proposed.direction === 'LONG' && (btcHourlyReturn === undefined || btcHourlyReturn < -0.015)) return false;
  return active.filter(a => a.channel === proposed.channel && a.symbol !== 'BTCUSDT' &&
    a.direction === proposed.direction).length < 3;
}

export function priceTargets(entry: number, stop: number, direction: Direction, tp1Ratio: number): Targets | undefined {
  const side = sign(direction), risk = side * (entry - stop);
  if (!(risk > 0 && stop > 0 && entry > 0) || !Number.isFinite(risk)) return;
  const tp1 = entry + side * risk * tp1Ratio, tp2 = entry + side * risk * 1.6;
  if (tp2 > 0 && Number.isFinite(tp2)) return { sl: stop, tp1, tp2 };
}

export function btcReturn(hourly: readonly Bar[], at: number) {
  const last = hourly.at(-1), previous = hourly.at(-2);
  if (!last || !previous || at - last.at >= 3_600_000 || last.at - previous.at !== 3_600_000) return;
  return last.close / previous.close - 1;
}
