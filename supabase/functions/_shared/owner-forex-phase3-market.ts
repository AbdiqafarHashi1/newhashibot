/** Private owner trial producer. Evaluates existing native entries; never submits orders or public signals. */
import {executionEntryDefinitions} from './execution-entry-strategies.ts';
import {calculateActiveIndicators} from './active-validation-runtime.ts';
import {loadMT5Candles} from './mt5-market-data-provider.ts';
import {createStrategyPlan,deepFreeze,stableFingerprint} from './strategy-plan.ts';
import type {StrategyCandle,StrategyEvaluationContext} from './professional-strategies.ts';
import {OWNER_FOREX_PHASE3_TRIAL,OWNER_FOREX_TRIAL_ENTRY_WINDOW_MS,OWNER_FOREX_TRIAL_QUOTE_AGE_MS,ownerForexTrialProfile,ownerForexTrialProvenance,assertOwnerForexTrialLineage,type OwnerForexTrialConfirmation} from './owner-forex-phase3-trial.ts';

export type OwnerForexNativeFeed={candles:StrategyCandle[];error?:string|null;source?:string;lineage?:any};
type NativeLoader=(db:any,symbol:string,timeframe:string,limit:number,options:{now:number;feedIdentity?:string})=>Promise<OwnerForexNativeFeed>;
const width=(tf:string)=>Number.parseInt(tf,10)*(tf.endsWith('m')?60_000:tf.endsWith('h')?3_600_000:86_400_000);
const higher=(tf:string)=>tf==='5m'?'15m':tf==='15m'?'1h':tf==='1h'?'4h':'1d';
const digest=async(value:unknown)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value))))).map(x=>x.toString(16).padStart(2,'0')).join('');

