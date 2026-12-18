import assert from 'node:assert/strict';
import test from 'node:test';
import {assertPhaseOTelegramContentAllowed,checkTelegramContentPolicy,generateIntelligenceWhenAllowed,saveTelegramContentPolicy,TELEGRAM_CONTENT_KEYS} from '../../supabase/functions/_shared/telegram-content-policy.ts';
import {TelegramCanonicalTransport} from '../../supabase/functions/_shared/canonical-publication-runtime.ts';
import {processCanonicalPublicationBatch,type PublicationStore} from '../../supabase/functions/_shared/canonical-publication-worker.ts';

test('all intended news rooms muted skips the actual generation callback, including paid model/search work',async()=>{
 const calls:unknown[]=[];let paid=0;
 const db={async rpc(name:string,args:unknown){calls.push([name,args]);return {data:{allowed:false,reason:'TELEGRAM_CONTENT_MUTED:news'},error:null};}};
 for(const market of ['crypto','forex'] as const){
  assert.equal(await generateIntelligenceWhenAllowed(db,{market,kind:'news_digest',at:new Date('2026-12-13T08:00:00Z')},async()=>{paid++;return 'charged';}),null);
 }
 assert.equal(paid,0);assert.deepEqual(calls,[['check_telegram_content_policy',{p_audience:'VIP_CRYPTO',p_category:'news'}],['check_telegram_content_policy',{p_audience:'VIP_FOREX_GOLD',p_category:'news'}]],'Free is not a news recipient in the approved allocation');
});
test('policy read errors and malformed permissions fail before spending; one allowed intended audience can generate',async()=>{
 let calls=0;const generate=async()=>{calls++;return 'evidence';};const input={market:'crypto' as const,kind:'news_digest',at:new Date()};
 for(const db of [{async rpc(){return {data:{allowed:true},error:{message:'db down'}};}},{async rpc(){return {data:{allowed:'true'},error:null};}},{async rpc(){throw Error('network');}}])
  await assert.rejects(generateIntelligenceWhenAllowed(db,input,generate),/TELEGRAM_CONTENT_POLICY_UNAVAILABLE/);
 assert.equal(calls,0);
 assert.equal(await generateIntelligenceWhenAllowed({async rpc(){return {data:{allowed:true,version:4},error:null};}},input,generate),'evidence');assert.equal(calls,1);
});
test('Phase O refuses muted channel generation while preserving private manual exports',async()=>{
 let reads=0;const db={async rpc(){reads++;return {data:{allowed:false,reason:'TELEGRAM_CHANNEL_PAUSED'},error:null};}};
 await assert.rejects(assertPhaseOTelegramContentAllowed(db,{platform:'TELEGRAM',audience:'VIP_CRYPTO'},'EDUCATION'),/TELEGRAM_CHANNEL_PAUSED/);
 await assertPhaseOTelegramContentAllowed(db,{platform:'MANUAL_EXPORT'},'EDUCATION');assert.equal(reads,1);
 await assert.rejects(assertPhaseOTelegramContentAllowed(db,{platform:'TELEGRAM',audience:'CUSTOMER',external_identity_ref:'-100123'},'CUSTOMER_GUIDANCE'),/CUSTOMER_DM_REQUIRED/);
});
test('old Phase O jobs remain discarded after re-enable while a newly requested job is eligible',async()=>{
 const db={async rpc(){return {data:{allowed:true,version:3,discarded_before:'2026-12-13T09:00:00Z'},error:null};}};
 const target={platform:'TELEGRAM',audience:'FREE'};
 await assert.rejects(assertPhaseOTelegramContentAllowed(db,target,'EDUCATION','2026-12-12T09:00:00Z'),/DISCARDED_DURING_PAUSE/);
 await assertPhaseOTelegramContentAllowed(db,target,'EDUCATION','2026-12-13T09:01:00Z');
});
test('invalid content switches never reach a privileged save and unavailable sources never grant permission',async()=>{
 let writes=0;const db={async rpc(){writes++;return {data:{state:'SAVED'},error:null};}};
 const body={audience:'FREE',expected_version:1,enabled:false,content:Object.fromEntries(TELEGRAM_CONTENT_KEYS.map(k=>[k,k!=='stop_loss'])),tp1_image_daily_cap:3};
 await assert.rejects(saveTelegramContentPolicy(db,'actor',{...body,tp1_image_daily_cap:3.5}),/POLICY_INVALID/);
 await assert.rejects(saveTelegramContentPolicy(db,'actor',{...body,content:{...body.content,tp1:'true'}}),/POLICY_INVALID/);
 for(const audience of ['FREE','VIP_CRYPTO','VIP_FOREX_GOLD'])
  await assert.rejects(saveTelegramContentPolicy(db,'actor',{...body,audience,content:{...body.content,stop_loss:true}}),/POLICY_INVALID/);
 assert.equal(writes,0);await saveTelegramContentPolicy(db,'actor',body);assert.equal(writes,1);
 await saveTelegramContentPolicy(db,'actor',{...body,audience:'ADMIN',content:{...body.content,stop_loss:true}});assert.equal(writes,2);
 assert.equal((await checkTelegramContentPolicy(db,{audience:'OTHER' as never,category:'news'})).allowed,false);
});
test('current transport refuses muted or unproven canonical sends and edits before touching Telegram',async()=>{
 const previous=(globalThis as any).Deno;(globalThis as any).Deno={env:{get:(key:string)=>key==='TELEGRAM_BOT_TOKEN'?'fixture-secret':''}};
 try{
  for(const response of [{data:{allowed:false,reason:'TELEGRAM_CONTENT_MUTED:tp1'},error:null},{data:null,error:{message:'unavailable'}}]){
   let sent=0;const q={select(){return this;},eq(){return this;},maybeSingle:async()=>({data:{chat_id:'-100123',enabled:true,bot_permission_verified_at:'2026-12-13'},error:null})};
   const transport=new TelegramCanonicalTransport({from:()=>q,rpc:async(name:string)=>name==='load_hashibot_signal_connections'?{data:{},error:null}:response},async()=>{sent++;throw Error('must not dispatch');});
   const input={destination:'vip_crypto',customerId:null,identity:'canonical:id:v1:vip_crypto:p0',text:'Observed TP1'};
   assert.equal((await transport.send(input)).kind,'suppressed');assert.equal((await transport.edit({...input,messageId:'7'})).kind,'suppressed');assert.equal(sent,0);
  }
 }finally{(globalThis as any).Deno=previous;}
});
test('a SQL-suppressed reserved item finishes terminal without a send or tomorrow retry',async()=>{
 let sends=0;const finished:unknown[]=[];
 const claim={id:'job',entityType:'lifecycle_event',entityId:'event',eventType:'TP1',eventVersion:1,destination:'vip_crypto' as const,customerId:null,attemptCount:1,leaseToken:'lease'};
 const store:PublicationStore={claim:async()=>[claim],loadTruth:async()=>({...claim,occurredAt:new Date().toISOString(),payload:{}}),
  reservePart:async()=>({state:'SUPPRESSED',deliveryId:'',reason:'TELEGRAM_CONTENT_MUTED:tp1'}),finishPart:async()=>{throw Error('no dispatched part');},finishClaim:async x=>{finished.push(x);}};
 const result=await processCanonicalPublicationBatch({store,transport:{send:async()=>{sends++;return {kind:'accepted',messageId:'1'};}},render:()=>[{text:'TP1'}],workerId:'test'});
 assert.equal(sends,0);assert.equal(result[0].state,'SUPPRESSED');assert.deepEqual(finished,[{claim,state:'SUPPRESSED',reason:'TELEGRAM_CONTENT_MUTED:tp1',nextAttemptAt:undefined}]);
});
