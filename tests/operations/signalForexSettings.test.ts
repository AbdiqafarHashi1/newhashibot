import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdir} from 'node:fs/promises';
import {createConfiguredSignalForexReader, loadSignalForexConnection, resolveSignalForexEnvironment,
  signalForexStatus, type SignalForexConnection} from '../../supabase/functions/_shared/signal-forex-settings.ts';
import {handleSignalForexAction, inspectSignalForexConnection, SIGNAL_FOREX_REQUIRED_SYMBOLS} from '../../supabase/functions/_shared/signal-forex-admin.ts';
import {createAiOpportunityFeed} from '../../supabase/functions/_shared/ai-opportunity-feed.ts';
import {conditionalWatchFeed} from '../../supabase/functions/_shared/conditional-watch-feed.ts';
import {watchedLifecycleTasks} from '../../supabase/functions/_shared/watched-streams.ts';
import {assessSignalModeReadiness, loadSignalModeReadiness, type SignalReadinessSnapshot} from '../../supabase/functions/_shared/signal-mode-readiness.ts';

const now=Date.parse('2026-12-16T12:00:00Z'),width=900000;
const values={SIGNAL_FOREX_PROVIDER:'oanda',OANDA_SIGNAL_ENVIRONMENT:'practice',OANDA_SIGNAL_FEED_ID:'owner-saved',
  OANDA_SIGNAL_ACCOUNT_ID:'101-001-1234567-001',OANDA_SIGNAL_TOKEN:'synthetic_oanda_token_for_offline_tests'};
const env=(key:string)=>({SIGNAL_FOREX_PROVIDER:'mt5',MT5_MARKET_DATA_FEED_ID:'legacy-env',UNRELATED:'preserved'} as Record<string,string>)[key];
const saved=(verified=true,override:Record<string,string>={}):SignalForexConnection=>({revision:3,verified_revision:verified?3:null,
  verified_at:verified?new Date(now).toISOString():null,last_error:null,identity:{},values:{...values,...override}});
function providerFetch(calls:{url:string;init?:RequestInit}[]):typeof fetch {
  return async(url,init)=>{
    const path=String(url);calls.push({url:path,init});
    if(path.endsWith('/accounts'))return Response.json({accounts:[{id:values.OANDA_SIGNAL_ACCOUNT_ID}]});
    if(path.endsWith('/instruments'))return Response.json({instruments:SIGNAL_FOREX_REQUIRED_SYMBOLS.map(symbol=>({name:symbol.slice(0,3)+'_'+symbol.slice(3)}))});
    if(path.includes('/pricing?'))return Response.json({prices:[{instrument:'EUR_USD',status:'tradeable',time:new Date(now-1000).toISOString(),bids:[{price:'1.1000'}],asks:[{price:'1.1002'}]}]});
    return Response.json({instrument:'EUR_USD',granularity:'M15',candles:Array.from({length:500},(_,i)=>({time:new Date(now-(500-i)*width).toISOString(),complete:true,volume:100,
      bid:{o:'1.1',h:'1.101',l:'1.099',c:'1.1005'},ask:{o:'1.1002',h:'1.1012',l:'1.0992',c:'1.1007'}}))});
  };
}
function dbWith(data:SignalForexConnection|null){return {rpc:async(name:string)=>{assert.equal(name,'load_hashibot_signal_forex_connection');return {data,error:null};},from(){throw Error('Unexpected MT5 or execution account access');}};}

test('saved Forex settings override the whole provider scope; only absent rows preserve environment fallback',async()=>{
  assert.equal(resolveSignalForexEnvironment(null,env)('MT5_MARKET_DATA_FEED_ID'),'legacy-env');
  const resolved=resolveSignalForexEnvironment(saved(),env);
  assert.equal(resolved('SIGNAL_FOREX_PROVIDER'),'oanda');assert.equal(resolved('MT5_MARKET_DATA_FEED_ID'),undefined);assert.equal(resolved('UNRELATED'),'preserved');
  const legacy=await createConfiguredSignalForexReader(dbWith(null),{env});assert.equal(legacy.identity,'mt5:legacy-env');
  const current=await createConfiguredSignalForexReader(dbWith(saved()),{env,feedIdentity:'stale-argument'});assert.equal(current.identity,'oanda:practice:owner-saved');
  const mt5=await createConfiguredSignalForexReader(dbWith(saved(true,{SIGNAL_FOREX_PROVIDER:'mt5',MT5_MARKET_DATA_FEED_ID:'new-owner'})),{env,feedIdentity:'stale-argument'});
  assert.equal(mt5.identity,'mt5:new-owner');
  assert.doesNotMatch(JSON.stringify(signalForexStatus(saved(),env)),/synthetic_oanda_token|101-001-1234567/);
});

