import {AI_CONTEXT_FRAME_MS,AI_CONTEXT_FRAMES,buildAiMultiTimeframeContext,type AiContextFrame,type AiContextAcquisition} from '../../supabase/functions/_shared/ai-opportunity-multiframe.ts';
import {scannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import {AI_SPOT_IDENTITY,AI_SPOT_BASIS} from '../../supabase/functions/_shared/ai-opportunity-feed.ts';
import {AI_DEFAULT_CONSUMER_CATALOG,type AiConsumerCatalog,type AiProfileFrame} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
import {AI_CORE_CRYPTO_SYMBOLS,AI_FOCUSED_FOREX_SYMBOLS} from '../../supabase/functions/_shared/ai-opportunity-universe.ts';
import {buildAiOpportunityInput,type AiOpportunityPolicy} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {SOURCE_AT,opportunityPolicy} from './aiOpportunity.fixtures.ts';
export const multiNow=SOURCE_AT+10_000;
export const multiSymbols=[...AI_CORE_CRYPTO_SYMBOLS,'DOGEUSDT','ADAUSDT','AVAXUSDT','LINKUSDT','NEARUSDT',...AI_FOCUSED_FOREX_SYMBOLS];
/** Reproducible decimal fixture data, not historic prices or provider receipts. */
export function multiAsset(symbol:string,now=multiNow,options:{triggers?:AiProfileFrame[];precision?:boolean;downFrames?:AiContextFrame[];upFrames?:AiContextFrame[]}={}){
 const market=symbol.endsWith('USDT')?'crypto':'forex',channel=market==='crypto'?'vip_crypto':'vip_forex_gold';
 const source=market==='crypto'?{source:'BINANCE_SPOT_KLINES' as const,provider:'BINANCE',identity:AI_SPOT_IDENTITY,url:AI_SPOT_IDENTITY,priceBasis:AI_SPOT_BASIS}
  :{source:'SIGNAL_FOREX_READER' as const,provider:'MT5',identity:'mt5:owner-feed-bid-reference',url:null,priceBasis:'MT5 owner feed bid · reference price'};
 const price:Record<string,[number,number]>={BTCUSDT:[97563.12,2],ETHUSDT:[3425.1234,4],BNBUSDT:[687.1567,4],SOLUSDT:[224.123456,6],XRPUSDT:[2.32156789,8],DOGEUSDT:[.32645678,8],ADAUSDT:[.96123456,8],AVAXUSDT:[42.123456,6],LINKUSDT:[24.123456,6],NEARUSDT:[5.12345678,8],XAUUSD:[2715.123,3],EURUSD:[1.05673,5],GBPUSD:[1.26783,5],USDJPY:[153.124,3],AUDUSD:[.65123,5],USDCAD:[1.41234,5]};
 const [base,decimals]=options.precision?price[symbol]??[100.12345678,8]:[100,2];
 const acquired:AiContextAcquisition[]=AI_CONTEXT_FRAMES.map(frame=>{
  const width=AI_CONTEXT_FRAME_MS[frame],last=Math.floor(now/width)*width,down=options.downFrames?.includes(frame),round=(x:number)=>Number(x.toFixed(decimals));
  const bars=Array.from({length:60},(_,i)=>{const close=round(options.precision?base*(1+(down?-1:1)*(i-30)/10000):100+(down?30-i:options.upFrames?.includes(frame)?i-30:0)*.01);
   return {at:last-(59-i)*width,open:round(close*(options.precision?.9998:1)),high:round(close*(options.precision?1.0007:1.02)),low:round(close*(options.precision?.9993:.98)),close,
    volume:options.precision?(market==='crypto'?Number((1234567.12345678+i*13.7654321).toFixed(8)):1234567+i*137):100};});
  return {observation:scannerObservation(symbol,channel,frame,bars,source,[],now)!,bars,error:null};
 });
 const triggers=acquired.flatMap(x=>x.observation&&(options.triggers??['5m','15m']).includes(x.observation.frame as AiProfileFrame)?[x.observation]:[]);
 return {acquired,triggers,context:buildAiMultiTimeframeContext(acquired,triggers,now)};
}
export async function multiInput(options:{symbols?:string[];frames?:AiProfileFrame[];now?:number;precision?:boolean;catalog?:AiConsumerCatalog;policy?:AiOpportunityPolicy}={}){
 const now=options.now??multiNow,symbols=options.symbols??multiSymbols,catalog=options.catalog??AI_DEFAULT_CONSUMER_CATALOG,frames=options.frames??['5m','15m'];
 const assets=symbols.map(s=>multiAsset(s,now,{triggers:frames,precision:options.precision}));
 const scopes=catalog.profiles.map(p=>({profileId:p.id,symbols:symbols.filter(s=>(s.endsWith('USDT')?'crypto':'forex')===p.market)})).filter(s=>s.symbols.length);
 const policy=options.policy??{...opportunityPolicy(now),frames,min_interval_seconds:3600,daily_generation_limit:24};
 const input=await buildAiOpportunityInput(assets.flatMap(a=>a.triggers),policy,now,{requested:symbols.length,failed:[],consumerCatalog:catalog,consumerProfileIds:scopes.map(s=>s.profileId),consumerScopes:scopes,multiTimeframe:assets.map(a=>a.context),ownerGuidance:{revision:1,active:null}});
 return {input,assets,policy};
}
