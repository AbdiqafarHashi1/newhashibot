import type { Bar, Channel, Direction } from './types.ts';
export type VipCandidate={id:string;symbol:string;channel:Channel;direction:Direction;lane:'native'|'legacy';score:number};
export type CandidateGate=(candidate:VipCandidate)=>boolean;
export type BatchArbitration<T>={collect:CandidateGate;defer:(commit:(gate:CandidateGate)=>Promise<T>)=>void};
export const canonicalVipSymbol=(symbol:string)=>symbol==='1000PEPEUSDT'?'PEPEUSDT':symbol;
const clamp=(x:number)=>Math.max(0,Math.min(1,x));
const mean=(v:readonly number[])=>v.reduce((a,b)=>a+b,0)/v.length;
/** Comparative setup quality, not a win probability or a performance grade.
 * Common inputs across venues: source-close placement, local trend agreement,
 * entry displacement in ATR units, and native stop geometry. A target-free
 * contract is not assigned an invented reward; unknown RR is neutral.
 */
export function vipCandidate(id:string,symbol:string,channel:Channel,direction:Direction,lane:VipCandidate['lane'],
 entry:number,stop:number,target:number|undefined|null,rows:readonly Bar[]):VipCandidate{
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
 return {id,symbol:canonicalVipSymbol(symbol),channel,direction,lane,score:Number.isFinite(score)?score:0};
}
/** Abstain on opposing qualified directions in the same scan. Rank the remaining
 * per-symbol winners by common geometry, using a stable ID only for exact ties.
 * Preserve the historical lane capacity limits (native 4 total, legacy 2/channel).
 */
export function selectVipCandidates(proposals:readonly VipCandidate[]):ReadonlySet<string>{
 const groups=new Map<string,VipCandidate[]>();
 for(const c of proposals){const k=c.channel+':'+canonicalVipSymbol(c.symbol);groups.set(k,[...(groups.get(k)??[]),c]);}
 const ranked=[...groups.values()].filter(g=>g.every(c=>c.direction===g[0].direction))
   .flat().sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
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
 legacy:(occupied:readonly string[],arbitration:BatchArbitration<L>)=>Promise<L>
){
 const proposals:VipCandidate[]=[];
 const collect:CandidateGate=c=>{proposals.push(c);return false;};
 let commitNative:((gate:CandidateGate)=>Promise<N>)|undefined;
 let commitLegacy:((gate:CandidateGate)=>Promise<L>)|undefined;
 const n=await native({collect,defer:fn=>{commitNative=fn;}});
 if(n.errors.includes('NATIVE_SIGNAL_STATE_OR_CONTROLS_UNAVAILABLE'))throw Error('NATIVE_SIGNAL_STATE_OR_CONTROLS_UNAVAILABLE');
 const l=await legacy(n.occupied,{collect,defer:fn=>{commitLegacy=fn;}});
 const winners=selectVipCandidates(proposals),gate:CandidateGate=c=>winners.has(c.id);
 const nativeResult=commitNative?await commitNative(gate):n;
 const legacyResult=commitLegacy?await commitLegacy(gate):l;
 return {native:nativeResult,legacy:legacyResult,proposed:proposals.length,selected:winners.size};
}
