import type { StrategyCandle } from '../professional-strategies.ts';
import type { SignalTrack } from './release-catalog.ts';
export const WIDTH = { '5m': 300_000, '15m': 900_000, '30m': 1_800_000, '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000 } as const;
export type Timeframe = keyof typeof WIDTH;
export type Channel = 'vip_crypto' | 'vip_forex_gold';
export type Direction = 'LONG' | 'SHORT';
export type Bar = { at: number; open: number; high: number; low: number; close: number; volume: number;
  askLow?: number; quoteVolume?: number; buyQuote?: number };
export type Calendar = { observedAt: number; events: readonly { at: number; currency: string }[] };
export type Market = {
  symbol: string; bars: Partial<Record<Timeframe, readonly Bar[]>>;
  h4Candles?: readonly StrategyCandle[]; altCandles?: readonly StrategyCandle[]; btcAltCandles?: readonly StrategyCandle[];
  goldMomentum?: { at: number; direction: Direction; entry: number; stop: number };
  dxy?: readonly Bar[]; funding?: { at: number; rate: number; intervalHours: number }; spotHours?: readonly Bar[];
};
export type Params = { buffer: number; volume: number; adx: number; tp1: number };
export type Setup = {
  level: number; invalidation: number; entry: number; rule: string;
  ceiling?: number; thesisAt?: number; levels?: readonly number[]; session?: string;
};
export type Context = {
  bars: (tf: Timeframe) => readonly Bar[]; dxy: readonly Bar[];
  b: Bar; p: readonly Bar[]; rows: readonly Bar[]; at: number; atr: number;
  goldMomentum?: Market['goldMomentum']; funding?: Market['funding']; direction: Direction; params: Params;
};
export type Strategy = {
  id: string; channel: Channel; tf: Timeframe; regime: string;
  reversal?: boolean; symbol?: string; volume?: number; triggerBars?: number;
  setup(c: Context): Setup | undefined;
  confirm(c: Context, setup: Setup, age: number): number | undefined;
  invalid?(c: Context, setup: Setup): boolean;
  fixedStopAtr?: number;
  /** Fixed full-target subscriber contract for the offline/opt-in Forex research catalogue. */
  signalMode?: { holdMinutes: number; zoneR: number; targetR: number; stop: 'structure' | 'source' };
  fxPairsOnly?: boolean;
};
export type EntryWindow = { zone_low: number; zone_high: number; entry_deadline_ms: number; exit_ms: number };
export type Targets = { sl: number; tp1: number; tp2: number };
export type SignalTerms = { entry_low: number; entry_high: number; management: 'FULL_TARGET';
  exit_by: string; setup_frame: string; grade?: 'A++' };
type Identity = { price_basis?: string; strategy_version?: string; track?: SignalTrack; expected_holding?: string; entry_expires_at?: string; channel: Channel; strategy_id: string; symbol: string; direction: Direction };
export type CancelReason = 'FRONT_RUN_TP1' | 'EXPIRED' | 'CORRELATION_BLOCK';
export type LifecycleEvent =
  | (Identity & Targets & Partial<SignalTerms> & { signal_status: 'CONDITIONAL'; conditional_id: string; trigger_condition: string;
      projected_entry: number; quality_score?: number; expiry_candles: number; expires_at?: string; timestamp_utc: string })
  | (Identity & Targets & Partial<SignalTerms> & { signal_status: 'CONFIRMED'; parent_conditional_id: string; entry_price: number; entry_window?: EntryWindow;
      atr: number; regime_tag: string; quality_score?: number; ranking_reason: string; timestamp_utc: string })
  | { signal_status: 'CANCELLED'; parent_conditional_id: string; symbol: string; strategy_id: string;
      cancel_reason: CancelReason; observation?: 'ASK_UNAVAILABLE'; timestamp_utc: string };
