import {aiObject,canonicalAiValue} from './ai-opportunity-contract.ts';
import {scannerObservation,type ScannerObservation} from './scanner-observation.ts';
import {consecutiveMarketBars} from './conditional-market.ts';
import type {Bar} from './vip-engine/types.ts';

/** Context frames are not executable plan frames. The contract still permits
 * only a source-approved 5m, 15m or 1h observation to authorize a new plan. */
export const AI_CONTEXT_FRAME_MS=Object.freeze({'5m':300_000,'15m':900_000,'1h':3_600_000,'4h':14_400_000} as const);
export const AI_CONTEXT_FRAMES=Object.freeze(['5m','15m','1h','4h'] as const);
export type AiContextFrame=keyof typeof AI_CONTEXT_FRAME_MS;
export const AI_CONTEXT_RAW_BARS=8;
/** Native short-horizon model view. The complete observation remains the
 * immutable stored source; its 32-bar facts and 50-bar means remain supplied. */
export const AI_NATIVE_TRIGGER_RAW_BARS=16;
export const AI_MAX_TRIGGER_OBSERVATIONS=48;
export const AI_MAX_STORED_INPUT_BYTES=393_216;

type ContextSource=Pick<ScannerObservation,'source'|'provider'|'identity'|'url'|'priceBasis'>;
export interface AiContextReference {frame:AiContextFrame;observationId:string;kind:'TRIGGER'}
export interface AiContextHistory {
 frame:AiContextFrame;observationId:string;kind:'CONTEXT';closedAt:number;
 /** Raw rows are the last eight completed candles. Range/change facts cover
  * the original 32-row window; mean50 uses the separately observed history. */
 factsWindowStart:number;historyStart:number;historyBars:number;bars:Bar[];facts:ScannerObservation['facts'];
}
export interface AiMultiTimeframeContext {
 symbol:string;sourceSymbol:string;channel:ScannerObservation['channel'];source:ContextSource;
 frames:(AiContextReference|AiContextHistory)[];
}
export interface AiContextAcquisition {observation:ScannerObservation|null;bars:readonly Bar[];error:string|null}

function coherentObservation(o:ScannerObservation,bars:readonly Bar[],now:number):boolean {
 const width=AI_CONTEXT_FRAME_MS[o.frame as AiContextFrame];
 if(!width||!Array.isArray(bars)||bars.length<50||bars.length>500||bars.some((b,i)=>b.at>now||b.at%width!==0
  ||i>0&&!consecutiveMarketBars(o.symbol,bars[i-1].at-width,b.at-width,width)))return false;
 const rebuilt=scannerObservation(o.sourceSymbol,o.channel,o.frame,bars,o,[],now);
 return rebuilt!==null&&rebuilt.id===o.id&&rebuilt.symbol===o.symbol
  &&canonicalAiValue(rebuilt.bars)===canonicalAiValue(o.bars)&&canonicalAiValue(rebuilt.facts)===canonicalAiValue(o.facts)
  &&typeof o.facts.mean50==='number'&&Number.isFinite(o.facts.mean50);
}

/** Build one context per asset, referencing rather than repeating its trigger
 * candle windows. Missing, mismatched or stale frames hold this asset only. */
export function buildAiMultiTimeframeContext(acquired:readonly AiContextAcquisition[],triggers:readonly ScannerObservation[],now:number):AiMultiTimeframeContext {
 if(acquired.length!==AI_CONTEXT_FRAMES.length||!triggers.length)throw Error('AI_MULTIFRAME_EVIDENCE_INCOMPLETE');
 const byFrame=new Map(acquired.map(x=>[x.observation?.frame,x]));
 const first=triggers[0];
 if(!first||new Set(triggers.map(o=>o.frame)).size!==triggers.length)throw Error('AI_MULTIFRAME_TRIGGER_INVALID');
 const source:ContextSource={source:first.source,provider:first.provider,identity:first.identity,url:first.url,priceBasis:first.priceBasis};
 const context:AiMultiTimeframeContext={symbol:first.symbol,sourceSymbol:first.sourceSymbol,channel:first.channel,source,frames:[]};
 for(const frame of AI_CONTEXT_FRAMES){
  const item=byFrame.get(frame),o=item?.observation;
  if(!item||item.error||!o||!coherentObservation(o,item.bars,now))throw Error('AI_MULTIFRAME_'+frame.toUpperCase()+'_EVIDENCE_UNAVAILABLE');
  if(o.symbol!==context.symbol||o.sourceSymbol!==context.sourceSymbol||o.channel!==context.channel
   ||canonicalAiValue({source:o.source,provider:o.provider,identity:o.identity,url:o.url,priceBasis:o.priceBasis})!==canonicalAiValue(source))throw Error('AI_MULTIFRAME_SOURCE_MISMATCH');
  const trigger=triggers.find(x=>x.frame===frame);
  if(trigger){
   if(canonicalAiValue(trigger)!==canonicalAiValue(o))throw Error('AI_MULTIFRAME_TRIGGER_MISMATCH');
   context.frames.push({frame,observationId:o.id,kind:'TRIGGER'});
  }else{
   const history=item.bars.slice(-60);
   context.frames.push({frame,observationId:o.id,kind:'CONTEXT',closedAt:o.closedAt,
    factsWindowStart:o.windowStart,historyStart:history[0].at,historyBars:history.length,
    bars:o.bars.slice(-AI_CONTEXT_RAW_BARS).map(({at,open,high,low,close,volume})=>({at,open,high,low,close,volume})),facts:structuredClone(o.facts)});
  }
 }
 validateAiMultiTimeframeContexts([context],triggers,now);
 return context;
}

