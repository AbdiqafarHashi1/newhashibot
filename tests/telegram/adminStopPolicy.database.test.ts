import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import type {PGlite} from '@electric-sql/pglite';
import {createAiOpportunityDatabase} from '../aiPolicy/aiOpportunity.database.fixtures.ts';
import {installAdminStopPresentation} from './adminStopPolicy.database.fixtures.ts';
import {mediaSnapshot} from './subscriberMedia.fixtures.ts';
import {begin,claimed,owner} from './contentPolicy.database.fixtures.ts';
import {isTerminalStopOutcome} from '../../supabase/functions/_shared/telegram-stop-outcome-policy.ts';
import {projectSubscriberMediaCard} from '../../supabase/functions/_shared/subscriber-media-card.ts';

const row=async(db:PGlite,sql:string,args:unknown[]=[]) => (await db.query<any>(sql,args)).rows[0];
const originalRoom='-1001234567890',adminRoom='-1009876543210';
async function database(){
 const db=await createAiOpportunityDatabase();
 try{
  await installAdminStopPresentation(db);
  const prior=readFileSync('supabase/migrations/20261003120000_phase_m_lifecycle_publication_and_edits.sql','utf8');
  await db.exec(prior.slice(prior.indexOf('CREATE OR REPLACE FUNCTION public.claim_signal_publication_work'),prior.indexOf('CREATE TABLE IF NOT EXISTS public.canonical_lifecycle_events')));
  await db.exec('update subscriber_media_settings set enabled=true;');return db;
 }catch(error){await db.close();throw error;}
}
let nextSeed=0;
async function seed(db:PGlite,options:{outcome?:string;kind?:string;old?:boolean;noParent?:boolean;parentState?:string;parentRoom?:string;missingDirection?:boolean;level?:number}={}){
 const at=Date.now()-(options.old?3_600_000:0),snap=mediaSnapshot(at),setup=`vip-v1:CR-1:BTCUSDT:LONG:${at-3_600_000+nextSeed++}`;
 snap.parent.id=crypto.randomUUID();snap.event.id=crypto.randomUUID();snap.parent.event_key=setup+':CONFIRMED';snap.event.event_key=setup+':PRIMARY_RESULT';
 snap.parent.payload.setup_id=setup;(snap.parent.payload.lifecycle as any).parent_conditional_id=setup;
 snap.event.payload={...snap.event.payload,setup_id:setup,outcome:options.outcome??'STOP',level:options.level??(options.outcome==='TP2'?120:options.outcome==='TP1'?110:90)};
 snap.event.payload.observed_bar={at,open:100,high:options.outcome==='TP2'?121:111,low:89,close:100};
 if(options.kind)snap.event.event_type=options.kind;if(options.missingDirection)delete snap.event.payload.direction;
 if(snap.event.event_type==='VIP_FX_REFERENCE_RESULT'){
  snap.event.payload.channel='vip_forex_gold';snap.event.payload.kind='BID_CHART_REFERENCE';snap.parent.payload.channel='vip_forex_gold';
  (snap.parent.payload.lifecycle as any).channel='vip_forex_gold';
 }
 const e=snap.parent;await db.query('insert into canonical_lifecycle_events(id,event_key,event_type,event_version,occurred_at,payload) values($1,$2,$3,$4,$5,$6)',[e.id,e.event_key,e.event_type,1,e.occurred_at,JSON.stringify(e.payload)]);
 const destination=String(snap.event.payload.channel),room=destination==='vip_forex_gold'?'-1002234567890':originalRoom;
 const parent=await row(db,"insert into signal_publication_work(entity_type,entity_id,event_type,event_version,destination,status) values('lifecycle_event',$1,'VIP_CONDITIONAL',1,$2,'sent') returning *",[snap.parent.id,destination]);
 if(!options.noParent)await db.query("insert into canonical_telegram_delivery_parts(publication_work_id,message_part,state,telegram_message_id,telegram_chat_id) values($1,0,$2,'700',$3)",[parent.id,options.parentState??'DELIVERED',options.parentRoom??room]);
 if(!options.old)snap.event.occurred_at=(await row(db,'select clock_timestamp()::text at')).at;
 (snap.event.payload.observed_bar as any).at=Date.parse(snap.event.occurred_at);
 await db.query('insert into canonical_lifecycle_events(id,event_key,event_type,event_version,occurred_at,payload) values($1,$2,$3,$4,$5,$6)',[snap.event.id,snap.event.event_key,snap.event.event_type,1,snap.event.occurred_at,JSON.stringify(snap.event.payload)]);
 const work=await row(db,"insert into signal_publication_work(entity_type,entity_id,event_type,event_version,destination,event_key,status) values('lifecycle_event',$1,$2,1,$3,$4,'pending') returning *",[snap.event.id,snap.event.event_type,destination,snap.event.event_key+':'+destination]);
 const admin=await row(db,"select * from signal_publication_work where entity_id=$1 and destination='admin'",[snap.event.id]);
 return{snap,work,admin,parent,room};
}
async function claim(db:PGlite,id:string){
 const all=(await db.query<any>("select * from claim_signal_publication_work('admin-stop-fixture',100,300,5)")).rows;
 const result=all.find(w=>w.id===id);assert(result,JSON.stringify(all));return result;
}
async function deliver(db:PGlite,work:any,message='701'){
 const identity=`canonical:${work.entity_id}:v${work.event_version}:${work.destination}:p0`;
 const part=await row(db,'select * from reserve_canonical_delivery_part($1,$2,0,$3)',[work.id,work.lease_token,identity]);
 assert.equal(part.state,'RESERVED',part.last_error);
 const wrong=(await row(db,"select authorize_canonical_telegram_dispatch($1,'admin',$2) r",[identity,originalRoom])).r;assert.equal(wrong.allowed,false);
 const authorized=(await row(db,"select authorize_canonical_telegram_dispatch($1,'admin',$2) r",[identity,adminRoom])).r;assert.equal(authorized.allowed,true,JSON.stringify(authorized));
 await db.query("select finish_canonical_delivery_part($1,'DELIVERED',$2)",[part.id,message]);
 await db.query('select record_canonical_telegram_room($1,$2,$3)',[part.id,message,adminRoom]);
 await db.query("select finish_signal_publication_work($1,$2,'sent')",[work.id,work.lease_token]);
 return part;
}

