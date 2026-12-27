/** Refresh only sandbox contract metadata; never use live rules for a demo order. */
export async function currentBinanceSandboxRule(db:any,symbol:string,now=Date.now(),request:typeof fetch=fetch,environment:'testnet'|'live'='testnet',owner?:{accountId:string;signalId:string;gold?:boolean}){
 if(!/^[A-Z0-9]{2,32}$/.test(symbol))throw Error('INVALID_PROVIDER_SYMBOL');
 const gold=environment==='testnet'&&symbol==='XAUUSDT'&&owner?.gold===true&&!!owner.accountId&&!!owner.signalId;
 // A private, publish-bound owner testnet hint can save the cold exchangeInfo
 // round trip. It never writes the shared cache or substitutes an account,
 // leverage, funding, price, depth or position observation.
 if(environment==='testnet'&&owner?.accountId&&owner.signalId){
  try{
   const read=db.rpc('owner_demo_preflight_rule',{p_account:owner.accountId,p_signal:owner.signalId,p_symbol:symbol});
   const {data,error}=await (typeof read.abortSignal==='function'?read.abortSignal(AbortSignal.timeout(250)):read);
   if(!error&&data?.environment==='testnet'&&Number.isSafeInteger(data.at)&&data.at<=now&&now-data.at<=60000)
    return binanceInstrumentRule([data.instrument],symbol,data.at,'testnet',gold);
  }catch{ /* Unsupported RPC, malformed metadata or timeout: use the normal path. */ }
 }
 const existing=await db.from('provider_symbol_cache').select('*').eq('provider','binance').eq('environment',environment).eq('symbol',symbol).maybeSingle();
 if(existing.error)throw Error('SYMBOL_RULE_UNAVAILABLE');
 const at=Date.parse(existing.data?.last_synced_at);
 if(existing.data&&Number.isFinite(at)&&at<=now&&now-at<=300000){
  if(symbol!=='XAUUSDT')return existing.data;
  // Decode again, including filter values. A stale generic hint must not
  // turn gold into crypto or provide authority for an ordinary account.
  if(gold&&existing.data.provider==='binance'&&existing.data.environment==='testnet'&&existing.data.symbol===symbol){
   try{return binanceInstrumentRule([existing.data.raw_exchange_info],symbol,at,environment,true);}
   catch{ /* Refresh malformed or superseded rules from the sandbox. */ }
  }
 }
 const response=await request((environment==='live'?'https://fapi.binance.com':'https://demo-fapi.binance.com')+'/fapi/v1/exchangeInfo',{method:'GET',redirect:'error',signal:AbortSignal.timeout(8000)});
 if(!response.ok)throw Error('SANDBOX_SYMBOL_REFRESH_UNAVAILABLE');
 const payload=await response.json();
 const row=binanceInstrumentRule(payload.symbols,symbol,now,environment,gold);
 if(gold)return row; // Private sampling must not mutate shared symbol cache rows.
 const saved=await db.from('provider_symbol_cache').upsert(row,{onConflict:'provider,symbol'});
 if(saved.error)throw Error('SANDBOX_SYMBOL_RULE_PERSISTENCE_FAILED');
 return row;
}

/** Decode exchangeInfo identically at observation and consumption. */
export function binanceInstrumentRule(symbols:unknown,symbol:string,now:number,environment:'testnet'|'live',ownerGold=false){
 const matches=Array.isArray(symbols)?symbols.filter((r:any)=>r?.symbol===symbol):[];
 if(matches.length!==1)throw Error('SANDBOX_SYMBOL_NOT_UNIQUE');
 const raw=matches[0];
 const validType=symbol==='XAUUSDT'
  ? ownerGold&&environment==='testnet'&&raw.contractType==='TRADIFI_PERPETUAL'&&raw.underlyingType==='COMMODITY'&&
    raw.pair===symbol&&raw.baseAsset==='XAU'&&raw.marginAsset==='USDT'&&Array.isArray(raw.orderTypes)&&
    ['MARKET','STOP_MARKET','TAKE_PROFIT_MARKET'].every(t=>raw.orderTypes.includes(t))
  : raw.contractType==='PERPETUAL';
 if(raw.status!=='TRADING'||raw.quoteAsset!=='USDT'||!validType||!Array.isArray(raw.filters))throw Error('SANDBOX_SYMBOL_NOT_TRADABLE');
 for(const [type,fields] of [['MARKET_LOT_SIZE',['stepSize','minQty','maxQty']],['PRICE_FILTER',['tickSize']],['MIN_NOTIONAL',['notional']]] as const){
  const values=raw.filters.filter((f:any)=>f.filterType===type);
  if(values.length!==1||fields.some(f=>!Number.isFinite(Number(values[0][f]))||Number(values[0][f])<=0))throw Error('SANDBOX_SYMBOL_LIMITS_REQUIRED');
 }
 const lot=raw.filters.find((f:any)=>f.filterType==='MARKET_LOT_SIZE'),price=raw.filters.find((f:any)=>f.filterType==='PRICE_FILTER'),notional=raw.filters.find((f:any)=>f.filterType==='MIN_NOTIONAL');
 const stamp=new Date(now).toISOString(),row={tick_size:Number(price.tickSize),step_size:Number(lot.stepSize),qty_step:Number(lot.stepSize),min_qty:Number(lot.minQty),min_notional:Number(notional.notional),provider:'binance',environment,symbol,status:raw.status,base_asset:raw.baseAsset??null,quote_asset:raw.quoteAsset,raw_exchange_info:raw,last_synced_at:stamp,updated_at:stamp};
 return row;
}
