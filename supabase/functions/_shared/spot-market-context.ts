import { decodeNativeKline } from './native-kline.ts';

const day = 86_400_000;
export const spotContextHeading = 'Spot market context';
export type SpotContext = { symbol: string; closedAt: number; close: number; support: number; resistance: number;
  direction: 'rising'|'falling'|'flat'; accumulation: boolean };

/** Descriptive levels from the preceding twenty complete spot days. The latest close can test those levels. */
export async function readSpotContext(symbol: string, now: number, fetcher: typeof fetch = fetch): Promise<SpotContext> {
  const end = Math.floor(now / day) * day, start = end - 21 * day;
  const query = new URLSearchParams({symbol, interval:'1d', startTime:String(start), endTime:String(end-1), limit:'21'});
  const response = await fetcher('https://data-api.binance.vision/api/v3/klines?' + query, {signal:AbortSignal.timeout(8000)});
  if (!response.ok) throw Error('SPOT_CONTEXT_FETCH_FAILED');
  const data: unknown = await response.json();
  if (!Array.isArray(data) || data.length !== 21) throw Error('SPOT_CONTEXT_INCOMPLETE');
  const bars = data.map((row, i) => {
    const open = start + i*day;
    if (!Array.isArray(row) || Number(row[0]) !== open || Number(row[6]) !== open+day-1) throw Error('SPOT_CONTEXT_GAP');
    const b = decodeNativeKline(symbol,'1d',row,'SPOT');
    if (!(b.volume>0 && b.quote_volume!>0)) throw Error('SPOT_CONTEXT_NO_VOLUME');
    return b;
  });
  const prior=bars.slice(0,-1), b=bars[20];
  const support=Math.min(...prior.map(x=>x.low)), resistance=Math.max(...prior.map(x=>x.high));
  const average=prior.reduce((sum,x)=>sum+x.close,0)/prior.length;
  return {symbol,closedAt:end,close:b.close,support,resistance,
    direction:b.close>average?'rising':b.close<average?'falling':'flat',
    accumulation:b.low<=support && b.close>support && b.close>b.open && b.taker_buy_quote_volume!>.5*b.quote_volume!};
}

export function spotContextSection(rows: readonly SpotContext[], now: number) {
  const end=Math.floor(now/day)*day;
  const observed=rows.filter(r=>r && r.closedAt===end && ['BTCUSDT','ETHUSDT','SOLUSDT'].includes(r.symbol) &&
    [r.close,r.support,r.resistance].every(v=>Number.isFinite(v)&&v>0) && r.support<=r.resistance &&
    ['rising','falling','flat'].includes(r.direction));
  if(!observed.length)return [];
  const price=(n:number)=>new Intl.NumberFormat('en',{maximumSignificantDigits:7,useGrouping:false}).format(n);
  return [{heading:spotContextHeading,body:'Binance Spot daily close · '+new Date(end).toISOString().slice(0,10)+' 00:00 UTC\n'+
    observed.map(r=>r.symbol+' · '+r.direction+' vs 20-day average · close '+price(r.close)+' · support '+price(r.support)+
      ' · resistance '+price(r.resistance)+(r.accumulation?' · Accumulation watch: price reclaimed support with majority taker buying.':'')).join('\n')}];
}
