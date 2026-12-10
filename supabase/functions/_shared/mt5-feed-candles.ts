import { FOREX_RUNTIME_SYMBOLS } from './forex-runtime-contracts.ts';
import { VIP_FEED_SYMBOLS } from './vip-engine/forex-universe.ts';

const widths: Record<string, number> = { '5m': 300000, '15m': 900000, '1h': 3600000, '4h': 14400000, '1d': 86400000 };
const standardSymbols = new Set<string>([...FOREX_RUNTIME_SYMBOLS, 'XAGUSD', 'GBPJPY', 'EURJPY', 'DXY']);
const coreFrames = ['5m', '15m', '1h', '4h'];

type Feed = Record<string, any>;
function closedRows(rows: Feed[], now: number, required: string[]) {
  const seen = new Set<string>(), closed: Feed[] = [];
  for (const row of rows) {
    const width = widths[row?.timeframe], at = Date.parse(row?.open_time);
    if (!width || !Number.isFinite(at) || at > now ||
        ![row.open, row.high, row.low, row.close].every(n => Number.isFinite(n) && n > 0) ||
        row.low > Math.min(row.open, row.close) || row.high < Math.max(row.open, row.close) ||
        !Number.isFinite(row.tick_volume) || row.tick_volume < 0) throw Error('MT5_FEED_CANDLE_INVALID');
    const key = row.timeframe + ':' + at;
    if (seen.has(key)) throw Error('MT5_FEED_CANDLE_DUPLICATE');
    seen.add(key);
    if (at + width <= now) {
      const { timeframe, open_time, open, high, low, close, tick_volume } = row;
      closed.push({ timeframe, open_time, open, high, low, close, tick_volume });
    }
  }
  if (required.some(tf => closed.filter(c => c.timeframe === tf).length < 55))
    throw Error('MT5_FEED_CLOSED_HISTORY_INCOMPLETE');
  return closed;
}

export function closedMt5FeedCandles(value: unknown, now = Date.now()) {
  if (!Array.isArray(value) || value.length > 1000) throw Error('MT5_FEED_CANDLES_INVALID');
  return closedRows(value, now, value.some(c => c?.timeframe === '1d') ? [...coreFrames, '1d'] : coreFrames);
}

/** Partial observations are scoped to the owner investor VIP feed. Certify only complete core coverage. */
export function prepareMt5FeedBatch(input: unknown, vip: boolean, now: number) {
  if (!Array.isArray(input) || !input.length || input.length > VIP_FEED_SYMBOLS.size) throw Error('MT5_MARKET_DATA_PAYLOAD_INVALID');
  const seen = new Set<string>(), feeds: Feed[] = [];
  const frames: Record<string, string[]> = {}, rejected: string[] = [];
  for (const row of input) {
    const symbol = row?.canonical_symbol;
    if (!(vip ? VIP_FEED_SYMBOLS : standardSymbols).has(symbol) || seen.has(symbol)) throw Error('MT5_MARKET_DATA_PAYLOAD_INVALID');
    seen.add(symbol);
    const observed = Date.parse(row.last_update_at);
    const validSpec = typeof row.broker_symbol === 'string' && row.broker_symbol.trim() &&
      Number.isSafeInteger(row.digits) && row.digits >= 0 && Number.isFinite(row.point) && row.point > 0;
    if (!validSpec || !Number.isFinite(row.bid) || !Number.isFinite(row.ask) || row.bid <= 0 || row.ask < row.bid ||
        !Number.isFinite(observed) || observed > now || !Array.isArray(row.candles) || row.candles.length > 1000) {
      if (!vip) throw Error('MT5_MARKET_DATA_PAYLOAD_INVALID');
      rejected.push(symbol);
      continue;
    }
    let candles: Feed[];
    if (vip) {
      candles = [];
      const groups = new Map<string, Feed[]>();
      for (const c of row.candles) {
        const tf = c?.timeframe;
        if (!Object.hasOwn(widths, tf)) {
          if (!rejected.includes(symbol + ':unknown_frame')) rejected.push(symbol + ':unknown_frame');
          continue;
        }
        const group = groups.get(tf) ?? [];
        group.push(c);
        groups.set(tf, group);
      }
      for (const [tf, group] of groups) {
        try { candles.push(...closedRows(group, now, [tf])); }
        catch { rejected.push(symbol + ':' + tf); }
      }
    } else {
      candles = closedMt5FeedCandles(row.candles, now);
    }
    if (!candles.length) continue;
    feeds.push({ ...row, candles });
    if (now - observed <= 120000 && (!vip || row.market_open === true)) {
      const fresh = candles.filter(c => !vip || now - Date.parse(c.open_time) - widths[c.timeframe] <= 2 * widths[c.timeframe]);
      if (fresh.length) frames[symbol] = [...new Set<string>(fresh.map(c => c.timeframe))];
    }
  }
  if (!feeds.length || !vip && FOREX_RUNTIME_SYMBOLS.some(s => !seen.has(s))) throw Error('MT5_MARKET_DATA_PAYLOAD_INVALID');
  const complete = FOREX_RUNTIME_SYMBOLS.every(s => coreFrames.every(tf => frames[s]?.includes(tf)));
  const status = complete ? 'HEALTHY' : vip && Object.keys(frames).length ? 'PARTIAL' : 'STALE';
  return { feeds, frames, status, complete, rejected };
}
