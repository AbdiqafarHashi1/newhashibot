import {CELL47_SYMBOLS, cell47SlotAvailable, type Cell47Stage, type Cell47Symbol} from '../../../supabase/functions/_shared/cell47-profile.ts';
import {cell47AccountPlan, cell47VenueQuantity, type Cell47AccountSnapshot} from '../../../supabase/functions/_shared/cell47-planner.ts';
import type {Cell47Bar} from '../../../supabase/functions/_shared/cell47-signals.ts';

export const SHOCK_ID = 'idiosyncratic_exhaustion.0.runner';
const HOUR = 3600;
const HISTORY = 246;
type Market = Readonly<Record<Cell47Symbol, readonly Cell47Bar[]>>;
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

function deviation(values: number[]) {
  const average = mean(values);
  return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1));
}

function residual(returns: number[], btc: number[], index: number) {
  const a = returns.slice(index - 168, index);
  const b = btc.slice(index - 168, index);
  const av = mean(a), bv = mean(b);
  let covariance = 0, variance = 0;
  for (let i = 0; i < b.length; i++) {
    covariance += (a[i] - av) * (b[i] - bv);
    variance += (b[i] - bv) ** 2;
  }
  if (variance === 0) return NaN;
  const beta = Math.max(-3, Math.min(3, covariance / variance));
  return returns[index] - beta * btc[index];
}

/** Inputs use the same UTC-second, opening-time Cell47Bar convention as the native evaluator. */
export function confirmedShock(market: Market, boundary: number, symbol: Cell47Symbol) {
  if (!Number.isSafeInteger(boundary) || boundary % HOUR || !CELL47_SYMBOLS.includes(symbol)) {
    throw Error('INVALID_SHOCK_BOUNDARY_OR_SYMBOL');
  }
  const returns = new Map<Cell47Symbol, number[]>();
  const peerShock: number[] = [];
  const k = HISTORY - 1;
  for (const name of CELL47_SYMBOLS) {
    const series = market[name]?.slice(-HISTORY);
    if (series?.length !== HISTORY || series.some((bar, i) => bar.t !== boundary - (HISTORY - i) * HOUR
        || ![bar.o, bar.h, bar.l, bar.c, bar.v].every(Number.isFinite) || bar.v < 0
        || bar.l <= 0 || bar.l > Math.min(bar.o, bar.c) || bar.h < Math.max(bar.o, bar.c))) {
      throw Error('CONTIGUOUS_CONFIRMED_CELL47_BARS_REQUIRED');
    }
    const r = series.map((bar, i) => i ? Math.log(bar.c / series[i - 1].c) : NaN);
    returns.set(name, r);
    peerShock.push(r[k - 2] / Math.max(.0001, deviation(r.slice(k - 50, k - 2))));
  }
  peerShock.sort((a, b) => a - b);
  if (Math.abs((peerShock[4] + peerShock[5]) / 2) >= 1) return null;
  const r = returns.get(symbol)!, btc = returns.get('BTCUSDT')!;
  const z = r[k - 2] / Math.max(.0001, deviation(r.slice(k - 50, k - 2)));
  if (Math.abs(z) <= 2) return null;
  const side: 1 | -1 = z < 0 ? 1 : -1;
  const volatility = Math.max(.0001, deviation(r.slice(k - 48, k)));
  if (side * (r[k - 1] + r[k]) / volatility <= .6) return null;
  const residuals: number[] = [];
  for (let i = k - 74; i <= k; i++) residuals.push(residual(r, btc, i));
  const rz = (i: number) => residuals[i] / Math.max(.0002, deviation(residuals.slice(i - 72, i)));
  if (!(Math.abs(rz(72)) > 1.5 && side * rz(74) > .3)) return null;
  const bars = market[symbol].slice(-25);
  const width = 2.2 * mean(bars.slice(1).map((bar,i) =>
    Math.max(bar.h - bar.l, Math.abs(bar.h - bars[i].c), Math.abs(bar.l - bars[i].c))));
  if (!(width > 0)) return null;
  return {symbol, engine: SHOCK_ID, side, stop: width, fillRelative: true, confirmedAt: boundary, maxHoldingHours: 72} as const;
}

