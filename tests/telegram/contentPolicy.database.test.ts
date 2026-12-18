import assert from 'node:assert/strict';
import test from 'node:test';
import type {PGlite} from '@electric-sql/pglite';
import {createDb as createHistoricalDb,owner,enabled,seed,claimed,begin} from './contentPolicy.database.fixtures.ts';
import {TELEGRAM_CONTENT_KEYS} from '../../supabase/functions/_shared/telegram-content-policy.ts';

const rows=async(db:PGlite,sql:string,args:unknown[]=[]) => (await db.query<any>(sql,args)).rows;
const createDb=()=>createHistoricalDb({presentation:true});
const policy=async(db:PGlite,audience='VIP_CRYPTO')=>(await rows(db,'select * from telegram_channel_content_policy where audience=$1',[audience]))[0];
async function save(db:PGlite,changes:Record<string,unknown>,audience='VIP_CRYPTO'){
 const p={...await policy(db,audience),...changes};
 return (await rows(db,'select save_telegram_content_policy($1,$2,$3,$4,$5,$6) r',[owner,audience,p.version,p.enabled,JSON.stringify(p.content),p.tp1_image_daily_cap]))[0].r;
}
async function mute(db:PGlite,key:string,audience='VIP_CRYPTO') {const p=await policy(db,audience);return save(db,{content:{...p.content,[key]:false}},audience);}
async function work(db:PGlite,event:string,payload:unknown={},destination='vip_crypto'){
 const id=crypto.randomUUID(),source=crypto.randomUUID(),lease=crypto.randomUUID();
 await rows(db,'insert into canonical_lifecycle_events(id,event_key,event_type,event_version,occurred_at,payload) values($1,$2,$3,1,clock_timestamp(),$4)',[source,'source:'+source,event,JSON.stringify(payload)]);
 await rows(db,"insert into signal_publication_work(id,entity_type,entity_id,event_key,event_type,event_version,destination,status,lease_token,lease_expires_at) values($1,'lifecycle_event',$2,$3,$4,1,$5,'processing',$6,clock_timestamp()+interval '5 minutes')",[id,source,'source:'+source+':'+destination,event,destination,lease]);
 return {id,source,lease,identity:'test:'+id,destination};
}
const reserve=async(db:PGlite,w:Awaited<ReturnType<typeof work>>)=>(await rows(db,'select * from reserve_canonical_delivery_part($1,$2,0,$3)',[w.id,w.lease,w.identity]))[0];
const dispatch=async(db:PGlite,w:Awaited<ReturnType<typeof work>>,chat='-1001234567890')=>(await rows(db,'select authorize_canonical_telegram_dispatch($1,$2,$3) r',[w.identity,w.destination,chat]))[0].r;

test('only current admin can CAS-save exact controls; customers have no read/write or RPC grants',async()=>{
 const db=await createDb();try{
  const p=await policy(db);assert.deepEqual(Object.keys(p.content).sort(),[...TELEGRAM_CONTENT_KEYS].sort());assert.equal(p.tp1_image_daily_cap,3);
  const saved=await save(db,{enabled:false});assert.equal(saved.state,'SAVED');assert.equal(saved.policy.version,p.version+1);
  await assert.rejects(rows(db,'select save_telegram_content_policy($1,$2,1,true,$3,3)',[owner,'VIP_CRYPTO',JSON.stringify(p.content)]),/CHANGED_RELOAD/);
  await assert.rejects(save(db,{tp1_image_daily_cap:4}),/POLICY_INVALID/);
  await assert.rejects(save(db,{content:{...p.content,unknown:true}}),/POLICY_INVALID/);
  await rows(db,"update profiles set role='customer' where id=$1",[owner]);await assert.rejects(save(db,{enabled:true}),/ADMIN_AUTHORIZATION_REQUIRED/);
  await rows(db,"update profiles set role='admin' where id=$1",[owner]);
  await db.exec('set role authenticated');await assert.rejects(rows(db,'select * from telegram_channel_content_policy'),/permission denied/);
  await assert.rejects(rows(db,"select check_telegram_content_policy('VIP_CRYPTO','tp1')"),/permission denied/);
  await assert.rejects(rows(db,'select telegram_content_policy_overview($1)',[owner]),/permission denied/);await db.exec('reset role');
  assert.equal((await rows(db,"select count(*)::int n from telegram_hub_audit where action='CONTENT_POLICY_SAVED'"))[0].n,1);
 }finally{await db.close();}
});

