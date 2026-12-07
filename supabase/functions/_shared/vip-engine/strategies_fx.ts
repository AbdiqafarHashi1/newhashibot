import { adx, atr, body, bullish, closes, completeWindow, day, ema, high, low, mean, pivots, rsi, sign, volume, vwap } from './indicators.ts';
import { WIDTH, type Context, type Strategy } from './types.ts';

const channel = 'vip_forex_gold';
const clock = (c: Context) => (c.at - WIDTH['15m'] - day(c.at - WIDTH['15m'])) / 60_000;
const reclaim = (c: Context, threshold: number) => c.b.close > threshold;
const levelText = (c: Context, n: number) => `${c.direction === 'LONG' ? 'above' : 'below'} ${Number((n * sign(c.direction)).toPrecision(9))}`;
const squeeze = (rows: Context['rows']) => {
  const values = closes(rows.slice(-20)), center = mean(values);
  const dev = 2 * Math.sqrt(mean(values.map(x => (x - center) ** 2)));
  const basis = ema(rows, 20), width = 1.5 * atr(rows, 20);
  return { upper: center + dev, inside: center + dev < basis + width && center - dev > basis - width };
};

export const strategiesFx: readonly Strategy[] = [
  {
    id: 'FX-1', channel, tf: '15m', regime: 'RANGE', reversal: true, triggerBars: 1,
    setup(c) {
      const t = clock(c), start = t >= 420 && t < 570 ? 420 : t >= 750 && t < 930 ? 750 : undefined;
      if (start === undefined || !(adx(c.bars('1h')) < c.params.adx)) return;
      const end = day(c.b.at - WIDTH['15m']) + start * 60_000;
      const box = completeWindow(c.p, end - 4 * WIDTH['1h'], end, WIDTH['15m']);
      const level = low(box);
      if (box.length && c.b.low < level - 0.2 * c.atr)
        return { level, entry: level, invalidation: c.b.low, rule: `15m sweep or next close ${levelText(c, level)}` };
    },
    confirm(c, s) {
      if (adx(c.bars('1h')) < c.params.adx && reclaim(c, s.level)) return Math.min(s.invalidation, c.b.low);
    },
  },
  {
    id: 'FX-2', channel, tf: '1h', regime: 'TREND_ORDER_BLOCK',
    setup(c) {
      const h = c.bars('4h');
      if (!(ema(h, 20) > ema(h, 50) && ema(h, 50) > ema(h, 200) && adx(h) > c.params.adx)) return;
      for (let i = h.length - 1; i >= Math.max(14, h.length - 60); i--) {
        const impulse = h[i], prior = h.slice(0, i);
        if (!(impulse.close - impulse.open > 1.5 * atr(prior) && impulse.close > high(prior.slice(-10)))) continue;
        const block = prior.findLast(b => b.close < b.open);
        if (!block || c.at <= impulse.at || c.p.some(b => b.at > impulse.at && b.close < block.low)) return;
        if (c.b.low <= block.high && c.b.high >= block.low && c.b.close >= block.low)
          return { level: block.low, entry: c.b.close, invalidation: block.low, thesisAt: impulse.at,
            rule: c.direction === 'LONG' ? 'Bullish 1h close with RSI crossing above 45' : 'Bearish 1h close with RSI crossing below 55' };
        return;
      }
    },
    invalid: (c, s) => c.b.close < s.level,
    confirm(c, s) {
      const h = c.bars('4h');
      if (ema(h, 20) > ema(h, 50) && ema(h, 50) > ema(h, 200) && adx(h) > c.params.adx &&
          bullish(c.b) && rsi(c.p) <= 45 && rsi(c.rows) > 45) return s.invalidation;
    },
  },
  {
    id: 'FX-3', channel, tf: '15m', regime: 'ASIAN_RANGE_BREAKOUT', volume: 1.5,
    setup(c) {
      const t = clock(c), start = day(c.b.at - WIDTH['15m']);
      if (t < 420 || t >= 660) return;
      const box = completeWindow(c.p, start, start + 7 * WIDTH['1h'], WIDTH['15m']);
      const level = high(box);
      if (box.length && level - low(box) < 1.5 * atr(c.bars('1d')) &&
          c.b.close > level + 0.2 * c.atr && volume(c.rows) > c.params.volume)
        return { level, entry: c.b.close, invalidation: level, rule: `15m retest within 0.15 ATR of ${level * sign(c.direction)} and close in setup direction` };
    },
    confirm(c, s, age) {
      if (age > 0 && Math.abs(c.b.low - s.level) <= 0.15 * c.atr && bullish(c.b)) return c.b.low;
    },
  },
  {
    id: 'FX-4', channel, tf: '15m', regime: 'VOLATILITY_SQUEEZE', volume: 1.5,
    setup(c) {
      const h = c.bars('1h');
      if (!(h.at(-1) && h.at(-1)!.close > ema(h, 50))) return;
      const windows = Array.from({ length: 6 }, (_, i) => c.rows.slice(0, c.rows.length - i));
      if (!windows.every(w => squeeze(w).inside)) return;
      const level = squeeze(c.rows).upper;
      return { level, entry: level, invalidation: ema(c.rows, 20), rule: 'First 15m directional Bollinger breakout close with qualifying relative volume' };
    },
    invalid: (c) => c.b.close > squeeze(c.rows).upper && volume(c.rows) <= c.params.volume,
    confirm(c, _s, age) {
      const h = c.bars('1h');
      if (age > 0 && h.at(-1) && h.at(-1)!.close > ema(h, 50) &&
          c.b.close > squeeze(c.rows).upper && volume(c.rows) > c.params.volume) return ema(c.rows, 20);
    },
  },
  {
    id: 'FX-5', channel, tf: '15m', regime: 'VWAP_REVERSION', reversal: true, triggerBars: 1,
    setup(c) {
      const t = clock(c);
      const start = t < 420 ? 0 : t < 570 ? 420 : t >= 750 && t < 930 ? 750 : undefined;
      if (start === undefined || !(adx(c.bars('1h')) < c.params.adx)) return;
      const session = completeWindow(c.rows, day(c.b.at - WIDTH['15m']) + start * 60_000, c.at, WIDTH['15m']);
      const { value, deviation } = vwap(session);
      if (session.length < 2 || !(c.b.close < value - 2.5 * deviation && rsi(c.rows) < 25)) return;
      return { level: value, entry: c.b.open, invalidation: c.b.low, rule: 'Next 15m engulfing close in setup direction toward session VWAP' };
    },
    confirm(c, s, age) {
      const prev = c.p.at(-1);
      if (age === 1 && clock(c) !== 420 && clock(c) !== 750 && clock(c) !== 0 &&
          (clock(c) < 570 || clock(c) >= 750 && clock(c) < 930) && prev && bullish(c.b) && !bullish(prev) &&
          c.b.close > prev.open && c.b.open <= prev.close && c.b.close <= s.level)
        return Math.min(s.invalidation, c.b.low);
    },
  },
  {
    id: 'FX-6', channel, symbol: 'XAUUSD', tf: '1h', regime: 'DXY_DIVERGENCE', reversal: true,
    setup(c) {
      const gold = pivots(c.bars('4h').slice(-15), 'low').slice(-2);
      const dollar = pivots(c.dxy.slice(-15), 'high').slice(-2);
      const swings = pivots(c.p.slice(-40), 'high');
      const lowerHigh = swings.findLast((b, i) => i > 0 && b.high < swings[i - 1].high);
      if (gold.length !== 2 || dollar.length !== 2 || !lowerHigh || gold[1].low >= gold[0].low ||
          dollar[1].high > dollar[0].high || c.b.close > lowerHigh.high) return;
      return { level: lowerHigh.high, entry: lowerHigh.high, invalidation: gold[1].low, thesisAt: gold[1].at,
        rule: `1h structure shift close ${levelText(c, lowerHigh.high)}` };
    },
    invalid: (c, s) => c.b.low < s.invalidation,
    confirm: (c, s, age) => age > 0 && reclaim(c, s.level) ? s.invalidation : undefined,
  },
];
