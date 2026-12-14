import type {AiConsumerCatalog} from '../ai-consumer-profiles.ts';
import type { SpotPositions, SpotWatch } from './spot-trend.ts';
import { SIGNAL_VERSION } from './release-catalog.ts';
import { consecutiveMarketBars, scheduledBarClosed } from '../conditional-market.ts';
import { btcReturn, exposureAllowed, FOREX_UNIVERSE, MIN_QUALITY, priceTargets, quality, shadowMode,
  type Exposure, type Outcome } from './arbitration_engine.ts';
import { atr, directional, sign } from './indicators.ts';
import { strategiesCrypto } from './strategies_crypto.ts';
import { strategiesFx } from './strategies_fx.ts';
import { advanceSignalChannel, type SignalMode, type TrackedSignalWatch } from './signal_mode_channel.ts';
import { signalReferenceExit } from './signal_mode.ts';
import { signalEntryWindow } from './forex-signal-mode.ts';
import { vipCandidate,type CandidateGate } from './unified-arbitration.ts';
import { signalProfileTermsFit } from '../signal-consumer-profile.ts';
import { WIDTH, type Bar, type Calendar, type CancelReason, type Context, type Direction, type EntryWindow, type LifecycleEvent,
  type Market, type Params, type Setup, type Strategy, type Targets, type Timeframe } from './types.ts';

export const strategies = [...strategiesFx, ...strategiesCrypto];
const HOUR = WIDTH['1h'];
const EXPIRY = 12;
type Pending = Exposure & { id: string; strategy: string; armedAt: number; observationAt: number; age: number;
  setup: Setup; projected: Targets; public: boolean; params: Params };
export type PublishedResult = { setupId: string; outcome: 'TP1' | 'STOP' | 'TIME_EXIT'; closedAt: number; exitPrice?: number }
  | { setupId: string; outcome: 'TP2' | 'RUNNER_STOP'; closedAt: number; exitPrice: number; observedBar: Pick<Bar, 'at'|'open'|'high'|'low'|'close'> }
  | { setupId: string; outcome: 'TIME'; closedAt: number; exitPrice: number }
  | { setupId: string; outcome: 'UNRESOLVED'; closedAt: number; reason:'MISSING_REFERENCE_BARS' };
type Position = Exposure & { strategy: string; entry: number; targets: Targets; openedAt: number;
  lastAt: number; published: boolean; primaryDone: boolean; entryWindow?: EntryWindow; expiresAt?: number; version?: string; frame?: '5m'|'15m' };
export type EngineState = {
  at: number; pending: Record<string, Pending>; active: Record<string, Position>;
  cooldown: Record<string, number>; usedTheses: Record<string, number>; edge: Record<string, Outcome[]>;
  governance: Record<string, { shadow: boolean; trades: Outcome[] }>;
  spotTrend?: SpotPositions;
  spotWatches?: Record<string,SpotWatch>;
  signalPending?: Record<string, TrackedSignalWatch>;
};
export const initialState = (): EngineState => ({
  at: 0, pending: {}, active: {}, cooldown: {}, usedTheses: {}, edge: {}, governance: {},
});
export const assetClass = (symbol: string) => /^XA[UG]USD$/.test(symbol) ? 'metals' : symbol.endsWith('USDT') ? 'crypto' : 'forex';
export const baseline = (strategy: Strategy, symbol: string): Params => ({
  buffer: assetClass(symbol) === 'metals' ? 0.75 : 0.5, volume: strategy.volume ?? 1.5, adx: 25, tp1: 0.85,
});
export type PriceObservation = { symbol: string; from: number; at: number; high: number; low: number; askLow?: number };

/** Pending watches may be cancelled by a genuine price observation before the next candle closes. */
export function observePending(previous: EngineState, quotes: readonly PriceObservation[], publication: boolean) {
  const state = structuredClone(previous);
  const events: LifecycleEvent[] = [];
  let changed = false;
  for (const p of Object.values(state.pending)) {
    const hit = quotes.find(q => q.symbol === p.symbol && q.from >= p.armedAt && q.at >= q.from &&
      q.at >= previous.at && q.at < previous.at + WIDTH['15m'] && Number.isFinite(q.high) &&
      Number.isFinite(q.low) && q.low > 0 && q.high >= q.low &&
      (p.direction === 'LONG' ? q.high >= p.projected.tp1 : p.channel === 'vip_crypto' ? q.low <= p.projected.tp1 :
        q.askLow !== undefined && q.askLow >= q.low && q.askLow <= p.projected.tp1));
    if (!hit) continue;
    changed = true;
    delete state.pending[p.id];
    if (p.public && publication) events.push({ signal_status: 'CANCELLED', parent_conditional_id: p.id,
      symbol: p.symbol, strategy_id: p.strategy, cancel_reason: 'FRONT_RUN_TP1', timestamp_utc: timestamp(hit.at) });
  }
  return { state, events, changed };
}

