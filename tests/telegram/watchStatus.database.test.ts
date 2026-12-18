import assert from 'node:assert/strict';
import test from 'node:test';
import type {PGlite} from '@electric-sql/pglite';
import {createDb as createContentDb} from './contentPolicy.database.fixtures.ts';

const rows=async(db:PGlite,sql:string,args:unknown[]=[]) => (await db.query<any>(sql,args)).rows;
const room='-1001234567890';
async function createDb(){
 const db=await createContentDb({presentation:true});
 await db.exec(`alter table canonical_telegram_delivery_parts add column first_delivered_message_id text,
  add column first_delivered_chat_id text,add column first_delivered_at timestamptz;
  create table ai_opportunity_plans(id uuid primary key,plan_hash text,plan jsonb,mode text);
  create table ai_opportunity_events(id text primary key,opportunity_id uuid,plan_hash text,event_type text,occurred_at timestamptz,event jsonb,state jsonb);`);
 return db;
}
type SeedOptions={type?:'ACTIVE'|'INVALIDATED'|'EXPIRED';noWatch?:boolean;childSent?:boolean;childDelivered?:boolean;watchSent?:boolean;watchDelivered?:boolean;watchChat?:string;childChat?:string;differentOpportunity?:boolean;differentHash?:boolean;mode?:string};
let messageCounter=100;
async function seed(db:PGlite,options:SeedOptions={}){
 const opportunity=crypto.randomUUID(),hash=crypto.randomUUID(),type=options.type??'ACTIVE';
 const at=new Date(Date.now()-60_000).toISOString(),watchAt=new Date(Date.parse(at)-60_000).toISOString();
 const plan={id:opportunity,market:'crypto',sourceSymbol:'BTCUSDT',confirmation:{price:100},stop:90,targets:{tp1:110,tp2:120},provenance:{planHash:hash}};
 await rows(db,'insert into ai_opportunity_plans values($1,$2,$3,$4)',[opportunity,hash,JSON.stringify(plan),options.mode??'PUBLISH']);
 async function event(eventType:string,time:string,sent:boolean,delivered:boolean,chat:string,isWatch=false){
  const eventId=crypto.randomUUID(),canonicalId=crypto.randomUUID(),work=crypto.randomUUID(),part=crypto.randomUUID(),message=String(++messageCounter);
  const planId=isWatch&&options.differentOpportunity?crypto.randomUUID():opportunity,planHash=isWatch&&options.differentHash?crypto.randomUUID():hash;
  const sourceEvent={id:eventId,opportunityId:planId,type:eventType,at:time,stateVersion:isWatch?1:2};
  const state={status:isWatch?'WATCH':eventType==='ACTIVE'?'ACTIVE':'CLOSED',version:isWatch?1:2};
  await rows(db,'insert into ai_opportunity_events values($1,$2,$3,$4,$5,$6,$7)',[eventId,planId,planHash,eventType,time,JSON.stringify(sourceEvent),JSON.stringify(state)]);
  await rows(db,"insert into canonical_lifecycle_events(id,event_key,event_type,event_version,occurred_at,payload) values($1,$2,'AI_OPPORTUNITY',1,$3,$4)",[canonicalId,'ai-opportunity:'+eventId,time,JSON.stringify({event_id:eventId,opportunity_id:planId,plan_hash:planHash,event_type:eventType})]);
  await rows(db,"insert into signal_publication_work(id,entity_type,entity_id,event_type,event_version,destination,event_key,status) values($1,'lifecycle_event',$2,'AI_OPPORTUNITY',1,'vip_crypto',$3,$4)",[work,canonicalId,'ai-opportunity:'+eventId+':vip_crypto',sent?'sent':'pending']);
  await rows(db,'insert into canonical_telegram_delivery_parts(id,publication_work_id,message_part,state,telegram_message_id,telegram_chat_id,first_delivered_message_id,first_delivered_chat_id,first_delivered_at) values($1,$2,0,$3,$4,$5,$4,$5,$6)',[part,work,delivered?'DELIVERED':'RESERVED',delivered?message:null,delivered?chat:null,delivered?time:null]);
  return {work,part,message,event:sourceEvent,state};
 }
 const watch=options.noWatch?null:await event('WATCH',watchAt,options.watchSent??true,options.watchDelivered??true,options.watchChat??room,true);
 const child=await event(type,at,options.childSent??true,options.childDelivered??true,options.childChat??room);
 return{watch,child,plan,at};
}
const proof=async(db:PGlite,work:string)=>(await rows(db,'select canonical_telegram_watch_status($1) result',[work]))[0].result;

test('original WATCH status proof is service-only and preserves immutable terms for every closure',async()=>{
 const db=await createDb();try{
  for(const [type,status] of [['ACTIVE','CONFIRMED'],['INVALIDATED','CANCELLED'],['EXPIRED','EXPIRED']] as const){
   const s=await seed(db,{type}),result=await proof(db,s.child.work);
   assert.equal(result.status,status);assert.equal(result.message_id,s.watch!.message);assert.equal(result.child_message_id,s.child.message);
   assert.equal(result.chat_id,room);assert.equal(result.destination,'vip_crypto');assert.deepEqual(result.plan,s.plan);
   assert.deepEqual(result.event,s.child.event);assert.deepEqual(result.watch_event,s.watch!.event);assert.deepEqual(result.watch_state,s.watch!.state);
   assert.equal(Date.parse(result.changed_at),Date.parse(s.at));
   const receipt=(await rows(db,'select state,telegram_message_id from canonical_telegram_delivery_parts where id=$1',[s.watch!.part]))[0];
   assert.deepEqual(receipt,{state:'DELIVERED',telegram_message_id:s.watch!.message},'proof read does not alter receipts');
  }
  for(const role of ['anon','authenticated'])assert.equal((await rows(db,"select has_function_privilege($1,'canonical_telegram_watch_status(uuid)','EXECUTE') allowed",[role]))[0].allowed,false);
  assert.equal((await rows(db,"select has_function_privilege('service_role','canonical_telegram_watch_status(uuid)','EXECUTE') allowed"))[0].allowed,true);
  await db.exec("set fixture.role='authenticated'");
  await assert.rejects(proof(db,crypto.randomUUID()),/SERVICE_ROLE_REQUIRED/);
 }finally{await db.close();}
});

test('WATCH status proof rejects unsent children, absent parents, cross-room and unrelated-plan receipts',async()=>{
 const db=await createDb();try{
  const invalid:SeedOptions[]=[{noWatch:true},{childSent:false},{childDelivered:false},{watchSent:false},{watchDelivered:false},
   {watchChat:'-1009999999999'},{childChat:'-1009999999999'},{differentOpportunity:true},{differentHash:true},{mode:'SHADOW'}];
  for(const options of invalid){const s=await seed(db,options);assert.equal(await proof(db,s.child.work),null,JSON.stringify(options));}
  const s=await seed(db);assert(await proof(db,s.child.work));
  await db.exec("update telegram_audience_configuration set chat_id='-1009999999999' where audience='VIP_CRYPTO'");
  assert.equal(await proof(db,s.child.work),null,'reconfigured channel cannot inherit an old WATCH edit');
  await db.query('update telegram_audience_configuration set chat_id=$1,enabled=false where audience=$2',[room,'VIP_CRYPTO']);
  assert.equal(await proof(db,s.child.work),null,'disabled audience cannot be edited');
  await db.exec("update telegram_audience_configuration set enabled=true,bot_permission_verified_at=null where audience='VIP_CRYPTO'");
  assert.equal(await proof(db,s.child.work),null,'unverified bot permission cannot authorize an edit');
 }finally{await db.close();}
});
