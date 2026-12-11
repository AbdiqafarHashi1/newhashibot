import { readFileSync } from 'node:fs';
import { evaluateLaunchFamily } from '../../../supabase/functions/_shared/launch-strategy-families.ts';
import { evaluateMissionCrypto } from '../../../supabase/functions/_shared/mission1-crypto-candidates.ts';
import type { StrategyCandle, StrategyEvaluationContext } from '../../../supabase/functions/_shared/professional-strategies.ts';

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number; qv: number };
type Input = { first: number; last: number; frames: Record<string, Bar[]> };
const input: Input = JSON.parse(readFileSync(0, 'utf8'));
const width = 4 * 3_600_000;
const offers = [];

for (const [symbol, bars] of Object.entries(input.frames)) {
  let prefix: StrategyCandle[] = [];
  for (const [i, bar] of bars.entries()) {
    if (i && bars[i - 1].t + width !== bar.t) prefix = [];
    prefix.push({ symbol, market_type: 'crypto', timeframe: '4h', open_time: new Date(bar.t).toISOString(),
      open: bar.o, high: bar.h, low: bar.l, close: bar.c, volume: bar.v, quote_volume: bar.qv,
      source: 'BINANCE_USDM_PUBLIC_API', instrument_type: 'USDT_PERPETUAL' });
    const at = bar.t + width;
    if (prefix.length < 200 || at < input.first || at >= input.last) continue;
    const ctx: StrategyEvaluationContext = { symbol, market: 'crypto', timeframe: '4h',
      evaluated_at: new Date(at).toISOString(), candles: prefix };
    const tested = [
      ['swing_pullback', evaluateLaunchFamily(ctx, 'trend_pullback', 48, 1.5, 5)],
      ['swing_continuation', evaluateMissionCrypto(ctx, 'crypto.m1-swing-continuation-4h-v1')],
    ] as const;
    for (const [family, rule] of tested) {
      if (rule.status !== 'candidate') continue;
      offers.push({ family, at, symbol, side: rule.direction === 'buy' ? 1 : -1,
        entry: rule.entry_low, stop: rule.stop_loss, target: rule.tp2 });
    }
  }
}
process.stdout.write(JSON.stringify(offers));
