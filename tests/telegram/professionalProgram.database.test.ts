import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

test('SQL program caps all publishers atomically, preserves trade priority and revokes the old guide',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;
   create function auth.role() returns text language sql as $$select coalesce(nullif(current_setting('fixture.role',true),''),'service_role')$$;
   create function auth.uid() returns uuid language sql as $$select '11111111-1111-4111-8111-111111111111'::uuid$$;
   create function public.is_admin() returns boolean language sql as $$select coalesce(nullif(current_setting('fixture.admin',true),''),'true')::boolean$$;
   create function fixture_now() returns timestamptz language sql as $$select '2030-01-01T15:00:00Z'::timestamptz$$;
   create table auth.users(id uuid primary key);insert into auth.users values(auth.uid());
   create table profiles(id uuid primary key,role text);insert into profiles values(auth.uid(),'admin');
   create table telegram_audience_configuration(audience text,chat_id text,enabled boolean,bot_permission_verified_at timestamptz);
   create table phase_o_approvals(id uuid primary key,draft_id uuid,revoked_at timestamptz);
   create table phase_o_drafts(id uuid primary key,job_id uuid);
   create table release1_free_guide_programs(destination_id uuid primary key,enabled boolean,job_ids uuid[],updated_at timestamptz default now());
   create table phase_o_agent_jobs(id uuid primary key,status text,updated_at timestamptz default now());
   create table telegram_hub_audit(actor_id uuid,action text,audience text,details jsonb);
   create table signal_publication_work(id uuid primary key default gen_random_uuid(),entity_id uuid,event_type text,destination text,status text default 'processing',attempt_count integer default 0,next_attempt_at timestamptz default now(),lease_token uuid default gen_random_uuid(),lease_expires_at timestamptz default '2031-01-01',created_at timestamptz default now(),updated_at timestamptz default now(),last_error text);
   create table canonical_lifecycle_events(id uuid primary key,payload jsonb);
   create table canonical_telegram_delivery_parts(publication_work_id uuid,state text,telegram_message_id text,updated_at timestamptz);
   create table telegram_editorial_slots(work_id uuid primary key,destination text,eligible_at timestamptz,granted_at timestamptz);`);
  const sql=readFileSync('supabase/migrations/20261213014001_professional_signal_program.sql','utf8').replaceAll('clock_timestamp()','fixture_now()');
  await db.exec(sql);
  const rows=async(sql:string,args:any[]=[])=> (await db.query<any>(sql,args)).rows;
  const make=async(destination='free',contentType='MORNING_BRIEF',invite=false)=>{
   const [w]=await rows("insert into signal_publication_work(entity_id,event_type,destination) values(gen_random_uuid(),'EDITORIAL',$1) returning *",[destination]);
   await rows("insert into canonical_lifecycle_events values($1,$2::jsonb)",[w.entity_id,JSON.stringify({editorial:{content_id:'source:'+w.id,content_type:contentType,generated_at:'2030-01-01T14:55:00Z',expires_at:'2030-01-01T16:00:00Z',includes_invitation:invite}})]);return w;
  };
  const reserve=async(w:any)=>(await rows('select reserve_editorial_channel_slot($1,$2) as r',[w.id,w.lease_token]))[0].r;
  const w=await make();assert.equal((await reserve(w)).reason,'SIGNAL_PROGRAM_PAUSED_OR_EXPIRED');
  await assert.rejects(rows('select save_signal_editorial_program(true,true,true,4,3)'),/THREE_DISTINCT_VERIFIED_CHANNELS_REQUIRED/);
  await db.exec("insert into telegram_audience_configuration select a,'-100'||row_number() over(),true,now() from unnest(array['FREE','VIP_CRYPTO','VIP_FOREX_GOLD']) a;");
  await db.exec(`insert into phase_o_drafts values('22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333');
   insert into phase_o_approvals values('44444444-4444-4444-8444-444444444444','22222222-2222-4222-8222-222222222222',null);
   insert into release1_free_guide_programs(destination_id,enabled,job_ids) values('55555555-5555-4555-8555-555555555555',true,array['33333333-3333-4333-8333-333333333333']::uuid[]);
   insert into phase_o_agent_jobs(id,status) values('33333333-3333-4333-8333-333333333333','QUEUED');`);
  const oldGuide=(enabled:boolean)=>rows("select configure_release1_free_guide(auth.uid(),'55555555-5555-4555-8555-555555555555',null,'en','[]', $1) result",[enabled]);
  await assert.rejects(oldGuide(true),/PROFESSIONAL_PROGRAM_REPLACES_FOUR_HOUR_GUIDE/);
  await rows('select save_signal_editorial_program(true,true,true,4,3)');
  assert.equal((await rows('select enabled from release1_free_guide_programs'))[0].enabled,false);
  assert.ok((await rows('select revoked_at from phase_o_approvals'))[0].revoked_at);
  await assert.rejects(oldGuide(true),/PROFESSIONAL_PROGRAM_REPLACES_FOUR_HOUR_GUIDE/);
  assert.equal((await oldGuide(false))[0].result.state,'PAUSED');
  assert.equal((await rows('select status from phase_o_agent_jobs'))[0].status,'CANCELLED');

  await rows("update signal_editorial_program set valid_until='2031-01-01'");
  let r=await reserve(w);assert.equal(r.allowed,false);assert(r.next_attempt_at);
  await rows("update telegram_editorial_slots set eligible_at='2030-01-01T14:59:00Z' where work_id=$1",[w.id]);
  assert.equal((await reserve(w)).allowed,true);assert.equal((await reserve(w)).allowed,true);
  assert.equal((await rows('select count(*)::int n from telegram_editorial_slots where granted_at is not null'))[0].n,1);
  const two=await make();const three=await make();
  await rows("update telegram_editorial_slots set granted_at='2030-01-01T09:00:00Z'");
  for(const [x,t] of [[two,'2030-01-01T11:00:00Z'],[three,'2030-01-01T13:00:00Z']] as const)await rows('insert into telegram_editorial_slots(work_id,destination,eligible_at,granted_at) values($1,$2,$3,$3)',[x.id,x.destination,t]);
  const four=await make();r=await reserve(four);assert.equal(r.terminal,true);assert.equal(r.reason,'EDITORIAL_DAILY_ALLOWANCE_REACHED');
  const vip=await make('vip_crypto','VIP_INVITATION',true);assert.equal((await reserve(vip)).reason,'VIP_SALES_CONTENT_BLOCKED');
  await rows("update signal_publication_work set event_type='VIP_CONDITIONAL' where id=$1",[four.id]);
  await assert.rejects(reserve(four),/ACTIVE_EDITORIAL_LEASE_REQUIRED/);
  await db.exec("set fixture.admin='false'");await assert.rejects(rows('select save_signal_editorial_program(false,true,true,4,3)'),/ADMIN_REQUIRED/);await assert.rejects(rows('select signal_channel_day_review()'),/ADMIN_REQUIRED/);
  await db.exec("set fixture.role='authenticated'");await assert.rejects(reserve(w),/SERVICE_ROLE_REQUIRED/);
 }finally{await db.close();}
});
