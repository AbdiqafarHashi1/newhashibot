import { adx, atr, body, bullish, completeWindow, day, ema, high, low, rsi, sign, volume } from './indicators.ts';
import { WIDTH, type Context, type Strategy } from './types.ts';

const channel = 'vip_crypto';
const ribbon = (bars: Context['rows']) => [8, 13, 21, 34].map(p => ema(bars, p));
const narrow = (bars: Context['rows']) => {
  const values = ribbon(bars);
  return (Math.max(...values) - Math.min(...values)) / Math.abs(bars.at(-1)?.close ?? 0) <= 0.005;
};
const week = (t: number) => day(t) - ((new Date(t).getUTCDay() + 6) % 7) * WIDTH['1d'];
const text = (c: Context, price: number) => `${c.direction === 'LONG' ? 'above' : 'below'} ${Number((price * sign(c.direction)).toPrecision(9))}`;
const fundingValid = (c: Context) => Boolean(c.funding && c.funding.intervalHours === 8 &&
  c.funding.at <= c.at && c.at - c.funding.at < 8 * WIDTH['1h'] &&
  c.funding.rate * sign(c.direction) < -0.0003 && c.b.close > ema(c.bars('4h'), 200));

export const strategiesCrypto: readonly Strategy[] = [
  {
    id: 'CR-1', channel, tf: '15m', regime: 'LIQUIDATION_RECLAIM', reversal: true, volume: 2.5, triggerBars: 1,
    setup(c) {
      const prior = c.bars('1h').filter(b => b.at <= c.at - WIDTH['15m']).slice(-24);
      const level = Math.min(...prior.map(b => b.close));
      const wick = Math.min(c.b.open, c.b.close) - c.b.low;
      if (prior.length === 24 && prior.at(-1)!.at - prior[0].at === 23 * WIDTH['1h'] &&
          c.b.low < level && volume(c.rows) > c.params.volume && wick > 0 && wick >= 2 * body(c.b))
        return { level, entry: level, invalidation: c.b.low,
          rule: `Next 15m close ${text(c, level)} with candle polarity in setup direction` };
    },
    confirm: (c, s, age) => age === 1 && bullish(c.b) && c.b.close > s.level ? s.invalidation : undefined,
  },
  {
    id: 'CR-2', channel, tf: '4h', regime: 'FAIR_VALUE_GAP',
    setup(c) {
      const daily = c.bars('1d');
      if (!(daily.at(-1) && daily.at(-1)!.close > ema(daily, 50))) return;
      for (let i = c.p.length - 1; i >= Math.max(15, c.p.length - 60); i--) {
        const [first, impulse, last] = c.p.slice(i - 2, i + 1);
        if (!(first.high < last.low && body(impulse) > 1.2 * atr(c.p.slice(0, i - 1)))) continue;
        if (c.p.slice(i + 1).some(b => b.close < first.high)) continue;
        if (c.b.low <= last.low && c.b.close >= first.high)
          return { level: first.high, ceiling: last.low, entry: Math.max(c.b.close, first.high), invalidation: first.high,
            thesisAt: last.at, rule: '4h rejection close in the directional outer 30% of candle range' };
      }
    },
    invalid: (c, s) => c.b.close < s.level,
    confirm(c, s) {
      const daily = c.bars('1d');
      if (daily.at(-1) && daily.at(-1)!.close > ema(daily, 50) && c.b.close >= s.level &&
          c.b.high > c.b.low && (c.b.close - c.b.low) / (c.b.high - c.b.low) >= 0.70) return s.invalidation;
    },
  },
  {
    id: 'CR-3', channel, tf: '1h', regime: 'MONDAY_RANGE', reversal: true, triggerBars: 1,
    setup(c) {
      const opened = c.at - WIDTH['1h'], start = week(opened);
      if (opened < start + WIDTH['1d'] || opened >= start + 4 * WIDTH['1d']) return;
      const monday = completeWindow(c.p, start, start + WIDTH['1d'], WIDTH['1h']);
      const level = low(monday);
      if (monday.length && c.b.low < level - 0.2 * c.atr)
        return { level, entry: level, invalidation: c.b.low, rule: `Sweep or next 1h close ${text(c, level)}` };
    },
    confirm: (c, s) => c.b.close > s.level ? Math.min(c.b.low, s.invalidation) : undefined,
  },
  {
    id: 'CR-4', channel, tf: '15m', regime: 'FUNDING_FLUSH', reversal: true, volume: 1.5,
    setup(c) {
      if (!fundingValid(c)) return;
      const level = high(c.p.slice(-3));
      return { level, entry: level, invalidation: low(c.rows.slice(-5)),
        rule: '15m close beyond prior three candles in setup direction with qualifying relative volume' };
    },
    confirm(c) {
      if (fundingValid(c) && c.b.close > high(c.p.slice(-3)) && volume(c.rows) > c.params.volume)
        return low(c.rows.slice(-5));
    },
  },
  {
    id: 'CR-5', channel, tf: '4h', regime: 'DONCHIAN_BREAKOUT', volume: 1.5, fixedStopAtr: 2,
    setup(c) {
      if (c.p.length < 55 || !(adx(c.rows) > c.params.adx && c.b.close > ema(c.rows, 200))) return;
      const level = high(c.p.slice(-55));
      if (c.b.high >= level - 0.25 * c.atr && c.b.low <= level + 0.25 * c.atr)
        return { level, entry: level, invalidation: level, rule: `4h close beyond the prior 55-bar channel (currently ${text(c, level)}) with qualifying relative volume` };
    },
    confirm(c, s) {
      if (adx(c.rows) > c.params.adx && c.b.close > ema(c.rows, 200) && c.b.close > high(c.p.slice(-55)) &&
          volume(c.rows) > c.params.volume) return s.invalidation;
    },
  },
  {
    id: 'CR-6', channel, tf: '1h', regime: 'RIBBON_COMPRESSION', volume: 2,
    setup(c) {
      if (!Array.from({ length: 8 }, (_, i) => narrow(c.rows.slice(0, c.rows.length - i))).every(Boolean)) return;
      const levels = ribbon(c.rows), level = Math.max(...levels);
      return { level, entry: level, invalidation: Math.min(...levels),
        rule: '1h close beyond EMA ribbon with qualifying relative volume and directional RSI 55–72' };
    },
    confirm(c, _s, age) {
      const levels = ribbon(c.rows), strength = rsi(c.rows);
      if (age > 0 && c.b.close > Math.max(...levels) && volume(c.rows) > c.params.volume &&
          strength >= 55 && strength <= 72) return Math.min(...levels);
    },
  },
];
