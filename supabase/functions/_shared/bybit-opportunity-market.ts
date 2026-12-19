import {PublicMarketQueue,CandleWindows} from './opportunity-transport.ts';
import {resolveBybitBaseUrl} from './bybit-v5-auth.ts';
import {WIDTH,type Bar} from './vip-engine/types.ts';
import {scannerObservation} from './scanner-observation.ts';
import type {AiRosterRow,AiFeedResult} from './ai-opportunity-feed.ts';
import type {AiContextFrame} from './ai-opportunity-multiframe.ts';

const market=resolveBybitBaseUrl('live',()=>undefined)+'/v5/market/';
export const BYBIT_SOURCE='BYBIT_LINEAR_KLINES';
export const BYBIT_IDENTITY=market+'kline';
export const BYBIT_BASIS='Bybit linear USDT perpetual · last trade';
export const BYBIT_TRADFI=['XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT'];
/** One shared launch assessment: ten configured crypto contracts and four TradFi contracts. */
export const BYBIT_AI_MAX_SYMBOLS_PER_PASS=14;
export const bybitSymbol=(symbol:string)=>symbol==='PEPEUSDT'?'1000PEPEUSDT':symbol;
export function nativeMarket(symbol:string){
 if(BYBIT_TRADFI.includes(symbol))return 'forex';
 return /^[A-Z0-9]{2,16}USDT$/.test(symbol)&&!['EURUSDT','GBPUSDT','JPYUSDT'].includes(symbol)?'crypto':null;
}
const intervals={'5m':'5','15m':'15','1h':'60','4h':'240','1d':'D'} as const;
const requireData:(valid:unknown,reason:string)=>asserts valid=(valid,reason)=>{if(!valid)throw Error('BYBIT_'+reason);};
function numeric(x:unknown,positive=true){
 requireData(typeof x==='string'&&/^-?\d+(\.\d+)?$/.test(x)&&Number.isFinite(Number(x))&&(!positive||Number(x)>0),'INVALID_NUMBER');
 return Number(x);
}
export function bybitContract(symbol:string,i:any){
 const kind=nativeMarket(symbol);
 requireData(kind&&i?.symbol===symbol&&i.status==='Trading'&&i.contractType==='LinearPerpetual'&&i.quoteCoin==='USDT'&&i.settleCoin==='USDT'
  &&i.unifiedMarginTrade===true&&i.isPreListing===false&&i.symbolType===(kind==='crypto'?'':symbol==='XAUUSDT'?'commodity':'forex'),'UNSUPPORTED_LINEAR_CONTRACT');
 const lots=i.lotSizeFilter;
 const contract={symbol,tick:numeric(i.priceFilter?.tickSize),step:numeric(lots?.qtyStep),minQty:numeric(lots?.minOrderQty),
  maxQty:numeric(lots?.maxMktOrderQty),minValue:numeric(lots?.minNotionalValue),maxLeverage:numeric(i.leverageFilter?.maxLeverage),fundingMinutes:i.fundingInterval as number};
 requireData(contract.maxQty>=contract.minQty&&Number.isSafeInteger(contract.fundingMinutes)&&contract.fundingMinutes>=60&&contract.fundingMinutes<=1440,'CONTRACT_LIMITS_INVALID');
 return contract;
}
type Contract=ReturnType<typeof bybitContract>;
export function bybitBook(contract:Contract,ticker:any,at:number,now:number){
 requireData(ticker?.symbol===contract.symbol&&Number.isSafeInteger(at)&&at<=now&&now-at<=15000,'STALE_BOOK');
 const bid=numeric(ticker.bid1Price),ask=numeric(ticker.ask1Price),bidSize=numeric(ticker.bid1Size),askSize=numeric(ticker.ask1Size);
 const nextFunding=numeric(ticker.nextFundingTime),fundingRate=numeric(ticker.fundingRate,false);
 requireData(ask>=bid&&nextFunding>now&&nextFunding-at<=contract.fundingMinutes*60000&&Math.abs(fundingRate)<1,'MARKET_UNAVAILABLE');
 return {...contract,at,bid,ask,bidSize,askSize,spreadBps:(ask-bid)/bid*10000,fundingRate,nextFunding,
  turnover:numeric(ticker.turnover24h),openInterest:numeric(ticker.openInterest),mark:numeric(ticker.markPrice)};
}
export type BybitBook=ReturnType<typeof bybitBook>;
export type BybitContext={book:BybitBook;daily:Bar[]};
export function bybitBars(raw:any[],frame:keyof typeof intervals,now:number){
 const w=WIDTH[frame],open=Math.floor(now/w)*w;
 requireData(Array.isArray(raw)&&raw.length>=51&&raw.length<=500,'HISTORY_INCOMPLETE');
 const bars=raw.map((r,i)=>{
  requireData(Array.isArray(r)&&r.length===7&&numeric(r[0])===open-i*w,'CANDLE_GAP');
  const o=numeric(r[1]),high=numeric(r[2]),low=numeric(r[3]),close=numeric(r[4]),volume=numeric(r[5],false);
  requireData(high>=Math.max(o,close)&&low<=Math.min(o,close)&&volume>=0&&numeric(r[6],false)>=0,'CANDLE_INVALID');
  return {at:open+(1-i)*w,open:o,high,low,close,volume};
 });
 const currentOpen={openedAt:new Date(open).toISOString(),price:bars.shift()!.open};
 return {bars:bars.reverse(),currentOpen};
}