test('all content types derive from durable facts; muted work is terminal while canonical history survives',async()=>{
 const cases:[string,string,unknown][]=[
  ['new_signals','VIP_CONDITIONAL',{lifecycle:{signal_status:'CONFIRMED'}}],['conditional_setups','VIP_CONDITIONAL',{lifecycle:{signal_status:'CONDITIONAL'}}],
  ['tp1','VIP_CRYPTO_REFERENCE_OUTCOME',{outcome:'TP1'}],['tp2','VIP_CRYPTO_REFERENCE_OUTCOME',{outcome:'TP2'}],
  ['stop_loss','VIP_FX_REFERENCE_RESULT',{outcome:'STOP'}],['break_even','VIP_FX_REFERENCE_RESULT',{outcome:'RUNNER_STOP'}],
  ['trailing_updates','VIP_SPOT_MANAGEMENT',{outcome:'TRAIL_UPDATE'}],['management_updates','VIP_NATIVE_REFERENCE_RESULT',{outcome:'TIME_EXIT'}],
  ['expiry','VIP_CONDITIONAL',{lifecycle:{signal_status:'EXPIRED'}}],['cancellation','VIP_CONDITIONAL',{lifecycle:{signal_status:'CANCELLED'}}],
  ['expiry','VIP_CONDITIONAL',{lifecycle:{signal_status:'CANCELLED',cancel_reason:'EXPIRED'}}],
  ...(['MORNING_BRIEF','NEWS_DIGEST','MARKET_WRAP','WATCHLIST_UPDATE','EDUCATION','DAILY_RECAP','VIP_INVITATION'] as const).map((type,i)=>
   [['briefs','news','market_analysis','opportunity_watchlist','education','daily_recap','promotions'][i],'EDITORIAL',{editorial:{content_type:type}}] as [string,string,unknown]),
 ];
 const db=await createDb();try{
  for(const [category,event,payload] of cases){await mute(db,category);const w=await work(db,event,payload);
   const state=(await rows(db,'select status,last_error from signal_publication_work where id=$1',[w.id]))[0];
   assert.equal(state.status,'suppressed',category);assert.match(state.last_error,new RegExp(category));
   assert.equal((await rows(db,'select count(*)::int n from canonical_lifecycle_events where id=$1',[w.source]))[0].n,1);
  }
  const admin=await work(db,'OPERATIONAL_INCIDENT',{},'admin');await mute(db,'admin_alerts','ADMIN');
  assert.equal((await reserve(db,admin)).state,'DEAD');
 }finally{await db.close();}
});

test('pause after reservation blocks HTTP, resume cannot resurrect the item, and room/identity binding remains exact',async()=>{
 const db=await createDb();try{
  const w=await work(db,'TP1');assert.equal((await reserve(db,w)).state,'RESERVED');
  await save(db,{enabled:false});assert.equal((await dispatch(db,w)).allowed,false);
  await save(db,{enabled:true});assert.equal((await reserve(db,w)).state,'DEAD');
  await rows(db,"update signal_publication_work set status='pending',last_error=null where id=$1",[w.id]);
  assert.equal((await rows(db,'select status from signal_publication_work where id=$1',[w.id]))[0].status,'suppressed');
  const fresh=await work(db,'TP1');await reserve(db,fresh);
  assert.equal((await dispatch(db,fresh,'-100OTHER')).allowed,false);
  assert.equal((await dispatch(db,{...fresh,identity:'invented'})).allowed,false);
  assert.equal((await dispatch(db,fresh)).allowed,true);
  await save(db,{enabled:false}); // Already admitted request may complete; no retrospective receipt fabrication.
  assert.equal((await rows(db,'select status from signal_publication_work where id=$1',[fresh.id]))[0].status,'processing');
  assert.equal((await dispatch(db,fresh)).allowed,false,'a second request still rechecks the pause');
 }finally{await db.close();}
});