export function contextObservation(contexts:readonly AiMultiTimeframeContext[],observations:readonly ScannerObservation[],id:string):ScannerObservation|undefined {
 const trigger=observations.find(o=>o.id===id);if(trigger)return trigger;
 for(const context of contexts){const f=context.frames.find(f=>f.observationId===id);
  if(f?.kind==='CONTEXT')return {id:f.observationId,symbol:context.symbol,sourceSymbol:context.sourceSymbol,channel:context.channel,
   frame:f.frame,...context.source,closedAt:f.closedAt,windowStart:f.factsWindowStart,bars:f.bars,strategyIds:[],facts:f.facts};
 }
 return undefined;
}

/** Validate the stored representation again before generation/response parsing.
 * Facts are derived before compaction; compact rows never round observed prices. */
export function validateAiMultiTimeframeContexts(value:unknown,observations:readonly ScannerObservation[],now:number):asserts value is AiMultiTimeframeContext[] {
 const symbols=new Set(observations.map(o=>o.channel+':'+o.symbol));
 if(!Number.isFinite(now)||!Array.isArray(value)||value.length!==symbols.size||value.length>16)throw Error('AI_MULTIFRAME_CONTEXT_INVALID');
 const seen=new Set<string>();
 for(const c of value){
  const key=c?.channel+':'+c?.symbol;
  if(!aiObject(c)||!symbols.has(key)||seen.has(key)||!aiObject(c.source)||!Array.isArray(c.frames)||c.frames.length!==4)throw Error('AI_MULTIFRAME_CONTEXT_INVALID');
  seen.add(key);
  const triggers=observations.filter(o=>o.symbol===c.symbol&&o.channel===c.channel);
  if(triggers.some(o=>o.sourceSymbol!==c.sourceSymbol||canonicalAiValue({source:o.source,provider:o.provider,identity:o.identity,url:o.url,priceBasis:o.priceBasis})!==canonicalAiValue(c.source)))throw Error('AI_MULTIFRAME_SOURCE_MISMATCH');
  for(const [i,frame]of AI_CONTEXT_FRAMES.entries()){
   const f=c.frames[i],width=AI_CONTEXT_FRAME_MS[frame];
   if(!aiObject(f)||f.frame!==frame||typeof f.observationId!=='string')throw Error('AI_MULTIFRAME_CONTEXT_INVALID');
   if(f.kind==='TRIGGER'){
    const o=triggers.find(o=>o.id===f.observationId&&o.frame===frame);
    if(!o||Object.keys(f).sort().join(',')!=='frame,kind,observationId')throw Error('AI_MULTIFRAME_TRIGGER_INVALID');
    continue;
   }
   if(f.kind!=='CONTEXT'||triggers.some(o=>o.frame===frame)||!Number.isSafeInteger(f.closedAt)||f.closedAt!==Math.floor(now/width)*width
    ||f.observationId!==`scanner:${c.source.source}:${c.sourceSymbol}:${frame}:${f.closedAt}`
    ||!Number.isInteger(f.historyBars)||f.historyBars<50||f.historyBars>60||!Number.isSafeInteger(f.historyStart)||!Number.isSafeInteger(f.factsWindowStart)
    ||f.historyStart>f.factsWindowStart||!Array.isArray(f.bars)||f.bars.length!==AI_CONTEXT_RAW_BARS||!aiObject(f.facts))throw Error('AI_MULTIFRAME_CONTEXT_INVALID');
   const bars=f.bars as Bar[];
   if(bars.at(-1)!.at!==f.closedAt||bars[0].at<f.factsWindowStart||bars.some((b,j)=>!b||Object.keys(b).sort().join(',')!=='at,close,high,low,open,volume'
    ||![b.at,b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite)||b.at%width!==0||b.at>now||b.low<=0||b.volume<0
    ||b.high<Math.max(b.open,b.close)||b.low>Math.min(b.open,b.close)||(j>0&&!consecutiveMarketBars(c.symbol,bars[j-1].at-width,b.at-width,width))))throw Error('AI_MULTIFRAME_CANDLES_INVALID');
   const facts=f.facts;
   if(['lastClose','previousClose','rangeHigh','rangeLow','mean20','mean50','atr14','windowChangePercent','gapCount'].some(k=>typeof facts[k]!=='number'||!Number.isFinite(facts[k]))
    ||facts.lastClose!==bars.at(-1)!.close||facts.previousClose!==bars.at(-2)!.close||facts.atr14<=0||facts.mean20<=0||facts.mean50<=0
    ||facts.rangeHigh<Math.max(...bars.map(b=>b.high))||facts.rangeLow>Math.min(...bars.map(b=>b.low))
    ||facts.volumeRatio!==null&&(typeof facts.volumeRatio!=='number'||!Number.isFinite(facts.volumeRatio)||facts.volumeRatio<0)
    ||!['UPWARD_ALIGNMENT','DOWNWARD_ALIGNMENT','MIXED_ALIGNMENT'].includes(facts.meanAlignment))throw Error('AI_MULTIFRAME_FACTS_INVALID');
  }
 }
}