test('final policy fixes public stop outcomes off and keeps Admin controls, source history, and service-only proof',async()=>{
 const db=await database();try{
  const policies=(await db.query<any>('select * from telegram_channel_content_policy order by audience')).rows;
  for(const p of policies){assert.equal(p.content.stop_loss,p.audience==='ADMIN');assert.equal(p.content.break_even,true);assert.equal(p.content.trailing_updates,true);assert.equal(p.tp1_image_daily_cap,3);}
  assert.equal(policies.find(p=>p.audience==='ADMIN').content.result_images,true);
  await assert.rejects(db.exec("update telegram_channel_content_policy set content=jsonb_set(content,'{stop_loss}','true') where audience='FREE'"),/telegram_stop_outcomes_admin_only/);
  for(const role of ['anon','authenticated'])assert.equal((await row(db,"select has_function_privilege($1,'public.canonical_admin_stop_source(uuid)','EXECUTE') ok",[role])).ok,false);
  assert.equal((await row(db,"select has_function_privilege('service_role','public.canonical_admin_stop_source(uuid)','EXECUTE') ok")).ok,true);
  await db.exec("set fixture.role='authenticated'");await assert.rejects(db.query('select canonical_admin_stop_source($1)',[crypto.randomUUID()]),/SERVICE_ROLE_REQUIRED/);
 }finally{await db.close();}
});

