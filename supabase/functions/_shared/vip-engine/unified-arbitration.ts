import type { Bar, Channel, Direction, Timeframe } from './types.ts';
import type { ScannerObservation } from '../scanner-observation.ts';
import {signalProfileReceipt,signalProfileReasons,type SignalConsumerProfileReceipt} from '../signal-consumer-profile.ts';
import type {AiConsumerCatalog} from '../ai-consumer-profiles.ts';
import {canonicalAiValue} from '../ai-opportunity-contract.ts';
export type CandidateContext={strategyId:string;frame:Timeframe;source:'BINANCE_SPOT_KLINES'|'BINANCE_USDM_KLINES'|'SIGNAL_FOREX_READER';
 regime:string;entryExpiresAt:number;management:string;sourceSymbol:string;entry:number;stop:number;target:number|null;
 atr:number|null;fastMean:number|null;slowMean:number|null;trendAgreement:number;closePlacement:number;entryFit:number;stopFit:number;
 bars:Bar[];consumerProfile:SignalConsumerProfileReceipt|null};
export type CandidateMetadata=Pick<CandidateContext,'strategyId'|'frame'|'source'|'regime'|'entryExpiresAt'|'management'>&{maximumHoldingSeconds:number|null};
export type VipCandidate={id:string;symbol:string;channel:Channel;direction:Direction;lane:'native'|'legacy';score:number;context?:CandidateContext};
export type CandidateGate=(candidate:VipCandidate)=>boolean;
export type BatchArbitration<T>={collect:CandidateGate;defer:(commit:(gate:CandidateGate)=>Promise<T>)=>void;observe?:(observation:ScannerObservation)=>void;reviewRequired?:boolean;consumerCatalog:AiConsumerCatalog|null};
export const canonicalVipSymbol=(symbol:string)=>symbol==='1000PEPEUSDT'?'PEPEUSDT':symbol;
const clamp=(x:number)=>Math.max(0,Math.min(1,x));
const mean=(v:readonly number[])=>v.reduce((a,b)=>a+b,0)/v.length;
/** Comparative setup quality, not a win probability or a performance grade.
 * Common inputs across venues: source-close placement, local trend agreement,
 * entry displacement in ATR units, and native stop geometry. A target-free
 * contract is not assigned an invented reward; unknown RR is neutral.
 */
export function vipCandidate(id:string,symbol:string,channel:Channel,direction:Direction,lane:VipCandidate['lane'],
 entry:number,stop:number,target:number|undefined|null,rows:readonly Bar[],metadata?:CandidateMetadata,catalog?:AiConsumerCatalog|null):VipCandidate{
 const s=direction==='LONG'?1:-1,b=rows.at(-1),risk=s*(entry-stop);
 const recent=rows.slice(-21);
 const tr=recent.slice(1).map((x,i)=>Math.max(x.high-x.low,Math.abs(x.high-recent[i].close),Math.abs(x.low-recent[i].close)));
 const atr=tr.length>=14?mean(tr):NaN;
 const fast=rows.length>=20?mean(rows.slice(-20).map(x=>x.close)):NaN;
 const slow=rows.length>=50?mean(rows.slice(-50).map(x=>x.close)):NaN;
 const trend=Number.isFinite(fast)&&Number.isFinite(slow)?(s*(fast-slow)>0?1:0):.5;
 const close=b&&b.high>b.low?clamp(s===1?(b.close-b.low)/(b.high-b.low):(b.high-b.close)/(b.high-b.low)):.5;
 const entryFit=b&&atr>0?1-clamp(Math.abs(entry-b.close)/(2*atr)):.5;
 const stopFit=atr>0&&risk>0?1-clamp(Math.abs(Math.log2(risk/atr/1.5))/5):.5;
 const rr=target!=null&&risk>0?clamp(s*(target-entry)/risk/3):.5;
 const score=20*trend+20*close+20*entryFit+20*stopFit+20*rr;
 return {id,symbol:canonicalVipSymbol(symbol),channel,direction,lane,score:Number.isFinite(score)?score:0,
  ...(metadata?{context:{strategyId:metadata.strategyId,frame:metadata.frame,source:metadata.source,regime:metadata.regime,
   entryExpiresAt:metadata.entryExpiresAt,management:metadata.management,consumerProfile:signalProfileReceipt(channel,metadata,catalog),
   sourceSymbol:symbol,entry,stop,target:target??null,atr:Number.isFinite(atr)?atr:null,
   fastMean:Number.isFinite(fast)?fast:null,slowMean:Number.isFinite(slow)?slow:null,
   trendAgreement:trend,closePlacement:close,entryFit,stopFit,
   // These are the actual frozen, completed strategy bars; no additional quote or synthetic candle.
   bars:rows.slice(-6).map(({at,open,high,low,close,volume})=>({at,open,high,low,close,volume}))}}:{})};
}
/** Abstain on opposing qualified directions in the same scan. Rank the remaining
 * per-symbol winners by common geometry, using a stable ID only for exact ties.
 * Preserve the historical lane capacity limits (native 4 total, legacy 2/channel).
 */
