import {entryWindowFeed} from './bybit-entry-window.ts';
import {signalWakeup} from './signal-wakeup.ts';
import {parseAiOpportunitySourceUse,sameAiOpportunitySourceUse} from './ai-source-use.ts';
import {CandleWindows,PublicMarketQueue} from './opportunity-transport.ts';
import {allowAlternate,alternateEvidence,compareSources,type AlternateContext} from './opportunity-fallback.ts';
import {BYBIT_SOURCE,BYBIT_TRADFI,BYBIT_AI_MAX_SYMBOLS_PER_PASS} from './bybit-opportunity-market.ts';
import {loadSharedBybitMarketContext,createBybitMarketReceiptCheckpoint} from './shared-bybit-market-context.ts';
import {AI_FRAME_MS,aiObject,aiTime,aiOpportunityHash,canonicalAiValue,validateAiOpportunityPlan,verifyAiOpportunityPlanHash,type AiOpportunityPlan,type AiOpportunityFrame} from './ai-opportunity-contract.ts';
import {activeAiOpportunityPolicy,buildAiOpportunityInput,generateAiOpportunities,aiOpportunityEvidenceScope,type AiOpportunityPolicy} from './ai-opportunity-generation.ts';
import {loadAiConsumerDemand,aiDemandAllowsFrame} from './ai-consumer-demand.ts';
import {getAiConsumerProfile,type AiConsumerScope,type AiConsumerCatalog} from './ai-consumer-profiles.ts';
import {boundSignalCandidates,type SignalRuntimeSettings} from './signal-runtime-settings.ts';
import {loadAiConsumerCatalog} from './ai-consumer-catalog.ts';
import {AI_FOCUSED_FOREX_SYMBOLS,focusedAiUniverse} from './ai-opportunity-universe.ts';
import {initialAiOpportunityState,advanceAiOpportunity,validateAiOpportunityState,type AiOpportunityState,type AiOpportunityEvent} from './ai-opportunity-lifecycle.ts';
import {createAiOpportunityFeed,type AiRosterRow,type AiFeedResult} from './ai-opportunity-feed.ts';
import type {SignalForexReader} from './signal-forex-feed.ts';
import {loadAiOpportunityContext} from './ai-opportunity-context.ts';
import {loadActiveOwnerGuidance} from './owner-weekly-review.ts';
import {AI_CONTEXT_FRAMES,buildAiMultiTimeframeContext,type AiContextAcquisition} from './ai-opportunity-multiframe.ts';
import type {ScannerObservation} from './scanner-observation.ts';
import {forexWeekendEntryAllowed} from './forex-weekend-policy.ts';
export {loadAiOpportunitySourceQuote} from './ai-opportunity-feed.ts';
const code=(e:unknown)=>e instanceof Error&&/^[A-Z][A-Z0-9_:.-]{3,160}$/.test(e.message)?e.message:'AI_OPPORTUNITY_RUNTIME_UNAVAILABLE';
const data=async(q:any,reason:string)=>{const r=await q;if(r.error)throw Error(reason);return r.data;};
export async function loadAiOpportunityProgram(db:any):Promise<{program:AiOpportunityPolicy;roster:AiRosterRow[]}>{
 const [program,roster]=await Promise.all([data(db.from('ai_opportunity_program').select('*').eq('id',1).single(),'AI_OPPORTUNITY_PROGRAM_UNAVAILABLE'),data(db.from('ai_opportunity_roster').select('market,symbol,source_symbol,enabled,position').order('position'),'AI_OPPORTUNITY_ROSTER_UNAVAILABLE')]);
 if(!aiObject(program)||program.id!==1||!Number.isInteger(program.version)||!['OFF','SHADOW','PUBLISH'].includes(program.mode)||!Array.isArray(program.frames)||!program.frames.every((f:string)=>Object.hasOwn(AI_FRAME_MS,f))||typeof program.scalp_enabled!=='boolean'||typeof program.intraday_enabled!=='boolean'||!Array.isArray(roster)||roster.length>40||roster.some((r:any)=>!['crypto','forex'].includes(r.market)||!/^[A-Z0-9]{3,24}$/.test(r.symbol)||!/^[A-Za-z0-9_.-]{3,40}$/.test(r.source_symbol)||typeof r.enabled!=='boolean'||!Number.isInteger(r.position))||new Set(roster.map((r:any)=>r.market+':'+r.symbol)).size!==roster.length)throw Error('AI_OPPORTUNITY_CONFIGURATION_INVALID');
 parseAiOpportunitySourceUse(program.source_use);
 return {program:program as AiOpportunityPolicy,roster};
}
/** Cheap market-data acquisition covers the eligible pool before trend ranking.
 * Prefer one fresh 15m observation; shorter profile caps may select 5m instead. */