test('Scout source proof is checked again at reservation and dispatch, not trusted from the queue label',async()=>{
 const db=await createDb();try{
  const w=await work(db,'EDITORIAL',{editorial:{content_type:'WATCHLIST_UPDATE',source_type:'OPPORTUNITY_SCOUT'}});
  assert.equal((await reserve(db,w)).last_error,'SCOUT_PUBLICATION_PROOF_UNAVAILABLE');
  await db.exec("create function opportunity_scout_publication_allowed(jsonb,text) returns jsonb language sql as $$select jsonb_build_object('allowed',current_setting('fixture.scout',true)='yes','reason','SCOUT_EXPIRED')$$;set fixture.scout='yes'");
  assert.equal((await reserve(db,w)).state,'RESERVED');await db.exec("set fixture.scout='no'");
  assert.equal((await dispatch(db,w)).reason,'SCOUT_EXPIRED');
 }finally{await db.close();}
});
test('old approved Phase O drafts cannot use newly queued work to bypass a pause cutoff',async()=>{
 const db=await createDb();try{
  await db.exec('create table phase_o_agent_jobs(id uuid primary key,created_at timestamptz);create table phase_o_drafts(id uuid primary key,job_id uuid)');
  const draft=crypto.randomUUID(),job=crypto.randomUUID();
  await rows(db,"insert into phase_o_agent_jobs values($1,clock_timestamp()-interval '1 day')",[job]);await rows(db,'insert into phase_o_drafts values($1,$2)',[draft,job]);
  await mute(db,'education');const p=await policy(db);await save(db,{content:{...p.content,education:true}});
  const make=()=>work(db,'EDITORIAL',{editorial:{content_type:'EDUCATION',source_type:'HUMAN_APPROVED',content_id:'phase-o:'+draft,source_ids:[draft]}});
  const old=await make();assert.match((await reserve(db,old)).last_error,/DISCARDED_DURING_PAUSE/);
  await rows(db,'update phase_o_agent_jobs set created_at=clock_timestamp() where id=$1',[job]);
  const fresh=await make();assert.equal((await reserve(db,fresh)).state,'RESERVED');
 }finally{await db.close();}
});

test('three physical-room slots are atomic, count uncertain/inflight attempts, and reject a fourth without delaying it',async()=>{
 const db=await createDb();try{
  await enabled(db);const jobs=[];
  for(let i=0;i<4;i++){await seed(db);jobs.push((await claimed(db))[0]);}
  assert.equal(jobs.length,4);assert(jobs.every(Boolean));
  const decisions=await Promise.all(jobs.map(m=>begin(db,m)));
  assert.deepEqual(decisions.map(d=>d.allowed),[true,true,true,false]);assert.equal(decisions[3].reason,'TELEGRAM_TP1_IMAGE_DAILY_CAP');
  await rows(db,"select finish_subscriber_media($1,$2,'UNCERTAIN',null,'NETWORK_UNKNOWN')",[jobs[0].id,jobs[0].lease_token]);
  const overview=(await rows(db,'select telegram_content_policy_overview($1) r',[owner]))[0].r;
  const usage=overview.media_usage.find((x:any)=>x.audience==='VIP_CRYPTO');assert.equal(usage.used,3);assert.equal(usage.remaining,0);assert.equal(usage.cap,3);
  assert.equal((await rows(db,'select state from subscriber_lifecycle_media where id=$1',[jobs[3].id]))[0].state,'SUPPRESSED');
  assert.equal((await rows(db,"select count(*)::int n from signal_publication_work where status='sent'"))[0].n,8,'all original and TP1 texts stay recorded');
 }finally{await db.close();}
});

test('cap reduction, mute and day rollover discard queued media without changing its verified source or text',async()=>{
 const db=await createDb();try{
  await enabled(db);await save(db,{tp1_image_daily_cap:1});await seed(db);const [first]=await claimed(db);assert.equal((await begin(db,first)).allowed,true);
  await seed(db);const [second]=await claimed(db);assert.equal((await begin(db,second)).reason,'TELEGRAM_TP1_IMAGE_DAILY_CAP');
  await save(db,{tp1_image_daily_cap:3});await seed(db);const [paused]=await claimed(db);await mute(db,'tp1_images');
  assert.equal((await begin(db,paused)).allowed,false);const p=await policy(db);await save(db,{content:{...p.content,tp1_images:true}});
  assert.equal((await begin(db,paused)).allowed,false);
  await seed(db);const [old]=await claimed(db);await rows(db,"update subscriber_lifecycle_media set created_at=clock_timestamp()-interval '1 day' where id=$1",[old.id]);
  // The reservation is irrevocably bound to yesterday even if a known failure scheduled a retry today.
  await rows(db,"insert into telegram_tp1_image_daily_slots(media_id,telegram_chat_id,day) values($1,$2,(clock_timestamp() at time zone 'Africa/Nairobi')::date-1)",[old.id,old.telegram_chat_id]);
  assert.equal((await begin(db,old)).reason,'TELEGRAM_MEDIA_DAY_EXPIRED');
 }finally{await db.close();}
});

test('retired direct routes cannot bypass subscriber controls through a room alias',async()=>{
 const db=await createDb();try{
  const check=async(chat:string)=>(await rows(db,'select check_telegram_direct_dispatch($1) r',[chat]))[0].r;
  assert.equal((await check('-1001234567890')).reason,'TELEGRAM_CANONICAL_PUBLICATION_REQUIRED');
  assert.equal((await check('-999000')).allowed,false);assert.equal((await check('7001')).allowed,true,'separately verified customer DMs remain outside channel controls');
 }finally{await db.close();}
});
