import {BYBIT_SOURCE,BYBIT_IDENTITY,BYBIT_BASIS} from './bybit-opportunity-market.ts';
import {AI_FRAME_MS,aiTime,type AiOpportunityPlan} from './ai-opportunity-contract.ts';
import type {AiOpportunityState,AiOpportunityFeed} from './ai-opportunity-lifecycle.ts';
import type {PublicMarketQueue} from './opportunity-transport.ts';

const minute=60_000;
const number=(raw:unknown)=>{
 if(typeof raw!=='string'||!/^\d+(\.\d+)?$/.test(raw)||!Number.isFinite(Number(raw)))throw Error('INVALID_MINUTE');
 return Number(raw);
};

/** Only investigate a possible first-bar hit on the original Bybit contract.
 * No request during discovery or entry. Preserve the parent close as the
 * signal reporting time. An unreadable slice cannot assert a win or loss. */
export async function entryWindowFeed(plan:AiOpportunityPlan,state:AiOpportunityState,feed:AiOpportunityFeed,
 queue:Pick<PublicMarketQueue,'read'>,clock:()=>number):Promise<AiOpportunityFeed>{
 if(feed.error||state.status!=='ACTIVE'||plan.market!=='crypto'||plan.management.kind!=='FULL_TARGET'||
   plan.decision?.entryKind!=='IMMEDIATE'||!['5m','15m'].includes(plan.timeframe)||
   plan.source.source!==BYBIT_SOURCE||feed.provider!=='BYBIT'||feed.identity!==BYBIT_IDENTITY||
   feed.priceBasis!==BYBIT_BASIS||feed.sourceSymbol!==plan.sourceSymbol)return feed;
 const width=AI_FRAME_MS[plan.timeframe],start=aiTime(state.lastClosedAt),end=start+width,entered=aiTime(state.entryObservedAt);
 if(!(entered>start&&entered<end&&end<=clock()))return feed;
 const parent=feed.bars.find(b=>b.at===end);
 if(!parent||(parent.low>Math.min(plan.stop,plan.tp1)&&parent.high<Math.max(plan.stop,plan.tp1)))return feed;
 try{
  const count=width/minute;
  const body=await queue.read('kline',new URLSearchParams({category:'linear',symbol:plan.sourceSymbol,interval:'1',
    start:String(start),end:String(end-1),limit:String(count)}));
  const now=clock(),rows=body?.result?.list;
  if(body?.retCode!==0||body.result?.category!=='linear'||body.result?.symbol!==plan.sourceSymbol||
    !Number.isSafeInteger(body.time)||body.time<end||body.time>now||now-body.time>15000||
    !Array.isArray(rows)||rows.length!==count)throw Error('INVALID_WINDOW');
  const minutes=rows.slice().reverse().map((row:unknown[],i:number)=>{
   if(!Array.isArray(row)||row.length!==7)throw Error('INVALID_MINUTE');
   const [at,open,high,low,close]=row.map(number);
   if(at!==start+i*minute||low<=0||low>Math.min(open,close)||high<Math.max(open,close))throw Error('INVALID_OHLC');
   return {at,open,high,low,close};
  });
  if(minutes[0].open!==parent.open||minutes[count-1].close!==parent.close||
    Math.min(...minutes.map(m=>m.low))!==parent.low||Math.max(...minutes.map(m=>m.high))!==parent.high)throw Error('PARENT_MISMATCH');
  for(const m of minutes){
   if(m.at+minute<=entered)continue;
   // For the minute containing the quote only its close is definitely later.
   const low=m.at<entered?m.close:m.low,high=m.at<entered?m.close:m.high;
   const stop=plan.side==='buy'?low<=plan.stop:high>=plan.stop;
   const target=plan.side==='buy'?high>=plan.tp1:low<=plan.tp1;
   if(stop||target)return {...feed,firstMinuteHit:{parentEnd:end,minuteEnd:m.at+minute,entryAt:entered,type:stop?'SL':'TP1'}};
  }
  return feed;
 }catch{return {...feed,error:'BYBIT_ENTRY_WINDOW_UNAVAILABLE'};}
}
