import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { brokerFamilyId, BROKER_FAMILY_CANDIDATES, evaluateBrokerFamily } from '../../../supabase/functions/_shared/broker-strategy-families.ts';
import { closedAggregate } from '../../../supabase/functions/_shared/regime-opportunities.ts';
import { consecutiveMarketBars } from '../../../supabase/functions/_shared/conditional-market.ts';

const controls = {
  GBPUSD: ['forex.native-rsi2-15-48-2-5-gbpusd-h24-v0.0008'],
  USDJPY: ['forex.native-band-reentry-60-12-2-5'],
  XAUUSD: ['gold.native-momentum-15-48-2-5','gold.native-momentum-60-24-2-5','gold.native-band-reentry-15-48-3-5'],
};
export const unpack = path => JSON.parse(gunzipSync(readFileSync(path)));
export function candles(symbol, compact) {
  return compact.map(([t,open,high,low,close,ask_open,ask_high,ask_low,ask_close,volume]) => ({
    symbol, market_type: 'forex', timeframe: '5m', source: 'EXNESS_BROKER_BID_ASK',
    open_time: new Date(t * 60000).toISOString(), open, high, low, close, ask_open, ask_high, ask_low, ask_close, volume,
  }));
}

// Gold's prior native study retained partially observed session-edge buckets. Retain original bid/ask extrema.
export function observed(rows, width) {
  const series = [];
  for (const r of rows) {
    const t = Math.floor(Date.parse(r.open_time) / (width * 60000)) * width * 60000;
    const stamp = new Date(t).toISOString();
    const b = series.at(-1);
    if (!b || b.open_time !== stamp) {
      series.push({...r, timeframe: width === 15 ? '15m' : width === 60 ? '1h' : width === 240 ? '4h' : '1d', open_time: stamp});
    } else {
      b.high = Math.max(b.high,r.high);
      b.low = Math.min(b.low,r.low);
      b.ask_high = Math.max(b.ask_high,r.ask_high);
      b.ask_low = Math.min(b.ask_low,r.ask_low);
      b.close = r.close;
      b.ask_close = r.ask_close;
      b.volume += r.volume;
    }
  }
  return series;
}

export function evaluateNativeControls(input, selected = controls) {
  const events = [], stats = {};
  for (const [symbol, ids] of Object.entries(selected)) {
    const all = candles(symbol, input.series[symbol]);
    for (const id of ids) {
      const rule = BROKER_FAMILY_CANDIDATES.find(c => brokerFamilyId(c) === id);
      if (!rule) throw Error(id);
      const width = rule.minutes * 60000;
      const bars = symbol === 'XAUUSD' ? observed(all, rule.minutes)
        : closedAggregate(all, rule.minutes, new Date(input.end * 60000).toISOString());
      const counts = {closes:0, warm:0, raw:0, reasons:{}};
      stats[id] = counts;
      let prefix = [];
      for (const b of bars) {
        const open = Date.parse(b.open_time), at = open + width;
        if (prefix.length && !consecutiveMarketBars(symbol, Date.parse(prefix.at(-1).open_time), open, width, b.source)) prefix = [];
        prefix.push(b);
        if (at < input.start * 60000 || at >= input.end * 60000) continue;
        counts.closes++;
        if (prefix.length < 100) continue;
        counts.warm++;
        const r = evaluateBrokerFamily({market:'forex',symbol,timeframe:b.timeframe,candles:prefix,evaluated_at:new Date(at).toISOString()},rule);
        if (r.status !== 'candidate') {
          counts.reasons[r.rejection_reason] = (counts.reasons[r.rejection_reason] ?? 0) + 1;
          continue;
        }
        counts.raw++;
        events.push({symbol,id,at:at/60000,side:r.direction === 'buy' ? 1 : -1,entry:r.entry_low,stop:r.stop_loss,target:r.tp1});
      }
    }
  }
  return {stats,events};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  writeFileSync(process.argv[3], JSON.stringify(evaluateNativeControls(unpack(process.argv[2]))));
}
