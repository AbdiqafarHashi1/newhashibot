import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolveSignalEnvironment,signalConnectionStatus,signalValuesForSave,signalBotToken,type SignalConnection} from '../../supabase/functions/_shared/signal-service-settings.ts';
import {inspectSignalConnection,handleSignalSetupAction} from '../../supabase/functions/_shared/signal-setup-admin.ts';
import {signalConnectionInspection} from '../../supabase/functions/_shared/signal-connection-inspection.ts';
import {canonicalTelegramReply,canonicalTelegramEditAllowed} from '../../supabase/functions/_shared/telegram-reply-target.ts';
import {safeTelegramError} from '../../supabase/functions/_shared/telegram-safe-errors.ts';
import {customerTelegramLink} from '../../supabase/functions/_shared/customer-telegram-link.ts';
import {verifyAcquisitionDestination} from '../../supabase/functions/_shared/acquisition-destinations.ts';
import {verifyHubChannel} from '../../supabase/functions/_shared/telegram-hub.ts';
import {TelegramCanonicalTransport} from '../../supabase/functions/_shared/canonical-publication-runtime.ts';
import {processCanonicalPublicationBatch} from '../../supabase/functions/_shared/canonical-publication-worker.ts';

const token='123456789:synthetic_token_for_offline_test_only';
const key='sk-synthetic_key_for_offline_test_only';
const saved=(values:Record<string,string>,verified=true):SignalConnection=>({revision:3,verified_revision:verified?3:null,verified_at:verified?'2026-12-16T00:00:00Z':null,identity:{},last_error:null,values});
const fallback=(name:string)=>({OPENAI_API_KEY:'existing-env-key',TELEGRAM_BOT_TOKEN:'existing-env-token',UNRELATED:'preserved'}[name]);

test('existing environment remains authoritative until explicit Vault override; unverified replacements fail closed',()=>{
 assert.equal(resolveSignalEnvironment({},fallback)('OPENAI_API_KEY'),'existing-env-key');
 const config={OPENAI:saved({OPENAI_API_KEY:key},false)};
 assert.equal(resolveSignalEnvironment(config,fallback)('OPENAI_API_KEY'),undefined);
 assert.equal(resolveSignalEnvironment(config,fallback,true)('OPENAI_API_KEY'),key);
 assert.equal(resolveSignalEnvironment(config,fallback)('TELEGRAM_BOT_TOKEN'),'existing-env-token');
 assert.equal(resolveSignalEnvironment(config,fallback)('UNRELATED'),'preserved');
 assert.deepEqual(signalValuesForSave('OPENAI',{OPENAI_API_KEY:''}),{});
 assert.throws(()=>signalValuesForSave('OPENAI',{SUPABASE_SERVICE_ROLE_KEY:'blocked'}),/FIELDS_INVALID/);
 assert.throws(()=>signalValuesForSave('TELEGRAM',{TELEGRAM_BOT_TOKEN:'invalid'}),/FIELDS_INVALID/);
});

test('browser status returns presence only and model changes invalidate current model proof',()=>{
 const connection={...saved({OPENAI_API_KEY:key}),identity:{model:'model-before'}};
 const status=signalConnectionStatus('OPENAI',connection,fallback,'model-after');
 assert.equal(status.configured,true);assert.equal(status.state,'PRESENT_UNVERIFIED');assert.equal(status.last_error,'MODEL_CHECK_REQUIRED');
 assert.equal(JSON.stringify(status).includes(key),false);
 assert.equal(signalConnectionStatus('OPENAI',connection,fallback,'model-before').state,'AUTH_VERIFIED');
 assert.equal(signalConnectionStatus('OPENAI',undefined,fallback).state,'PRESENT_UNVERIFIED');
});

