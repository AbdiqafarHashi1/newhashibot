import {runCanonicalPublicationWorker} from '../_shared/canonical-publication-runtime.ts';
import {GOLD_DOLLAR_EXECUTION_ID} from '../_shared/execution-entry-strategies.ts';
import {loadMT5Candles} from '../_shared/mt5-market-data-provider.ts';
import {watchedHistoryBars,watchedCryptoInstrument} from '../_shared/strategy-runtime-parameters.ts';
import {frozenStrategyConfirmation,currentWatchQualification} from '../_shared/frozen-strategy-confirmation.ts';
import {loadPaperLearning} from '../_shared/paper-learning.ts';
import {watchedStrategyCatalog} from '../_shared/watched-strategy-catalog.ts';
import {discoverWatchedStrategies} from '../_shared/watched-strategy-discovery.ts';
import {watchedMarketContext} from '../_shared/watched-market-context.ts';
import {watchedDiscoveryStreams,watchedLifecycleTasks,watchedSourceInstrument,watchedHigherTimeframe} from '../_shared/watched-streams.ts';
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import {createClient} from 'npm:@supabase/supabase-js@2';
import {authorizeInternalOrAdmin,authJsonResponse} from '../_shared/internal-auth.ts';
import {runConditionalWatch} from '../_shared/conditional-watch.ts';
import {conditionalWatchFeed} from '../_shared/conditional-watch-feed.ts';
import {createConfiguredSignalForexReader} from '../_shared/signal-forex-settings.ts';
import {ConditionalSignalStore} from '../_shared/conditional-signal-runtime.ts';
import {watchAiOpportunities} from '../_shared/ai-opportunity-runtime.ts';
import {loadSignalRuntimeSettings,resolveSignalRuntimeSettings,effectiveSignalMarkets} from '../_shared/signal-runtime-settings.ts';
const headers={'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-hashibot-cron-token,x-client-info','Access-Control-Allow-Methods':'POST,OPTIONS'};
Deno.serve(async(req:Request)=>{
 if(req.method==='OPTIONS')return new Response(null,{headers});
 if(req.method!=='POST')return new Response(JSON.stringify({error:'METHOD_NOT_ALLOWED'}),{status:405,headers});
 const db=createClient(Deno.env.get('SUPABASE_URL')??'',Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')??'');
 const auth=await authorizeInternalOrAdmin(req,db);if(!auth.ok)return authJsonResponse(auth,headers);
 let ai:{status?:string;reason?:string;results?:any[];projected?:number}={status:'NOT_STARTED'};
 try{
  const cfg=await db.from('scanner_config').select('is_enabled,scan_crypto_enabled,scan_forex_enabled,signal_enable_forex').eq('id',1).single();
  if(cfg.error||!cfg.data)throw Error('SCANNER_CONFIGURATION_UNAVAILABLE');
  // A runtime/configuration pause prevents new admissions. Existing ACTIVE
  // plans still follow their frozen feed to a real outcome; provider protection
  // remains independent of this signal observer.
  const savedRuntime=await loadSignalRuntimeSettings(db).catch(()=>null);
  const runtime=savedRuntime??resolveSignalRuntimeSettings(null,()=>undefined);
  const markets=effectiveSignalMarkets(runtime,cfg.data);
  const trackingRuntime={...runtime,markets,lane:cfg.data.is_enabled===true?runtime.lane:'OFF' as const};
  const legacyDiscovery=cfg.data.is_enabled===true&&runtime.lane!=='OFF'&&runtime.source_mode==='AI_PLUS_APPROVED';
  const discovery={crypto:legacyDiscovery&&markets.includes('crypto'),forex:legacyDiscovery&&markets.includes('forex')};
  ai=await watchAiOpportunities(db,{runtime:trackingRuntime,notify:()=>runCanonicalPublicationWorker(db,{workerId:'watch-'+crypto.randomUUID(),limit:8}),drain:async()=>{
  const url=Deno.env.get('SUPABASE_URL'),key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');if(!url||!key)throw Error('AI_EXECUTION_DRAIN_CONFIGURATION_REQUIRED');
  const response=await fetch(url+'/functions/v1/account-signal-authorization',{method:'POST',headers:{Authorization:'Bearer '+key,apikey:key,'Content-Type':'application/json'},body:JSON.stringify({action:'drain_ai'}),signal:AbortSignal.timeout(20000),redirect:'error'});
  if(!response.ok)throw Error('AI_EXECUTION_DRAIN_UNAVAILABLE');
  }}).catch(error=>({status:'HELD',reason:error instanceof Error&&/^[A-Z0-9_]+$/.test(error.message)?error.message:'AI_OPPORTUNITY_WATCH_UNAVAILABLE'}));
  const holds=ai?.results?.filter((r:any)=>r.hold||r.status==='HELD')??[];
  // Health reporting is best effort. Continue observing all previously opened lifecycles.
  try{
   const receipt=await db.rpc('record_ai_pass',{p_worker:'watcher',p_status:ai?.status==='HELD'||holds.length?'DEGRADED':'RUNNING',
     p_reason:ai?.reason??holds[0]?.hold??holds[0]?.reason??null});
   if(receipt.error)console.warn('AI_WATCHER_STATUS_UNAVAILABLE');
  }catch{console.warn('AI_WATCHER_STATUS_UNAVAILABLE');}
  const open=await db.from('conditional_signal_setups').select('symbol,timeframe,state').in('status',['WAITING','ARMED','ACTIVE']);
  if(open.error)throw Error('WATCH_OPEN_LIFECYCLES_UNAVAILABLE');
  if(!legacyDiscovery&&!open.data?.length)return new Response(JSON.stringify({success:true,ai,status:'LIFECYCLE_ONLY',reason:savedRuntime?'NEW_LEGACY_DISCOVERY_PAUSED':'SIGNAL_RUNTIME_SETTINGS_UNAVAILABLE',assets:0,streams:0}),{headers});
  const prior=await db.from('conditional_asset_watch').select('symbol,timeframe,last_closed_at');
  if(prior.error)throw Error('WATCH_HEALTH_READ_FAILED');
  const watermarks=new Map<string,string>((prior.data??[]).map((r:any)=>[`${r.symbol}:${r.timeframe}`,r.last_closed_at]));
  const [configs,releases,sources,learning,ownerReleases]=await Promise.all([
   db.from('strategy_configs').select('*'),db.from('strategy_release_candidates').select('id,strategy_id,state,immutable_configuration').eq('state','PROMOTED'),
   db.from('intelligence_events').select('event_id,market,created_at,metadata,data_sources').gte('created_at',new Date(Date.now()-1800000).toISOString()).order('created_at',{ascending:false}).limit(100),
   loadPaperLearning(db),
   db.from('owner_approved_strategy_releases').select('*').eq('state','APPROVED')
  ]);
  if(configs.error||releases.error||open.error||ownerReleases.error)throw Error('WATCH_STRATEGY_CONFIGURATION_UNAVAILABLE');
  const definitions=watchedStrategyCatalog(configs.data??[],releases.data??[],undefined,ownerReleases.data??[]),evidence=(sources.error?[]:sources.data??[]).map((r:any)=>({...r,id:r.event_id}));
  const dollarEnabled=definitions.some(d=>d.id===GOLD_DOLLAR_EXECUTION_ID&&d.config.enabled);
  let forexReader:ReturnType<typeof createConfiguredSignalForexReader>|undefined;
  const result=await runConditionalWatch({store:new ConditionalSignalStore(db),
   streams:legacyDiscovery?watchedDiscoveryStreams(definitions).filter(stream=>discovery[stream.symbol.endsWith('USDT')?'crypto':'forex']):[],
   additionalTasks:watchedLifecycleTasks(open.data??[]),
   assess:async({symbol,tf,rows,now,feed,load,manageOnly})=>{
    const higherTf=watchedHigherTimeframe(tf);
    const [higher,anchor]=await Promise.all([load(symbol,higherTf).catch(()=>({candles:[]})),(symbol.endsWith('USDT')&&symbol!=='BTCUSDT'?load('BTCUSDT',tf):symbol==='XAUUSD'&&tf==='1h'&&dollarEnabled?load('DXY','1h'):Promise.resolve(undefined)).catch(()=>undefined)]);
    const options={higher:higher.candles,anchor:anchor?.candles,spreadPrice:feed.spreadPrice,spreadObservedAt:feed.spreadObservedAt,sources:evidence};
    const assessment=manageOnly?{setups:[],observations:[]}:discoverWatchedStrategies({definitions,symbol,tf,rows,now,learning,...options});
    if(!manageOnly){const saved=await db.rpc('record_watched_strategy_observations',{p_rows:assessment.observations});if(saved.error)throw Error('STRATEGY_OBSERVATIONS_WRITE_FAILED');}
    return {setups:assessment.setups,qualification:s=>currentWatchQualification(s,definitions),confirmation:(s,prefix,at)=>frozenStrategyConfirmation(s,prefix,at,options),intelligence:(prefix,at)=>watchedMarketContext(prefix,at,options)};
   },
   discovery,allowEntries:discovery,
   feed:async(symbol,tf,now,source)=>{
    if(symbol==='DXY'){
     const data=await loadMT5Candles(db,symbol,tf,240,{now,feedIdentity:Deno.env.get('MT5_MARKET_DATA_FEED_ID'),vipAnalysis:true});
     return {candles:data.error?[]:data.candles,error:data.error};
    }
    const crypto=symbol.endsWith('USDT');
    const currentInstrument=watchedCryptoInstrument(definitions,symbol,tf),instrument=source&&crypto?watchedSourceInstrument(source):currentInstrument;
    const reader=crypto?undefined:await(forexReader??=createConfiguredSignalForexReader(db,{now}));
    const native=await conditionalWatchFeed(db,symbol,tf,now,Deno.env.get('MT5_MARKET_DATA_FEED_ID'),fetch,watchedHistoryBars(definitions,symbol,tf),instrument,reader);
    // Retain only a documented historical label for this exact endpoint, never
    // relabel another venue or replace missing observations with a fallback.
    const feed=source&&crypto?{...native,candles:native.candles.map(b=>({...b,source})),currentOpen:native.currentOpen?{...native.currentOpen,source}:undefined}:native;
    if(instrument===currentInstrument&&!feed.error&&feed.candles.length){
     const since=Date.parse(watermarks.get(`${symbol}:${tf}`)??'');
     const rows=feed.candles.filter(b=>!Number.isFinite(since)||Date.parse(b.open_time)>=since).map(b=>({symbol:b.symbol,timeframe:b.timeframe,market_type:b.market_type,open_time:b.open_time,open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume,source:b.source}));
     if(rows.length){const saved=await db.from('candles').upsert(rows,{onConflict:'symbol,timeframe,open_time'});if(saved.error)throw Error('WATCH_CANDLE_PERSIST_FAILED');}
    }
    return feed;
   },
   // The durable health row describes discovery; source-specific lifecycle
   // health remains in this run's results without overwriting that watermark.
   health:async(record)=>{if(record.manage_only===true)return;if(!record.last_closed_at)record.last_closed_at=watermarks.get(`${record.symbol}:${record.timeframe}`)??null;const r=await db.rpc('record_conditional_watch_health',{p_record:record});if(r.error)throw Error('WATCH_HEALTH_WRITE_FAILED');}
  });
  return new Response(JSON.stringify({success:true,ai,learning:{available:learning.available,asOf:new Date(learning.asOf).toISOString(),reason:learning.reason},...result}),{headers});
 }catch(e){return new Response(JSON.stringify({success:false,ai,error:e instanceof Error?e.message:'WATCH_FAILED'}),{status:500,headers});}
});
