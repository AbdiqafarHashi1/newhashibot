import {escapeSubscriberHtml as html,compactSubscriberText,subscriberPrice,subscriberSymbol,subscriberDisplayTime as displayTime,subscriberSourceLabel} from '../subscriber-copy.ts';
import { calculateActiveIndicators } from '../active-validation-runtime.ts';
import { admitDailyRows, dailySeries, evaluateDailyTrend } from '../daily-trend.ts';
import { DAILY_TREND_ID, DAILY_SYMBOLS } from '../daily-trend-contract.ts';
import { decodeNativeKline } from '../native-kline.ts';
import type { StrategyCandle } from '../professional-strategies.ts';
import { SIGNAL_VERSION, signalCatalog } from './release-catalog.ts';
import { WIDTH } from './types.ts';

const day = WIDTH['1d'];
// Both source histories restart on the first complete day after the February 2018 venue interruption.
const seed = 1518134400000;
const spec = signalCatalog[DAILY_TREND_ID];
export type SpotHistory = { candles: StrategyCandle[]; nextOpen: number; at: number };
type Position = { id: string; openedAt: number; lastDaily: number; entry: number; initialStop: number; stop: number };
export type SpotPositions = Record<string, Position>;
type EntryTerms = { price_basis?:string; channel:'vip_crypto'; strategy_id:string; strategy_version:string; symbol:string; direction:'LONG';
  management:'DAILY_SPOT_TRAIL'; track:'SWING'; expected_holding:string; sl:number; entry_low:number; entry_high:number;
  timestamp_utc:string; setup_frame:'1d'; instrument:'SPOT' };
export type SpotEvent = EntryTerms & (
  { signal_status:'CONDITIONAL'; conditional_id:string; trigger_condition:string; projected_entry:number; expires_at:string } |
  { signal_status:'CONFIRMED'; parent_conditional_id:string; entry_price:number; entry_expires_at:string } |
  { signal_status:'CANCELLED'; parent_conditional_id:string; cancel_reason:'EXPIRED' }
);
export type SpotResult = { setupId:string; outcome:'TRAIL_UPDATE'|'TRAIL_STOP'|'REGIME_EXIT'; closedAt:number;
  exitPrice:number; strategy:string; symbol:string; version:string; netR?:number };

export type SpotWatch = Extract<SpotEvent,{signal_status:'CONDITIONAL'}>;

export function spotClosingWatch(symbol:string, history:SpotHistory, at:number, lastSpotClose:number):SpotWatch|undefined {
  const due=at+WIDTH['15m'],rows=history.candles;
  if(due%day || history.at!==due-day || !admitDailyRows(rows,symbol) || !(lastSpotClose>0))return;
  const f=dailySeries(rows),i=rows.length-1,fast=2/21,slow=2/51;
  const threshold=Math.max(f.regime[i],((1-slow)*f.slow[i]-(1-fast)*f.fast[i])/(fast-slow));
  const risk=2*f.atr[i],stop=lastSpotClose-risk;
  if(lastSpotClose<=threshold || !(stop>0 && risk>0))return;
  return {channel:'vip_crypto',strategy_id:DAILY_TREND_ID,strategy_version:SIGNAL_VERSION,symbol,direction:'LONG',
    management:'DAILY_SPOT_TRAIL',track:'SWING',expected_holding:spec.hold,setup_frame:'1d',instrument:'SPOT',
    sl:stop,entry_low:lastSpotClose-.35*risk,entry_high:lastSpotClose+.35*risk,projected_entry:lastSpotClose,
    timestamp_utc:new Date(at).toISOString(),expires_at:new Date(due).toISOString(),signal_status:'CONDITIONAL',
    conditional_id:['vip-v1',DAILY_TREND_ID,symbol,'LONG',due].join(':'),
    trigger_condition:'Wait for a daily close above '+Number(threshold.toPrecision(9))+' and a new spot open above the final protective stop.'};
}

