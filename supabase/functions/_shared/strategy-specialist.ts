import type {StrategyContextInput,StrategyContextObservation} from './strategy-gpt-context.ts';
import {compactReview} from './strategy-track-review.ts';
import {LAB_METHODS} from './strategy-lab.ts';
import type {PaperIdea} from './strategy-prospects.ts';

const tracks=['SCALP','INTRADAY','SWING'] as const;
const frames={SCALP:'5m',INTRADAY:'15m',SWING:'1h'};
const ideas=['BREAKOUT','PULLBACK','RECLAIM'].flatMap(f=>[f+'_BUY',f+'_SELL']);
const methods=new Set<string>([...LAB_METHODS,...ideas,'BREAKOUT_RETEST','TREND_PULLBACK','FAILED_BREAKOUT']);
const regimes=['UNKNOWN','TREND_UP','TREND_DOWN','RANGE','DISORDERLY','UPTREND','DOWNTREND'];
const groups=['APPROVED','HOLD','LOCAL','PAPER_RULE','PAPER_GPT'];
export type Comparisons=[string,string,string,string,string,string,number,number,number,number][];
// No prose, free-form prompts, permission or private account data in the brief.
export function validComparisons(rows:unknown,charts:StrategyContextObservation[]):rows is Comparisons{
 return Array.isArray(rows)&&rows.length<=32&&Array.isArray(charts)&&rows.every(r=>{
  if(!Array.isArray(r)||r.length!==10)return false;
  const [symbol,frame,side,method,regime,group,n,w,l,mean]=r;
  return charts.some(o=>o?.sourceSymbol===symbol&&o.frame===frame)&&
   ['buy','sell'].includes(side)&&methods.has(method)&&regimes.includes(regime)&&groups.includes(group)&&
   [n,w,l].every(x=>Number.isSafeInteger(x)&&x>=0)&&n>0&&w+l<=n&&Number.isFinite(mean);
 });
}
export function comparisonRows(rows:unknown,charts:StrategyContextObservation[]):Comparisons{
 if(!Array.isArray(rows))return [];
 // Validate before trimming. Rotate across markets and horizons; never sort
 // by profit or mix paper outcomes into approved / held counts.
 const selected:Comparisons=[],seen=new Set<string>(),pools=new Map<string,Map<string,Comparisons>>();
 for(const row of rows.slice(0,256)){
  if(!validComparisons([row],charts))continue;
  const key=JSON.stringify(row.slice(0,6));
  if(seen.has(key))continue;
  seen.add(key);
  const asset=row[0]==='XAUUSDT'?'gold':charts.some(o=>o.sourceSymbol===row[0]&&o.channel==='vip_forex_gold')?'forex':'crypto';
  const group=asset+'/'+row[1],symbols=pools.get(group)??new Map<string,Comparisons>();
  const queue=symbols.get(row[0])??[];
  queue.push(row);symbols.set(row[0],queue);pools.set(group,symbols);
 }
 const queues=[...pools.values()].map(symbols=>{
  const ordered:Comparisons=[];
  while(symbols.size)for(const [symbol,items] of symbols){
   ordered.push(items.shift()!);if(!items.length)symbols.delete(symbol);
  }
  return ordered;
 });
 while(selected.length<32&&queues.some(q=>q.length)){
  for(const q of queues)if(q.length&&selected.length<32)selected.push(q.shift()!);
 }
 return selected;
}
function index(input:StrategyContextInput){
 const assets:StrategyContextObservation[]=[];
 const indices=input.observations.map(o=>{
  const n=assets.findIndex(a=>a.identity===o.identity&&a.symbol===o.symbol&&a.sourceSymbol===o.sourceSymbol&&a.channel===o.channel);
  return n<0?assets.push(o)-1:n;
 });
 return {assets,indices};
}
// Numeric references reduce repetition on the wire only. Receipts are always
// validated against the original, full, hash-bound symbol and observation IDs.
export function specialistRequest(input:StrategyContextInput){
 const {observations,setupPolicy,...rest}=compactReview(input);
 const {assets,indices}=index(input);
 function mapChart<T extends {observationId:string}>({observationId,...row}:T){
  return {...row,chart:input.observations.findIndex(o=>o.id===observationId)};
 }
 return {...rest,assets:assets.map(({symbol,sourceSymbol,channel,source,provider,priceBasis},asset)=>
  ({asset,symbol,sourceSymbol,channel,source,provider,priceBasis})),
  observations:observations.map(({frame,closedAt,facts,bars},chart)=>({asset:indices[chart],chart,frame,closedAt,facts,bars})),
  setupPolicy:{...setupPolicy,previous:setupPolicy.previous!.map(mapChart),current:setupPolicy.current.map(mapChart)}};
}
export const researchFields={type:'object',additionalProperties:false,required:[...tracks],
 properties:Object.fromEntries(tracks.map(t=>[t,{type:'string',enum:['NONE',...ideas]}]))};
