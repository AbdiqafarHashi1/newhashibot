import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { projectSubscriberMediaCard, renderSubscriberMediaPng, subscriberPhotoCaption } from '../../supabase/functions/_shared/subscriber-media-card.ts';
import { mediaSnapshot, freeMediaSnapshot } from './subscriberMedia.fixtures.ts';
import { processSubscriberMedia, SupabaseSubscriberMediaStore, TelegramSubscriberPhotoTransport } from '../../supabase/functions/_shared/subscriber-media-runtime.ts';

const owner='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',customer='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const migration=readFileSync('supabase/migrations/20261213014035_subscriber_lifecycle_media.sql','utf8');
const old=readFileSync('supabase/migrations/20261002120000_phase_m_canonical_reporting_validation.sql','utf8');
const realTextFinish=old.slice(old.indexOf('CREATE OR REPLACE FUNCTION public.finish_canonical_delivery_part'),old.indexOf('CREATE OR REPLACE FUNCTION public.retry_signal_publication_work'));
const baseline=`
create role anon;create role authenticated;create role service_role bypassrls;
create schema auth;grant usage on schema auth to authenticated,service_role;
create table auth.users(id uuid primary key);insert into auth.users values('${owner}'),('${customer}');
create function auth.role() returns text language sql stable as $$select coalesce(nullif(current_setting('fixture.role',true),''),'service_role')$$;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('fixture.viewer',true),'')::uuid$$;
create table profiles(id uuid primary key,role text);insert into profiles values('${owner}','admin'),('${customer}','customer');
create function public.is_admin() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and role='admin')$$;
create table telegram_hub_audit(id uuid default gen_random_uuid(),actor_id uuid,action text,audience text,details jsonb);
create table telegram_audience_configuration(audience text primary key,chat_id text,enabled boolean,bot_permission_verified_at timestamptz);
insert into telegram_audience_configuration values('VIP_CRYPTO','-1001234567890',true,now()),('VIP_FOREX_GOLD','-1002234567890',true,now()),('FREE','-1003234567890',true,now());
create table canonical_lifecycle_events(id uuid primary key,event_key text,event_type text,event_version integer,customer_id uuid,occurred_at timestamptz,payload jsonb,unique(event_key,event_version));
create table signal_publication_work(id uuid primary key default gen_random_uuid(),entity_type text,entity_id uuid,event_type text,event_version integer,destination text,customer_id uuid,status text,lease_token uuid,lease_owner text,lease_expires_at timestamptz,last_error text,next_attempt_at timestamptz,updated_at timestamptz default now());
create table canonical_telegram_delivery_parts(id uuid primary key default gen_random_uuid(),publication_work_id uuid references signal_publication_work(id),message_part integer,state text,telegram_message_id text,last_error text,next_attempt_at timestamptz,created_at timestamptz default now(),updated_at timestamptz default now());
`;
async function createDb(){const db=new PGlite();await db.exec(baseline+realTextFinish+migration);return db;}
async function enabled(db:PGlite,value=true){
  await db.exec(`set fixture.role='authenticated';set fixture.viewer='${owner}'`);
  await db.query('select set_subscriber_media_enabled($1)',[value]);
  await db.exec("set fixture.role='service_role';set fixture.viewer=''");
}
let seedCounter=0;
type SeedOptions={free?:boolean;parentChat?:string|null;childChat?:string|null;parentStatus?:string;noParent?:boolean;badReference?:boolean;old?:boolean};
async function seed(db:PGlite,options:SeedOptions={}){
  const snap=(options.free?freeMediaSnapshot:mediaSnapshot)(Date.now()-(options.old?3*3600_000:30_000));
  snap.parent.id=crypto.randomUUID();snap.event.id=crypto.randomUUID();
  // Different setup epochs allow independent seeded examples in one database.
  const suffix=String(++seedCounter),eventPrefix=snap.parent.event_key.slice(0,snap.parent.event_key.lastIndexOf(':'))+suffix;
  const oldPrefix=snap.parent.event_key.slice(0,snap.parent.event_key.lastIndexOf(':'));
  snap.parent.event_key=snap.parent.event_key.replace(oldPrefix,eventPrefix);snap.event.event_key=snap.event.event_key.replace(oldPrefix,eventPrefix);
  if(!options.free){snap.parent.payload.setup_id=eventPrefix;(snap.parent.payload.lifecycle as Record<string,unknown>).parent_conditional_id=eventPrefix;snap.event.payload.setup_id=eventPrefix;}
  if(options.badReference)snap.parent.payload.reference='deadbeef-123';
  for(const e of [snap.parent,snap.event])await db.query('insert into canonical_lifecycle_events(id,event_key,event_type,event_version,occurred_at,payload) values($1,$2,$3,$4,$5,$6)',[e.id,e.event_key,e.event_type,e.event_version,e.occurred_at,JSON.stringify(e.payload)]);
  const destination=options.free?'free':'vip_crypto',room=options.free?'-1003234567890':'-1001234567890';
  const parentWork=crypto.randomUUID(),work=crypto.randomUUID(),lease=crypto.randomUUID();
  await db.query("insert into signal_publication_work(id,entity_type,entity_id,event_type,event_version,destination,status) values($1,'lifecycle_event',$2,$3,1,$4,$5)",[parentWork,snap.parent.id,snap.parent.event_type,destination,options.parentStatus??'sent']);
  await db.query("insert into signal_publication_work(id,entity_type,entity_id,event_type,event_version,destination,status,lease_token) values($1,'lifecycle_event',$2,$3,1,$4,'processing',$5)",[work,snap.event.id,snap.event.event_type,destination,lease]);
  let parentPart:string|null=null;
  if(!options.noParent){parentPart=crypto.randomUUID();await db.query("insert into canonical_telegram_delivery_parts(id,publication_work_id,message_part,state,telegram_message_id,telegram_chat_id) values($1,$2,0,'DELIVERED','700',$3)",[parentPart,parentWork,options.parentChat===undefined?room:options.parentChat]);}
  const part=crypto.randomUUID();await db.query("insert into canonical_telegram_delivery_parts(id,publication_work_id,message_part,state) values($1,$2,0,'RESERVED')",[part,work]);
  await db.query("select finish_canonical_delivery_part($1,'DELIVERED','701')",[part]);
  const actualChat=options.childChat===undefined?room:options.childChat;
  if(actualChat)await db.query("select record_canonical_telegram_room($1,'701',$2)",[part,actualChat]);
  await db.query("select finish_signal_publication_work($1,$2,'sent')",[work,lease]);
  return{snap,work,parentWork,part,parentPart,room};
}
const claimed=async(db:PGlite)=>(await db.query<any>("select * from claim_subscriber_lifecycle_media('fixture',1)")).rows;
const begin=async(db:PGlite,m:any)=>(await db.query<any>("select begin_subscriber_media_send($1,$2,'phase-o-artifacts',$3,$4) as result",[m.id,m.lease_token,'subscriber-media/'+m.id+'/'+'a'.repeat(64)+'.png','a'.repeat(64)])).rows[0].result;

