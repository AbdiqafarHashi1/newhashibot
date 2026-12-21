// Prospective paper hypotheses only. No provider calls, account decisions,
// fills, score fitting or promotion. Every bar timestamp is its closing time.
import type {ScannerObservation} from './scanner-observation.ts';
import type {Bar} from './vip-engine/types.ts';
import {consecutiveMarketBars, scheduledBarClosed, scheduledMarketClosed} from './conditional-market.ts';
import {FOREX_RUNTIME_SYMBOLS} from './forex-runtime-contracts.ts';
import {completedBlocks} from './strategy-blocks.ts';

export const LAB_METHODS = [
  'LIQUIDITY_SWEEP_REVERSAL', 'VWAP_RECLAIM', 'MOMENTUM_EXPANSION',
  'FAILED_BREAKDOWN_RECOVERY', 'BOOK_SUPPORTED_REVERSAL',
  'BREAKOUT_SUSTAINED_RETEST', 'OPENING_RANGE_BREAKOUT', 'TREND_PULLBACK_CONTINUATION',
  'LIQUIDITY_SWEEP_CONTINUATION', 'SESSION_MOMENTUM',
  'DAILY_TREND_CONTINUATION', 'FOUR_HOUR_STRUCTURAL_REVERSAL', 'MULTI_DAY_RANGE_BREAKOUT',
  'VOLATILITY_COMPRESSION_BREAKOUT', 'HIGHER_TIMEFRAME_SUPPORT_REJECTION',
] as const;
export type LabMethod = typeof LAB_METHODS[number];
type Variant = 'crypto'|'forex'|'gold';
export interface LabSetup {
  method:LabMethod; side:'buy'|'sell'; entry:number; stop:number; target:number;
  regime:string; atr:number; variant:Variant; session:string;
  targetSource:'OBSERVED_EXTREME'|'MEASURED_RANGE';
}
export interface LabBook {
  symbol:string; at:number; bid:number; ask:number; bidSize:number; askSize:number; now:number;
}

const hour=3600000;
const positive=(n:number)=>Number.isFinite(n)&&n>0;
const mean=(ns:number[])=>ns.reduce((a,b)=>a+b,0)/ns.length;
const clock=(timeZone:string)=>new Intl.DateTimeFormat('en-GB',{timeZone,hourCycle:'h23',hour:'2-digit',minute:'2-digit'});
const london=clock('Europe/London'),newYork=clock('America/New_York');
function minutes(fmt:Intl.DateTimeFormat,at:number){
  const [h,m]=fmt.format(at).split(':').map(Number);
  return h*60+m;
}

// Study windows anchored to local clocks, not a venue-open or holiday claim.
// The first candle after the open belongs to the window, the previous one does not.
function windowAt(at:number,symbol:string,variant:Variant){
  const ny=minutes(newYork,at)-570,ldn=minutes(london,at)-480;
  const tokyo=(at%86400000)/60000; // 09:00 JST
  if(ny>0&&ny<=390)return {name:'NEW_YORK',age:ny};
  if(ldn>0&&ldn<=480)return {name:'LONDON',age:ldn};
  if(tokyo>0&&tokyo<=360&&(variant==='crypto'||symbol==='USDJPY'||symbol==='AUDUSD'))
    return {name:'TOKYO',age:tokyo};
  return {name:'OFF_SESSION',age:0};
}

function instrument(o:ScannerObservation){
  const pair=o.sourceSymbol==='XAUUSDT'?'XAUUSD':o.sourceSymbol.replace(/USDUSDT$/,'USD').replace(/JPYUSDT$/,'JPY');
  const fx=FOREX_RUNTIME_SYMBOLS.some(x=>x===pair);
  if(o.channel==='vip_forex_gold'&&fx)return {pair,variant:pair==='XAUUSD'?'gold':'forex'} as const;
  if(o.channel==='vip_crypto'&&!fx&&o.source!=='SIGNAL_FOREX_READER'&&/^[A-Z0-9]{2,16}USDT$/.test(o.sourceSymbol))
    return {pair:o.sourceSymbol,variant:'crypto'} as const;
  return null;
}

