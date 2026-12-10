import { consecutiveMarketBars } from '../conditional-market.ts';
import { btcReturn, exposureAllowed, FOREX_UNIVERSE, MIN_QUALITY, priceTargets, quality, shadowMode,
  type Exposure, type Outcome } from './arbitration_engine.ts';
import { atr, directional, sign } from './indicators.ts';
import { strategiesCrypto } from './strategies_crypto.ts';
import { strategiesFx } from './strategies_fx.ts';
import { advanceSignalChannel, type SignalMode, type TrackedSignalWatch } from './signal_mode_channel.ts';
import { signalReferenceExit } from './signal_mode.ts';
import { WIDTH, type Bar, type Calendar, type CancelReason, type Context, type Direction, type LifecycleEvent,
  type Market, type Params, type Setup, type Strategy, type Targets, type Timeframe } from './types.ts';

export const strategies = [...strategiesFx, ...strategiesCrypto];
const HOUR = WIDTH['1h'];
const EXPIRY = 12;
type Pending = Exposure & { id: string; strategy: string; armedAt: number; observationAt: number; age: number;
  setup: Setup; projected: Targets; public: boolean; params: Params };
export type PublishedResult = { setupId: string; outcome: 'TP1' | 'STOP' | 'TIME_EXIT'; closedAt: number; exitPrice?: number };
type Position = Exposure & { strategy: string; entry: number; targets: Targets; openedAt: number;
  lastAt: number; published: boolean; primaryDone: boolean; expiresAt?: number };
export type EngineState = {
  at: number; pending: Record<string, Pending>; active: Record<string, Position>;
  cooldown: Record<string, number>; usedTheses: Record<string, number>; edge: Record<string, Outcome[]>;
  governance: Record<string, { shadow: boolean; trades: Outcome[] }>;
  signalPending?: Record<string, TrackedSignalWatch>;
};
export const initialState = (): EngineState => ({
  at: 0, pending: {}, active: {}, cooldown: {}, usedTheses: {}, edge: {}, governance: {},
});
export const assetClass = (symbol: string) => /^XA[UG]USD$/.test(symbol) ? 'metals' : symbol.endsWith('USDT') ? 'crypto' : 'forex';
export const baseline = (strategy: Strategy, symbol: string): Params => ({
  buffer: assetClass(symbol) === 'metals' ? 0.75 : 0.5, volume: strategy.volume ?? 1.5, adx: 25, tp1: 0.85,
});
export type PriceObservation = { symbol: string; from: number; at: number; high: number; low: number };

