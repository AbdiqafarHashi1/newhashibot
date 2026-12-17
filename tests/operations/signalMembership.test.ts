import {test} from 'node:test';
import assert from 'node:assert/strict';
import {handleSignalMembershipAction} from '../../supabase/functions/_shared/signal-membership-admin.ts';

function fixture(){
 const token='123456789:offline_test_bot_value',secret='offline_webhook_secret',calls:string[]=[];
 const status:any={state:'OK',connection_revision:2,connection_verified:true,worker_configured:true,webhook_configured:true,webhook_verified:false,job:{installed:true,active:false,cadence:'* * * * *',authorization_current:false},audiences:[{audience:'VIP_CRYPTO',ready:true}]};
 const state={verified:true,failReadback:false,wrongEndpoint:false,rotate:false,unavailable:false,allowedUpdates:['message','chat_join_request','chat_member','callback_query'] as unknown};
 const db={rpc:async(name:string,args:Record<string,unknown>={})=>{
  calls.push(name);
  if(name==='load_hashibot_signal_connections')return {data:{TELEGRAM:{revision:2,verified_revision:state.verified?2:null,verified_at:state.verified?'2026-12-16T00:00:00Z':null,last_error:null,identity:{bot_username:'offline_bot'},values:{TELEGRAM_BOT_TOKEN:token,TELEGRAM_WEBHOOK_SECRET:secret,TELEGRAM_WORKER_SECRET:'offline_worker_secret'}}},error:null};
  if(args.p_actor!=='owner')return {data:null,error:{message:'CONFIRMED_HASHIBOT_ADMIN_REQUIRED'}};
  if(name==='prepare_hashibot_signal_membership'){status.job.active=false;status.job.authorization_current=true;}
  if(name==='record_hashibot_membership_webhook'){
   if(state.rotate)return {data:null,error:{message:'SIGNAL_CONNECTION_CHANGED_RELOAD_REQUIRED'}};
   status.webhook_verified=args.p_verified;
  }
  if(name==='control_hashibot_signal_membership')status.job.active=args.p_enabled;
  const data=structuredClone(status);
  if(name==='hashibot_signal_membership_status'&&state.failReadback&&status.job.active)data.job.authorization_current=false;
  return {data,error:null};
 }};
 const fetcher:typeof fetch=async(url,init)=>{
  const method=String(url).split('/').at(-1)!;calls.push(method);
  if(state.unavailable)throw Error('Transport failed at '+String(url));
  if(method==='setWebhook'){
   const request=JSON.parse(String(init?.body));assert.equal(request.secret_token,secret);assert.equal(request.drop_pending_updates,false);
   assert.deepEqual(request.allowed_updates,['message','chat_join_request','chat_member','callback_query']);
   return new Response(JSON.stringify({ok:true,result:true}));
  }
  return new Response(JSON.stringify({ok:true,result:{url:state.wrongEndpoint?'https://other.example.test/':'https://uqiwbzfcntlcyyewawfc.supabase.co/functions/v1/telegram-membership',pending_update_count:0,allowed_updates:state.allowedUpdates}}));
 };
 return {db,fetcher,state,status,calls,token,secret};
}

