import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const migration=await readFile('supabase/migrations/20261216025657_restored_reporting_rls_and_duplicate_indexes.sql','utf8');
const telegramTables=await readFile('supabase/migrations/20260723180000_phase7a2a_telegram_free_publisher_and_campaigns.sql','utf8');
const schedulerSource=await readFile('supabase/migrations/prepared/20260714003000_final_cron_consolidation.sql','utf8');
const admin='11111111-1111-4111-8111-111111111111',customer='22222222-2222-4222-8222-222222222222',signal='33333333-3333-4333-8333-333333333333';
const tables=['free_channel_publications','telegram_campaign_logs','hashibot_cron_consolidation_backup','hashibot_scheduler_jobs','hashibot_scheduler_runs'];
const copies=['idx_customer_subscriptions_access_status','idx_customer_subscriptions_payment_status','execution_event_logs_execution_id_idx','mt5_snapshots_account_captured_idx','mt5_accounts_owner_identity_uidx','runtime_event_idempotency_key_unique','runtime_incidents_fingerprint_unique','runtime_worker_leases_lease_name_unique'];
const keepers=['idx_customer_subscriptions_access','idx_customer_subscriptions_payment','execution_event_logs_execution_created_idx','mt5_snapshots_account_time_idx','mt5_accounts_user_id_broker_server_account_number_hash_key','runtime_event_idempotency_pkey','runtime_incidents_pkey','runtime_worker_leases_pkey'];
async function asRole(db,role,actor,run){
 await db.exec(`set role ${role}`);
 await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({role,sub:actor,user_metadata:{role:'admin'}})]);
 try{return await run();}finally{await db.exec('reset role');await db.query("select set_config('request.jwt.claims','{}',false)");}
}
async function fixture({restored=true}={}){
 const db=new PGlite();
 await db.exec(`
 create role anon;create role authenticated;create role service_role bypassrls;create schema auth;
 create function auth.uid() returns uuid language sql stable as $$select(current_setting('request.jwt.claims',true)::jsonb->>'sub')::uuid$$;
 create table profiles(id uuid primary key,role text);
 insert into profiles values('${admin}','admin'),('${customer}','user');
 create function is_admin() returns boolean language sql stable security definer set search_path=public as $$select exists(select 1 from profiles where id=auth.uid() and role='admin')$$;
 create table signals(id uuid primary key);insert into signals values('${signal}');
 create table restaurant_orders(id integer primary key,status text);insert into restaurant_orders values(1,'paid');
 grant select on restaurant_orders to anon,authenticated;
 `);
 await db.exec(telegramTables);
 if(restored){
  await db.exec(schedulerSource.slice(schedulerSource.indexOf('CREATE TABLE IF NOT EXISTS public.hashibot_cron_consolidation_backup ('),schedulerSource.indexOf('-- 2.2 Abort')));
  await db.exec(`
   insert into hashibot_cron_consolidation_backup(migration_id,jobid,jobname,schedule,command,active)
    values('fixture',36,'hashibot_old','* * * * *','SENSITIVE_FIXTURE_COMMAND',false);
   insert into hashibot_scheduler_jobs(job_name,responsibility,schedule,target_kind,target_name,lease_key,max_runtime_seconds,retry_policy,certification_gate,activation_order,scheduler_version)
    values('hashibot_old','fixture','* * * * *','rpc','fixture','fixture',60,'none','off',1,'fixture');
   insert into hashibot_scheduler_runs(scheduler_run_id,job_name,lease_key,idempotency_key,run_status)
    values('fixture','hashibot_old','fixture','fixture','queued');
  `);
 }
 await db.exec(`
 insert into free_channel_publications(signal_id,decision) values('${signal}','SELECTED');
 insert into telegram_campaign_logs(campaign_id,campaign_type) values('fixture','EDUCATION');
 create table customer_subscriptions(id int primary key,payment_status text,access_status text);
 create index idx_customer_subscriptions_access on customer_subscriptions(access_status);
 create index idx_customer_subscriptions_access_status on customer_subscriptions(access_status);
 create index idx_customer_subscriptions_payment on customer_subscriptions(payment_status);
 create index idx_customer_subscriptions_payment_status on customer_subscriptions(payment_status);
 create table execution_event_logs(id int primary key,execution_id uuid,created_at timestamptz);
 create index execution_event_logs_execution_created_idx on execution_event_logs(execution_id,created_at desc);
 create index execution_event_logs_execution_id_idx on execution_event_logs(execution_id,created_at desc);
 create table mt5_account_snapshots(id int primary key,account_id uuid,captured_at timestamptz);
 create index mt5_snapshots_account_time_idx on mt5_account_snapshots(account_id,captured_at desc);
 create index mt5_snapshots_account_captured_idx on mt5_account_snapshots(account_id,captured_at desc);
 create table mt5_accounts(id int primary key,user_id uuid,broker text,server text,account_number_hash text,
  constraint mt5_accounts_user_id_broker_server_account_number_hash_key unique(user_id,broker,server,account_number_hash));
 create unique index mt5_accounts_owner_identity_uidx on mt5_accounts(user_id,broker,server,account_number_hash);
 create table runtime_event_idempotency(idempotency_key text primary key);
 create unique index runtime_event_idempotency_key_unique on runtime_event_idempotency(idempotency_key);
 create table runtime_incidents(incident_fingerprint text primary key);
 create unique index runtime_incidents_fingerprint_unique on runtime_incidents(incident_fingerprint);
 create table runtime_worker_leases(lease_name text primary key);
 create unique index runtime_worker_leases_lease_name_unique on runtime_worker_leases(lease_name);
 insert into mt5_accounts values(1,'${customer}','broker','demo','fixture_hash');
 insert into runtime_event_idempotency values('event');
 insert into runtime_incidents values('incident');
 insert into runtime_worker_leases values('lease');
 `);
 for(const table of tables.filter(t=>restored||!t.startsWith('hashibot_')))await db.exec(`grant all on ${table} to anon,authenticated,service_role`);
 if(restored)await db.exec('grant select(command),update(command) on hashibot_cron_consolidation_backup to public,anon,authenticated');
 return db;
}
async function indexExists(db,name){return(await db.query("select to_regclass('public.'||$1) is not null present",[name])).rows[0].present;}

