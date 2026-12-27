import {forexDiscoveryWindow,quoteGroups} from './vip-dispatch.ts';
import {nativeFxPolicy} from './forex-entries.ts';
import {operatingHorizon,rangeHold} from './operating-horizon.ts';
import {entryHold,shortlisted} from './vip-focus.ts';
import {deferRoutineReview} from './vip-review-budget.ts';
import {evaluateSetup, hourlyChanges, rankedQueue, fairReviews, paperOnly} from './ranked-vip.ts';
import {ownerBookShape,ownerVipCandidates} from './owner-vip-candidates.ts';
import {ownerMethod,methodIds} from './owner-vip-methods.ts';
import {extendHours} from './strategy-prospects.ts';
import {createDemoPreflight} from './strategy-demo-preflight.ts';
import {LAB_METHODS} from './strategy-lab.ts';
import {SHADOW_METHODS} from './strategy-shadow.ts';
import {auditPaperModes} from './strategy-shadow-audit.ts';
import {paperRows,type PaperDiagnostic,type PaperIdea,type PaperRow} from './strategy-prospects.ts';
import {comparisonRows,type Comparisons} from './strategy-specialist.ts';
import {recentViews,reviewFocus} from './strategy-track-review.ts';
import {intradayPressure,needsReversalReview} from './intraday-pressure.ts';
import {scanBinanceRecovery,recoveryOrder} from './strategy-binance-recovery.ts';
import {costHeadroomBps,nativeFeesBps,nativeSlippageBps} from './strategy-blocks.ts';
import {learningPriority} from './strategy-learning.ts';
import {alignStrategyStop,spaceCryptoSetup} from './strategy-spacing.ts';
import {intradayExit} from './strategy-intraday-exit.ts';
import {cryptoSignalConfirmation} from './crypto-signal-confirmation.ts';
import {bybitDiscoveryCached,bybitDiscoveryStart,rollBybitDiscoveryWindow} from './bybit-discovery-rollup.ts';
import {signalWakeup} from './signal-wakeup.ts';
import {AI_FRAME_MS,aiOpportunityHash,canonicalAiValue,verifyAiOpportunityPlanHash,type AiOpportunityPlan} from './ai-opportunity-contract.ts';
import {activeAiOpportunityPolicy,type AiOpportunityPolicy} from './ai-opportunity-generation.ts';
import {loadAiOpportunityProgram} from './ai-opportunity-runtime.ts';
import {createAiOpportunityFeed,aiOpportunityUsesBybit,type AiRosterRow} from './ai-opportunity-feed.ts';
import {createBybitMarketReceiptCheckpoint} from './shared-bybit-market-context.ts';
import {loadAiConsumerCatalog} from './ai-consumer-catalog.ts';
import {loadAiConsumerDemand} from './ai-consumer-demand.ts';
import {getAiConsumerProfile,AI_CONSUMER_PROFILE_BINDING_SCHEMA,type AiConsumerCatalog,type AiConsumerScope} from './ai-consumer-profiles.ts';
import {parseAiOpportunitySourceUse,sameAiOpportunitySourceUse} from './ai-source-use.ts';
import {CandleWindows,PublicMarketQueue} from './opportunity-transport.ts';
import {BYBIT_SOURCE,BYBIT_BASIS,BYBIT_IDENTITY,type BybitBook} from './bybit-opportunity-market.ts';
import {initialAiOpportunityState,initialStrategyGptOpportunityState,type AiOpportunityEvent,type StrategyGptCostProof} from './ai-opportunity-lifecycle.ts';
import {discoverStrategyCandidates,admitStrategyCandidate,strategyCandidateHash,type StrategyCandidate,type StrategyTrack,type StrategyQuote,type StrategyAdmissionPolicy,type StrategyAdmission} from './strategy-gpt-candidates.ts';
import {type CurrentSetup,validateStrategyContextResponse,buildStrategyContextInput,generateStrategyContext,reviewStrategyCandidate} from './strategy-gpt-context.ts';
import type {ScannerObservation} from './scanner-observation.ts';
import {boundSignalCandidates,type SignalRuntimeSettings} from './signal-runtime-settings.ts';
import {createConfiguredSignalForexReader} from './signal-forex-settings.ts';
import {observedSignalForexQuote,type SignalForexReader} from './signal-forex-feed.ts';
import {crossesForexWeekend,forexWeekendEntryAllowed} from './forex-weekend-policy.ts';

const iso=(n:number)=>new Date(n).toISOString();
const failCode=(e:unknown)=>e instanceof Error&&/^[A-Z][A-Z0-9_:.-]{3,160}$/.test(e.message)?e.message:'STRATEGY_GPT_RUNTIME_UNAVAILABLE';
const result=async(q:any,reason:string)=>{const r=await q;if(r.error)throw Error(reason);return r.data;};
type ContextRun={id:string;input_hash:string;policy_version:number;input:any;response:any;created_at:string};
type PaperCapture={methods:number;proposed:number;inserted:number|null;coverage:PaperDiagnostic};
const capture=(methods:number):PaperCapture=>({methods,proposed:0,inserted:null,coverage:{}});
export interface StrategyGptPass {
 status:'OFF'|'HELD'|'COMPLETE';reason?:string;created:number;confirmed:number;candidates:number;candles:number;
 binanceRecovery?:{checked:number;patterns:number;prioritized:number;status:string};
 market?:{ownerVip?:{methods:number;crypto:boolean;forex:boolean;raw:number;priced:number;reviewed:number;independent:boolean;qualified:number;localHolds:number;created:number;expired:number;booksMissing:number};paper?:ReturnType<typeof auditPaperModes>&{primary:PaperCapture;shadow:PaperCapture};calls:Record<string,number>;limit:string|null;sharedQuotes:number;priceChecks:number;recovered:number};
 ranked?:Record<'forex'|'crypto',{priced:number;eligible:number;approved:number;qualified:number;created:number;paperOnly:number}>;
 coverage:{requested:number;available:number;failed:string[];feeds?:{crypto:number;forex:number;zeroAtr:string[]}};
 holds:Record<string,number>;context:{state:string;reason?:string;paidAttempted?:boolean};
}
/** One new quote may rescue a near miss. The old range and the new
 * economics must both pass. Nothing reopens a closed or expired setup. */
export function nearStrategyEntry(c:StrategyCandidate,a:StrategyAdmission){
 const {entryLow:lo,entryHigh:hi,entryPrice:p}=a;
 if(a.eligible||lo===null||hi===null||p===null||!(lo>0&&lo<=hi)||!a.reasons.includes('STRATEGY_OUTSIDE_ENTRY_RANGE')||
    a.reasons.some(r=>!['STRATEGY_OUTSIDE_ENTRY_RANGE','STRATEGY_ADVERSE_ENTRY_LIMIT','STRATEGY_NET_REWARD_LIMIT'].includes(r)))return false;
 const gap=c.side==='buy'?p-hi:lo-p;
 return gap>0&&gap<=.5*c.atr;
}
/** A smaller spread can repair a cost-only miss only if even one tick
 * of spread leaves sufficient room. Never worsen the entry to pass. */
export function recoverableScalpSpread(c:StrategyCandidate,a:StrategyAdmission,reasons:string[]){
 if(c.market!=='crypto'||c.track!=='SCALP'||!a.eligible||!a.entryPrice||!a.evidence||
    reasons.length!==1||reasons[0]!=='CRYPTO_SCALP_COST_OVER_HALF_STOP')return false;
 const {quote,policy}=a.evidence;
 const fixed=a.entryPrice*(policy.roundTripFeeBps+policy.slippageBps+policy.fundingBps)/10000;
 const minimum=fixed+quote.tickSize*policy.spreadReserveFraction;
 return quote.ask-quote.bid>quote.tickSize*1.5&&
   (c.side==='buy'?1:-1)*(a.entryPrice-c.stop)>=2*minimum;
}
const heldAdmission=(reason:string):StrategyAdmission=>({eligible:false,reasons:[reason],entryPrice:null,entryLow:null,entryHigh:null,
 grossRewardR:null,netRewardR:null,spreadBps:null,modeledCostPerUnit:null,costEvidenceId:null,evidence:null});

/** Explicit reference cost scenario, shared with native source admission. It is
 * not a claim about a subscriber's negotiated fees or actual broker fills. */
