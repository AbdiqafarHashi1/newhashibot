import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

test('repeated editorial scheduling preserves transport attempts, rejects lost leases and never weakens signal retries',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create schema cron;
   create function auth.role() returns text language sql as $$select coalesce(nullif(current_setting('fixture.role',true),''),'service_role')$$;
   create table cron.job(jobname text,schedule text,active boolean,command text);
   create table signal_publication_work(id uuid primary key default gen_random_uuid(),entity_type text,entity_id uuid,event_type text,event_version int,destination text,
    status text default 'pending',attempt_count int default 0,next_attempt_at timestamptz default now(),lease_token uuid,lease_owner text,lease_expires_at timestamptz,
    created_at timestamptz default now(),updated_at timestamptz default now(),last_error text);
   create table phase_o_drafts(id uuid primary key,job_id uuid,version int,content_hash text,artifact_id uuid,destination_id uuid,offer_code text);
   create table phase_o_agent_jobs(id uuid primary key,role text,task text,status text,language text,content_type text,campaign_id uuid,destination_id uuid,checkpoint jsonb);
   create table phase_o_approvals(id uuid primary key,draft_id uuid,revoked_at timestamptz,approved_at timestamptz,expires_at timestamptz,draft_version int,binding_hash text,used_count int,max_uses int);
   create table phase_o_agent_configurations(role text primary key,enabled boolean,paused_at timestamptz,permitted_tasks text[]);
   create table phase_o_destinations(id uuid primary key,audience text,platform text,enabled boolean,configuration_state text,permission_verified_at timestamptz,permitted_roles text[],languages text[],allowed_content_types text[],external_identity_ref text,quiet_timezone text,quiet_start time,quiet_end time);
   create table telegram_audience_configuration(audience text,chat_id text,enabled boolean,bot_permission_verified_at timestamptz);
   create table phase_o_campaigns(id uuid primary key,status text);
   create table release1_free_guide_programs(destination_id uuid,campaign_id uuid,enabled boolean,valid_until timestamptz,job_ids uuid[]);
   create function phase_o_binding_hash(text,int,uuid,uuid,text) returns text language sql as $$select md5(concat_ws('|',$1,$2,$3,$4,$5))$$;`);
  const prior=readFileSync('supabase/migrations/20261003120000_phase_m_lifecycle_publication_and_edits.sql','utf8');
  await db.exec(prior.slice(prior.indexOf('CREATE OR REPLACE FUNCTION public.claim_signal_publication_work'),prior.indexOf('CREATE TABLE IF NOT EXISTS public.canonical_lifecycle_events')));
  await db.exec(readFileSync('supabase/migrations/20261212160000_signal_editorial_readiness.sql','utf8'));
  const rows=async(sql:string,args:any[]=[])=> (await db.query<any>(sql,args)).rows;
  const [{id}]=await rows("insert into signal_publication_work(entity_type,entity_id,event_type,event_version,destination) values('lifecycle_event',gen_random_uuid(),'EDITORIAL',1,'free') returning id");
  let lease='';
  for(let n=0;n<8;n++){
   const [claim]=await rows("select * from claim_signal_publication_work('fixture',1,300,5)");assert.equal(claim.id,id);assert.equal(claim.attempt_count,1);lease=claim.lease_token;
   await rows("select defer_editorial_publication_work($1,$2,clock_timestamp()+interval '2 hours')",[id,lease]);
   const [deferred]=await rows('select * from signal_publication_work where id=$1',[id]);assert.equal(deferred.attempt_count,0);assert.equal(deferred.status,'pending');assert.equal(deferred.lease_token,null);
   assert.equal((await rows("select * from claim_signal_publication_work('fixture',1,300,5)")).length,0);
   await assert.rejects(rows("select defer_editorial_publication_work($1,$2,clock_timestamp()+interval '2 hours')",[id,lease]),/ACTIVE_EDITORIAL_LEASE_REQUIRED/);
   await rows("update signal_publication_work set next_attempt_at=clock_timestamp()-interval '1 second' where id=$1",[id]);
  }
  const [claim]=await rows("select * from claim_signal_publication_work('fixture',1,300,5)");
  await assert.rejects(rows("select defer_editorial_publication_work($1,$2,clock_timestamp()+interval '8 days')",[id,claim.lease_token]),/BOUNDED_EDITORIAL_DEFERRAL_REQUIRED/);
  await rows("update signal_publication_work set event_type='VIP_CONDITIONAL' where id=$1",[id]);
  await assert.rejects(rows("select defer_editorial_publication_work($1,$2,clock_timestamp()+interval '2 hours')",[id,claim.lease_token]),/ACTIVE_EDITORIAL_LEASE_REQUIRED/);
  assert.equal((await rows('select attempt_count from signal_publication_work where id=$1',[id]))[0].attempt_count,1);
  await db.exec("insert into cron.job values('hashibot_reporting_1m','* * * * *',false,'SECRET MUST NOT BE RETURNED')");
  const state=await rows('select * from signal_mode_schedule_state()');assert.equal(state.length,7);assert.equal(state.find(r=>r.name==='hashibot_reporting_1m').active,false);
  assert.doesNotMatch(JSON.stringify(state),/SECRET|command/);
  const dest='11111111-1111-4111-8111-111111111111',campaign='22222222-2222-4222-8222-222222222222',draft='33333333-3333-4333-8333-333333333333',job='44444444-4444-4444-8444-444444444444';
  await rows("insert into phase_o_agent_configurations values('GROWTH_ENGAGEMENT',true,null,array['UPGRADE_POST'])");
  await rows("insert into phase_o_destinations values($1,'FREE','TELEGRAM',true,'READY',now(),array['GROWTH_ENGAGEMENT'],array['en'],array['TEXT'],'-1001','Africa/Nairobi',null,null)",[dest]);
  await rows("insert into telegram_audience_configuration values('FREE','-1001',true,now())");
  await rows("insert into phase_o_campaigns values($1,'ACTIVE')",[campaign]);
  await rows("insert into phase_o_agent_jobs values($1,'GROWTH_ENGAGEMENT','UPGRADE_POST','COMPLETED','en','TEXT',$2,$3,jsonb_build_object('draft_id',$4::text))",[job,campaign,dest,draft]);
  await rows("insert into phase_o_drafts values($1,$2,1,'content-hash',null,$3,null)",[draft,job,dest]);
  await rows("insert into phase_o_approvals select gen_random_uuid(),id,null,now()-interval '10 days',now()+interval '20 days',version,phase_o_binding_hash(content_hash,version,artifact_id,destination_id,offer_code),2,366 from phase_o_drafts");
  await rows("insert into release1_free_guide_programs values($1,$2,true,now()+interval '20 days',array[$3]::uuid[])",[dest,campaign,job]);
  const policy=async()=> (await rows("select phase_o_canonical_publication_policy($1,(select approved_at from phase_o_approvals where draft_id=$1),'free') p",[draft]))[0].p;
  assert.equal((await policy()).allowed,true);assert.equal(Number((await rows('select * from signal_mode_free_guide_state()'))[0].prepared_templates),1);
  await rows("update phase_o_agent_configurations set paused_at=now()");assert.equal((await policy()).reason,'EDITORIAL_ROLE_OR_JOB_PAUSED');
  await db.exec("update phase_o_agent_configurations set paused_at=null;update phase_o_campaigns set status='PAUSED'");assert.equal((await policy()).reason,'EDITORIAL_CAMPAIGN_PAUSED');
  await db.exec("update phase_o_campaigns set status='ACTIVE';update phase_o_destinations set external_identity_ref='-different'");assert.equal((await policy()).reason,'CHANNEL_DESTINATION_MISMATCH');
  await rows("update phase_o_destinations set external_identity_ref='-1001',quiet_start=((now() at time zone 'Africa/Nairobi')-interval '1 minute')::time,quiet_end=((now() at time zone 'Africa/Nairobi')+interval '1 hour')::time");
  const quiet=await policy();assert.equal(quiet.reason,'DESTINATION_QUIET_HOURS');assert.ok(Date.parse(quiet.next_attempt_at)>Date.now());
  await rows("update phase_o_approvals set revoked_at=now()");assert.equal((await policy()).reason,'CURRENT_BOUND_APPROVAL_REQUIRED');
  assert.equal(Number((await rows('select * from signal_mode_free_guide_state()'))[0].prepared_templates),0);
  await db.exec("set fixture.role='authenticated'");await assert.rejects(rows('select * from signal_mode_schedule_state()'),/SERVICE_ROLE_REQUIRED/);
  await assert.rejects(rows('select * from signal_mode_free_guide_state()'),/SERVICE_ROLE_REQUIRED/);
 }finally{await db.close();}
});