test('auth checks use getMe and retrieve model only, never generation or messages, and redact URL exceptions',async()=>{
 const calls:{url:string;method:string}[]=[];
 const fetcher:typeof fetch=async(url,init)=>{calls.push({url:String(url),method:init?.method??'GET'});return new Response(JSON.stringify(String(url).includes('openai')?{id:'model-test'}:{ok:true,result:{is_bot:true,id:123456789,username:'synthetic_bot'}}));};
 const env=(name:string)=>name==='OPENAI_API_KEY'?key:name==='TELEGRAM_BOT_TOKEN'?token:undefined;
 assert.equal((await inspectSignalConnection('OPENAI',env,'model-test',fetcher)).verified,true);
 assert.equal((await inspectSignalConnection('TELEGRAM',env,'',fetcher)).verified,true);
 assert(calls.every(call=>call.method==='GET'));
 assert(calls[0].url.endsWith('/v1/models/model-test'));assert(calls[1].url.endsWith('/getMe'));
 const failing:typeof fetch=async(url)=>{throw Error('Failed at '+String(url));};
 const failure=await inspectSignalConnection('TELEGRAM',env,'',failing);
 assert.equal(failure.error,'CONNECTION_CHECK_FAILED');assert(!JSON.stringify(failure).includes(token));
 await assert.rejects(customerTelegramLink({},token,false,failing),error=>!String(error).includes(token));
 await assert.rejects(verifyAcquisitionDestination(token,'-100123',failing),/TELEGRAM_PERMISSION_CHECK_FAILED/);
 assert.equal(safeTelegramError(Error('GET https://api.telegram.org/bot'+token+'/getMe')),'TELEGRAM_REQUEST_UNAVAILABLE');
});

test('connection_status handles all failures before the engine generation or alert-delivery paths',async()=>{
 let rpc=0,fetches=0;
 const db={rpc:async()=>{rpc++;return {data:null,error:Error('store temporarily unavailable')}}};
 assert.equal(await signalConnectionInspection(db,{action:'scheduled'},fallback),null);assert.equal(rpc,0);
 const status=await signalConnectionInspection(db,{action:'connection_status',verify:true},fallback,async()=>{fetches++;throw Error('Unexpected network')});
 assert.equal(status?.state,'UNAVAILABLE');assert.equal(fetches,0);assert.equal(status?.no_generation,true);assert.equal(status?.no_message,true);
 const engine=await readFile('supabase/functions/intelligence-engine/index.ts','utf8');
 assert(engine.indexOf('authorizeInternalOrAdmin(req, supabase)')<engine.indexOf('await signalConnectionInspection'));
 assert(engine.indexOf('if (inspection) return')<engine.indexOf('await professionalSignalProgramEnabled'));
 assert(engine.indexOf('if (inspection) return')<engine.indexOf('const output = await generateIntelligenceWhenAllowed'));
 assert(engine.includes("error:'UNKNOWN_ACTION'"));
});

test('connection_status reports Forex presence without returning feed identifiers or performing a quote request',async()=>{
 const secret='synthetic-oanda-secret',account='synthetic-account-123',feedId='private-feed-label';
 const calls:string[]=[];
 const db={rpc:async(name:string)=>{calls.push(name);return {data:name==='load_hashibot_signal_runtime_settings'?
  {revision:1,lane:'OFF',source_mode:'AI_ONLY',markets:['crypto','forex'],crypto_symbol_budget:5}:name==='load_hashibot_signal_forex_connection'?null:{},error:null};},
  from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:null,error:null})})})})};
 const env=(name:string)=>({SIGNAL_FOREX_PROVIDER:'oanda',OANDA_SIGNAL_ENVIRONMENT:'practice',OANDA_SIGNAL_FEED_ID:feedId,
  OANDA_SIGNAL_TOKEN:secret,OANDA_SIGNAL_ACCOUNT_ID:account}[name]);
 const result=await signalConnectionInspection(db,{action:'connection_status'},env,async()=>{throw Error('NETWORK_NOT_ALLOWED')});
 assert.equal(result?.forex.state,'PRESENT_UNVERIFIED');assert.equal(result?.forex.configured,true);
 const forex=result!.forex as any;
 assert.equal(forex.provider,'oanda');assert.equal(forex.source,'EDGE_ENVIRONMENT');assert.equal(forex.feed_present,true);
 assert.equal(forex.token_present,true);assert.equal(forex.account_present,true);assert.equal(forex.live_data_verified,false);
 for(const value of [secret,account,feedId])assert(!JSON.stringify(result).includes(value));
 assert(calls.every(name=>name.startsWith('load_')));assert.equal(result?.no_generation,true);assert.equal(result?.no_message,true);
});

test('legacy verification never copies a secret or mutates a setting; concurrent revisions reject before provider call',async()=>{
 const rpcs:string[]=[];
 const db={rpc:async(name:string)=>{rpcs.push(name);return{data:{},error:null}},from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{provider:'openai',analysis_model:'model-test'},error:null})})})})};
 const result=await handleSignalSetupAction(db,'actor',{action:'VERIFY_SIGNAL_CONNECTION',service:'OPENAI',expected_revision:0},()=>key,async()=>new Response(JSON.stringify({id:'model-test'})));
 assert.equal(result.state,'AUTH_VERIFIED');assert.equal(result.persistent,false);assert.deepEqual(rpcs,['load_hashibot_signal_connections']);
 await assert.rejects(handleSignalSetupAction(db,'actor',{action:'SAVE_SIGNAL_CONNECTION',service:'OPENAI',expected_revision:1,values:{OPENAI_API_KEY:key}},fallback),/CHANGED_RELOAD/);
});

