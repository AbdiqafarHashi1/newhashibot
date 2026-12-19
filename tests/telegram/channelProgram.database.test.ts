import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {forexWeekendPublication} from '../../supabase/functions/_shared/signal-channel-program.ts';
import type {EditorialPublication} from '../../supabase/functions/_shared/telegram-product.ts';

// These tests rehearse the historical v1 migration, whose ordinary policies the
// current four-hour campaign must preserve. Freeze its original edition shape.
function invitationPublication(audience:'free'|'vip',at:Date,version:number):EditorialPublication {
 const day=new Date(+at+3*3600000).toISOString().slice(0,10),id=`channel-program:v1:invitation:${day}:${audience}`;
 return {content_id:id,dedupe_key:id,content_type:audience==='vip'?'EXECUTION_INVITATION':'VIP_INVITATION',audience,
  title:'Review your access',sections:[{body:'Choose the access and settings that fit your routine.'}],
  source_type:'HUMAN_APPROVED',source_ids:['channel-program:v1:invitation',`signal-program:${version}`],
  generated_at:`${day}T13:00:00.000Z`,expires_at:`${day}T17:00:00.000Z`,market_scope:['all'],evidence_class:'RESEARCH',author_type:'ADMIN',
  requires_approval:true,approval_state:'APPROVED',compliance_state:'APPROVED',includes_invitation:true};
}