export function rankVipCandidates(proposals:readonly VipCandidate[]){
 const groups=new Map<string,VipCandidate[]>();
 for(const c of proposals){const k=c.channel+':'+canonicalVipSymbol(c.symbol);groups.set(k,[...(groups.get(k)??[]),c]);}
 const conflictGroups=[...groups.values()].filter(g=>g.some(c=>c.direction!==g[0].direction));
 const conflictIds=new Set(conflictGroups.flatMap(g=>g.map(c=>c.id)));
 const ranked=proposals.filter(c=>!conflictIds.has(c.id)).sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
 return {ranked,conflictGroups,conflictIds};
}
/** An optional order can only permute the already eligible, non-conflicting set. */
export function selectVipCandidates(proposals:readonly VipCandidate[],order?:readonly string[]):ReadonlySet<string>{
 const {ranked:baseline}=rankVipCandidates(proposals);
 const valid=order&&order.length===baseline.length&&new Set(order).size===order.length&&order.every(id=>baseline.some(c=>c.id===id));
 const ranked=valid?order.map(id=>baseline.find(c=>c.id===id)!):baseline;
 const chosen=new Set<string>(),occupied=new Set<string>();let native=0;const legacy:Record<Channel,number>={vip_crypto:0,vip_forex_gold:0};
 for(const c of ranked){
   const symbolKey=c.channel+':'+canonicalVipSymbol(c.symbol);
   if(occupied.has(symbolKey))continue;
   if(c.lane==='native'){if(native>=4)continue;native++;}
   else {if(legacy[c.channel]>=2)continue;legacy[c.channel]++;}
   chosen.add(c.id);occupied.add(symbolKey);
 }
 return chosen;
}

/** Collect from both lanes under the existing scanner lease, then commit only the shared winners.
 * A failed native commit prevents the legacy commit; an already committed native winner is
 * protected by persisted occupancy on retry. No broker orders or external sends occur here.
 */