test('five real restored tables become admin-read/server-write only; backup command and explicit column grants never reach browser roles',async()=>{
 const db=await fixture();try{
  assert.equal((await asRole(db,'anon',null,()=>db.query('select command from hashibot_cron_consolidation_backup'))).rows[0].command,'SENSITIVE_FIXTURE_COMMAND','reproduces observed anonymous table/column access');
  const before=Object.fromEntries(await Promise.all(tables.map(async t=>[t,(await db.query(`select count(*) n from ${t}`)).rows[0].n])));
  await db.exec(migration);await db.exec(migration);
  const rls=await db.query("select relname,relrowsecurity from pg_class where relname=any($1::text[]) order by relname",[tables]);
  assert.equal(rls.rows.length,5);assert.ok(rls.rows.every(r=>r.relrowsecurity));
  for(const table of tables){
   const column=table==='hashibot_cron_consolidation_backup'?'jobname':'*';
   await asRole(db,'anon',null,()=>assert.rejects(db.query(`select ${column} from ${table}`),/permission denied/));
   assert.equal((await asRole(db,'authenticated',customer,()=>db.query(`select ${column} from ${table}`))).rows.length,0);
   assert.equal((await asRole(db,'authenticated',admin,()=>db.query(`select ${column} from ${table}`))).rows.length,1);
   await asRole(db,'authenticated',admin,()=>assert.rejects(db.query(`delete from ${table}`),/permission denied/));
  }
  for(const actor of [customer,admin]){
   await asRole(db,'authenticated',actor,()=>assert.rejects(db.query('select command from hashibot_cron_consolidation_backup'),/permission denied/));
   await asRole(db,'authenticated',actor,()=>assert.rejects(db.query("update hashibot_cron_consolidation_backup set command='changed'"),/permission denied/));
  }
  await db.query("update profiles set role='user' where id=$1",[admin]);
  assert.equal((await asRole(db,'authenticated',admin,()=>db.query('select * from free_channel_publications'))).rows.length,0,'admin revocation takes effect immediately');
  const after=Object.fromEntries(await Promise.all(tables.map(async t=>[t,(await db.query(`select count(*) n from ${t}`)).rows[0].n])));
  assert.deepEqual(after,before);
  assert.deepEqual((await asRole(db,'anon',null,()=>db.query('select * from restaurant_orders'))).rows,[{id:1,status:'paid'}],'unrelated restaurant access is unchanged');
 }finally{await db.close();}
});