/** Pending watches may be cancelled by a genuine price observation before the next candle closes. */
export function observePending(previous: EngineState, quotes: readonly PriceObservation[], publication: boolean) {
  const state = structuredClone(previous);
  const events: LifecycleEvent[] = [];
  let changed = false;
  for (const p of Object.values(state.pending)) {
    const hit = quotes.find(q => q.symbol === p.symbol && q.from >= p.armedAt && q.at >= q.from &&
      q.at >= previous.at && q.at < previous.at + WIDTH['15m'] && Number.isFinite(q.high) &&
      Number.isFinite(q.low) && q.low > 0 && q.high >= q.low &&
      (p.direction === 'LONG' ? q.high >= p.projected.tp1 : q.low <= p.projected.tp1));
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
  signalMode?: SignalMode;
  /** Older closed crypto bars recovered for active reference positions only. */
  positionHistory?: ReadonlyMap<string, readonly Bar[]>;
  /** Price-unit round trip cost for primary outcome measurement. */
  cost?: (symbol: string, entry: number) => number;
  /** Replay all exact triggers even when they lack published quality evidence. */
  onOutcome?: (sample: Outcome & { symbol: string; strategy: string; openedAt: number; closedAt: number }) => void;
  /** Optional offline observer. Decisions are final before a snapshot is emitted. */
  onDecision?: (sample: { stage: 'watch' | 'trigger'; id: string; strategy: string; score: number;
    decision: 'admitted' | 'channel' | 'quality' | 'governance' | 'watch_private' | 'exposure_or_rank' }) => void;
};
const names = (p: Pending) => ({ channel: p.channel, strategy_id: p.strategy, symbol: p.symbol, direction: p.direction });
const timestamp = (t: number) => new Date(t).toISOString();
const key = (symbol: string, id: string) => `${symbol}:${id}`;
const governanceKey = (p: { symbol: string; strategy: string }) => `${p.strategy}:${assetClass(p.symbol)}`;
const adjacent = (symbol: string, channel: Exposure['channel'], previous: number, now: number, width: number) =>
  channel === 'vip_crypto' ? now - previous === width :
    consecutiveMarketBars(symbol === 'XAGUSD' ? 'XAUUSD' : ['GBPJPY', 'EURJPY'].includes(symbol) ? 'EURUSD' : symbol,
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
  const a = atr(rows);
  if (!(a > 0)) return;
  const dxy = (m.dxy ?? []).filter(b => b.at <= at);
  return { bars: oriented, dxy: dxy.every((b, i) => validBar(b) && (!i || b.at > dxy[i - 1].at)) &&
    at - (dxy.at(-1)?.at ?? 0) < WIDTH['4h'] * 2 ? directional(dxy, direction) : [],
    rows, p: rows.slice(0, -1), b, at, atr: a, params, direction, funding: m.funding };
}

function targets(c: Context, strategy: Strategy, entry: number, invalidation: number) {
  const side = sign(c.direction);
  const stop = strategy.fixedStopAtr !== undefined ? entry - strategy.fixedStopAtr * c.atr :
    invalidation - c.params.buffer * c.atr;
  return priceTargets(entry * side, stop * side, c.direction, c.params.tp1);
}

function newsAllows(calendar: Calendar | undefined, at: number) {
  const window = HOUR / 2;
  return Boolean(calendar && calendar.observedAt <= at && at - calendar.observedAt <= window &&
    !calendar.events.some(e => ['USD', 'EUR', 'GBP'].includes(e.currency) && Math.abs(e.at - at) <= window));
}

function recordOutcome(state: EngineState, p: Position, bar: Bar, result: Outcome, input: EngineInput) {
  const k = key(p.symbol, p.strategy), groupKey = governanceKey(p);
  const group = state.governance[groupKey] ?? { shadow: false, trades: [] };
  group.trades = [...group.trades, result].slice(-40);
  group.shadow = shadowMode(group.shadow, group.trades, p.channel === 'vip_crypto');
  state.governance[groupKey] = group;
  state.edge[k] = [...(state.edge[k] ?? []), result].slice(-60);
  input.onOutcome?.({ ...result, symbol: p.symbol, strategy: p.strategy, openedAt: p.openedAt, closedAt: bar.at });
}

function updatePositions(state: EngineState, universe: Map<string, Market['bars']>, input: EngineInput, results: PublishedResult[]) {
  for (const [id, p] of Object.entries(state.active)) {
    const side = sign(p.direction);
    const recent = universe.get(p.symbol)?.['15m'] ?? [];
    const recovered = input.positionHistory?.get(p.symbol);
    const latest = recovered?.at(-1)?.at;
    const path = recovered?.length && latest !== undefined
      ? [...recent.filter(b => b.at < recovered[0].at), ...recovered, ...recent.filter(b => b.at > latest)]
      : recent;
    for (const b of path) {
      if (b.at <= p.lastAt) continue;
      // A missing intraday bar leaves the order of any stop and target unobservable.
      if (b.at > input.at || !validBar(b) || !adjacent(p.symbol, p.channel, p.lastAt, b.at, WIDTH['15m'])) break;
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
      const effectiveStop = p.primaryDone ? p.entry : p.targets.sl;
      const stopped = adverse <= effectiveStop * side;
      if (!p.primaryDone && (stopped || favorable >= p.targets.tp1 * side)) {
        const unit = Math.abs(p.entry - p.targets.sl);
        const cost = (input.cost?.(p.symbol, p.entry) ?? 0) / unit;
        const exit = stopped ? Math.min(b.open * side, p.targets.sl * side) : p.targets.tp1 * side;
        const netR = (exit - p.entry * side) / unit - cost;
        recordOutcome(state, p, b, { win: p.channel === 'vip_crypto' ? netR > 0 : !stopped, r: netR }, input);
        if (p.published && input.publication) results.push({ setupId: id, outcome: stopped ? 'STOP' : 'TP1', closedAt: b.at });
        p.primaryDone = !stopped;
      }
      if (stopped || favorable >= p.targets.tp2 * side) {
        delete state.active[id];
        break;
      }
    }
  }
}

/** One sealed UTC 15-minute window; process all assets before any confirmation is selected. */
export function advance(previous: EngineState, input: EngineInput) {
  const { at } = input;
  if (!Number.isSafeInteger(at) || at <= 0 || at % WIDTH['15m']) throw Error('VIP_BATCH_BOUNDARY_REQUIRED');
  const events: LifecycleEvent[] = [];
  const results: PublishedResult[] = [];
  if (previous.at >= at) return { state: previous, events, results };
  const state = structuredClone(previous);
  state.at = at;
  const marketBySymbol = new Map(input.markets.map(m => [m.symbol, m]));
  const bars = new Map(input.markets.map(m => [m.symbol, closedMarket(m, at)]));
  updatePositions(state, bars, input, results);
  for (const [k, until] of Object.entries(state.cooldown)) if (until <= at) delete state.cooldown[k];

  const cancel = (p: Pending, reason: CancelReason) => {
    delete state.pending[p.id];
    if (p.public && input.publication === true) events.push({ signal_status: 'CANCELLED', parent_conditional_id: p.id, symbol: p.symbol,
      strategy_id: p.strategy, cancel_reason: reason, timestamp_utc: timestamp(at) });
  };
  const rules = input.selectedStrategies ?? strategies;
  const candidates: Array<{ p: Pending; setup: Strategy; c: Context; targets: Targets; score: number }> = [];
  const btc = btcReturn(bars.get('BTCUSDT')?.['1h'] ?? [], at);
  const canPublish = (p: Pending) => input.publication === true && (!input.publishChannels || input.publishChannels.has(p.channel));
  const canScan = (symbol: string, strategy: Strategy) => (!input.universe || input.universe.has(symbol)) &&
    (strategy.channel === 'vip_crypto' ? /^[A-Z0-9]+USDT$/.test(symbol) :
      (FOREX_UNIVERSE as readonly string[]).includes(symbol)) && (!strategy.symbol || strategy.symbol === symbol);

  for (const p of Object.values(state.pending)) {
    const market = marketBySymbol.get(p.symbol), strategy = rules.find(s => s.id === p.strategy);
    if (!strategy) { cancel(p, 'EXPIRED'); continue; }
    const observed = bars.get(p.symbol);
    const observations = (observed?.['15m'] ?? []).filter(b => b.at > p.observationAt);
    const side = sign(p.direction);
    if (p.channel === 'vip_crypto' && observations.some((b, i) =>
      b.at - (i ? observations[i - 1].at : p.observationAt) !== WIDTH['15m'])) {
      cancel(p, 'EXPIRED');
      continue;
    }
    // A close is the trigger. A prior high/low on that candle occurred no later than the trigger.
    const advanced = (observed?.[strategy.tf] ?? []).filter(b => b.at > p.armedAt);
    const watchdog = [...observations, ...advanced.filter(b => b.at > p.observationAt)];
    if (watchdog.some(b => (side === 1 ? b.high >= p.projected.tp1 : b.low <= p.projected.tp1))) {
      cancel(p, 'FRONT_RUN_TP1');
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
      if (state.cooldown[k] || Object.values(state.pending).some(p => key(p.symbol, p.strategy) === k) ||
          Object.values(state.active).some(p => !p.primaryDone && key(p.symbol, p.strategy) === k)) continue;
      for (const direction of ['LONG', 'SHORT'] as const) {
        const params = input.parameters?.(strategy, m.symbol) ?? baseline(strategy, m.symbol);
        const c = context(m, bars.get(m.symbol)!, strategy, direction, at, params);
        if (!c) continue;
        const setup = strategy.setup(c);
        if (!setup || setup.thesisAt !== undefined && (state.usedTheses[`${k}:${direction}`] ?? 0) >= setup.thesisAt) continue;
        const projected = targets(c, strategy, setup.entry, setup.invalidation);
        if (!projected) continue;
        const score = quality(c, strategy, setup.entry, projected.tp1 * sign(direction), state.edge[k] ?? []);
        const channel = strategy.channel;
        const expiryCandles = Math.min(EXPIRY, strategy.triggerBars ?? EXPIRY);
        const id = `vip-v1:${strategy.id}:${m.symbol}:${direction}:${at}`;
        const p: Pending = { id, channel, symbol: m.symbol, direction, strategy: strategy.id, armedAt: at,
          observationAt: at, age: 0, projected, setup, params, public: false };
        p.public = canPublish(p) && score >= MIN_QUALITY &&
          !state.governance[governanceKey(p)]?.shadow && (channel === 'vip_crypto' || newsAllows(input.calendar, at));
        input.onDecision?.({ stage: 'watch', id, strategy: strategy.id, score, decision: p.public ? 'admitted' :
          !canPublish(p) ? 'channel' : score < MIN_QUALITY ? 'quality' : state.governance[governanceKey(p)]?.shadow ? 'governance' : 'channel' });
        state.pending[id] = p;
        if (p.public) events.push({ ...names(p), ...projected, signal_status: 'CONDITIONAL', conditional_id: id,
          trigger_condition: setup.rule, projected_entry: setup.entry * sign(direction), quality_score: score,
          expiry_candles: expiryCandles,
          ...(channel === 'vip_crypto' ? { expires_at: timestamp(at + expiryCandles * WIDTH[strategy.tf]) } : {}),
          timestamp_utc: timestamp(at) });
        consider(p, strategy, c);
      }
    }
  }

  function consider(p: Pending, strategy: Strategy, c: Context) {
    if (strategy.channel === 'vip_forex_gold' && !newsAllows(input.calendar, at)) return;
    const invalidation = strategy.confirm(c, p.setup, p.age);
    if (invalidation === undefined) return;
    const plan = targets(c, strategy, c.b.close, invalidation);
    if (!plan) return;
    candidates.push({ p, setup: strategy, c, targets: plan,
      score: quality(c, strategy, c.b.close, plan.tp1 * sign(p.direction), state.edge[key(p.symbol, strategy.id)] ?? []) });
  }

  const selected = { vip_crypto: 0, vip_forex_gold: 0 };
  const live = Object.values(state.active).filter(p => p.published && !p.primaryDone);
  const completed = new Set<string>();
  candidates.sort((a, b) => b.score - a.score || a.p.id.localeCompare(b.p.id));
  for (const item of candidates) {
    const { p, c, score, targets: plan } = item;
    const k = key(p.symbol, p.strategy);
    const qualified = p.public && canPublish(p) && score >= MIN_QUALITY &&
      !state.governance[governanceKey(p)]?.shadow;
    const eligible = qualified && !completed.has(k) && selected[p.channel] < 2 && exposureAllowed(p, live, btc);
    input.onDecision?.({ stage: 'trigger', id: p.id, strategy: p.strategy, score, decision: eligible ? 'admitted' :
      !p.public ? 'watch_private' : !canPublish(p) ? 'channel' : score < MIN_QUALITY ? 'quality' :
      state.governance[governanceKey(p)]?.shadow ? 'governance' : 'exposure_or_rank' });
    if (eligible) {
      selected[p.channel]++;
      const entry = c.b.close * sign(p.direction);
      events.push({ ...names(p), ...plan, signal_status: 'CONFIRMED', parent_conditional_id: p.id, entry_price: entry,
        atr: c.atr, regime_tag: item.setup.regime, quality_score: score,
        ranking_reason: `Rank ${selected[p.channel]} by quality among eligible setups in the UTC 15-minute batch`, timestamp_utc: timestamp(at) });
      live.push({ ...p, entry, targets: plan, openedAt: at, lastAt: at, published: true, primaryDone: false });
    } else if (p.public) {
      cancel(p, qualified ? 'CORRELATION_BLOCK' : 'EXPIRED');
    }
    delete state.pending[p.id];
    if (completed.has(k)) continue;
    completed.add(k);
    state.cooldown[k] = at + 4 * HOUR;
    if (p.setup.thesisAt !== undefined) state.usedTheses[`${k}:${p.direction}`] = p.setup.thesisAt;
    state.active[p.id] = { channel: p.channel, symbol: p.symbol, direction: p.direction, strategy: p.strategy,
      entry: c.b.close * sign(p.direction), targets: plan, openedAt: at, lastAt: at, published: eligible, primaryDone: false };
  }
  if (input.signalMode) {
    const closed = input.markets.map(m => ({ ...m, bars: bars.get(m.symbol)!,
      spotHours: m.spotHours?.filter(b => b.at <= at) }));
    advanceSignalChannel(state, { ...input, markets: closed }, input.signalMode, events);
  }
  return { state, events, results };
}