export function aiOpportunityCandidates(program:AiOpportunityPolicy,roster:readonly AiRosterRow[],now:number,scopes:readonly AiConsumerScope[],catalog:AiConsumerCatalog):{row:AiRosterRow;frame:AiOpportunityFrame}[]{
 if(!activeAiOpportunityPolicy(program,now))return [];
 const frames=(['15m','5m','1h'] as const).filter(f=>program.frames.includes(f)&&(program.intraday_enabled||program.bybit_first&&program.swing_enabled||f!=='1h'));
 const permittedFrames=(row:AiRosterRow)=>frames.filter(f=>aiDemandAllowsFrame(scopes,row.market,row.symbol,f,program,catalog));
 const rows=roster.filter(r=>r.enabled&&program.enabled_markets.includes(r.market)&&forexWeekendEntryAllowed(r.market,now,r.symbol)&&(r.market==='crypto'||(program.bybit_first?BYBIT_TRADFI:AI_FOCUSED_FOREX_SYMBOLS).includes(r.symbol))&&permittedFrames(r).length).sort((a,b)=>a.position-b.position||a.symbol.localeCompare(b.symbol));
 return rows.map(row=>({row,frame:permittedFrames(row)[0]}));
}
/** Context coverage never expands executable permissions. Each distinct saved
 * trigger frame must have at least one currently eligible standard profile. */
