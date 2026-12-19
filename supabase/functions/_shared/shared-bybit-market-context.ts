import {BYBIT_AI_MAX_SYMBOLS_PER_PASS} from './bybit-opportunity-market.ts';
import type {MarketReceipt,Windows,PublicMarketQueue} from './opportunity-transport.ts';

/** Existing plans/comparisons retain their source identity while sharing the
 * scanner's exact current windows and provider-imposed cooldown. */
export async function loadSharedBybitMarketContext(db:any,symbols:string[]){
 const unique=[...new Set(symbols)],context:{windows:Windows;health:{BYBIT?:Partial<MarketReceipt>}}={windows:{},health:{}};
 for(let offset=0;offset<unique.length;offset+=BYBIT_AI_MAX_SYMBOLS_PER_PASS){
  const read=await db.rpc('ai_market_context',{p_symbols:unique.slice(offset,offset+BYBIT_AI_MAX_SYMBOLS_PER_PASS)});
  if(read.error||!read.data)throw Error('AI_MARKET_CONTEXT_REQUIRED');
  Object.assign(context.windows,read.data.windows);
  const health=read.data.health?.BYBIT,prior=context.health.BYBIT;
  if(health)context.health.BYBIT={...health,
   blockedUntil:Math.max(prior?.blockedUntil??0,health.blockedUntil??0),
   failures:Math.max(prior?.failures??0,health.failures??0),
   lastGood:Math.max(prior?.lastGood??0,health.lastGood??0),
   reason:(prior?.blockedUntil??0)>(health.blockedUntil??0)?prior?.reason:health.reason};
 }
 return context;
}

/** Continue an already-saved acquisition receipt without counting its calls
 * twice. Attempt each delta once; the database preserves concurrent holds. */
export function createBybitMarketReceiptCheckpoint(db:any,queue:PublicMarketQueue,status:()=>string){
 let saved={...queue.receipt,calls:{...queue.receipt.calls}};
 return async()=>{
  const receipt=queue.receipt;
  if(receipt.weight===saved.weight&&receipt.failures===saved.failures&&receipt.blockedUntil===saved.blockedUntil&&receipt.reason===saved.reason)return;
  const calls=Object.fromEntries(Object.entries(receipt.calls).map(([path,count])=>[path,count-(saved.calls[path]??0)]).filter(([,count])=>Number(count)>0));
  const weight=receipt.weight-saved.weight;saved={...receipt,calls:{...receipt.calls}};
  const result=await db.rpc('save_ai_market_context',{p_windows:{},p_health:{BYBIT:{...receipt,calls,weight,status:status()}}});
  if(result.error)throw Error('AI_MARKET_RECEIPT_FAILED');
 };
}