test('unverified saved OANDA and MT5 revisions, malformed rows and unavailable Vault all fail closed before provider calls',async()=>{
  let calls=0;const fetcher:typeof fetch=async()=>{calls++;throw Error('Must not call provider');};
  for(const row of [saved(false),saved(false,{SIGNAL_FOREX_PROVIDER:'mt5',MT5_MARKET_DATA_FEED_ID:'new-owner'})]){
    const reader=await createConfiguredSignalForexReader(dbWith(row),{env,fetcher});
    assert.equal(reader.configurationError,'SIGNAL_FOREX_CONNECTION_UNVERIFIED');
    assert.equal((await reader.load('EURUSD','15m')).error,'SIGNAL_FOREX_CONNECTION_UNVERIFIED');
    await assert.rejects(reader.freshQuote!('EURUSD','15m'),/SIGNAL_FOREX_CONNECTION_UNVERIFIED/);
  }
  for(const db of [{rpc:async()=>({data:undefined,error:null})},{rpc:async()=>({data:{...saved(),values:{UNRELATED_SECRET:'blocked'}},error:null})},
    {rpc:async()=>({data:null,error:Error('private detail')})},{rpc:async()=>{throw Error(values.OANDA_SIGNAL_TOKEN);}}]){
    await assert.rejects(loadSignalForexConnection(db),/^Error: SIGNAL_FOREX_SETTINGS_UNAVAILABLE$/);
    const reader=await createConfiguredSignalForexReader(db,{env,fetcher});assert.equal(reader.configurationError,'SIGNAL_FOREX_SETTINGS_UNAVAILABLE');
    assert.equal((await reader.load('EURUSD','15m')).candles.length,0);
  }
  assert.equal(calls,0);
});

test('an identical-source token rotation holds runtime prices until its new revision is verified',async()=>{
  const old=saved(),rotated={...saved(false,{OANDA_SIGNAL_TOKEN:'rotated_token_same_source_offline'}),revision:4};
  let calls=0;const fetcher:typeof fetch=async()=>{calls++;throw Error('Unverified rotation must not access provider');};
  const before=await createConfiguredSignalForexReader(dbWith(old),{env,now,fetcher});
  const held=await createConfiguredSignalForexReader(dbWith(rotated),{env,now,fetcher});
  assert.equal(held.identity,before.identity);assert.equal(held.provider,before.provider);
  assert.equal(held.configurationError,'SIGNAL_FOREX_CONNECTION_UNVERIFIED');
  assert.equal((await held.load('EURUSD','15m')).error,'SIGNAL_FOREX_CONNECTION_UNVERIFIED');assert.equal(calls,0);
  const verified=await createConfiguredSignalForexReader(dbWith({...rotated,verified_revision:4,verified_at:new Date(now).toISOString()}),{env,now,fetcher});
  assert.equal(verified.identity,before.identity);assert.equal(verified.configurationError,null);
});

test('OANDA verification checks exact account authorization and Gold plus five majors through two fixed GET endpoints',async()=>{
  for(const environment of ['practice','live']){
    const calls:{url:string;init?:RequestInit}[]=[];
    const checked=await inspectSignalForexConnection({},key=>({...values,OANDA_SIGNAL_ENVIRONMENT:environment} as Record<string,string>)[key],providerFetch(calls));
    assert.equal(checked.verified,true);assert.equal(calls.length,2);
    const host=environment==='practice'?'https://api-fxpractice.oanda.com':'https://api-fxtrade.oanda.com';
    assert.deepEqual(calls.map(call=>call.url),[host+'/v3/accounts',host+'/v3/accounts/'+values.OANDA_SIGNAL_ACCOUNT_ID+'/instruments']);
    assert(calls.every(call=>call.init?.method==='GET'&&call.init.redirect==='error'&&call.init.signal instanceof AbortSignal));
    assert(calls.every(call=>(call.init?.headers as Record<string,string>).Authorization==='Bearer '+values.OANDA_SIGNAL_TOKEN));
    assert.doesNotMatch(JSON.stringify(checked),/synthetic_oanda_token|101-001-1234567|orders|trades/);
    assert.deepEqual(checked.identity.missing_symbols,[]);
  }
});