/** Pass-local bounded reads. Never forward credentials, accept redirects or switch venue. */
const warm=new WeakMap<typeof fetch,CandleWindows>();
export function bybitMarketReader(fetcher:typeof fetch,clock:()=>number,queue=new PublicMarketQueue('BYBIT',fetcher,clock),windows=warm.get(fetcher)??new CandleWindows()){
 warm.set(fetcher,windows);
 const contracts=new Map<string,Promise<Contract>>(),books=new Map<string,Promise<BybitBook>>();
 async function get(path:'instruments-info'|'tickers'|'kline',symbol:string,frame?:keyof typeof intervals,limit=61){
  requireData(nativeMarket(symbol),'SYMBOL_INVALID');
  const params=new URLSearchParams({category:'linear',symbol,...(frame?{interval:intervals[frame],limit:String(limit)}:{})});
  const body=await queue.read(path,params),result=body?.result,now=clock();
  requireData(body?.retCode===0&&result?.category==='linear'&&Array.isArray(result.list)&&
    (frame?result.symbol===symbol:result.list.length===1)&&Number.isSafeInteger(body.time),'PUBLIC_RESPONSE_UNAVAILABLE');
  if(body.time>now||now-body.time>15000){
   queue.failed(body.time>now?'MARKET_CLOCK_SKEW':'MARKET_STALE');
   throw Error(body.time>now?'BYBIT_CLOCK_SKEW':'BYBIT_STALE_RESPONSE');
  }
  return {rows:result.list,time:body.time};
 }
 async function history(symbol:string,frame:keyof typeof intervals){
  try{
   const rows=await windows.read('BYBIT:'+symbol+':'+frame,WIDTH[frame],clock(),
    async n=>(await get('kline',symbol,frame,n)).rows,r=>bybitBars(r,frame,clock()));
   return bybitBars(rows,frame,clock());
  }catch(error){
   // A current HTTP envelope can still contain yesterday's latest bar.
   if(error instanceof Error&&['MARKET_CANDLE_DELAY_OR_GAP','BYBIT_CANDLE_GAP'].includes(error.message))
    queue.failed('MARKET_STALE');
   throw error;
  }
 }
 function contract(symbol:string){
  if(!contracts.has(symbol))contracts.set(symbol,get('instruments-info',symbol).then(r=>bybitContract(symbol,r.rows[0])));
  return contracts.get(symbol)!;
 }
 function quote(symbol:string,fresh=false){
  if(fresh||!books.has(symbol)){
   const reads=[contract(symbol),get('tickers',symbol)] as const;
   books.set(symbol,Promise.all(reads).then(([c,r])=>bybitBook(c,r.rows[0],r.time,clock())).catch(async error=>{
    // Both reads already have the queue's bounded deadline. A slower failed
    // sibling may carry a longer Retry-After; include it before callers save
    // the failure receipt. Successful quotes keep their existing timing.
    await Promise.allSettled(reads);throw error;
   }));
  }
  return books.get(symbol)!;
 }
 async function context(symbol:string):Promise<BybitContext>{
  const reads=[quote(symbol),history(symbol,'1d')] as const;
  try{const [book,r]=await Promise.all(reads);return {book,daily:r.bars.slice(-8)};}
  catch(error){await Promise.allSettled(reads);throw error;}
 }
 async function load(row:AiRosterRow,frame:AiContextFrame):Promise<AiFeedResult>{
  const symbol=row.source_symbol;
  const source={source:BYBIT_SOURCE,provider:'BYBIT',identity:BYBIT_IDENTITY,url:BYBIT_IDENTITY,priceBasis:BYBIT_BASIS} as const;
  const feed={...source,sourceSymbol:symbol,observedAt:new Date(clock()).toISOString(),bars:[]};
  try{
   requireData(symbol===bybitSymbol(row.symbol)&&row.market===nativeMarket(symbol),'ROSTER_MISMATCH');
   const candles=await history(symbol,frame),now=clock();
   const observation=scannerObservation(symbol,row.market==='crypto'?'vip_crypto':'vip_forex_gold',frame,candles.bars,source,[],now);
   // Zero-ATR history is unsuitable for discovering a new setup. The same
   // genuine, validated bars can still manage an existing reference position.
   // Keep that distinction: a quiet market is not missing price history.
   if(!observation)return {observation:null,feed:{...feed,...candles,observedAt:new Date(now).toISOString()},error:'BYBIT_OBSERVATION_INVALID'};
   requireData(observation.symbol===row.symbol,'OBSERVATION_INVALID');
   return {observation,feed:{...feed,...candles,observedAt:new Date(now).toISOString()},error:null};
  }catch(e){
   const error=e instanceof Error&&/^BYBIT_[A-Z_]+$/.test(e.message)?e.message:'BYBIT_EVIDENCE_UNAVAILABLE';
   return {observation:null,feed:{...feed,error},error};
  }
 }
 return {context,quote,load,queue,windows};
}