interface PreviewInput {
  enabled?: boolean;
  accountId: string;
  stage: Cell47Stage;
  snapshot: Cell47AccountSnapshot;
  liquidatableEquity: number;
  seen: readonly string[];
  market: Market;
  boundary: number;
  symbol: Cell47Symbol;
  reference: number;
  venue: {contractSize: number; lotStep: number; minimumLots: number; maximumLots: number};
}

/** A pure account-scoped research preview; no dispatcher, persistence or broker adapter. */
export function previewShock(input: PreviewInput) {
  const hold = (reason: string) => ({action: 'HOLD', reason} as const);
  if (input.enabled !== true) return hold('PREVIEW_DISABLED');
  if (input.stage !== 'PHASE_1' && input.stage !== 'PHASE_2') return hold('EVALUATION_PREVIEW_ONLY');
  const s = input.snapshot;
  if (!input.accountId.trim() || !Number.isFinite(input.liquidatableEquity) || input.liquidatableEquity <= 0
      || s.now !== input.boundary * 1000 || !Number.isInteger(s.pendingEntries) || s.pendingEntries < 0
      || !Array.isArray(s.openSymbols) || !Number.isFinite(input.reference) || input.reference <= 0) {
    return hold('INCOMPLETE_ACCOUNT_OR_QUOTE');
  }
  const plan = cell47AccountPlan('CFT_2STEP', input.stage, s);
  if (plan.action !== 'ENTER') return plan;
  if (s.equity <= s.dayOpenBalance * .965) return {action: 'FLATTEN', reason: 'FLOATING_DAILY_GUARD_350'} as const;
  const target = input.stage === 'PHASE_1' ? .08 : .05;
  if (input.liquidatableEquity >= s.startingBalance * (1 + target)) {
    return {action: 'FLATTEN', reason: 'EVALUATION_TARGET'} as const;
  }
  if (!cell47SlotAvailable('CFT_2STEP', input.symbol, s.openSymbols)) return hold('SLOT_LIMIT');
  const signal = confirmedShock(input.market, input.boundary, input.symbol);
  if (!signal) return hold('NO_CONFIRMED_ENTRY');
  const id = JSON.stringify([input.accountId, input.stage, signal.engine, signal.symbol, signal.side, signal.confirmedAt]);
  if (input.seen.includes(id)) return hold('DUPLICATE');
  const btc = input.market.BTCUSDT.at(-1)!;
  if (signal.symbol !== 'BTCUSDT' && signal.side * (btc.c / btc.o - 1) < -.02 - 1e-12) return hold('BTC_GUARD');
  const fill = input.reference * (1 + signal.side * .0005);
  const stop = fill - signal.side * signal.stop;
  const takeProfit = fill + signal.side * 3 * signal.stop;
  if (Math.min(takeProfit, stop) <= 0) return hold('INVALID_BRACKET');
  const stopFill = stop * (1 - signal.side * .0005);
  const unitLiability = signal.side * (fill - stopFill) + .0006 * (fill + stopFill);
  const units = Math.min(plan.risk * s.equity / unitLiability, (10 * s.equity - s.grossNotional) / fill);
  if (!(units > 0)) return hold('MARGIN');
  const v = input.venue;
  let lots: number;
  try {
    lots = cell47VenueQuantity(units, v.contractSize, v.lotStep, v.minimumLots, v.maximumLots, false);
  } catch (e) {
    if (e instanceof Error && e.message === 'CELL47_VENUE_MINIMUM_QUANTITY') return hold('VENUE_MINIMUM_QUANTITY');
    throw e;
  }
  return {action: 'ENTRY_PREVIEW', id, signal, fill, stop, takeProfit, lots, risk: plan.risk,
    effectiveRisk: lots * v.contractSize * unitLiability / s.equity, expiry: input.boundary + 72 * HOUR} as const;
}