test('verification safely rejects wrong accounts, missing Gold, malformed account IDs and secret-bearing errors',async()=>{
  const getEnv=(key:string)=>(values as Record<string,string>)[key];
  const wrong=await inspectSignalForexConnection({},getEnv,async()=>Response.json({accounts:[{id:'different'}]}));
  assert.equal(wrong.error,'SIGNAL_FOREX_ACCOUNT_NOT_AUTHORIZED');
  const missing=await inspectSignalForexConnection({},getEnv,async url=>String(url).endsWith('/accounts')?Response.json({accounts:[{id:values.OANDA_SIGNAL_ACCOUNT_ID}]}):Response.json({instruments:SIGNAL_FOREX_REQUIRED_SYMBOLS.filter(s=>s!=='XAUUSD').map(s=>({name:s.slice(0,3)+'_'+s.slice(3)}))}));
  assert.equal(missing.verified,false);assert.deepEqual(missing.identity.missing_symbols,['XAUUSD']);
  const rejected=await inspectSignalForexConnection({},getEnv,async()=>new Response('Bearer '+values.OANDA_SIGNAL_TOKEN,{status:401}));assert.equal(rejected.error,'SIGNAL_FOREX_KEY_REJECTED');
  const failed=await inspectSignalForexConnection({},getEnv,async()=>{throw Error('Bearer '+values.OANDA_SIGNAL_TOKEN);});assert.equal(failed.error,'SIGNAL_FOREX_CHECK_FAILED');
  let calls=0;const invalid=await inspectSignalForexConnection({},key=>key==='OANDA_SIGNAL_ACCOUNT_ID'?'../../orders':getEnv(key),async()=>{calls++;throw Error('Unexpected');});
  assert.equal(invalid.error,'SIGNAL_FOREX_FIELDS_INVALID');assert.equal(calls,0);
  assert.doesNotMatch(JSON.stringify([wrong,missing,rejected,failed,invalid]),new RegExp(values.OANDA_SIGNAL_TOKEN));
});

test('admin save and verify carry expected revisions and never return credentials or enable controls',async()=>{
  let row:SignalForexConnection|null=null;const names:string[]=[];
  const db={rpc:async(name:string,args?:Record<string,any>)=>{
    names.push(name);
    if(name==='load_hashibot_signal_forex_connection')return {data:row,error:null};
    if(name==='save_hashibot_signal_forex_connection'){assert.equal(args?.p_expected_revision,0);row={...saved(false),revision:1,values:args!.p_values};return {data:{state:'SAVED'},error:null};}
    if(name==='record_hashibot_signal_forex_verification'){assert.equal(args?.p_revision,1);row={...row!,verified_revision:1,verified_at:new Date(now).toISOString(),identity:args!.p_identity,last_error:args!.p_error};return {data:{state:'VERIFIED'},error:null};}
    throw Error('Unexpected control mutation '+name);
  }};
  const result=await handleSignalForexAction(db,'actor',{action:'SAVE_SIGNAL_FOREX_CONNECTION',expected_revision:0,values},()=>undefined);
  assert.equal(result.connection.state,'PRESENT_UNVERIFIED');assert.equal(result.connection.scanning_activated,false);
  let calls=0;await assert.rejects(handleSignalForexAction(db,'actor',{action:'VERIFY_SIGNAL_FOREX_CONNECTION',expected_revision:0},()=>undefined,async()=>{calls++;throw Error('Unexpected');}),/CHANGED_RELOAD_REQUIRED/);assert.equal(calls,0);
  const verified=await handleSignalForexAction(db,'actor',{action:'VERIFY_SIGNAL_FOREX_CONNECTION',expected_revision:1},()=>undefined,providerFetch([]));
  assert.equal(verified.connection.state,'VERIFIED');assert.equal(verified.connection.live_data_verified,false);
  assert.doesNotMatch(JSON.stringify([result,verified]),/synthetic_oanda_token|101-001-1234567/);
  assert(names.every(name=>['load_hashibot_signal_forex_connection','save_hashibot_signal_forex_connection','record_hashibot_signal_forex_verification'].includes(name)));
});