test('SQL and runtime agree on terminal stop aliases while protective updates remain public',async()=>{
 const db=await database();try{
  const reasons=['STOP','SL','STOP_LOSS','STOP_HIT','SL_HIT','RUNNER_STOP','TRAIL_STOP','TRAILING_STOP','BREAK_EVEN_STOP','BREAKEVEN_STOP','BREAK_EVEN','BREAKEVEN','STOP_FIRST_AMBIGUOUS_BAR','TRAIL_OR_INITIAL_STOP','TP1_THEN_BREAKEVEN_CONSERVATIVE','TP1','TP2','MOVE_STOP'];
  const cases:[string,Record<string,unknown>][]=[];
  for(const reason of reasons){
   for(const kind of ['VIP_NATIVE_REFERENCE_RESULT','VIP_FX_REFERENCE_RESULT','VIP_CRYPTO_REFERENCE_OUTCOME','VIP_SPOT_MANAGEMENT'])cases.push([kind,{outcome:reason}]);
   cases.push(['VIP_FREE_SAMPLE',{kind:'RESULT',outcome:reason}],['CONDITIONAL_SETUP',{state:{status:'CLOSED',result:reason}}],['CONDITIONAL_SETUP',{state:{status:'ACTIVE',result:reason}}]);
   for(const kind of ['SIGNAL_OUTCOME','TERMINAL_CLOSURE'])for(const key of ['outcome','result','reason','closeReason','close_reason','closure_reason']){
    cases.push([kind,{outcome:'OTHER',[key]:reason}],[kind,{outcome:'OTHER',details:{[key]:reason}}]);
   }
  }
  cases.push(['AI_OPPORTUNITY',{event_type:'SL'}],['AI_OPPORTUNITY',{event_type:'BREAK_EVEN'}],['AI_OPPORTUNITY',{event_type:'DATA_GAP'}],['BREAKEVEN',{}],['TRAILING',{}],['STOP',{}],['SL',{}],['STOP_LOSS',{}],['TERMINAL_CLOSURE',{details:['STOP']}]);
  const result=(await db.query<any>("select value->>0 kind,value->1 payload,hashibot_private.telegram_terminal_stop(value->>0,value->1) actual from jsonb_array_elements($1)",[JSON.stringify(cases)])).rows;
  for(const c of result)assert.equal(c.actual,isTerminalStopOutcome(c.kind,c.payload),JSON.stringify(c));
 }finally{await db.close();}
});