export async function lastClosedSpotQuarter(symbol:string,at:number,fetcher:typeof fetch) {
  const params=new URLSearchParams({symbol,interval:'15m',endTime:String(at-1),limit:'1'});
  const res=await fetcher('https://data-api.binance.vision/api/v3/klines?'+params,{signal:AbortSignal.timeout(8000)});
  if(!res.ok)throw Error('SPOT_QUARTER_HTTP_'+res.status);
  const data=await res.json();
  if(!Array.isArray(data)||data.length!==1||Number(data[0][0])!==at-WIDTH['15m']||Number(data[0][6])!==at-1)
    throw Error('SPOT_QUARTER_CLOCK_INVALID');
  return decodeNativeKline(symbol,'15m',data[0],'SPOT').close;
}

const dailyCache = new Map<string, SpotHistory>();
export async function spotHistory(symbol: string, at: number, fetcher: typeof fetch): Promise<SpotHistory> {
  const boundary = Math.floor(at/day)*day;
  if (!DAILY_SYMBOLS.includes(symbol)) throw Error('SPOT_TREND_SYMBOL_INVALID');
  const saved = dailyCache.get(symbol);
  if (saved?.at === boundary) return saved;
  const candles = saved && saved.at < boundary ? [...saved.candles] : [];
  let cursor = candles.length ? Date.parse(candles[candles.length-1].open_time)+day : seed;
  while (cursor <= boundary) {
    const params = new URLSearchParams({ symbol, interval:'1d', startTime:String(cursor), endTime:String(boundary), limit:'1000' });
    const r = await fetcher('https://data-api.binance.vision/api/v3/klines?'+params,{signal:AbortSignal.timeout(8000)});
    if (!r.ok) throw Error('SPOT_DAILY_HISTORY_HTTP_'+r.status);
    const page = await r.json();
    if (!Array.isArray(page) || !page.length) break;
    for (const row of page) {
      if (!Array.isArray(row) || Number(row[0])!==cursor || cursor>boundary) throw Error('SPOT_DAILY_GAP');
      if (cursor===boundary) {
        const price=Number(row[1]);
        if (!(Number.isFinite(price) && price>0 && admitDailyRows(candles,symbol))) throw Error('SPOT_DAILY_OPEN_INVALID');
        const result={candles,at:boundary,nextOpen:price};
        dailyCache.set(symbol,result);
        return result;
      }
      if (Number(row[6])!==cursor+day-1) throw Error('SPOT_DAILY_INCOMPLETE');
      candles.push(decodeNativeKline(symbol,'1d',row,'SPOT'));
      cursor+=day;
    }
  }
  throw Error('SPOT_DAILY_OPEN_MISSING');
}