test('membership overview is read-only and returns no secret or Telegram calls',async()=>{
 const f=fixture(),result=await handleSignalMembershipAction(f.db,'owner',{action:'SIGNAL_MEMBERSHIP_OVERVIEW'},f.fetcher);
 assert.deepEqual(f.calls,['hashibot_signal_membership_status']);assert(!JSON.stringify(result).includes(f.token));assert(!JSON.stringify(result).includes(f.secret));
});
test('membership start preserves callback queries alongside membership updates, verifies them, then enables and reads back',async()=>{
 const f=fixture(),result=await handleSignalMembershipAction(f.db,'owner',{action:'START_SIGNAL_MEMBERSHIP',expected_revision:2},f.fetcher);
 assert.equal(result.state,'STARTED');assert.equal(result.job.active,true);
 assert.deepEqual(f.calls,['hashibot_signal_membership_status','load_hashibot_signal_connections','prepare_hashibot_signal_membership','setWebhook','getWebhookInfo','record_hashibot_membership_webhook','control_hashibot_signal_membership','hashibot_signal_membership_status']);
 assert(!JSON.stringify(result).includes(f.token));
});
test('membership start and webhook verification reject a missing supported update and invalidate older proof',async()=>{
 const supported=['message','chat_join_request','chat_member','callback_query'];
 for(const action of ['START_SIGNAL_MEMBERSHIP','VERIFY_SIGNAL_MEMBERSHIP_WEBHOOK']){
  for(const missing of supported){
   const f=fixture();f.status.webhook_verified=true;f.state.allowedUpdates=supported.filter(update=>update!==missing);
   await assert.rejects(handleSignalMembershipAction(f.db,'owner',{action,expected_revision:2},f.fetcher),/MEMBERSHIP_WEBHOOK_UPDATES_UNCONFIRMED/);
   assert.equal(f.status.webhook_verified,false);assert.equal(f.status.job.active,false);
   assert(f.calls.includes('record_hashibot_membership_webhook'));assert(!f.calls.includes('control_hashibot_signal_membership'));
   assert.equal(f.calls.includes('setWebhook'),action==='START_SIGNAL_MEMBERSHIP');
  }
 }
});
test('missing, malformed and default-all webhook update lists cannot confirm membership support',async()=>{
 for(const allowedUpdates of [undefined,null,'message,chat_join_request,chat_member,callback_query',[]]){
  const f=fixture();f.state.allowedUpdates=allowedUpdates;
  await assert.rejects(handleSignalMembershipAction(f.db,'owner',{action:'VERIFY_SIGNAL_MEMBERSHIP_WEBHOOK',expected_revision:2},f.fetcher),/MEMBERSHIP_WEBHOOK_UPDATES_UNCONFIRMED/);
  assert.equal(f.status.webhook_verified,false);assert(!f.calls.includes('setWebhook'));assert(!f.calls.includes('control_hashibot_signal_membership'));
 }
});
test('webhook verification accepts all supported updates in any order without resetting the subscription',async()=>{
 const f=fixture();f.state.allowedUpdates=['callback_query','chat_member','my_chat_member','chat_join_request','message'];
 const result=await handleSignalMembershipAction(f.db,'owner',{action:'VERIFY_SIGNAL_MEMBERSHIP_WEBHOOK',expected_revision:2},f.fetcher);
 assert.equal(result.state,'WEBHOOK_VERIFIED');assert.equal(result.webhook_verified,true);assert.equal(result.job.active,false);
 assert(!f.calls.includes('setWebhook'));assert(!f.calls.includes('control_hashibot_signal_membership'));
});
test('admin authority, verified credentials and expected revision are checked before external requests',async()=>{
 for(const kind of ['actor','verification','revision'] as const){const f=fixture();if(kind==='verification')f.state.verified=false;
  await assert.rejects(handleSignalMembershipAction(f.db,kind==='actor'?'customer':'owner',{action:'START_SIGNAL_MEMBERSHIP',expected_revision:kind==='revision'?1:2},f.fetcher));
  assert(!f.calls.includes('setWebhook'));assert(!f.calls.includes('control_hashibot_signal_membership'));
 }
});
test('wrong webhook endpoint or a concurrent credential replacement leaves the prepared job paused',async()=>{
 for(const key of ['wrongEndpoint','rotate'] as const){const f=fixture();f.state[key]=true;
  await assert.rejects(handleSignalMembershipAction(f.db,'owner',{action:'START_SIGNAL_MEMBERSHIP',expected_revision:2},f.fetcher));
  assert.equal(f.status.job.active,false);assert(!f.calls.includes('control_hashibot_signal_membership'));
 }
});
test('uncertain registration is redacted, not retried and cannot activate membership processing',async()=>{
 const f=fixture();f.state.unavailable=true;
 await assert.rejects(handleSignalMembershipAction(f.db,'owner',{action:'START_SIGNAL_MEMBERSHIP',expected_revision:2},f.fetcher),error=>String(error).includes('REQUEST_UNCONFIRMED')&&!String(error).includes(f.token));
 assert.equal(f.calls.filter(call=>call==='setWebhook').length,1);assert.equal(f.status.job.active,false);
});
test('unconfirmed cron readback cannot be reported as started; pause does not contact Telegram',async()=>{
 const f=fixture();f.state.failReadback=true;
 await assert.rejects(handleSignalMembershipAction(f.db,'owner',{action:'START_SIGNAL_MEMBERSHIP',expected_revision:2},f.fetcher),/READBACK_UNCONFIRMED/);
 f.calls.length=0;
 const result=await handleSignalMembershipAction(f.db,'owner',{action:'PAUSE_SIGNAL_MEMBERSHIP',expected_revision:2},f.fetcher);
 assert.equal(result.state,'PAUSED');assert.equal(result.job.active,false);
 assert.deepEqual(f.calls,['hashibot_signal_membership_status','control_hashibot_signal_membership','hashibot_signal_membership_status']);
});
