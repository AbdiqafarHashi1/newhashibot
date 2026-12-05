import { readFileSync } from 'node:fs';
import { metrics, type Outcome } from '../../supabase/functions/_shared/vip-engine/arbitration_engine.ts';
import { optimize } from '../../supabase/functions/_shared/vip-engine/optimizer.ts';
import { advance, assetClass, initialState, strategies, type EngineInput } from '../../supabase/functions/_shared/vip-engine/state_manager.ts';
import { WIDTH, type Bar, type Calendar, type Market } from '../../supabase/functions/_shared/vip-engine/types.ts';

type ReplayMarket = Omit<Market, 'funding'> & { funding?: NonNullable<Market['funding']>[]; roundTripBps?: number };
type Replay = { from: number; until: number; markets: ReplayMarket[]; calendar?: Calendar[] };
type Window = Parameters<typeof optimize>[0][number];

function history<T>(rows: readonly T[], time: (row: T) => number, at: number, limit: number) {
  let low = 0, high = rows.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (time(rows[middle]) <= at) low = middle + 1;
    else high = middle;
  }
  return rows.slice(Math.max(0, low - limit), low);
}

export function replayWindows(input: Replay) {
  if (![input.from, input.until].every(n => Number.isSafeInteger(n) && n > 0 && n % WIDTH['15m'] === 0) ||
      input.from >= input.until || !input.markets.length) throw Error('REPLAY_RANGE_AND_MARKETS_REQUIRED');
  const checked = <T>(rows: readonly T[], time: (row: T) => number) => {
    if (rows.some((r, i) => !Number.isSafeInteger(time(r)) || i > 0 && time(r) <= time(rows[i - 1])))
      throw Error('REPLAY_SOURCE_MUST_BE_CHRONOLOGICAL');
  };
  const at = (bar: Bar) => bar.at;
  const costs = new Map<string, number>();
  for (const m of input.markets) {
    const cost = m.roundTripBps ?? 0;
    if (!Number.isFinite(cost) || cost < 0 || costs.has(m.symbol)) throw Error('INVALID_REPLAY_SYMBOL_OR_COST');
    costs.set(m.symbol, cost);
    for (const rows of Object.values(m.bars)) checked(rows, at);
    checked(m.dxy ?? [], at);
    checked(m.funding ?? [], r => r.at);
  }
  checked(input.calendar ?? [], c => c.observedAt);
  const windows: Window[] = [];
  for (let time = input.from; time < input.until; time += WIDTH['15m']) {
    const markets = input.markets.map(m => ({
      symbol: m.symbol, dxy: history(m.dxy ?? [], at, time, 240),
      funding: history(m.funding ?? [], r => r.at, time, 1)[0],
      bars: Object.fromEntries(Object.entries(m.bars).map(([tf, rows]) => [tf, history(rows, at, time, 240)])),
    }));
    windows.push({ at: time, markets, calendar: history(input.calendar ?? [], c => c.observedAt, time, 1)[0],
      cost: (symbol, entry) => entry * (costs.get(symbol) ?? 0) / 10_000 });
  }
  return windows;
}

if (import.meta.main) {
  const [path, mode = 'baseline'] = process.argv.slice(2);
  if (!path || !['baseline', 'optimize'].includes(mode)) throw Error('Usage: node scripts/research/vip-arbitration.ts DATA.json [baseline|optimize]');
  const input = JSON.parse(readFileSync(path, 'utf-8')) as Replay;
  const windows = replayWindows(input);
  let result: unknown;
  if (mode === 'optimize') {
    const classes = [...new Set(input.markets.map(m => assetClass(m.symbol)))];
    result = classes.flatMap(scope => strategies.filter(s => (s.channel === 'vip_crypto') === (scope === 'crypto') &&
      (!s.symbol || input.markets.some(m => m.symbol === s.symbol && assetClass(m.symbol) === scope)))
      .map(s => optimize(windows, s, scope)));
  } else {
    const outcomes = new Map<string, Outcome[]>();
    const onOutcome: EngineInput['onOutcome'] = sample => {
      const results = outcomes.get(sample.strategy) ?? [];
      results.push(sample);
      outcomes.set(sample.strategy, results);
    };
    let state = initialState();
    for (const window of windows) state = advance(state, { ...window, publication: false, onOutcome }).state;
    result = strategies.map(s => ({ strategy: s.id, ...metrics(outcomes.get(s.id) ?? []),
      unresolved: Object.values(state.active).filter(p => p.strategy === s.id && !p.primaryDone).length }));
  }
  console.log(JSON.stringify({ from: new Date(input.from).toISOString(), until: new Date(input.until).toISOString(),
    symbols: input.markets.map(m => m.symbol), mode, result }, (_key, value) =>
      typeof value === 'number' && value === Infinity ? 'Infinity' : value, 2));
}
