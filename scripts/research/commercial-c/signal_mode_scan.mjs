// Replay one dealer symbol through the scanner's actual conditional and cooldown state.
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { advance, initialState } from '../../../supabase/functions/_shared/vip-engine/state_manager.ts';
import { halfHourBars, signalModeStrategies } from '../../../supabase/functions/_shared/vip-engine/forex-signal-mode.ts';
import { WIDTH } from '../../../supabase/functions/_shared/vip-engine/types.ts';

const { start, end, symbol, bars } = JSON.parse(gunzipSync(readFileSync(process.argv[2])));
const series = Object.fromEntries(Object.entries(bars).map(([tf, rows]) => [tf,
  rows.map(([at, open, high, low, close, volume, askLow]) => ({ at, open, high, low, close, volume, askLow }))]));
series['30m'] = halfHourBars(series['15m']);
const rules = signalModeStrategies.filter(r => process.argv[4] === 'hour' ? r.id === 'FX-SESSION-HOUR' : r.id !== 'FX-SESSION-HOUR');
const frames = Object.keys(series), cursor = {}, events = [], counts = {};
let state = initialState();
for (let at = start; at < end; at += WIDTH['15m']) {
  const closed = {};
  for (const tf of frames) {
    let i = cursor[tf] ?? 0;
    while (i < series[tf].length && series[tf][i].at <= at) i++;
    cursor[tf] = i;
    closed[tf] = series[tf].slice(Math.max(0, i - (tf === '1h' && process.argv[4] === 'hour' ? 240 : 64)), i);
  }
  if (!Object.values(closed).some(rows => rows.at(-1)?.at === at)) continue;
  const result = advance(state, { at, markets: [{ symbol, bars: closed }], selectedStrategies: rules,
    publication: false, calendar: { observedAt: at, events: [] },
    onStage(stage, _symbol, strategy) {
      const funnel = counts[strategy] ??= {};
      funnel[stage] = (funnel[stage] ?? 0) + 1;
    },
    onReferencePlan(plan) {
      const { entryWindow: window, ...reference } = plan;
      if (window.exit_ms >= end) return;
      events.push({ ...reference, ...window });
    },
  });
  state = result.state;
}
writeFileSync(process.argv[3], JSON.stringify({ counts, events }));
