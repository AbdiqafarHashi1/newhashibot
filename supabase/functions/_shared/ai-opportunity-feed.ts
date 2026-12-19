import {PublicMarketQueue,CandleWindows} from './opportunity-transport.ts';
import {loadSharedBybitMarketContext} from './shared-bybit-market-context.ts';
import {validateBybitEntry} from './ai-opportunity-lifecycle.ts';
import {bybitMarketReader,BYBIT_SOURCE,BYBIT_BASIS,BYBIT_IDENTITY,BYBIT_TRADFI} from './bybit-opportunity-market.ts';
import {aiTime,validateAiOpportunityPlan,type AiOpportunityPlan} from './ai-opportunity-contract.ts';
import {AI_CONTEXT_FRAME_MS,type AiContextFrame} from './ai-opportunity-multiframe.ts';
import {observedSignalForexQuote,type SignalForexReader,type SignalForexQuote} from './signal-forex-feed.ts';
import {createConfiguredSignalForexReader} from './signal-forex-settings.ts';
import {decodeNativeKline} from './native-kline.ts';
import {scannerObservation,type ScannerObservation} from './scanner-observation.ts';
import type {AiOpportunityFeed} from './ai-opportunity-lifecycle.ts';
export const AI_SPOT_IDENTITY='https://data-api.binance.vision/api/v3/klines';
export const AI_PERP_IDENTITY='https://fapi.binance.com/fapi/v1/klines';
export const AI_SPOT_BASIS='Binance Spot trade price · reference';
export const AI_PERP_BASIS='Binance USDT perpetual trade price · reference';
export interface AiRosterRow {market:'crypto'|'forex';symbol:string;source_symbol:string;enabled:boolean;position:number}
export interface AiFeedResult {observation:ScannerObservation|null;feed:AiOpportunityFeed;error:string|null;screening?:{quoteVolume24h:number};forexQuote?:SignalForexQuote}
export interface AiOpportunitySourceQuote {provider:string;identity:string;symbol:string;instrumentType:AiOpportunityPlan['source']['instrumentType'];priceBasis:string;quoteCurrency:string;price:number;observedAt:string;expiresAt:string}
const safeError=(error:unknown)=>error instanceof Error&&/^[A-Z][A-Z0-9_]{3,160}$/.test(error.message)?error.message:'AI_OPPORTUNITY_FEED_UNAVAILABLE';
/** A crypto venue preference does not turn a canonical Forex instrument into
 * a derivative on that venue. Existing plans retain their exact original feed. */
