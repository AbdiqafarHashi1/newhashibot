import { conditionalWatchFeed } from '../conditional-watch-feed.ts';
import { decodeNativeKline } from '../native-kline.ts';
import { loadMT5Candles } from '../mt5-market-data-provider.ts';
import { captureForexCalendar, readForexCalendar } from './forex-calendar.ts';
import { forexChartCost, forexChartCostVersion } from './forex-reference-cost.ts';
import { forexVipReleaseEligible } from '../forex-vip-releases.ts';
import { halfHourBars, signalModeStrategies } from './forex-signal-mode.ts';
import { goldMomentumAt, goldMomentumSignal } from './forex-gold-momentum.ts';
import { FOREX_UNIVERSE } from './arbitration_engine.ts';
import { SIGNAL_FAMILIES, SIGNAL_SYMBOLS } from './signal_mode.ts';
import { scanFamilies, type SignalMode } from './signal_mode_channel.ts';
import { FLOW_FAMILIES } from './signal_mode_flow.ts';
import { strategiesFx } from './strategies_fx.ts';
import { advance, initialState, observePending, type EngineState, type PriceObservation } from './state_manager.ts';
import { WIDTH, type Bar, type Market, type Timeframe } from './types.ts';

const BINANCE = 'https://fapi.binance.com/fapi/v1';
const frames = ['15m', '1h', '4h', '1d'] as const;
type SourceBar = Omit<Bar, 'at'> & { open_time: string; quote_volume?: number; taker_buy_quote_volume?: number };
const toBars = (rows: readonly SourceBar[], tf: Timeframe): Bar[] => rows.map(({ open_time, ...b }) => ({
  open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume, at: Date.parse(open_time) + WIDTH[tf],
  quoteVolume: b.quote_volume, buyQuote: b.taker_buy_quote_volume,
}));

async function json(url: string, fetcher: typeof fetch) {
  const response = await fetcher(url, { signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw Error(`VIP_MARKET_DATA_HTTP_${response.status}`);
  return response.json();
}

async function pool<T, R>(items: readonly T[], read: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(items.length, 12) }, async () => {
    while (index < items.length) {
      const i = index++;
      out[i] = await read(items[i]);
    }
  }));
  return out;
}

const fundingPeriod = 8 * WIDTH['1h'];
const settlementBoundary = (at: number) => Math.floor(at / fundingPeriod) * fundingPeriod;

export function settledFunding(rows: unknown, symbol: string, at: number): Market['funding'] {
  if (!Array.isArray(rows)) return;
  const settled = rows.filter(r => r.symbol === symbol && Number.isSafeInteger(r.fundingTime) && r.fundingTime <= at &&
    typeof r.fundingRate === 'string' && r.fundingRate.trim() && Number.isFinite(Number(r.fundingRate)))
    .sort((a, b) => a.fundingTime - b.fundingTime);
  const last = settled.at(-1), prior = settled.at(-2);
  if (!last || !prior) return;
  const lastBoundary = settlementBoundary(last.fundingTime), priorBoundary = settlementBoundary(prior.fundingTime);
  // Use the actual observation time for causality. The archive records small post-boundary jitter.
  if (lastBoundary - priorBoundary !== fundingPeriod || last.fundingTime - lastBoundary > 1000 ||
      prior.fundingTime - priorBoundary > 1000 || at >= lastBoundary + fundingPeriod) return;
  return { at: last.fundingTime, rate: Number(last.fundingRate), intervalHours: 8 };
}

export function intrabarFxQuote(symbol: string, lineage: any, at: number, now: number): PriceObservation | undefined {
  const observed = Date.parse(lineage?.last_update_at);
  const bid = Number(lineage?.bid), ask = Number(lineage?.ask);
  const available = lineage?.status === 'HEALTHY' || (lineage?.status === 'PARTIAL' &&
    lineage.validation_evidence?.vip_analysis === true && lineage.validation_evidence?.frames?.[symbol]?.includes('15m'));
  if (!available || lineage.stale !== false || lineage.market_open !== true ||
      !Number.isFinite(observed) || observed < at || observed > now || now - observed > 120_000 ||
      !Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask < bid) return;
  return { symbol, from: observed, at: observed, high: bid, low: bid, askLow: ask };
}

type Mode = 'SHADOW' | 'PUBLISH';
const cryptoCache = new Map<string, { period: number; rows: Bar[] }>();