export type EngineInput = {
  at: number; markets: readonly Market[]; calendar?: Calendar;
  publication?: boolean; publishChannels?: ReadonlySet<Exposure['channel']>; selectedStrategies?: readonly Strategy[]; universe?: ReadonlySet<string>;
  parameters?: (strategy: Strategy, symbol: string) => Params;
  signalMode?: SignalMode; clockWidth?: number; signalModeEntries?: boolean;
  strategyEligible?: (strategy:string,symbol:string)=>boolean;
  candidateGate?:CandidateGate;reviewConditionals?:boolean;consumerCatalog?:AiConsumerCatalog|null;
  /** Older closed crypto bars recovered for active reference positions only. */
  positionHistory?: ReadonlyMap<string, readonly Bar[]>;
  /** Price-unit round trip cost for primary outcome measurement. */
  cost?: (symbol: string, entry: number, exit: number, openedAt: number, closedAt: number) => number | undefined;
  forexCostVersion?: string;
  forexRelease?: (strategy: string, symbol: string) => boolean;
  onReferencePlan?: (plan: { id: string; symbol: string; strategy: string; direction: Direction;
    session?: string; watchAt: number; at: number; entry: number; targets: Targets; entryWindow?: EntryWindow }) => void;
  /** Replay all exact triggers even when they lack published quality evidence. */
  onOutcome?: (sample: Outcome & { symbol: string; strategy: string; openedAt: number; closedAt: number }) => void;
  /** Optional local replay instrumentation. Counts before setup are evaluation windows. */
  onStage?: (stage: string, symbol: string, strategy: string, opportunityId?: string) => void;
  /** Optional offline observer. Decisions are final before a snapshot is emitted. */
  onDecision?: (sample: { stage: 'watch' | 'trigger'; id: string; strategy: string; score: number;
    decision: 'admitted' | 'channel' | 'quality' | 'governance' | 'watch_private' | 'exposure_or_rank' }) => void;
};
const names = (p: Pending) => ({ channel: p.channel, strategy_id: p.strategy, symbol: p.symbol, direction: p.direction });
const timestamp = (t: number) => new Date(t).toISOString();
const key = (symbol: string, id: string) => `${symbol}:${id}`;
const evidenceKey = (base: string, symbol: string, input: EngineInput) =>
  input.forexCostVersion && assetClass(symbol) !== 'crypto' ? `${base}:${input.forexCostVersion}` : base;
const governanceKey = (p: { symbol: string; strategy: string }, input: EngineInput) =>
  evidenceKey(`${p.strategy}:${assetClass(p.symbol)}`, p.symbol, input);
const adjacent = (symbol: string, channel: Exposure['channel'], previous: number, now: number, width: number) =>
  channel === 'vip_crypto' ? now - previous === width :
    consecutiveMarketBars(assetClass(symbol) === 'metals' ? 'XAUUSD' : 'EURUSD',
      previous - width, now - width, width);
const validBar = (b: Bar) => [b.at, b.open, b.high, b.low, b.close, b.volume].every(Number.isFinite) &&
  b.low > 0 && b.volume >= 0 && b.high >= Math.max(b.open, b.close) && b.low <= Math.min(b.open, b.close);

function closedMarket(m: Market, at: number) {
  const bars: Market['bars'] = {};
  for (const tf of Object.keys(WIDTH) as Timeframe[]) {
    const rows = (m.bars[tf] ?? []).filter(b => b.at <= at);
    if (rows.every((b, i) => validBar(b) && (!i || b.at > rows[i - 1].at))) bars[tf] = rows;
  }
  return bars;
}