export function aiOpportunityUsesBybit(row:AiRosterRow,options:{bybit?:boolean;forexSource?:'configured'|'bybit'},source?:AiOpportunityPlan['source']) {
 if(source)return source.source===BYBIT_SOURCE;
 if(row.market==='crypto')return options.bybit===true;
 if(options.forexSource)return options.forexSource==='bybit';
 return options.bybit===true&&BYBIT_TRADFI.includes(row.source_symbol);
}
/** Fixed read-only feed endpoints; a configured source never silently switches during tracking. */
export function createAiOpportunityFeed(db:any,options:{queue?:PublicMarketQueue;windows?:CandleWindows;bybit?:boolean;forexSource?:'configured'|'bybit';requireForexQuote?:boolean;now?:number;clock?:()=>number;fetcher?:typeof fetch;forexReader?:SignalForexReader}={}){
 const now=options.now??Date.now(),fetcher=options.fetcher??fetch,cache=new Map<string,Promise<AiFeedResult>>();
 const bybit=bybitMarketReader(fetcher,options.clock??(()=>now),options.queue,options.windows);
 let forexPending:Promise<SignalForexReader>|undefined;
 const forexReader=()=>forexPending??=options.forexReader?Promise.resolve(options.forexReader):createConfiguredSignalForexReader(db,{now,fetcher,clock:options.clock});
 function load(row:AiRosterRow,frame:AiContextFrame,source?:AiOpportunityPlan['source']):Promise<AiFeedResult>{
  const perp=source?.instrumentType==='USDT_PERPETUAL';
  const key=[row.market,row.source_symbol,frame,source?.identity,source?.provider,source?.priceBasis,source?.instrumentType].join(':');let pending=cache.get(key);if(pending)return pending;
  pending=(async()=>{
   if(aiOpportunityUsesBybit(row,options,source))return bybit.load(row,frame);
   const forex=row.market==='forex'?await forexReader():undefined;
   const identity=forex?forex.identity:perp?AI_PERP_IDENTITY:AI_SPOT_IDENTITY;
   const provider=forex?forex.provider:'BINANCE',priceBasis=forex?forex.priceBasis??'':perp?AI_PERP_BASIS:AI_SPOT_BASIS;
   const feed:AiOpportunityFeed={provider,identity,priceBasis,sourceSymbol:row.source_symbol,observedAt:new Date(now).toISOString(),bars:[]};
   try{
    let screening:AiFeedResult['screening'],forexQuote:SignalForexQuote|undefined;
    if(!Object.hasOwn(AI_CONTEXT_FRAME_MS,frame)||!['crypto','forex'].includes(row.market)||!/^[A-Za-z0-9_.-]{3,40}$/.test(row.source_symbol))throw Error('AI_OPPORTUNITY_FEED_REQUEST_INVALID');
    if(forex?.configurationError)throw Error(forex.configurationError);
    if(source&&(identity!==source.identity||provider!==source.provider||priceBasis!==source.priceBasis))throw Error('AI_OPPORTUNITY_SOURCE_CHANGED');
    const w=AI_CONTEXT_FRAME_MS[frame];
    if(row.market==='forex'){
     const result=await forex!.load(row.source_symbol,frame,500);if(result.error)throw Error(result.error);
     // Real bid/ask observations remain separate from candles. They are not
     // assigned invented spread, fee, financing or execution guarantees.
     if(result.lineage)forexQuote=observedSignalForexQuote(forex!,result,row.source_symbol,options.clock?.()??now);
     else if(options.requireForexQuote)throw Error('SIGNAL_FOREX_OBSERVED_QUOTE_REQUIRED');
     feed.bars=result.candles.map(b=>({at:Date.parse(b.open_time)+w,open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume}));
     if(result.currentOpen)feed.currentOpen={openedAt:result.currentOpen.open_time,price:result.currentOpen.open};
    }else{
     const response=await fetcher(identity+'?'+new URLSearchParams({symbol:row.source_symbol,interval:frame,limit:'500'}),{method:'GET',signal:AbortSignal.timeout(8000),redirect:'error'});
     if(!response.ok)throw Error('AI_OPPORTUNITY_CRYPTO_HTTP_'+response.status);const raw=await response.json();if(!Array.isArray(raw)||raw.length>500)throw Error('AI_OPPORTUNITY_CRYPTO_RESPONSE_INVALID');
     const rows=raw.map(r=>{if(!Array.isArray(r))throw Error('AI_OPPORTUNITY_CRYPTO_RESPONSE_INVALID');return decodeNativeKline(row.source_symbol,frame,r,perp?'USDT_PERPETUAL':'SPOT');});
     const closed=rows.filter(b=>Date.parse(b.open_time)+w<=now);
     feed.bars=closed.map(b=>({at:Date.parse(b.open_time)+w,open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume}));
     const day=closed.slice(-86400000/w);
     if(day.length===86400000/w&&day.every((b,i)=>Number.isFinite(b.quote_volume)&&b.quote_volume!>=0&&(!i||Date.parse(b.open_time)-Date.parse(day[i-1].open_time)===w)))screening={quoteVolume24h:day.reduce((sum,b)=>sum+b.quote_volume!,0)};
     const forming=rows.find(b=>Date.parse(b.open_time)<=now&&Date.parse(b.open_time)+w>now);if(forming)feed.currentOpen={openedAt:forming.open_time,price:forming.open};
    }
    // Acquisition time may advance during a multi-symbol pass. This is the receipt
    // clock only: original candle closes and current-open timestamps never change.
    feed.observedAt=new Date(options.clock?.()??now).toISOString();
    const observation=scannerObservation(row.source_symbol,row.market==='crypto'?'vip_crypto':'vip_forex_gold',frame,feed.bars,{source:row.market==='forex'?'SIGNAL_FOREX_READER':perp?'BINANCE_USDM_KLINES':'BINANCE_SPOT_KLINES',provider,identity,url:row.market==='crypto'?identity:null,priceBasis},[],now);
    if(!observation)throw Error('AI_OPPORTUNITY_FRESH_CLOSED_EVIDENCE_REQUIRED');
    return {observation,feed,error:null,...(screening?{screening}:{}),...(forexQuote?{forexQuote}:{})};
   }catch(error){const reason=safeError(error);return {observation:null,feed:{...feed,error:reason},error:reason};}
  })();cache.set(key,pending);return pending;
 }
 return {load,bybit};
}
/** Actual last-trade / broker BID quote for account basis checks. No candle open is re-timestamped as a quote. */
export async function loadAiOpportunitySourceQuote(db:any,plan:AiOpportunityPlan,now:number,options:{fetcher?:typeof fetch;forexReader?:SignalForexReader;clock?:()=>number}={}):Promise<AiOpportunitySourceQuote>{
 validateAiOpportunityPlan(plan);const fetcher=options.fetcher??fetch,clock=options.clock??Date.now;let observed:number,price:number;
 if(plan.source.source===BYBIT_SOURCE){
  const market=await loadSharedBybitMarketContext(db,[plan.sourceSymbol]),prior=market.health.BYBIT;
  const queue=new PublicMarketQueue('BYBIT',fetcher,clock,prior);
  try{
   const q=await bybitMarketReader(fetcher,clock,queue,new CandleWindows(market.windows)).quote(plan.sourceSymbol);
   return {provider:'BYBIT',identity:BYBIT_IDENTITY,symbol:q.symbol,instrumentType:'USDT_PERPETUAL',priceBasis:BYBIT_BASIS,quoteCurrency:'USDT',
    price:validateBybitEntry(plan,q,clock()),observedAt:new Date(q.at).toISOString(),expiresAt:new Date(q.at+15000).toISOString()};
  }finally{
   if(queue.receipt.failures>(prior?.failures??0)){
    const saved=await db.rpc('save_ai_market_context',{p_windows:{},p_health:{BYBIT:{...queue.receipt,status:'DEGRADED'}}});
    if(saved.error)throw Error('AI_MARKET_RECEIPT_FAILED');
   }
  }
 }
 if(plan.market==='crypto'){
  const spot=plan.source.instrumentType==='SPOT',identity=spot?AI_SPOT_IDENTITY:AI_PERP_IDENTITY,basis=spot?AI_SPOT_BASIS:AI_PERP_BASIS;
  if(plan.source.provider!=='BINANCE'||plan.source.identity!==identity||plan.source.priceBasis!==basis||!/^[A-Z0-9]{3,20}USDT$/.test(plan.sourceSymbol))throw Error('AI_OPPORTUNITY_SOURCE_CHANGED');
  const url=(spot?'https://data-api.binance.vision/api/v3/aggTrades':'https://fapi.binance.com/fapi/v1/aggTrades')+'?'+new URLSearchParams({symbol:plan.sourceSymbol,limit:'1'});
  const response=await fetcher(url,{method:'GET',signal:AbortSignal.timeout(8000),redirect:'error'});if(!response.ok)throw Error('AI_OPPORTUNITY_QUOTE_UNAVAILABLE');
  const body=await response.json();if(!Array.isArray(body)||body.length!==1)throw Error('AI_OPPORTUNITY_QUOTE_INVALID');price=Number(body[0]?.p);observed=Number(body[0]?.T);
 }else{
  const reader=options.forexReader??await createConfiguredSignalForexReader(db,{now,fetcher,clock});
  if(reader.configurationError)throw Error(reader.configurationError);
  if(reader.identity!==plan.source.identity||reader.provider!==plan.source.provider||reader.priceBasis!==plan.source.priceBasis)throw Error('AI_OPPORTUNITY_SOURCE_CHANGED');
  const result=await reader.load(plan.sourceSymbol,plan.timeframe,64);if(result.error||!result.lineage)throw Error('AI_OPPORTUNITY_QUOTE_UNAVAILABLE');
  const q=result.lineage;if(q.market_open!==true||q.stale!==false)throw Error('AI_OPPORTUNITY_QUOTE_MARKET_UNAVAILABLE');
  price=Number(q.bid);observed=aiTime(q.last_update_at);
 }
 // A trade can occur while the read is in flight. Only the trusted receipt
 // clock advances; the source's observation timestamp remains untouched.
 const receivedAt=clock();
 if(!Number.isFinite(now)||!Number.isFinite(receivedAt)||receivedAt<now||!Number.isFinite(observed)||observed>receivedAt||receivedAt-observed>30000||!Number.isFinite(price)||price<=0)throw Error('AI_OPPORTUNITY_QUOTE_STALE_OR_INVALID');
 return {provider:plan.source.provider,identity:plan.source.identity,symbol:plan.sourceSymbol,instrumentType:plan.source.instrumentType,priceBasis:plan.source.priceBasis,quoteCurrency:plan.market==='crypto'?'USDT':plan.symbol.slice(-3),price,observedAt:new Date(observed).toISOString(),expiresAt:new Date(observed+30000).toISOString()};
}
