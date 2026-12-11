import { consecutiveMarketBars } from './conditional-market.ts';
import type { StrategyCandle } from './professional-strategies.ts';

export const currencyContextHeading = 'Currency and gold levels';
const hour = 3_600_000;

/** Only owner-feed H1 candles can supply a currency or gold level for the editorial. */
export function currencyLevels(symbol:string, rows:readonly StrategyCandle[], now:number) {
  const data=rows.slice(-21), latest=data.at(-1);
  if (!latest || data.length!==21) return;
  const closedAt=Date.parse(latest.open_time)+hour;
  if (!Number.isFinite(closedAt) || now<closedAt || now-closedAt>=hour) return;
  if (data.some((b,i)=>b.symbol!==symbol || b.timeframe!=='1h' || !b.source?.startsWith('mt5_hashibridge:') ||
      !(b.low>0 && b.low<=Math.min(b.open,b.close) && Math.max(b.open,b.close)<=b.high) ||
      i>0 && !consecutiveMarketBars(symbol,Date.parse(data[i-1].open_time),Date.parse(b.open_time),hour))) return;
  const previous=data.slice(0,-1), support=Math.min(...previous.map(b=>b.low)),resistance=Math.max(...previous.map(b=>b.high));
  const mean=previous.reduce((s,b)=>s+b.close,0)/previous.length;
  const price=(n:number)=>Number(n.toPrecision(7));
  return symbol+' · '+(latest.close>mean?'above':latest.close<mean?'below':'at')+' the 20-hour average · support '+price(support)+' · resistance '+price(resistance);
}