type Candle = Pick<Bar,'at'|'open'|'high'|'low'|'close'>;
// No partial days. Gold's one-hour maintenance break is outside its 23
// trading hours. A holiday or missing bar cannot be imputed as a trade.
function daily(prior:Bar[],variant:Variant){
  const days:Candle[]=[],count=variant==='gold'?23:24;
  for(let i=prior.length-1;i>=count-1&&days.length<2;i--){
    const at=prior[i].at;
    if(variant==='crypto'?at%(24*hour)!==0:minutes(newYork,at)!==17*60)continue;
    const rows=prior.slice(i-count+1,i+1);
    if(rows[0].at!==at-(count-1)*hour)break;
    days.unshift({at,open:rows[0].open,close:prior[i].close,
      high:Math.max(...rows.map(b=>b.high)),low:Math.min(...rows.map(b=>b.low))});
  }
  return days;
}

function trueRanges(rows:Bar[]){
  return rows.slice(1).map((b,i)=>Math.max(b.high,rows[i].close)-Math.min(b.low,rows[i].close));
}
function bookEntry(o:ScannerObservation,book:LabBook|undefined,d:number,atr:number){
  if(!book||o.provider!=='BYBIT'||o.source!=='BYBIT_LINEAR_KLINES'||book.symbol!==o.sourceSymbol||
     ![book.at,book.now].every(Number.isSafeInteger)||book.at<o.closedAt||book.now>=o.closedAt+300000||
     book.now<book.at||book.now-book.at>15000||![book.bid,book.ask,book.bidSize,book.askSize].every(positive)||
     book.ask<=book.bid||book.ask-book.bid>.2*atr)return;
  if(d>0?book.bidSize<2*book.askSize:book.askSize<2*book.bidSize)return;
  return d>0?book.ask:book.bid;
}

/** Price history and session facts shared by independent paper hypotheses.
 * No directional trigger is applied to a model nomination. */
export function labContext(o:ScannerObservation){
  if(!o||!Array.isArray(o.bars)||o.bars.length<32||typeof o.sourceSymbol!=='string'||!o.sourceSymbol||!o.symbol||
     !['BYBIT_LINEAR_KLINES','BINANCE_USDM_KLINES','BINANCE_SPOT_KLINES','SIGNAL_FOREX_READER'].includes(o.source))return null;
  const width=o.frame==='5m'?300000:o.frame==='15m'?900000:o.frame==='1h'?hour:0;
  const asset=instrument(o);
  if(!width||!asset)return null;
  const {pair,variant}=asset;
  const bars=o.bars,b=bars.at(-1)!,p=bars.at(-2)!,prior=bars.slice(0,-1);
  if(!b||b.at!==o.closedAt||bars.some((x,i)=>!x||!Number.isSafeInteger(x.at)||x.at<=0||x.at>8.64e15||x.at%width!==0||
    ![x.open,x.close,x.low,x.high].every(positive)||x.high<Math.max(x.open,x.close)||x.low>Math.min(x.open,x.close)||
    !Number.isFinite(x.volume)||x.volume<0||i>0&&!consecutiveMarketBars(pair,bars[i-1].at-width,x.at-width,width,o.source)))return null;
  if(variant!=='crypto'&&
    (scheduledMarketClosed(pair,b.at,o.source)||scheduledBarClosed(pair,b.at-width,width,o.source)))return null;
  const session=windowAt(b.at,pair,variant);
  const ranges=trueRanges(prior.slice(-27)),atr=mean(ranges.slice(-14));
  if(!positive(atr))return null;
  const recent=prior.slice(-12);
  const path=recent.reduce((sum,x,i)=>sum+(i?Math.abs(x.close-recent[i-1].close):0),0);
  const drift=p.close-recent[0].close;
  const regime=Math.abs(drift)<atr||Math.abs(drift)<.35*path?'RANGE':drift>0?'UPTREND':'DOWNTREND';
  // Metals receive more wick room. FX uses its own in-session range units.
  const pad=variant==='gold'?.35:variant==='forex'?.2:.25;
  const minDistance=atr*(width===hour?1.75:width===900000?1.25:.8);
  return {width,variant,b,p,prior,recent,ranges,session,atr,regime,pad,minDistance};
}

