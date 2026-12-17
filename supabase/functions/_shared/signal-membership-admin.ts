import {loadSignalConnections} from './signal-service-settings.ts';

export const SIGNAL_MEMBERSHIP_ACTIONS=['SIGNAL_MEMBERSHIP_OVERVIEW','PREPARE_SIGNAL_MEMBERSHIP','VERIFY_SIGNAL_MEMBERSHIP_WEBHOOK','START_SIGNAL_MEMBERSHIP','PAUSE_SIGNAL_MEMBERSHIP'] as const;
// This endpoint also handles the existing Breakout Placed/Closed buttons.
export const SIGNAL_MEMBERSHIP_ALLOWED_UPDATES=['message','chat_join_request','chat_member','callback_query'] as const;
type Db={rpc(name:string,args:Record<string,unknown>):PromiseLike<{data:any;error:any}>};
const record=(value:unknown):value is Record<string,any>=>!!value&&typeof value==='object'&&!Array.isArray(value);
async function rpc(db:Db,name:string,args:Record<string,unknown>){const result=await db.rpc(name,args);if(result.error)throw Error(typeof result.error.message==='string'&&/^[A-Z_]{1,100}$/.test(result.error.message)?result.error.message:'SIGNAL_MEMBERSHIP_SETTINGS_UNAVAILABLE');if(!record(result.data)||result.data.state!=='OK')throw Error('SIGNAL_MEMBERSHIP_SETTINGS_UNAVAILABLE');return result.data;}
async function prepare(db:Db,args:Record<string,unknown>){const result=await rpc(db,'prepare_hashibot_signal_membership',args);if(result.job?.installed!==true||result.job?.active!==false||result.job?.authorization_current!==true||result.job?.cadence!=='* * * * *')throw Error('MEMBERSHIP_PREPARATION_READBACK_UNCONFIRMED');return result;}
async function webhook(token:string,method:string,body:Record<string,unknown>,fetcher:typeof fetch){
 try{const response=await fetcher(`https://api.telegram.org/bot${token}/${method}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(8000)});
  const data=await response.json();if(!response.ok||data?.ok!==true)throw Error('unconfirmed');return data.result;
 }catch{throw Error('MEMBERSHIP_WEBHOOK_REQUEST_UNCONFIRMED');}
}
/** Called only after confirmed HashiBot administrator authentication. SQL repeats
 * that authorization and checks the same saved connection revision. */
export async function handleSignalMembershipAction(db:Db,actor:string,body:Record<string,unknown>,fetcher:typeof fetch=fetch){
 const current=await rpc(db,'hashibot_signal_membership_status',{p_actor:actor});
 if(body.action==='SIGNAL_MEMBERSHIP_OVERVIEW')return current;
 if(!Number.isSafeInteger(body.expected_revision)||body.expected_revision!==current.connection_revision)throw Error('SIGNAL_CONNECTION_CHANGED_RELOAD_REQUIRED');
 const args={p_actor:actor,p_expected_revision:body.expected_revision};
 if(body.action==='PAUSE_SIGNAL_MEMBERSHIP'){
  await rpc(db,'control_hashibot_signal_membership',{...args,p_enabled:false});
  const paused=await rpc(db,'hashibot_signal_membership_status',{p_actor:actor});
  if(paused.job?.active!==false)throw Error('MEMBERSHIP_PAUSE_READBACK_UNCONFIRMED');return {...paused,state:'PAUSED'};
 }
 const saved=(await loadSignalConnections(db)).TELEGRAM;
 if(!saved||saved.revision!==body.expected_revision||saved.verified_revision!==saved.revision||!saved.verified_at)throw Error('VERIFIED_TELEGRAM_CONNECTION_REQUIRED');
 const token=saved.values.TELEGRAM_BOT_TOKEN,secret=saved.values.TELEGRAM_WEBHOOK_SECRET;
 if(!token||!secret||!saved.values.TELEGRAM_WORKER_SECRET)throw Error('SIGNAL_MEMBERSHIP_SECRETS_REQUIRED');
 if(body.action==='PREPARE_SIGNAL_MEMBERSHIP')return {...await prepare(db,args),state:'PREPARED_PAUSED'};
 if(!['START_SIGNAL_MEMBERSHIP','VERIFY_SIGNAL_MEMBERSHIP_WEBHOOK'].includes(String(body.action)))throw Error('SIGNAL_MEMBERSHIP_ACTION_INVALID');
 if(body.action==='START_SIGNAL_MEMBERSHIP'){
  if(!Array.isArray(current.audiences)||!current.audiences.some((room:any)=>room.ready===true))throw Error('VERIFIED_ENABLED_CUSTOMER_CHANNEL_REQUIRED');
  await prepare(db,args);
  const registered=await webhook(token,'setWebhook',{url:'https://uqiwbzfcntlcyyewawfc.supabase.co/functions/v1/telegram-membership',secret_token:secret,
   allowed_updates:SIGNAL_MEMBERSHIP_ALLOWED_UPDATES,drop_pending_updates:false},fetcher);
  if(registered!==true)throw Error('MEMBERSHIP_WEBHOOK_REQUEST_UNCONFIRMED');
 }
 const inspected=await webhook(token,'getWebhookInfo',{},fetcher);
 const endpointVerified=record(inspected)&&inspected.url==='https://uqiwbzfcntlcyyewawfc.supabase.co/functions/v1/telegram-membership';
 const updatesVerified=record(inspected)&&Array.isArray(inspected.allowed_updates)&&SIGNAL_MEMBERSHIP_ALLOWED_UPDATES.every(update=>inspected.allowed_updates.includes(update));
 const verified=endpointVerified&&updatesVerified;
 await rpc(db,'record_hashibot_membership_webhook',{...args,p_verified:verified});
 if(!endpointVerified)throw Error('MEMBERSHIP_WEBHOOK_ENDPOINT_MISMATCH');
 if(!updatesVerified)throw Error('MEMBERSHIP_WEBHOOK_UPDATES_UNCONFIRMED');
 if(body.action==='START_SIGNAL_MEMBERSHIP')await rpc(db,'control_hashibot_signal_membership',{...args,p_enabled:true});
 const observed=await rpc(db,'hashibot_signal_membership_status',{p_actor:actor});
 if(observed.connection_revision!==saved.revision||observed.webhook_verified!==true
  ||body.action==='START_SIGNAL_MEMBERSHIP'&&(observed.job?.active!==true||observed.job?.authorization_current!==true||observed.job?.cadence!=='* * * * *'||!observed.audiences?.some((room:any)=>room.ready===true)))throw Error('MEMBERSHIP_START_READBACK_UNCONFIRMED');
 return {...observed,state:body.action==='START_SIGNAL_MEMBERSHIP'?'STARTED':'WEBHOOK_VERIFIED'};
}
