import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { flowFeatures, flowWatches, confirmFlow, flowRegimeAllows, FLOW_FAMILIES, type FlowWatch,
  type FlowFamily } from '../../../supabase/functions/_shared/vip-engine/signal_mode_flow.ts';
import { WIDTH, type Bar, type Market } from '../../../supabase/functions/_shared/vip-engine/types.ts';
import { advance, initialState } from '../../../supabase/functions/_shared/vip-engine/state_manager.ts';

const [stage, file] = process.argv.slice(2);
if (stage === 'route') {
  const { prices, watches } = JSON.parse(readFileSync(0, 'utf8')) as {
    prices: [number, number][]; watches: { watch_at: number; family: FlowFamily; id: string; side: number }[];
  };
  const btc = prices.map(([at, close]) => ({ at, close } as Bar));
  let i = 0;
  const allowed = [];
  for (const w of watches.sort((a, b) => a.watch_at - b.watch_at)) {
    while (i < btc.length && btc[i].at <= w.watch_at) i++;
    if (flowRegimeAllows(w.family, w.side, btc.slice(Math.max(0, i - 13), i), w.watch_at)) allowed.push(w.id);
  }
  process.stdout.write(JSON.stringify(allowed));
} else if (stage === 'parity') {
  const { history, first, end } = JSON.parse(gunzipSync(readFileSync(file)).toString()) as {
    history: Record<string, { perp: number[][]; spot: number[][]; quarters: number[][] }>; first: number; end: number;
  };
  function index(rows: number[][]) {
    return new Map(rows.map(([at, open, high, low, close, volume, quoteVolume, buyQuote]) =>
      [at, { at, open, high, low, close, volume, quoteVolume, buyQuote }]));
  }
  const sources = Object.entries(history).map(([symbol, h]) => ({
    symbol, perp: index(h.perp), spot: index(h.spot), quarters: index(h.quarters),
  }));
  const result = [];
  let pending: FlowWatch[] = [];
  let state = initialState();
  const admissions: string[] = [], lifecycle: Record<string, number> = {}, outcomes: Record<string, number> = {};
  for (let at = first; at < end; at += WIDTH['15m']) {
    const markets: Market[] = sources.map(s => {
      const clock = at % WIDTH['1h'] ? [] : Array.from({ length: 74 }, (_, i) => at - (73 - i) * WIDTH['1h']);
      const quarter = s.quarters.get(at);
      return { symbol: s.symbol, bars: { '1h': clock.flatMap(t => s.perp.get(t) ?? []), '15m': quarter ? [quarter] : [] },
        spotHours: clock.flatMap(t => s.spot.get(t) ?? []) };
    });
    const batch = advance(state, { at, markets, selectedStrategies: [], publication: true, signalMode: { mode: 'SHADOW' } });
    state = batch.state;
    for (const e of batch.events) {
      lifecycle[e.signal_status] = (lifecycle[e.signal_status] ?? 0) + 1;
      if (e.signal_status === 'CONFIRMED') admissions.push(e.parent_conditional_id);
    }
    for (const r of batch.results) outcomes[r.outcome] = (outcomes[r.outcome] ?? 0) + 1;
    if (at % WIDTH['1h']) continue;
    const panel = flowFeatures(markets, at);
    for (const w of pending) {
      const confirmed = confirmFlow(w, panel, at);
      if (confirmed) result.push({ ...confirmed, confirmedAt: at });
    }
    pending = flowWatches(panel, at, FLOW_FAMILIES);
  }
  process.stdout.write(JSON.stringify({ proposals: result, admissions, lifecycle, outcomes,
    open: Object.keys(state.active).length, pending: Object.keys(state.signalPending ?? {}).length }));
} else throw Error('Expected parity or route');