function context(m: Market, bars: Market['bars'], strategy: Strategy, direction: Direction, at: number, params: Params): Context | undefined {
  if (bars[strategy.tf]?.at(-1)?.at !== at) return;
  const series = new Map<Timeframe, readonly Bar[]>();
  const oriented = (tf: Timeframe) => {
    const cached = series.get(tf);
    if (cached) return cached;
    const rows = directional(bars[tf] ?? [], direction);
    series.set(tf, rows);
    return rows;
  };
  const rows = oriented(strategy.tf), b = rows.at(-1);
  if (!b || b.at !== at || rows.length < 21) return;
  const recent = rows.slice(-21);
  if (recent.some((b, i) => i > 0 && !adjacent(m.symbol, strategy.channel, recent[i - 1].at, b.at, WIDTH[strategy.tf]))) return;
  const a = atr(recent);
  if (!(a > 0)) return;
  const dxy = (m.dxy ?? []).filter(b => b.at <= at);
  return { bars: oriented, dxy: dxy.every((b, i) => validBar(b) && (!i || b.at > dxy[i - 1].at)) &&
    at - (dxy.at(-1)?.at ?? 0) < WIDTH['4h'] * 2 ? directional(dxy, direction) : [],
    rows, p: rows.slice(0, -1), b, at, atr: a, params, direction, goldMomentum: m.goldMomentum, funding: m.funding };
}

function targets(c: Context, strategy: Strategy, entry: number, invalidation: number, ceiling?: number) {
  const side = sign(c.direction);
  if (strategy.signalMode) {
    const stop = strategy.signalMode.stop === 'source' ? invalidation : Math.min(invalidation - .15 * c.atr, entry - .75 * c.atr);
    const primary = entry + strategy.signalMode.targetR * (entry - stop);
    if (!(stop < entry) || ceiling !== undefined && primary > ceiling || !(Math.min(primary * side, stop * side) > 0)) return;
    return { sl: stop * side, tp1: primary * side, tp2: primary * side };
  }
  const stop = strategy.fixedStopAtr !== undefined ? entry - strategy.fixedStopAtr * c.atr :
    invalidation - c.params.buffer * c.atr;
  return priceTargets(entry * side, stop * side, c.direction, c.params.tp1);
}

function newsAllows(calendar: Calendar | undefined, at: number, symbol: string) {
  const window = HOUR / 2;
  return Boolean(calendar && calendar.observedAt <= at && at - calendar.observedAt <= window &&
    !calendar.events.some(e => ['USD', 'EUR', 'GBP', symbol.slice(0, 3), symbol.slice(3)].includes(e.currency) && Math.abs(e.at - at) <= window));
}

function recordOutcome(state: EngineState, p: Position, bar: Bar, result: Outcome, input: EngineInput) {
  const k = evidenceKey(key(p.symbol, p.strategy), p.symbol, input), groupKey = governanceKey(p, input);
  const group = state.governance[groupKey] ?? { shadow: false, trades: [] };
  group.trades = [...group.trades, result].slice(-40);
  group.shadow = shadowMode(group.shadow, group.trades, p.channel === 'vip_crypto');
  state.governance[groupKey] = group;
  state.edge[k] = [...(state.edge[k] ?? []), result].slice(-60);
  input.onOutcome?.({ ...result, symbol: p.symbol, strategy: p.strategy, openedAt: p.openedAt, closedAt: bar.at });
}