test('canonical STOP routes once to Admin and completes actual reservation, dispatch, text, image claim and receipt',async()=>{
 const db=await database();try{
  const {snap,work,admin}=await seed(db);assert.equal(work.status,'suppressed');assert.equal(work.last_error,'TELEGRAM_STOP_OUTCOME_ADMIN_ONLY');assert.equal(admin.status,'pending');
  assert.equal((await row(db,'select canonical_admin_stop_source($1) r',[admin.id])).r.allowed,false,'unclaimed work has no authority');
  const active=await claim(db,admin.id),proof=(await row(db,'select canonical_admin_stop_source($1) r',[admin.id])).r;
  assert.equal(proof.allowed,true,JSON.stringify(proof));assert.equal(proof.event.id,snap.event.id);assert.equal(proof.parent.id,snap.parent.id);
  assert.deepEqual(proof.source_signal_receipt,{destination:'vip_crypto',chat_id:originalRoom,message_id:'700'});
  const part=await deliver(db,active);
  const image=await row(db,'select * from subscriber_lifecycle_media where publication_work_id=$1',[admin.id]);
  assert(image,JSON.stringify(await row(db,'select subscriber_media_error from signal_publication_work where id=$1',[admin.id])));
  assert.equal(image.state,'PENDING');assert.equal(image.destination,'admin');assert.equal(image.telegram_chat_id,adminRoom);
  assert.equal(image.parent_event_id,snap.parent.id);assert.equal(image.parent_delivery_id,part.id);assert.equal(image.text_delivery_id,part.id);
  assert.equal(image.parent_message_id,'701');assert.equal(image.source_snapshot.source_signal_receipt.message_id,'700');
  const card=projectSubscriberMediaCard(image.source_snapshot,'admin');assert.equal(card.outcome,'STOP');
  assert.equal((await row(db,"select hashibot_private.subscriber_tp1_media_eligible($1,'vip_crypto',null) r",[JSON.stringify(image.source_snapshot)])).r,false);
  const [leased]=await claimed(db);assert.equal(leased.id,image.id);const admitted=await begin(db,leased);assert.equal(admitted.allowed,true,JSON.stringify(admitted));assert.equal(admitted.parent_message_id,'701');
  await assert.rejects(db.query("select finish_subscriber_media($1,$2,'SENT',$3)",[leased.id,leased.lease_token,JSON.stringify({chat_id:originalRoom,reply_to_message_id:'701',message_id:'702',file_id:'file',file_unique_id:'unique'})]),/ACTUAL_PHOTO_RECEIPT_REQUIRED/);
  await db.query("select finish_subscriber_media($1,$2,'SENT',$3)",[leased.id,leased.lease_token,JSON.stringify({chat_id:adminRoom,reply_to_message_id:'701',message_id:'702',file_id:'file',file_unique_id:'unique'})]);
  assert.equal((await row(db,'select state from subscriber_lifecycle_media where id=$1',[image.id])).state,'SENT');
  assert.equal((await row(db,"select count(*)::int n from telegram_tp1_image_daily_slots")).n,0,'STOP does not consume TP1 allowance');
  assert.deepEqual((await row(db,'select payload from canonical_lifecycle_events where id=$1',[snap.event.id])).payload,snap.event.payload,'complete accounting remains canonical');
  assert.equal((await row(db,'select payload from canonical_lifecycle_events where id=$1',[snap.parent.id])).payload.lifecycle.sl,90);
 }finally{await db.close();}
});

test('missing, unsent and wrong-room original receipts cannot authorize Admin stop delivery',async()=>{
 const db=await database();try{
  for(const options of [{noParent:true},{parentState:'RESERVED'},{parentRoom:'-1000000000000'}]){
   const {admin}=await seed(db,options),active=await claim(db,admin.id);
   const proof=(await row(db,'select canonical_admin_stop_source($1) r',[admin.id])).r;assert.equal(proof.allowed,false,JSON.stringify(options));assert.equal(proof.reason,'ADMIN_STOP_ORIGINAL_RECEIPT_REQUIRED');
   const part=await row(db,'select * from reserve_canonical_delivery_part($1,$2,0,$3)',[admin.id,active.lease_token,'invalid:'+admin.id]);assert.equal(part.state,'DEAD');
  }
  const late=await seed(db,{noParent:true});
  await db.query("insert into canonical_telegram_delivery_parts(publication_work_id,message_part,state,telegram_message_id,telegram_chat_id) values($1,0,'DELIVERED','799',$2)",[late.parent.id,originalRoom]);
  await claim(db,late.admin.id);const lateProof=(await row(db,'select canonical_admin_stop_source($1) r',[late.admin.id])).r;
  assert.equal(lateProof.allowed,false);assert.equal(lateProof.reason,'ADMIN_STOP_ORIGINAL_RECEIPT_REQUIRED','actual source first delivered after the outcome is ineligible');
  assert.equal((await row(db,'select count(*)::int n from subscriber_lifecycle_media')).n,0);
 }finally{await db.close();}
});

