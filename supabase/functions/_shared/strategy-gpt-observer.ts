import {canonicalAiValue,type AiOpportunityPlan} from './ai-opportunity-contract.ts';
import {createAiOpportunityFeed} from './ai-opportunity-feed.ts';
import {observeStrategyComparison} from './strategy-gpt-comparison.ts';
import type {StrategyCandidate,StrategyAdmission} from './strategy-gpt-candidates.ts';
import type {SignalForexReader} from './signal-forex-feed.ts';

/** Follow the frozen counterfactual baseline independently of publication caps.
 * This reads source bars and records reference outcomes only. */
export async function observeStrategyGptComparisons(db:any,options:{now?:()=>number;fetcher?:typeof fetch;forexReader?:SignalForexReader}={}){
 const clock=options.now??Date.now,now=clock();
 let read:any;try{read=await db.rpc('list_strategy_gpt_comparison_candidates',{p_limit:24});}
 catch{return {state:'HELD',reason:'STRATEGY_COMPARISON_READ_UNAVAILABLE',observed:0,finished:0};}
 if(read.error||!Array.isArray(read.data))return {state:'HELD',reason:'STRATEGY_COMPARISON_READ_UNAVAILABLE',observed:0,finished:0};
 const deadline=AbortSignal.timeout(8000),fetcher:typeof fetch=(url,init)=>
  (options.fetcher??fetch)(url,{...init,signal:init?.signal?AbortSignal.any([init.signal,deadline]):deadline});
 const reader=createAiOpportunityFeed(db,{now,clock,fetcher,forexReader:options.forexReader});
 let observed=0,finished=0,held=0;
 for(const row of read.data){
  if(clock()-now>=8000||deadline.aborted)break;
  try{
   const c=row.candidate as StrategyCandidate;
   // SQL keeps the native book receipt beside the pure economic admission.
   // It is not an input to the deterministic outcome replay comparison.
   const {marketEvidence:_book,...baseline}=row.baseline_admission;
   const admission=baseline as StrategyAdmission;
   const source:AiOpportunityPlan['source']={...c.source,
    instrumentType:c.source.source==='BYBIT_LINEAR_KLINES'||c.source.source==='BINANCE_USDM_KLINES'?'USDT_PERPETUAL':c.market==='forex'?'FOREX_CFD':'SPOT',
    observationId:c.observationId,closedAt:new Date(c.confirmedAt).toISOString()};
   const r=await reader.load({market:c.market,symbol:c.symbol,source_symbol:c.sourceSymbol,enabled:true,position:0},c.timeframe,source);
   // A failed current quote cannot masquerade as future price evidence. Keep
   // pending outcomes repairable; a later pass can backfill genuine bars.
   const prior=row.outcome?.schema==='strategy-comparison-outcome/v1'?row.outcome:undefined;
   const outcome=observeStrategyComparison(c,admission,r.feed.error?[]:r.feed.bars,clock(),prior);
   if(r.feed.error)held++;
   observed++;
   // A missing-feed evaluation is still recorded so old gaps rotate fairly
   // instead of occupying the first page forever. Healthy unchanged bars avoid
   // another database update solely to advance a heartbeat timestamp.
   if(read.data.length<24&&!r.feed.error&&prior&&canonicalAiValue({...prior,evaluatedAt:0})===canonicalAiValue({...outcome,evaluatedAt:0}))continue;
   const saved=await db.rpc('record_strategy_gpt_outcome',{p_candidate_key:row.candidate_key,p_outcome:outcome});
   if(saved.error){held++;continue;}
   if(outcome.final)finished++;
  }catch{held++;}
 }
 return {state:held?'PARTIAL':'COMPLETE',observed,finished,held};
}