function updatePositions(state: EngineState, universe: Map<string, Market['bars']>, input: EngineInput, results: PublishedResult[]) {
  for (const [id, p] of Object.entries(state.active)) {
    if (p.published && p.entryWindow && !input.publication) continue;
    const side = sign(p.direction);
    const frame=p.frame ?? '15m';
    const recent = universe.get(p.symbol)?.[frame] ?? [];
    const recovered = input.positionHistory?.get(p.symbol);
    const latest = recovered?.at(-1)?.at;
    const path = recovered?.length && latest !== undefined
      ? [...recent.filter(b => b.at < recovered[0].at), ...recovered, ...recent.filter(b => b.at > latest)]
      : recent;
    for (const b of path) {
      if (b.at <= p.lastAt) continue;
      // If a private swing's deadline falls inside the scheduled closure, settle on the first
      // observed reopening price only when every intervening market bar is accounted for.
      if (input.signalMode?.mode==='SHADOW' && p.strategy==='FX-H4-CHANNEL' && p.entryWindow && b.at>p.entryWindow.exit_ms &&
          b.at<=input.at && validBar(b) && scheduledBarClosed('EURUSD',p.entryWindow.exit_ms-WIDTH[frame],WIDTH[frame]) &&
          adjacent(p.symbol,p.channel,p.lastAt,b.at,WIDTH[frame])) {
        const opened=b.at-WIDTH[frame], cost=input.cost?.(p.symbol,p.entry,b.open,p.openedAt,opened);
        if (cost!==undefined && Number.isFinite(cost) && cost>=0) {
          const r=(side*(b.open-p.entry)-cost)/Math.abs(p.entry-p.targets.sl);
          recordOutcome(state,p,b,{win:r>0,r},input);
        }
        results.push({setupId:id,outcome:'TIME',closedAt:opened,exitPrice:b.open});
        delete state.active[id]; break;
      }
      // A missing intraday bar leaves the order of any stop and target unobservable.
      if ((p.entryWindow && b.at > p.entryWindow.exit_ms) || b.at > input.at || !validBar(b) || !adjacent(p.symbol, p.channel, p.lastAt, b.at, WIDTH[frame])) break;
      p.lastAt = b.at;
      if (p.expiresAt !== undefined) {
        const hit = signalReferenceExit(p.direction, p.targets.sl, p.targets.tp1, p.expiresAt, b);
        if (!hit) continue;
        const net = (side * (hit.price - p.entry) - .0008 * (p.entry + hit.price)) / Math.abs(p.entry - p.targets.sl);
        // A chart reference includes modeled fees. Subscriber fills and funding are scored in the separate replay.
        input.onOutcome?.({ win: net > 0, r: net, symbol: p.symbol, strategy: p.strategy, openedAt: p.openedAt, closedAt: b.at });
        if (p.published && input.publication) results.push({ setupId: id, outcome: hit.outcome, closedAt: b.at, exitPrice: hit.price });
        delete state.active[id];
        break;
      }
      const adverse = side * (side === 1 ? b.low : b.high), favorable = side * (side === 1 ? b.high : b.low);
      const runnerWasActive = p.primaryDone;
      const effectiveStop = p.primaryDone ? p.entry : p.targets.sl;
      const stopped = adverse <= effectiveStop * side;
      if (!p.primaryDone && (stopped || favorable >= p.targets.tp1 * side)) {
        const unit = Math.abs(p.entry - p.targets.sl);
        const exit = stopped ? Math.min(b.open * side, p.targets.sl * side) : p.targets.tp1 * side;
        const cost = input.cost ? input.cost(p.symbol, p.entry, exit * side, p.openedAt, b.at) : 0;
        if (cost !== undefined && Number.isFinite(cost) && cost >= 0) {
          const r = (exit - p.entry * side - cost) / unit;
          recordOutcome(state, p, b, { win: r > 0, r }, input);
        }
        if (p.published && input.publication) results.push({ setupId: id, outcome: stopped ? 'STOP' : 'TP1', closedAt: b.at });
        p.primaryDone = !stopped;
      }
      if (stopped || favorable >= p.targets.tp2 * side) {
        // Optional runners retain their original plan. Publish price observations without
        // changing primary performance records or implying that a subscriber was filled.
        if (p.published && input.publication && p.targets.tp1 !== p.targets.tp2 && !p.entryWindow &&
            (runnerWasActive || !stopped && p.primaryDone)) {
          results.push({setupId:id, outcome:stopped?'RUNNER_STOP':'TP2', closedAt:b.at,
            exitPrice:stopped?p.entry:p.targets.tp2,
            observedBar:{at:b.at,open:b.open,high:b.high,low:b.low,close:b.close}});
        }
        delete state.active[id];
        break;
      }
      if (p.entryWindow?.exit_ms === b.at) {
        const cost = input.cost?.(p.symbol, p.entry, b.close, p.openedAt, b.at);
        if (cost !== undefined && Number.isFinite(cost) && cost >= 0) {
          const r = (side * (b.close - p.entry) - cost) / Math.abs(p.entry - p.targets.sl);
          recordOutcome(state, p, b, { win: r > 0, r }, input);
        }
        if (p.published && input.publication) results.push({ setupId: id, outcome: 'TIME', closedAt: b.at, exitPrice: b.close });
        delete state.active[id];
        break;
      }
    }
    // The private journal must preserve missing outcomes without occupying a symbol forever.
    // Allow one additional day for the normal feed to recover its exact path.
    if (state.active[id] && input.signalMode?.mode==='SHADOW' && p.published && p.entryWindow &&
        input.at>=p.entryWindow.exit_ms+WIDTH['1d']) {
      results.push({setupId:id,outcome:'UNRESOLVED',closedAt:input.at,reason:'MISSING_REFERENCE_BARS'});
      delete state.active[id];
    }
    // Keep delivered positions available for a contiguous backfill after a feed outage.
    if (!p.published && p.entryWindow && input.at >= p.entryWindow.exit_ms) delete state.active[id];
  }
}