test('AI discovery and conditional tracking consume saved OANDA while Crypto requires no Forex settings read',async()=>{
  const calls:{url:string;init?:RequestInit}[]=[],db=dbWith(saved()),fetcher=providerFetch(calls);
  const reader=await createConfiguredSignalForexReader(db,{env,now,fetcher,sleep:async()=>{}});
  const result=await createAiOpportunityFeed(db,{now,forexReader:reader}).load({market:'forex',symbol:'EURUSD',source_symbol:'EURUSD',enabled:true,position:1},'15m');
  assert.equal(result.error,null);assert.equal(result.feed.identity,'oanda:practice:owner-saved');
  const changed=await createAiOpportunityFeed(db,{now,forexReader:reader}).load({market:'forex',symbol:'EURUSD',source_symbol:'EURUSD',enabled:true,position:1},'15m',
    {identity:'mt5:legacy-env',provider:'mt5',priceBasis:'wrong'} as never);assert.equal(changed.error,'AI_OPPORTUNITY_SOURCE_CHANGED');
  const tracked=await conditionalWatchFeed(db,'EURUSD','15m',now,undefined,fetcher,240,'SPOT',reader);
  assert.equal(tracked.error,null);assert(tracked.candles.every(c=>c.source==='oanda_practice_bid:owner-saved'));
  assert.deepEqual(watchedLifecycleTasks([{symbol:'EURUSD',timeframe:'15m',state:{source:'oanda_practice_bid:owner-saved'}}]),[{symbol:'EURUSD',tf:'15m',source:'oanda_practice_bid:owner-saved',manageOnly:true}]);
  let forexReads=0;
  const cryptoDb={rpc:async()=>{forexReads++;throw Error('Crypto must not need Forex settings');}};
  const raw=Array.from({length:500},(_,i)=>{const t=now-(500-i)*width;return [t,'100','101','99','100','1000',t+width-1,'100000',12,'500','50000','0'];});
  const cryptoFeed=createAiOpportunityFeed(cryptoDb,{now,fetcher:async()=>Response.json(raw)});
  assert.equal(forexReads,0);
  const defaultFeed=await createAiOpportunityFeed(dbWith(saved()),{now,clock:()=>now,fetcher:providerFetch([])})
    .load({market:'forex',symbol:'EURUSD',source_symbol:'EURUSD',enabled:true,position:1},'15m');
  assert.equal(defaultFeed.error,null);assert.equal(defaultFeed.feed.identity,'oanda:practice:owner-saved');
  assert.equal((await cryptoFeed.load({market:'crypto',symbol:'BTCUSDT',source_symbol:'BTCUSDT',enabled:true,position:1},'15m')).error,null);
  assert.equal(forexReads,0);
  // The default lazy path, without an injected reader, must read the saved store.
  const held=await createAiOpportunityFeed(dbWith(saved(false)),{now,fetcher:async()=>{throw Error('Unverified feed must not call OANDA');}})
    .load({market:'forex',symbol:'EURUSD',source_symbol:'EURUSD',enabled:true,position:1},'15m');
  assert.equal(held.error,'SIGNAL_FOREX_CONNECTION_UNVERIFIED');
});

test('actual admin HTTP endpoint rejects unauthenticated, customer and unconfirmed access before any Forex read',async()=>{
  const g=globalThis as any,previous={Deno:g.Deno,fixture:g.__forexHttpFixture};
  let handler:(request:Request)=>Promise<Response>;let reads=0;
  const state:{user:any;role:string}={user:null,role:'admin'};
  const db={auth:{getUser:async()=>({data:{user:state.user}})},from(table:string){
    const q:any={select:()=>q,eq:()=>q,is:()=>q,maybeSingle:async()=>({data:table==='hashibot_profiles'?{role:state.role}:null,error:null}),limit:async()=>({data:[],error:null})};return q;
  },rpc:async(name:string)=>{reads++;assert.equal(name,'load_hashibot_signal_forex_connection');return {data:saved(),error:null};}};
  g.__forexHttpFixture={db};g.Deno={serve:(value:typeof handler)=>{handler=value;},env:{get:()=>undefined}};
  try{
    await mkdir('.tmp',{recursive:true});const outfile='.tmp/forex-admin-http.mjs';
    await build({entryPoints:['supabase/functions/phase-o-agents/index.ts'],outfile,bundle:true,platform:'node',format:'esm',logLevel:'silent',plugins:[{name:'offline-admin',setup(b){
      b.onResolve({filter:/^(npm:|jsr:)/},args=>({path:args.path,namespace:'offline-packages'}));
      b.onLoad({filter:/.*/,namespace:'offline-packages'},args=>({contents:args.path.startsWith('npm:')?'export const createClient=()=>globalThis.__forexHttpFixture.db;':'',loader:'js'}));
    }}]});
    await import('../../'+outfile);
    const call=()=>handler!(new Request('https://fixture.supabase.co/functions/v1/phase-o-agents',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'SIGNAL_FOREX_OVERVIEW'})}));
    assert.equal((await call()).status,401);assert.equal(reads,0);
    state.user={id:'fixture-user',email_confirmed_at:new Date(now).toISOString()};state.role='customer';assert.equal((await call()).status,403);assert.equal(reads,0);
    state.role='admin';state.user.email_confirmed_at=null;assert.equal((await call()).status,403);assert.equal(reads,0);
    state.user.email_confirmed_at=new Date(now).toISOString();const response=await call(),body=await response.json();assert.equal(response.status,200);assert.equal(reads,1);
    assert.equal(body.connection.source,'VAULT');assert.doesNotMatch(JSON.stringify(body),/synthetic_oanda_token|101-001-1234567/);
    const options=await handler!(new Request('https://fixture.supabase.co/functions/v1/phase-o-agents',{method:'OPTIONS'}));
    assert.equal(options.status,204);assert(options.headers.get('access-control-allow-headers')?.includes('x-client-info'));assert(options.headers.get('access-control-allow-methods')?.includes('POST'));
  }finally{g.Deno=previous.Deno;g.__forexHttpFixture=previous.fixture;}
});