test('Free derivatives deduplicate against the primary stop and old history is never backfilled',async()=>{
 const db=await database();try{
  const {snap,admin}=await seed(db),setup=String(snap.event.payload.setup_id),free=crypto.randomUUID();
  await db.query("insert into canonical_lifecycle_events(id,event_key,event_type,event_version,occurred_at,payload) values($1,$2,'VIP_FREE_SAMPLE',1,$3,$4)",[free,setup+':FREE_RESULT',snap.event.occurred_at,JSON.stringify({kind:'RESULT',symbol:'BTCUSDT',outcome:'STOP',reference:snap.parent.id.slice(0,12)})]);
  await db.query("insert into signal_publication_work(entity_type,entity_id,event_type,event_version,destination,event_key,status) values('lifecycle_event',$1,'VIP_FREE_SAMPLE',1,'free',$2,'pending')",[free,setup+':FREE_RESULT:free']);
  assert.equal((await row(db,"select count(*)::int n from signal_publication_work where destination='admin'")).n,1);
  assert.equal((await row(db,"select entity_id from signal_publication_work where id=$1",[admin.id])).entity_id,snap.event.id);
  const old=await seed(db,{old:true});assert.equal(old.admin,undefined);assert.equal(old.work.status,'suppressed');
  assert.equal((await row(db,'select count(*)::int n from canonical_lifecycle_events')).n,5);
 }finally{await db.close();}
});

test('TP1 and TP2 keep public routing while terminal runner/trailing stops and old FX direction-free text route to Admin',async()=>{
 const db=await database();try{
  for(const outcome of ['TP1','TP2']){const s=await seed(db,{outcome});assert.equal(s.work.status,'pending');assert.equal(s.admin,undefined);}
  for(const kind of ['VIP_CRYPTO_REFERENCE_OUTCOME','VIP_NATIVE_REFERENCE_RESULT','VIP_SPOT_MANAGEMENT'])for(const outcome of ['RUNNER_STOP','TRAIL_STOP']){
   const s=await seed(db,{kind,outcome});assert.equal(s.work.status,'suppressed');assert.equal(s.admin.status,'pending');
  }
  const fx=await seed(db,{kind:'VIP_FX_REFERENCE_RESULT',missingDirection:true});const work=await claim(db,fx.admin.id);
  assert.equal((await row(db,'select canonical_admin_stop_source($1) r',[work.id])).r.allowed,true);
  await deliver(db,work);assert.equal((await row(db,'select count(*)::int n from subscriber_lifecycle_media where publication_work_id=$1',[work.id])).n,0,'incomplete legacy price proof permits verified text, never an invented image');
 }finally{await db.close();}
});