const migration='supabase/migrations/20261219004817_telegram_program_invitations.sql';
async function setup(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create schema hashibot_private;
  create function auth.role() returns text language sql as $$select 'service_role'$$;
  create function fixture_now() returns timestamptz language sql as $$select current_setting('fixture.at')::timestamptz$$;
  set fixture.at='2026-12-19T13:10:00Z';
  create table signal_editorial_program(id int primary key,enabled boolean,approved_at timestamptz,valid_until timestamptz,education_enabled boolean,free_enabled boolean,version int,daily_vip_limit int,daily_free_limit int);
  insert into signal_editorial_program values(1,true,'2026-12-18','2027-01-09',true,true,2,4,3);
  create table signal_publication_work(id uuid primary key default gen_random_uuid(),entity_id uuid,event_type text,destination text,status text default 'processing',attempt_count int default 0,next_attempt_at timestamptz default '2027-01-01',lease_token uuid default gen_random_uuid(),lease_expires_at timestamptz default '2027-01-01',updated_at timestamptz default '2026-12-18');
  create table canonical_lifecycle_events(id uuid primary key,payload jsonb);
  create table telegram_editorial_slots(work_id uuid primary key,destination text,eligible_at timestamptz,granted_at timestamptz,content_type text,includes_invitation boolean default false);
  create function public.opportunity_scout_publication_allowed(jsonb,text) returns jsonb language sql as $$select '{"allowed":false}'::jsonb$$;
  create function hashibot_private.telegram_event_content_categories_before_ai_opportunities(text,jsonb) returns text[] language sql as $$select array['preserved']$$;
  create table subscriber_lifecycle_media(id int primary key,template_version text default 'lifecycle-png/v2' constraint subscriber_lifecycle_media_template_version_check check(template_version in('lifecycle-png/v1','lifecycle-png/v2')),state text,last_error text,lease_token uuid,lease_expires_at timestamptz,updated_at timestamptz);
  insert into subscriber_lifecycle_media(id,template_version,state) values(1,'lifecycle-png/v2','SENT'),(2,'lifecycle-png/v2','SENDING'),(3,'lifecycle-png/v2','UNCERTAIN'),(4,'lifecycle-png/v2','PENDING');`);
 await db.exec(readFileSync(migration,'utf8').replaceAll('clock_timestamp()','fixture_now()').replaceAll('random()','0.0'));
 const rows=async(sql:string,args:any[]=[]) => (await db.query<any>(sql,args)).rows;
 const make=async(editorial:any,destination='vip_crypto')=>{
  const [w]=await rows("insert into signal_publication_work(entity_id,event_type,destination) values(gen_random_uuid(),'EDITORIAL',$1) returning *",[destination]);
  await rows('insert into canonical_lifecycle_events values($1,$2::jsonb)',[w.entity_id,JSON.stringify({editorial})]);return w;
 };
 const reserve=async(w:any)=>(await rows('select reserve_editorial_channel_slot($1,$2) r',[w.id,w.lease_token]))[0].r;
 return {db,rows,make,reserve};
}

test('SQL preserves all image receipts and only retires unsent older rendering versions',async()=>{
 const {db,rows}=await setup();try{
  assert.deepEqual((await rows('select state from subscriber_lifecycle_media order by id')).map(r=>r.state),['SENT','SENDING','UNCERTAIN','SUPPRESSED']);
  assert((await rows('select template_version from subscriber_lifecycle_media')).every(r=>r.template_version==='lifecycle-png/v2'));
  await rows("insert into subscriber_lifecycle_media(id,state) values(5,'PENDING')");
  assert.equal((await rows('select template_version from subscriber_lifecycle_media where id=5'))[0].template_version,'lifecycle-png/v3');
 }finally{await db.close();}
});

test('SQL permits only current approved VIP execution invitations and preserves other promotion restrictions',async()=>{
 const {db,rows,make,reserve}=await setup();try{
  const at=new Date('2026-12-19T13:04:00Z'),p=invitationPublication('vip',at,2);
  assert.equal((await rows("select hashibot_private.telegram_event_content_categories('EDITORIAL',$1) a",[JSON.stringify({editorial:p})]))[0].a[0],'promotions');
  const generic=await make({...p,content_type:'VIP_INVITATION'});assert.equal((await reserve(generic)).reason,'VIP_SALES_CONTENT_BLOCKED');
  const unbound=await make({...p,source_ids:['channel-program:v1:invitation','signal-program:1']});assert.equal((await reserve(unbound)).reason,'CHANNEL_PROGRAM_APPROVAL_SUPERSEDED');
  const arbitrary=await make({...p,content_id:'unbound:execution'});assert.equal((await reserve(arbitrary)).reason,'EXECUTION_INVITATION_PROGRAM_REQUIRED');
  const w=await make(p);const first=await reserve(w);assert.equal(first.allowed,false);assert.ok(first.next_attempt_at);
  await rows('update telegram_editorial_slots set eligible_at=fixture_now()-interval \'1 second\' where work_id=$1',[w.id]);
  assert.equal((await reserve(w)).allowed,true);assert.equal((await reserve(w)).allowed,true,'same slot retry is idempotent');
  const duplicate=await make({...p,content_id:p.content_id+':again'});assert.equal((await reserve(duplicate)).reason,'INVITATION_DAILY_ALLOWANCE_REACHED');
 }finally{await db.close();}
});

test('rolling invitation caps and normal trade priority remain enforced for paid channels',async()=>{
 const {db,rows,make,reserve}=await setup();try{
  const p=invitationPublication('vip',new Date('2026-12-19T13:04:00Z'),2),w=await make(p);
  for(const days of [2,4,6])await rows("insert into telegram_editorial_slots(work_id,destination,eligible_at,granted_at,includes_invitation) values(gen_random_uuid(),'vip_crypto',fixture_now()-$1::int*interval '1 day',fixture_now()-$1::int*interval '1 day',true)",[days]);
  assert.equal((await reserve(w)).reason,'INVITATION_WEEKLY_ALLOWANCE_REACHED');
  await rows('delete from telegram_editorial_slots');
  await rows("insert into signal_publication_work(entity_id,event_type,destination,status,next_attempt_at) values(gen_random_uuid(),'AI_OPPORTUNITY','vip_crypto','pending',fixture_now())");
  const held=await reserve(w);assert.equal(held.allowed,false);assert(Date.parse(held.next_attempt_at)>=Date.parse('2026-12-19T13:40:00Z'));
 }finally{await db.close();}
});

test('first program invitation waits for the exact rolling day, reserves once and retains ordinary invitation limits',async()=>{
 const {db,rows,make,reserve}=await setup();try{
  await db.exec("set fixture.at='2026-12-19T13:04:00Z'");
  await rows("insert into telegram_editorial_slots(work_id,destination,eligible_at,granted_at,includes_invitation) values(gen_random_uuid(),'free','2026-12-18T13:09:02.019521Z','2026-12-18T13:09:02.019521Z',true)");
  const p=invitationPublication('free',new Date('2026-12-19T13:04:00Z'),2),w=await make(p,'free');
  const held=await reserve(w);assert.equal(held.allowed,false);assert.equal(held.terminal,undefined);assert.equal(held.reason,'INVITATION_DAILY_ALLOWANCE_WAIT');
  assert.equal((await rows("select $1::timestamptz='2026-12-19T13:09:02.019521Z'::timestamptz exact",[held.next_attempt_at]))[0].exact,true);
  assert.deepEqual(await reserve(w),held,'repeated deferral keeps one immutable slot');
  await db.exec("set fixture.at='2026-12-19T13:09:02.019520Z'");assert.equal((await reserve(w)).allowed,false,'a microsecond early is still inside the rolling day');
  const ordinary=await make({...p,content_id:'ordinary:invitation'},'free');assert.equal((await reserve(ordinary)).reason,'INVITATION_DAILY_ALLOWANCE_REACHED');
  await db.exec("set fixture.at='2026-12-19T13:09:02.019521Z'");
  assert.equal((await reserve(w)).allowed,true);assert.equal((await reserve(w)).allowed,true,'same work reuses its grant');
  const [grant]=await rows("select count(*)::int n,min(granted_at) granted_at from telegram_editorial_slots where work_id=$1",[w.id]);
  assert.equal(grant.n,1);assert.equal(new Date(grant.granted_at).toISOString(),'2026-12-19T13:09:02.019Z');
  const duplicate=await make({...p,content_id:p.content_id+':duplicate'},'free');
  assert.deepEqual(await reserve(duplicate),{allowed:false,terminal:true,reason:'INVITATION_DAILY_ALLOWANCE_REACHED'},'a second same-day grant cannot fit before expiry');
  assert.equal((await rows("select count(*)::int n from telegram_editorial_slots where destination='free' and granted_at>'2026-12-18T13:09:02.019521Z'::timestamptz"))[0].n,1);
 }finally{await db.close();}
});

test('daily invitation waits preserve expiry, weekly allowance and later trade priority',async()=>{
 const {db,rows,make,reserve}=await setup();try{
  await db.exec("set fixture.at='2026-12-19T13:04:00Z'");
  const p=invitationPublication('vip',new Date('2026-12-19T13:04:00Z'),2);
  await rows("insert into telegram_editorial_slots(work_id,destination,eligible_at,granted_at,includes_invitation) values(gen_random_uuid(),'vip_crypto','2026-12-18T13:09:00Z','2026-12-18T13:09:00Z',true)");
  for(const expiry of ['2026-12-19T13:09:00Z','2026-12-19T13:08:00Z']){
   const expired=await make({...p,expires_at:expiry});
   assert.deepEqual(await reserve(expired),{allowed:false,terminal:true,reason:'INVITATION_DAILY_ALLOWANCE_REACHED'});
  }
  const w=await make(p);assert.equal((await reserve(w)).reason,'INVITATION_DAILY_ALLOWANCE_WAIT');
  for(const days of [2,4])await rows("insert into telegram_editorial_slots(work_id,destination,eligible_at,granted_at,includes_invitation) values(gen_random_uuid(),'vip_crypto',fixture_now()-$1::int*interval '1 day',fixture_now()-$1::int*interval '1 day',true)",[days]);
  assert.deepEqual(await reserve(w),{allowed:false,terminal:true,reason:'INVITATION_WEEKLY_ALLOWANCE_REACHED'},'a deferred edition rechecks all three prior weekly grants');
  await rows("delete from telegram_editorial_slots where granted_at<fixture_now()-interval '1 day'");
  await rows("insert into signal_publication_work(entity_id,event_type,destination,status,next_attempt_at) values(gen_random_uuid(),'AI_OPPORTUNITY','vip_crypto','pending',fixture_now())");
  const tradeHold=await reserve(w);assert.equal(tradeHold.allowed,false);assert.equal(tradeHold.reason,'INVITATION_DAILY_ALLOWANCE_WAIT');
  assert.equal(Date.parse(tradeHold.next_attempt_at),Date.parse('2026-12-19T13:34:00Z'),'trade priority may defer beyond the daily allowance');
  await rows("update signal_publication_work set status='suppressed' where event_type='AI_OPPORTUNITY'");
  await db.exec("set fixture.at='2026-12-19T13:09:00Z'");assert.equal((await reserve(w)).allowed,false,'daily allowance does not erase the later trade slot');
  await db.exec("set fixture.at='2026-12-19T13:34:00Z'");assert.equal((await reserve(w)).allowed,true);
 }finally{await db.close();}
});

test('Friday close alone may pass quiet hours; weekend notices have exact calendar, market and approval bounds',async()=>{
 const {db,rows,make,reserve}=await setup();try{
  await db.exec("set fixture.at='2026-12-18T22:01:00Z'");
  const close=forexWeekendPublication(new Date('2026-12-18T22:01:00Z'),2)!;
  const wrongMarket=await make(close,'vip_crypto');assert.equal((await reserve(wrongMarket)).reason,'FOREX_WEEKEND_NOTICE_INVALID');
  const changed=await make({...close,generated_at:'2026-12-18T21:00:00Z'},'vip_forex_gold');assert.equal((await reserve(changed)).reason,'FOREX_WEEKEND_NOTICE_INVALID');
  const w=await make(close,'vip_forex_gold');assert.equal((await reserve(w)).allowed,true);assert.equal((await reserve(w)).allowed,true);
  await rows('delete from telegram_editorial_slots');
  const promotion=await make({...invitationPublication('vip',new Date('2026-12-19T13:00:00Z'),2),generated_at:close.generated_at});
  assert.equal((await reserve(promotion)).reason,'EDITORIAL_QUIET_HOURS');
  await db.exec("set fixture.at='2026-12-20T09:00:00Z'");
  const review=await make(forexWeekendPublication(new Date('2026-12-20T09:00:00Z'),2),'vip_forex_gold');
  const r=await reserve(review);assert.ok(r.next_attempt_at,'Saturday review remains valid Sunday while the market is closed');
  await db.exec("set fixture.at='2026-12-20T22:06:00Z'");assert.equal((await reserve(review)).reason,'FOREX_WEEKEND_NOTICE_INVALID');
 }finally{await db.close();}
});

test('SQL accepts summer and DST-transition editions with the same Saturday review and Sunday reopen clocks',async()=>{
 const {db,rows,make,reserve}=await setup();try{
  await rows("update signal_editorial_program set approved_at='2026-01-01'");
  for(const [start,reviewAt,reopensAt] of [
   ['2026-03-06T21:59:00.000Z','2026-03-07T07:00:00.000Z','2026-03-08T21:05:00.000Z'],
   ['2026-07-03T20:59:00.000Z','2026-07-04T07:00:00.000Z','2026-07-05T21:05:00.000Z'],
   ['2026-10-30T20:59:00.000Z','2026-10-31T07:00:00.000Z','2026-11-01T22:05:00.000Z'],
  ]){
   await rows("select set_config('fixture.at',$1,false)",[start]);
   const close=forexWeekendPublication(new Date(start),2)!;
   assert.equal(close.expires_at,reviewAt);
   const closingWork=await make(close,'vip_forex_gold');assert.equal((await reserve(closingWork)).allowed,true,start);
   await rows("select set_config('fixture.at',$1,false)",[reviewAt]);
   assert.equal((await reserve(closingWork)).reason,'FOREX_WEEKEND_NOTICE_INVALID','close catch-up ends at Saturday review');
   const review=forexWeekendPublication(new Date(reviewAt),2)!;
   assert.equal(review.generated_at,reviewAt);assert.equal(review.expires_at,reopensAt);
   const reviewWork=await make(review,'vip_forex_gold'),reserved=await reserve(reviewWork);
   assert.equal(reserved.reason,undefined,reviewAt);assert.ok(reserved.next_attempt_at);
   await rows("select set_config('fixture.at',$1,false)",[reserved.next_attempt_at]);
   assert.equal((await reserve(reviewWork)).allowed,true,reviewAt);
   await rows("select set_config('fixture.at',$1,false)",[reopensAt]);
   assert.equal((await reserve(reviewWork)).reason,'FOREX_WEEKEND_NOTICE_INVALID','Sunday DST boundary expires the review');
  }
 }finally{await db.close();}
});