export function resolveReferences(input:StrategyContextInput,wire:unknown){
 const {assets,indices}=index(input),paper:PaperIdea[]=[];
 if(!Array.isArray(wire)||wire.length>40)throw Error('STRATEGY_CONTEXT_OUTPUT_INVALID');
 const rows=wire.map(row=>{
  if(!row||typeof row!=='object')throw Error('STRATEGY_CONTEXT_REVIEW_INVALID');
  const {asset,evidenceIds,ideas:proposals,...review}=row;
  const o=assets[asset];
  if(!Number.isInteger(asset)||!o||o.symbol!==review.symbol||'sourceIdentity' in review||!Array.isArray(evidenceIds))
   throw Error('STRATEGY_CONTEXT_EVIDENCE_REFERENCE_INVALID');
  const ids=evidenceIds.map((i:number)=>{
   if(!Number.isInteger(i)||indices[i]!==asset)throw Error('STRATEGY_CONTEXT_EVIDENCE_REFERENCE_INVALID');
   return input.observations[i].id;
  });
  for(const track of tracks){
   const idea=proposals?.[track];
   if(input.enabledTracks.includes(track)&&ideas.includes(idea)&&evidenceIds.some((i:number)=>input.observations[i].frame===frames[track]))
    paper.push({symbol:o.sourceSymbol,track,idea});
  }
  return {...review,sourceIdentity:o.identity,evidenceIds:ids};
 });
 return {rows,paper};
}
export const SPECIALISTS=`
Evaluate each quoted FX or gold setup on its own chart, side, costs and horizon. Identify the confirming level or the reason to hold. When the 5m range is too small for costs, still assess independent 15m and 1h structure. Check the four-bar move and recovery on 15m and only completed 4h blocks on 1h. Never infer permission from another track, market, or paper idea.
Use chart numbers as evidenceIds, echo the asset number and exact symbol. Structure follows chart order. Reassess trend, range and disorder independently at each horizon. For FX and gold consider London/NY liquidity and recent ranges separately, without inferring spreads, sessions or news from crypto. Compare a continuation against a reversal at the same level.
lab rows are [sourceSymbol,frame,side,method,regime,group,n,wins,losses,meanNetR]. Compare similar wins AND losses in the same instrument, horizon, side and regime. Distinguish APPROVED and held (HOLD or LOCAL) observations from hypothetical PAPER_RULE and PAPER_GPT. Never infer a cause, requirement or guaranteed return from selection-biased samples. Give a concise reason grounded in today's strongest evidence or conflict.
Separately, ideas are paper only for all markets. For each horizon, nominate a directional thesis on the current close even if the scanner found none, or NONE. BREAKOUT projects one prior range beyond its edge, PULLBACK aims at the prior trend extreme, RECLAIM at the mean. Cite the corresponding chart, avoid duplication and use NONE for missing/disabled frames. Never add permissions for ideas. The separate legacy study remains crypto only.`;