/** One sealed UTC 15-minute window; process all assets before any confirmation is selected. */
export function advance(previous: EngineState, input: EngineInput) {
  const { at } = input;
  if (!Number.isSafeInteger(at) || at <= 0 || at % (input.clockWidth ?? WIDTH['15m'])) throw Error('VIP_BATCH_BOUNDARY_REQUIRED');
  const events: LifecycleEvent[] = [];
  const results: PublishedResult[] = [];
  if (previous.at >= at) return { state: previous, events, results };
  const state = structuredClone(previous);
  state.at = at;
  const marketBySymbol = new Map(input.markets.map(m => [m.symbol, m]));
  const bars = new Map(input.markets.map(m => [m.symbol, closedMarket(m, at)]));
  updatePositions(state, bars, input, results);
  for (const [k, until] of Object.entries(state.cooldown)) if (until <= at) delete state.cooldown[k];

  const cancel = (p: Pending, reason: CancelReason, observation?: 'ASK_UNAVAILABLE') => {
    input.onStage?.('CANCEL_' + reason, p.symbol, p.strategy, p.id);
    delete state.pending[p.id];
    if (p.public && input.publication === true) events.push({ signal_status: 'CANCELLED', parent_conditional_id: p.id, symbol: p.symbol,
      strategy_id: p.strategy, cancel_reason: reason, ...(observation && { observation }), timestamp_utc: timestamp(at) });
  };
  const rules = input.selectedStrategies ?? strategies;
  // The recovered Crypto scalp uses the canonical fixed-target contract in publication mode.
  // Keep the historical isolated reference replay unchanged.
  const cryptoScalpTerms = (strategy:Strategy,direction:Direction,entry:number,plan:Targets,when:number) => {
    if(input.signalMode?.mode!=='PUBLISH'||strategy.id!=='CR-EMA-SCALP'||!strategy.signalMode)return undefined;
    const w=signalEntryWindow(entry,plan.sl,when,strategy.signalMode);
    if(!(w.zone_low>0&&sign(direction)*(w.zone_low-plan.sl)>0&&sign(direction)*(w.zone_high-plan.sl)>0&&
      sign(direction)*(plan.tp1-w.zone_low)>0&&sign(direction)*(plan.tp1-w.zone_high)>0))return undefined;
    return {management:'FULL_TARGET' as const,entry_low:w.zone_low,entry_high:w.zone_high,setup_frame:strategy.tf,exit_by:timestamp(w.exit_ms)};
  };
  const candidates: Array<{ p: Pending; setup: Strategy; c: Context; targets: Targets; score: number }> = [];
  const btc = btcReturn(bars.get('BTCUSDT')?.['1h'] ?? [], at);
  const canPublish = (p: Pending) => input.publication === true && (!input.publishChannels || input.publishChannels.has(p.channel))
    && (p.channel !== 'vip_forex_gold' || (input.forexRelease?.(p.strategy, p.symbol) ?? !rules.find(s => s.id === p.strategy)?.signalMode));
  const canScan = (symbol: string, strategy: Strategy) => (!input.universe || input.universe.has(symbol)) &&
    (strategy.channel === 'vip_crypto' ? /^[A-Z0-9]+USDT$/.test(symbol) :
      (FOREX_UNIVERSE as readonly string[]).includes(symbol)) && (!strategy.symbol || strategy.symbol === symbol) &&
    (!strategy.signalMode || symbol !== 'XAGUSD') && (!strategy.fxPairsOnly || assetClass(symbol) === 'forex') && (input.strategyEligible?.(strategy.id,symbol) ?? true);

  for (const p of Object.values(state.pending)) {
    const market = marketBySymbol.get(p.symbol), strategy = rules.find(s => s.id === p.strategy);
    if (strategy && strategy.tf!=='5m' && at%WIDTH['15m']!==0) continue;
    if (!strategy || !canScan(p.symbol,strategy) && input.strategyEligible) { cancel(p, 'EXPIRED'); continue; }
    if (strategy.signalMode && at > p.armedAt + WIDTH[strategy.tf]) { cancel(p, 'EXPIRED'); continue; }
    const observed = bars.get(p.symbol);
    const observations = (observed?.[strategy.tf==='5m'?'5m':'15m'] ?? []).filter(b => b.at > p.observationAt);
    const side = sign(p.direction);
    if (p.channel === 'vip_crypto' && observations.some((b, i) =>
      b.at - (i ? observations[i - 1].at : p.observationAt) !== WIDTH['15m'])) {
      cancel(p, 'EXPIRED');
      continue;
    }
    // A close is the trigger. A prior high/low on that candle occurred no later than the trigger.
    const advanced = (observed?.[strategy.tf] ?? []).filter(b => b.at > p.armedAt);
    const watchdog = [...observations, ...advanced.filter(b => b.at > p.observationAt)];
    const brokerShort = side === -1 && p.channel === 'vip_forex_gold';
    if (watchdog.some(b => side === 1 ? b.high >= p.projected.tp1 :
      brokerShort ? b.askLow !== undefined && b.askLow >= b.low && b.askLow <= p.projected.tp1 : b.low <= p.projected.tp1)) {
      cancel(p, 'FRONT_RUN_TP1');
      continue;
    }
    if (brokerShort && watchdog.some(b => b.low <= p.projected.tp1 && !(b.askLow !== undefined && b.askLow >= b.low))) {
      cancel(p, 'EXPIRED', 'ASK_UNAVAILABLE');
      continue;
    }
    if (observations.length) p.observationAt = observations.at(-1)!.at;
    if (advanced.length > p.age + 1) { cancel(p, 'EXPIRED'); continue; }
    p.age = advanced.length;
    const maxAge = Math.min(EXPIRY, strategy.triggerBars ?? EXPIRY);
    if (p.channel === 'vip_crypto' && at > p.armedAt + maxAge * WIDTH[strategy.tf]) {
      cancel(p, 'EXPIRED'); continue;
    }
    if (p.age > maxAge) { cancel(p, 'EXPIRED'); continue; }
    if (!market || !observed || p.age === 0 || advanced.at(-1)?.at !== at ||
        p.channel === 'vip_crypto' && p.observationAt !== at) {
      if (p.channel === 'vip_crypto' && at >= p.armedAt + maxAge * WIDTH[strategy.tf]) cancel(p, 'EXPIRED');
      continue;
    }
    const c = context(market, observed, strategy, p.direction, at, p.params);
    if (!c) {
      if (p.channel === 'vip_crypto' && at >= p.armedAt + maxAge * WIDTH[strategy.tf]) cancel(p, 'EXPIRED');
      continue;
    }
    if (strategy.invalid?.(c, p.setup)) { cancel(p, 'EXPIRED'); continue; }
    consider(p, strategy, c);
    if (!candidates.some(x => x.p.id === p.id) && p.age >= Math.min(EXPIRY, strategy.triggerBars ?? EXPIRY))
      cancel(p, 'EXPIRED');
  }

  for (const m of input.markets) {
    for (const strategy of rules) {
      if (!canScan(m.symbol, strategy)) continue;
      const k = key(m.symbol, strategy.id);
      const occupied = state.cooldown[k] ? 'COOLDOWN_WINDOW' :
        Object.values(state.pending).some(p => key(p.symbol, p.strategy) === k) ? 'OPEN_WATCH_WINDOW' :
        Object.values(state.active).some(p => !p.primaryDone && key(p.symbol, p.strategy) === k) ? 'ACTIVE_PRIMARY_WINDOW' : undefined;
      if (occupied) {
        if (at % WIDTH[strategy.tf] === 0) input.onStage?.(occupied, m.symbol, strategy.id);
        continue;
      }
      for (const direction of ['LONG', 'SHORT'] as const) {
        const params = input.parameters?.(strategy, m.symbol) ?? baseline(strategy, m.symbol);
        const c = context(m, bars.get(m.symbol)!, strategy, direction, at, params);
        if (!c) continue;
        const setup = strategy.setup(c);
        if (setup) input.onStage?.('RAW_CANDIDATE', m.symbol, strategy.id, `vip-v1:${strategy.id}:${m.symbol}:${direction}:${at}`);
        if (!setup || setup.thesisAt !== undefined && (state.usedTheses[`${k}:${direction}`] ?? 0) >= setup.thesisAt) continue;
        const projected = targets(c, strategy, setup.entry, setup.invalidation);
        if (!projected) continue;
        const score = quality(c, strategy, setup.entry, projected.tp1 * sign(direction), state.edge[evidenceKey(k, m.symbol, input)] ?? []);
        const channel = strategy.channel;
        const expiryCandles = Math.min(EXPIRY, strategy.triggerBars ?? EXPIRY);
        const id = `vip-v1:${strategy.id}:${m.symbol}:${direction}:${at}`;
        const p: Pending = { id, channel, symbol: m.symbol, direction, strategy: strategy.id, armedAt: at,
          observationAt: at, age: 0, projected, setup, params, public: false };
        p.public = canPublish(p) && (input.signalModeEntries && strategy.signalMode || score >= MIN_QUALITY &&
          !state.governance[governanceKey(p, input)]?.shadow) && (channel === 'vip_crypto' || newsAllows(input.calendar, at, m.symbol));
        input.onDecision?.({ stage: 'watch', id, strategy: strategy.id, score, decision: p.public ? 'admitted' :
          !canPublish(p) ? 'channel' : score < MIN_QUALITY ? 'quality' : state.governance[governanceKey(p, input)]?.shadow ? 'governance' : 'channel' });
        state.pending[id] = p;
        input.onStage?.('CONDITIONAL_WATCH', m.symbol, strategy.id, id);
        const scalp=cryptoScalpTerms(strategy,direction,setup.entry*sign(direction),projected,at);
        if(input.signalMode?.mode==='PUBLISH'&&strategy.id==='CR-EMA-SCALP'&&!scalp)p.public=false;
        const watchProfileFits=!input.candidateGate||signalProfileTermsFit(channel,{strategyId:strategy.id,frame:strategy.tf,
          management:scalp?'FULL_TARGET':'PRIMARY_AND_NATIVE_RUNNER',maximumHoldingSeconds:scalp?
            (Date.parse(scalp.exit_by)-at)/1000:strategy.signalMode?
              (signalEntryWindow(setup.entry*sign(direction),projected.sl,at,strategy.signalMode).exit_ms-at)/1000:null},input.consumerCatalog);
        // Keep deterministic qualification for the later full-set conflict check,
        // while withholding an unsupported new conditional publication.
        if (p.public&&watchProfileFits) events.push({ ...names(p), ...projected, ...scalp, signal_status: 'CONDITIONAL', conditional_id: id,
          trigger_condition: setup.rule, projected_entry: setup.entry * sign(direction), quality_score: score,
          expiry_candles: expiryCandles,
          ...(channel === 'vip_crypto' ? { expires_at: timestamp(at + expiryCandles * WIDTH[strategy.tf]) } : {}),
          timestamp_utc: timestamp(at) });
        consider(p, strategy, c);
      }
    }
  }

  function consider(p: Pending, strategy: Strategy, c: Context) {
    if (strategy.channel === 'vip_forex_gold' && !newsAllows(input.calendar, at, p.symbol)) {
      input.onStage?.('CALENDAR_HELD_CHECK', p.symbol, strategy.id, p.id);
      return;
    }
    const invalidation = strategy.confirm(c, p.setup, p.age);
    if (invalidation === undefined) return;
    const plan = targets(c, strategy, c.b.close, invalidation, p.setup.ceiling);
    if (!plan) return;
    input.onStage?.('CONFIRMED_SETUP', p.symbol, strategy.id, p.id);
    candidates.push({ p, setup: strategy, c, targets: plan,
      score: quality(c, strategy, c.b.close, plan.tp1 * sign(p.direction),
        state.edge[evidenceKey(key(p.symbol, strategy.id), p.symbol, input)] ?? []) });
  }

  const selected = { vip_crypto: 0, vip_forex_gold: 0 };
  const live = Object.values(state.active).filter(p => p.published && !p.primaryDone);
  const completed = new Set<string>();
  candidates.sort((a, b) => b.score - a.score || a.p.id.localeCompare(b.p.id));
  for (const item of candidates) {
    const { p, c, score, targets: plan } = item;
    const k = key(p.symbol, p.strategy);
    const reference = c.b.close * sign(p.direction);
    const scalp=cryptoScalpTerms(item.setup,p.direction,reference,plan,at);
    const entryWindow = !scalp && item.setup.signalMode && signalEntryWindow(reference, plan.sl, at, item.setup.signalMode);
    const requiredScalp=input.signalMode?.mode==='PUBLISH'&&item.setup.id==='CR-EMA-SCALP';
    const qualified = p.public && canPublish(p) && (!requiredScalp||Boolean(scalp)) && (input.signalModeEntries && item.setup.signalMode || score >= MIN_QUALITY &&
      !state.governance[governanceKey(p, input)]?.shadow);
    const eligible = qualified && !completed.has(k) && selected[p.channel] < 2 && (!input.signalModeEntries || !live.some(x=>x.symbol===p.symbol)) && exposureAllowed(p, live, btc) &&
      (!input.candidateGate || input.candidateGate(vipCandidate(p.id,p.symbol,p.channel,p.direction,'legacy',reference,plan.sl,plan.tp1,marketBySymbol.get(p.symbol)?.bars[item.setup.tf]?.filter(b=>b.at<=at)??[],
        {strategyId:p.strategy,frame:item.setup.tf,source:p.channel==='vip_crypto'?'BINANCE_USDM_KLINES':'SIGNAL_FOREX_READER',
         regime:item.setup.regime,entryExpiresAt:at+(scalp||item.setup.signalMode?16:15)*60000,management:scalp?'FULL_TARGET':'PRIMARY_AND_NATIVE_RUNNER',
         maximumHoldingSeconds:scalp?(Date.parse(scalp.exit_by)-at)/1000:entryWindow?(entryWindow.exit_ms-at)/1000:null},input.consumerCatalog)));
    if (input.onStage) {
      const stage = eligible ? 'SELECTED_SIGNAL' : !canPublish(p) ? 'CHANNEL_HELD' :
        state.governance[governanceKey(p, input)]?.shadow ? 'GOVERNANCE_HELD' : !p.public ? 'WATCH_NOT_PUBLIC' :
        score < MIN_QUALITY ? 'CONFIRM_QUALITY_HELD' : completed.has(k) ? 'DUPLICATE' :
        selected[p.channel] >= 2 ? 'BATCH_LIMIT' : 'EXPOSURE_HELD';
      input.onStage(stage, p.symbol, p.strategy, p.id);
    }
    input.onDecision?.({ stage: 'trigger', id: p.id, strategy: p.strategy, score, decision: eligible ? 'admitted' :
      !p.public ? 'watch_private' : !canPublish(p) ? 'channel' : score < MIN_QUALITY ? 'quality' :
      state.governance[governanceKey(p, input)]?.shadow ? 'governance' : 'exposure_or_rank' });
    if (eligible) {
      selected[p.channel]++;
      const entry = reference;
      events.push({ ...names(p), ...plan, ...scalp, signal_status: 'CONFIRMED', parent_conditional_id: p.id, entry_price: entry,
        ...(entryWindow && { entry_window: entryWindow }),
        atr: c.atr, regime_tag: item.setup.regime, quality_score: score,
        ranking_reason: `Rank ${selected[p.channel]} by quality among eligible setups in the UTC 15-minute batch`, timestamp_utc: timestamp(at) });
      live.push({ ...p, entry, targets: plan, openedAt: at, lastAt: at, published: true, primaryDone: false });
    } else if (p.public) {
      cancel(p, qualified ? 'CORRELATION_BLOCK' : 'EXPIRED');
    }
    delete state.pending[p.id];
    // The coordinated discovery pass does not create private reference positions
    // for rejected proposals. In the commit pass this also prevents a rejected
    // direction of the same strategy from consuming the selected direction's slot.
    if(input.candidateGate&&!eligible)continue;
    if (completed.has(k)) continue;
    completed.add(k);
    input.onReferencePlan?.({ id: p.id, symbol: p.symbol, direction: p.direction, strategy: p.strategy,
      session: p.setup.session, watchAt: p.armedAt, at, entry: reference, targets: plan, ...(entryWindow && { entryWindow }) });
    state.cooldown[k] = at + 4 * HOUR;
    if (p.setup.thesisAt !== undefined) state.usedTheses[`${k}:${p.direction}`] = p.setup.thesisAt;
    state.active[p.id] = { channel: p.channel, symbol: p.symbol, direction: p.direction, strategy: p.strategy,
      entry: reference, targets: plan, openedAt: at, lastAt: at, published: eligible, primaryDone: false,
      ...(entryWindow && { entryWindow }), ...(scalp && {expiresAt:Date.parse(scalp.exit_by)}), ...(input.signalModeEntries && {version:SIGNAL_VERSION,frame:item.setup.tf==='5m'?'5m':'15m'}) };
  }
  if (input.signalMode) {
    const closed = input.markets.map(m => ({ ...m, bars: bars.get(m.symbol)!,
      spotHours: m.spotHours?.filter(b => b.at <= at) }));
    advanceSignalChannel(state, { ...input, markets: closed }, input.signalMode, events);
  }
  return { state, events, results };
}