export function aiOpportunityTriggerFrames(program:AiOpportunityPolicy,row:AiRosterRow,scopes:readonly AiConsumerScope[],catalog:AiConsumerCatalog):AiOpportunityFrame[]{
 return (['5m','15m','1h'] as const).filter(f=>program.frames.includes(f)&&aiDemandAllowsFrame(scopes,row.market,row.symbol,f,program,catalog));
}
async function occupiedSymbols(db:any):Promise<Set<string>>{
 const rows=await data(db.from('ai_opportunity_plans').select('plan').eq('mode','PUBLISH').in('status',['WATCH','ARMED','ACTIVE']),'AI_OPPORTUNITY_OCCUPANCY_UNAVAILABLE');
 // VIP rule candidates and original account AI plans have separate source
 // journeys. A subscriber signal is not an account position reservation.
 const occupied=new Set<string>((rows??[]).filter((r:any)=>r.plan?.origin!=='STRATEGY_GPT').map((r:any)=>r.plan?.market+':'+r.plan?.symbol));
 const [legacy,native]=await Promise.all([data(db.from('vip_engine_state').select('state').eq('id',1).maybeSingle(),'AI_OPPORTUNITY_LEGACY_OCCUPANCY_UNAVAILABLE'),data(db.from('vip_native_signal_state').select('state').eq('mode','PUBLISH').maybeSingle(),'AI_OPPORTUNITY_NATIVE_OCCUPANCY_UNAVAILABLE')]);
 const add=(value:any)=>{if(!aiObject(value)||typeof value.symbol!=='string')return;const symbol=value.symbol==='1000PEPEUSDT'?'PEPEUSDT':value.symbol;occupied.add((symbol.endsWith('USDT')?'crypto':'forex')+':'+symbol);};
 for(const state of [legacy?.state,native?.state])if(state){for(const key of ['positions','watches','conditionals','active','spotTrend','spotWatches']){const values=state[key];if(Array.isArray(values))values.forEach(add);else if(aiObject(values))Object.values(values).forEach(add);}for(const p of Object.values(state.pending??{}))if((p as any)?.public===true)add(p);for(const p of Object.values(state.signalPending??{}))add((p as any)?.plan);}
 return occupied;
}
export async function aiOpportunityOccupiedSymbols(db:any):Promise<ReadonlySet<string>>{
 const rows=await data(db.from('ai_opportunity_plans').select('plan').eq('mode','PUBLISH').in('status',['WATCH','ARMED','ACTIVE']),'AI_OPPORTUNITY_OCCUPANCY_UNAVAILABLE');
 return new Set((rows??[]).map((r:any)=>r.plan?.market+':'+r.plan?.symbol));
}
export async function discoverAiOpportunities(db:any,options:{now?:()=>number;fetcher?:typeof fetch;forexReader?:SignalForexReader;generate?:typeof generateAiOpportunities;notify?:()=>Promise<unknown>;drain?:(projected:number)=>Promise<void>;runtime?:SignalRuntimeSettings}={}){
 const messages=signalWakeup(options.notify,()=>console.warn('AI_PUBLICATION_WORKER_UNAVAILABLE'));
 const clock=options.now??Date.now,now=clock();let run:any;let input:any;let saveLateMarketReceipt:(()=>Promise<void>)|undefined;
 try{
  const {program,roster}=await loadAiOpportunityProgram(db);
  if(!activeAiOpportunityPolicy(program,now))return {status:'OFF',reason:'AI_OPPORTUNITY_PROGRAM_INACTIVE',created:0};
  const privateDemo=parseAiOpportunitySourceUse(program.source_use).kind==='PRIVATE_OWNER_DEMO';
  if(options.runtime&&(options.runtime.lane==='OFF'||options.runtime.lane!==program.mode))return {status:'HELD',reason:'SIGNAL_RUNTIME_PROGRAM_PAUSED_OR_MISMATCHED',created:0};
  const catalog=await loadAiConsumerCatalog(db);
  const originalDemand=await loadAiConsumerDemand(db,program,roster,catalog);
  // Parse demand against its saved programme first, then narrow its scope. The
  // saved programme/version and canonical input hash remain authoritative.
  const demand={...originalDemand,scopes:originalDemand.scopes.filter(scope=>(!program.strategy_gpt_enabled||!scope.profileId.startsWith('SIGNAL_'))&&(!options.runtime||options.runtime.markets.includes(getAiConsumerProfile(scope.profileId,catalog)!.market)))};
  if(!demand.scopes.length)return {status:'HELD',reason:'AI_OPPORTUNITY_NO_ELIGIBLE_CONSUMERS',created:0};
  const cooldown=program.bybit_first&&program.event_cooldown_seconds&&program.event_cooldown_seconds>=900?Math.min(program.min_interval_seconds,program.event_cooldown_seconds):program.min_interval_seconds;
  const prior=await data(db.from('ai_opportunity_runs').select('created_at').in('input->>schema',['ai-opportunity-input/v1','ai-opportunity-input/v2']).gt('created_at',new Date(now-program.min_interval_seconds*1000).toISOString()).order('created_at',{ascending:false}).limit(1),'AI_OPPORTUNITY_RECENT_RUN_UNAVAILABLE');
  if(prior?.length&&(!(aiTime(prior[0].created_at)<=now-cooldown*1000)||cooldown===program.min_interval_seconds))return {status:'HELD',reason:'AI_OPPORTUNITY_MIN_INTERVAL',created:0};
  const ownerGuidance=await loadActiveOwnerGuidance(db);
  const occupied=program.mode==='PUBLISH'?await occupiedSymbols(db):new Set<string>();
  const candidates=aiOpportunityCandidates(program,roster,now,demand.scopes,catalog);
  const unoccupied=candidates.filter(x=>!occupied.has(x.row.market+':'+x.row.symbol));
  // Rotate before applying the acquisition budget so the tail cannot starve.
  const slot=Math.floor(now/(1000*program.min_interval_seconds));
  const rotate=(market:string)=>{
   const pool=unoccupied.filter(c=>c.row.market===market),start=slot%pool.length;
   return pool.slice(start).concat(pool.slice(0,start));
  };
  const crypto=rotate('crypto'),fx=rotate('forex');
  const ordered=program.bybit_first?Array.from({length:Math.max(crypto.length,fx.length)},(_,i)=>
   (slot%2?[fx[i],crypto[i]]:[crypto[i],fx[i]]).filter(Boolean)).flat():unoccupied;
  const bounded=options.runtime?boundSignalCandidates(ordered,options.runtime):ordered;
  const available=program.bybit_first?bounded.slice(0,Math.min(program.max_symbols_per_pass,BYBIT_AI_MAX_SYMBOLS_PER_PASS)):bounded;
  if(!available.length)return {status:'HELD',reason:candidates.length?'AI_OPPORTUNITY_ROSTER_OCCUPIED':'AI_OPPORTUNITY_NO_PROFILE_COMPATIBLE_SYMBOLS',created:0};
  const market=program.bybit_first?await data(db.rpc('ai_market_context',{p_symbols:available.map(x=>x.row.source_symbol)}),'AI_MARKET_CONTEXT_REQUIRED'):null;
  if(program.bybit_first&&!sameAiOpportunitySourceUse(program.source_use,market?.sourceUse))return {status:'HELD',reason:'AI_OPPORTUNITY_SOURCE_USE_MISMATCH',created:0};
  if(privateDemo&&market?.privateScopeAllowed!==true)return {status:'HELD',reason:'AI_PRIVATE_OWNER_DEMO_SOURCE_REQUIRED',created:0};
  if(program.bybit_first&&!privateDemo&&market?.rights?.BYBIT!==true)return {status:'HELD',reason:'MARKET_COMMERCIAL_PERMISSION_REQUIRED',created:0};
  const windows=new CandleWindows(market?.windows??{}),queue=new PublicMarketQueue('BYBIT',options.fetcher??fetch,clock,market?.health?.BYBIT);
  const reader=createAiOpportunityFeed(db,{queue,windows,bybit:program.bybit_first,now,clock,fetcher:options.fetcher,forexReader:options.forexReader});
  const loaded=await Promise.all(available.map(async x=>({...x,result:await reader.load(x.row,x.frame)})));
  const focused=program.bybit_first?{selected:loaded.filter(x=>x.result.observation),evidence:[]}:focusedAiUniverse(loaded,program,clock()),selected=focused.selected;
  if(!program.bybit_first&&!selected.length)return {status:'HELD',reason:loaded.some(x=>x.result.observation)?'AI_OPPORTUNITY_NO_ELIGIBLE_FOCUS':'AI_OPPORTUNITY_EVIDENCE_UNAVAILABLE',created:0};
  // The per-pass reader reuses the screening frame. Every focused asset gets
  // genuine higher-timeframe history; four new15m bars are not substituted for
  // the1h/4h series. An incomplete asset is held without poisoning other assets.
  type History=typeof selected[number]&{acquired:AiContextAcquisition[];triggers:ScannerObservation[];context?:Awaited<ReturnType<typeof reader.bybit.context>>;error:string|null};
  let histories:History[]=await Promise.all(selected.map(async x=>{
   const acquired:AiContextAcquisition[]=await Promise.all(AI_CONTEXT_FRAMES.map(async frame=>{const r=await reader.load(x.row,frame);return {observation:r.observation,bars:r.feed.bars,error:r.error};}));
   const permitted=aiOpportunityTriggerFrames(program,x.row,demand.scopes,catalog);
   const triggers=acquired.flatMap(r=>r.observation&&permitted.includes(r.observation.frame as AiOpportunityFrame)?[r.observation]:[]);
   try{
    const context=program.bybit_first?await reader.bybit.context(x.row.source_symbol):undefined;
    if(context&&context.book.spreadBps>10)throw Error('BYBIT_SPREAD_LIMIT');
    buildAiMultiTimeframeContext(acquired,triggers,clock());return {...x,acquired,triggers,context,error:null};}
   catch(error){return {...x,acquired,triggers:[] as ScannerObservation[],error:code(error)};}
  }));
  let analysisOnly:AlternateContext|undefined;
  const backup=new PublicMarketQueue('BINANCE',options.fetcher??fetch,clock,market?.health?.BINANCE);
  if(program.bybit_first){
   const good=histories.flatMap(x=>x.triggers);
   if(good.length)queue.healthy(Math.max(...good.map(o=>o.closedAt)));
   // A single alternate crypto instrument is the entire shadow batch. No
   // extra paid call and no blending, even if some primary assets failed.
   const target=loaded.find(x=>x.row.market==='crypto');
   if(!privateDemo&&!good.length&&target&&allowAlternate(program.mode,market.rights?.BINANCE===true,queue.receipt)){
    try{
     const {acquired,context}=await alternateEvidence(target.row,backup,windows);
     const primary=target.result.observation;
     const same=acquired.find(x=>x.observation.frame===primary?.frame)?.observation;
     if(primary&&same&&primary.closedAt===same.closedAt)compareSources(primary.facts.lastClose,same.facts.lastClose);
     const permitted=aiOpportunityTriggerFrames(program,target.row,demand.scopes,catalog);
     const triggers=acquired.map(x=>x.observation).filter(o=>permitted.includes(o.frame as AiOpportunityFrame));
     buildAiMultiTimeframeContext(acquired,triggers,clock());
     histories=[{...target,acquired,triggers,error:null}];analysisOnly=context;
    }catch(err){backup.failed(code(err));}
   }
   const health={BYBIT:{...queue.receipt,status:good.length?(histories.length===loaded.length&&histories.every(h=>!h.error)?queue.healthyStatus():'DEGRADED'):'UNAVAILABLE'},
    ...(backup.receipt.weight?{BINANCE:{...backup.receipt,status:analysisOnly?'FALLBACK_HEALTHY':'UNAVAILABLE'}}:{})};
   await data(db.rpc('save_ai_market_context',{p_windows:windows.changed,p_health:health}),'AI_MARKET_RECEIPT_FAILED');
   saveLateMarketReceipt=createBybitMarketReceiptCheckpoint(db,queue,()=>queue.receipt.reason?'DEGRADED':health.BYBIT.status==='PRIMARY_HEALTHY'?queue.healthyStatus():health.BYBIT.status);
  }
  const observations=histories.flatMap(x=>x.triggers);
  if(!observations.length)return {status:'HELD',reason:'AI_OPPORTUNITY_MULTIFRAME_EVIDENCE_UNAVAILABLE',created:0,
   coverage:{requested:program.bybit_first?available.length:selected.length,available:0,
    failed:[...loaded.filter(x=>x.result.error).map(x=>x.row.symbol+':'+x.result.error),...histories.filter(x=>x.error).map(x=>x.row.symbol+':'+x.error)]}};
  const unreviewed=await data(db.rpc('ai_unreviewed_opportunity_observations',{p_observations:observations.map(({id,identity,bars})=>({id,identity,bars}))}),'AI_OPPORTUNITY_EVIDENCE_HISTORY_UNAVAILABLE');
  if(!Array.isArray(unreviewed)||new Set(unreviewed).size!==unreviewed.length||unreviewed.some(id=>typeof id!=='string'||!observations.some(o=>o.id===id)))throw Error('AI_OPPORTUNITY_EVIDENCE_HISTORY_INVALID');
  const freshObservations=observations.filter(o=>unreviewed.includes(o.id));
  if(!freshObservations.length)return {status:'CACHED',reason:'AI_MARKET_EVIDENCE_ALREADY_REVIEWED',created:0};
  if(prior?.length&&!freshObservations.some(o=>o.frame==='5m'&&Math.abs(o.facts.lastClose-o.facts.previousClose)>=2*o.facts.atr14))
   return {status:'HELD',reason:'AI_NO_FRESH_MARKET_EVENT',created:0};
  const multiTimeframe=histories.filter(x=>x.triggers.some(o=>unreviewed.includes(o.id)))
   .map(x=>buildAiMultiTimeframeContext(x.acquired,x.triggers.filter(o=>unreviewed.includes(o.id)),clock()));
  const news=await db.from('intelligence_events').select('metadata,created_at,event_type').gte('created_at',new Date(now-6*3600000).toISOString()).order('created_at',{ascending:false}).limit(12);
  const context=await loadAiOpportunityContext(db,[...new Set(histories.map(x=>x.row.market))],clock());
  const trendContext=focused.evidence.filter(e=>freshObservations.some(o=>o.symbol===e.symbol));
  input=await buildAiOpportunityInput(freshObservations,program,clock(),{analysisOnly,requested:program.bybit_first?available.length:selected.length,failed:[...loaded.filter(x=>x.result.error).map(x=>x.row.symbol+':'+x.result.error),...histories.filter(x=>x.error).map(x=>x.row.symbol+':'+x.error),...observations.filter(o=>!unreviewed.includes(o.id)).map(o=>o.symbol+':'+o.frame+':ALREADY_REVIEWED_EVIDENCE')],newsRows:news.error?[]:news.data,
   bybit:histories.flatMap(x=>'context' in x&&x.context&&x.triggers.some(o=>unreviewed.includes(o.id))?[x.context]:[]),context:[...trendContext,...context],multiTimeframe,ownerGuidance,consumerCatalog:catalog,
   consumerProfileIds:demand.scopes.map(scope=>scope.profileId),consumerScopes:demand.scopes.map(({profileId,symbols})=>({profileId,symbols}))});
  const sourceScope=aiOpportunityEvidenceScope(input),inputHash=await aiOpportunityHash(input),sourceKey=await aiOpportunityHash(sourceScope);
  const claim=await data(db.rpc('begin_ai_opportunity_generation',{p_input_hash:inputHash,p_source_key:sourceKey,p_input:input,p_input_canonical:canonicalAiValue(input),p_policy_version:program.version,p_source_canonical:canonicalAiValue(sourceScope)}),'AI_OPPORTUNITY_CLAIM_UNAVAILABLE');
  if(claim?.state!=='CLAIMED')return {status:claim?.state??'HELD',reason:claim?.reason??'AI_OPPORTUNITY_ALREADY_CLAIMED',created:0};run=claim.run;
  const result=await (options.generate??generateAiOpportunities)(db,input,program,undefined,clock);
  if(input.analysisOnly){
   // Archive the hashed research alongside the single paid receipt only.
   await data(db.rpc('finish_ai_opportunity_generation',{p_run_id:run.id,p_claim_token:run.claim_token,p_generation_id:result.response.generationId,
    p_plans:[],p_response:{...result.response,analysisOnly:result.plans},p_reason:null}),'AI_OPPORTUNITY_COMMIT_UNAVAILABLE');
   return {status:'HELD',reason:'BINANCE_ANALYSIS_ONLY',created:0,coverage:input.coverage};
  }
  const admitted=await Promise.all(result.plans.map(async plan=>{
   const unsigned=structuredClone(plan);unsigned.provenance.planHash='';
   const source=input.observations.find((o:ScannerObservation)=>o.id===plan.source.observationId);
   if(!source||await aiOpportunityHash(source)!==plan.provenance.sourceHash||!await verifyAiOpportunityPlanHash(plan))throw Error('AI_SOURCE_BINDING_INVALID');
   const item={plan,canonical:canonicalAiValue(unsigned),source_canonical:canonicalAiValue(source)};
   if(!plan.decision)return item;
   try{
    const book=await reader.bybit.quote(plan.sourceSymbol,true);
    if(plan.decision.entryKind==='CONDITIONAL'){
     if((plan.side==='buy'?book.bid<=plan.stop:book.ask>=plan.stop)||clock()>=aiTime(plan.decision.rankExpiresAt))return null;
     return item;
    }
    return {...item,book,initial:initialAiOpportunityState(plan,book,clock())};
   }catch{return null;} // A failed fresh quote excludes only this candidate.
  }));
  // The post-generation book may encounter a new provider hold. Share that
  // receipt before committing, projecting or draining any new entry.
  await saveLateMarketReceipt?.();
  const plans=admitted.filter(x=>x!==null);
  const finished=await data(db.rpc('finish_ai_opportunity_generation',{p_run_id:run.id,p_claim_token:run.claim_token,p_generation_id:result.response.generationId,p_plans:plans,p_response:result.response,p_reason:null}),'AI_OPPORTUNITY_COMMIT_UNAVAILABLE');
  let projected=0;
  for(const id of finished?.opportunity_ids??[]){
   const plan=plans.find(x=>x.plan.id===id)?.plan;
   if(plan?.decision?.entryKind==='IMMEDIATE'&&program.mode==='PUBLISH'){
    projected+=Number(await data(db.rpc('project_ai_opportunity_for_execution',{p_opportunity_id:id,p_plan_hash:plan.provenance.planHash}),'AI_OPPORTUNITY_EXECUTION_PROJECTION_UNAVAILABLE'));
   }
   // A private source can project to its bound demo account. It never creates
   // a subscriber event; SQL also retains this prohibition for later retries.
   if(!privateDemo){
    const queued=await data(db.rpc('publish_ai_opportunity_events',{p_opportunity_id:id}),'AI_OPPORTUNITY_PUBLICATION_UNAVAILABLE');
    if(program.mode==='PUBLISH'&&Number(queued)>0)messages.wake();
   }
  }
  if(projected>0&&options.drain)await options.drain(projected);
  return {status:finished.state,created:finished?.opportunity_ids?.length??0,
   confirmed:plans.filter(x=>finished?.opportunity_ids?.includes(x.plan.id)&&x.plan.decision?.entryKind==='IMMEDIATE').length,
   candles:histories.reduce((n,h)=>n+h.acquired.reduce((total,a)=>total+a.bars.length,0),0),coverage:input.coverage,generationId:result.response.generationId};
 }catch(error){const reason=code(error);if(run)await db.rpc('finish_ai_opportunity_generation',{p_run_id:run.id,p_claim_token:run.claim_token,p_generation_id:null,p_plans:[],p_response:null,p_reason:reason});return {status:'HELD',reason,created:0,...(input?{coverage:input.coverage}:{})};}
 finally{await messages.join();try{await saveLateMarketReceipt?.();}catch{console.warn('AI_MARKET_RECEIPT_FAILED');}}
}
export async function watchAiOpportunities(db:any,options:{now?:()=>number;fetcher?:typeof fetch;forexReader?:SignalForexReader;notify?:()=>Promise<unknown>;drain?:(projected:number)=>Promise<void>;runtime?:SignalRuntimeSettings}={}){
 const messages=signalWakeup(options.notify,()=>console.warn('AI_PUBLICATION_WORKER_UNAVAILABLE'));
 const clock=options.now??Date.now,now=clock(),results:any[]=[];let projected=0;
 const {program}=await loadAiOpportunityProgram(db);
 const rows=await data(db.from('ai_opportunity_plans').select('*').in('status',['WATCH','ARMED','ACTIVE']).order('updated_at').limit(100),'AI_OPPORTUNITY_TRACKING_UNAVAILABLE');
 const symbols=(rows??[]).filter((row:any)=>row.plan?.source?.source===BYBIT_SOURCE).map((row:any)=>row.plan.sourceSymbol);
 let market:Awaited<ReturnType<typeof loadSharedBybitMarketContext>>|undefined,nativeFailure:string|null=null;
 try{market=await loadSharedBybitMarketContext(db,symbols);}catch{nativeFailure='AI_MARKET_CONTEXT_REQUIRED';}
 const prior=market?.health.BYBIT,windows=new CandleWindows(market?.windows??{}),queue=new PublicMarketQueue('BYBIT',options.fetcher??fetch,clock,prior);
 const reader=createAiOpportunityFeed(db,{queue,windows,now,clock,fetcher:options.fetcher,forexReader:options.forexReader});
 const publish=async(row:any)=>{
  const queued=await data(db.rpc('publish_ai_opportunity_events',{p_opportunity_id:row.id}),'AI_OPPORTUNITY_PUBLICATION_UNAVAILABLE');
  if(row.mode==='PUBLISH'&&Number(queued)>0)messages.wake();
 };
 for(const row of rows??[]){try{
  const plan=row.plan as AiOpportunityPlan,state=row.state as AiOpportunityState;validateAiOpportunityPlan(plan);validateAiOpportunityState(plan,state);
  if(row.plan_hash!==plan.provenance.planHash||row.version!==state.version||row.status!==state.status||!await verifyAiOpportunityPlanHash(plan))throw Error('AI_OPPORTUNITY_PERSISTED_HASH_INVALID');
  let advanced:{state:AiOpportunityState;events:AiOpportunityEvent[]};
  const entriesAllowed=forexWeekendEntryAllowed(plan.market,now,plan.symbol)&&activeAiOpportunityPolicy(program,now)&&program.version===plan.policyVersion&&(!options.runtime||(options.runtime.lane!=='OFF'&&options.runtime.lane===row.mode&&options.runtime.markets.includes(plan.market)));
  if(state.status!=='ACTIVE'&&(!entriesAllowed||!activeAiOpportunityPolicy(program,now)||program.version!==plan.policyVersion)){
   const at=new Date(now).toISOString(),event:AiOpportunityEvent={id:plan.id+':INVALIDATED:'+now,opportunityId:plan.id,planHash:row.plan_hash,type:'INVALIDATED',at,price:null,reason:forexWeekendEntryAllowed(plan.market,now,plan.symbol)?'The source program changed or new entries were paused before activation.':'Forex and Gold new entries are paused for the weekend.',stateVersion:row.version+1};
   advanced={state:{...state,version:row.version+1,status:'INVALIDATED',closedAt:at,closeReason:'INVALIDATED',evaluatedAt:at,holdReason:null},events:[event]};
  }else{
   const loaded:AiFeedResult=plan.source.source===BYBIT_SOURCE&&nativeFailure?
    {observation:null,error:nativeFailure,feed:{provider:plan.source.provider,identity:plan.source.identity,priceBasis:plan.source.priceBasis,sourceSymbol:plan.sourceSymbol,
     observedAt:new Date(clock()).toISOString(),bars:[],error:nativeFailure}}:
    await reader.load({market:plan.market,symbol:plan.symbol,source_symbol:plan.sourceSymbol,enabled:true,position:0},plan.timeframe,plan.source);
   if(plan.decision&&state.status!=='ACTIVE'&&!loaded.error&&(state.status==='ARMED'||loaded.feed.bars.at(-1)!.at>aiTime(state.lastClosedAt))){
    loaded.feed.book=await reader.bybit.quote(plan.sourceSymbol,true).catch(()=>undefined);
   }
   const trackingFeed=row.mode==='PUBLISH'?await entryWindowFeed(plan,state,loaded.feed,queue,clock):loaded.feed;
   advanced=advanceAiOpportunity(plan,state,trackingFeed,clock());
   // Record the actual venue hold on the first diagnostic. Keep the
   // state reason stable so one ongoing outage cannot spam Admin.
   if(trackingFeed.error&&plan.source.source===BYBIT_SOURCE&&queue.receipt.reason==='MARKET_RATE_LIMIT'&&queue.receipt.blockedUntil>clock()){
    for(const e of advanced.events)if(e.type==='DATA_GAP'&&e.reason==='AI_OPPORTUNITY_SOURCE_UNAVAILABLE')e.reason='AI_OPPORTUNITY_SOURCE_RATE_LIMIT';
   }
  }
  // Keep evaluating the feed on every pass, but an unchanged conditional watch
  // does not need another database version/WAL record just for its check time.
  // ARMED/ACTIVE retain their existing freshness and entry/management behavior.
  // Publication is still retried so a failed initial enqueue cannot lose a watch.
  if(rows.length<100&&(state.status==='WATCH'||state.status==='ACTIVE'&&now>aiTime(state.entryObservedAt)+90000)&&advanced.state.status===state.status&&advanced.events.length===0&&
   canonicalAiValue({...state,version:0,evaluatedAt:''})===canonicalAiValue({...advanced.state,version:0,evaluatedAt:''})){
   await publish(row);
   results.push({id:row.id,status:state.status,events:[],hold:state.holdReason,persistence:'UNCHANGED'});continue;
  }
  const saved=await data(db.rpc('advance_ai_opportunity',{p_opportunity_id:row.id,p_plan_hash:row.plan_hash,p_expected_version:row.version,p_state:advanced.state,p_events:advanced.events}),'AI_OPPORTUNITY_STATE_COMMIT_UNAVAILABLE');
  if(saved?.state!=='SAVED'){results.push({id:row.id,status:saved?.state??'HELD'});continue;}
  await publish(row);
  // Persisted source admission is mandatory; the execution projection has its own current account authorization.
  const executionSource=plan.origin==='AI_ORIGIN'||plan.source.source===BYBIT_SOURCE&&plan.source.provider==='BYBIT'&&plan.source.instrumentType==='USDT_PERPETUAL'&&plan.decision?.schema==='bybit-decision/v1';
  if(executionSource&&entriesAllowed&&advanced.state.status==='ACTIVE'&&row.mode==='PUBLISH'){
   const projection=await data(db.rpc('project_ai_opportunity_for_execution',{p_opportunity_id:row.id,p_plan_hash:row.plan_hash}),'AI_OPPORTUNITY_EXECUTION_PROJECTION_UNAVAILABLE');
   const n=typeof projection==='number'?projection:Number(projection?.projected_count??projection?.projected??0);if(Number.isInteger(n)&&n>0)projected+=n;
  }
  results.push({id:row.id,status:advanced.state.status,events:advanced.events.map(e=>e.type),hold:advanced.state.holdReason});
 }catch(error){results.push({id:row.id,status:'HELD',reason:code(error)});}}
 // Existing lifecycles share the provider cooldown and native windows, but a
 // partial tracker never resets scanner health. Persist a new failure before
 // any downstream account admission can ask for its own fresh source quote.
 const failed=queue.receipt.failures>(prior?.failures??0);
 let unsavedProviderHold=false;
 if(Object.keys(windows.changed).length||failed){
  try{await data(db.rpc('save_ai_market_context',{p_windows:windows.changed,p_health:failed?{BYBIT:{...queue.receipt,status:'DEGRADED'}}:{}}),'AI_MARKET_RECEIPT_FAILED');}
  catch(error){unsavedProviderHold=failed;results.push({status:'HELD',reason:code(error)});}
 }
 try{if(projected>0&&options.drain&&!unsavedProviderHold)await options.drain(projected);}finally{await messages.join();}
 return {results,projected};
}
