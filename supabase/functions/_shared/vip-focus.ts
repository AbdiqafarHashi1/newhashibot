/** Separate broker names, never synthesized quotes, account IDs or order routes. */
export const focusTen=['XAUUSD','XAGUSD','EURUSD','GBPUSD','USDJPY','USDCHF','USDCAD','AUDUSD','NZDUSD','EURJPY'] as const;
export const inFocus=(name:string)=>focusTen.some(s=>s===name);
export function instrumentName(name:string){
 if(name==='XAUUSDT')return 'XAUUSD';
 if(['EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT'].includes(name))return name.slice(0,6);
 return name.replace(/\.s$/,'').replace(/^([A-Z]{3})_([A-Z]{3})$/,'$1$2');
}
export function shortlisted(market:string,symbol:string,method:string,frame:string){
 if(!['5m','15m','1h'].includes(frame))return false;
 if(market==='crypto')return method==='TREND_PULLBACK'||method==='BREAKOUT_RETEST'||method==='BREAKOUT_SUSTAINED_RETEST'&&frame==='15m';
 const name=instrumentName(symbol);
 if(market!=='forex'||!inFocus(name))return false;
 if(method==='TREND_PULLBACK'||method==='BREAKOUT_RETEST')return true;
 if(name==='XAUUSD')return frame==='15m'&&method==='GOLD_SESSION_RETEST'||
  frame==='1h'&&method==='GOLD_4H_RECLAIM';
 return method==='BREAKOUT_RETEST'||method==='FX_SESSION_RETEST'&&frame==='15m'&&!name.startsWith('XAG');
}
type Bar={open:number;high:number;low:number;close:number;at:number};
type Idea={side:'buy'|'sell';sourceSymbol:string;strategyId:string;timeframe:string;atr:number;stop:number;tp1:number;confirmedAt:number;confirmationBoundary:number;evidence?:{[k:string]:unknown}};
/** Apply on top of the original price, spread, session and depth gates. */
export function entryHold(c:Idea,bars:readonly Bar[],price:number,netR:number){
 const d=c.side==='buy'?1:-1,b=bars.at(-1),gold=instrumentName(c.sourceSymbol)==='XAUUSD';
 if(!b||b.at!==c.confirmedAt||![price,c.atr,c.stop,c.tp1,b.open,b.close,b.high,b.low,c.confirmationBoundary,netR].every(x=>Number.isFinite(x)&&x>0)
    ||b.high<Math.max(b.open,b.close)||b.low>Math.min(b.open,b.close)||b.high<=b.low||d*(price-c.stop)<=0||d*(c.tp1-price)<=0||d*(price-c.confirmationBoundary)<=0)
   return 'ENTRY_NO_LONGER_DEFENDED';
 if(d*(price-b.close)>Math.min(.25*c.atr,.20*Math.abs(b.close-c.stop)))return 'LATE_ENTRY';
 if(d*((d>0?b.high:b.low)-c.tp1)>=0)return 'OBJECTIVE_ALREADY_TOUCHED';
 // Confirm the direction on two time scales without using a future bar.
 if(c.strategyId==='TREND_PULLBACK'){
  const recent=bars.slice(-21,-1);
  if(recent.length<20||recent.some(x=>!Number.isFinite(x.close)||x.close<=0))return 'PULLBACK_HISTORY';
  const mean=(n:number)=>recent.slice(-n).reduce((s,x)=>s+x.close,0)/n;
  const fast=mean(8),wick=d>0?b.low:b.high;
  if(d*(fast-mean(20))<=0||d*(b.close-fast)<=0||d*(wick-fast)>.15*c.atr||
    d*(b.close-wick)<.65*(b.high-b.low)||d*(b.close-b.open)<=0)return 'PULLBACK_NOT_DEFENDED';
 }
 if(!gold)return null;
 if(netR<1.25)return 'GOLD_NET_ROOM';
 const span=b.high-b.low;
 if(d*(b.close-b.open)<=0||span>2*c.atr||d*(b.close-(d>0?b.low:b.high))/span<.65||Math.abs(price-c.stop)<.6*c.atr)
   return 'GOLD_VOLATILITY_OR_CLOSE';
 // The named session detector verifies the first pullback against the session range.
 // The 4h detector already checks the completed aggregate and its subsequent candles.
 if(c.strategyId==='GOLD_4H_RECLAIM')return c.timeframe==='1h'?null:'GOLD_FRAME';
 if(c.strategyId==='GOLD_SESSION_RETEST')return c.timeframe==='15m'?null:'GOLD_FRAME';
 if(!['5m','15m','1h'].includes(c.timeframe))return 'GOLD_FRAME';
 if(c.strategyId==='TREND_PULLBACK')return null;
 const i=bars.findIndex(r=>r.at===c.evidence?.breakoutAt);
 const edge=c.confirmationBoundary;
 if(i<0||i>=bars.length-1||d*(bars[i].close-edge)<=0||
    bars.slice(i,-1).some(x=>d*((d>0?x.high:x.low)-c.tp1)>=0)||
    bars.slice(i+1,-1).some(x=>d*((d>0?x.low:x.high)-edge)<=.15*c.atr)||
    d*((d>0?b.low:b.high)-edge)>.15*c.atr||d*(b.close-edge)<=0)return 'GOLD_FIRST_RETEST_REQUIRED';
 return null;
}
