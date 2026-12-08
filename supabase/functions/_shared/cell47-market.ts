import {CELL47_SYMBOLS} from './cell47-profile.ts';
import {cell47ConfirmedSignals,type Cell47Bar} from './cell47-signals.ts';

const HOUR_MS=3_600_000;
async function getCandles(symbol:string,end:number,count:number,request:typeof fetch){
  const url=new URL('https://fapi.binance.com/fapi/v1/klines');
  url.search=new URLSearchParams({symbol,interval:'1h',endTime:String(end-1),limit:String(count)}).toString();
  const result=await request(url,{signal:AbortSignal.timeout(8000)});
  if(!result.ok)throw Error('CELL47_BINANCE_CANDLES_UNAVAILABLE');
  const rows=await result.json();
  if(!Array.isArray(rows)||rows.length!==count)throw Error('CELL47_BINANCE_CANDLES_INCOMPLETE');
  return rows.map((row:unknown[]):Cell47Bar=>({t:Number(row[0])/1000,o:Number(row[1]),h:Number(row[2]),l:Number(row[3]),c:Number(row[4]),v:Number(row[5])}));
}

export async function publishCell47MarketBatch(db:any,now=Date.now(),request:typeof fetch=fetch){
  const boundary=Math.floor(now/HOUR_MS)*HOUR_MS;
  const timestamp=new Date(boundary).toISOString();
  if(now-boundary<5000||now-boundary>=5*60_000)return;
  const active=await db.from('connected_execution_accounts').select('id').eq('execution_enabled',true)
    .eq('policy_overrides->approved_prop_rules->>bundle','CELL47_CRYPTO_PROP').in('runtime_control',['START','RESUME']).limit(1);
  if(active.error)throw Error('CELL47_ACCOUNT_LOOKUP_FAILED');
  if(!active.data?.length)return;
  const existing=await db.from('cell47_scan_batches').select('boundary').eq('boundary',timestamp).maybeSingle();
  if(existing.error)throw Error('CELL47_MARKET_BATCH_LOOKUP_FAILED');
  if(existing.data)return;
  const entries=await Promise.all(CELL47_SYMBOLS.map(async symbol=>{
    // Binance limits a single request to 1,500 bars.
    const [earlier,newer]=await Promise.all([getCandles(symbol,boundary-900*HOUR_MS,900,request),getCandles(symbol,boundary,900,request)]);
    return [symbol,[...earlier,...newer]] as const;
  }));
  const market=Object.fromEntries(entries);
  const {signals,h4Atr}=cell47ConfirmedSignals(market,boundary/1000);
  const saved=await db.from('cell47_scan_batches').upsert({boundary:timestamp,signals:signals.map(signal=>({...signal,reference:market[signal.symbol].at(-1)!.c})),h4_atr:h4Atr},{onConflict:'boundary',ignoreDuplicates:true});
  if(saved.error)throw Error('CELL47_MARKET_BATCH_PERSIST_FAILED');
}
