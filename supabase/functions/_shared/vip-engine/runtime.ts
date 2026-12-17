import { allowedStrategy, cryptoWatchlist, forexWatchlist, liquidCryptoWatchlist, signalCatalog, SIGNAL_VERSION, type SignalControl } from './release-catalog.ts';
import { advanceSpotTrend, lastClosedSpotQuarter, spotClosingWatch, spotHistory, type SpotEvent, type SpotResult } from './spot-trend.ts';
import { DAILY_TREND_ID, DAILY_SYMBOLS } from '../daily-trend-contract.ts';
import { ALT_CANDIDATE_ID } from '../crypto-relative-strength-contract.ts';
import { trendRetestRule } from './trend-retest.ts';
import { fxPractical } from './practical-strategies.ts';
import { conditionalWatchFeed } from '../conditional-watch-feed.ts';
import { decodeNativeKline } from '../native-kline.ts';
import { createSignalForexReader, assertSignalForexStateSource, type SignalForexReader } from '../signal-forex-feed.ts';
import {createConfiguredSignalForexReader} from '../signal-forex-settings.ts';
import { captureForexCalendar, readForexCalendar } from './forex-calendar.ts';
import { forexChartCost, forexChartCostVersion } from './forex-reference-cost.ts';
import { halfHourBars, signalModeStrategies } from './forex-signal-mode.ts';
import { goldMomentumAt, goldMomentumSignal } from './forex-gold-momentum.ts';
import { SIGNAL_FAMILIES, SIGNAL_SYMBOLS } from './signal_mode.ts';
import { scanFamilies, type SignalMode } from './signal_mode_channel.ts';
import { FLOW_FAMILIES } from './signal_mode_flow.ts';
import { advance, initialState, observePending, type EngineState, type PriceObservation } from './state_manager.ts';
import { WIDTH, type Bar, type Market, type Timeframe } from './types.ts';
import { vipCandidate,type CandidateGate,type BatchArbitration } from './unified-arbitration.ts';
import { signalProfileTermsFit } from '../signal-consumer-profile.ts';
import { scannerObservation } from '../scanner-observation.ts';

