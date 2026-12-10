import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { cryptoUniverse } from '../../../supabase/functions/_shared/vip-engine/arbitration_engine.ts';
import { settledFunding } from '../../../supabase/functions/_shared/vip-engine/runtime.ts';
import { advance, initialState, type EngineInput } from '../../../supabase/functions/_shared/vip-engine/state_manager.ts';
import { strategiesCrypto } from '../../../supabase/functions/_shared/vip-engine/strategies_crypto.ts';
import { WIDTH, type Bar, type Market, type Timeframe } from '../../../supabase/functions/_shared/vip-engine/types.ts';

const [directory, output] = process.argv.slice(2);
if (!directory || !output) throw Error('Expected prepared archive directory and output JSON');
const meta = JSON.parse(readFileSync(join(directory, 'catalog.json'), 'utf8'));
const frames = Object.keys(WIDTH) as Timeframe[];
type ArchiveBar = Bar & { turnover?: number };
type FrameMap = Record<Timeframe, ArchiveBar[]>;
type Settlement = { symbol: string; fundingTime: number; fundingRate: string };
type Source = { bars: FrameMap; funding: Settlement[]; indices: Record<Timeframe, number>; fundingIndex: number };
const sources = new Map<string, Source>();
for (const symbol of meta.sources as string[]) {
  const data = JSON.parse(gunzipSync(readFileSync(join(directory, symbol + '.json.gz'))).toString());
  const bars = {} as FrameMap;
  const indices = {} as Record<Timeframe, number>;
  for (const tf of frames) {
    bars[tf] = data.bars[tf].map(([at, open, high, low, close, volume, turnover]: number[]) =>
      ({ at, open, high, low, close, volume, turnover }));
    indices[tf] = 0;
  }
  const funding = data.funding.map(([fundingTime, fundingRate]: [number, string]) => ({ symbol, fundingTime, fundingRate }));
  sources.set(symbol, { bars, indices, funding, fundingIndex: 0 });
}
const counts = () => ({
  quarters: 0, unavailable_channel: 0, symbols: {} as Record<string, number>,
  watch: {} as Record<string, number>, trigger: {} as Record<string, number>,
  watches_by_strategy: {} as Record<string, number>, triggers_by_strategy: {} as Record<string, number>,
  max_watch_score: {} as Record<string, number>, lifecycle: {} as Record<string, number>,
  reference_outcome: {} as Record<string, number>, reference_net_wins: 0, reference_closes: 0, reference_net_r: 0,
  highest_history_count: 0, confirmed_by_nairobi_day: {} as Record<string, number>,
  emitted: [] as Array<{ kind: string; id: string; at: number }>,
});
const totals = { warmup: counts(), august: counts() };
function increment(count: Record<string, number>, key: string) { count[key] = (count[key] ?? 0) + 1; }
const channels = new Set(['vip_crypto'] as const);
const noChannels = new Set<never>();
let state = initialState();
for (let at = meta.from; at < meta.until; at += WIDTH['15m']) {
  const count = at < meta.score_from ? totals.warmup : totals.august;
  count.quarters++;
  const month = new Date(at).toISOString().slice(0, 7);
  const day = new Date(at + 3 * WIDTH['1h']).toISOString().slice(0, 10);
  count.confirmed_by_nairobi_day[day] ??= 0;
  const present = new Set<string>();
  const tickers = [];
  const members = new Set<string>(meta.members[month]);
  for (const [symbol, s] of sources) {
    for (const tf of frames) while (s.indices[tf] < s.bars[tf].length && s.bars[tf][s.indices[tf]].at <= at) s.indices[tf]++;
    while (s.fundingIndex < s.funding.length && s.funding[s.fundingIndex].fundingTime <= at) s.fundingIndex++;
    const quarter = s.bars['15m'][s.indices['15m'] - 1];
    if (members.has(symbol) && quarter?.at === at && (quarter.turnover ?? 0) > 0) {
      present.add(symbol);
      tickers.push({ symbol, quoteVolume: quarter.turnover! });
    }
  }
  const eligible = new Set(cryptoUniverse(tickers, present).filter(s => present.has(s)));
  for (const symbol of eligible) increment(count.symbols, symbol);
  const tracked = [...Object.values(state.pending), ...Object.values(state.active)].map(p => p.symbol);
  const markets: Market[] = [];
  let complete = eligible.size > 0;
  for (const symbol of new Set([...eligible, ...tracked])) {
    const s = sources.get(symbol)!;
    const bars: Market['bars'] = {};
    for (const tf of frames) {
      if (!eligible.has(symbol) && tf !== '15m') continue;
      const end = s.indices[tf];
      if (!end || s.bars[tf][end - 1].at !== Math.floor(at / WIDTH[tf]) * WIDTH[tf]) {
        complete = false;
        continue;
      }
      bars[tf] = s.bars[tf].slice(Math.max(0, end - 240), end);
    }
    const funding = eligible.has(symbol)
      ? settledFunding(s.funding.slice(Math.max(0, s.fundingIndex - 2), s.fundingIndex), symbol, at) : undefined;
    markets.push({ symbol, bars, funding });
  }
  if (!complete) count.unavailable_channel++;
  const onDecision: EngineInput['onDecision'] = ({ stage, strategy, decision, score }) => {
    increment(count[stage], decision);
    if (stage === 'watch') {
      increment(count.watches_by_strategy, strategy);
      count.max_watch_score[strategy] = Math.max(count.max_watch_score[strategy] ?? 0, score);
    } else increment(count.triggers_by_strategy, strategy);
  };
  const batch = advance(state, { at, markets, publication: true, publishChannels: complete ? channels : noChannels,
    selectedStrategies: strategiesCrypto, universe: eligible, cost: (_symbol, entry) => entry * 0.0016, onDecision,
    onOutcome: trade => {
      count.reference_closes++;
      count.reference_net_r += trade.r;
      if (trade.r > 0) count.reference_net_wins++;
    } });
  state = batch.state;
  for (const event of batch.events) {
    increment(count.lifecycle, event.signal_status);
    const id = event.signal_status === 'CONDITIONAL' ? event.conditional_id : event.parent_conditional_id;
    count.emitted.push({ kind: event.signal_status, id, at });
    if (event.signal_status === 'CONFIRMED') count.confirmed_by_nairobi_day[day]++;
  }
  for (const result of batch.results) increment(count.reference_outcome, result.outcome);
  for (const history of Object.values(state.edge)) count.highest_history_count = Math.max(count.highest_history_count, history.length);
}
const receipt = { input_sha256: meta.input_sha256, from: meta.from, score_from: meta.score_from, until: meta.until,
  default_budget: 10, canonical_round_trip_bps: 16, connected_delivery: null, subscriber_fills: null, ...totals };
const encoded = JSON.stringify(receipt, null, 2) + '\n';
if (existsSync(output) && readFileSync(output, 'utf8') !== encoded) throw Error('Frozen scanner audit differs');
writeFileSync(output, encoded);
console.log(JSON.stringify({ august: totals.august.watch, triggers: totals.august.trigger, events: totals.august.lifecycle,
  quarters: totals.august.quarters, reference_closes: totals.august.reference_closes }));
