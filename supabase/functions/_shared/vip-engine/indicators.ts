import { atrRootV1, emaRootV1, relativeVolume, rsiRootV1, trueRange } from '../indicator-engine.ts';
import type { Bar, Direction } from './types.ts';

export const mean = (v: readonly number[]) => v.reduce((sum, x) => sum + x, 0) / v.length;
export const closes = (b: readonly Bar[]) => b.map(x => x.close);
export const high = (b: readonly Bar[]) => Math.max(...b.map(x => x.high));
export const low = (b: readonly Bar[]) => Math.min(...b.map(x => x.low));
export const body = (b: Bar) => Math.abs(b.close - b.open);
export const ema = (b: readonly Bar[], n: number) => b.length >= n ? emaRootV1(closes(b), n) : NaN;
export const rsi = (b: readonly Bar[]) => b.length > 14 ? rsiRootV1(closes(b), 14) : NaN;
const indicatorBars = (b: readonly Bar[]) => b.map(x => ({ ...x, open_time: '' }));
export const atr = (b: readonly Bar[], n = 14) => b.length > n ? atrRootV1(indicatorBars(b), n) : NaN;
export const volume = (b: readonly Bar[]) => b.length > 20 ? relativeVolume(indicatorBars(b), 20) : 0;
export const sign = (d: Direction) => d === 'LONG' ? 1 : -1;
export const bullish = (b: Bar) => b.close > b.open;
export const day = (t: number) => Math.floor(t / 86_400_000) * 86_400_000;

export function directional(rows: readonly Bar[], d: Direction): readonly Bar[] {
  if (d === 'LONG') return rows;
  return rows.map(b => ({ ...b, open: -b.open, close: -b.close, high: -b.low, low: -b.high }));
}

/** Wilder's smoothed directional movement and smoothed DX. */
export function adx(rows: readonly Bar[], period = 14): number {
  if (rows.length < period * 2) return NaN;
  let tr = 0, plus = 0, minus = 0, value = 0, count = 0;
  for (let i = 1; i < rows.length; i++) {
    const b = rows[i], prev = rows[i - 1];
    const up = b.high - prev.high, down = prev.low - b.low;
    const retain = i <= period ? 1 : 1 - 1 / period;
    plus = plus * retain + (up > 0 && up > down ? up : 0);
    minus = minus * retain + (down > 0 && down > up ? down : 0);
    tr = tr * retain + trueRange({ ...b, open_time: '' }, prev.close);
    if (i < period) continue;
    const dx = tr > 0 && plus + minus > 0 ? 100 * Math.abs(plus - minus) / (plus + minus) : 0;
    count++;
    value = count <= period ? value + dx / period : value + (dx - value) / period;
  }
  return value;
}

export function pivots(rows: readonly Bar[], side: 'high' | 'low', wings = 2): Bar[] {
  return rows.filter((b, i) => {
    if (i < wings || i + wings >= rows.length) return false;
    const compare = (x: Bar) => side === 'high' ? b.high > x.high : b.low < x.low;
    return rows.slice(i - wings, i).every(compare) && rows.slice(i + 1, i + wings + 1).every(compare);
  });
}

export function vwap(rows: readonly Bar[]) {
  const total = rows.reduce((sum, b) => sum + b.volume, 0);
  const typical = (b: Bar) => (b.high + b.low + b.close) / 3;
  const value = rows.reduce((sum, b) => sum + typical(b) * b.volume, 0) / total;
  const deviation = Math.sqrt(rows.reduce((sum, b) => sum + (typical(b) - value) ** 2 * b.volume, 0) / total);
  return { value, deviation };
}

export function completeWindow(rows: readonly Bar[], start: number, end: number, width: number) {
  const result = rows.filter(b => b.at > start && b.at <= end);
  return result.length === (end - start) / width && result.every((b, i) => b.at === start + (i + 1) * width)
    ? result : [];
}
