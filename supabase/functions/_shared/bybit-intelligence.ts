import {bybitMarketReader,bybitSymbol,nativeMarket,BYBIT_SOURCE,BYBIT_IDENTITY,BYBIT_BASIS,BYBIT_AI_MAX_SYMBOLS_PER_PASS} from './bybit-opportunity-market.ts';
import {CandleWindows,PublicMarketQueue,type Windows,type MarketReceipt} from './opportunity-transport.ts';
import {parseAiOpportunitySourceUse} from './ai-source-use.ts';
import type {AiRosterRow} from './ai-opportunity-feed.ts';
import type {IntelligenceOutput} from './intelligence-engine.ts';

type Market='crypto'|'forex';
type Context={windows?:Windows;health?:{BYBIT?:Partial<MarketReceipt>}};
export type BybitIntelligenceSource={rows:AiRosterRow[];context:Context;holdReason:string|null};
const data=async(query:any,reason:string)=>{const r=await query;if(r.error)throw Error(reason);return r.data;};
const commercial=(value:unknown)=>value!==undefined&&parseAiOpportunitySourceUse(value).kind==='COMMERCIAL';

/** Resolve publication authority before either a cached report or a paid call.
 * Only an explicitly selected legacy source may reach the old reader. */
export async function selectBybitIntelligenceSource(db:any,market:Market):Promise<BybitIntelligenceSource|null>{
 let rows:AiRosterRow[]=[];
 try{
  const program=await data(db.from('ai_opportunity_program').select('bybit_first,enabled_markets,source_use').eq('id',1).maybeSingle(),'INTELLIGENCE_SOURCE_CONFIGURATION_UNAVAILABLE');
  if(!program||typeof program.bybit_first!=='boolean')throw Error('INTELLIGENCE_SOURCE_CONFIGURATION_UNAVAILABLE');
  if(!program.bybit_first)return null;
  if(!commercial(program.source_use))throw Error('INTELLIGENCE_COMMERCIAL_SOURCE_REQUIRED');
  if(!Array.isArray(program.enabled_markets)||!program.enabled_markets.includes(market))throw Error('INTELLIGENCE_MARKET_NOT_ENABLED');
  const roster=await data(db.from('ai_opportunity_roster').select('market,symbol,source_symbol,enabled,position')
   .eq('market',market).eq('enabled',true).order('position').limit(BYBIT_AI_MAX_SYMBOLS_PER_PASS+1),'INTELLIGENCE_ROSTER_UNAVAILABLE');
  if(!Array.isArray(roster)||!roster.length||roster.length>BYBIT_AI_MAX_SYMBOLS_PER_PASS||roster.some(r=>r.market!==market||r.enabled!==true||
   typeof r.symbol!=='string'||r.source_symbol!==bybitSymbol(r.symbol)||nativeMarket(r.source_symbol)!==market||!Number.isInteger(r.position))||
   new Set(roster.map(r=>r.source_symbol)).size!==roster.length)throw Error('INTELLIGENCE_ROSTER_INVALID');
  rows=roster;
  const context=await data(db.rpc('ai_market_context',{p_symbols:rows.map(r=>r.source_symbol)}),'INTELLIGENCE_MARKET_CONTEXT_UNAVAILABLE');
  if(!context||!commercial(context.sourceUse))throw Error('INTELLIGENCE_COMMERCIAL_SOURCE_REQUIRED');
  if(context.rights?.BYBIT!==true)throw Error('INTELLIGENCE_BYBIT_PERMISSION_REQUIRED');
  return {rows,context,holdReason:null};
 }catch(error){
  const code=error instanceof Error?error.message:'';
  return {rows,context:{},holdReason:/^INTELLIGENCE_[A-Z0-9_]+$/.test(code)?code:'INTELLIGENCE_SOURCE_CONFIGURATION_UNAVAILABLE'};
 }
}

/** Old venue/private records cannot become launch publications by cache reuse. */
export function bybitIntelligenceCacheEligible(output:IntelligenceOutput,source:BybitIntelligenceSource):boolean{
 try{
  if(source.holdReason||output.metadata.signal_feed!==BYBIT_IDENTITY||output.metadata.price_basis!==BYBIT_BASIS||!commercial(output.metadata.source_use))return false;
  if(!output.symbols.length||output.symbols.some(symbol=>!source.rows.some(r=>r.symbol===symbol)))return false;
  const evidence=output.metadata.analysis_input_evidence;
  return Array.isArray(evidence)&&evidence.some(e=>e.kind==='CLOSED_CANDLES')&&evidence.every(e=>
   e.kind==='CLOSED_CANDLES'?e.source===BYBIT_SOURCE&&source.rows.some(r=>r.symbol===e.symbol)&&e.facts.priceBasis===BYBIT_BASIS:
   ['NEWS_HEADLINE','ARTICLE_EXCERPT','PROVIDER_EXCERPT','WEB_RESEARCH','CALENDAR','COVERAGE'].includes(e.kind));
 }catch{return false;}
}

/** Reuse exact current native windows; acquire only a missing/rolled 1h window.
 * No ticker/account/alternate-venue feed and no historical plan interpretation. */
export async function acquireBybitIntelligence(db:any,source:BybitIntelligenceSource,clock:()=>number,fetcher:typeof fetch){
 const windows=new CandleWindows(source.context.windows??{}),queue=new PublicMarketQueue('BYBIT',fetcher,clock,source.context.health?.BYBIT);
 const reader=bybitMarketReader(fetcher,clock,queue,windows);
 const loaded=source.holdReason?[]:await Promise.all(source.rows.map(async row=>({row,result:await reader.load(row,'1h')})));
 let holdReason=source.holdReason;
 const failed=queue.receipt.failures>(source.context.health?.BYBIT?.failures??0);
 if(Object.keys(windows.changed).length||failed){
  // Editorial reads never declare scanner coverage healthy. A new provider
  // failure still needs a shared receipt even when no candle window completed;
  // the database preserves any longer active concurrent cooldown atomically.
  try{await data(db.rpc('save_ai_market_context',{p_windows:windows.changed,
   p_health:failed?{BYBIT:{...queue.receipt,status:'DEGRADED'}}:{}}),'INTELLIGENCE_MARKET_RECEIPT_UNAVAILABLE');}
  catch{holdReason='INTELLIGENCE_MARKET_RECEIPT_UNAVAILABLE';}
 }
 const candles=loaded.flatMap(({row,result})=>result.error||holdReason?[]:result.feed.bars.slice(-48).map(bar=>({
  symbol:row.symbol,timeframe:'1h',open_time:new Date(bar.at-3_600_000).toISOString(),
  open:bar.open,high:bar.high,low:bar.low,close:bar.close,volume:bar.volume,source:BYBIT_SOURCE,
 })));
 return {candles,holdReason,failures:loaded.flatMap(({row,result})=>result.error?[{symbol:row.symbol,reason:result.error}]:[]),
  acquisition:{venue:'BYBIT',timeframe:'1h',calls:queue.receipt.calls,weight:queue.receipt.weight,
   changedWindows:Object.keys(windows.changed).length,
   cacheWindows:loaded.filter(({row,result})=>!result.error&&!Object.hasOwn(windows.changed,'BYBIT:'+row.source_symbol+':1h')).length}};
}
