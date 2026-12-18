import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {createDb as createHistoricalDb,owner,enabled,seed,claimed,begin} from './contentPolicy.database.fixtures.ts';

const createDb=()=>createHistoricalDb({presentation:true});
const rows=async(db:PGlite,sql:string,args:unknown[]=[]) => (await db.query<any>(sql,args)).rows;
const policy=async(db:PGlite,audience='VIP_CRYPTO')=>(await rows(db,'select * from telegram_channel_content_policy where audience=$1',[audience]))[0];
async function save(db:PGlite,content:Record<string,boolean>,cap=3){
 const p=await policy(db);
 return (await rows(db,'select save_telegram_content_policy($1,$2,$3,true,$4,$5) result',[owner,p.audience,p.version,JSON.stringify(content),cap]))[0].result;
}
async function anotherMilestone(db:PGlite,original:Awaited<ReturnType<typeof seed>>,outcome:'TP1'|'TP2'|'STOP',suffix=outcome){
 const event=structuredClone(original.snap.event);event.id=crypto.randomUUID();
 event.event_key=String(event.payload.setup_id)+':'+suffix;event.payload.outcome=outcome;
 event.payload.level=outcome==='TP1'?110:outcome==='TP2'?120:90;
 await rows(db,'insert into canonical_lifecycle_events(id,event_key,event_type,event_version,occurred_at,payload) values($1,$2,$3,1,$4,$5)',[event.id,event.event_key,event.event_type,event.occurred_at,JSON.stringify(event.payload)]);
 const work=crypto.randomUUID(),lease=crypto.randomUUID(),part=crypto.randomUUID();
 await rows(db,"insert into signal_publication_work(id,entity_type,entity_id,event_type,event_version,destination,status,lease_token) values($1,'lifecycle_event',$2,$3,1,'vip_crypto','processing',$4)",[work,event.id,event.event_type,lease]);
 await rows(db,"insert into canonical_telegram_delivery_parts(id,publication_work_id,message_part,state) values($1,$2,0,'RESERVED')",[part,work]);
 await rows(db,"select finish_canonical_delivery_part($1,'DELIVERED','702')",[part]);
 await rows(db,"select record_canonical_telegram_room($1,'702',$2)",[part,original.room]);
 await rows(db,"select finish_signal_publication_work($1,$2,'sent')",[work,lease]);
 return work;
}

test('confirmed feed is default; public watches and result images have separate persisted controls',async()=>{
 const db=await createDb();try{
  for(const audience of ['FREE','VIP_CRYPTO','VIP_FOREX_GOLD']){
   const p=await policy(db,audience);
   assert.equal(p.content.conditional_setups,false);assert.equal(p.content.new_signals,true);
   assert.equal(p.content.expiry,true);assert.equal(p.content.cancellation,true);
   assert.equal(p.content.tp1_images,true);assert.equal(p.content.result_images,true);assert.equal(p.tp1_image_daily_cap,3);
  }
  assert.equal((await policy(db,'ADMIN')).content.result_images,false);
  assert.equal((await rows(db,'select enabled from subscriber_media_settings'))[0].enabled,false,'renderer deployment must precede activation');
  const p=await policy(db);await save(db,{...p.content,conditional_setups:true});
  assert.equal((await policy(db)).content.conditional_setups,true,'existing control remains user-selectable');
 }finally{await db.close();}
});