const BINANCE = 'https://fapi.binance.com/fapi/v1';
const frames = ['15m', '1h', '4h', '1d'] as const;
type SourceBar = Omit<Bar, 'at'> & { open_time: string; ask_low?: number; quote_volume?: number; taker_buy_quote_volume?: number };
const toBars = (rows: readonly SourceBar[], tf: Timeframe): Bar[] => rows.map(({ open_time, ...b }) => ({
  open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume, at: Date.parse(open_time) + WIDTH[tf],
  askLow: b.askLow ?? b.ask_low, quoteVolume: b.quote_volume, buyQuote: b.taker_buy_quote_volume,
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

export type VipBatchStats={at:number;symbols:number;candles:number;events:number;confirmed:number;errors:string[];skipped:boolean};
export async function runVipBatch(db: any, options: {
  crypto: boolean; forex: boolean; mode: Mode; cryptoBudget?: number; feedIdentity?: string; calendarUrl?: string;
  silver?: boolean; forexResearchShadow?: boolean; now?: number; fetcher?: typeof fetch; nativeOccupied?: readonly string[]; arbitration?:BatchArbitration<VipBatchStats>; signalForexReader?: SignalForexReader;
}):Promise<VipBatchStats> {
  const workerStarted = Date.now();
  const now = options.now ?? workerStarted, fetcher = options.fetcher ?? fetch;
  const shadow = options.mode === 'SHADOW';
  const stepWidth = shadow ? WIDTH['5m'] : WIDTH['15m'];
  const at = Math.floor(now / stepWidth) * stepWidth;
  const quarterClose = at % WIDTH['15m'] === 0;
  const stateTable = shadow ? 'vip_engine_shadow_state' : 'vip_engine_state';
  const commit = shadow ? 'commit_vip_shadow_batch' : 'commit_vip_engine_batch';
  const { data: saved, error } = await db.from(stateTable).select('version,state').eq('id', 1).single();
  if (error || !saved) throw Error('VIP_ENGINE_STATE_UNAVAILABLE');
  const previous: EngineState = saved.state.at === undefined ? initialState() : saved.state;
  const openForex = [...Object.values(previous.pending), ...Object.values(previous.active),
    ...Object.values(previous.signalPending ?? {}).map(w => w.plan)].some(p => !p.symbol.endsWith('USDT'));
  const forexOptions={now,fetcher,feedIdentity:options.feedIdentity};
  const forexReader=options.signalForexReader??(options.forex||openForex?await createConfiguredSignalForexReader(db,forexOptions):createSignalForexReader(db,forexOptions));
  assertSignalForexStateSource(previous, forexReader, openForex);
  const sourceEvents = <T extends { symbol: string; management?: string }>(events: T[]) => events.map(event => event.symbol.endsWith('USDT') ?
    { ...event, price_basis: event.management==='DAILY_SPOT_TRAIL'?'Binance Spot reference':'Binance USD-M perpetual reference',
      signal_feed:event.management==='DAILY_SPOT_TRAIL'?'https://data-api.binance.vision/api/v3/klines':`${BINANCE}/klines`,signal_data_provider:'BINANCE' } :
    { ...event, price_basis: forexReader.priceBasis ?? 'Bid reference price', signal_feed: forexReader.identity, signal_data_provider: forexReader.provider });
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
        const quote = await forexReader.load(symbol, '15m', 1);
        return intrabarFxQuote(symbol, quote.lineage, at, now + Math.max(0, Date.now() - workerStarted));
      } catch {
        return;
      }
    });
    const updates = observePending(previous, quotes.filter(q => q !== undefined), true);
    if (updates.changed) {
      const result = await db.rpc(commit, {
        p_version: saved.version, p_state: { ...updates.state, forexFeedIdentity: forexReader.identity }, p_events: sourceEvents(updates.events),
      });
      if (result.error || result.data !== true) throw Error('VIP_ENGINE_INTRABAR_COMMIT_FAILED');
    }
    return { at, symbols: 0, candles: 0, events: updates.events.length, confirmed: 0, errors: [] as string[], skipped: !updates.changed };
  }

  const errors: string[] = [];
  const readControls = await db.from('vip_signal_strategy_controls')
    .select('strategy_id,version,enabled_symbols,publication_symbols,shadow_enabled,publication_enabled,release_status');
  const controls: SignalControl[] = Array.isArray(readControls.data) && !readControls.error ? readControls.data : [];
  if (!Array.isArray(readControls.data) || readControls.error) errors.push('VIP_SIGNAL_CONTROLS_UNAVAILABLE');
  const nativeOccupied=new Set(options.nativeOccupied??[]);
  const allows = (rule:string,symbol:string) => !nativeOccupied.has(symbol==='1000PEPEUSDT'?'PEPEUSDT':symbol) &&
    (rule===DAILY_TREND_ID||!previous.spotTrend?.[symbol]) && allowedStrategy(controls,options.mode,rule,symbol);
  const research = options.forex && options.mode === 'SHADOW' && options.forexResearchShadow === true;
  const currencyRules = [...signalModeStrategies, goldMomentumSignal, ...fxPractical,
    trendRetestRule('vip_forex_gold',false,'break'), trendRetestRule('vip_forex_gold',true)];
  const signalRules = [...(options.forex && (research || !shadow) ? currencyRules : []),
    ...(options.crypto ? [trendRetestRule('vip_crypto',false)] : [])]
    .filter(rule => signalCatalog[rule.id]?.symbols.some(s => allows(rule.id,s)));
  const halfHours = signalRules.some(rule => rule.tf === '30m');
  const scanGoldMomentum = signalRules.includes(goldMomentumSignal);
  let eligible = new Set<string>();
  const flowEnabled = [...FLOW_FAMILIES,...SIGNAL_FAMILIES].filter(f => options.crypto && SIGNAL_SYMBOLS.some(s => allows(f,s)));
  const signalMode: SignalMode = { mode: options.mode, allows, researchFamilies: flowEnabled, releasedFamilies: [] };
  if (!shadow && flowEnabled.length) {
    const { data, error } = await db.from('vip_crypto_signal_releases').select('strategy_id');
    if (error) errors.push('VIP_SIGNAL_RELEASES_UNAVAILABLE');
    else signalMode.releasedFamilies = flowEnabled.filter(f => (data ?? []).some((r:{strategy_id:string}) => r.strategy_id===f));
  }
  const families = scanFamilies(signalMode);
  const scanCrypto = options.crypto && cryptoWatchlist.some(s => controls.some(c => c.strategy_id!==DAILY_TREND_ID && allows(c.strategy_id,s)));
  if (scanCrypto && quarterClose) {
    try {
      const [exchange, tickers] = await Promise.all([json(`${BINANCE}/exchangeInfo`, fetcher), json(`${BINANCE}/ticker/24hr`, fetcher)]);
      const traded = new Set<string>(exchange.symbols.filter((s: any) => s.status === 'TRADING' &&
        s.contractType === 'PERPETUAL' && s.quoteAsset === 'USDT').map((s: any) => s.symbol));
      const tickersNow = tickers.filter((t:any) => Number.isFinite(t.closeTime) && Math.abs(now-t.closeTime)<WIDTH['15m'])
        .map((t:any) => ({symbol:t.symbol,quoteVolume:Number(t.quoteVolume)}));
      eligible = new Set(liquidCryptoWatchlist(tickersNow,traded,options.cryptoBudget));
    } catch {
      errors.push('VIP_CRYPTO_UNIVERSE_UNAVAILABLE');
    }
  }
  if (options.forex && signalRules.some(r=>r.channel==='vip_forex_gold') && quarterClose) for (const symbol of forexWatchlist(options.silver === true)) eligible.add(symbol);
  if (options.forex && !quarterClose && signalRules.some(rule => rule.tf==='5m')) eligible.add('XAUUSD');
  const tracked = [...Object.values(previous.pending), ...Object.values(previous.active)];
  const watched = Object.values(previous.signalPending ?? {}).map(w => w.plan.symbol);
  const scanSymbols = [...new Set([...eligible, ...tracked.map(p => p.symbol), ...watched])];
  const markets = new Map(scanSymbols.map(symbol => [symbol, { symbol, bars: {} } as Market]));
  const researchPrice = SIGNAL_FAMILIES.some(f => families.includes(f));
  const hourlyFlow = at % WIDTH['1h'] === 0 && FLOW_FAMILIES.some(f => families.includes(f));
  const trackedSymbols=new Set(tracked.map(p=>p.symbol));
  const fxConversions=new Set<string>();
  for(const symbol of [...eligible,...trackedSymbols]) {
    if(symbol.endsWith('USDT') || symbol.startsWith('USD') || symbol.endsWith('USD') ||
       !trackedSymbols.has(symbol) && !signalRules.some(r=>allows(r.id,symbol)))continue;
    const quote=symbol.slice(3);fxConversions.add(quote==='GBP'?'GBPUSD':'USD'+quote);
  }
  function needsFrame(symbol:string,tf:typeof frames[number]) {
    if(!quarterClose)return false;
    if(tf==='15m' && (trackedSymbols.has(symbol)||watched.includes(symbol)||fxConversions.has(symbol)))return true;
    if(!eligible.has(symbol))return false;
    if(symbol.endsWith('USDT'))return tf==='15m'||signalRules.some(r=>r.id==='CR-EMA-SCALP') && (symbol==='BTCUSDT' && tf==='1h' ||
        allows('CR-EMA-SCALP',symbol) && (tf==='4h' || tf==='1h'))||researchPrice && tf!=='1d'||
      hourlyFlow && tf==='1h' && (SIGNAL_SYMBOLS as readonly string[]).includes(symbol)||
      tf==='4h' && at%WIDTH['4h']===0 && allows('swing_continuation',symbol);
    const rules=signalRules.filter(r=>allows(r.id,symbol));
    return rules.some(r=>tf==='15m'||r.tf===tf||tf==='4h' && ['FX-BALANCE','FX-IMBALANCE','FX-H1-TREND-RETEST'].includes(r.id)||
      tf==='1h' && ['FX-IMBALANCE','FX-SESSION-HOUR'].includes(r.id));
  }
  const requests=scanSymbols.flatMap(symbol=>frames.filter(tf=>needsFrame(symbol,tf)).map(tf=>({symbol,tf:tf as Timeframe})));
  if(signalRules.some(r=>r.tf==='5m') || tracked.some(p=>'frame' in p && p.frame==='5m'))requests.push({symbol:'XAUUSD',tf:'5m'});
  const needCalendar = options.forex && signalRules.some(r=>r.channel==='vip_forex_gold');
  const [, calendarSnapshot] = await Promise.all([
    pool(requests, async ({ symbol, tf }) => {
      try {
        const key = `${symbol}:${tf}`, period = Math.floor(at / WIDTH[tf]), cached = cryptoCache.get(key);
        const isCrypto = symbol.endsWith('USDT');
        let rows: Bar[];
        if (isCrypto && tf !== '4h' && cached?.period === period && cached.rows.at(-1)?.at === period * WIDTH[tf]) {
          rows = cached.rows;
        } else {
          const result = isCrypto
            ? await conditionalWatchFeed(db, symbol, tf as '15m'|'1h'|'4h', now, undefined, fetcher, 240, 'USDT_PERPETUAL')
            : await forexReader.load(symbol, tf, 240);
          if (result.error) throw Error('FRAME_UNAVAILABLE_OR_STALE');
          rows = toBars(result.candles, tf).filter(row => row.at <= at);
          if (isCrypto && tf==='4h') markets.get(symbol)!.h4Candles=result.candles.filter(b => Date.parse(b.open_time)+WIDTH['4h']<=at);
          if (scanGoldMomentum && symbol === 'XAUUSD' && tf === '1h' && rows.at(-1)?.at === at)
            markets.get(symbol)!.goldMomentum = goldMomentumAt(result.candles, at);
          if (!rows.length || isCrypto && rows.at(-1)?.at !== period * WIDTH[tf]) throw Error('FRAME_UNAVAILABLE_OR_STALE');
          if (isCrypto && rows.at(-1)?.at === period * WIDTH[tf]) {
            if (cryptoCache.size >= 260) cryptoCache.clear();
            cryptoCache.set(key, { period, rows });
          }
        }
        markets.get(symbol)!.bars[tf] = rows;
      } catch {
        errors.push(`VIP_CANDLES_UNAVAILABLE:${symbol}:${tf}`);
      }
    }),
    needCalendar ? readForexCalendar(db, at, Boolean(options.calendarUrl)).catch(() => undefined) : undefined,
    needCalendar && options.calendarUrl
      ? captureForexCalendar(db, options.calendarUrl, at, fetcher).then(ok => {
        if (!ok) errors.push('VIP_FX_CALENDAR_PROVIDER_UNAVAILABLE');
      }).catch(() => errors.push('VIP_FX_CALENDAR_CAPTURE_FAILED')) : undefined,
  ]);
  if (needCalendar && !calendarSnapshot) errors.push('VIP_FX_CALENDAR_UNAVAILABLE');
  if (hourlyFlow) {
    await pool([...eligible].filter(s => (SIGNAL_SYMBOLS as readonly string[]).includes(s)), async symbol => {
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

  const altSymbols = [...eligible].filter(s => allows(ALT_CANDIDATE_ID,s));
  if (at % WIDTH['1h']===0 && altSymbols.length && eligible.has('BTCUSDT')) {
    await pool([...altSymbols,'BTCUSDT'],async symbol => {
      try {
        const feed=await conditionalWatchFeed(db,symbol,'15m',now,undefined,fetcher,960,'USDT_PERPETUAL');
        markets.get(symbol)!.altCandles=feed.candles.filter(b=>Date.parse(b.open_time)+WIDTH['15m']<=at);
      } catch { errors.push('VIP_ALT_HISTORY_UNAVAILABLE:'+symbol); }
    });
    for (const symbol of altSymbols) markets.get(symbol)!.btcAltCandles=markets.get('BTCUSDT')?.altCandles;
  }

  const marketList = [...markets.values()];
  if (halfHours) for (const m of marketList) {
    if (!m.symbol.endsWith('USDT') && m.bars['15m']) m.bars['30m'] = halfHourBars(m.bars['15m']);
  }
  if(options.arbitration?.observe)for(const m of marketList)for(const [frame,rows] of Object.entries(m.bars)){
    const crypto=m.symbol.endsWith('USDT');
    const observation=scannerObservation(m.symbol,crypto?'vip_crypto':'vip_forex_gold',frame as Timeframe,rows,
      {source:crypto?'BINANCE_USDM_KLINES':'SIGNAL_FOREX_READER',provider:crypto?'BINANCE':forexReader.provider,
       identity:crypto?`${BINANCE}/klines`:forexReader.identity,url:crypto?`${BINANCE}/klines?symbol=${encodeURIComponent(m.symbol)}&interval=${frame}`:null,
       priceBasis:crypto?'Binance USD-M completed-candle reference':forexReader.priceBasis??''},
      [...signalRules.map(s=>s.id),...families].filter(id=>allows(id,m.symbol)),now);
    if(observation)options.arbitration.observe(observation);
  }
  const positionHistory = new Map<string, Bar[]>();
  const oldestMissing = new Map<string, number>();
  const step = WIDTH['15m'];
  for (const p of Object.values(previous.active)) {
    if (!quarterClose || p.channel !== 'vip_crypto' || !Number.isSafeInteger(p.lastAt) || p.lastAt >= at) continue;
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
  if (options.crypto && !errors.includes('VIP_CRYPTO_UNIVERSE_UNAVAILABLE'))
    publishChannels.add('vip_crypto');
  if (options.forex && calendarSnapshot) publishChannels.add('vip_forex_gold');
  // Freeze daily source observations across proposal and commit passes.
  const spotHistoryCache=new Map<string,ReturnType<typeof spotHistory>>();
  const quarterCache=new Map<string,ReturnType<typeof lastClosedSpotQuarter>>();
  const historyFor=(symbol:string)=>{let v=spotHistoryCache.get(symbol);if(!v){v=spotHistory(symbol,at,fetcher);spotHistoryCache.set(symbol,v);}return v;};
  const quarterFor=(symbol:string)=>{let v=quarterCache.get(symbol);if(!v){v=lastClosedSpotQuarter(symbol,at,fetcher);quarterCache.set(symbol,v);}return v;};
  const finish=async(candidateGate?:CandidateGate,preview=false):Promise<VipBatchStats>=>{
  const measured = new Map<string,number>();
  const advanced = advance(previous, { at, markets: marketList, universe: eligible, calendar: calendarSnapshot, positionHistory, signalMode,
    publication: true, clockWidth: stepWidth, publishChannels,candidateGate,reviewConditionals:options.arbitration?.reviewRequired,consumerCatalog:options.arbitration?.consumerCatalog,
    strategyEligible: allows, signalModeEntries:true,
    onOutcome: o => measured.set([o.strategy,o.symbol,o.openedAt].join(':'),o.r),
    forexCostVersion: forexChartCostVersion,
    forexRelease: (strategy, symbol) => allows(strategy,symbol) &&
      markets.get(symbol)?.bars[signalCatalog[strategy]?.frame==='5m'?'5m':'15m']?.at(-1)?.at===at,
    selectedStrategies: signalRules,
    cost: (symbol, entry, exit, opened, closed) => symbol.endsWith('USDT') ? (entry + exit) * 0.0008 :
      forexChartCost(symbol, entry, exit, opened, closed, pair => markets.get(pair)?.bars['15m'] ?? []) });
  const events = advanced.events.map(e => {
    const spec=signalCatalog[e.strategy_id];
    return spec ? {...e,strategy_version:SIGNAL_VERSION,track:spec.track,expected_holding:spec.hold,
      ...(e.signal_status==='CONFIRMED' && {entry_expires_at:new Date(e.entry_window?.entry_deadline_ms ?? at+(e.management==='FULL_TARGET'?16:15)*60_000).toISOString()})} : e;
  });
  const results = advanced.results.map(r=>{
    const p=previous.active[r.setupId];
    return p?.version ? {...r,strategy:p.strategy,symbol:p.symbol,version:p.version,netR:measured.get([p.strategy,p.symbol,p.openedAt].join(':'))} : r;
  });
  const spotEvents:SpotEvent[]=[], spotResults:SpotResult[]=[];
  let spotRows=0, spotSymbols=0;
  const spots=advanced.state.spotTrend ?? {};
  const spotWatches=advanced.state.spotWatches ?? {};
  for (const symbol of DAILY_SYMBOLS) {
    const priorWatch=spotWatches[symbol];
    const enabled=options.crypto && allows(DAILY_TREND_ID,symbol);
    const boundary=Math.floor(at/WIDTH['1d'])*WIDTH['1d'];
    const watchProfileFits=!candidateGate||signalProfileTermsFit('vip_crypto',{strategyId:DAILY_TREND_ID,frame:'1d',management:'DAILY_SPOT_TRAIL',maximumHoldingSeconds:null},options.arbitration?.consumerCatalog);
    if (enabled && watchProfileFits && at%WIDTH['1d']===WIDTH['1d']-WIDTH['15m'] && !spots[symbol] && !priorWatch) {
      try {
        const [history,last]=await Promise.all([historyFor(symbol),quarterFor(symbol)]);
        spotRows+=history.candles.length+1;spotSymbols++;
        const watch=spotClosingWatch(symbol,history,at,last);
        if(watch){spotWatches[symbol]=watch;spotEvents.push(watch);}
      } catch {errors.push('VIP_SPOT_WATCH_HISTORY_UNAVAILABLE:'+symbol);}
      continue;
    }
    const cancelWatch=()=>{
      if(!priorWatch)return;
      const {conditional_id,expires_at,trigger_condition,projected_entry,...terms}=priorWatch;
      spotEvents.push({...terms,signal_status:'CANCELLED',parent_conditional_id:conditional_id,
        timestamp_utc:new Date(at).toISOString(),cancel_reason:'EXPIRED'});
      delete spotWatches[symbol];
    };
    if (priorWatch && (!enabled || at>Date.parse(priorWatch.expires_at)))cancelWatch();
    if (!(enabled && at===boundary) && !(spots[symbol] && spots[symbol].lastDaily<boundary)) continue;
    try {
      const history=await historyFor(symbol);
      spotRows+=history.candles.length; spotSymbols++;
      if(options.arbitration?.observe){
        const observation=scannerObservation(symbol,'vip_crypto','1d',history.candles.map(b=>({at:Date.parse(b.open_time)+WIDTH['1d'],open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume})),
          {source:'BINANCE_SPOT_KLINES',provider:'BINANCE',identity:'https://data-api.binance.vision/api/v3/klines',url:`https://data-api.binance.vision/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=1d`,priceBasis:'Binance Spot completed-candle reference'},enabled?[DAILY_TREND_ID]:[],now);
        if(observation)options.arbitration.observe(observation);
      }
      const occupiedHere=candidateGate&&Object.values(advanced.state.active).some(p=>p.published&&!p.primaryDone&&p.symbol===symbol);
      const update=advanceSpotTrend(spots,symbol,history,at,enabled&&!occupiedHere);
      const confirmed=update.events.find(e=>e.signal_status==='CONFIRMED');
      if(confirmed&&candidateGate&&!candidateGate(vipCandidate(confirmed.parent_conditional_id,symbol,'vip_crypto','LONG','legacy',confirmed.entry_price,confirmed.sl,null,history.candles.map(b=>({at:Date.parse(b.open_time)+WIDTH['1d'],open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume})),
        {strategyId:DAILY_TREND_ID,frame:'1d',source:'BINANCE_SPOT_KLINES',regime:'Native daily trend rule',entryExpiresAt:Date.parse(confirmed.entry_expires_at),management:'DAILY_SPOT_TRAIL',maximumHoldingSeconds:null},options.arbitration?.consumerCatalog))){
        delete spots[symbol];update.events.length=0;
      }
      if(spotWatches[symbol] && at===Date.parse(spotWatches[symbol].expires_at)){
        if(update.events.some(e=>e.signal_status==='CONFIRMED')){
          spotEvents.push(...update.events.filter(e=>e.signal_status!=='CONDITIONAL'));
          delete spotWatches[symbol];
        } else {cancelWatch();}
      } else {spotEvents.push(...update.events);}
      spotResults.push(...update.results);
    } catch { errors.push('VIP_SPOT_DAILY_HISTORY_UNAVAILABLE:'+symbol); }
  }
  if(Object.keys(spotWatches).length || advanced.state.spotWatches)advanced.state.spotWatches=spotWatches;
  if (Object.keys(spots).length || advanced.state.spotTrend) advanced.state.spotTrend=spots;
  if(!preview){
  const { data: committed, error: commitError } = await db.rpc(commit, {
    p_version: saved.version, p_state: { ...advanced.state, forexFeedIdentity: forexReader.identity }, p_events: sourceEvents([...events,...spotEvents]), p_results: [...results,...spotResults],
  });
  if (commitError || committed !== true) throw Error('VIP_ENGINE_BATCH_COMMIT_FAILED');
  }
  return { at, symbols: marketList.filter(m => Object.values(m.bars).some(rows=>rows.length)).length+spotSymbols,
    candles: spotRows+marketList.reduce((total, m) => total + Object.values(m.bars).reduce((n, rows) => n + rows.length, 0), 0),
    events: events.length+spotEvents.length, confirmed: [...events,...spotEvents].filter(e => e.signal_status === 'CONFIRMED').length,
    errors: errors.sort(), skipped: false };
  };
  if(options.arbitration){const preview=await finish(options.arbitration.collect,true);options.arbitration.defer(gate=>finish(gate));return preview;}
  return finish();
}