export function strategyBybitCostPolicy(c:StrategyCandidate,q:BybitBook,now:number):StrategyAdmissionPolicy {
 const horizon=AI_FRAME_MS[c.timeframe]*c.maxHoldBars;
 const settlements=now+horizon<q.nextFunding?0:1+Math.floor((now+horizon-q.nextFunding)/(q.fundingMinutes*60000));
 return {roundTripFeeBps:nativeFeesBps,slippageBps:nativeSlippageBps,fundingBps:settlements*Math.abs(q.fundingRate)*10000,
  spreadReserveFraction:1,costEvidenceId:'BYBIT_REFERENCE_11BP_FEES_5BP_SLIPPAGE_V1',minimumNetRewardR:1,
  maximumSpreadBps:10,maximumAdverseAtr:0.5,quoteMaxAgeMs:15000};
}
function bybitQuote(q:BybitBook):StrategyQuote{return {sourceSymbol:q.symbol,provider:'BYBIT',identity:BYBIT_IDENTITY,
 priceBasis:BYBIT_BASIS,observedAt:q.at,bid:q.bid,ask:q.ask,tickSize:q.tick};}
export function strategyBybitMarketReasons(c:StrategyCandidate,q:BybitBook,policy:StrategyAdmissionPolicy,now:number):string[]{
 const reasons:string[]=[],price=c.side==='buy'?q.ask:q.bid,size=c.side==='buy'?q.askSize:q.bidSize;
 if(size<q.minQty||size*price<q.minValue)reasons.push('STRATEGY_ENTRY_DEPTH_LIMIT');
 if(policy.fundingBps>30)reasons.push('STRATEGY_FUNDING_COST_LIMIT');
 if(Math.abs(q.mark-price)/price>0.005)reasons.push('STRATEGY_MARK_PRICE_DIVERGENCE');
 if(!forexWeekendEntryAllowed(c.market,now,c.symbol))reasons.push('AI_FOREX_WEEKEND_CLOSED');
 if(c.track==='SWING'&&c.market==='forex'&&crossesForexWeekend(now,now+AI_FRAME_MS[c.timeframe]*c.maxHoldBars,c.symbol))reasons.push('STRATEGY_SWING_WEEKEND_RISK');
 return reasons;
}
/** Use the newest assessment covering this exact source. A newer HOLD or
 * missing review for that source is authoritative; never fall back past it. */
export function strategyContextForCandidate(candidate:StrategyCandidate,runs:readonly ContextRun[]):ContextRun|undefined{
 return runs.find(run=>Array.isArray(run.input?.observations)&&run.input.observations.some((o:any)=>
  o.symbol===candidate.symbol&&o.sourceSymbol===candidate.sourceSymbol&&o.source===candidate.source.source&&
  o.provider===candidate.source.provider&&o.identity===candidate.source.identity&&o.priceBasis===candidate.source.priceBasis));
}
function signalScopes(scopes:readonly AiConsumerScope[],runtime:SignalRuntimeSettings|undefined,catalog:AiConsumerCatalog){
 return scopes.filter(s=>s.profileId.startsWith('SIGNAL_')&&(!runtime||runtime.markets.includes(getAiConsumerProfile(s.profileId,catalog)!.market)))
  .map(({profileId,symbols})=>({profileId,symbols:[...symbols]}));
}

/** Build a truthful rule-origin plan. The paid provenance identifies the cached
 * context review; the separate candidate hash identifies who fixed the levels. */
export async function strategyOpportunityPlan(c:StrategyCandidate,o:ScannerObservation,admission:StrategyAdmission,
 run:ContextRun|undefined,review:{reason:string;rank:number;decision?:'APPROVE'|'HOLD'},program:AiOpportunityPolicy,catalog:AiConsumerCatalog,createdAt:number,rule=false):Promise<AiOpportunityPlan>{
 if(!admission.eligible||admission.entryLow===null||admission.entryHigh===null)throw Error('STRATEGY_ADMISSION_REQUIRED');
 if(rule?(!ownerMethod(c.strategyId)||program.mode!=='PUBLISH'||!review.decision||c.evidence.ownerTrial!=='vip-demo/v1'):
    !run||review.decision==='HOLD')throw Error('STRATEGY_AUTHORITY_INVALID');
 const response=run?.response,sign=c.side==='buy'?1:-1;
 const expiresAt=rule?c.entryExpiresAt:Math.min(c.entryExpiresAt,Date.parse(run!.input.contextExpiresAt));
 const candidateHash=await strategyCandidateHash(c);
 const exit=intradayExit(c,admission),fraction=exit.management.tp1Fraction;
 const reward=sign*(exit.tp1*fraction+exit.tp2*(1-fraction)-c.referenceEntry)/Math.abs(c.referenceEntry-c.stop);
 const plan:AiOpportunityPlan={schema:'ai-opportunity-plan/v1',origin:'STRATEGY_GPT',id:crypto.randomUUID(),policyVersion:program.version,
  market:c.market,symbol:c.symbol,sourceSymbol:c.sourceSymbol,timeframe:c.timeframe,track:c.track,side:c.side,
  source:{...c.source,instrumentType:c.source.source===BYBIT_SOURCE||c.source.source==='BINANCE_USDM_KLINES'?'USDT_PERPETUAL':c.market==='forex'?'FOREX_CFD':'SPOT',observationId:c.observationId,closedAt:iso(c.confirmedAt)},
  confirmation:{kind:'CLOSED_CANDLE',operator:c.side==='buy'?'ABOVE':'BELOW',price:c.referenceEntry},
  decision:{schema:c.source.source===BYBIT_SOURCE?'bybit-decision/v1':'strategy-gpt-decision/v1',entryKind:'IMMEDIATE',
   rank:rule?6:Math.min(6,Math.max(1,review.rank)),rankReason:rule?'OWNER_RULE_DEMO':review.reason.slice(0,400),rewardR:reward,maxSpreadBps:10,maxFundingBps:30,
   confirmedClose:c.referenceEntry,rankExpiresAt:iso(expiresAt)},
  entry:{kind:'CURRENT_QUOTE',maxChaseR:1},stop:c.stop,...exit,
  expiresAt:iso(expiresAt),maxHoldBars:c.maxHoldBars,setupFamily:c.setupFamily,thesis:c.thesis,
  invalidationReason:c.invalidationReason,evidenceIds:[o.id],
  consumerProfile:{schema:AI_CONSUMER_PROFILE_BINDING_SCHEMA,revision:catalog.revision,profileIds:[c.market==='crypto'?'SIGNAL_CRYPTO':'SIGNAL_FOREX']},
  collaboration:{schema:rule?'owner-rule/v1':'strategy-gpt-collaboration/v1',candidateKey:c.id,candidateHash,strategyId:c.strategyId,
   strategyVersion:c.version,contextRunId:run?.id??null,contextAsOf:run?.input.asOf??null,contextExpiresAt:run?.input.contextExpiresAt??null,
   contextDecision:rule?(run?review.decision!:'MISSING'):'APPROVE',contextReason:review.reason,candidateCreatedAt:iso(createdAt),confirmationBoundary:c.confirmationBoundary,entryLow:admission.entryLow,entryHigh:admission.entryHigh},
  provenance:{...(rule?{generationId:null,requestKey:'owner-rule:'+candidateHash,responseId:null,provider:'owner-rule' as const,
   model:null,promptVersion:'owner-rule/v1',inputHash:candidateHash,generatedAt:iso(createdAt)}:
   {generationId:response!.generationId,requestKey:response!.requestKey,responseId:response!.responseId,provider:'openai' as const,
    model:response!.model,promptVersion:response!.promptVersion,inputHash:run!.input_hash,generatedAt:response!.generatedAt}),
   policyHash:await aiOpportunityHash(program),sourceHash:await aiOpportunityHash(o),planHash:''}};
 plan.provenance.planHash=await aiOpportunityHash(plan);
 if(!await verifyAiOpportunityPlanHash(plan))throw Error('STRATEGY_PLAN_HASH_INVALID');
 return plan;
}

