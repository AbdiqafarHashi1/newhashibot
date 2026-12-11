import { nativeSignalCatalog,nativeSpec } from './native-catalog.ts';
import { SIGNAL_FRAMES, SIGNAL_SYMBOLS } from './signal_mode.ts';
import { FOREX_UNIVERSE } from './forex-universe.ts';

export const SIGNAL_VERSION = '1.0.0';
const majors = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];
const gold = ['XAUUSD'];
const poundsYen = ['GBPUSD', 'USDJPY'];
export const cryptoWatchlist = [...SIGNAL_SYMBOLS, 'BNBUSDT', 'LINKUSDT', 'AVAXUSDT', 'LTCUSDT', 'BCHUSDT'];
export type SignalTrack = 'SCALP' | 'INTRADAY' | 'SWING';
type Spec = { label: string; symbols: readonly string[]; frame: string; hold: string; track: SignalTrack };
export const signalCatalog: Record<string, Spec> = {
  ...nativeSignalCatalog,
  ...Object.fromEntries(Object.entries(SIGNAL_FRAMES).map(([id,frame]) => [id,{
    label:({'SM-trend-pullback':'Trend midpoint pullback','SM-range-rotation':'Range support and resistance',
      'SM-session-break':'Session opening range retest','SM-inside-flag':'Inside flag continuation','SM-failed-extreme':'Failed multi-day extreme'} as Record<string,string>)[id],
    frame, symbols:SIGNAL_SYMBOLS,hold:'Up to 24 hours',track:'INTRADAY' as const}])),
  basis_shock: { label: 'Basis shock', symbols: SIGNAL_SYMBOLS, frame: '1h', hold: 'Up to 24 hours', track: 'INTRADAY' },
  spot_breadth: { label: 'Spot breadth', symbols: SIGNAL_SYMBOLS, frame: '1h', hold: 'Up to 24 hours', track: 'INTRADAY' },
  swing_continuation: { label: 'H4 swing continuation', symbols: majors, frame: '4h', hold: 'Up to 6 days', track: 'SWING' },
  'crypto.daily-ema-trend': { label: 'BTC/ETH spot trend', symbols: ['BTCUSDT','ETHUSDT'], frame: '1d', hold: 'Days to weeks, until the daily trail or regime exit', track: 'SWING' },
  'crypto.alt-relative-strength-v1': { label: 'Altcoin relative strength', symbols: ['BNBUSDT','SOLUSDT','XRPUSDT'], frame: '1h', hold: 'Up to 24 hours', track: 'INTRADAY' },
  'CR-EMA-SCALP': { label: 'M15 EMA pullback and reclaim', symbols: ['SOLUSDT'], frame: '15m', hold: 'Up to 60 minutes', track: 'SCALP' },
  'FX-EMA-SCALP': { label: 'M15 EMA pullback and reclaim', symbols: poundsYen, frame: '15m', hold: 'Up to 60 minutes', track: 'SCALP' },
  'FX-H1-TREND-RETEST': { label: 'H4 trend and hourly breakout retest', symbols: poundsYen, frame: '1h', hold: 'Up to 36 hours', track: 'SWING' },
  'FX-H1-PULLBACK': { label: 'Currency H1 structural pullback', symbols: poundsYen, frame: '1h', hold: 'Up to 4 hours', track: 'INTRADAY' },
  'CR-COMPRESSION': { label: 'M15 compression breakout', symbols: majors, frame: '15m', hold: 'Up to 45 minutes', track: 'SCALP' },
  'FX-GOLD-H1-MOMENTUM': { label: 'Gold H1 momentum', symbols: gold, frame: '1h', hold: 'Up to 2 hours', track: 'INTRADAY' },
  'FX-GOLD-M5-PULLBACK': { label: 'Gold M5 trend pullback', symbols: gold, frame: '5m', hold: 'Typically 8–12 minutes in sampled blocks, up to 2 hours', track: 'SCALP' },
  'FX-GOLD-M5-BAND': { label: 'Gold M5 band re-entry', symbols: gold, frame: '5m', hold: 'Typically 11–33 minutes in sampled blocks, up to 2 hours', track: 'SCALP' },
  'FX-IMBALANCE': {label:'M15 imbalance retest',symbols:FOREX_UNIVERSE.filter(s=>s!=='XAGUSD'),frame:'15m',hold:'Up to 4 hours',track:'INTRADAY'},
  'FX-OPEN-DRIVE': {label:'H1 session opening breakout',symbols:FOREX_UNIVERSE.filter(s=>s!=='XAGUSD'),frame:'1h',hold:'Up to 4 hours',track:'INTRADAY'},
  'FX-H4-FAILURE': {label:'H4 failed breakout reversal',symbols:['EURGBP'],frame:'4h',hold:'Up to 8 hours',track:'INTRADAY'},
  'FX-SESSION-HOUR': {label:'Recurring session-hour direction',symbols:FOREX_UNIVERSE.filter(s=>!s.startsWith('XA')),frame:'30m',hold:'Up to 1 hour',track:'SCALP'},
  'FX-BALANCE': { label: 'Gold M30 range rotation', symbols: gold, frame: '30m', hold: 'Up to 4 hours', track: 'INTRADAY' },
  'FX-COMPRESSION': { label: 'M15 compression breakout', symbols: poundsYen, frame: '15m', hold: 'Up to 45 minutes', track: 'SCALP' },
  'FX-H4-CHANNEL': { label: 'H4 channel breakout', symbols: poundsYen, frame: '4h', hold: 'Up to 48 hours', track: 'SWING' },
};
export const customerSignalSymbols: Readonly<Record<string,readonly string[]>> = {
  'crypto.daily-ema-trend':['ETHUSDT'], basis_shock:['AAVEUSDT'], spot_breadth:['DOGEUSDT'],
  'FX-GOLD-H1-MOMENTUM':['XAUUSD'],
  swing_continuation:['SOLUSDT'], 'CR-EMA-SCALP':['SOLUSDT'],
  'FX-H1-PULLBACK':['GBPUSD','USDJPY'], 'FX-BALANCE':['XAUUSD'],
};

