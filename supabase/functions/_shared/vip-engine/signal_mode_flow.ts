import { SIGNAL_SYMBOLS } from './signal_mode.ts';
import { WIDTH, type Bar, type Direction, type Market } from './types.ts';

export const FLOW_FAMILIES = ['basis_shock', 'spot_breadth'] as const;
export type FlowFamily = typeof FLOW_FAMILIES[number];
const hour = WIDTH['1h'];

// These two hourly studies publish final geometry on confirmation. The preceding watch is provisional.
export type FlowWatch = {
  id: string; family: FlowFamily; symbol: string; direction: Direction; at: number;
  entry: number; stop: number; target: number; low: number; high: number; atr: number;
};
type Features = { close: number; priorClose: number; atr: number; location: number; spotImpulse: number;
  spotFlow: number; perpFlow: number; basisZ: number };

function validHours(rows: readonly Bar[], at: number) {
  return rows.length === 74 && rows.every((b, i) => b.at === at - (73 - i) * hour &&
    [b.open, b.high, b.low, b.close, b.volume, b.quoteVolume, b.buyQuote].every(Number.isFinite) &&
    b.low > 0 && b.volume > 0 && b.high >= Math.max(b.close, b.open) && b.low <= Math.min(b.open, b.close) &&
    b.quoteVolume! > 0 && b.buyQuote! >= 0 && b.buyQuote! <= b.quoteVolume!);
}

function flow(rows: readonly Bar[]) {
  return 2 * rows.reduce((sum, b) => sum + b.buyQuote!, 0) / rows.reduce((sum, b) => sum + b.quoteVolume!, 0) - 1;
}

function features(market: Market, at: number): Features | undefined {
  const p = (market.bars['1h'] ?? []).slice(-74), s = (market.spotHours ?? []).slice(-74);
  if (!validHours(p, at) || !validHours(s, at)) return;
  const last = p[73], spot = s[73];
  const atr = p.slice(-20).reduce((sum, b, i) =>
    sum + Math.max(b.high, p[53 + i].close) - Math.min(b.low, p[53 + i].close), 0) / 20;
  if (!(atr > 0)) return;
  const basis = p.slice(-49).map((b, i) => 10000 * (b.close / s[25 + i].close - 1));
  const current = basis.pop()!;
  const center = basis.reduce((sum, v) => sum + v, 0) / 48;
  const deviation = Math.sqrt(basis.reduce((sum, v) => sum + (v - center) ** 2, 0) / 47);
  basis.sort((a, b) => a - b);
  return { close: last.close, priorClose: p[72].close, atr,
    location: (last.close - last.low) / (last.high - last.low),
    spotImpulse: (spot.close - s[70].close) / atr,
    spotFlow: flow(s.slice(-3)), perpFlow: flow(p.slice(-3)),
    basisZ: (current - (basis[23] + basis[24]) / 2) / Math.max(2, deviation) };
}

export function flowFeatures(markets: readonly Market[], at: number) {
  const result = new Map<string, Features>();
  if (at % hour) return result;
  for (const m of markets) {
    if (!(SIGNAL_SYMBOLS as readonly string[]).includes(m.symbol)) continue;
    const values = features(m, at);
    if (values) result.set(m.symbol, values);
  }
  return result;
}

function bracket(entry: number, atr: number, side: number) {
  const risk = 4 * atr;
  return { entry, atr, low: entry - .35 * risk, high: entry + .35 * risk,
    stop: entry - side * risk, target: entry + side * 2 * risk };
}

export function flowWatches(panel: ReturnType<typeof flowFeatures>, at: number, families: readonly FlowFamily[]) {
  const watches: FlowWatch[] = [];
  const impulses = [...panel.values()].map(v => v.spotImpulse);
  for (const [symbol, v] of panel) {
    // Average percentile on a tie, matching the original panel's pandas rank(pct=True).
    const rank = (impulses.filter(x => x < v.spotImpulse).length +
      (impulses.filter(x => x === v.spotImpulse).length + 1) / 2) / impulses.length;
    for (const direction of ['LONG', 'SHORT'] as const) {
      const side = direction === 'LONG' ? 1 : -1;
      for (const family of families) {
        const setup = family === 'basis_shock'
          ? side * v.basisZ < -1.5 && side * v.spotFlow > .03 && side * v.spotImpulse > 0
          : panel.size === SIGNAL_SYMBOLS.length && (side === 1 ? rank : 1 - rank) > .7 &&
            side * v.spotFlow > .06 && side * (v.spotFlow - v.perpFlow) > .04;
        const plan = bracket(v.close, v.atr, side);
        if (setup && Math.min(plan.stop, plan.target) > 0) watches.push({
          ...plan, id: ['vip-v1', family, symbol, direction, at].join(':'), family, symbol, direction, at,
        });
      }
    }
  }
  return watches;
}

export function confirmFlow(w: FlowWatch, panel: ReturnType<typeof flowFeatures>, at: number) {
  const v = panel.get(w.symbol);
  if (at !== w.at + hour || !v) return;
  const side = w.direction === 'LONG' ? 1 : -1;
  if (!(side * (v.close - v.priorClose) > 0 && (side === 1 ? v.location : 1 - v.location) > .55)) return;
  const plan = bracket(v.close, v.atr, side);
  if (Math.min(plan.stop, plan.target) > 0) return { ...w, ...plan };
}

export function flowRegimeAllows(family: FlowFamily, side: number, closes: readonly Bar[], watchAt: number) {
  const width = WIDTH['4h'], end = Math.floor(watchAt / width) * width, rows = closes.slice(-13);
  if (rows.length !== 13 || rows.some((b, i) => b.at !== end - (12 - i) * width || !(b.close > 0))) return false;
  const path = rows.slice(1).reduce((sum, b, i) => sum + Math.abs(b.close - rows[i].close), 0);
  const value = path ? (rows[12].close - rows[0].close) / path : 0;
  return family === 'basis_shock' ? Math.abs(value) <= .30 : side * value >= .30;
}
