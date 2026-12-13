import type { StrategyCandle } from './professional-strategies.ts';
import { FOREX_RUNTIME_SYMBOLS, MT5_PROVIDER_MARKET_DATA_TIMEFRAMES } from "./forex-runtime-contracts.ts";
import { VIP_FEED_SYMBOLS } from './vip-engine/forex-universe.ts';
import { admitClosedRuntimeCandles } from "./scanner-limits.ts";
export const MT5_FOREX_SYMBOLS=new Set<string>(FOREX_RUNTIME_SYMBOLS),MT5_TIMEFRAMES=new Set<string>(MT5_PROVIDER_MARKET_DATA_TIMEFRAMES);
export function normalizeMT5Timeframe(value: string) {
  const normalized = value.trim().toLowerCase().replace(/^([mhd])(\d+)$/, '$2$1');
  return MT5_TIMEFRAMES.has(normalized) ? normalized : null;
}
export function canonicalMT5Symbol(value:string){const compact=value.toUpperCase().replace(/[^A-Z]/g,"");for(const symbol of MT5_FOREX_SYMBOLS)if(compact.includes(symbol))return symbol;return null}
const minutes=(tf:string)=>tf.endsWith("m")?parseInt(tf):tf.endsWith("h")?parseInt(tf)*60:parseInt(tf)*1440;
/** Loads only the configured owner-controlled scanner feed. Customer execution accounts are never eligible. */
export async function loadMT5Candles(db:any,symbol:string,timeframe:string,limit=110,options:{feedIdentity?:string;now?:number;vipAnalysis?:boolean;clock?:()=>number}={}){
 const canonical=options.vipAnalysis && VIP_FEED_SYMBOLS.has(symbol) ? symbol : canonicalMT5Symbol(symbol),tf=normalizeMT5Timeframe(timeframe),now=options.now??Date.now();if(!canonical||!tf)return{candles:[],error:!canonical?"unsupported_symbol":"unsupported_timeframe",source:"mt5_hashibridge"};
 let feedQuery=db.from("mt5_scanner_feeds").select("id,bridge_id,feed_identity,status,enabled,last_heartbeat_at,last_valid_candle_at,validation_evidence").eq("enabled",true).eq("owner_controlled",true).is("execution_account_id",null);if(options.feedIdentity)feedQuery=feedQuery.eq("feed_identity",options.feedIdentity);const {data:authority,error:authorityError}=await feedQuery.limit(2).maybeSingle();
 if(authorityError?.code==='PGRST116'&&!options.feedIdentity)return{candles:[],error:"MT5_DEDICATED_FEED_AMBIGUOUS",source:"mt5_hashibridge"};if(authorityError||!authority)return{candles:[],error:options.feedIdentity?"MT5_DEDICATED_FEED_IDENTITY_MISMATCH":"MT5_DEDICATED_FEED_NOT_CONFIGURED",source:"mt5_hashibridge"};const scoped = options.vipAnalysis === true && authority.validation_evidence?.vip_analysis === true;
 const covered = scoped && Array.isArray(authority.validation_evidence.frames?.[canonical]) && authority.validation_evidence.frames[canonical].includes(tf);
 if (authority.status !== 'HEALTHY' && !(authority.status === 'PARTIAL' && covered))
   return {candles:[],error:'MT5_DEDICATED_FEED_UNHEALTHY',source:'mt5_hashibridge',lineage:authority};
 if (scoped && !covered) return {candles:[],error:'MT5_VIP_FRAME_UNAVAILABLE',source:'mt5_hashibridge',lineage:authority};
 // Quote/heartbeat receipt time can advance independently of the closed-bar
 // cutoff. Callers without a receipt clock retain the existing pass boundary.
 const authorityAt=options.clock?.()??now;
 if(!Number.isFinite(authorityAt)||authorityAt<now||!Number.isFinite(Date.parse(authority.last_heartbeat_at))||authorityAt<Date.parse(authority.last_heartbeat_at)||authorityAt-Date.parse(authority.last_heartbeat_at)>120_000)return{candles:[],error:"MT5_DEDICATED_FEED_DISCONNECTED",source:"mt5_hashibridge",lineage:authority};
 const {data:latest}=await db.from("mt5_market_data_latest").select("account_id,bridge_id,broker_symbol,bid,ask,last_update_at,stale,market_open").eq("bridge_id",authority.bridge_id).eq("canonical_symbol",canonical).order("last_update_at",{ascending:false}).limit(1).maybeSingle();if(!latest)return{candles:[],error:"MT5_SYMBOL_MAPPING_UNVALIDATED",source:"mt5_hashibridge",lineage:authority};
 const quoteAt=options.clock?.()??now;
 if(!Number.isFinite(quoteAt)||quoteAt<authorityAt||options.vipAnalysis && (latest.market_open !== true || latest.stale !== false || quoteAt-Date.parse(latest.last_update_at)>120_000) || latest.stale||!Number.isFinite(Date.parse(latest.last_update_at))||quoteAt<Date.parse(latest.last_update_at)||quoteAt-Date.parse(latest.last_update_at)>minutes(tf)*180_000)return{candles:[],error:"MT5_CANDLES_STALE",source:"mt5_hashibridge",lineage:{...authority,...latest}};
 const {data,error}=await db.from("mt5_market_candles").select("open_time,open,high,low,close,tick_volume").eq("bridge_id",authority.bridge_id).eq("canonical_symbol",canonical).eq("timeframe",tf).order("open_time",{ascending:false}).limit(limit);if(error||!data?.length)return{candles:[],error:error?.message??"MT5_CANDLES_UNAVAILABLE",source:"mt5_hashibridge",lineage:{...authority,...latest}};
 const raw:StrategyCandle[]=data.reverse().map((c:any)=>({symbol:canonical,market_type:"forex",timeframe:tf,open_time:c.open_time,open:Number(c.open),high:Number(c.high),low:Number(c.low),close:Number(c.close),volume:Number(c.tick_volume??0),source:`mt5_hashibridge:${authority.feed_identity}`})),admitted=admitClosedRuntimeCandles<StrategyCandle>(raw,minutes(tf),now);if(admitted.rejection)return{candles:[],error:`MT5_DATA_VALIDATION_${admitted.rejection.toUpperCase()}`,source:"mt5_hashibridge",lineage:{...authority,...latest}};if(admitted.candles.length<55)return{candles:admitted.candles,error:"MT5_INSUFFICIENT_CLOSED_CANDLES",source:"mt5_hashibridge",lineage:{...authority,...latest}};return{candles:admitted.candles,currentOpen:raw.find((b:any)=>Date.parse(b.open_time)<=now&&Date.parse(b.open_time)+minutes(tf)*60000>now),error:null,source:"mt5_hashibridge",lineage:{...authority,...latest,mutable_dropped:admitted.mutableDropped}};
}