export async function coordinateVipBatches<N extends {occupied:readonly string[];errors:readonly string[]},L>(
 native:(arbitration:BatchArbitration<N>)=>Promise<N>,
 legacy:(occupied:readonly string[],arbitration:BatchArbitration<L>)=>Promise<L>,
 options:{review?:(proposals:readonly VipCandidate[])=>Promise<{order?:readonly string[];approvedIds?:readonly string[];receipt:Record<string,unknown>}>;requireReview?:boolean;
  discover?:()=>Promise<Record<string,unknown>>;occupied?:()=>Promise<ReadonlySet<string>>;catalog?:AiConsumerCatalog|null;loadCurrentCatalog?:()=>Promise<AiConsumerCatalog>;
  scout?:(observations:readonly ScannerObservation[],qualifiedCandidates:readonly VipCandidate[])=>Promise<Record<string,unknown>>}={}
){
 const proposals:VipCandidate[]=[];
 const collect:CandidateGate=c=>{proposals.push(c);return false;};
 const observations=new Map<string,ScannerObservation>();
 const observe=options.scout?(o:ScannerObservation)=>{if(observations.size<256||observations.has(o.id))observations.set(o.id,structuredClone(o));}:undefined;
 let commitNative:((gate:CandidateGate)=>Promise<N>)|undefined;
 let commitLegacy:((gate:CandidateGate)=>Promise<L>)|undefined;
 const consumerCatalog=options.catalog??null;
 const n=await native({collect,observe,consumerCatalog,reviewRequired:options.requireReview,defer:fn=>{commitNative=fn;}});
 if(n.errors.includes('NATIVE_SIGNAL_STATE_OR_CONTROLS_UNAVAILABLE'))throw Error('NATIVE_SIGNAL_STATE_OR_CONTROLS_UNAVAILABLE');
 const l=await legacy(n.occupied,{collect,observe,consumerCatalog,reviewRequired:options.requireReview,defer:fn=>{commitLegacy=fn;}});
 const fingerprints=new Map(proposals.map(c=>[c.id,JSON.stringify(c)]));
 let review:{order?:readonly string[];approvedIds?:readonly string[];receipt:Record<string,unknown>}|undefined,discovery:Record<string,unknown>|undefined;
 await Promise.all([
  (async()=>{if(options.review)try{review=await options.review(structuredClone(proposals));}catch{review={receipt:{status:options.requireReview?'HELD':'FALLBACK',reason:'SCANNER_AI_REVIEW_UNAVAILABLE',applied:false}};}})(),
  (async()=>{if(options.discover)try{discovery=await options.discover();}catch{discovery={status:'HELD',reason:'AI_OPPORTUNITY_RUNTIME_UNAVAILABLE'};}})()
 ]);
 let occupied:ReadonlySet<string>=new Set();if(options.occupied)try{occupied=await options.occupied();}catch{occupied=new Set(proposals.map(c=>(c.channel==='vip_crypto'?'crypto':'forex')+':'+c.symbol));}
 // Preserve conflicts over the complete proposal set before removing an unfit
 // profile. An unsuitable opposing setup must not authorize its counterpart.
 const baseline=rankVipCandidates(proposals).ranked;
 let currentCatalog=consumerCatalog;
 if(options.loadCurrentCatalog)try{currentCatalog=await options.loadCurrentCatalog();}catch{currentCatalog=null;}
 const catalogCurrent=!!consumerCatalog&&!!currentCatalog&&canonicalAiValue(consumerCatalog)===canonicalAiValue(currentCatalog);
 const approved=review?.approvedIds;
 const validApproval=approved!==undefined&&new Set(approved).size===approved.length&&approved.every(id=>baseline.some(c=>c.id===id));
 const eligible=(!catalogCurrent||options.requireReview&&!validApproval||approved!==undefined&&!validApproval)?[]:baseline.filter(c=>signalProfileReasons(c,currentCatalog).length===0&&(!approved||approved.includes(c.id))&&!occupied.has((c.channel==='vip_crypto'?'crypto':'forex')+':'+c.symbol));
 const allowedIds=new Set(eligible.map(c=>c.id)),order=review?.order?.filter(id=>allowedIds.has(id));
 const winners=selectVipCandidates(eligible,order);
 // Even a returned ID cannot authorize changed terms or a new proposal at commit time.
 const gate:CandidateGate=c=>winners.has(c.id)&&fingerprints.get(c.id)===JSON.stringify(c);
 const nativeResult=commitNative?await commitNative(gate):n;
 const legacyResult=commitLegacy?await commitLegacy(gate):l;
 // Discovery commentary cannot hold up, veto, or mutate deterministic commits. It also
 // runs when no strategy qualified a candidate; only acquired observations are provided.
 let scout:Record<string,unknown>|undefined;
 if(options.scout)try{scout=await options.scout([...observations.values()],structuredClone(proposals));}
 catch{scout={status:'HELD',reason:'OPPORTUNITY_SCOUT_UNAVAILABLE',createsSignals:false};}
 return {native:nativeResult,legacy:legacyResult,proposed:proposals.length,selected:winners.size,review:review?.receipt,scout,discovery};
}
