import {AI_PERP_BASIS,AI_PERP_IDENTITY} from './ai-opportunity-feed.ts';
import {bybitBars,bybitSymbol,nativeMarket} from './bybit-opportunity-market.ts';
import {scannerObservation} from './scanner-observation.ts';
import {AI_CONTEXT_FRAMES,type AiContextFrame} from './ai-opportunity-multiframe.ts';
import type {AiRosterRow} from './ai-opportunity-feed.ts';
import {CandleWindows,PublicMarketQueue,type MarketReceipt} from './opportunity-transport.ts';
import {WIDTH} from './vip-engine/types.ts';

export function allowAlternate(mode:string,licensed:boolean,r:MarketReceipt){
 return mode==='SHADOW'&&licensed&&r.failures>=3&&
  ['MARKET_TIMEOUT','MARKET_STALE','MARKET_RATE_LIMIT','MARKET_HTTP_502','MARKET_HTTP_503','MARKET_HTTP_504'].includes(r.reason??'');
}
export function compareSources(primary:number,alternative:number,toleranceBps=25){
 if(!(primary>0&&alternative>0&&toleranceBps>=0&&toleranceBps<=25&&Math.abs(alternative/primary-1)*10000<=toleranceBps))
  throw Error('MARKET_DISCREPANCY_QUARANTINED');
}
export function alternateContract(info:any,symbol:string){
 const c=info?.symbols?.find((x:any)=>x.symbol===symbol);
 if(nativeMarket(symbol)!=='crypto'||!c||c.status!=='TRADING'||c.contractType!=='PERPETUAL'||c.quoteAsset!=='USDT'||
    c.marginAsset!=='USDT'||c.baseAsset+'USDT'!==symbol||c.underlyingType!=='COIN'||info.timezone!=='UTC')
  throw Error('MARKET_ALTERNATE_CONTRACT_INVALID');
 const tick=Number(c.filters?.find((f:any)=>f.filterType==='PRICE_FILTER')?.tickSize);
 if(!Number.isFinite(tick)||tick<=0)throw Error('MARKET_ALTERNATE_TICK_INVALID');
 return tick;
}
/** Native USD-M base-asset volume, UTC close. Reject partial or shifted bars. */
export function alternateRows(raw:any[],frame:AiContextFrame|'1d'){
 if(!Array.isArray(raw))throw Error('MARKET_ALTERNATE_BARS_INVALID');
 return raw.map(r=>{
  if(!Array.isArray(r)||!Number.isSafeInteger(r[0])||r[0]%WIDTH[frame]||r[6]!==r[0]+WIDTH[frame]-1)
   throw Error('MARKET_ALTERNATE_ALIGNMENT');
  return [String(r[0]),...r.slice(1,6),r[7]];
 }).reverse();
}
/** Only new, explicitly licensed shadow analysis. This reader has no order,
 * watcher or publication interface and never changes a frozen plan. */
export async function alternateEvidence(row:AiRosterRow,queue:PublicMarketQueue,windows:CandleWindows){
 const symbol=row.source_symbol,clock=queue.clock;
 if(queue.venue!=='BINANCE'||row.market!=='crypto'||bybitSymbol(row.symbol)!==symbol||nativeMarket(symbol)!=='crypto')
  throw Error('MARKET_NO_ALTERNATE');
 const read=(path:string,args:Record<string,string>={symbol},weight=1)=>queue.read(path,new URLSearchParams(args),weight);
 const tick=alternateContract(await read('exchangeInfo',{}),symbol);
 const frames=await Promise.all([...AI_CONTEXT_FRAMES,'1d' as const].map(async frame=>{
  const key='BINANCE:'+symbol+':'+frame;
  const rows=await windows.read(key,WIDTH[frame],clock(),async n=>alternateRows(await read('klines',{symbol,interval:frame,limit:String(n)}),frame),
   r=>bybitBars(r,frame,clock()));
  const bars=bybitBars(rows,frame,clock()).bars;
  const observation=scannerObservation(symbol,'vip_crypto',frame,bars,{source:'BINANCE_USDM_KLINES',provider:'BINANCE',
   identity:AI_PERP_IDENTITY,url:AI_PERP_IDENTITY,priceBasis:AI_PERP_BASIS},[],clock());
  if(!observation)throw Error('MARKET_ALTERNATE_OBSERVATION_INVALID');
  return {observation,bars,error:null};
 }));
 const [q,p,oi,volume]=await Promise.all([read('ticker/bookTicker',undefined,2),read('premiumIndex'),read('openInterest'),read('ticker/24hr')]);
 const now=clock(),bid=Number(q.bidPrice),ask=Number(q.askPrice);
 const book={symbol,tick,at:q.time as number,bid,ask,bidSize:Number(q.bidQty),askSize:Number(q.askQty),
  turnover:Number(volume.quoteVolume),openInterest:Number(oi.openInterest),mark:Number(p.markPrice),fundingRate:Number(p.lastFundingRate),nextFunding:Number(p.nextFundingTime)};
 if([q,p,oi,volume].some(x=>x.symbol!==symbol)||[q.time,volume.closeTime,p.time,oi.time].some(t=>!Number.isSafeInteger(t)||t>now||now-t>15000)
   ||Object.entries(book).some(([k,v])=>typeof v==='number'&&(!Number.isFinite(v)||(k!=='fundingRate'&&v<=0)))
   ||ask<bid||(ask/bid-1)*10000>10||book.nextFunding<=now||Math.abs(book.fundingRate)>=1)
   throw Error('MARKET_ALTERNATE_QUOTE_INVALID');
 compareSources(book.mark,bid);
 const daily=frames.pop()!.bars.slice(-8);
 queue.healthy(frames[0].observation.closedAt);
 return {acquired:frames,context:{book,daily,provider:'BINANCE' as const,usage:'ANALYSIS_ONLY' as const}};
}
export type AlternateContext=Awaited<ReturnType<typeof alternateEvidence>>['context'];
