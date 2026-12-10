import { calculateActiveIndicators } from '../active-validation-runtime.ts';
import { BROKER_FAMILY_CANDIDATES, brokerFamilyId, evaluateBrokerFamily } from '../broker-strategy-families.ts';
import type { StrategyCandle } from '../professional-strategies.ts';
import { sign } from './indicators.ts';
import { WIDTH, type Market, type Strategy } from './types.ts';

const nativeRule = BROKER_FAMILY_CANDIDATES.find(rule => brokerFamilyId(rule) === 'gold.native-momentum-60-24-2-5')!;

/** The frozen source supplies its own momentum trigger, recursive seed, venue checks and stop. */
export function goldMomentumAt(candles: readonly StrategyCandle[], at: number): Market['goldMomentum'] {
  const closed = candles.filter(b => Date.parse(b.open_time) + WIDTH['1h'] <= at).slice(-240);
  if (closed.length < 100) return;
  const candidate = evaluateBrokerFamily({ market: 'forex', symbol: 'XAUUSD', timeframe: '1h',
    candles: closed, indicators: calculateActiveIndicators(closed), evaluated_at: new Date(at).toISOString() }, nativeRule);
  if (candidate.status === 'candidate') return { at, direction: candidate.direction === 'buy' ? 'LONG' : 'SHORT',
    entry: candidate.entry_low, stop: candidate.stop_loss };
}

export const goldMomentumSignal: Strategy = {
  id: 'FX-GOLD-H1-MOMENTUM', symbol: 'XAUUSD', channel: 'vip_forex_gold', tf: '1h', regime: 'HOURLY_MOMENTUM',
  triggerBars: 1, signalMode: { targetR: .75, zoneR: .35, holdMinutes: 120, stop: 'source' },
  setup(c) {
    const source = c.goldMomentum, side = sign(c.direction);
    if (source?.at !== c.at || source.direction !== c.direction || source.entry * side !== c.b.close) return;
    return { level: c.b.close, entry: c.b.close, invalidation: source.stop * side,
      rule: 'H1 momentum crossed the threshold at the closed Gold candle.' };
  },
  confirm(_c, s, age) { if (age === 0) return s.invalidation; },
};
