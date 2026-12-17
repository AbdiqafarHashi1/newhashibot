import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

async function fixture(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create schema auth;create schema hashibot_private;create schema vault;create schema cron;create schema net;
 create function auth.role() returns text language sql as $$select coalesce(nullif(current_setting('request.jwt.claim.role',true),''),'service_role')$$;
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create table auth.users(id uuid primary key,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz);
 create table public.hashibot_profiles(id uuid primary key,role text);
 create table vault.secrets(id uuid primary key default gen_random_uuid(),name text,secret text);
 create view vault.decrypted_secrets as select id,name,secret as decrypted_secret from vault.secrets;
 create function vault.create_secret(p_secret text,p_name text,p_description text) returns uuid language plpgsql as $$declare ref uuid;begin insert into vault.secrets(secret,name)values(p_secret,p_name)returning id into ref;return ref;end$$;
 create function vault.update_secret(p_id uuid,p_secret text) returns void language sql as $$update vault.secrets set secret=p_secret where id=p_id$$;
 create table public.ai_generation_budget_policy(id integer primary key,enabled boolean,updated_by uuid,updated_at timestamptz);
 create table public.telegram_audience_configuration(audience text primary key,product_code text,chat_id text,enabled boolean,bot_permission_verified_at timestamptz,updated_at timestamptz);
 create table public.phase_o_destinations(id uuid primary key default gen_random_uuid(),platform text,enabled boolean,permission_verified_at timestamptz,configuration_state text);
 create table public.telegram_hub_audit(id uuid default gen_random_uuid(),actor_id uuid,action text,audience text,details jsonb);
 create table public.commerce_audit_events(customer_id uuid,event_type text,safe_metadata jsonb);
 create table cron.job(jobid bigint generated always as identity primary key,jobname text,schedule text,active boolean,command text);
 create function cron.alter_job(job_id bigint,schedule text default null,command text default null,active boolean default null) returns void language sql as $$update cron.job set schedule=coalesce($2,cron.job.schedule),command=coalesce($3,cron.job.command),active=coalesce($4,cron.job.active)where jobid=$1$$;
 create function cron.schedule(p_name text,p_schedule text,p_command text) returns bigint language plpgsql as $$declare ref bigint;begin insert into cron.job(jobname,schedule,command,active)values(p_name,p_schedule,p_command,true)returning jobid into ref;return ref;end$$;
 create table net.calls(id bigint generated always as identity primary key,url text,headers jsonb,body jsonb);
 create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds integer) returns bigint language plpgsql as $$declare ref bigint;begin insert into net.calls(url,headers,body)values($1,$2,$3)returning id into ref;return ref;end$$;
 create table public.telegram_links(id uuid default gen_random_uuid(),user_id uuid,telegram_user_id bigint);
 create table public.phase_h_entitlements(id uuid primary key default gen_random_uuid(),customer_id uuid,product_code text,state text,revoked_at timestamptz,valid_from timestamptz default now(),valid_until timestamptz,updated_at timestamptz default now());
 create table public.telegram_fulfillment_requests(id uuid default gen_random_uuid(),customer_id uuid,entitlement_id uuid,access_type text,audience text,action text,idempotency_key text unique,entitlement_version timestamptz,status text default 'PENDING',created_at timestamptz default now());
 create table public.verified_payments(customer_id uuid);
 create function public.has_product_entitlement(p_user_id uuid,p_product_slug text,p_at timestamptz) returns boolean language sql as $$select exists(select 1 from public.verified_payments where customer_id=p_user_id)$$;
 `);
 for(const name of ['20261216132936_signal_secure_connections.sql','20261217003014_signal_membership_owner_setup.sql'])await db.exec(await readFile('supabase/migrations/'+name,'utf8'));
 const owner=crypto.randomUUID(),customer=crypto.randomUUID(),other=crypto.randomUUID();
 for(const id of [owner,customer,other]){await db.query('insert into auth.users values($1,now(),null,null)',[id]);await db.query('insert into hashibot_profiles values($1,$2)',[id,id===owner?'admin':'customer']);}
 return {db,owner,customer,other};
}
const save=(db,owner,revision,extra={})=>db.query("select save_hashibot_signal_connection($1,'TELEGRAM',$2,$3)",[owner,revision,JSON.stringify({TELEGRAM_BOT_TOKEN:'123456789:offline_synthetic_bot_at_least_twenty',...extra})]);
const verify=(db,owner,revision)=>db.query("select record_hashibot_signal_verification($1,'TELEGRAM',$2,true,'{\"bot_id\":\"123456789\",\"bot_username\":\"offline_bot\"}',null)",[owner,revision]);

test('membership preparation is admin-only, leaves all other jobs unchanged and never exposes credentials',async()=>{
 const {db,owner,customer}=await fixture();try{
  await db.exec("insert into cron.job(jobname,schedule,active,command)values('hashibot_bybit_monitor_1m','* * * * *',true,'keep_native'),('beirut_job','* * * * *',true,'keep_beirut'),('hashibot_reporting_1m','* * * * *',false,'keep_reporting')");
  const prior=(await db.query('select * from cron.job order by jobid')).rows;
  await save(db,owner,0);
  await assert.rejects(db.query('select prepare_hashibot_signal_membership($1,1)',[customer]),/CONFIRMED_HASHIBOT_ADMIN/);
  await assert.rejects(db.query('select prepare_hashibot_signal_membership($1,1)',[owner]),/VERIFIED_TELEGRAM/);
  await verify(db,owner,1);
  const result=(await db.query('select prepare_hashibot_signal_membership($1,1) result',[owner])).rows[0].result;
  assert.equal(result.job.installed,true);assert.equal(result.job.active,false);assert.equal(result.job.authorization_current,true);
  assert(!JSON.stringify(result).includes('offline_synthetic'));assert(!JSON.stringify(result).includes('TELEGRAM_WORKER_SECRET'));
  assert.deepEqual((await db.query("select * from cron.job where jobname<>'hashibot_telegram_membership_1m'order by jobid")).rows,prior);
  assert.equal((await db.query('select count(*) n from net.calls')).rows[0].n,0);
  for(const role of ['anon','authenticated'])assert.equal((await db.query("select has_function_privilege($1,'public.prepare_hashibot_signal_membership(uuid,integer)','execute') allowed",[role])).rows[0].allowed,false);
  assert.equal((await db.query("select has_function_privilege('authenticated','hashibot_private.dispatch_signal_membership()','execute') allowed")).rows[0].allowed,false);
 }finally{await db.close();}
});

test('the scheduled dispatcher uses the new verified worker secret after rotation and rejects an unverified revision',async()=>{
 const {db,owner}=await fixture();try{
  const first='offline_worker_value_111111111111111111111111',second='offline_worker_value_222222222222222222222222';
  await save(db,owner,0,{TELEGRAM_WORKER_SECRET:first});await verify(db,owner,1);
  await db.query('select prepare_hashibot_signal_membership($1,1)',[owner]);
  await db.exec('select hashibot_private.dispatch_signal_membership()');
  assert.equal((await db.query('select headers from net.calls order by id desc limit 1')).rows[0].headers.Authorization,'Bearer '+first);
  await save(db,owner,1,{TELEGRAM_WORKER_SECRET:second});
  await assert.rejects(db.exec('select hashibot_private.dispatch_signal_membership()'),/VERIFIED_TELEGRAM/);
  await assert.rejects(db.query('select record_hashibot_membership_webhook($1,1,true)',[owner]),/CHANGED_RELOAD/);
  await verify(db,owner,2);await db.exec('select hashibot_private.dispatch_signal_membership()');
  assert.equal((await db.query('select headers from net.calls order by id desc limit 1')).rows[0].headers.Authorization,'Bearer '+second);
 }finally{await db.close();}
});

test('membership activation requires fresh webhook proof and a ready customer room; only its own job changes',async()=>{
 const {db,owner}=await fixture();try{
  await save(db,owner,0);await verify(db,owner,1);await db.query('select prepare_hashibot_signal_membership($1,1)',[owner]);
  await assert.rejects(db.query('select control_hashibot_signal_membership($1,1,true)',[owner]),/CURRENT_MEMBERSHIP_WEBHOOK/);
  await db.query('select record_hashibot_membership_webhook($1,1,true)',[owner]);
  await assert.rejects(db.query('select control_hashibot_signal_membership($1,1,true)',[owner]),/VERIFIED_ENABLED_CUSTOMER/);
  await db.exec("insert into telegram_audience_configuration values('FREE','FREE_SIGNALS','-100123',true,now(),now())");
  assert.equal((await db.query('select control_hashibot_signal_membership($1,1,true) result',[owner])).rows[0].result.job.active,true);
  await db.query("update hashibot_private.signal_membership_setup set webhook_checked_at=now()-interval '3 minutes'");
  await assert.rejects(db.query('select control_hashibot_signal_membership($1,1,true)',[owner]),/CURRENT_MEMBERSHIP_WEBHOOK/);
  assert.equal((await db.query('select control_hashibot_signal_membership($1,1,false) result',[owner])).rows[0].result.job.active,false);
 }finally{await db.close();}
});

test('expired Free invitations can be requested again only for the authenticated owner with bounded retries and real VIP authority',async()=>{
 const {db,customer,other}=await fixture();try{
  await db.query('insert into telegram_links(user_id,telegram_user_id)values($1,123456)',[customer]);
  await db.exec("insert into telegram_audience_configuration values('FREE','FREE_SIGNALS','-100123',true,now(),now()),('VIP_CRYPTO','VIP_SIGNALS','-100456',true,now(),now()),('VIP_FOREX_GOLD','VIP_SIGNALS','-100789',true,now(),now())");
  const free=(await db.query("insert into phase_h_entitlements(customer_id,product_code,state,valid_from)values($1,'FREE_SIGNALS','ACTIVE',null)returning id",[customer])).rows[0].id;
  await db.query("insert into phase_h_entitlements(customer_id,product_code,state,valid_until)values($1,'VIP_SIGNALS','ACTIVE',now()+interval '1 day')",[customer]);
  await db.query("insert into telegram_fulfillment_requests(customer_id,entitlement_id,access_type,audience,action,idempotency_key,status,created_at)values($1,$2,'FREE_SIGNALS','FREE','ADD','old-free-invite','ACTION_REQUIRED',now()-interval '11 minutes')",[customer,free]);
  await db.exec("set request.jwt.claim.role='authenticated'");await db.query("select set_config('request.jwt.claim.sub',$1,false)",[customer]);
  const requested=async()=>(await db.query('select request_hashibot_telegram_invitations() result')).rows[0].result;
  assert.equal((await requested()).queued,1);assert.equal((await requested()).state,'ALREADY_PENDING');
  assert.equal((await db.query("select count(*) n from telegram_fulfillment_requests where action='RESTORE'")).rows[0].n,1);
  await db.query('insert into verified_payments values($1)',[customer]);assert.equal((await requested()).queued,2);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[other]);
  await assert.rejects(requested(),/TELEGRAM_IDENTITY_NOT_LINKED/);
  await db.query('insert into telegram_links(user_id,telegram_user_id)values($1,987654)',[other]);assert.equal((await requested()).state,'NO_ELIGIBLE_CHANNEL');
  await db.exec("set request.jwt.claim.role='anon'");await assert.rejects(requested(),/HASHIBOT_ACCOUNT_REQUIRED/);
 }finally{await db.close();}
});