export type SignalControl = { strategy_id: string; version: string; enabled_symbols: string[]; publication_symbols: string[]; shadow_enabled: boolean;
  publication_enabled: boolean; release_status: 'PRIVATE' | 'ELIGIBLE' | 'REJECTED' };

export function allowedStrategy(controls: readonly SignalControl[], mode: 'SHADOW' | 'PUBLISH', strategy: string, symbol: string) {
  // Native strategies use their own five-minute reference lane.
  if(nativeSpec(strategy)) return false;
  const spec = signalCatalog[strategy];
  return Boolean(spec?.symbols.includes(symbol) && controls.some(c => c.strategy_id === strategy && c.version === SIGNAL_VERSION &&
    c.enabled_symbols.includes(symbol) && (mode === 'SHADOW' ? c.shadow_enabled && c.release_status !== 'REJECTED' :
      customerSignalSymbols[strategy]?.includes(symbol) && c.publication_enabled && c.release_status === 'ELIGIBLE' && c.publication_symbols.includes(symbol))));
}

export function liquidCryptoWatchlist(tickers: readonly {symbol:string;quoteVolume:number}[], traded: ReadonlySet<string>, budget = 15) {
  const limit = Number.isInteger(budget) && budget >= 10 && budget <= 35 ? budget : 15;
  const liquid = tickers.filter(t => traded.has(t.symbol) && /^[A-Z0-9]+USDT$/.test(t.symbol) &&
    Number.isFinite(t.quoteVolume) && t.quoteVolume >= 10_000_000);
  const fresh = new Set(liquid.map(t => t.symbol));
  const base = cryptoWatchlist.filter(s => fresh.has(s));
  const additions = liquid.filter(t => t.quoteVolume > 100_000_000 && !cryptoWatchlist.includes(t.symbol))
    .sort((a,b) => b.quoteVolume - a.quoteVolume || a.symbol.localeCompare(b.symbol));
  return [...new Set([...base, ...additions.map(t => t.symbol)])].slice(0, limit);
}

export const forexWatchlist = (silver: boolean) => FOREX_UNIVERSE.filter(s => silver || s !== 'XAGUSD');
