// Prospective comparison only. These records are reference levels, never
// executions. Only the scorer can observe a subsequent five-minute open.
import type {ScannerObservation} from './scanner-observation.ts';
import type {Bar} from './vip-engine/types.ts';
import {BYBIT_BASIS,BYBIT_IDENTITY,BYBIT_SOURCE,bybitSymbol,nativeMarket,type BybitBook} from './bybit-opportunity-market.ts';
import {nativeFeesBps,nativeSlippageBps} from './strategy-blocks.ts';
import {findLabSetups,labContext,type LabSetup} from './strategy-lab.ts';

export type PaperIdea = {symbol:string; track:'SCALP'|'INTRADAY'|'SWING'; idea:string};
type Frame='5m'|'15m'|'1h';
type Hypothesis=Pick<LabSetup,'side'|'regime'|'variant'|'session'|'entry'|'stop'|'target'>&{method:string};
export type PaperRow = Hypothesis & {
  origin:'RULE'|'GPT'; symbol:string; frame:Frame; feed:string;
  bar_ms:number; cost_bps:number; run_id?:string;
};
const hour=3600000;
const widths={'5m':300000,'15m':900000,'1h':hour};
const tracks={'5m':'SCALP','15m':'INTRADAY','1h':'SWING'} as const;
const holdHours={'5m':1,'15m':4,'1h':48};
const positive=(n:number)=>Number.isFinite(n)&&n>0;

// Both sources use CLOSE timestamps. Native candles always take precedence.
// A gap, conflict or malformed historical row ends the extension. Hourly
// archive rows carry no volume, so no volume-dependent rule uses them.
function extendHours(o:ScannerObservation,archive:number[][]|undefined){
  if(o.frame!=='1h'||!Array.isArray(archive)||!archive.length||!o.bars[0])return o;
  const first=o.bars[0].at,older=new Map<number,Bar|null>();
  for(const row of archive){
    if(!Array.isArray(row))continue;
    const [at,open,high,low,close]=row;
    if(!Number.isSafeInteger(at)||at<=0||at%hour||at>=first)continue;
    const known=older.get(at);
    if(row.length!==5||![open,high,low,close].every(positive)||low>Math.min(open,close)||high<Math.max(open,close)||
      known===null||known&&(known.open!==open||known.low!==low||known.high!==high||known.close!==close)){
      older.set(at,null);
    }else older.set(at,{at,open,high,low,close,volume:0});
  }
  const prefix:Bar[]=[];
  for(let at=first-hour;prefix.length+o.bars.length<150;at-=hour){
    const bar=older.get(at);
    if(!bar)break;
    prefix.push(bar);
  }
  if(!prefix.length)return o;
  const bars=prefix.reverse().concat(o.bars);
  return {...o,bars,windowStart:bars[0].at};
}

// These nominations do not wait for, or require, a corresponding lab trigger.
// Freeze one 20-bar projection, prior extreme, or return to the prior mean.
// Never widen a target to get through pricing.
function nomination(o:ScannerObservation,method:string):Hypothesis|null{
  const match=/^(BREAKOUT|PULLBACK|RECLAIM)_(BUY|SELL)$/.exec(method);
  const context=match&&labContext(o);
  if(!match||!context)return null;
  const {b,prior,pad,atr,minDistance,regime,variant,session}=context;
  const buy=match[2]==='BUY',d=buy?1:-1,window=prior.slice(-20);
  const ceiling=Math.max(...window.map(x=>x.high)),floor=Math.min(...window.map(x=>x.low));
  const extreme=buy?ceiling:floor;
  const target=match[1]==='BREAKOUT'?extreme+d*(ceiling-floor):
    match[1]==='PULLBACK'?extreme:window.reduce((sum,x)=>sum+x.close,0)/window.length;
  if(d*(target-(buy?b.high:b.low))<=0)return null;
  const anchor=Math.min(...o.bars.slice(-5).map(x=>buy?x.low:-x.high));
  const stop=d*Math.min(anchor-pad*atr,d*b.close-minDistance);
  return {method,side:buy?'buy':'sell',entry:b.close,stop,target,variant,regime,session:session.name};
}