test('generic signal-backed closure resolves exact producer identity and leaves nonterminal stop updates public',async()=>{
 const db=await database();try{
  const signal=crypto.randomUUID(),event=crypto.randomUUID(),key='signal:'+signal+':STOP';
  const original=await row(db,"insert into signal_publication_work(entity_type,entity_id,event_type,event_version,destination,status,created_at) values('signal',$1,'SIGNAL_QUALIFIED',1,'vip_crypto','sent',clock_timestamp()-interval '1 hour') returning id",[signal]);
  await db.query("insert into canonical_telegram_delivery_parts(publication_work_id,message_part,state,telegram_message_id,telegram_chat_id) values($1,0,'DELIVERED','850',$2)",[original.id,originalRoom]);
  await db.query("insert into canonical_lifecycle_events(id,event_key,event_type,event_version,signal_id,occurred_at,payload) values($1,$2,'TERMINAL_CLOSURE',1,$3,clock_timestamp(),$4)",[event,key,signal,JSON.stringify({outcome:'CLOSED',details:{closure_reason:'BREAK_EVEN_STOP'},net_r:0})]);
  const source=await row(db,"insert into signal_publication_work(entity_type,entity_id,event_type,event_version,destination,event_key,status) values('lifecycle_event',$1,'TERMINAL_CLOSURE',1,'vip_crypto',$2,'pending') returning *",[signal,key+':vip_crypto']);assert.equal(source.status,'suppressed');
  const admin=await row(db,"select * from signal_publication_work where destination='admin'");assert.equal(admin.entity_id,event);
  const active=await claim(db,admin.id);const proof=(await row(db,'select canonical_admin_stop_source($1) r',[admin.id])).r;assert.equal(proof.allowed,true,JSON.stringify(proof));assert.equal(proof.parent,null);assert.equal(proof.source_signal_receipt.message_id,'850');
  await deliver(db,active);assert.equal((await row(db,'select count(*)::int n from subscriber_lifecycle_media')).n,0);
  for(const type of ['TP1','BREAKEVEN','TRAILING']){
   const id=crypto.randomUUID(),updateKey='signal:'+signal+':'+type;
   await db.query("insert into canonical_lifecycle_events(id,event_key,event_type,event_version,signal_id,occurred_at,payload) values($1,$2,$3,1,$4,clock_timestamp(),$5)",[id,updateKey,type,signal,JSON.stringify({stop_price:100})]);
   const w=await row(db,"insert into signal_publication_work(entity_type,entity_id,event_type,event_version,destination,event_key,status) values('lifecycle_event',$1,$2,1,'vip_crypto',$3,'pending') returning *",[signal,type,updateKey+':vip_crypto']);assert.equal(w.status,'pending',w.last_error);
   const live=await claim(db,w.id),admitted=(await row(db,'select hashibot_private.telegram_work_content_policy(w,true) r from signal_publication_work w where id=$1',[w.id])).r;
   assert.equal(admitted.allowed,true,JSON.stringify(admitted));
   const part=await row(db,'select * from reserve_canonical_delivery_part($1,$2,0,$3)',[live.id,live.lease_token,`canonical:${event}:${type}:vip_crypto:p0`]);assert.equal(part.state,'RESERVED',part.last_error);
   const mismatch=await row(db,"insert into signal_publication_work(entity_type,entity_id,event_type,event_version,destination,event_key,status) values('lifecycle_event',$1,$2,1,'vip_crypto',$3,'pending') returning *",[signal,type,updateKey+':wrong:vip_crypto']);assert.equal(mismatch.status,'suppressed');assert.equal(mismatch.last_error,'TELEGRAM_CONTENT_SOURCE_MISSING');
  }
  assert.equal((await row(db,"select count(*)::int n from signal_publication_work where destination='admin'")).n,1);
 }finally{await db.close();}
});

test('Admin stop pause discards queued outcomes and resuming does not replay them',async()=>{
 const db=await database();try{
  const first=await seed(db);let policy=await row(db,"select * from telegram_channel_content_policy where audience='ADMIN'");
  await db.query('select save_telegram_content_policy($1,$2,$3,true,$4,3)',[owner,'ADMIN',policy.version,JSON.stringify({...policy.content,stop_loss:false})]);
  const held=await seed(db);assert.equal(held.admin.status,'suppressed');assert.equal(held.admin.last_error,'TELEGRAM_CONTENT_MUTED:stop_loss');
  policy=await row(db,"select * from telegram_channel_content_policy where audience='ADMIN'");await db.query('select save_telegram_content_policy($1,$2,$3,true,$4,3)',[owner,'ADMIN',policy.version,JSON.stringify({...policy.content,stop_loss:true})]);
  assert.equal((await row(db,'select status from signal_publication_work where id=$1',[first.admin.id])).status,'suppressed');
  const proof=(await row(db,'select canonical_admin_stop_source($1) r',[first.admin.id])).r;assert.equal(proof.allowed,false);assert.equal(proof.reason,'ADMIN_STOP_WORK_REQUIRED');
  assert.equal((await row(db,'select status from signal_publication_work where id=$1',[held.admin.id])).status,'suppressed');
  const fresh=await seed(db);const freshClaim=await claim(db,fresh.admin.id);assert.equal((await row(db,'select canonical_admin_stop_source($1) r',[freshClaim.id])).r.allowed,true);
 }finally{await db.close();}
});