export function advanceSpotTrend(positions: SpotPositions, symbol:string, history:SpotHistory, at:number, enabled:boolean) {
  const events:SpotEvent[]=[], results:SpotResult[]=[];
  const {candles, nextOpen}=history;
  if (history.at>at || !admitDailyRows(candles,symbol) || Date.parse(candles.at(-1)!.open_time)+day!==history.at)
    return {events,results};
  const p=positions[symbol];
  let regimeExitNow=false;
  if (p) {
    const start=candles.findIndex(b=>Date.parse(b.open_time)===p.lastDaily);
    if (start<0 && p.lastDaily!==history.at) return {events,results};
    if (start>=0) {
      const f=dailySeries(candles);
      for (let i=start;i<candles.length;i++) {
        const b=candles[i], closeAt=Date.parse(b.open_time)+day;
        const stopped=b.low<=p.stop, regime=f.fast[i]<=f.slow[i] || b.close<f.regime[i];
        if (stopped || regime) {
          const price=stopped?Math.min(p.stop,b.open):(candles[i+1]?.open ?? nextOpen);
          results.push({setupId:p.id,outcome:stopped?'TRAIL_STOP':'REGIME_EXIT',closedAt:closeAt,exitPrice:price,
            strategy:DAILY_TREND_ID,version:SIGNAL_VERSION,symbol,netR:(price-p.entry-.0026*p.entry)/(p.entry-p.initialStop)});
          regimeExitNow=!stopped && closeAt===history.at;
          delete positions[symbol];
          break;
        }
        const stop=Math.max(p.stop,b.close-3*f.atr[i]);
        if (stop>p.stop) results.push({setupId:p.id,outcome:'TRAIL_UPDATE',closedAt:closeAt,exitPrice:stop,
          strategy:DAILY_TREND_ID,version:SIGNAL_VERSION,symbol});
        p.lastDaily=closeAt; p.stop=stop;
      }
    }
  }
  if (!enabled || at!==history.at || positions[symbol] || regimeExitNow) return {events,results};
  const r=evaluateDailyTrend({market:'crypto',symbol,timeframe:'1d',candles,indicators:calculateActiveIndicators(candles),evaluated_at:new Date(at).toISOString()});
  if (r.status!=='candidate') return {events,results};
  const id=['vip-v1',DAILY_TREND_ID,symbol,'LONG',at].join(':');
  const width=.35*(nextOpen-r.stop_loss);
  if (!(width>0) || !Number.isFinite(width)) return {events,results};
  const stamp=new Date(at).toISOString(), expiry=new Date(at+16*60_000).toISOString();
  const terms:EntryTerms={channel:'vip_crypto',symbol,direction:'LONG',strategy_id:DAILY_TREND_ID,strategy_version:SIGNAL_VERSION,
    management:'DAILY_SPOT_TRAIL',track:'SWING',expected_holding:spec.hold,setup_frame:'1d',instrument:'SPOT',
    sl:r.stop_loss,entry_low:nextOpen-width,entry_high:nextOpen+width,timestamp_utc:stamp};
  events.push({...terms,signal_status:'CONDITIONAL',conditional_id:id,projected_entry:r.entry_low,expires_at:expiry,
    trigger_condition:'Daily trend is long. Confirm on the next native spot open above the protective stop.'},
    {...terms,signal_status:'CONFIRMED',parent_conditional_id:id,entry_price:nextOpen,entry_expires_at:expiry});
  positions[symbol]={id,openedAt:at,lastDaily:at,entry:nextOpen,initialStop:r.stop_loss,stop:r.stop_loss};
  return {events,results};
}

export function renderSpotTrend(e: SpotEvent) {
  if (!DAILY_SYMBOLS.includes(e.symbol) || e.strategy_id!==DAILY_TREND_ID || e.direction!=='LONG' ||
      !(e.sl>0 && e.sl<e.entry_low && e.entry_low<=e.entry_high)) throw Error('SPOT_TRAIL_TERMS_INVALID');
  const symbol=html(subscriberSymbol(e.symbol));
  const price=(value:number)=>`<b>${subscriberPrice(value)}</b>`;
  const basis=html(subscriberSourceLabel(e.price_basis,'Binance Spot'));
  const finish=(rows:string[])=>[...rows,'',`<i>${basis} · ${displayTime(e.timestamp_utc)}</i>`].join('\n').replace(/\n{3,}/g,'\n\n');
  if(e.signal_status==='CANCELLED')return finish([`<b>⌛ WATCH EXPIRED · ${symbol}</b>`,'','No entry activated.']);
  if(e.signal_status==='CONDITIONAL')return finish([`<b>👀 ${symbol} — WATCH</b>`,'','⏳ WAIT · no entry',html(compactSubscriberText(e.trigger_condition,25,230)),`Cancel level: ${price(e.sl)}`,'',`Watch expires ${displayTime(e.expires_at,true)}`]);
  return finish([`<b>🟢 ${symbol} — BUY</b>`,'✅ CONFIRMED · SWING · 1d','',
    `📍 Entry: ${price(e.entry_low)}${e.entry_low!==e.entry_high?'–'+price(e.entry_high):''}`,`🛑 SL: ${price(e.sl)}`,'',
    `⏳ Entry until ${displayTime(e.entry_expires_at,true)}`,
    `⏱ Hold: ${html(compactSubscriberText(e.expected_holding,10,85))}`,
    'Daily trail: previous close − 3 ATR; never lower the stop.',
    'Exit on a stop or next daily open after trend reversal. No fixed targets.',
    'Skip if the zone is missed or the stop has traded.',
  ]);
}