/** The source is the dedicated investor feed; account-specific execution quotes stay downstream-owned. */
export async function buildOwnerForexTrialCandidate(account:any,strategyId:string,symbol:string,primary:OwnerForexNativeFeed,contextFeed:OwnerForexNativeFeed|null,now=Date.now()){
 const profile=ownerForexTrialProfile(account,now),frozen=profile?.strategies.find(s=>s.id===strategyId);
 if(!profile||!frozen||!frozen.symbols.includes(symbol))throw Error('CURRENT_OWNER_FOREX_TRIAL_REQUIRED');
 const definition=executionEntryDefinitions().find(d=>d.id===strategyId)!;
 const timeframe=frozen.timeframes[0],source=primary.lineage,bar=primary.candles.at(-1),interval=width(timeframe);
 if(primary.error)throw Error(primary.error);
 if(!source?.feed_identity||!source.account_id||!source.bridge_id||!source.broker_symbol||primary.source!=='mt5_hashibridge')throw Error('OWNER_FOREX_NATIVE_FEED_LINEAGE_REQUIRED');
 const quoted=Date.parse(source.last_update_at),closed=bar?Date.parse(bar.open_time)+interval:NaN;
 if(source.market_open!==true||source.stale!==false||!Number.isFinite(quoted)||quoted>now||now-quoted>OWNER_FOREX_TRIAL_QUOTE_AGE_MS||!Number.isFinite(closed)||closed>now||now-closed>=OWNER_FOREX_TRIAL_ENTRY_WINDOW_MS)throw Error('OWNER_FOREX_FRESH_NATIVE_BAR_AND_QUOTE_REQUIRED');
 const actualSource=`mt5_hashibridge:${source.feed_identity}`;
 if(primary.candles.some(c=>c.source!==actualSource||c.symbol!==symbol||c.timeframe!==timeframe||Date.parse(c.open_time)+interval>now))throw Error('OWNER_FOREX_NATIVE_HISTORY_SCOPE');
 const needsHigher=!strategyId.startsWith('forex.custom-replacement-');
 if(needsHigher){
  if(contextFeed?.error)throw Error(contextFeed.error);
  if(!contextFeed||contextFeed.lineage?.feed_identity!==source.feed_identity||contextFeed.lineage?.account_id!==source.account_id||contextFeed.lineage?.bridge_id!==source.bridge_id||contextFeed.candles.some(c=>c.source!==actualSource))throw Error('OWNER_FOREX_HIGHER_NATIVE_HISTORY_REQUIRED');
 }
 const context:StrategyEvaluationContext={symbol,market:'forex',timeframe,candles:primary.candles,higher_timeframe_candles:contextFeed?.candles,evaluated_at:new Date(now).toISOString(),indicators:calculateActiveIndicators(primary.candles)};
 const evaluation=definition.evaluate(context);
 if(evaluation.status!=='candidate')return {state:'NO_SETUP' as const,reason:evaluation.rejection_reason||evaluation.reason,strategy_id:strategyId,symbol};
 const expires=new Date(Math.min(closed+OWNER_FOREX_TRIAL_ENTRY_WINDOW_MS,Date.parse(profile.expires_at))).toISOString();
 const configured={...definition,config:{...definition.config,params:frozen.parameters,config_source:`owner_trial:${profile.profile_revision}`}};
 const base=createStrategyPlan(configured,context,evaluation);
 const plan=deepFreeze({...base,provenance:{...base.provenance,owner_trial:ownerForexTrialProvenance(profile),measured_release_id:null},entry_plan:{...base.entry_plan,expires_at:expires},diagnostics:{...base.diagnostics,warnings:[...base.diagnostics.warnings,'owner_forward_trial_performance_unqualified']}});
 const signal={source:'owner_trial',customer_id:profile.customer_id,execution_account_id:profile.execution_account_id,profile_revision:profile.profile_revision,
  signal_identity:`owner_trial:${await digest({account:profile.execution_account_id,revision:profile.profile_revision,strategy:strategyId,version:frozen.version,symbol,timeframe,boundary:new Date(closed).toISOString()})}`,
  strategy_id:strategyId,strategy_version:frozen.version,symbol,timeframe,market_type:'forex',direction:evaluation.direction,
  entry_low:evaluation.entry_low,entry_high:evaluation.entry_high,stop_loss:evaluation.stop_loss,tp1:evaluation.tp1,tp2:evaluation.tp2,
  confidence_score:evaluation.confidence_score,grade:evaluation.grade,reason:evaluation.reason,status:'active',created_at:new Date(now).toISOString(),expires_at:expires,boundary:new Date(closed).toISOString()};
 const confirmation:OwnerForexTrialConfirmation={schema:'owner-forex-trial-confirmation/v1',reason:'broker_closed_bar_and_quote',confirmed_at:new Date(now).toISOString(),
  price:Number(evaluation.direction==='buy'?source.ask:source.bid),bid:Number(source.bid),ask:Number(source.ask),quote_observed_at:source.last_update_at,
  source:actualSource,feed_identity:source.feed_identity,data_account_id:source.account_id,bridge_id:source.bridge_id,broker_symbol:source.broker_symbol,
  symbol,timeframe,bar_open_time:bar!.open_time,bar_close_time:new Date(closed).toISOString(),bar_close_price:bar!.close};
 // Pure checks before persistence; SQL repeats authority and source checks at publication.
 assertOwnerForexTrialLineage({account,signal,strategy_plan:plan,owner_trial_profile:profile,owner_trial_confirmation:confirmation,owner_trial_permitted:true},now);
 return {state:'CANDIDATE' as const,signal,plan,confirmation};
}

async function recordStatus(db:any,account:any,profileRevision:string|null,status:Record<string,unknown>,now:number){
 const previous=await db.from('phase_h_audit_events').select('safe_metadata,created_at').eq('customer_id',account.customer_id).eq('execution_account_id',account.id).eq('event_type','OWNER_FOREX_TRIAL_SCAN_STATUS').order('created_at',{ascending:false}).limit(1).maybeSingle();
 const summary={profile_revision:profileRevision,...status};
 if(!previous.error&&stableFingerprint(previous.data?.safe_metadata)===stableFingerprint(summary)&&now-Date.parse(previous.data?.created_at??'')<300_000)return;
 const saved=await db.from('phase_h_audit_events').insert({customer_id:account.customer_id,execution_account_id:account.id,actor_id:account.customer_id,event_type:'OWNER_FOREX_TRIAL_SCAN_STATUS',safe_metadata:summary});
 if(saved.error)throw Error('OWNER_FOREX_TRIAL_STATUS_NOT_PERSISTED');
}