test('first Telegram save preserves valid Edge companions and omits incompatible legacy values',async()=>{
 const webhook='w'.repeat(64),worker='r'.repeat(64);
 const cases=[
  {webhook:'legacy-short',worker:'legacy+'.repeat(8),preserved:{}},
  {webhook,worker,preserved:{TELEGRAM_WEBHOOK_SECRET:webhook,TELEGRAM_WORKER_SECRET:worker}},
  {webhook:'x'.repeat(257),worker,preserved:{TELEGRAM_WORKER_SECRET:worker}},
  {webhook,worker:'x'.repeat(1025),preserved:{TELEGRAM_WEBHOOK_SECRET:webhook}},
 ];
 for(const example of cases){
  const legacy:Record<string,string>={TELEGRAM_BOT_TOKEN:'987654321:previous_synthetic_bot_token',TELEGRAM_WEBHOOK_SECRET:example.webhook,TELEGRAM_WORKER_SECRET:example.worker};
  const env=(name:string)=>legacy[name];
  let connection:SignalConnection|undefined,writes=0,checks=0;
  const db={rpc:async(name:string,args:any)=>{
   if(name==='load_hashibot_signal_connections')return{data:connection?{TELEGRAM:connection}:{},error:null};
   if(name==='save_hashibot_signal_connection'){
    writes++;assert.equal(args.p_expected_revision,0);
    assert.deepEqual(args.p_values,{TELEGRAM_BOT_TOKEN:token,...example.preserved});
    connection={...saved({TELEGRAM_WEBHOOK_SECRET:'g'.repeat(64),TELEGRAM_WORKER_SECRET:'h'.repeat(64),...args.p_values},false),revision:1};
    return{data:{state:'SAVED',service:'TELEGRAM',revision:1},error:null};
   }
   assert.equal(name,'record_hashibot_signal_verification');assert.equal(args.p_verified,false);
   assert.equal(args.p_error,'KEY_REJECTED');
   connection={...connection!,last_error:args.p_error};
   return{data:{state:'CHECK_FAILED',last_error:args.p_error},error:null};
  }};
  const fetcher:typeof fetch=async()=>{checks++;return new Response('{}',{status:401});};
  const result=await handleSignalSetupAction(db,'actor',{action:'SAVE_SIGNAL_CONNECTION',service:'TELEGRAM',expected_revision:0,values:{TELEGRAM_BOT_TOKEN:token}},env,fetcher);
  assert.equal(writes,1);assert.equal(checks,0);assert.equal(result.connection.source,'VAULT');
  assert.equal(result.connection.state,'PRESENT_UNVERIFIED');assert(!JSON.stringify(result).includes(token));
  for(const name of Object.keys(legacy))assert.equal(resolveSignalEnvironment({TELEGRAM:connection!},env)(name),undefined);
  assert.equal(await signalBotToken(db),'');
  const checked=await handleSignalSetupAction(db,'actor',{action:'VERIFY_SIGNAL_CONNECTION',service:'TELEGRAM',expected_revision:1},env,fetcher);
  assert.equal(checked.state,'CHECK_FAILED');assert.equal(checks,1);
  assert.equal(await signalBotToken(db),'');
  assert.equal(resolveSignalEnvironment({TELEGRAM:connection!},env)('TELEGRAM_BOT_TOKEN'),undefined);
 }
});

test('first-save legacy imports never bypass validation of explicitly supplied Telegram fields',async()=>{
 let writes=0;
 const db={rpc:async(name:string)=>{if(name!=='load_hashibot_signal_connections')writes++;return{data:{},error:null};}};
 const env=(name:string)=>name==='TELEGRAM_BOT_TOKEN'?token:'s'.repeat(64);
 for(const values of [
  {TELEGRAM_BOT_TOKEN:'invalid'},
  {TELEGRAM_BOT_TOKEN:token,TELEGRAM_WEBHOOK_SECRET:'short'},
  {TELEGRAM_BOT_TOKEN:token,TELEGRAM_WORKER_SECRET:'invalid+'.repeat(8)},
 ])await assert.rejects(handleSignalSetupAction(db,'actor',{action:'SAVE_SIGNAL_CONNECTION',service:'TELEGRAM',expected_revision:0,values},env),/SIGNAL_CONNECTION_FIELDS_INVALID/);
 assert.equal(writes,0);
});

