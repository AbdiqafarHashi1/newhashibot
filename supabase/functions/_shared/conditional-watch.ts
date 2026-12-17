import {validatedWatchHistory} from './watch-history-cache.ts';
import {entryPolicyEvaluable} from './entry-decision.ts';
import {CONDITIONAL_ASSETS,conditionalMarket,scheduledMarketClosed} from './conditional-market.ts';
import {type ConditionalStore,observeConditionalSymbol,admitConditionalBatch} from './conditional-signal-runtime.ts';
import {enterConditionalAtOpen,type ConditionalSetup} from './conditional-signal-service.ts';
import {watchWidth,type WatchTimeframe} from './conditional-contract.ts';
import type {StrategyCandle} from './professional-strategies.ts';
import {strategyContextDecision,type WatchedIntelligence} from './watched-market-context.ts';
export interface WatchFeed {candles:readonly StrategyCandle[];currentOpen?:StrategyCandle;error?:string|null;spreadPrice?:number|null;spreadObservedAt?:string;}
export interface WatchStream {symbol:string;tf:WatchTimeframe;source?:string;manageOnly?:boolean;}
export interface WatchDependencies {
 store:ConditionalStore;feed:(symbol:string,tf:WatchTimeframe,now:number,source?:string)=>Promise<WatchFeed>;
 health:(record:Record<string,unknown>)=>Promise<void>;discovery:{crypto:boolean;forex:boolean};
 allowEntries?:{crypto:boolean;forex:boolean};
 streams?:readonly WatchStream[];
 timeframes?:readonly WatchTimeframe[];additionalTasks?:readonly WatchStream[];
 assess?:(i:{symbol:string;tf:WatchTimeframe;source?:string;manageOnly:boolean;rows:readonly StrategyCandle[];now:number;feed:WatchFeed;load:(symbol:string,tf:WatchTimeframe)=>Promise<WatchFeed>})=>Promise<{setups:ConditionalSetup[];qualification?:(s:ConditionalSetup)=>boolean;confirmation?:(s:ConditionalSetup,rows:readonly StrategyCandle[],at:number)=>'CONFIRMED'|'STILL_WAITING'|'DATA_UNAVAILABLE';intelligence:(rows:readonly StrategyCandle[],at:number)=>WatchedIntelligence}>;
}
/** Every stream is visited; one shared four-request cache includes higher-timeframe and anchor reads. */
export async function runConditionalWatch(deps:WatchDependencies,now=Date.now()) {
 const keyFor=(s:WatchStream)=>`${s.symbol}:${s.tf}:${s.source??''}`;
 const byKey=new Map<string,WatchStream>((deps.streams??CONDITIONAL_ASSETS.flatMap(symbol=>(deps.timeframes??['15m','1h'] as const).map(tf=>({symbol,tf})))).map(t=>[keyFor(t),t] as const));
 // A retained lifecycle stream never replaces discovery on the same source.
 for(const t of deps.additionalTasks??[])if(!byKey.has(keyFor(t)))byKey.set(keyFor(t),t);
 const tasks=[...byKey.values()],results:Record<string,unknown>[]=[],candidates:ConditionalSetup[]=[],cache=new Map<string,Promise<WatchFeed>>();
 let active=0;const waiting:Array<()=>void>=[];
 const load=(symbol:string,tf:WatchTimeframe,source?:string):Promise<WatchFeed>=>{const key=keyFor({symbol,tf,source});if(cache.has(key))return cache.get(key)!;
  const pending=(async()=>{if(active>=4)await new Promise<void>(r=>waiting.push(r));else active++;
   try{return await deps.feed(symbol,tf,now,source);}finally{const next=waiting.shift();if(next)next();else active--;}})();cache.set(key,pending);return pending;};
 let cursor=0;
 await Promise.all(Array.from({length:4},async()=>{for(;;){const task=tasks[cursor++];if(!task)break;
  const {symbol,tf,source,manageOnly=false}=task,market=conditionalMarket(symbol);if(!market)throw Error('UNSUPPORTED_WATCH_ASSET');
  const entriesAllowed=deps.allowEntries?.[market]!==false;
  const scopedAll=async(s:string,frame:string,pinned=source)=>(await deps.store.open(s,frame)).filter(w=>!pinned||w.source===pinned);
  // A rejected CAS cannot expose a newer pending plan to next-open entry logic.
  const scopedOpen=async(s:string,frame:string,pinned=source)=>(await scopedAll(s,frame,pinned)).filter(w=>entriesAllowed||w.status==='ACTIVE');
  let record:Record<string,unknown>={symbol,timeframe:tf,source:source??null,manage_only:manageOnly,market,checked_at:new Date(now).toISOString(),state:'HEALTHY',last_closed_at:null,error:null};
  try{
   if(deps.store.expire)await deps.store.expire(symbol,tf,now);
   // A pause stops new entries, not observation of existing ACTIVE plans.
   // Invalidate unpublished pending plans before fetching or next-open logic.
   if(!entriesAllowed)for(const state of await scopedAll(symbol,tf))if(['WAITING','ARMED'].includes(state.status)){
    try{if(!await deps.store.save({...state,version:state.version+1,status:'INVALIDATED',observedAt:new Date(now).toISOString(),result:'SIGNAL_RUNTIME_ENTRY_PAUSED; no paper entry.'},state.version))record.entry_pause='CONFLICT_HELD';}
    catch{record.entry_pause='POLICY_INVALIDATION_HELD';} // Still manage existing ACTIVE plans on this stream.
   }
   const open=await scopedOpen(symbol,tf);
   if(scheduledMarketClosed(symbol,now))record.state='MARKET_CLOSED';
   else if(!deps.discovery[market]&&!open.length)record.state='DISCOVERY_PAUSED';
   else {
    const feed=await load(symbol,tf,source),w=watchWidth(tf);if(feed.error||!feed.candles.length)throw Error(feed.error??'CANDLES_UNAVAILABLE');
    if(source&&feed.candles.some(b=>b.source!==source))throw Error('WATCH_PINNED_SOURCE_MISMATCH');
    const rows=validatedWatchHistory(feed.candles,symbol,tf,now),last=rows.at(-1)!;
    // A different venue's observation says nothing about an existing position.
    // That position is managed by its separately pinned lifecycle stream.
    const store:ConditionalStore={open:(s,frame)=>scopedOpen(s,frame,last.source),expire:(s,frame,at)=>deps.store.expire(s,frame,at),rejected:(s,reason,at)=>deps.store.rejected(s,reason,at),admit:s=>deps.store.admit(s),save:(s,version)=>deps.store.save(s,version)};
    record.last_closed_at=new Date(Date.parse(last.open_time)+w).toISOString();
    const assessed=deps.assess?await deps.assess({symbol,tf,source,manageOnly,rows,now,feed,load:(s,frame)=>load(s,frame,source)}):undefined;
    const discovered=await observeConditionalSymbol(store,symbol,tf,rows,now,assessed?{discover:false,intelligence:assessed.intelligence,qualification:assessed.qualification,confirmation:assessed.confirmation}:manageOnly||!entriesAllowed?{discover:false}:undefined);
    if(deps.allowEntries?.[market]!==false&&deps.discovery[market]&&!manageOnly)candidates.push(...(assessed?.setups??discovered));
    if(entriesAllowed&&feed.currentOpen)for(const s of await store.open(symbol,tf)){
     if(s.status!=='ARMED')continue;
     const proposed=enterConditionalAtOpen(s,feed.currentOpen,now);if(proposed===s)continue;
     const intel=s.origin&&assessed?assessed.intelligence(rows,now):undefined;
     const decision=intel&&s.origin?(intel.spreadPrice!==null&&intel.spreadPrice/Math.abs(s.trigger-s.stop)>.2?'WAIT':strategyContextDecision(s.origin.thesis,s.side,rows,intel)):'VALID';
     const currentQualified=!s.origin||!entryPolicyEvaluable(s.origin.configuration)||assessed?.qualification?.(s)===true;
     const next=(!currentQualified||decision!=='VALID')&&proposed.status==='ACTIVE'?{...s,version:s.version+1,status:'INVALIDATED' as const,observedAt:new Date(now).toISOString(),confirmationIntelligence:intel,result:!currentQualified?'CURRENT_STRATEGY_QUALIFICATION_REQUIRED; no paper entry.':'Next-open strategy context did not qualify; no paper entry.'}:intel?{...proposed,confirmationIntelligence:intel}:proposed;
     await deps.store.save(next,s.version);
    }
   }
  }catch(e){record={...record,state:'FEED_UNAVAILABLE',error:e instanceof Error?e.message:'WATCH_FAILED'};
   // Preserve the watch and frozen watermark. A recovered complete feed retries it.
   for(const s of await scopedOpen(symbol,tf))if(['WAITING','ARMED'].includes(s.status)&&s.evaluationOutcome!=='DATA_UNAVAILABLE')await deps.store.save({...s,version:s.version+1,evaluationOutcome:'DATA_UNAVAILABLE',observedAt:new Date(now).toISOString()},s.version);
  }
  await deps.health(record);results.push(record);
 }}));
 const admission=await admitConditionalBatch(deps.store,candidates,now);
 return {assets:new Set(tasks.map(t=>t.symbol)).size,streams:tasks.length,results,admission};
}