export async function runVipBatch(db: any, options: {
  crypto: boolean; forex: boolean; mode: Mode; cryptoBudget?: number; feedIdentity?: string; calendarUrl?: string;
  forexResearchShadow?: boolean; now?: number; fetcher?: typeof fetch;
}) {
  const now = options.now ?? Date.now(), fetcher = options.fetcher ?? fetch;
  const at = Math.floor(now / WIDTH['15m']) * WIDTH['15m'];
  const shadow = options.mode === 'SHADOW';
  const stateTable = shadow ? 'vip_engine_shadow_state' : 'vip_engine_state';
  const commit = shadow ? 'commit_vip_shadow_batch' : 'commit_vip_engine_batch';
  const { data: saved, error } = await db.from(stateTable).select('version,state').eq('id', 1).single();
  if (error || !saved) throw Error('VIP_ENGINE_STATE_UNAVAILABLE');
  const previous: EngineState = saved.state.at === undefined ? initialState() : saved.state;
  if (previous.at > at) throw Error('VIP_SCANNER_CLOCK_REGRESSION');
  if (previous.at === at) {
    const pendingSymbols = [...new Set(Object.values(previous.pending).map(p => p.symbol))];
    const quotes = await pool(pendingSymbols, async (symbol): Promise<PriceObservation | undefined> => {
      try {
        if (symbol.endsWith('USDT')) {
          const rows = await json(`${BINANCE}/klines?symbol=${encodeURIComponent(symbol)}&interval=15m&limit=1`, fetcher);
          const row = Array.isArray(rows) ? rows[0] : undefined;
          if (!Array.isArray(row) || Number(row[0]) !== at) return;
          return { symbol, from: at, at: now, high: Number(row[2]), low: Number(row[3]) };
        }
        const quote = await loadMT5Candles(db, symbol, '15m', 1, { now, feedIdentity: options.feedIdentity, vipAnalysis: true });
        return intrabarFxQuote(symbol, quote.lineage, at, now);
      } catch {
        return;
      }
    });
    const updates = observePending(previous, quotes.filter(q => q !== undefined), true);
    if (updates.changed) {
      const result = await db.rpc(commit, {
        p_version: saved.version, p_state: updates.state, p_events: updates.events,
      });
      if (result.error || result.data !== true) throw Error('VIP_ENGINE_INTRABAR_COMMIT_FAILED');
    }
    return { at, symbols: 0, candles: 0, events: updates.events.length, confirmed: 0, errors: [] as string[], skipped: !updates.changed };
  }

  const errors: string[] = [];
  const research = options.forex && options.mode === 'SHADOW' && options.forexResearchShadow === true;
  const signalRules = options.forex ? [...signalModeStrategies, goldMomentumSignal].filter(rule =>
    research || FOREX_UNIVERSE.some(symbol => forexVipReleaseEligible(rule.id, symbol))) : [];
  const halfHours = signalRules.some(rule => rule.tf === '30m');
  const scanGoldMomentum = signalRules.includes(goldMomentumSignal);
  let eligible = new Set<string>();
  const signalMode: SignalMode = { mode: options.mode };
  if (!options.crypto) {
    signalMode.researchFamilies = [];
  } else if (!shadow) {
    const { data, error } = await db.from('vip_crypto_signal_releases').select('strategy_id');
    if (error) errors.push('VIP_SIGNAL_RELEASES_UNAVAILABLE');
    else signalMode.releasedFamilies = (data ?? []).map((r: { strategy_id: string }) => r.strategy_id);
  }
  const families = scanFamilies(signalMode);
  if (options.crypto && families.length) {
    try {
      const [exchange, tickers] = await Promise.all([json(`${BINANCE}/exchangeInfo`, fetcher), json(`${BINANCE}/ticker/24hr`, fetcher)]);
      const traded = new Set<string>(exchange.symbols.filter((s: any) => s.status === 'TRADING' &&
        s.contractType === 'PERPETUAL' && s.quoteAsset === 'USDT').map((s: any) => s.symbol));
      const fresh = new Set(tickers.filter((t: any) => Number.isFinite(t.closeTime) &&
        Math.abs(now - t.closeTime) < WIDTH['15m'] && Number(t.quoteVolume) > 0).map((t: any) => t.symbol));
      eligible = new Set(SIGNAL_SYMBOLS.filter(s => traded.has(s) && fresh.has(s)));
    } catch {
      errors.push('VIP_CRYPTO_UNIVERSE_UNAVAILABLE');
    }
  }
  if (options.forex) for (const symbol of FOREX_UNIVERSE) eligible.add(symbol);
  const tracked = [...Object.values(previous.pending), ...Object.values(previous.active)];
  const watched = Object.values(previous.signalPending ?? {}).map(w => w.plan.symbol);
  const scanSymbols = [...new Set([...eligible, ...tracked.map(p => p.symbol), ...watched])];
  const markets = new Map(scanSymbols.map(symbol => [symbol, { symbol, bars: {} } as Market]));
  const researchPrice = SIGNAL_FAMILIES.some(f => families.includes(f));
  const hourlyFlow = at % WIDTH['1h'] === 0 && FLOW_FAMILIES.some(f => families.includes(f));
  const requests = scanSymbols.flatMap(symbol => frames.filter(tf => tf === '15m' ||
    eligible.has(symbol) && (!symbol.endsWith('USDT') || researchPrice && tf !== '1d' || hourlyFlow && tf === '1h'))
    .map(tf => ({ symbol, tf })));
  if (eligible.has('XAUUSD')) requests.push({ symbol: 'DXY', tf: '4h' });

  const [, calendarSnapshot] = await Promise.all([
    pool(requests, async ({ symbol, tf }) => {
      try {
        const key = `${symbol}:${tf}`, period = Math.floor(at / WIDTH[tf]), cached = cryptoCache.get(key);
        const isCrypto = symbol.endsWith('USDT');
        let rows: Bar[];
        if (isCrypto && cached?.period === period && cached.rows.at(-1)?.at === period * WIDTH[tf]) {
          rows = cached.rows;
        } else {
          const result = isCrypto
            ? await conditionalWatchFeed(db, symbol, tf, now, undefined, fetcher, 240, 'USDT_PERPETUAL')
            : await loadMT5Candles(db, symbol, tf, 240, { now, feedIdentity: options.feedIdentity, vipAnalysis: true });
          if (result.error) throw Error('FRAME_UNAVAILABLE_OR_STALE');
          rows = toBars(result.candles, tf).filter(row => row.at <= at);
          if (scanGoldMomentum && symbol === 'XAUUSD' && tf === '1h' && rows.at(-1)?.at === at)
            markets.get(symbol)!.goldMomentum = goldMomentumAt(result.candles, at);
          if (!rows.length || isCrypto && rows.at(-1)?.at !== period * WIDTH[tf]) throw Error('FRAME_UNAVAILABLE_OR_STALE');
          if (isCrypto && rows.at(-1)?.at === period * WIDTH[tf]) {
            if (cryptoCache.size >= 260) cryptoCache.clear();
            cryptoCache.set(key, { period, rows });
          }
        }
        if (symbol === 'DXY') markets.get('XAUUSD')!.dxy = rows;
        else markets.get(symbol)!.bars[tf] = rows;
      } catch {
        errors.push(`VIP_CANDLES_UNAVAILABLE:${symbol}:${tf}`);
      }
    }),
    options.forex ? readForexCalendar(db, at, Boolean(options.calendarUrl)).catch(() => undefined) : undefined,
    options.forex && options.calendarUrl
      ? captureForexCalendar(db, options.calendarUrl, at, fetcher).then(ok => {
        if (!ok) errors.push('VIP_FX_CALENDAR_PROVIDER_UNAVAILABLE');
      }).catch(() => errors.push('VIP_FX_CALENDAR_CAPTURE_FAILED')) : undefined,
  ]);
  if (options.forex && !calendarSnapshot) errors.push('VIP_FX_CALENDAR_UNAVAILABLE');
  if (hourlyFlow) {
    await pool([...eligible].filter(s => s.endsWith('USDT')), async symbol => {
      try {
        const spot = symbol === '1000PEPEUSDT' ? 'PEPEUSDT' : symbol;
        const feed = await conditionalWatchFeed(db, spot, '1h', now, undefined, fetcher, 240, 'SPOT');
        const rows = toBars(feed.candles, '1h').filter(b => b.at <= at);
        if (rows.at(-1)?.at !== at) throw Error('STALE_SPOT_CLOSE');
        markets.get(symbol)!.spotHours = spot === symbol ? rows : rows.map(b => ({ ...b,
          open: 1000 * b.open, high: 1000 * b.high, low: 1000 * b.low, close: 1000 * b.close }));
      } catch {
        errors.push(`VIP_SPOT_HOURS_UNAVAILABLE:${symbol}`);
      }
    });
  }

  const marketList = [...markets.values()];
  if (halfHours) for (const m of marketList) {
    if (!m.symbol.endsWith('USDT') && m.bars['15m']) m.bars['30m'] = halfHourBars(m.bars['15m']);
  }
  const positionHistory = new Map<string, Bar[]>();
  const oldestMissing = new Map<string, number>();
  const step = WIDTH['15m'];
  for (const p of Object.values(previous.active)) {
    if (p.channel !== 'vip_crypto' || !Number.isSafeInteger(p.lastAt) || p.lastAt >= at) continue;
    const nextClose = p.lastAt + step;
    if (markets.get(p.symbol)?.bars['15m']?.some(row => row.at === nextClose)) continue;
    oldestMissing.set(p.symbol, Math.min(p.lastAt, oldestMissing.get(p.symbol) ?? p.lastAt));
  }
  await pool([...oldestMissing], async ([symbol, start]) => {
    try {
      const nextObserved = markets.get(symbol)?.bars['15m']?.find(b => b.at > start)?.at;
      const end = Math.min(at, start + 240 * step, nextObserved === undefined ? at : nextObserved - step);
      const count = (end - start) / step;
      if (!Number.isSafeInteger(count) || count < 1) throw Error('INVALID_RECOVERY_RANGE');
      const query = new URLSearchParams({ symbol, interval: '15m', startTime: String(start), endTime: String(end - 1), limit: String(count) });
      const raw = await json(`${BINANCE}/klines?${query}`, fetcher);
      if (!Array.isArray(raw) || raw.length === 0 || raw.length > count) throw Error('INVALID_RECOVERY_COUNT');
      const prefix: Bar[] = [];
      for (const row of raw) {
        const open = start + prefix.length * step;
        if (!Array.isArray(row) || Number(row[0]) !== open || Number(row[6]) !== open + step - 1) break;
        prefix.push(...toBars([decodeNativeKline(symbol, '15m', row, 'USDT_PERPETUAL')], '15m'));
      }
      if (prefix.length) positionHistory.set(symbol, prefix);
      if (prefix.length !== count) throw Error('INCOMPLETE_RECOVERY_PATH');
    } catch {
      errors.push(`VIP_REFERENCE_HISTORY_UNAVAILABLE:${symbol}`);
    }
  });
  const publishChannels = new Set<'vip_crypto' | 'vip_forex_gold'>();
  if (options.crypto && !errors.some(e => e === 'VIP_CRYPTO_UNIVERSE_UNAVAILABLE' || /^VIP_CANDLES_UNAVAILABLE:.*USDT:/.test(e)))
    publishChannels.add('vip_crypto');
  if (options.forex && calendarSnapshot) publishChannels.add('vip_forex_gold');
  const advanced = advance(previous, { at, markets: marketList, universe: eligible, calendar: calendarSnapshot, positionHistory, signalMode,
    publication: true, publishChannels, forexCostVersion: forexChartCostVersion,
    forexRelease: (strategy, symbol) => (research || forexVipReleaseEligible(strategy, symbol)) && markets.get(symbol)?.bars['15m']?.at(-1)?.at === at,
    selectedStrategies: [...strategiesFx, ...signalRules],
    cost: (symbol, entry, exit, opened, closed) => symbol.endsWith('USDT') ? entry * 0.0016 :
      forexChartCost(symbol, entry, exit, opened, closed, pair => markets.get(pair)?.bars['15m'] ?? []) });
  const { data: committed, error: commitError } = await db.rpc(commit, {
    p_version: saved.version, p_state: advanced.state, p_events: advanced.events, p_results: advanced.results,
  });
  if (commitError || committed !== true) throw Error('VIP_ENGINE_BATCH_COMMIT_FAILED');
  return { at, symbols: marketList.filter(m => m.bars['15m']?.length).length,
    candles: marketList.reduce((total, m) => total + Object.values(m.bars).reduce((n, rows) => n + rows.length, 0), 0),
    events: advanced.events.length, confirmed: advanced.events.filter(e => e.signal_status === 'CONFIRMED').length,
    errors: errors.sort(), skipped: false };
}