test('trusted service retains actual Telegram receipt and scheduler-run operations without browser-style settings mutation',async()=>{
 const db=await fixture();try{
  await db.exec(migration);
  await asRole(db,'service_role',null,async()=>{
   assert.equal((await db.query('select command from hashibot_cron_consolidation_backup')).rows.length,1);
   await db.query("insert into free_channel_publications(signal_id,decision) values($1,'DAILY_CAP')",[signal]);
   await db.exec("insert into telegram_campaign_logs(campaign_id,campaign_type) values('second','EDUCATION')");
   await db.exec("insert into hashibot_scheduler_runs(scheduler_run_id,job_name,lease_key,idempotency_key,run_status) values('second','hashibot_old','fixture','second','queued')");
   await db.exec("update hashibot_scheduler_runs set run_status='posted' where scheduler_run_id='second'");
   await assert.rejects(db.exec("update hashibot_scheduler_jobs set enabled_after_certification=true"),/permission denied/);
   await assert.rejects(db.exec('delete from telegram_campaign_logs'),/permission denied/);
   await assert.rejects(db.exec('truncate free_channel_publications'),/permission denied/);
  });
  assert.deepEqual((await db.query('select installed_disabled,enabled_after_certification from hashibot_scheduler_jobs')).rows,[{installed_disabled:true,enabled_after_certification:false}]);
  assert.equal((await db.query('select count(*) n from telegram_campaign_logs')).rows[0].n,2);
 }finally{await db.close();}
});

test('all eight exact nonconstraint copies are removed; constraint-backed identity and idempotency remain enforced',async()=>{
 const db=await fixture();try{
  for(const name of copies)assert.equal(await indexExists(db,name),true);
  await db.exec(migration);
  for(const name of copies)assert.equal(await indexExists(db,name),false,name);
  for(const name of keepers)assert.equal(await indexExists(db,name),true,name);
  await assert.rejects(db.query("insert into mt5_accounts values(2,$1,'broker','demo','fixture_hash')",[customer]),/mt5_accounts_user_id_broker_server_account_number_hash_key/);
  await assert.rejects(db.exec("insert into runtime_event_idempotency values('event')"),/runtime_event_idempotency_pkey/);
  await assert.rejects(db.exec("insert into runtime_incidents values('incident')"),/runtime_incidents_pkey/);
  await assert.rejects(db.exec("insert into runtime_worker_leases values('lease')"),/runtime_worker_leases_pkey/);
 }finally{await db.close();}
});

test('guard preserves drifted, sole, constraint-backed and replication-identity indexes',async()=>{
 const db=await fixture();try{
  await db.exec(`
   drop index idx_customer_subscriptions_access_status;
   create index idx_customer_subscriptions_access_status on customer_subscriptions(access_status desc);
   drop index mt5_snapshots_account_time_idx;
   drop index runtime_worker_leases_lease_name_unique;
   alter table runtime_worker_leases add constraint runtime_worker_leases_lease_name_unique unique(lease_name);
   alter table runtime_incidents replica identity using index runtime_incidents_fingerprint_unique;
  `);
  await db.exec(migration);
  for(const name of ['idx_customer_subscriptions_access_status','mt5_snapshots_account_captured_idx','runtime_worker_leases_lease_name_unique','runtime_incidents_fingerprint_unique'])assert.equal(await indexExists(db,name),true,name);
  assert.equal(await indexExists(db,'runtime_event_idempotency_key_unique'),false,'unaffected exact duplicate still removed');
 }finally{await db.close();}
});

test('clean chain without restored scheduler tables works; unexpected table policies abort without weakening access',async()=>{
 const db=await fixture({restored:false});try{
  await db.exec(migration);
  assert.equal((await db.query("select to_regclass('public.hashibot_scheduler_jobs') as relation")).rows[0].relation,null);
  assert.equal((await db.query("select relrowsecurity from pg_class where oid='free_channel_publications'::regclass")).rows[0].relrowsecurity,true);
 }finally{await db.close();}
 const changed=await fixture();try{
  await changed.exec('create policy unreviewed_access on hashibot_cron_consolidation_backup for select using(true)');
  await changed.exec('begin');
  await assert.rejects(changed.exec(migration),/RESTORED_OPERATOR_POLICY_REVIEW_REQUIRED/);
  await changed.exec('rollback');
  assert.equal((await changed.query("select relrowsecurity from pg_class where oid='free_channel_publications'::regclass")).rows[0].relrowsecurity,false);
  assert.equal(await indexExists(changed,'mt5_accounts_owner_identity_uidx'),true);
 }finally{await changed.close();}
});