export async function enqueueOwnerForexPhase3Trials(db:any,now=Date.now(),options:{feedIdentity?:string;maxAccounts?:number;loadFeed?:NativeLoader}={}){
 const limit=options.maxAccounts??25;
 if(!Number.isInteger(limit)||limit<1||limit>50)throw Error('OWNER_FOREX_TRIAL_BATCH_LIMIT');
 const read=await db.from('connected_execution_accounts').select('*').in('provider',['MT5_PERSONAL','MT5_PROP']).in('environment',['demo','live']).eq('enabled',true).eq('execution_enabled',true).in('runtime_control',['START','RESUME']).eq('policy_overrides->owner_forex_phase3_trial->>bundle',OWNER_FOREX_PHASE3_TRIAL).limit(limit);
 if(read.error)throw Error('OWNER_FOREX_TRIAL_ACCOUNT_LOOKUP');
 const loader:NativeLoader=options.loadFeed??loadMT5Candles,cache=new Map<string,Promise<OwnerForexNativeFeed>>();
 const load=(symbol:string,tf:string)=>{const key=symbol+':'+tf;if(!cache.has(key))cache.set(key,loader(db,symbol,tf,240,{now,feedIdentity:options.feedIdentity}));return cache.get(key)!;};
 const results:{accountId:string;state:string;published:number;reasons:string[]}[]=[];let total=0;
 for(const account of read.data??[]){
  const profile=ownerForexTrialProfile(account,now),reasons:string[]=[];let published=0;
  try{
   if(!profile)throw Error('CURRENT_OWNER_FOREX_TRIAL_REQUIRED');
   const permit=await db.rpc('owner_forex_phase3_trial_permitted',{p_account:account.id});
   if(permit.error||permit.data!==true)throw Error('OWNER_FOREX_CURRENT_AUTHORITY_REQUIRED');
   for(const frozen of profile.strategies){
    if(now%width(frozen.timeframes[0])>=OWNER_FOREX_TRIAL_ENTRY_WINDOW_MS)continue;
    for(const symbol of frozen.symbols){
     try{
      const [primary,context]=await Promise.all([load(symbol,frozen.timeframes[0]),frozen.id.startsWith('forex.custom-replacement-')?Promise.resolve(null):load(symbol,higher(frozen.timeframes[0]))]);
      const candidate=await buildOwnerForexTrialCandidate(account,frozen.id,symbol,primary,context,now);
      if(candidate.state==='NO_SETUP')continue;
      const saved=await db.rpc('publish_owner_forex_trial_signal',{p_account:account.id,p_revision:profile.profile_revision,p_signal:candidate.signal,p_plan:candidate.plan,p_confirmation:candidate.confirmation});
      if(saved.error||!saved.data?.id||!['PUBLISHED','DUPLICATE'].includes(saved.data.state))throw Error(saved.error?.message??'OWNER_FOREX_TRIAL_PUBLICATION_FAILED');
      if(saved.data.state==='PUBLISHED'){published++;total++;}
     }catch(error){reasons.push(error instanceof Error?error.message:'OWNER_FOREX_TRIAL_CANDIDATE_FAILED');}
    }
   }
  }catch(error){reasons.push(error instanceof Error?error.message:'OWNER_FOREX_TRIAL_SCAN_FAILED');}
  const state=published?'PUBLISHED':reasons.length?'BLOCKED':'NO_SETUP';
  const safeReasons=[...new Set(reasons.map(reason=>/^[A-Z0-9_]{1,120}$/.test(reason)?reason:'OWNER_FOREX_TRIAL_SCAN_FAILED'))].slice(0,10);
  await recordStatus(db,account,profile?.profile_revision??null,{state,published,reasons:safeReasons},now);
  results.push({accountId:account.id,state,published,reasons:safeReasons});
 }
 return {published:total,accounts:results};
}
