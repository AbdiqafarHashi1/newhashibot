import {AI_FRAME_MS,type AiOpportunityFrame} from './ai-opportunity-contract.ts';
import type {AiOpportunityPolicy} from './ai-opportunity-generation.ts';
import type {AiRosterRow,AiFeedResult} from './ai-opportunity-feed.ts';
import type {ReviewEvidence} from './scanner-ai-review.ts';

/** Product focus, not a claim about current market-cap rankings. Rotating slots
 * are drawn from the owner-approved crypto roster and require observed liquidity. */
export const AI_CORE_CRYPTO_SYMBOLS=Object.freeze(['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT']);
export const AI_FOCUSED_FOREX_SYMBOLS=Object.freeze(['XAUUSD','EURUSD','GBPUSD','USDJPY','AUDUSD','USDCAD']);
export const AI_TREND_SLOTS=5;
export const AI_TREND_MINIMUM_QUOTE_VOLUME=10_000_000;
export interface AiObservedRosterRow {row:AiRosterRow;frame:AiOpportunityFrame;result:AiFeedResult}
export interface AiTrendLeader {row:AiObservedRosterRow;direction:'buy'|'sell';quoteVolume24h:number;efficiency:number;score:number}

/** A screening heuristic selects which candles deserve model attention. It is
 * neither a strategy approval nor a forecast; GPT must independently assess it. */
export function aiTrendLeader(item:AiObservedRosterRow):AiTrendLeader|null {
 const o=item.result.observation,q=item.result.screening?.quoteVolume24h;
 if(item.row.market!=='crypto'||AI_CORE_CRYPTO_SYMBOLS.includes(item.row.symbol)||!o||typeof q!=='number'||!Number.isFinite(q)||q<AI_TREND_MINIMUM_QUOTE_VOLUME||o.facts.mean50===null||o.facts.gapCount!==0)return null;
 const f=o.facts,direction=f.meanAlignment==='UPWARD_ALIGNMENT'&&f.lastClose>f.mean20&&f.mean20>f.mean50!?'buy':f.meanAlignment==='DOWNWARD_ALIGNMENT'&&f.lastClose<f.mean20&&f.mean20<f.mean50!?'sell':null;
 if(!direction)return null;
 const closes=o.bars.slice(-16).map(b=>b.close),travel=closes.slice(1).reduce((sum,x,i)=>sum+Math.abs(x-closes[i]),0);
 const efficiency=travel>0?Math.min(1,Math.abs(closes.at(-1)!-closes[0])/travel):0;
 const separation=Math.min(2,Math.abs(f.mean20-f.mean50!)/f.atr14)/2;
 const liquidity=Math.min(1,Math.log10(q)/12);
 return {row:item,direction,quoteVolume24h:q,efficiency,score:0.7*efficiency+0.2*separation+0.1*liquidity};
}

export function focusedAiUniverse(loaded:readonly AiObservedRosterRow[],program:AiOpportunityPolicy,now:number){
 const leaders=loaded.map(aiTrendLeader).filter((x):x is AiTrendLeader=>!!x).sort((a,b)=>b.score-a.score||b.quoteVolume24h-a.quoteVolume24h||a.row.row.symbol.localeCompare(b.row.row.symbol)).slice(0,AI_TREND_SLOTS);
 const bySymbol=(symbols:readonly string[],market:string)=>symbols.flatMap(symbol=>loaded.filter(x=>x.row.market===market&&x.row.symbol===symbol&&x.result.observation));
 const crypto=[...bySymbol(AI_CORE_CRYPTO_SYMBOLS,'crypto'),...leaders.map(x=>x.row)],forex=bySymbol(AI_FOCUSED_FOREX_SYMBOLS,'forex');
 // Interleave markets when an owner deliberately lowers the batch ceiling.
 const focus:AiObservedRosterRow[]=[];for(let i=0;i<Math.max(crypto.length,forex.length);i++){if(crypto[i])focus.push(crypto[i]);if(forex[i])focus.push(forex[i]);}
 const count=Math.min(program.max_symbols_per_pass,focus.length),slot=Math.floor(now/(program.min_interval_seconds*1000)),start=count<focus.length?(slot*count)%focus.length:0;
 const selected=Array.from({length:count},(_,i)=>focus[(start+i)%focus.length]);
 const selectedIds=new Set(selected.map(x=>x.result.observation!.id));
 const evidence:ReviewEvidence[]=leaders.filter(x=>selectedIds.has(x.row.result.observation!.id)).map((leader)=>{
  const o=leader.row.result.observation!;return {id:`trend-candidate:${o.id}`,kind:'AI_TREND_CANDIDATE',source:'HASHIBOT_OBSERVED_TREND_SCREEN',url:null,symbol:o.symbol,
   observedAt:new Date(now).toISOString(),expiresAt:new Date(Math.min(now+120000,o.closedAt+AI_FRAME_MS[o.frame as AiOpportunityFrame]+120000)).toISOString(),
   facts:{role:'ROTATING_TREND',direction:leader.direction,observationId:o.id,quoteVolume24h:leader.quoteVolume24h,efficiency:leader.efficiency,screeningRank:leaders.indexOf(leader)+1}};
 });
 return {selected,evidence,leaders,focusedCount:focus.length};
}

/** For owner planning only. Counts are request/symbol coverage ceilings, not
 * token charges, signals, independent bets or performance projections. */
export function aiCoverageCapacity(symbols:number,intervalSeconds:number,dailyLimit:number){
 const requests=Math.min(Math.floor(86400/intervalSeconds),dailyLimit);
 return {requestsPerDay:requests,symbolObservationsPerDay:requests*symbols};
}
