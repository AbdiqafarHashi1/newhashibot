import {WIDTH,type Bar,type Channel,type Timeframe} from './vip-engine/types.ts';
import {canonicalVipSymbol} from './vip-engine/unified-arbitration.ts';

export interface ScannerObservation {
 id:string;symbol:string;sourceSymbol:string;channel:Channel;frame:Timeframe;
 source:'BYBIT_LINEAR_KLINES'|'BINANCE_SPOT_KLINES'|'BINANCE_USDM_KLINES'|'SIGNAL_FOREX_READER';provider:string;identity:string;url:string|null;priceBasis:string;
 closedAt:number;windowStart:number;bars:Bar[];strategyIds:string[];
 facts:{lastClose:number;previousClose:number;rangeHigh:number;rangeLow:number;mean20:number;mean50:number|null;atr14:number;
  windowChangePercent:number;volumeRatio:number|null;gapCount:number;meanAlignment:string};
}
type Source=Pick<ScannerObservation,'source'|'provider'|'identity'|'url'|'priceBasis'>;
const mean=(values:number[])=>values.reduce((a,b)=>a+b,0)/values.length;
/** Records already acquired bars only. No fetch, strategy decision, price forecast or synthetic bar. */
export function scannerObservation(symbol:string,channel:Channel,frame:Timeframe,rows:readonly Bar[],source:Source,strategyIds:readonly string[],now:number):ScannerObservation|null{
 const width=WIDTH[frame],history=rows.filter(b=>b.at<=now).slice(-60),last=history.at(-1);
 if(!width||history.length<32||!last||last.at!==Math.floor(now/width)*width||now-last.at>width+120000||
  history.some((b,i)=>![b.at,b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite)||b.low<=0||b.volume<0||b.high<Math.max(b.open,b.close)||b.low>Math.min(b.open,b.close)||(i>0&&b.at<=history[i-1].at))||
  !source.identity||!source.provider||!source.priceBasis||source.identity.length>500||source.provider.length>80||source.priceBasis.length>160)return null;
 const window=history.slice(-32),prior=history.slice(-15),mean20=mean(history.slice(-20).map(b=>b.close)),mean50=history.length>=50?mean(history.slice(-50).map(b=>b.close)):null;
 const atr14=mean(prior.slice(1).map((b,i)=>Math.max(b.high-b.low,Math.abs(b.high-prior[i].close),Math.abs(b.low-prior[i].close))));
 if(!(atr14>0))return null;
 const avgVolume=mean(history.slice(-20).map(b=>b.volume));
 return {id:`scanner:${source.source}:${symbol}:${frame}:${last.at}`,symbol:canonicalVipSymbol(symbol),sourceSymbol:symbol,channel,frame,...source,
  closedAt:last.at,windowStart:window[0].at,bars:history.slice(-32).map(({at,open,high,low,close,volume})=>({at,open,high,low,close,volume})),
  strategyIds:[...new Set(strategyIds)].filter(id=>/^[A-Za-z0-9_.-]{1,100}$/.test(id)).sort(),
  facts:{lastClose:last.close,previousClose:history.at(-2)!.close,rangeHigh:Math.max(...window.map(b=>b.high)),rangeLow:Math.min(...window.map(b=>b.low)),mean20,mean50,atr14,
   windowChangePercent:(last.close/window[0].close-1)*100,volumeRatio:avgVolume>0?last.volume/avgVolume:null,
   gapCount:history.slice(1).filter((b,i)=>b.at-history[i].at!==width).length,
   meanAlignment:mean50===null?'LONGER_MEAN_UNAVAILABLE':last.close>mean20&&mean20>mean50?'UPWARD_ALIGNMENT':last.close<mean20&&mean20<mean50?'DOWNWARD_ALIGNMENT':'MIXED_ALIGNMENT'}};
}