// Read-only, prospective comparison. An unprofitable target stays put.
// No study fields travel to the strategy plan, execution jobs or customers.
export function widerScalpObservation(c:StrategyCandidate,o:ScannerObservation,q:StrategyQuote,
 policy:StrategyAdmissionPolicy,actual:StrategyAdmission,book:BybitBook){
 if(c.evidence.trigger==='EARLY_SCALP_PULLBACK')return;
 if(c.market!=='crypto'||c.track!=='SCALP'||c.evidence.spacingModel!=='range-wick/v1'||!actual.evidence)return;
 const stop=Number(c.evidence.originalStop);
 if(!(stop>0))return;
 const raw=spaceCryptoSetup({...c,stop},o.bars);
 const wider=alignStrategyStop({...raw,stop:raw.stop+(c.side==='buy'?-1:1)*c.atr*.5},q.tickSize);
 const now=actual.evidence.evaluatedAt;
 const test=admitStrategyCandidate(wider,q,policy,now);
 const reasons=[...test.reasons,...strategyBybitMarketReasons(wider,book,policy,now),
  ...cryptoSignalConfirmation(wider,o.bars,test)];
 return {schema:'scalp-extra-half-atr/v1',stop:wider.stop,eligible:reasons.length===0,
  netRewardR:test.netRewardR,reasons};
}

/** Every scheduled pass scans closed bars. Paid context refresh happens AFTER
 * admissions, so a current setup never waits for a new model response. */
