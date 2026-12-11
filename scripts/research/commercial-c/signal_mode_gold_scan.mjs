import { writeFileSync } from 'node:fs';
import { candles, observed, unpack, evaluateNativeControls } from './native.mjs';
import { goldMomentumAt, goldMomentumSignal } from '../../../supabase/functions/_shared/vip-engine/forex-gold-momentum.ts';
import { advance, initialState } from '../../../supabase/functions/_shared/vip-engine/state_manager.ts';
import { WIDTH } from '../../../supabase/functions/_shared/vip-engine/types.ts';

const input = unpack(process.argv[2]), symbol = 'XAUUSD', key = 'gold.native-momentum-60-24-2-5';
const source = candles(symbol, input.series[symbol]);
const native = evaluateNativeControls(input, { XAUUSD: [key] });
const hourly = observed(source, 60);
const fiveMin = new Set(source.map(b => Date.parse(b.open_time)));
const quarters = observed(source, 15).filter(b => [0, 5, 10].every(offset => fiveMin.has(Date.parse(b.open_time) + offset * 60000)));
const bars = (rows, width) => rows.map(b => ({ at: Date.parse(b.open_time) + width, open: b.open, high: b.high, low: b.low,
  close: b.close, volume: b.volume, askLow: b.ask_low }));
const minutes = bars(quarters, WIDTH['15m']), hours = bars(hourly, WIDTH['1h']);
const scanned = [], sourceOffers = [], counts = {};
let state = initialState(), h = 0, m = 0;
for (let at = input.start * 60000; at < input.end * 60000; at += WIDTH['15m']) {
  while (h < hours.length && hours[h].at <= at) h++;
  while (m < minutes.length && minutes[m].at <= at) m++;
  const closed = { '15m': minutes.slice(Math.max(0, m - 240), m), '1h': hours.slice(Math.max(0, h - 240), h) };
  if (closed['15m'].at(-1)?.at !== at && closed['1h'].at(-1)?.at !== at) continue;
  const goldMomentum = hours[h - 1]?.at === at ? goldMomentumAt(hourly.slice(Math.max(0, h - 240), h), at) : undefined;
  if (goldMomentum) sourceOffers.push(goldMomentum);
  const step = advance(state, { at, markets: [{ symbol, bars: closed, goldMomentum }], selectedStrategies: [goldMomentumSignal],
    calendar: { observedAt: at, events: [] }, publication: false,
    onStage(stage) { counts[stage] = (counts[stage] ?? 0) + 1; }, onReferencePlan(plan) { scanned.push(plan); } });
  state = step.state;
}
writeFileSync(process.argv[3], JSON.stringify({ ...native, sourceOffers, scanned, counts }));