test('template upgrade suppresses only pending old artwork and preserves sent or uncertain receipts',async()=>{
 const db=await createHistoricalDb();try{
  await enabled(db);
  await seed(db);const [sent]=await claimed(db);assert.equal((await begin(db,sent)).allowed,true);
  await rows(db,"select finish_subscriber_media($1,$2,'SENT',$3)",[sent.id,sent.lease_token,JSON.stringify({chat_id:sent.telegram_chat_id,message_id:'801',reply_to_message_id:sent.parent_message_id,file_id:'sent-file',file_unique_id:'sent-unique'})]);
  await seed(db);const [uncertain]=await claimed(db);assert.equal((await begin(db,uncertain)).allowed,true);
  await rows(db,"select finish_subscriber_media($1,$2,'UNCERTAIN',null,'NETWORK_UNKNOWN')",[uncertain.id,uncertain.lease_token]);
  await seed(db);const [sending]=await claimed(db);assert.equal((await begin(db,sending)).allowed,true);
  const pending=await seed(db);
  const before=await rows(db,'select id,template_version,source_hash,artifact_sha256 from subscriber_lifecycle_media order by created_at');
  await db.exec(readFileSync('supabase/migrations/20261218132000_telegram_presentation_policy.sql','utf8'));
  const after=await rows(db,'select * from subscriber_lifecycle_media order by created_at');
  assert.deepEqual(after.map(m=>({id:m.id,template_version:m.template_version,source_hash:m.source_hash,artifact_sha256:m.artifact_sha256})),before);
  assert.equal(after.find(m=>m.id===sent.id).state,'SENT');assert.equal(after.find(m=>m.id===sent.id).telegram_message_id,'801');
  assert.equal(after.find(m=>m.id===uncertain.id).state,'UNCERTAIN');assert.equal(after.find(m=>m.id===sending.id).state,'SENDING');
  assert.equal(after.find(m=>m.publication_work_id===pending.work).state,'SUPPRESSED');
  assert.equal(after.find(m=>m.publication_work_id===pending.work).last_error,'MEDIA_TEMPLATE_UPGRADED');
  const fresh=await seed(db,{outcome:'TP2'});
  assert.equal((await rows(db,'select template_version from subscriber_lifecycle_media where publication_work_id=$1',[fresh.work]))[0].template_version,'lifecycle-png/v2');
 }finally{await db.close();}
});

test('TP1 and TP2 images are separately idempotent and both use the original confirmed parent',async()=>{
 const db=await createDb();try{
  await enabled(db);const original=await seed(db);await anotherMilestone(db,original,'TP2');await anotherMilestone(db,original,'TP1','DUPLICATE_TP1');
  const media=await rows(db,'select * from subscriber_lifecycle_media order by created_at');
  assert.equal(media.length,2);assert.deepEqual(media.map(m=>m.source_snapshot.event.payload.outcome),['TP1','TP2']);
  assert(media.every(m=>m.parent_event_id===original.snap.parent.id&&m.parent_message_id==='700'));
  const reservations=await rows(db,'select signal_key from subscriber_tp1_media_reservations order by signal_key');
  assert.equal(reservations.length,2);assert(reservations.some(r=>r.signal_key.endsWith(':TP2')));
  for(let i=0;i<2;i++){const [job]=await claimed(db);assert.equal((await begin(db,job)).allowed,true);}
  assert.equal((await rows(db,'select count(*)::int n from telegram_tp1_image_daily_slots'))[0].n,1,'TP2 does not consume or bypass TP1 slots');
 }finally{await db.close();}
});

test('TP2 and stop cards retain truth checks and do not depend on the TP1 image cap',async()=>{
 const db=await createDb();try{
  await enabled(db);const p=await policy(db);await save(db,{...p.content,tp1_images:false},0);
  for(const outcome of ['TP2','STOP'] as const){
   await seed(db,{outcome});const [job]=await claimed(db);assert(job,outcome);assert.equal((await begin(db,job)).allowed,true);
  }
  assert.equal((await rows(db,'select count(*)::int n from telegram_tp1_image_daily_slots'))[0].n,0);
  await seed(db,{outcome:'TP2',mutate:s=>{s.event.payload.level=121;}});
  await seed(db,{outcome:'STOP',mutate:s=>{s.event.payload.level=89;}});
  await seed(db,{outcome:'TP2',noParent:true});
  assert.equal((await rows(db,'select count(*)::int n from subscriber_lifecycle_media'))[0].n,2,'wrong prices and absent delivered activation never create cards');
 }finally{await db.close();}
});

test('muting result images preserves outcome texts and cannot replay paused cards',async()=>{
 const db=await createDb();try{
  await enabled(db);await seed(db,{outcome:'STOP'});const [job]=await claimed(db);
  const p=await policy(db);await save(db,{...p.content,result_images:false});
  assert.equal((await begin(db,job)).allowed,false);
  const hidden=await seed(db,{outcome:'TP2'});
  assert.equal((await rows(db,'select status from signal_publication_work where id=$1',[hidden.work]))[0].status,'sent');
  const after=await policy(db);await save(db,{...after.content,result_images:true});
  assert.equal((await claimed(db)).length,0);
  await seed(db,{outcome:'STOP'});assert.equal((await claimed(db)).length,1);
 }finally{await db.close();}
});

