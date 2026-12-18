import {bybitMarketReader,bybitSymbol,nativeMarket} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import {PublicMarketQueue} from '../../supabase/functions/_shared/opportunity-transport.ts';
import {AI_CONTEXT_FRAMES,buildAiMultiTimeframeContext} from '../../supabase/functions/_shared/ai-opportunity-multiframe.ts';
import {buildAiOpportunityInput,type AiOpportunityPolicy} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {AI_DEFAULT_CONSUMER_CATALOG} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
import {SOURCE_AT,opportunityPolicy} from './aiOpportunity.fixtures.ts';
import {instrument,ticker} from './bybitMarket.fixtures.ts';

export const launchSymbols=['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','AVAXUSDT','LINKUSDT','DOTUSDT','XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT'];
/** Decimal fixtures exercise the real native reader and rate queue. They are
 * reproducible test data, never market history, quotes or performance evidence. */
export async function launchCoverageInput(symbols=launchSymbols,frames:AiOpportunityPolicy['frames']=['5m','15m','1h']){
 let at=SOURCE_AT+10_000;const clock=()=>at;
 const prices:Record<string,[number,number]>={BTCUSDT:[97563.12,2],ETHUSDT:[3425.1234,4],BNBUSDT:[687.1567,4],SOLUSDT:[224.123456,6],XRPUSDT:[2.32156789,8],DOGEUSDT:[.32645678,8],ADAUSDT:[.96123456,8],AVAXUSDT:[42.123456,6],LINKUSDT:[24.123456,6],DOTUSDT:[5.12345678,8],XAUUSDT:[2715.123,3],EURUSDUSDT:[1.05673,5],GBPUSDUSDT:[1.26783,5],USDJPYUSDT:[153.124,3]};
 const fetcher:typeof fetch=async url=>{
  const u=new URL(String(url)),symbol=u.searchParams.get('symbol')!,interval=u.searchParams.get('interval');
  const width=interval==='D'?86400000:Number(interval)*60000,[base,precision]=prices[symbol]??[100,2],round=(n:number)=>String(Number(n.toFixed(precision)));
  const list=interval?Array.from({length:Number(u.searchParams.get('limit'))},(_,i)=>{
   const close=base*(1+(30-i)/10000);
   return [String((Math.floor(at/width)-i)*width),round(close*.9998),round(close*1.0007),round(close*.9993),round(close),String(Number((1234567.12345678+i*13.7654321).toFixed(8))),'500000000'];
  }):[u.pathname.endsWith('tickers')?{...ticker(symbol,at),bid1Price:String(base),ask1Price:round(base*1.0001),markPrice:String(base)}:instrument(symbol)];
  return Response.json({retCode:0,time:at,result:{category:'linear',symbol,list}});
 };
 const queue=new PublicMarketQueue('BYBIT',fetcher,clock,undefined,async ms=>{at+=ms;});
 const reader=bybitMarketReader(fetcher,clock,queue);
 const assets=await Promise.all(symbols.map(async symbol=>{
  const native=bybitSymbol(symbol),market=nativeMarket(native)!;
  const acquired=await Promise.all(AI_CONTEXT_FRAMES.map(async frame=>{
   const r=await reader.load({symbol,market,source_symbol:native,enabled:true,position:0},frame);
   return {...r,bars:r.feed.bars};
  }));
  const triggers=acquired.flatMap(x=>x.observation&&frames.includes(x.observation.frame as AiOpportunityPolicy['frames'][number])?[x.observation]:[]);
  return {triggers,context:buildAiMultiTimeframeContext(acquired,triggers,clock()),bybit:await reader.context(native)};
 }));
 const scopes=AI_DEFAULT_CONSUMER_CATALOG.profiles.map(p=>({profileId:p.id,symbols:symbols.filter(s=>nativeMarket(s)===p.market)})).filter(s=>s.symbols.length);
 const policy:AiOpportunityPolicy={...opportunityPolicy(clock()),bybit_first:true,swing_enabled:false,max_symbols_per_pass:14,frames};
 const input=await buildAiOpportunityInput(assets.flatMap(x=>x.triggers),policy,clock(),{requested:symbols.length,failed:[],consumerCatalog:AI_DEFAULT_CONSUMER_CATALOG,consumerProfileIds:scopes.map(s=>s.profileId),consumerScopes:scopes,ownerGuidance:{revision:1,active:null},multiTimeframe:assets.map(x=>x.context),bybit:assets.map(x=>x.bybit)});
 return {input,policy,at:clock(),assets,queue,fetcher};
}
