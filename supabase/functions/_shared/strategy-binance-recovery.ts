import {AI_PERP_BASIS,AI_PERP_IDENTITY,type AiRosterRow} from './ai-opportunity-feed.ts';
import {alternateContract,alternateRows} from './opportunity-fallback.ts';
import {bybitBars,bybitSymbol,nativeMarket} from './bybit-opportunity-market.ts';
import {PublicMarketQueue,type MarketReceipt} from './opportunity-transport.ts';
import {scannerObservation} from './scanner-observation.ts';
import {discoverStrategyCandidates,type StrategyTrack} from './strategy-gpt-candidates.ts';
import type {Bar} from './vip-engine/types.ts';

const width=300000;
const tracks=[['SCALP','5m',1],['INTRADAY','15m',3],['SWING','1h',12]] as const;
type Recovery={slot:number;priority:string[];checked:number;patterns:number};
type Input={licensed:boolean;primary:MarketReceipt;prior?:Partial<MarketReceipt>;rows:AiRosterRow[];
 tracks:StrategyTrack[];now:number;clock:()=>number;fetcher:typeof fetch};

// Only a temporary ordering hint. A symbol must remain in the authorized
// roster and be rediscovered independently, with its original feed identity.
export function recoveryOrder(rows:AiRosterRow[],hint:unknown,now:number){
 const r=hint as Partial<Recovery>|undefined;
 if(r?.slot!==now-now%width||!Array.isArray(r.priority))return rows;
 const priority=new Set(r.priority);
 return rows.filter(x=>priority.has(x.source_symbol)&&x.market==='crypto')
  .concat(rows.filter(x=>!priority.has(x.source_symbol)||x.market!=='crypto'));
}

function aggregate(bars:Bar[],size:number){
 const window=bars.slice(-size*32);
 if(window.length!==size*32)throw Error('INCOMPLETE_ALTERNATE_FRAME');
 return Array.from({length:32},(_,i)=>{
  const block=window.slice(i*size,(i+1)*size);
  return {at:block.at(-1)!.at,open:block[0].open,close:block.at(-1)!.close,
   high:Math.max(...block.map(b=>b.high)),low:Math.min(...block.map(b=>b.low)),
   volume:block.reduce((sum,b)=>sum+b.volume,0)};
 });
}

/** Check other-venue structure during a public Bybit outage. The only
 * outputs are an expiring list of symbols and separate feed health. No
 * quotes, levels, candle IDs or approvals can cross into a primary plan. */
export async function scanBinanceRecovery(input:Input){
 const {now,clock,primary,licensed,prior}=input,slot=now-now%width;
 if(!licensed||now-slot>=45000||clock()-slot>=45000||
    !['MARKET_RATE_LIMIT','MARKET_TIMEOUT','MARKET_HTTP_502','MARKET_HTTP_503','MARKET_HTTP_504'].includes(primary.reason??'')||
    (prior?.blockedUntil??0)>clock())return;
 const rows=input.rows.filter(r=>r.enabled&&r.market==='crypto'&&nativeMarket(r.source_symbol)==='crypto'&&
  bybitSymbol(r.symbol)===r.source_symbol);
 const active=tracks.filter(([track,,size])=>input.tracks.includes(track)&&slot%(width*size)===0);
 if(!rows.length||!active.length)return;
 const limit=Math.max(61,1+32*Math.max(...active.map(a=>a[2])));
 const deadline=AbortSignal.timeout(8000);
 const queue=new PublicMarketQueue('BINANCE',(url,init)=>input.fetcher(url,{...init,
  signal:init?.signal?AbortSignal.any([deadline,init.signal]):deadline}),clock,prior);
 const recovery:Recovery={slot,priority:[],checked:0,patterns:0};
 try{
  const info=await queue.read('exchangeInfo',new URLSearchParams());
  const hits=await Promise.all(rows.map(async row=>{
   const symbol=row.source_symbol;
   try{
    alternateContract(info,symbol);
    const raw=await queue.read('klines',new URLSearchParams({symbol,interval:'5m',limit:String(limit)}),limit<100?1:2);
    if(!Array.isArray(raw)||raw.length!==limit)throw Error('INCOMPLETE_ALTERNATE_HISTORY');
    // Validate exact 5m offsets and OHLCV using the normalized seven-field
    // candle decoder. Discard the open candle before any aggregation.
    const {bars}=bybitBars(alternateRows(raw,'5m'),'5m',now);
    let patterns=0;
    for(const [track,frame,size] of active){
     const o=scannerObservation(symbol,'vip_crypto',frame,aggregate(bars,size),{
      source:'BINANCE_USDM_KLINES',provider:'BINANCE',url:AI_PERP_IDENTITY,identity:AI_PERP_IDENTITY,priceBasis:AI_PERP_BASIS},[],now);
     if(!o||o.closedAt!==slot)throw Error('INVALID_ALTERNATE_SLOT');
     patterns+=discoverStrategyCandidates(o,{now,tracks:[track]}).candidates.length;
    }
    return {symbol,patterns};
   }catch{return null;}
  }));
  for(const hit of hits)if(hit){
   recovery.checked++;recovery.patterns+=hit.patterns;
   if(hit.patterns)recovery.priority.push(hit.symbol);
  }
 }catch{/* Preserve the venue's actual transport error and cooldown. */}
 if(recovery.checked===rows.length)queue.healthy(slot);
 else if(!queue.receipt.reason)queue.failed('BINANCE_RECOVERY_INCOMPLETE');
 const status=recovery.checked===rows.length?'FALLBACK_HEALTHY':recovery.checked?'DEGRADED':'UNAVAILABLE';
 return {...queue.receipt,status,recovery};
}