test('Free result cards require an outcome-matching private qualification and preserve redaction',async()=>{
 const db=await createDb();try{
  await enabled(db);
  await seed(db,{free:true,outcome:'STOP'});
  assert.equal((await rows(db,'select count(*)::int n from subscriber_lifecycle_media'))[0].n,0,'TP1 evidence cannot qualify a stop');
  await seed(db,{free:true,outcome:'STOP',mutate:s=>{s.qualification!.event.payload.outcome='STOP';s.qualification!.event.payload.level=90;}});
  const [job]=await claimed(db);assert(job);assert.equal(job.destination,'free');assert.equal((await begin(db,job)).allowed,true);
 }finally{await db.close();}
});

test('outcome replies prefer ACTIVE over WATCH and never cross rooms or plans',async()=>{
 const db=new PGlite();try{
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;
   create function auth.role() returns text language sql as $$select 'service_role'$$;
   create table signal_publication_work(id uuid primary key,entity_type text,entity_id uuid,event_type text,event_version int,destination text,event_key text,status text,lease_expires_at timestamptz);
   create table canonical_lifecycle_events(id uuid primary key,event_key text,event_type text,event_version int,occurred_at timestamptz,payload jsonb,signal_id uuid);
   create table canonical_telegram_delivery_parts(id uuid primary key,publication_work_id uuid,message_identity text,state text,message_part int,telegram_message_id text,telegram_chat_id text,first_delivered_message_id text,first_delivered_chat_id text,first_delivered_at timestamptz,created_at timestamptz default now());`);
  const migration=readFileSync('supabase/migrations/20261218132000_telegram_presentation_policy.sql','utf8');
  const start=migration.indexOf('create or replace function public.canonical_telegram_reply_target(');
  await db.exec(migration.slice(start,migration.indexOf('end$$;',start)+7));
  const at=Date.now()-60_000;
  async function add(type:string,ms:number,message:string|null,opportunity='same-plan',chat='-1001'){
   const id=crypto.randomUUID(),work=crypto.randomUUID(),identity=crypto.randomUUID();
   await rows(db,"insert into canonical_lifecycle_events values($1,$2,'AI_OPPORTUNITY',1,$3,$4,null)",[id,'event:'+id,new Date(at+ms).toISOString(),JSON.stringify({event_type:type,opportunity_id:opportunity,plan_hash:'same-hash'})]);
   await rows(db,"insert into signal_publication_work values($1,'lifecycle_event',$2,'AI_OPPORTUNITY',1,'vip_crypto',$3,$4,now()+interval '5 minutes')",[work,id,'event:'+id+':vip_crypto',message?'sent':'processing']);
   await rows(db,'insert into canonical_telegram_delivery_parts(id,publication_work_id,message_identity,state,message_part,telegram_message_id,telegram_chat_id,first_delivered_message_id,first_delivered_chat_id) values($1,$2,$3,$4,0,$5,$6,$5,$6)',[crypto.randomUUID(),work,identity,message?'DELIVERED':'RESERVED',message,message?chat:null]);
   return identity;
  }
  await add('WATCH',0,'42');const active=await add('ACTIVE',1000,null);
  const reply=async(identity:string,chat='-1001')=>(await rows(db,"select canonical_telegram_reply_target($1,'vip_crypto',$2) r",[identity,chat]))[0].r;
  assert.equal((await reply(active)).reply_message_id,'42');
  await add('ACTIVE',1500,'43');const target=await add('TP1',2000,null);
  assert.equal((await reply(target)).reply_message_id,'43');
  assert.equal((await reply(target,'-1002')).reply_message_id,null);
  const noActivation=await add('SL',3000,null,'orphan');assert.deepEqual(await reply(noActivation),{required:true,reply_message_id:null,reply_chat_id:null});
  await add('WATCH',0,'44','cancelled-watch');const cancelled=await add('INVALIDATED',3000,null,'cancelled-watch');
  assert.equal((await reply(cancelled)).reply_message_id,'44');
  const freshConfirmed=await add('ACTIVE',3000,null,'no-public-watch');assert.equal((await reply(freshConfirmed)).required,false);
 }finally{await db.close();}
});