test('installation is paused; only authenticated admin enables future media, with audit and no backfill',async()=>{
  const db=await createDb();try{
    assert.equal((await db.query<any>('select enabled from subscriber_media_settings')).rows[0].enabled,false);
    await seed(db);assert.equal((await db.query('select * from subscriber_lifecycle_media')).rows.length,0);
    await db.exec(`set fixture.role='authenticated';set fixture.viewer='${customer}'`);
    await assert.rejects(db.query('select set_subscriber_media_enabled(true)'),/ADMIN_REQUIRED/);
    await assert.rejects(db.query("select * from claim_subscriber_lifecycle_media('not-admin',1)"),/SERVICE_ROLE_REQUIRED/);
    await db.exec('set role authenticated');assert.equal((await db.query('select * from subscriber_media_settings')).rows.length,0);
    await assert.rejects(db.exec('update subscriber_media_settings set enabled=true'),/permission denied/);await db.exec('reset role');
    await enabled(db);assert.equal((await db.query('select * from subscriber_lifecycle_media')).rows.length,0);
    assert.equal((await db.query<any>("select count(*)::int n from telegram_hub_audit where action='SUBSCRIBER_MEDIA_SETTING'")).rows[0].n,1);
    await seed(db);assert.equal((await db.query('select * from subscriber_lifecycle_media')).rows.length,1);
    await db.exec(`set fixture.role='authenticated';set fixture.viewer='${customer}';set role authenticated`);assert.equal((await db.query('select * from subscriber_lifecycle_media')).rows.length,0);await db.exec('reset role');
  }finally{await db.close();}
});