/** Patterns use pre-trigger 14-bar mean true range, structural invalidation
 * and observed extrema or a single measured range projection. The reference
 * close is not a fill. Price admission and costs belong to the paper replay. */
export function findLabSetups(o:ScannerObservation,book?:LabBook):LabSetup[]{
  const context=labContext(o);
  if(!context)return [];
  const {width,variant,b,p,prior,recent,ranges,session,atr,regime,pad,minDistance}=context;
  const bars=o.bars,d=Math.sign(b.close-b.open);
  if(!d||d*(b.close-p.close)<=0)return [];
  // Operate in the direction of the trigger so the exact rules mirror for shorts.
  const hi=(x:Candle)=>d>0?x.high:-x.low,lo=(x:Candle)=>d>0?x.low:-x.high;
  const high=(xs:Candle[])=>Math.max(...xs.map(hi)),low=(xs:Candle[])=>Math.min(...xs.map(lo));
  const close=d*b.close,body=d*(b.close-b.open),finish=(close-lo(b))/(b.high-b.low);
  const extreme=high(recent),floor=low(recent);
  const setups:LabSetup[]=[];
  function add(method:LabMethod,anchor:number,target:number,measured=false,entry=b.close){
    const stop=d*Math.min(anchor-pad*atr,d*entry-minDistance);
    if(![stop,d*target,entry].every(positive)||d*entry<=anchor||target<=d*entry||
        !measured&&hi(b)>=target)return;
    setups.push({method,side:d>0?'buy':'sell',entry,stop,target:d*target,atr,regime,variant,
      session:session.name,targetSource:measured?'MEASURED_RANGE':'OBSERVED_EXTREME'});
  }
  const weak=finish<.65;
  if(weak)return [];
  if(width===300000){
    const wick=d*b.open-lo(b),sweep=lo(b)<floor&&close>floor;
    if(sweep&&wick>=body*.5)add('LIQUIDITY_SWEEP_REVERSAL',lo(b),extreme);
    // Exchange-volume HLC3 approximation, never tick counts from the FX reader.
    const window=prior.slice(-24);
    if(o.source!=='SIGNAL_FOREX_READER'&&window.every(x=>x.volume>0)){
      const vwap=d*window.reduce((n,x)=>n+x.volume*(x.high+x.low+x.close)/3,0)/window.reduce((n,x)=>n+x.volume,0);
      if(d*p.close<=vwap&&lo(b)<=vwap&&close>vwap&&body>=.3*atr)
        add('VWAP_RECLAIM',Math.min(lo(p),lo(b)),high(window));
      if(close>extreme&&body>=atr&&b.volume>=1.5*mean(window.map(x=>x.volume)))
        add('MOMENTUM_EXPANSION',lo(b),extreme+(extreme-floor),true);
    }
    const preBreak=prior.slice(-13,-1),edge=low(preBreak);
    if(d*p.close<edge&&d*p.open>=edge&&close>Math.max(edge,d*p.open))
      add('FAILED_BREAKDOWN_RECOVERY',Math.min(lo(p),lo(b)),high(preBreak));
    const entry=bookEntry(o,book,d,atr);
    if(entry&&wick>=body&&lo(b)<=low(prior.slice(-4))&&d*entry>d*p.close&&Math.abs(entry-b.close)<=.5*atr)
      add('BOOK_SUPPORTED_REVERSAL',lo(b),extreme,false,entry);
  }else if(width===900000){
    const base=prior.slice(-19,-3),leg=prior.slice(-3),edge=high(base);
    if(leg.every(x=>d*x.close>edge)&&lo(b)<=edge+.2*atr&&close>edge)
      add('BREAKOUT_SUSTAINED_RETEST',Math.min(edge,lo(b)),edge+(edge-low(base)),true);
    const fast=d*mean(prior.slice(-8).map(x=>x.close)),slow=d*mean(prior.slice(-24).map(x=>x.close));
    const trend=fast>slow&&d*(p.close-prior.at(-24)!.close)>atr;
    if(trend&&d*p.close<d*prior.at(-2)!.close&&lo(b)<=fast&&close>Math.max(fast,hi(p)))
      add('TREND_PULLBACK_CONTINUATION',Math.min(lo(p),lo(b)),high(prior.slice(-24)));
    const local=low(prior.slice(-4));
    if(trend&&lo(b)<local&&lo(b)>floor&&close>local&&close>fast)
      add('LIQUIDITY_SWEEP_CONTINUATION',lo(b),extreme);
    const elapsed=session.age/15;
    if(Number.isInteger(elapsed)&&elapsed>=5&&elapsed<=16&&bars.length>=elapsed){
      const inSession=bars.slice(-elapsed),opening=inSession.slice(0,4),top=high(opening),bottom=low(opening);
      if(inSession[0].at===b.at-(elapsed-1)*width){
        if(close>top&&inSession.slice(4,-1).every(x=>d*x.close<=top))
          add('OPENING_RANGE_BREAKOUT',Math.min(top,lo(b)),top+(top-bottom),true);
        const start=d*opening[0].open;
        if(d*p.close-start>atr&&d*p.close<d*prior.at(-2)!.close&&close>high(prior.slice(-3))&&close>top)
          add('SESSION_MOMENTUM',Math.min(lo(b),lo(p)),top+(top-start),true);
      }
    }
  }else{
    const days=daily(prior,variant);
    if(days.length===2){
      const [a,z]=days,top=high(days),current=prior.filter(x=>x.at>z.at);
      if(hi(z)>hi(a)&&lo(z)>lo(a)&&d*z.close>d*a.close&&d*p.close<d*prior.at(-2)!.close&&
         lo(b)>=lo(z)&&close>hi(p)&&current.every(x=>lo(x)>=lo(z)&&hi(x)<hi(z)))
        add('DAILY_TREND_CONTINUATION',Math.min(lo(b),lo(p)),hi(z));
      if(close>top&&current.every(x=>d*x.close<=top))
        add('MULTI_DAY_RANGE_BREAKOUT',Math.min(top,lo(b)),top+(top-low(days)),true);
    }
    const blocks=completedBlocks(prior,'1h');
    if(blocks.length>=3){
      const [older,mid,last]=blocks.slice(-3),since=prior.filter(x=>x.at>last.at);
      if(lo(mid)<lo(older)&&lo(last)<lo(mid)&&d*last.close>lo(mid)&&close>hi(last)&&
         since.every(x=>d*x.close<=hi(last)&&lo(x)>=lo(last))&&lo(b)>=lo(last))
        add('FOUR_HOUR_STRUCTURAL_REVERSAL',lo(last),high([older,mid]));
      if(lo(mid)<Math.min(lo(older),lo(last))&&Math.abs(lo(b)-lo(mid))<=.3*atr&&
         close>lo(mid)&&d*b.open-lo(b)>=body*.5&&since.every(x=>lo(x)>lo(mid)))
        add('HIGHER_TIMEFRAME_SUPPORT_REJECTION',Math.min(lo(mid),lo(b)),hi(last));
    }
    const box=prior.slice(-6),top=high(box);
    if(mean(ranges.slice(-6))<.7*mean(ranges.slice(0,-6))&&close>top&&body>=.6*atr)
      add('VOLATILITY_COMPRESSION_BREAKOUT',Math.min(top,lo(b)),top+(top-low(box)),true);
  }
  return setups;
}