test('deployed scanner, watcher, intelligence and admin closures contain all new Forex dependencies',async()=>{
  for(const name of ['market-scanner','conditional-watch','intelligence-engine','phase-o-agents','account-signal-authorization','binance-testnet-execution','telegram-orchestrator']){
    const bundle=await build({entryPoints:[`supabase/functions/${name}/index.ts`],bundle:true,platform:'neutral',format:'esm',write:false,
      external:['npm:*','jsr:*','https:*','node:*'],logLevel:'silent',metafile:true});
    assert(Object.keys(bundle.metafile!.inputs).some(path=>path.endsWith('/signal-forex-settings.ts')),name);
  }
});

test('AI-only Forex readiness uses saved access without an unused legacy calendar; hybrid retains its calendar barrier',async()=>{
  const runtime={revision:1,source:'DATABASE' as const,lane:'PUBLISH' as const,source_mode:'AI_ONLY' as const,markets:['forex' as const],crypto_symbol_budget:5,explicit_budget:true,updated_at:null};
  const snapshot:SignalReadinessSnapshot={runtime,scanner:null,controls:[],channels:[],schedules:[],roles:[],destinations:[],guides:[],campaigns:[],feeds:[]};
  const oandaEnv=(key:string)=>(values as Record<string,string>)[key];
  const pilot=assessSignalModeReadiness(snapshot,oandaEnv,now);
  assert(!pilot.checks.some(check=>check.key==='VIP_FX_CALENDAR_URL'));assert.equal(pilot.signalForexFeed.connectedProven,false);
  const hybrid=assessSignalModeReadiness({...snapshot,runtime:{...runtime,source_mode:'AI_PLUS_APPROVED'}},oandaEnv,now);
  assert.equal(hybrid.checks.find(check=>check.key==='VIP_FX_CALENDAR_URL')?.ready,false);
  const withCalendar=assessSignalModeReadiness({...snapshot,runtime:{...runtime,source_mode:'AI_PLUS_APPROVED'}},key=>key==='VIP_FX_CALENDAR_URL'?'https://calendar.example.test/feed':oandaEnv(key),now);
  assert.equal(withCalendar.checks.find(check=>check.key==='VIP_FX_CALENDAR_URL')?.ready,true);assert.equal(withCalendar.signalForexFeed.connectedProven,false);
  let forexReads=0;
  const makeDb=(market:'crypto'|'forex',unavailable=false)=>({rpc:async(name:string)=>{
    if(name==='load_hashibot_signal_runtime_settings')return {data:{...runtime,markets:[market]},error:null};
    if(name==='load_hashibot_signal_forex_connection'){forexReads++;return {data:unavailable?null:saved(false),error:unavailable?{message:'offline'}:null};}
    return {data:null,error:null};
  },from(){const q:any={select:()=>q,eq:()=>q,limit:()=>q,maybeSingle:async()=>({data:null,error:null}),then:(resolve:any)=>Promise.resolve({data:[],error:null}).then(resolve)};return q;}});
  const crypto=await loadSignalModeReadiness(makeDb('crypto'),env,now);assert.equal(forexReads,0);assert.equal(crypto.signalForexFeed.provider,'not_selected');
  const held=await loadSignalModeReadiness(makeDb('forex'),env,now);assert.equal(forexReads,1);assert.equal(held.signalForexFeed.provider,'oanda');
  assert.equal(held.signalForexFeed.source,'VAULT');assert.equal(held.signalForexFeed.configurationError,'SIGNAL_FOREX_CONNECTION_UNVERIFIED');
  assert.equal(held.checks.find(check=>check.key==='SIGNAL_FOREX_PROVIDER')?.ready,false);
  const unavailable=await loadSignalModeReadiness(makeDb('forex',true),env,now);assert.equal(unavailable.signalForexFeed.configurationError,'SIGNAL_FOREX_SETTINGS_UNAVAILABLE');
});
