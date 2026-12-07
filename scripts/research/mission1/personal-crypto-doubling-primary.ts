import { readFileSync } from 'node:fs';
import { evaluateLaunchFamily } from '../../../supabase/functions/_shared/launch-strategy-families.ts';
import type { StrategyCandle } from '../../../supabase/functions/_shared/professional-strategies.ts';

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number; qv: number };
const data = JSON.parse(readFileSync(0, 'utf8')) as {
  start: number; end: number; frames: Record<string, { '4h': Bar[] }>;
};
const width = 14_400_000;
const primary = 'crypto.launch-trend-pullback-48-1.5-5';
const signals = [];

for (const [symbol, frames] of Object.entries(data.frames)) {
  const candles: StrategyCandle[] = frames['4h'].map(bar => ({
    symbol, market_type: 'crypto', timeframe: '4h', open_time: new Date(bar.t).toISOString(),
    open: bar.o, high: bar.h, low: bar.l, close: bar.c, volume: bar.v, quote_volume: bar.qv,
    source: 'BINANCE_USDM_PUBLIC_API', instrument_type: 'USDT_PERPETUAL',
  }));
  for (let i = 199; i < candles.length; i++) {
    const at = frames['4h'][i].t + width;
    if (at < data.start || at >= data.end) continue;
    const result = evaluateLaunchFamily({
      symbol, market: 'crypto', timeframe: '4h', candles: candles.slice(0, i + 1),
      evaluated_at: new Date(at).toISOString(),
    }, 'trend_pullback', 48, 1.5, 5);
    if (result.status !== 'candidate') continue;
    signals.push({
      strategy_id: primary, symbol, timeframe: '4h', at, side: result.direction === 'buy' ? 1 : -1,
      reference: result.entry_low, stop: result.stop_loss, tp1: result.tp1, target: result.tp2,
      maximum_hold_ms: 192 * width, partial_fraction: 0,
    });
  }
}
console.log(JSON.stringify(signals));
