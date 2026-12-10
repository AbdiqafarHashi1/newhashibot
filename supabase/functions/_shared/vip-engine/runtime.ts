import { conditionalWatchFeed } from '../conditional-watch-feed.ts';
import { decodeNativeKline } from '../native-kline.ts';
import { loadMT5Candles } from '../mt5-market-data-provider.ts';
import { verifiedCalendarEvents } from '../watched-market-context.ts';
import { cryptoUniverse, FOREX_UNIVERSE } from './arbitration_engine.ts';
import { advance, initialState, observePending, type EngineState, type PriceObservation } from './state_manager.ts';
import { WIDTH, type Bar, type Calendar, type Market, type Timeframe } from './types.ts';

const BINANCE = 'https://fapi.binance.com/fapi/v1';
const frames = Object.keys(WIDTH) as Timeframe[];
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

async function funding(symbol: string, at: number, fetcher: typeof fetch): Promise<Market['funding']> {
  const rows = await json(`${BINANCE}/fundingRate?symbol=${encodeURIComponent(symbol)}&startTime=${at - 24 * WIDTH['1h']}&endTime=${at}&limit=24`, fetcher);
  return settledFunding(rows, symbol, at);
}

async function calendar(db: any, at: number): Promise<Calendar | undefined> {
  const { data, error } = await db.from('intelligence_events').select('created_at,metadata')
    .eq('market', 'forex').gte('created_at', new Date(at - WIDTH['1h'] / 2).toISOString())
    .lte('created_at', new Date(at).toISOString()).order('created_at', { ascending: false }).limit(100);
  if (error) throw Error('VIP_CALENDAR_QUERY_FAILED');
  const snapshots = (data ?? []).filter((r: any) => Array.isArray(r.metadata?.high_impact_events) &&
    (r.metadata.calendar_available === true || verifiedCalendarEvents(r.metadata.high_impact_events).length > 0));
  if (!snapshots.length) return;
  return { observedAt: Date.parse(snapshots[0].created_at),
    events: snapshots.flatMap((r: any) => verifiedCalendarEvents(r.metadata.high_impact_events))
      .map((e: { at: string; currency: string }) => ({ at: Date.parse(e.at), currency: e.currency })) };
}

type Mode = 'SHADOW' | 'PUBLISH';
const cryptoCache = new Map<string, { period: number; rows: Bar[] }>();
const fundingCache = new Map<string, NonNullable<Market['funding']>>();

export async function runVipBatch(db: any, options: {
  crypto: boolean; forex: boolean; mode: Mode; cryptoBudget?: number; feedIdentity?: string; now?: number; fetcher?: typeof fetch;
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
        const observed = Date.parse(quote.lineage?.last_update_at);
        const bid = Number(quote.lineage?.bid);
        if (observed < at || observed > now || now - observed > 120_000) return;
        return { symbol, from: observed, at: observed, high: bid, low: bid };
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
          rows = toBars(result.candles, tf).filter(row => row.at <= at);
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
    options.forex ? calendar(db, at).catch(() => undefined) : undefined,
  ]);
  if (options.forex && !calendarSnapshot) errors.push('VIP_FX_CALENDAR_UNAVAILABLE');
  if (options.crypto) await pool([...eligible].filter(s => s.endsWith('USDT')), async symbol => {
    try {
      const cached = fundingCache.get(symbol);
      const observation = cached && cached.at <= at && at < settlementBoundary(cached.at) + fundingPeriod
        ? cached : await funding(symbol, at, fetcher);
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
  const advanced = advance(previous, { at, markets: marketList, universe: eligible, calendar: calendarSnapshot, positionHistory,
    publication: true, publishChannels, cost: (symbol, entry) => symbol.endsWith('USDT') ? entry * 0.0016 : 0 });
  const { data: committed, error: commitError } = await db.rpc(commit, {
    p_version: saved.version, p_state: advanced.state, p_events: advanced.events, p_results: advanced.results,
  });
  if (commitError || committed !== true) throw Error('VIP_ENGINE_BATCH_COMMIT_FAILED');
  return { at, symbols: marketList.filter(m => m.bars['15m']?.length).length,
    candles: marketList.reduce((total, m) => total + Object.values(m.bars).reduce((n, rows) => n + rows.length, 0), 0),
    events: advanced.events.length, confirmed: advanced.events.filter(e => e.signal_status === 'CONFIRMED').length,
    errors: errors.sort(), skipped: false };
}
