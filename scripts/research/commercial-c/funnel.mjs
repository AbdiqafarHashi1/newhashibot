// Historical quote proxy through the unchanged six strategy callbacks and the shipping VIP state machine.
import { writeFileSync } from 'node:fs';
import { advance, initialState } from '../../../supabase/functions/_shared/vip-engine/state_manager.ts';
import { FOREX_UNIVERSE } from '../../../supabase/functions/_shared/vip-engine/arbitration_engine.ts';
import { WIDTH } from '../../../supabase/functions/_shared/vip-engine/types.ts';
import { candles, observed, unpack } from './native.mjs';

const input = unpack(process.argv[2]);
const source = FOREX_UNIVERSE.map(symbol => {
  const rows = candles(symbol, input.series[symbol]);
  const frames = Object.fromEntries(Object.entries(WIDTH).map(([tf, ms]) => {
    const data = observed(rows, ms / 60000).map(b => ({at: Date.parse(b.open_time) + ms, open:b.open,
      high:b.high, low:b.low, close:b.close, volume:b.volume}));
    return [tf, {data, index:0}];
  }));
  return {symbol,frames};
});
const arms = ['absent_calendar', 'fixture_no_news'];
const states = arms.map(() => initialState());
const report = arms.map(() => ({checks:{}, by_rule:{}, ids:{}, windows:0, missing_current_m15:0,
  fx6_h1_windows_without_dxy:0, closed_reference_outcomes:0, events:[], inactive_dates:[]}));
const seen = arms.map(() => new Map());
const incr = (o, k) => { o[k] = (o[k] ?? 0) + 1; };
for (let at = input.start * 60000; at < input.end * 60000; at += WIDTH['15m']) {
  const markets = source.map(({symbol,frames}) => {
    const bars = {};
    for (const [tf, f] of Object.entries(frames)) {
      while (f.index < f.data.length && f.data[f.index].at <= at) f.index++;
      bars[tf] = f.data.slice(Math.max(0, f.index - 240), f.index);
    }
    return {symbol, bars};
  });
  if (!markets.some(m => m.bars['15m'].at(-1)?.at === at)) continue;
  for (const [i, arm] of arms.entries()) {
    const r = report[i];
    r.windows++;
    r.missing_current_m15 += markets.filter(m => m.bars['15m'].at(-1)?.at !== at).length;
    if (markets.find(m => m.symbol === 'XAUUSD').bars['1h'].at(-1)?.at === at) r.fx6_h1_windows_without_dxy++;
    const run = advance(states[i], { at, markets, publication: true,
      calendar: i ? {observedAt:at, events:[]} : undefined,
      publishChannels:new Set(i ? ['vip_forex_gold'] : []),
      onOutcome: () => { r.closed_reference_outcomes++; },
      onStage(stage,symbol,strategy,id) {
        incr(r.checks, stage);
        const byRule = (r.by_rule[strategy] ??= {});
        incr(byRule, stage);
        if (id) {
          if (!seen[i].has(stage)) seen[i].set(stage, new Set());
          seen[i].get(stage).add(id);
        }
      },
    });
    states[i] = run.state;
    r.events.push(...run.events);
  }
}
for (const [i,r] of report.entries()) {
  r.ids = Object.fromEntries([...seen[i]].map(([s,ids]) => [s,[...ids].sort()]));
  r.pending_at_end = Object.keys(states[i].pending).length;
  r.active_at_end = Object.keys(states[i].active).length;
  delete r.inactive_dates;
}
writeFileSync(process.argv[3], JSON.stringify(Object.fromEntries(arms.map((s,i) => [s,report[i]]))));