test('real text completion queues one immutable source only for matching original and update receipts in the actual room',async()=>{
  const db=await createDb();try{
    await enabled(db);const good=await seed(db);let queue=(await db.query<any>('select * from subscriber_lifecycle_media')).rows;assert.equal(queue.length,1);
    assert.equal(queue[0].parent_message_id,'700');assert.equal(queue[0].text_message_id,'701');assert.equal(queue[0].telegram_chat_id,good.room);assert.match(queue[0].source_hash,/^[a-f0-9]{64}$/);
    await db.query("update signal_publication_work set status='processing' where id=$1",[good.work]);await db.query("update signal_publication_work set status='sent' where id=$1",[good.work]);assert.equal((await db.query('select * from subscriber_lifecycle_media')).rows.length,1);
    await assert.rejects(db.query("update subscriber_lifecycle_media set source_snapshot='{}' where id=$1",[queue[0].id]),/IMMUTABLE_SUBSCRIBER_MEDIA_SOURCE/);
    for(const options of [{parentChat:'-100999999'},{childChat:null},{parentChat:null},{parentStatus:'failed'},{noParent:true},{old:true}] as SeedOptions[])await seed(db,options);
    assert.equal((await db.query('select * from subscriber_lifecycle_media')).rows.length,1);
    assert.equal((await db.query<any>("select count(*)::int n from signal_publication_work where status='sent'")).rows[0].n,13,'all essential child texts remain sent regardless of image eligibility');
    await assert.rejects(db.query("select record_canonical_telegram_room($1,'701','-100987654')",[good.part]),/RECEIPT_MISMATCH/);
  }finally{await db.close();}
});

test('Free photos require a matching public reference and Free-room original preview; renderer does not expose injected private fields',async()=>{
  const db=await createDb();try{
    await enabled(db);await seed(db,{free:true});await seed(db,{free:true,badReference:true});await seed(db,{free:true,parentChat:'-1001234567890'});
    const jobs=(await db.query<any>('select * from subscriber_lifecycle_media')).rows;assert.equal(jobs.length,1);assert.equal(jobs[0].destination,'free');assert.equal(jobs[0].telegram_chat_id,'-1003234567890');
    const card=projectSubscriberMediaCard(jobs[0].source_snapshot,'free'),png=await renderSubscriberMediaPng(card);
    jobs[0].source_snapshot.event.payload={...jobs[0].source_snapshot.event.payload,entry:123456.789,sl:987654.321,pnl:1000000};
    assert.deepEqual((await renderSubscriberMediaPng(projectSubscriberMediaCard(jobs[0].source_snapshot,'free'))).bytes,png.bytes);assert.doesNotMatch(subscriberPhotoCaption(card),/123456|987654|PNL|vip-v1/);
    const [m]=await claimed(db);assert.equal((await begin(db,m)).allowed,true);
  }finally{await db.close();}
});

test('leased sends recheck configuration, parent receipts and current source before any photo dispatch',async()=>{
  const db=await createDb();try{
    await enabled(db);await seed(db);let [m]=await claimed(db);assert.equal((await claimed(db)).length,0,'another worker cannot claim the same row');
    await db.query("update telegram_audience_configuration set chat_id='-100999' where audience='VIP_CRYPTO'");assert.deepEqual(await begin(db,m),{allowed:false,reason:'MEDIA_ROOM_CHANGED_OR_UNVERIFIED'});
    await db.query("update telegram_audience_configuration set chat_id='-1001234567890' where audience='VIP_CRYPTO'");
    const second=await seed(db);[m]=await claimed(db);await db.query("update canonical_telegram_delivery_parts set state='UNCERTAIN' where id=$1",[second.parentPart]);assert.equal((await begin(db,m)).reason,'MEDIA_TEXT_RECEIPT_CHANGED');
    const third=await seed(db);[m]=await claimed(db);await db.query("update canonical_lifecycle_events set payload=payload||'{\"level\":999}' where id=$1",[third.snap.event.id]);assert.equal((await begin(db,m)).reason,'MEDIA_SOURCE_SUPERSEDED');
    await seed(db);[m]=await claimed(db);await enabled(db,false);assert.equal((await begin(db,m)).reason,'MEDIA_DISABLED');
    assert.equal((await db.query<any>('select sum(send_attempt_count)::int n from subscriber_lifecycle_media')).rows[0].n,0);
  }finally{await db.close();}
});

