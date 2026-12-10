import { conditionalWatchFeed } from '../conditional-watch-feed.ts';
import { loadMT5Candles } from '../mt5-market-data-provider.ts';
import { captureForexCalendar, readForexCalendar } from './forex-calendar.ts';
import { forexChartCost, forexChartCostVersion } from './forex-reference-cost.ts';
import { forexVipReleaseEligible } from '../forex-vip-releases.ts';
import { halfHourBars, signalModeStrategies } from './forex-signal-mode.ts';
import { goldMomentumAt, goldMomentumSignal } from './forex-gold-momentum.ts';
import { cryptoUniverse, FOREX_UNIVERSE } from './arbitration_engine.ts';
import { advance, initialState, observePending, strategies, type EngineState, type PriceObservation } from './state_manager.ts';
import { WIDTH, type Bar, type Market, type Timeframe } from './types.ts';

const BINANCE = 'https://fapi.binance.com/fapi/v1';
const frames = ['15m', '1h', '4h', '1d'] as const;
type SourceBar = Omit<Bar, 'at'> & { open_time: string };
const toBars = (rows: readonly SourceBar[], tf: Timeframe): Bar[] => rows.map(({ open_time, ...b }) => ({
  open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume, at: Date.parse(open_time) + WIDTH[tf],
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

async function funding(symbol: string, at: number, fetcher: typeof fetch): Promise<Market['funding']> {
  const rows = await json(`${BINANCE}/fundingRate?symbol=${encodeURIComponent(symbol)}&startTime=${at - 24 * WIDTH['1h']}&endTime=${at}&limit=24`, fetcher);
  if (!Array.isArray(rows)) return;
  const settled = rows.filter(r => r.symbol === symbol && Number.isSafeInteger(r.fundingTime) && r.fundingTime <= at &&
    typeof r.fundingRate === 'string' && r.fundingRate.trim() && Number.isFinite(Number(r.fundingRate)))
    .sort((a, b) => a.fundingTime - b.fundingTime);
  const last = settled.at(-1), prior = settled.at(-2);
  if (!last || !prior || last.fundingTime - prior.fundingTime !== 8 * WIDTH['1h'] ||
      at - last.fundingTime >= 8 * WIDTH['1h']) return;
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
const fundingCache = new Map<string, NonNullable<Market['funding']>>();

export async function runVipBatch(db: any, options: {
  crypto: boolean; forex: boolean; mode: Mode; cryptoBudget?: number; feedIdentity?: string; calendarUrl?: string;
  forexResearchShadow?: boolean; now?: number; fetcher?: typeof fetch;
}) {
  const now = options.now ?? Date.now(), fetcher = options.fetcher ?? fetch;
  const at = Math.floor(now / WIDTH['15m']) * WIDTH['15m'];
  const { data: saved, error } = await db.from('vip_engine_state').select('version,state').eq('id', 1).single();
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
    const updates = observePending(previous, quotes.filter(q => q !== undefined), options.mode === 'PUBLISH');
    if (updates.changed) {
      const result = await db.rpc('commit_vip_engine_batch', {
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
  if (options.crypto) {
    try {
      const [exchange, tickers] = await Promise.all([json(`${BINANCE}/exchangeInfo`, fetcher), json(`${BINANCE}/ticker/24hr`, fetcher)]);
      const traded = new Set<string>(exchange.symbols.filter((s: any) => s.status === 'TRADING' &&
        s.contractType === 'PERPETUAL' && s.quoteAsset === 'USDT').map((s: any) => s.symbol));
      eligible = new Set(cryptoUniverse(tickers.filter((t: any) => Number.isFinite(t.closeTime) &&
        Math.abs(now - t.closeTime) < WIDTH['15m']).map((t: any) => ({
        symbol: t.symbol, quoteVolume: Number(t.quoteVolume),
      })), traded, options.cryptoBudget).filter(symbol => traded.has(symbol)));
    } catch {
      errors.push('VIP_CRYPTO_UNIVERSE_UNAVAILABLE');
    }
  }
  if (options.forex) for (const symbol of FOREX_UNIVERSE) eligible.add(symbol);
  const tracked = [...Object.values(previous.pending), ...Object.values(previous.active)];
  const scanSymbols = [...new Set([...eligible, ...tracked.map(p => p.symbol)])];
  const markets = new Map(scanSymbols.map(symbol => [symbol, { symbol, bars: {} } as Market]));
  const requests = scanSymbols.flatMap(symbol => frames.filter(tf => eligible.has(symbol) || tf === '15m')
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
  if (options.crypto) await pool([...eligible].filter(s => s.endsWith('USDT')), async symbol => {
    try {
      const cached = fundingCache.get(symbol);
      const observation = cached && cached.at <= at && at - cached.at < 8 * WIDTH['1h'] ? cached : await funding(symbol, at, fetcher);
      if (observation) {
        if (fundingCache.size >= 80) fundingCache.clear();
        fundingCache.set(symbol, observation);
        markets.get(symbol)!.funding = observation;
      }
    } catch {
      errors.push(`VIP_FUNDING_UNAVAILABLE:${symbol}`);
    }
  });

  const marketList = [...markets.values()];
  if (halfHours) for (const m of marketList) {
    if (!m.symbol.endsWith('USDT') && m.bars['15m']) m.bars['30m'] = halfHourBars(m.bars['15m']);
  }
  const publication = options.mode === 'PUBLISH';
  const publishChannels = new Set<'vip_crypto' | 'vip_forex_gold'>();
  if (options.crypto && !errors.some(e => e === 'VIP_CRYPTO_UNIVERSE_UNAVAILABLE' || /^VIP_CANDLES_UNAVAILABLE:.*USDT:/.test(e)))
    publishChannels.add('vip_crypto');
  if (options.forex && calendarSnapshot) publishChannels.add('vip_forex_gold');
  const advanced = advance(previous, { at, markets: marketList, universe: eligible, calendar: calendarSnapshot,
    publication, publishChannels, forexCostVersion: forexChartCostVersion,
    forexRelease: (strategy, symbol) => forexVipReleaseEligible(strategy, symbol) && markets.get(symbol)?.bars['15m']?.at(-1)?.at === at,
    selectedStrategies: [...strategies, ...signalRules],
    cost: (symbol, entry, exit, opened, closed) => symbol.endsWith('USDT') ? entry * 0.0016 :
      forexChartCost(symbol, entry, exit, opened, closed, pair => markets.get(pair)?.bars['15m'] ?? []) });
  const { data: committed, error: commitError } = await db.rpc('commit_vip_engine_batch', {
    p_version: saved.version, p_state: advanced.state, p_events: advanced.events, p_results: advanced.results,
  });
  if (commitError || committed !== true) throw Error('VIP_ENGINE_BATCH_COMMIT_FAILED');
  return { at, symbols: marketList.filter(m => m.bars['15m']?.length).length,
    candles: marketList.reduce((total, m) => total + Object.values(m.bars).reduce((n, rows) => n + rows.length, 0), 0),
    events: advanced.events.length, confirmed: advanced.events.filter(e => e.signal_status === 'CONFIRMED').length,
    errors: errors.sort(), skipped: false };
}
