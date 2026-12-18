import { loadMT5Candles } from './mt5-market-data-provider.ts';
import { VIP_FEED_SYMBOLS } from './vip-engine/forex-universe.ts';
import { admitClosedRuntimeCandles } from './scanner-limits.ts';
import type { StrategyCandle } from './professional-strategies.ts';

type Env = (key: string) => string | undefined;
type FxCandle = StrategyCandle & { ask_low?: number };
export type SignalForexResult = {
  candles: FxCandle[]; error: string | null; source: string;
  lineage?: Record<string, any>; currentOpen?: FxCandle;
};
export type SignalForexReader = {
  provider: string; identity: string; configurationError: string | null; priceBasis?: string;
  load(symbol: string, timeframe: string, limit?: number): Promise<SignalForexResult>;
  /** Read the current source quote again; never reuse a pass-cached price. */
  freshQuote?(symbol: string, timeframe?: string): Promise<SignalForexQuote>;
};
export type SignalForexQuote = {
  provider: string; identity: string; symbol: string; priceBasis: string;
  observedAt: string; bid: number; ask: number; spreadBps: number;
};
/** Quote evidence is provider-observed, never a candle close with a new clock.
 * Broker commissions/slippage remain separate from this observed spread. */
export function observedSignalForexQuote(reader: SignalForexReader, result: SignalForexResult, symbol: string, now: number): SignalForexQuote {
  const q = result.lineage, at = Date.parse(q?.last_update_at), bid = Number(q?.bid), ask = Number(q?.ask);
  if (reader.configurationError || result.error || !q || q.market_open !== true || q.stale !== false ||
    !Number.isFinite(now) || !Number.isFinite(at) || at > now || now - at > 120_000 ||
    !Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask < bid)
    throw Error('SIGNAL_FOREX_OBSERVED_QUOTE_INVALID');
  if (q.feed_identity && q.feed_identity !== reader.identity && reader.identity !== `mt5:${q.feed_identity}`)
    throw Error('SIGNAL_FOREX_OBSERVED_QUOTE_IDENTITY_MISMATCH');
  return {provider: reader.provider, identity: reader.identity, symbol, priceBasis: reader.priceBasis ?? '',
    observedAt: new Date(at).toISOString(), bid, ask, spreadBps: (ask - bid) / bid * 10_000};
}
export const signalForexEnv: Env = key => (globalThis as any).Deno?.env?.get(key);
const frames: Record<string, { api: string; minutes: number }> = {
  '1m': { api: 'M1', minutes: 1 }, '5m': { api: 'M5', minutes: 5 },
  '15m': { api: 'M15', minutes: 15 }, '30m': { api: 'M30', minutes: 30 },
  '1h': { api: 'H1', minutes: 60 }, '4h': { api: 'H4', minutes: 240 },
  '1d': { api: 'D', minutes: 1440 },
};

/** Signal analysis is independent of a customer's execution provider. No
 * orders, account controls, or MT5 execution credentials pass through here. */
export function signalForexConfiguration(env: Env = signalForexEnv) {
  const provider = (env('SIGNAL_FOREX_PROVIDER') ?? 'mt5').trim().toLowerCase();
  const environment = (env('OANDA_SIGNAL_ENVIRONMENT') ?? 'practice').trim().toLowerCase();
  const feedId = (env(provider === 'oanda' ? 'OANDA_SIGNAL_FEED_ID' : 'MT5_MARKET_DATA_FEED_ID') ?? '').trim();
  let error: string | null = null;
  if (!['mt5', 'oanda'].includes(provider)) error = 'SIGNAL_FOREX_PROVIDER_UNSUPPORTED';
  else if (!feedId) error = 'SIGNAL_FOREX_FEED_ID_REQUIRED';
  else if (provider === 'oanda' && !['practice', 'live'].includes(environment)) error = 'OANDA_SIGNAL_ENVIRONMENT_INVALID';
  else if (provider === 'oanda' && !(env('OANDA_SIGNAL_TOKEN') && env('OANDA_SIGNAL_ACCOUNT_ID'))) error = 'OANDA_SIGNAL_CREDENTIALS_REQUIRED';
  return { provider, environment, feedId, identity: `${provider}:${provider === 'oanda' ? environment + ':' : ''}${feedId}`, error };
}