test('native management gets optional empty notification token on outage while durable publication retries',async()=>{
 const db={rpc:async()=>{throw Error('temporary store outage')}};
 assert.equal(await signalBotToken(db),'');
 await assert.rejects(signalBotToken(db,true),/SIGNAL_CONNECTIONS_UNAVAILABLE/);
 let network=0;const transport=new TelegramCanonicalTransport(db,async()=>{network++;throw Error('Unexpected network')});
 const result=await transport.send({destination:'vip_crypto',customerId:null,text:'test',identity:'reserved-test'});
 assert.equal(result.kind,'retry');assert.equal(network,0);
});

test('reply and edit require same-room receipt proof; missing parents never become standalone messages',async()=>{
 const same={rpc:async()=>({data:{required:true,reply_message_id:'42',reply_chat_id:'-100123'},error:null})};
 assert.deepEqual(await canonicalTelegramReply(same,'part','vip_crypto','-100123'),{message_id:42,allow_sending_without_reply:false});
 await assert.rejects(canonicalTelegramReply(same,'part','vip_crypto','-100999'),/PROOF_UNAVAILABLE/);
 await assert.rejects(canonicalTelegramReply({rpc:async()=>({data:{required:true},error:null})},'part','vip_crypto','-100123'),/ORIGINAL_MESSAGE_REQUIRED/);
 await assert.rejects(canonicalTelegramEditAllowed({rpc:async()=>({data:false,error:null})},'part','vip_crypto','-100999','42'),/ROOM_PROOF_REQUIRED/);
 const claims:any[]=[{id:'work',entityType:'signal',entityId:'signal',eventType:'SIGNAL_QUALIFIED',eventVersion:2,destination:'vip_crypto',customerId:null,attemptCount:0,leaseToken:'lease'}];
 let sends=0;const completed:any[]=[];
 const result=await processCanonicalPublicationBatch({workerId:'test',store:{claim:async()=>claims,loadTruth:async()=>({...claims[0],occurredAt:new Date().toISOString(),payload:{}}),reservePart:async()=>({state:'SEND',deliveryId:'part',operation:'EDIT',previousMessageId:'42'}),finishPart:async(value)=>{completed.push(value)},finishClaim:async()=>{}},transport:{send:async()=>{sends++;return{kind:'accepted',messageId:'99'}},edit:async()=>({kind:'missing_original',reason:'missing'})},render:()=>[{text:'existing plan update'}]});
 assert.equal(sends,0);assert.equal(result[0].state,'SUPPRESSED');assert.equal(completed[0].reason,'ORIGINAL_MESSAGE_MISSING_REVIEW_REQUIRED');
});

test('transport holds cross-room edit before a colliding message id can reach Telegram',async()=>{
 let sent=0;
 const db={rpc:async(name:string)=>({data:name==='load_hashibot_signal_connections'?{TELEGRAM:saved({TELEGRAM_BOT_TOKEN:token})}:name==='authorize_canonical_telegram_dispatch'?{allowed:true}:false,error:null}),from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{chat_id:'-100999',enabled:true,bot_permission_verified_at:'2026-12-16T00:00:00Z'},error:null})})})})};
 const result=await new TelegramCanonicalTransport(db,async()=>{sent++;throw Error('must not send')}).edit({destination:'vip_crypto',customerId:null,text:'update',identity:'new-part',messageId:'42'});
 assert.equal(result.kind,'suppressed');assert.equal(sent,0);
});

test('room permission proof uses token and revision from one snapshot despite an older caller environment',async()=>{
 const requests:string[]=[];let revision=0;
 const db={rpc:async(name:string,args:any)=>{if(name==='load_hashibot_signal_connections')return{data:{TELEGRAM:saved({TELEGRAM_BOT_TOKEN:token})},error:null};revision=args.p_bot_revision;return{data:true,error:null}},from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{chat_id:'-100123'},error:null})})})})};
 await verifyHubChannel(db,()=> '999999:older_token_that_must_not_be_used','actor','VIP_CRYPTO',async(url)=>{
  requests.push(String(url));return new Response(JSON.stringify({ok:true,result:String(url).endsWith('/getMe')?{id:123456789}:String(url).endsWith('/getChat')?{id:-100123,type:'channel',title:'Test'}:{status:'administrator',can_post_messages:true,can_invite_users:true,can_restrict_members:true}}));
 });
 assert.equal(revision,3);assert(requests.every(url=>url.includes(token)));assert(requests.every(url=>!url.includes('older_token')));
});