// Bybit reference scenario. A missing book never implies zero friction.
// With a fresh book charge at least fees, slippage, the full spread and
// adverse funding at the current rate for each projected settlement.
function reserve(frame:Frame,now:number,q?:BybitBook){
  const floor=frame==='1h'?28:19;
  if(!q)return floor;
  if(![q.ask,q.bid,q.fundingMinutes].every(positive)||q.ask<q.bid||!Number.isFinite(q.fundingRate)||
     !Number.isSafeInteger(q.nextFunding)||q.nextFunding<=now||q.nextFunding-now>q.fundingMinutes*60000)return NaN;
  const end=now-now%300000+300000+holdHours[frame]*hour;
  const settlements=end<q.nextFunding?0:1+Math.floor((end-q.nextFunding)/(q.fundingMinutes*60000));
  const spread=(q.ask-q.bid)/q.bid*10000;
  const cost=nativeFeesBps+nativeSlippageBps+spread+settlements*Math.abs(q.fundingRate)*10000;
  return Math.max(floor,Math.ceil(cost*100)/100);
}

export function paperRows(observations:ScannerObservation[],hours:Record<string,number[][]>,
  books:Map<string,BybitBook>,now:number,ideas?:PaperIdea[],runId?:string):PaperRow[]{
  const gpt=ideas!==undefined;
  if(!Number.isSafeInteger(now)||now<=0||gpt&&(!Array.isArray(ideas)||!runId?.trim()))return [];
  const rows:PaperRow[]=[],seen=new Set<string>();
  for(const o of observations){
    if(o?.source!==BYBIT_SOURCE||o.provider!=='BYBIT'||o.identity!==BYBIT_IDENTITY||o.priceBasis!==BYBIT_BASIS||
       !Object.hasOwn(widths,o.frame)||!Array.isArray(o.bars)||o.bars.length<32||
       bybitSymbol(o.symbol)!==o.sourceSymbol||nativeMarket(o.sourceSymbol)!==(o.channel==='vip_crypto'?'crypto':'forex')||
       !Number.isSafeInteger(o.closedAt)||now<o.closedAt||now-o.closedAt>(gpt?hour:90000))continue;
    const frame=o.frame as Frame,symbol=o.sourceSymbol;
    const q=books.get(symbol);
    const book=q&&q.symbol===symbol&&Number.isSafeInteger(q.at)&&q.at>=o.closedAt&&q.at<=now&&now-q.at<=15000?q:undefined;
    const cost=reserve(frame,now,book);
    if(!positive(cost)||cost>1000)continue;
    const plans:Hypothesis[]=[];
    if(ideas){
      for(const idea of ideas){
        if(idea.symbol!==symbol||idea.track!==tracks[frame]||idea.idea==='NONE')continue;
        const plan=nomination(o,idea.idea);
        if(plan)plans.push(plan);
      }
    }else{
      const chart=extendHours(o,hours[symbol]);
      plans.push(...findLabSetups(chart,book?{...book,now}:undefined));
    }
    for(const {method,side,entry,stop,target,regime,variant,session} of plans){
      const d=side==='buy'?1:-1,risk=d*(entry-stop),reward=d*(target-entry);
      if(![entry,stop,target,risk,reward].every(positive)||reward<risk+2*entry*cost/10000)continue;
      const key=[symbol,frame,o.closedAt,method,side].join(':');
      if(seen.has(key))continue;
      seen.add(key);
      rows.push({origin:gpt?'GPT':'RULE',method,side,regime,variant,session,symbol,frame,
        feed:o.identity,bar_ms:o.closedAt-widths[frame],entry,stop,target,cost_bps:cost,
        ...(gpt?{run_id:runId}:{})});
    }
  }
  return rows;
}