test('crash after SENDING becomes UNCERTAIN, never an automatic duplicate; accepted photo needs complete exact-room receipt',async()=>{
  const db=await createDb();try{
    await enabled(db);await seed(db);let [m]=await claimed(db);assert.equal((await begin(db,m)).allowed,true);
    await assert.rejects(db.query("select finish_subscriber_media($1,$2,'SENT',$3)",[m.id,m.lease_token,JSON.stringify({chat_id:'-100999',message_id:'702',reply_to_message_id:'700',file_id:'file',file_unique_id:'unique'})]),/ACTUAL_PHOTO_RECEIPT_REQUIRED/);
    await db.query("update subscriber_lifecycle_media set lease_expires_at=now()-interval '1 second' where id=$1",[m.id]);assert.equal((await claimed(db)).length,0);assert.equal((await db.query<any>('select state from subscriber_lifecycle_media where id=$1',[m.id])).rows[0].state,'UNCERTAIN');assert.equal((await claimed(db)).length,0);
    await assert.rejects(db.query("select finish_subscriber_media($1,$2,'RETRY',null,'late')",[m.id,m.lease_token]),/MEDIA_LEASE_LOST/);
    await seed(db);[m]=await claimed(db);await begin(db,m);const receipt={chat_id:m.telegram_chat_id,message_id:'703',reply_to_message_id:'700',file_id:'file',file_unique_id:'unique'};
    await db.query("select finish_subscriber_media($1,$2,'SENT',$3)",[m.id,m.lease_token,JSON.stringify(receipt)]);
    const row=(await db.query<any>('select * from subscriber_lifecycle_media where id=$1',[m.id])).rows[0];assert.equal(row.state,'SENT');assert.equal(row.telegram_file_id,'file');assert.equal(row.received_chat_id,row.telegram_chat_id);assert.match(row.artifact_path,/^subscriber-media\//);assert.equal(row.artifact_sha256,'a'.repeat(64));assert.equal(row.send_attempt_count,1);assert.equal((await claimed(db)).length,0);
  }finally{await db.close();}
});

test('actual new SQL, source renderer, PNG photo transport and receipt persistence complete one lifecycle without production calls',async()=>{
  const db=await createDb();try{
    await enabled(db);const seeded=await seed(db);const calls:string[]=[],files=new Map<string,Uint8Array>();let posts=0;
    const rpc={rpc:async(name:string,args:Record<string,unknown>)=>{
      calls.push(name);try{const pairs=Object.entries(args),params=pairs.map(([,v])=>v&&typeof v==='object'?JSON.stringify(v):v);const sql=`select * from ${name}(${pairs.map(([k],i)=>`${k} => $${i+1}`).join(',')})`;const {rows}=await db.query<any>(sql,params);return{data:name==='claim_subscriber_lifecycle_media'?rows:rows[0]?.[name],error:null};}catch(error){return{data:null,error};}
    }};
    const result=await processSubscriberMedia({store:new SupabaseSubscriberMediaStore(rpc),workerId:'integration-fixture',artifacts:{save:async(job,bytes,sha256)=>{const path=`subscriber-media/${job.id}/${sha256}.png`;files.set(path,bytes);return{bytes,sha256,bucket:'phase-o-artifacts',path};}},transport:new TelegramSubscriberPhotoTransport('isolated-test',async(url,options)=>{
      posts++;assert.match(String(url),/\/sendPhoto$/);const form=options?.body as FormData;assert.equal(form.get('chat_id'),seeded.room);assert.equal(JSON.parse(String(form.get('reply_parameters'))).message_id,700);assert.match(String(form.get('caption')),/TP2 reached/);
      const uploaded=new Uint8Array(await (form.get('photo') as Blob).arrayBuffer());assert.deepEqual(uploaded,[...files.values()][0]);
      return new Response(JSON.stringify({ok:true,result:{message_id:702,reply_to_message:{message_id:700},chat:{id:Number(seeded.room)},photo:[{file_id:'integration-file',file_unique_id:'integration-unique'}]}}),{status:200});
    })});
    assert.equal(result.jobs[0].state,'SENT');assert.equal(posts,1);assert.deepEqual(calls,['claim_subscriber_lifecycle_media','begin_subscriber_media_send','finish_subscriber_media']);
    const row=(await db.query<any>('select * from subscriber_lifecycle_media')).rows[0];assert.equal(row.telegram_message_id,'702');assert.equal(row.telegram_file_id,'integration-file');assert.equal(files.has(row.artifact_path),true);
    assert.equal((await db.query<any>('select status from signal_publication_work where id=$1',[seeded.work])).rows[0].status,'sent');assert.equal((await claimed(db)).length,0);
  }finally{await db.close();}
});
