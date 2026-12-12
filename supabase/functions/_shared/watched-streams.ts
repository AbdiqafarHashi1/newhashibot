import {CONDITIONAL_ASSETS,conditionalMarket} from './conditional-market.ts';
import {WATCH_TIMEFRAMES,type WatchTimeframe} from './conditional-contract.ts';
import type {StrategyDefinition} from './professional-strategies.ts';
import {watchedCryptoInstrument} from './strategy-runtime-parameters.ts';
import type {WatchStream} from './conditional-watch.ts';

/** These are historical labels for the same two Binance native kline endpoints. */
const cryptoSources:Readonly<Record<string,'SPOT'|'USDT_PERPETUAL'>>=Object.freeze({BINANCE_KLINES:'SPOT',BINANCE_SPOT_KLINES:'SPOT',BINANCE_USDM_KLINES:'USDT_PERPETUAL',BINANCE_USDM_PUBLIC_API:'USDT_PERPETUAL'});
export function watchedSourceInstrument(source:string):'SPOT'|'USDT_PERPETUAL'{
 const instrument=Object.hasOwn(cryptoSources,source)?cryptoSources[source]:undefined;
 if(!instrument)throw Error('UNSUPPORTED_WATCH_CRYPTO_SOURCE');
 return instrument;
}
export function watchedDiscoveryStreams(definitions:readonly StrategyDefinition[]):WatchStream[]{
 return watchedStreams(definitions).map(s=>conditionalMarket(s.symbol)==='crypto'?{...s,source:watchedCryptoInstrument(definitions,s.symbol,s.tf)==='USDT_PERPETUAL'?'BINANCE_USDM_KLINES':'BINANCE_SPOT_KLINES'}:s);
}
/** Frozen source identity outlives the approval that admitted a position. */
export function watchedLifecycleTasks(open:readonly {symbol:string;timeframe:WatchTimeframe;state?:{source?:string}}[]):WatchStream[]{
 return open.map(s=>({symbol:s.symbol,tf:s.timeframe,...(conditionalMarket(s.symbol)==='crypto'&&s.state?.source?{source:s.state.source}:{}),manageOnly:true}));
}

/** Keep the original watch surface and add every enabled release's exact stream scope. */
export function watchedStreams(definitions:readonly StrategyDefinition[]):{symbol:string;tf:WatchTimeframe}[]{
 const keys=new Set<string>(),streams:{symbol:string;tf:WatchTimeframe}[]=[];
 const add=(symbol:string,tf:string)=>{
  if(!conditionalMarket(symbol)||!WATCH_TIMEFRAMES.includes(tf as WatchTimeframe))throw Error(`UNSUPPORTED_APPROVED_WATCH_STREAM:${symbol}:${tf}`);
  const key=`${symbol}:${tf}`;if(!keys.has(key)){keys.add(key);streams.push({symbol,tf:tf as WatchTimeframe});}
 };
 for(const symbol of CONDITIONAL_ASSETS)for(const tf of ['5m','15m','1h'])add(symbol,tf);
 for(const d of definitions.filter(d=>d.lifecycle==='ENABLED'&&d.config.enabled)){
  const symbols=d.config.allowed_symbols.length?d.config.allowed_symbols:CONDITIONAL_ASSETS.filter(s=>conditionalMarket(s)===d.market);
  for(const symbol of symbols)for(const tf of d.config.allowed_timeframes)add(symbol,tf);
 }
 return streams;
}
export function watchedHigherTimeframe(tf:WatchTimeframe):WatchTimeframe{
 return tf==='5m'?'15m':tf==='15m'?'1h':tf==='1h'?'4h':'1d';
}