export async function discoverStrategyGptOpportunities(db:any,options:{rankedVip?:boolean;now?:()=>number;sleep?:(ms:number)=>Promise<void>;fetcher?:typeof fetch;forexReader?:SignalForexReader;
 runtime?:SignalRuntimeSettings;generate?:typeof generateStrategyContext;notify?:()=>Promise<unknown>;drain?:()=>Promise<void>}={}):Promise<StrategyGptPass>{
 const clock=options.now??Date.now,now=clock(),out:StrategyGptPass={status:'COMPLETE',created:0,confirmed:0,candidates:0,candles:0,
  coverage:{requested:0,available:0,failed:[]},holds:{},context:{state:'CACHED'}};
 const hold=(reason:string)=>{out.holds[reason]=(out.holds[reason]??0)+1;};
 const messages=signalWakeup(options.notify,()=>hold('AI_PUBLICATION_WORKER_UNAVAILABLE'));
 const execution=signalWakeup(options.drain,()=>hold('AI_EXECUTION_DRAIN_UNAVAILABLE'));
 const research:Promise<void>[]=[];
 let backupWork:Promise<void>|undefined;
 let finishStats:(()=>void)|undefined,refreshClaim:any,saveLateMarketReceipt:(()=>Promise<void>)|undefined;
 try{
  const {program,roster}=await loadAiOpportunityProgram(db);
  if(options.rankedVip&&program.mode==='SHADOW')return {...out,status:'HELD',reason:'OPERATIONS_ONLY_NO_SHADOW'};
  const ranked=options.rankedVip===true&&program.mode==='PUBLISH',shortlist=rankedQueue();
  const counters=()=>({priced:0,eligible:0,approved:0,qualified:0,created:0,paperOnly:0});
  if(ranked)out.ranked={crypto:counters(),forex:counters()};
  if(program.strategy_gpt_enabled!==true||!activeAiOpportunityPolicy(program,now))return {...out,status:'OFF',reason:'STRATEGY_GPT_DISABLED'};
  if(options.runtime&&(options.runtime.lane==='OFF'||options.runtime.lane!==program.mode))return {...out,status:'HELD',reason:'SIGNAL_RUNTIME_PROGRAM_PAUSED_OR_MISMATCHED'};
  if(parseAiOpportunitySourceUse(program.source_use).kind!=='COMMERCIAL')return {...out,status:'HELD',reason:'STRATEGY_GPT_COMMERCIAL_SIGNAL_SCOPE_REQUIRED'};
  const catalog=await loadAiConsumerCatalog(db),demand=await loadAiConsumerDemand(db,program,roster,catalog),scopes=signalScopes(demand.scopes,options.runtime,catalog);
  if(!scopes.length)return {...out,status:'HELD',reason:'STRATEGY_GPT_NO_SIGNAL_DEMAND'};
  const tracks:StrategyTrack[]=[...(program.scalp_enabled&&program.frames.includes('5m')?['SCALP' as const]:[]),...(program.intraday_enabled&&program.frames.includes('15m')?['INTRADAY' as const]:[]),...(program.swing_enabled&&program.frames.includes('1h')?['SWING' as const]:[])];
  if(!tracks.length)return {...out,status:'HELD',reason:'STRATEGY_GPT_NO_TRACKS'};
  const enabled=roster.filter(r=>r.enabled&&program.enabled_markets.includes(r.market)&&scopes.some(s=>s.symbols.includes(r.symbol)&&getAiConsumerProfile(s.profileId,catalog)?.market===r.market));
  const eligible=enabled.filter(r=>forexWeekendEntryAllowed(r.market,now,r.symbol));
  for(const row of enabled)if(!forexWeekendEntryAllowed(row.market,now,row.symbol))hold('AI_FOREX_WEEKEND_CLOSED');
  const rotate=(market:string)=>{const rows=eligible.filter(r=>r.market===market).sort((a,b)=>a.position-b.position),offset=rows.length?Math.floor(now/300000)%rows.length:0;return rows.slice(offset).concat(rows.slice(0,offset));};
  const crypto=rotate('crypto'),fx=rotate('forex'),interleaved=Array.from({length:Math.max(crypto.length,fx.length)},(_,i)=>[crypto[i],fx[i]].filter(Boolean)).flat();
  const bounded=options.runtime?boundSignalCandidates(interleaved.map(row=>({row})),options.runtime).map(x=>x.row):interleaved;
  const rows=bounded.slice(0,program.max_symbols_per_pass);
  out.coverage.requested=rows.length;
  const native=rows.filter(r=>aiOpportunityUsesBybit(r,{bybit:program.bybit_first}));
  const sleep=options.sleep??((ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms)));
  const rollover=native.length>1&&now%900000<90000;
  const firstRead=bybitDiscoveryStart(now);
  // Hydrate after the initial rollover burst to pick up closes and cooldowns
  // committed by the lifecycle worker. Reserve the last second for the RPC.
  // Keep mixed feeds concurrent and leave later recovery passes alone.
  if(rollover&&native.length>=4&&native.length===rows.length){
   const wait=firstRead-1000-clock();
   if(wait>0)await sleep(wait);
  }
  let market:any=null,nativeFailure:string|null=null;
  if(native.length){
   try{market=await result(db.rpc('ai_market_context',{p_symbols:native.map(r=>r.source_symbol)}),'AI_MARKET_CONTEXT_REQUIRED');
    if(!sameAiOpportunitySourceUse(program.source_use,market?.sourceUse)||market?.rights?.BYBIT!==true)nativeFailure='MARKET_COMMERCIAL_PERMISSION_REQUIRED';
   }catch(error){nativeFailure=failCode(error);}
  }
  // The roster and paid review scope stay intact. Give same-slot recovery
  // candidates the first native reads before another possible throttle.
  const hint=market?.rights?.BINANCE===true&&!nativeFailure?market?.health?.BINANCE?.recovery:undefined;
  // Twelve 5m slots per hour otherwise start every hourly scan on the
  // same subset of a ten-symbol roster. Rotate only the network priority.
  const shift=rollover&&now%3600000<90000?Math.floor(now/3600000)%native.length:0;
  const ordered=recoveryOrder(native.slice(shift).concat(native.slice(0,shift)),hint,now);
  const permittedRows=nativeFailure?rows.filter(r=>!aiOpportunityUsesBybit(r,{bybit:program.bybit_first})):recoveryOrder(rows,hint,now);
  if(nativeFailure){out.coverage.failed=native.map(r=>r.symbol+':'+nativeFailure);hold(nativeFailure);
   if(!permittedRows.length)return {...out,status:'HELD',reason:nativeFailure};}
  const stats:NonNullable<StrategyGptPass['market']>={calls:{},limit:null,sharedQuotes:0,priceChecks:0,recovered:0};
  const read:typeof fetch=async(...args)=>{
   const res=await (options.fetcher??fetch)(...args);
   if(res.status===429)stats.limit='HTTP_429';
   return res;
  };
  const windows=new CandleWindows(market?.windows??{}),queue=new PublicMarketQueue('BYBIT',read,clock,market?.health?.BYBIT,options.sleep);
  if(native.length&&!nativeFailure){
   stats.calls=queue.receipt.calls;
   out.market=stats;
   finishStats=()=>{
    if(queue.receipt.reason==='MARKET_RATE_LIMIT'&&!stats.limit)
     stats.limit=queue.receipt.weight?'BYBIT_10006':'PRIOR_COOLDOWN';
   };
  }
  // Multiple frames roll over together here. The lifecycle worker also
  // checks open signals at these boundaries, with first access to the feed.
  if(rollover||native.length>=4)queue.paceDiscoveryCandles();
  const frames=(['5m','15m','1h'] as const).filter(f=>f==='1h'||program.frames.includes(f));
  // Stagger symbols as well as requests when many intervals close together.
  // Share one wait for all three frames. Keep the existing queue, server
  // cooldown, and unpaced executable quotes. No additional reads.
  const ready=new Map<AiRosterRow,Promise<void>>();
  if(rollover&&native.length>=4&&clock()>=queue.receipt.blockedUntil){
   // Avoid the initial quarter-hour burst. A recovery pass has already
   // waited for the circuit and keeps its original, faster pacing.
   const at=clock(),offset=Math.max(0,firstRead-at),recovery=now%900000>=60000;
   ordered.filter(row=>!bybitDiscoveryCached(market?.windows,row.source_symbol,frames,at)).forEach((row,i)=>{
    const delay=offset+(recovery?Math.min(i*420,5500):Math.min(i*540,6400));
    if(delay>0)ready.set(row,sleep(delay));
   });
  }
  const reader=createAiOpportunityFeed(db,{queue,windows,bybit:program.bybit_first,requireForexQuote:true,now,clock,fetcher:options.fetcher,forexReader:options.forexReader});
  const loaded=await Promise.all(permittedRows.flatMap(row=>frames.map(async frame=>{
   if(ready.has(row))await ready.get(row);
   // Deduplicate the 5m request, including catch-up after a missed close.
   // Use the current clock again after I/O to reject stale or shifted bases.
   const at=clock(),width=AI_FRAME_MS[frame];
   if(frame!=='5m'&&frames.includes('5m')&&native.includes(row)&&
      (at%width<300000||market?.windows?.['BYBIT:'+row.source_symbol+':'+frame]?.open===at-at%width-width)){
    const base=await reader.load(row,'5m');
    // Flat FX candles may still complete a higher frame. The native rollup
    // validates the full history; no quiet 5m observation becomes tradable.
    if(!base.error||(row.market==='forex'&&base.error==='BYBIT_OBSERVATION_INVALID'&&!base.feed.error))
     await rollBybitDiscoveryWindow(market?.windows,windows,row.source_symbol,frame,clock());
   }
   return {row,frame,value:await reader.load(row,frame)};
  })));
  const observations=loaded.flatMap(x=>x.value.observation?[x.value.observation]:[]);
  out.candles=loaded.reduce((n,x)=>n+x.value.feed.bars.length,0);
  out.coverage.available=new Set(observations.map(o=>o.sourceSymbol)).size;
  // A genuine flat Forex history can still track a position. Only classify
  // a rejected 5m observation as quiet when all fourteen true ranges are zero.
  const scanned={crypto:new Set<string>(),forex:new Set<string>()},zeroAtr:string[]=[];
  const failed=new Set<AiRosterRow>();
  for(const {row,frame,value:{feed,error,observation}} of loaded){
   if(observation)scanned[row.market].add(row.symbol);
   if(!error)continue;
   if(error==='BYBIT_OBSERVATION_INVALID'&&row.market==='forex'&&frame==='5m'&&!feed.error&&
      feed.provider==='BYBIT'&&feed.identity===BYBIT_IDENTITY&&feed.sourceSymbol===row.source_symbol&&feed.bars.length>=15){
    const prior=feed.bars.slice(-15),last=Math.floor(Date.parse(feed.observedAt)/300000)*300000;
    if(prior.every((b,i)=>b.at===last-(14-i)*300000&&
       (i===0||(b.high===prior[i-1].close&&b.low===prior[i-1].close)))){
     scanned.forex.add(row.symbol);zeroAtr.push(row.symbol+':5m');hold('BYBIT_ZERO_ATR');
     continue;
    }
   }
   failed.add(row);out.coverage.failed.push(row.symbol+':'+frame+':'+error);
  }
  out.coverage.feeds={crypto:scanned.crypto.size,forex:scanned.forex.size,zeroAtr};
  if(native.length&&!nativeFailure){if(observations.some(o=>o.source===BYBIT_SOURCE))queue.healthy(Math.max(...observations.filter(o=>o.source===BYBIT_SOURCE).map(o=>o.closedAt)));
   await result(db.rpc('save_ai_market_context',{p_windows:windows.changed,p_health:{BYBIT:{...queue.receipt,status:out.coverage.failed.length||queue.receipt.reason?'DEGRADED':queue.healthyStatus()}}}),'AI_MARKET_RECEIPT_FAILED');
   // Fresh entry books are read after the candle checkpoint. Flush their
   // failures even if a later admission/context operation exits early. Only
   // unsaved calls count again; the atomic database merge retains other holds.
   saveLateMarketReceipt=createBybitMarketReceiptCheckpoint(db,queue,()=>out.coverage.failed.length||queue.receipt.reason?'DEGRADED':queue.healthyStatus());
  }
  if(!nativeFailure&&market?.rights?.BINANCE===true&&out.coverage.failed.length&&queue.receipt.reason){
   const missing=native.filter(r=>failed.has(r));
   backupWork=scanBinanceRecovery({licensed:true,primary:queue.receipt,prior:market.health?.BINANCE,
    rows:missing,tracks,now,clock,fetcher:options.fetcher??fetch}).then(async receipt=>{
     if(!receipt)return;
     const {checked,patterns,priority}=receipt.recovery;
     out.binanceRecovery={checked,patterns,prioritized:priority.length,status:receipt.status};
     await result(db.rpc('save_ai_market_context',{p_windows:{},p_health:{BINANCE:receipt}}),'BINANCE_RECOVERY_RECEIPT_FAILED');
    }).catch(()=>{hold('BINANCE_RECOVERY_UNAVAILABLE');});
  }
  const contextRows:ContextRun[]=await result(db.from('ai_opportunity_runs').select('id,input_hash,policy_version,input,response,created_at')
   .eq('input->>schema','strategy-gpt-context/v1').eq('policy_version',program.version).eq('status','COMPLETE')
   .gt('created_at',iso(now-2700000)).order('created_at',{ascending:false}).limit(4),'STRATEGY_CONTEXT_READ_UNAVAILABLE');
  const context=contextRows[0];
  const demo=createDemoPreflight(db,program.mode==='PUBLISH'&&program.source_use?.kind==='COMMERCIAL'&&market?.rights?.BINANCE===true&&!nativeFailure&&
   (market?.health?.BINANCE?.blockedUntil??0)<=clock(),options.fetcher??fetch,clock);
  const triggerFrames=new Set<string>(tracks.map(track=>track==='SCALP'?'5m':track==='INTRADAY'?'15m':'1h'));
  const misses:{candidate:StrategyCandidate;reason:string}[]=[];
  const discoveryInputs=ranked?loaded.flatMap(({value:{observation:o,feed}})=>o?[forexDiscoveryWindow(o,feed)]:[]):observations;
  const found=discoveryInputs.filter(o=>triggerFrames.has(o.frame)).flatMap(o=>{const discovery=discoverStrategyCandidates(o,{now:clock(),tracks,rankedVip:ranked});
   for(const d of discovery.diagnostics)if(d.status==='HELD')hold(d.reason);
   return discovery.candidates.flatMap(raw=>{
    try{return [{candidate:spaceCryptoSetup(ranked?operatingHorizon(raw,catalog):raw,o.bars),observation:o}];}
    catch(e){misses.push({candidate:raw,reason:failCode(e)});hold(failCode(e));return [];}
   });});
  out.candidates=found.length;
  const prepared=await Promise.all(found.map(async x=>{const current=strategyContextForCandidate(x.candidate,contextRows);return {...x,context:current,
   review:current?await reviewStrategyCandidate(x.candidate,current,current.input,current.response,clock()):{decision:'HOLD' as const,reason:'STRATEGY_CONTEXT_MISSING',rank:40}};}));
  // Independent per-market ordering prevents a busy crypto pool starving Forex.
  // An already qualified intraday thesis takes the first opportunity on its
  // symbol. Continue evaluating other tracks when it fails admission.
  const priority=(c:StrategyCandidate)=>c.track==='INTRADAY'?0:c.track==='SWING'?1:2;
  const rank=(x:typeof prepared[number])=>x.review.rank-learningPriority(x.context?.input?.learning,x.candidate,now);
  // Give current approvals a chance before recording comparison-only quotes.
  // All candidates are still quoted, reviewed again and recorded. Headroom
  // orders otherwise equal choices and cannot grant or remove permission.
  const extra=(c:StrategyCandidate)=>Number(['VALUE_RETEST','CHANNEL_RETEST','EARLY_SCALP_PULLBACK'].includes(String(c.evidence.trigger)));
  prepared.sort((a,b)=>extra(a.candidate)-extra(b.candidate)||Number(b.review.decision==='APPROVE')-Number(a.review.decision==='APPROVE')||
   a.candidate.market.localeCompare(b.candidate.market)||priority(a.candidate)-priority(b.candidate)||
   rank(a)-rank(b)||b.review.rank-a.review.rank||
   costHeadroomBps(b.candidate)-costHeadroomBps(a.candidate)||a.candidate.id.localeCompare(b.candidate.id));
  // A review refresh used to finish after the last opportunity to consider
  // this candle. Keep the fast path, then give *only* as-yet unadmitted,
  // locally qualified candidates to this pass's normally scheduled review.
  const pending=new Map<string,{item:typeof prepared[number];row:CurrentSetup;priorHold:string;tick:number}>();
  const books=new Map<string,BybitBook>(),taken=new Set<string>();
  type ReturnCheck={item:typeof prepared[number];first:StrategyAdmission;hash:string;tick:number;at:number;spreadHold?:string};
  const checks=new Map<string,ReturnCheck>();
  const assess=async(items:typeof prepared,second=false,recheck?:ReturnCheck)=>{
  for(const item of items){
   const {observation:o,context}=item;let c=item.candidate,review=item.review;
   let admission=heldAdmission('STRATEGY_QUOTE_UNAVAILABLE'),book:BybitBook|undefined,quote:StrategyQuote|undefined,policy:StrategyAdmissionPolicy|undefined;

   const createdAt=clock();
   const trial=ownerMethod(c.strategyId)?stats.ownerVip:undefined;
   if(ownerMethod(c.strategyId)&&(!trial?.[c.market]||createdAt>=c.confirmedAt+90000)){
    if(trial)trial.expired++;hold('OWNER_DEMO_SCOPE_OR_FRESHNESS_REQUIRED');continue;
   }
   const independent=!ranked&&trial?.independent===true;
   const quarantined=ranked&&(paperOnly.has(c.strategyId)||!shortlisted(c.market,c.sourceSymbol,c.strategyId,c.timeframe));
   if(quarantined){
    if(out.ranked)out.ranked[c.market].paperOnly++;
    hold('VIP_METHOD_INACTIVE');continue;
   }
   if(!quarantined&&(independent||review.decision==='APPROVE'))demo.start(c);
   try{
    if(c.source.source===BYBIT_SOURCE){
     // Only comparison reads can share a very recent same-pass quote.
     const prior=books.get(c.sourceSymbol);
     if(!independent&&!second&&!recheck&&review.decision!=='APPROVE'&&prior&&prior.at>=c.confirmedAt&&createdAt>=prior.at&&createdAt-prior.at<=1000){
      book=prior;stats.sharedQuotes++;
     }else{
      book=await reader.bybit.quote(c.sourceSymbol,true);books.set(c.sourceSymbol,book);
     }
     quote=bybitQuote(book);c=alignStrategyStop(c,quote.tickSize);policy=strategyBybitCostPolicy(c,book,clock());
     if(ranked)policy=nativeFxPolicy(c,policy);
    }
    else if(c.source.source==='SIGNAL_FOREX_READER'){
     const forex=options.forexReader??await createConfiguredSignalForexReader(db,{now:clock(),clock,fetcher:options.fetcher});
     if(forex.configurationError)throw Error(forex.configurationError);
     const q=forex.freshQuote?await forex.freshQuote(c.sourceSymbol,c.timeframe):
      observedSignalForexQuote(forex,await forex.load(c.sourceSymbol,c.timeframe,64),c.sourceSymbol,clock());
     const costs=program.strategy_gpt_forex_costs;
     if(!costs)throw Error('STRATEGY_FOREX_COST_POLICY_REQUIRED');
     quote={sourceSymbol:c.sourceSymbol,provider:q.provider,identity:q.identity,priceBasis:q.priceBasis,observedAt:Date.parse(q.observedAt),bid:q.bid,ask:q.ask,
      tickSize:c.symbol.endsWith('JPY')?0.001:c.symbol.startsWith('XAU')?0.01:0.00001};
     policy={...costs,spreadReserveFraction:c.side==='buy'?0:1,minimumNetRewardR:1,maximumSpreadBps:10,maximumAdverseAtr:0.5,quoteMaxAgeMs:30000};
    }else throw Error('STRATEGY_SOURCE_QUOTE_UNSUPPORTED');
    if(trial&&c.strategyId==='BOOK_SUPPORTED_REVERSAL'&&
       !ownerVipCandidates(o,clock(),book).some(x=>x.id===c.id)){
     hold('OWNER_DEMO_BOOK_CONFIRMATION_LOST');continue;
    }
    if(second){
     const row=pending.get(c.id)?.row;
     if(!row||!context||!(quote.observedAt>row.quotedAt&&quote.observedAt>=Date.parse(context.response.generatedAt))||
        clock()>=c.confirmedAt+90000||quote.tickSize!==pending.get(c.id)?.tick||c.stop!==row.stop)continue;
    }
    admission=admitStrategyCandidate(c,quote,policy,clock());
    if(book){const reasons=strategyBybitMarketReasons(c,book,policy,clock());if(reasons.length)admission={...admission,eligible:false,reasons:[...admission.reasons,...reasons]};}
   }catch(e){admission=heldAdmission(failCode(e));}
   if(recheck&&(!admission.eligible||!quote||!book||!context||quote.observedAt<=recheck.at||
      quote.tickSize!==recheck.tick||admission.entryPrice===null||admission.entryPrice<recheck.first.entryLow!||
      admission.entryPrice>recheck.first.entryHigh!||clock()>=c.confirmedAt+90000))continue;
   if(recheck?.spreadHold&&(!admission.entryPrice||!recheck.first.entryPrice||
      (c.side==='buy'?1:-1)*(admission.entryPrice-recheck.first.entryPrice)>0))continue;
   // Never freeze an unpriced stop under the same candle key. A later
   // valid quote may still arrive before the original entry expiry.
   if((trial||c.evidence.spacingModel==='range-wick/v1')&&!c.evidence.stopTick){misses.push({candidate:c,reason:admission.reasons[0]??"STRATEGY_QUOTE_UNAVAILABLE"});admission.reasons.forEach(hold);continue;}
   if(context&&admission.entryPrice!==null)review=await reviewStrategyCandidate(c,context,context.input,context.response,clock(),admission.entryPrice);
   // Keep market eligibility intact so the comparison worker can still
   // score held setups. A local hold cannot manufacture a model approval.
   // Exact-setup review is available only on the normal paid cycle. A
   // later price retry cannot stand in for review of the closed reversal.
   const pressure=intradayPressure(o);
   const reversal=needsReversalReview(c,pressure);
   const focus=reviewFocus(c,o.bars,admission.modeledCostPerUnit,admission.entryPrice);
   const needsReview=reversal||!!focus;
   const confirmation=admission.eligible&&c.market==='crypto'&&(c.track!=='SWING'||focus)
    ?{schema:'crypto-signal-confirmation/v1',contextDecision:review.decision,
      reasons:cryptoSignalConfirmation(c,o.bars,admission)}:null;
   if(confirmation&&reversal&&!pressure)confirmation.reasons.push('CRYPTO_CONFIRMATION_HISTORY_REQUIRED');
   const revisit=!independent&&!!confirmation&&!confirmation.reasons.length&&needsReview&&!second&&review.decision==='APPROVE';
   if(revisit)confirmation.reasons.push(focus==='OPPOSED_SCALP'?'CRYPTO_SCALP_CURRENT_REVIEW_REQUIRED':
     focus==='FOUR_HOUR_PULLBACK'?'CRYPTO_SWING_CURRENT_REVIEW_REQUIRED':
     focus==='INSIDE_PULLBACK'?'CRYPTO_PULLBACK_CURRENT_REVIEW_REQUIRED':'CRYPTO_INTRADAY_CURRENT_REVIEW_REQUIRED');
   if(!independent&&confirmation?.reasons.length&&review.decision==='APPROVE'){
    review={...review,decision:'HOLD',reason:confirmation.reasons[0]};
   }
   // Compare the wider scalp before looking at outcomes. Keep the immutable
   // price levels, quote, primary decision and provider instructions separate.
   const study=!ranked&&quote&&policy&&book&&c.track==='SCALP'&&c.market==='crypto'
    ?widerScalpObservation(c,o,quote,policy,admission,book):undefined;
   const candidateHash=await strategyCandidateHash(c);
   if(recheck&&(candidateHash!==recheck.hash||review.decision!=='APPROVE'||clock()>=c.confirmedAt+90000))continue;
   if(trial&&!second&&!recheck){
    if(admission.eligible)trial.priced++;
    if(review.decision==='APPROVE')trial.reviewed++;
   }
   const qualified=independent&&admission.eligible&&!confirmation?.reasons.length&&!!book;
   if(qualified)trial!.qualified++;
   else if(independent&&admission.eligible)trial!.localHolds++;
   const preflight=!quarantined&&admission.eligible&&(independent?qualified:review.decision==='APPROVE')&&book?await demo.snapshot(c,book,admission,policy!):null;
   let record:any;
   try{record=await result(db.rpc('record_strategy_gpt_candidate',{p_candidate_key:c.id,p_candidate_hash:candidateHash,p_candidate:c,
    p_candidate_canonical:canonicalAiValue(c),p_observation:o,p_observation_canonical:canonicalAiValue(o),p_admission:{...admission,marketEvidence:book??null,
     ...(independent?{ownerRule:{schema:'owner-rule/v1',qualified,policyVersion:program.version,sourceUse:program.source_use,
       gpt:context?review.decision:'MISSING',reasons:confirmation?.reasons??[]}}:{}),...(preflight?{preflight}:{}),
     ...(pressure?{intraday:{schema:'intraday-review/v1',pressure,needsReview,sameScan:second}}:{}),...(study?{widerScalp:study}:{}),...(confirmation?{confirmation}:{})},
    p_context_run_id:context?.id??null,p_context_decision:review.decision,p_context_reason:review.reason}),'STRATEGY_CANDIDATE_RECEIPT_FAILED');}
   catch(e){misses.push({candidate:c,reason:failCode(e)});hold(failCode(e));continue;}
   if(record?.opportunity_id)taken.add(c.sourceSymbol);
   // Count assessments including rechecks. Created counts unique successful inserts.
   const funnel=out.ranked?.[c.market];
   if(funnel){
    if(quote&&admission.entryPrice!==null)funnel.priced++;
    if(admission.eligible)funnel.eligible++;
    if(admission.eligible&&review.decision==='APPROVE')funnel.approved++;
   }
   if(ranked&&admission.eligible){
    const reason=entryHold(c,o.bars,admission.entryPrice!,admission.netRewardR!)??
     rangeHold(c,admission.entryPrice!,intradayExit(c,admission).tp1);
    if(reason){hold(reason);continue;}
   }
   if(independent){
    if(!qualified){admission.reasons.forEach(hold);confirmation?.reasons.forEach(hold);continue;}
    if(record?.candidate_key!==c.id||record?.candidate_hash!==candidateHash||record?.context_decision!==review.decision||
       record?.context_reason!==review.reason){hold('OWNER_RULE_RECEIPT_MISMATCH');continue;}
   }
   if(!admission.eligible){
    admission.reasons.forEach(hold);
    if(!second&&!recheck&&book&&quote&&context&&review.decision==='APPROVE'&&item.review.decision==='APPROVE'&&
       record?.opportunity_id===null&&record.candidate_key===c.id&&record.candidate_hash===candidateHash&&
       record.context_decision==='APPROVE'&&nearStrategyEntry(c,admission)&&!checks.has(c.sourceSymbol)){
     checks.set(c.sourceSymbol,{item,first:admission,hash:candidateHash,tick:quote.tickSize,at:quote.observedAt});
    }
    continue;
   }
   if(!second&&!recheck&&book&&quote&&context&&item.review.decision==='APPROVE'&&confirmation?.contextDecision==='APPROVE'&&
      record?.opportunity_id===null&&record.candidate_key===c.id&&record.candidate_hash===candidateHash&&
      record.context_decision==='HOLD'&&record.context_reason===confirmation.reasons[0]&&
      recoverableScalpSpread(c,admission,confirmation.reasons)&&!checks.has(c.sourceSymbol)){
    checks.set(c.sourceSymbol,{item,first:admission,hash:candidateHash,tick:quote.tickSize,at:quote.observedAt,spreadHold:confirmation.reasons[0]});
   }
   if(!independent&&(review.decision!=='APPROVE'||!context)){
    if(!second&&!recheck&&(item.review.decision!=='APPROVE'||revisit)&&record?.opportunity_id===null&&record.candidate_key===c.id&&
       record.candidate_hash===candidateHash&&(revisit||!confirmation?.reasons.length)&&quote&&book&&admission.entryPrice&&
       admission.modeledCostPerUnit&&clock()<c.confirmedAt+90000){
     pending.set(c.id,{item,priorHold:review.reason,tick:quote.tickSize,row:{observationId:c.observationId,
      setup:[c.track,c.strategyId,c.side].join(':'),quotedAt:quote.observedAt,
      entry:admission.entryPrice,stop:c.stop,target:c.tp1,cost:admission.modeledCostPerUnit,...(focus?{focus}:{})}});
    }
    hold(review.reason);continue;
   }
   if((second||recheck||trial)&&clock()>=c.confirmedAt+90000){hold('STRATEGY_FRESH_REVIEW_LATE');continue;}
   if(record?.opportunity_id){hold('STRATEGY_CANDIDATE_ALREADY_ADMITTED');continue;}
   const publish=async()=>{
    const plan=await strategyOpportunityPlan(c,o,admission,context,review,program,catalog,createdAt,independent);
    const costProof:StrategyGptCostProof={schema:'strategy-gpt-cost-proof/v1',candidateHash,costEvidenceId:policy!.costEvidenceId,
     roundTripFeeBps:policy!.roundTripFeeBps,slippageBps:policy!.slippageBps,fundingBps:policy!.fundingBps,
     spreadReserveFraction:policy!.spreadReserveFraction,minimumNetRewardR:policy!.minimumNetRewardR};
    const state=book?initialAiOpportunityState(plan,book,clock()):initialStrategyGptOpportunityState(plan,
     {source:{...c.source,sourceSymbol:c.sourceSymbol},observedAt:iso(quote!.observedAt),bid:quote!.bid,ask:quote!.ask},costProof,clock());
    const event:AiOpportunityEvent={id:plan.id+':ACTIVE:'+quote!.observedAt,opportunityId:plan.id,planHash:plan.provenance.planHash,
     type:'ACTIVE',at:iso(quote!.observedAt),price:state.entryPrice,reason:'Closed-bar strategy confirmed; current GPT context approved; fresh source quote passed immutable entry and cost checks.',stateVersion:1};
    const unsigned=structuredClone(plan);unsigned.provenance.planHash='';
    const admitted=await result(db.rpc('admit_strategy_gpt_opportunity',{p_candidate_key:c.id,p_plan:plan,p_plan_canonical:canonicalAiValue(unsigned),p_state:state,p_event:event}),'STRATEGY_OPPORTUNITY_ADMISSION_FAILED');
    if(admitted?.allowed!==true||admitted.opportunity_id!==plan.id){hold(admitted?.reason??'STRATEGY_OPPORTUNITY_ADMISSION_UNCONFIRMED');
     return admitted?.allowed!==false||admitted.reason==='AI_OPPORTUNITY_EXISTING_SIGNAL_OCCUPIES_SYMBOL';}
    taken.add(c.sourceSymbol);
    if(recheck&&admitted.created===true){
     stats.recovered++;
     for(const reason of recheck.spreadHold?[recheck.spreadHold]:recheck.first.reasons)if(out.holds[reason]&&!--out.holds[reason])delete out.holds[reason];
    }
    if(second&&admitted.created===true){
     const reason=pending.get(c.id)?.priorHold;
     if(reason&&out.holds[reason]&&!--out.holds[reason])delete out.holds[reason];
    }
    if(admitted.created===true){if(funnel)funnel.created++;if(trial)trial.created++;out.created++;if(program.mode==='PUBLISH')out.confirmed++;}
    const queued=await result(db.rpc('publish_ai_opportunity_events',{p_opportunity_id:plan.id}),'STRATEGY_PUBLICATION_ENQUEUE_FAILED');
    if(program.mode==='PUBLISH'&&Number(queued)>0)messages.wake();
    // Only verified linear instruments enter execution. Reference FX stays
    // signal-only. Wake the existing provider rail after successful projection.
    if(plan.source.source===BYBIT_SOURCE&&plan.source.provider==='BYBIT'&&plan.source.instrumentType==='USDT_PERPETUAL'&&plan.decision?.schema==='bybit-decision/v1'){
     const added=await result(db.rpc('project_ai_opportunity_for_execution',{p_opportunity_id:plan.id,p_plan_hash:plan.provenance.planHash}),'STRATEGY_EXECUTION_PROJECTION_UNAVAILABLE');
     if(program.mode==='PUBLISH'&&Number(added)>0){
      await saveLateMarketReceipt?.();
      execution.wake();
     }
    }
    return true;
   };
   if(ranked){
    const verdict=evaluateSetup(c,o.bars,admission,hourlyChanges(observations,c),review,
      learningPriority(context?.input?.learning,c,clock()));
    if(!verdict.score||!quote||!policy||!context){hold(verdict.reason);continue;}
    if(record?.candidate_key!==c.id||record?.candidate_hash!==candidateHash||record?.context_decision!=='APPROVE'||
       record.context_reason!==review.reason){hold('VIP_RECEIPT_MISMATCH');continue;}
    if(funnel)funnel.qualified++;
    shortlist.offer({market:c.market,symbol:c.sourceSymbol,score:verdict.score,id:c.id,expires:Math.min(
      c.confirmedAt+90000,quote.observedAt+Math.min(policy.quoteMaxAgeMs,15000),
      Date.parse(context.input.contextExpiresAt),c.entryExpiresAt),dispatch:publish});
   }else try{await publish();}catch(e){hold(failCode(e));}
  }
  };
  const rankAndSend=async(items:typeof prepared,second=false)=>{
   for(const group of quoteGroups(items)){
    await assess(group,second);
    await shortlist.flush(clock,hold);
   }
  };
  const retryNearEntries=async()=>{
  // No new schedule, paid request or order retry. Primary signals dispatch
  // first. Allow at most one new read per symbol, two across this scan.
  for(const [symbol,check] of checks){
   if(stats.priceChecks>=2||queue.receipt.reason)break;
   const end=Math.min(now+24000,check.item.candidate.confirmedAt+90000);
   if(taken.has(symbol)||Math.max(clock(),check.at+1500)+6000>=end)continue;
   const wait=check.at+1500-clock();
   if(wait>0)await sleep(wait);
   if(clock()+6000>=end||queue.receipt.reason)continue;
   stats.priceChecks++;
   await assess([check.item],false,check);
   if(ranked)await shortlist.flush(clock,hold);
  }
  };
  if(!ranked){await assess(prepared);await retryNearEntries();}
  // Share a quote hold before a potentially slow paid context refresh. The
  // finally path covers early exits; attempted receipt deltas are not retried.
  try{await saveLateMarketReceipt?.();}catch{hold('AI_MARKET_RECEIPT_FAILED');}
  await execution.join();
  // Persist compact closed bars for both modes. An evidence outage must
  // never prevent the normal context refresh or manufacture a permission.
  let learning:unknown;
  if(!ranked&&observations.length){
   try{
    const windows=observations.filter(o=>['5m','15m','1h'].includes(o.frame)).map(o=>({
     feed:o.identity,symbol:o.sourceSymbol,frame:o.frame,bars:o.bars.slice(-6).map(b=>[b.at,b.open,b.high,b.low,b.close])
    }));
    const request=db.rpc('record_strategy_learning',{p_windows:windows,p_misses:misses});
    learning=await result(typeof request?.abortSignal==='function'?request.abortSignal(AbortSignal.timeout(2500)):request,'STRATEGY_LEARNING_UNAVAILABLE');
   }catch{hold('STRATEGY_LEARNING_UNAVAILABLE');}
  }
  // Research is downstream of delivery. No paper row participates in admission,
  // wakes an execution worker or uses a second market/model request.
  const refresh=observations.length>0&&(!context||now-Date.parse(context.created_at)>=1800000);
  let hours:Record<string,number[][]>={},lab:Comparisons=[],hypotheses:PaperIdea[]=[];
  const nativeCharts=loaded.flatMap(({value:{observation:o,feed}})=>o?.source===BYBIT_SOURCE&&
   o.identity===BYBIT_IDENTITY&&triggerFrames.has(o.frame)?
    [{...o,bars:feed.bars.filter(b=>b.at<=o.closedAt).slice(-60)}]:[]);
  const history=nativeCharts.some(o=>o.frame==='1h'&&clock()-o.closedAt<90000);
  if(!ranked&&nativeCharts.length&&(refresh||history)){
   try{
    const req=db.rpc('strategy_lab_context',{p_symbols:[...new Set(nativeCharts.map(o=>o.sourceSymbol))],
     p_history:history,p_memory:refresh});
    const archive=await result(typeof req?.abortSignal==='function'?req.abortSignal(AbortSignal.timeout(1100)):req,'LAB_CONTEXT_UNAVAILABLE');
    hours=archive?.hours??{};
    lab=comparisonRows(archive?.feedback,nativeCharts);
   }catch{hold('LAB_CONTEXT_UNAVAILABLE');}
  }
  // Private testing is separately authorized per market. Never consume a
  // stored lab receipt or GPT paper nomination as an instruction to trade.
  // The ranked lane still has the original opportunities in its queue.
  const named:typeof prepared=[];
  let ownerDemo=false;
  if(nativeCharts.length&&program.mode==='PUBLISH'){
   try{
    const ownerFlags=market?.ownerVip;
    // Signal readiness is independent of either demo. The extra method
    // allowlist is enforced again in the publication transaction.
    const rooms=ranked&&market?.vipSignals?.schema==='vip-signals/v1'?market.vipSignals:null;
    const flags=rooms?{schema:'owner-vip-rule/v1',crypto:rooms.crypto===true||ownerFlags?.crypto===true,
      forex:rooms.forex===true||ownerFlags?.forex===true,authority:'gpt-only'}:ownerFlags;
    if(flags?.schema==='owner-vip-rule/v1'&&(flags.crypto===true||flags.forex===true)){
     ownerDemo=true;
     const metrics:NonNullable<typeof stats.ownerVip>={methods:methodIds.length,crypto:flags.crypto===true,forex:flags.forex===true,
      raw:0,priced:0,reviewed:0,independent:!ranked&&flags.authority==='owner-rule/v1',qualified:0,localHolds:0,created:0,expired:0,booksMissing:0};
     stats.ownerVip=metrics;
     const trials:typeof prepared=[];
     for(const chart of nativeCharts){
      if(!metrics[chart.channel==='vip_crypto'?'crypto':'forex']||clock()<chart.closedAt||clock()>=chart.closedAt+90000)continue;
      const extended=extendHours(chart,hours[chart.sourceSymbol]);
      const bars=extended.bars.slice(-120);
      const o={...chart,bars,windowStart:bars[0].at};
      let book=books.get(o.sourceSymbol);
      if(!ranked&&ownerBookShape(o)&&(!book||book.at<o.closedAt||clock()-book.at>15000)){
       try{
        book=await reader.bybit.quote(o.sourceSymbol,true);books.set(o.sourceSymbol,book);
       }catch{metrics.booksMissing++;hold('OWNER_DEMO_BOOK_MISSING');}
      }
      for(const raw of ownerVipCandidates(o,clock(),book)){
       const candidate=ranked?operatingHorizon(raw,catalog):raw;
       if(rooms&&ownerFlags?.[candidate.market]!==true&&
         !shortlisted(candidate.market,candidate.sourceSymbol,candidate.strategyId,candidate.timeframe))continue;
       metrics.raw++;
       const current=strategyContextForCandidate(candidate,contextRows);
       const review=current?await reviewStrategyCandidate(candidate,current,current.input,current.response,clock()):
        {decision:'HOLD' as const,reason:'STRATEGY_CONTEXT_MISSING',rank:40};
       trials.push({candidate,observation:o,context:current,review});
      }
     }
     out.candidates+=trials.length;
     // Rule trials retain their original order. Ranked nominations compete in the combined queue.
     trials.sort((a,b)=>(metrics.independent?0:Number(b.review.decision==='APPROVE')-Number(a.review.decision==='APPROVE'))||
       priority(a.candidate)-priority(b.candidate)||(metrics.independent?0:rank(a)-rank(b))||
       costHeadroomBps(b.candidate)-costHeadroomBps(a.candidate)||a.candidate.id.localeCompare(b.candidate.id));
     if(ranked)named.push(...trials);
     else{
      await assess(trials);
      await execution.join();
      try{await saveLateMarketReceipt?.();}catch{hold('AI_MARKET_RECEIPT_FAILED');}
     }
    }
   }catch{hold('OWNER_DEMO_SCOPE_OR_CAPTURE_FAILED');}
  }
  // Compile both kinds of nomination before pricing. A Bybit quote has
  // just 15 seconds of life. Never hold it behind the full market scan.
  if(ranked){
   await rankAndSend([...prepared,...named]);
   await retryNearEntries();
   try{await saveLateMarketReceipt?.();}catch{hold('AI_MARKET_RECEIPT_FAILED');}
   await execution.join();
  }
  let baseline:PaperRow[]=[];const referenceAt=clock();
  const arms={primary:capture(LAB_METHODS.length),shadow:capture(Object.values(SHADOW_METHODS).flat().length)};
  const recordPaper=async(ideas?:PaperIdea[],id?:string,stream:'primary'|'shadow'='primary')=>{
   try{
    const receipt=ideas?undefined:arms[stream];
    const rows=paperRows(nativeCharts,hours,books,ideas?clock():referenceAt,ideas,id,stream,receipt?.coverage);
    if(receipt)receipt.proposed=rows.length;
    if(!ideas&&stream==='primary')baseline=rows;
    if(stream==='shadow')stats.paper={...auditPaperModes(rows,catalog,baseline),...arms};
    if(!rows.length){if(receipt)receipt.inserted=0;return;}
    const req=db.rpc('record_strategy_lab',{p_rows:rows});
    const accepted=await result(typeof req?.abortSignal==='function'?req.abortSignal(AbortSignal.timeout(1600)):req,'LAB_CAPTURE_UNAVAILABLE');
    // Duplicate rows are ignored at source. An unavailable receipt is unknown.
    if(receipt&&Number.isSafeInteger(accepted)&&accepted>=0&&accepted<=rows.length)receipt.inserted=accepted;
   }catch{hold(stream==='shadow'?'LAB_SHADOW_CAPTURE_UNAVAILABLE':'LAB_CAPTURE_UNAVAILABLE');}
  };
  if(!ranked&&nativeCharts.length){
   research.push(recordPaper());
   // A separate bounded RPC keeps experimental rows out of the original batch.
   // No extra venue request, model call, opportunity or permission.
   research.push(recordPaper(undefined,undefined,'shadow'));
  }
  // At most one fresh context request, bounded by the existing shared model
  // budget and a separate context cadence/claim. It never retries a rejection.
  let fresh:ContextRun|undefined;
  if(refresh){
   // A venue cooldown at the hour can leave one symbol consuming the
   // whole 30-minute review slot. Defer only with a usable prior review
   // for missing symbols and time for the regular five-minute pass.
   const remaining=Date.parse(context?.input?.contextExpiresAt??'')-clock();
   const lostCoverage=queue.receipt.reason==='MARKET_RATE_LIMIT'&&native.some(row=>
    !observations.some(o=>o.source===BYBIT_SOURCE&&o.sourceSymbol===row.source_symbol)&&
    context?.input?.observations?.some((o:ScannerObservation)=>o.source===BYBIT_SOURCE&&o.sourceSymbol===row.source_symbol));
   if(lostCoverage&&remaining>360000){
    out.context={state:'DEFERRED',reason:'STRATEGY_CONTEXT_RATE_LIMITED_COVERAGE',paidAttempted:false};
    return out;
   }
   try{
    const asOf=clock();
    let previous:ReturnType<typeof recentViews>=[];
    if(context&&context.policy_version===program.version&&context.input?.policyVersion===program.version&&
        context.input_hash===context.response?.inputHash&&Date.parse(context.input?.asOf)<asOf){
     try{
      const verified=await validateStrategyContextResponse(context.input,context.response,asOf);
      previous=recentViews(context.input,verified,observations);
      if(ranked&&deferRoutineReview(remaining,pending.size>0,observations.every(o=>
         verified.reviews.some(r=>r.symbol===o.symbol&&r.sourceIdentity===o.identity&&r.market===(o.channel==='vip_crypto'?'crypto':'forex'))))){
       out.context={state:'DEFERRED',reason:'VIP_USE_CURRENT_REVIEW',paidAttempted:false};
       return out;
      }
      // Wait at most one normal pass to include the incoming hourly close.
      // No pending setup or new source can lose its review slot.
      if(!pending.size&&tracks.includes('SWING')&&remaining>420000&&new Date(now).getUTCMinutes()>=55&&
          observations.every(o=>verified.reviews.some(r=>r.symbol===o.symbol&&r.sourceIdentity===o.identity))){
       out.context={state:'DEFERRED',reason:'STRATEGY_CONTEXT_HOURLY_CLOSE',paidAttempted:false};
       return out;
      }
     }catch{previous=[];}
    }
    const input=await buildStrategyContextInput(observations,program,{consumerScopes:scopes,consumerCatalog:catalog,learning,pairedSetups:true,operations:ranked,ownerDemo,previous,lab,current:(ranked?fairReviews([...pending.values()]):[...pending.values()]).map(x=>x.row)},asOf);
    const inputHash=await aiOpportunityHash(input),canonical=canonicalAiValue(input);
    const claim=await result(db.rpc('begin_strategy_gpt_context',{p_input_hash:inputHash,p_source_key:inputHash,p_input:input,p_input_canonical:canonical,p_policy_version:program.version,p_source_canonical:canonical}),'STRATEGY_CONTEXT_CLAIM_FAILED');
    out.context={state:claim?.state??'HELD',...(claim?.reason?{reason:claim.reason}:{})};
    if(claim?.state==='CLAIMED'){
     refreshClaim=claim.run;out.context={state:'CLAIMED',paidAttempted:true};
     const generation=await (options.generate??generateStrategyContext)(db,input,program,undefined,clock,ranked);
     const receipt=await result(db.rpc('finish_strategy_gpt_context',{p_run_id:refreshClaim.id,p_claim_token:refreshClaim.claim_token,p_generation_id:generation.response.generationId,p_response:generation.response,p_reason:null}),'STRATEGY_CONTEXT_COMMIT_FAILED');
     if(receipt?.state==='COMPLETE'&&receipt.run_id===refreshClaim.id){
      hypotheses=generation.hypotheses??[];
      fresh={id:receipt.run_id,input_hash:inputHash,input,response:generation.response,policy_version:program.version,created_at:input.asOf};
     }
     refreshClaim=undefined;out.context={state:'REFRESHED',paidAttempted:true};
    }
   }catch(e){out.context={state:'HELD',reason:failCode(e),paidAttempted:out.context.paidAttempted===true};
    if(refreshClaim){await db.rpc('finish_strategy_gpt_context',{p_run_id:refreshClaim.id,p_claim_token:refreshClaim.claim_token,p_generation_id:null,p_response:{},p_reason:failCode(e)});refreshClaim=undefined;}}
  }
  if(fresh&&pending.size){
   const next:typeof prepared=[];
   for(const {item,row} of pending.values()){
    const c=item.candidate;
    if(clock()>=c.confirmedAt+90000||!fresh.input.setupPolicy?.current?.includes(row))continue;
    const review=await reviewStrategyCandidate(c,fresh,fresh.input,fresh.response,clock());
    if(review.decision==='APPROVE'&&review.review?.evidenceIds.includes(c.observationId))
     next.push({...item,review,context:fresh});
   }
   if(next.length){
    next.sort((a,b)=>extra(a.candidate)-extra(b.candidate)||priority(a.candidate)-priority(b.candidate)||rank(a)-rank(b));
    if(ranked)await rankAndSend(next,true);else await assess(next,true);
    await execution.join();
   }
  }
  if(!ranked&&fresh&&hypotheses.length)research.push(recordPaper(hypotheses,fresh.id));
  return out;
 }catch(e){return {...out,status:'HELD',reason:failCode(e)};}
 finally{
  finishStats?.();
  await Promise.all([messages.join(),execution.join(),backupWork,...research]);
  // Receipt failure cannot undo a committed signal or trigger a paid retry.
  try{await saveLateMarketReceipt?.();}catch{hold('AI_MARKET_RECEIPT_FAILED');}
 }
}
