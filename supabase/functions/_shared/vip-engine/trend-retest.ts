import { ema, high, low } from './indicators.ts';
import { WIDTH, type Channel, type Strategy } from './types.ts';

export type RetestArm = 'baseline' | 'break' | 'shorter';

export function trendRetestRule(channel: Channel, swing: boolean, arm: RetestArm = 'baseline'): Strategy {
  const crypto = channel === 'vip_crypto';
  const targetR = swing ? { baseline: 2, break: 2.5, shorter: 1.5 }[arm] : { baseline: 1.25, break: 1.5, shorter: 1 }[arm];
  const holdMinutes = swing ? { baseline: 36, break: 48, shorter: 24 }[arm] * 60 : arm === 'shorter' ? 45 : 60;
  return {
    id: swing ? 'FX-H1-TREND-RETEST' : crypto ? 'CR-EMA-SCALP' : 'FX-EMA-SCALP',
    channel, tf: swing ? '1h' : '15m', triggerBars: 1, fxPairsOnly: !crypto,
    regime: swing ? 'H4_TREND_BREAKOUT_RETEST' : 'EMA_TREND_PULLBACK',
    signalMode: { targetR, holdMinutes, zoneR: .35, stop: 'source' },
    setup(c) {
      const b = c.b;
      if (!swing && !crypto) {
        const hour = new Date(c.at).getUTCHours();
        if (hour < 7 || hour >= 17) return;
      }
      if (swing) {
        const higher = c.bars('4h').slice(-2);
        if (higher.length !== 2 || higher[1].at - higher[0].at !== WIDTH['4h'] ||
            c.at - higher[1].at >= WIDTH['4h'] || higher[1].close <= higher[0].close) return;
        const broken = high(c.p.slice(-7, -1)), drive = c.p.at(-1)!;
        if (!(drive.close > broken && b.low <= broken && b.close >= broken)) return;
      } else {
        // Bound the EMA seed identically for research and the live 240-bar feed.
        const prior = c.p.slice(-32);
        if (prior.length < 21 || c.atr / Math.abs(b.close) < (crypto ? .003 : .00045)) return;
        const fast = ema(prior, 9), slow = ema(prior, 21);
        if (!(fast > slow && fast > ema(prior.slice(0, -1), 9) && b.low <= fast && b.close >= slow && b.close < b.open)) return;
      }
      const stop = Math.min(low([c.p.at(-1)!, b]) - .15 * c.atr, b.close - c.atr);
      return { entry: b.close, invalidation: stop, level: arm === 'break' ? b.high : (b.high + b.low) / 2,
        rule: 'Wait for the next closed ' + (swing ? 'H1' : 'M15') + ' candle to hold the stop and reclaim the watch ' +
          (arm === 'break' ? 'extreme' : 'midpoint') + (swing ? ' in the higher-timeframe trend direction.' : ' and fast EMA in the trend direction.') };
    },
    confirm(c, s, age) {
      if (age !== 1 || c.b.low <= s.invalidation || c.b.close <= c.b.open || c.b.close <= s.level) return;
      if (!swing && c.b.close <= ema(c.rows.slice(-32), 9)) return;
      return Math.min(s.invalidation, c.b.close - c.atr);
    },
  };
}