export const AI_CANDLE_COLUMNS=Object.freeze(['at','open','high','low','close','volume'] as const);
export const AI_OFFSET_CANDLE_COLUMNS=Object.freeze(['closeOffsetFrames','open','high','low','close','volume'] as const);
export const AI_TICK_CANDLE_COLUMNS=Object.freeze(['closeOffsetFrames','openOffsetTicks','highOffsetTicks','lowOffsetTicks','closeTicks','volume'] as const);
export const AI_FACT_COLUMNS=Object.freeze(['lastClose','previousClose','rangeHigh','rangeLow','mean20','mean50','atr14','windowChangePercent','volumeRatio','gapCount','meanAlignment'] as const);
export type AiCandleTuple=[number,number,number,number,number,number];
export function compactAiCandles(bars:readonly Bar[]):AiCandleTuple[]{return bars.map(b=>[b.at,b.open,b.high,b.low,b.close,b.volume]);}
export function compactAiFrameCandles(bars:readonly Bar[],frame:AiContextFrame|'1d',closedAt:number):AiCandleTuple[]{
 const width=frame==='1d'?86_400_000:AI_CONTEXT_FRAME_MS[frame];
 return bars.map(b=>{const offset=(b.at-closedAt)/width;
  if(!Number.isSafeInteger(offset)||closedAt+offset*width!==b.at)throw Error('AI_MULTIFRAME_CANDLE_OFFSET_INVALID');
  return [offset,b.open,b.high,b.low,b.close,b.volume];
 });
}
export function compactAiFacts(facts:ScannerObservation['facts']){return AI_FACT_COLUMNS.map(k=>facts[k]);}
/** Repeated O/H/L price digits become tick offsets from each real close. Every
 * number must round-trip exactly, including low-priced coins and FX decimals.
 * A frame that cannot use safe integer ticks retains all absolute prices. */
export function compactAiPriceCandles(bars:readonly Bar[],frame:AiContextFrame|'1d',closedAt:number):{priceScale?:number;bars:AiCandleTuple[]}{
 const absolute=compactAiFrameCandles(bars,frame,closedAt),prices=bars.flatMap(b=>[b.open,b.high,b.low,b.close]);
 const places=Math.max(...prices.map(p=>{const [significand,exp='0']=String(p).toLowerCase().split('e');return Math.max(0,(significand.split('.')[1]?.length??0)-Number(exp));}));
 if(places>15)return {bars:absolute};
 const scale=10**places,toTicks=(n:number)=>Math.round(n*scale);
 if(prices.some(p=>!Number.isSafeInteger(toTicks(p))||toTicks(p)/scale!==p))return {bars:absolute};
 return {priceScale:scale,bars:absolute.map(([offset,open,high,low,close,volume])=>{
  const c=toTicks(close);return [offset,toTicks(open)-c,toTicks(high)-c,toTicks(low)-c,c,volume];
 })};
}