/** Old MT5 states can continue on MT5. A different feed must never silently
 * finish the milestones of a signal that was opened against another source. */
export function assertSignalForexStateSource(state: Record<string, any>, reader: SignalForexReader, hasOpenForex: boolean) {
  if (!hasOpenForex) return;
  if (state.forexFeedIdentity && state.forexFeedIdentity !== reader.identity)
    throw Error('SIGNAL_FOREX_FEED_CHANGE_WITH_OPEN_SIGNALS');
  if (!state.forexFeedIdentity && reader.provider !== 'mt5')
    throw Error('SIGNAL_FOREX_EXISTING_SIGNALS_REQUIRE_SOURCE_RECONCILIATION');
}

/** One reader per worker pass shares bounded history/quote requests between
 * native, legacy and shadow scans. OANDA requests use only fixed GET endpoints,
 * a server-side token, UTC-aligned bid/ask candles and fresh account quotes. */
export function createSignalForexReader(db: any, options: {
  env?: Env; now?: number; fetcher?: typeof fetch; feedIdentity?: string; clock?: () => number;
  sleep?: (ms: number) => Promise<void>;
} = {}): SignalForexReader {
  const env = options.env ?? signalForexEnv, config = signalForexConfiguration(env);
  const now = options.now ?? Date.now(), fetcher = options.fetcher ?? fetch;
  const source = config.provider === 'oanda' ? `oanda_${config.environment}_bid:${config.feedId}` : 'mt5_hashibridge';
  const fail = (error: string): SignalForexResult => ({ candles: [], error, source });
  if (config.provider === 'mt5') {
    const feedIdentity = (options.feedIdentity ?? config.feedId).trim();
    const configurationError = feedIdentity ? null : 'SIGNAL_FOREX_FEED_ID_REQUIRED';
    const reader: SignalForexReader = {
      provider: 'mt5', identity: `mt5:${feedIdentity}`, configurationError,
      priceBasis: 'MT5 owner feed bid · reference price',
      load: (symbol, timeframe, limit = 240) => configurationError
        ? Promise.resolve(fail(configurationError))
        : loadMT5Candles(db, symbol, timeframe, limit, {
          now, feedIdentity, vipAnalysis: true, clock: options.clock,
        }) as Promise<SignalForexResult>,
    };
    reader.freshQuote = async (symbol, timeframe = '5m') => {
      // The existing provider rechecks dedicated-feed ownership and current
      // quote authority on every read; it does not use customer accounts.
      if (configurationError) throw Error(configurationError);
      const clock=options.clock??Date.now,freshAt=clock();
      const result = await loadMT5Candles(db,symbol,timeframe,64,{now:freshAt,feedIdentity,vipAnalysis:true,clock});
      return observedSignalForexQuote(reader, result, symbol, clock());
    };
    return reader;
  }
  const base = config.environment === 'practice' ? 'https://api-fxpractice.oanda.com' : 'https://api-fxtrade.oanda.com';
  const account = encodeURIComponent(env('OANDA_SIGNAL_ACCOUNT_ID') ?? '');
  const prefix = `/v3/accounts/${account}`;
  const started = Date.now(), deadline = started + 60_000;
  let calls = 0, nextRequest = 0, queue: Promise<unknown> = Promise.resolve();
  const history = new Map<string, Promise<SignalForexResult>>();
  const quotes = new Map<string, Promise<Record<string, any>>>();
  let instruments: Promise<Set<string>> | undefined;
  const sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  async function request(path: string) {
    const task = queue.then(async () => {
      if (++calls > 96 || Date.now() >= deadline) throw Error('OANDA_SIGNAL_PASS_BUDGET_EXHAUSTED');
      // The documented connection limit is two new connections/second.
      await sleep(Math.max(0, nextRequest - Date.now()));
      nextRequest = Date.now() + 550;
      const response = await fetcher(base + path, {
        method: 'GET', headers: { Authorization: `Bearer ${env('OANDA_SIGNAL_TOKEN')}`, 'Accept-Datetime-Format': 'RFC3339' },
        signal: AbortSignal.timeout(Math.max(1, Math.min(8_000, deadline - Date.now()))), redirect: 'error',
      });
      if (!response.ok) throw Error(`OANDA_SIGNAL_HTTP_${response.status}`);
      return response.json();
    });
    queue = task.catch(() => undefined);
    return task;
  }
  function loadInstruments() {
    return instruments ??= request(prefix + '/instruments').then(body => {
      if (!Array.isArray(body?.instruments)) throw Error('OANDA_SIGNAL_INSTRUMENTS_INVALID');
      return new Set<string>(body.instruments.map((item: any) => item.name).filter((name: unknown) => typeof name === 'string'));
    });
  }
  function loadQuote(instrument: string, fresh = false) {
    let quote = fresh ? undefined : quotes.get(instrument);
    if (!quote) {
      quote = request(prefix + '/pricing?' + new URLSearchParams({ instruments: instrument, includeHomeConversions: 'false' }))
        .then(body => {
          const row = Array.isArray(body?.prices) ? body.prices.find((p: any) => p.instrument === instrument) : null;
          const time = Date.parse(row?.time), bid = Number(row?.bids?.[0]?.price), ask = Number(row?.asks?.[0]?.price);
          if (row?.status !== 'tradeable') throw Error('OANDA_SIGNAL_MARKET_CLOSED');
          const observedNow = options.clock?.() ?? now + Math.max(0, Date.now() - started);
          if (!Number.isFinite(observedNow) || observedNow < now || !Number.isFinite(time) || time > observedNow || observedNow - time > 120_000) throw Error('OANDA_SIGNAL_QUOTE_STALE');
          if (!(Number.isFinite(bid) && Number.isFinite(ask) && bid > 0 && ask >= bid)) throw Error('OANDA_SIGNAL_QUOTE_INVALID');
          return { provider: 'oanda', price_basis: 'bid', environment: config.environment,
            feed_identity: config.identity, broker_symbol: instrument, status: 'HEALTHY',
            last_update_at: new Date(time).toISOString(), bid, ask, stale: false, market_open: true };
        });
      quotes.set(instrument, quote);
    }
    return quote;
  }
  const reader: SignalForexReader = { provider: config.provider, identity: config.identity, configurationError: config.error,
    priceBasis: `OANDA ${config.environment} bid · reference price`,
    load(symbol, timeframe, limit = 240) {
      if (config.error) return Promise.resolve(fail(config.error));
      if (!VIP_FEED_SYMBOLS.has(symbol) || !/^[A-Z]{6}$/.test(symbol)) return Promise.resolve(fail('OANDA_SIGNAL_SYMBOL_UNSUPPORTED'));
      const frame = frames[timeframe];
      if (!frame || !Number.isInteger(limit) || limit < 1 || limit > 4999) return Promise.resolve(fail('OANDA_SIGNAL_REQUEST_INVALID'));
      const key = `${symbol}:${timeframe}:${limit}`;
      let result = history.get(key);
      if (!result) {
        result = (async (): Promise<SignalForexResult> => {
          try {
            const instrument = symbol.slice(0, 3) + '_' + symbol.slice(3);
            if (!(await loadInstruments()).has(instrument)) return fail('OANDA_SIGNAL_INSTRUMENT_NOT_AVAILABLE');
            const lineage = await loadQuote(instrument);
            const params = new URLSearchParams({ granularity: frame.api, price: 'BA', count: String(Math.max(2, limit + 1)),
              smooth: 'false', dailyAlignment: '0', alignmentTimezone: 'UTC' });
            const body = await request(prefix + `/instruments/${instrument}/candles?` + params);
            if (body?.instrument !== instrument || body?.granularity !== frame.api || !Array.isArray(body?.candles))
              throw Error('OANDA_SIGNAL_CANDLES_IDENTITY_INVALID');
            const seen = new Set<number>(), candles: FxCandle[] = [];
            let currentOpen: FxCandle | undefined;
            for (const row of body.candles) {
              const at = Date.parse(row.time), b = row.bid, a = row.ask;
              const values = [Number(b?.o), Number(b?.h), Number(b?.l), Number(b?.c), Number(a?.o), Number(a?.h), Number(a?.l), Number(a?.c)];
              if (!Number.isFinite(at) || seen.has(at) || at % (frame.minutes * 60_000) !== 0 ||
                values.some(v => !Number.isFinite(v) || v <= 0) || !Number.isInteger(row.volume) || row.volume < 0 ||
                typeof row.complete !== 'boolean' || values[2] > Math.min(values[0], values[3]) || values[1] < Math.max(values[0], values[3]) ||
                values[6] > Math.min(values[4], values[7]) || values[5] < Math.max(values[4], values[7]) ||
                values.slice(4).some((v, i) => v < values[i])) throw Error('OANDA_SIGNAL_CANDLE_INVALID');
              seen.add(at);
              const candle: FxCandle = { symbol, market_type: 'forex', timeframe, open_time: new Date(at).toISOString(),
                open: values[0], high: values[1], low: values[2], close: values[3], ask_low: values[6], volume: row.volume, source };
              if (row.complete && at + frame.minutes * 60_000 <= now) candles.push(candle);
              else if (!row.complete && at <= now && at + frame.minutes * 60_000 > now) currentOpen = candle;
              else throw Error('OANDA_SIGNAL_CANDLE_CLOCK_INVALID');
            }
            const admitted = admitClosedRuntimeCandles(candles, frame.minutes, now);
            if (admitted.rejection) throw Error('OANDA_SIGNAL_' + admitted.rejection.toUpperCase());
            if (admitted.candles.length < Math.min(limit, 55)) throw Error('OANDA_SIGNAL_INSUFFICIENT_CLOSED_CANDLES');
            return { candles: admitted.candles.slice(-limit), currentOpen, error: null, source, lineage };
          } catch (error) {
            // Never return raw response content or credentials through diagnostics.
            const code = error instanceof Error && /^OANDA_SIGNAL_[A-Z0-9_]+$/.test(error.message) ? error.message : 'OANDA_SIGNAL_REQUEST_FAILED';
            return fail(code);
          }
        })();
        history.set(key, result);
      }
      return result;
    },
  };
  reader.freshQuote = async symbol => {
    try {
      if (config.error) throw Error(config.error);
      if (!VIP_FEED_SYMBOLS.has(symbol) || !/^[A-Z]{6}$/.test(symbol)) throw Error('OANDA_SIGNAL_SYMBOL_UNSUPPORTED');
      const instrument = symbol.slice(0, 3) + '_' + symbol.slice(3);
      if (!(await loadInstruments()).has(instrument)) throw Error('OANDA_SIGNAL_INSTRUMENT_NOT_AVAILABLE');
      const lineage = await loadQuote(instrument, true);
      return observedSignalForexQuote(reader, {candles:[],error:null,source,lineage}, symbol,
        options.clock?.() ?? now + Math.max(0, Date.now() - started));
    } catch (error) {
      throw Error(error instanceof Error && /^(OANDA_SIGNAL|SIGNAL_FOREX)_[A-Z0-9_]+$/.test(error.message) ? error.message : 'OANDA_SIGNAL_REQUEST_FAILED');
    }
  };
  return reader;
}
