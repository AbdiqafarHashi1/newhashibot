import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const migration=await readFile('supabase/migrations/20261216024006_bounded_runtime_data_retention.sql','utf8');
const originalRetention=await readFile('supabase/migrations/20260707090000_089_v1_platform_retention_backend.sql','utf8');
const originalBatchedRetention=await readFile('supabase/migrations/20260708000000_092_retention_batch_cleanup_and_runtime_stability.sql','utf8');
const originalOwnerReview=await readFile('supabase/migrations/20261214082450_owner_weekly_exports_and_guidance.sql','utf8');
const admin='11111111-1111-4111-8111-111111111111';
const first='22222222-2222-4222-8222-222222222222';
const second='33333333-3333-4333-8333-333333333333';
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');

async function asRole(db,role,actor,run){
 await db.exec(`set role ${role}`);
 await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({role,sub:actor,user_metadata:{role:'admin'}})]);
 try{return await run();}finally{await db.exec('reset role');await db.query("select set_config('request.jwt.claims','{}',false)");}
}
async function fixture(){
 const db=new PGlite();
 await db.exec(`
 create role anon;create role authenticated;create role service_role bypassrls;
 create schema auth;create schema cron;
 create function auth.uid() returns uuid language sql stable as $$select(current_setting('request.jwt.claims',true)::jsonb->>'sub')::uuid$$;
 create table profiles(id uuid primary key,role text);
 insert into profiles values('${admin}','admin'),('${first}','user'),('${second}','user');
 create function is_admin() returns boolean language sql stable security definer set search_path=public as $$select exists(select 1 from profiles where id=auth.uid() and role='admin')$$;
 create table cron.job(jobid bigint primary key,jobname text,command text,active boolean);
 create table cron.job_run_details(runid bigint primary key,jobid bigint,command text,status text,end_time timestamptz);
 create function cron.alter_job(job_id bigint,active boolean default null) returns void language sql as $$update cron.job set active=$2 where jobid=$1$$;
 insert into cron.job values(1,'hashibot_current','current_command',false),(2,'restaurant_daily','restaurant_command',false),(3,'hashibot_resource_history_hourly','retention_command',true),(4,'hashibotXlookalike','lookalike_command',false);
 create table hashibot_cron_consolidation_backup(jobid bigint,jobname text,command text);
 insert into hashibot_cron_consolidation_backup values(90,'hashibot_retired','retired_command'),(91,'restaurant_retired','retired_restaurant_command');
 create table candles(id uuid primary key,timeframe text,open_time timestamptz);
 create table indicator_snapshots(id uuid primary key,created_at timestamptz);
 create table strategy_candidates(id uuid primary key,status text,created_at timestamptz);
 create table signals(id uuid primary key,candidate_id uuid references strategy_candidates(id));
 create table execution_monitor_heartbeats(id uuid primary key,provider text,environment text,account_id text,customer_id uuid,execution_scope_key text,started_at timestamptz);
 create index monitor_scope on execution_monitor_heartbeats(provider,environment,started_at desc);
 create table cron_heartbeats(id uuid primary key,job_name text,created_at timestamptz);
 create index cron_heartbeat_scope on cron_heartbeats(job_name,created_at desc);
 create table telegram_alert_digest(id uuid primary key,provider text,last_seen timestamptz);
 create table hashibot_retention_archive(id uuid primary key,source_table text,archived_at timestamptz,payload jsonb);
 create table hashibot_retention_policies(table_name text primary key,timestamp_column text,retention_days integer,archive_enabled boolean,enabled boolean,reason text,updated_at timestamptz default now());
 create table commerce_payment_attempts(id int primary key,state text);
 create table phase_h_entitlements(id int primary key,state text);
 create table execution_orders(id int primary key,status text);
 create table execution_orders_legacy_status_backup(id int primary key,status text);
 create table signal_updates(id int primary key,signal_id uuid);
 create table hashibot_command_queue(id int primary key,status text);
 create table restaurant_orders(id int primary key,status text);
 insert into commerce_payment_attempts values(1,'SUCCEEDED');
 insert into phase_h_entitlements values(1,'ACTIVE');
 insert into execution_orders values(1,'protected');
 insert into execution_orders_legacy_status_backup values(1,'closed');
 insert into signal_updates values(1,'${uuid(900)}');
 insert into hashibot_command_queue values(1,'PENDING');
 insert into restaurant_orders values(1,'paid');
 insert into hashibot_retention_policies values('signal_updates','created_at',1,true,true,'old unsafe policy',now()),('hashibot_command_queue','created_at',1,true,true,'old unsafe policy',now());
 `);
 // Install the actual two legacy overload bodies/report, including the conflicting
 // defaults. The migration must repair the restored signatures, not just a blank DB.
 const oldStart=originalRetention.indexOf('CREATE OR REPLACE FUNCTION public.hashibot_cleanup_noncritical(');
 const oldEnd=originalRetention.indexOf('CREATE OR REPLACE FUNCTION public.hashibot_runtime_health_summary()');
 await db.exec(originalRetention.slice(oldStart,oldEnd));
 await db.exec(originalBatchedRetention.slice(originalBatchedRetention.indexOf('CREATE OR REPLACE FUNCTION public.hashibot_cleanup_noncritical(')));
 await db.exec(`
  create schema hashibot_private;
  create table hashibot_private.owner_review_exports(id uuid primary key,expires_at timestamptz not null);
  create table hashibot_private.owner_review_export_rows(export_id uuid references hashibot_private.owner_review_exports(id),section text,ordinal bigint,record jsonb,primary key(export_id,section,ordinal));
  create function public.cleanup_hashibot_resource_history_before_owner_review(p_batch integer default 1000) returns jsonb language plpgsql as $$begin raise exception 'OBSOLETE_BROAD_CLEANUP_CALLED';end$$;
 `);
 const exportHelper=originalOwnerReview.indexOf('create function hashibot_private.cleanup_owner_review_exports(');
 const oldRename=originalOwnerReview.indexOf('alter function public.cleanup_hashibot_resource_history(integer) rename');
 await db.exec(originalOwnerReview.slice(exportHelper,oldRename));
 const ownerWrapper=originalOwnerReview.indexOf('create function public.cleanup_hashibot_resource_history(',oldRename);
 await db.exec(originalOwnerReview.slice(ownerWrapper,originalOwnerReview.indexOf('-- The existing resource-history cron',ownerWrapper)));
 await db.exec('revoke all on function hashibot_private.cleanup_owner_review_exports(integer),public.cleanup_hashibot_resource_history_before_owner_review(integer),public.cleanup_hashibot_resource_history(integer) from public,anon,authenticated,service_role');
 return db;
}
async function ids(db,table){return(await db.query(`select id::text as id from ${table} order by id`)).rows.map(r=>r.id);}
async function seed(db){
 await db.exec(`
 insert into cron.job_run_details values
 (1,2,'restaurant_command','succeeded',now()-interval '50 days'),
 (2,4,'lookalike_command','succeeded',now()-interval '50 days'),
 (3,1,'current_command','succeeded',now()-interval '50 days'),
 (4,90,'retired_command','failed',now()-interval '50 days'),
 (5,91,'retired_restaurant_command','succeeded',now()-interval '50 days'),
 (6,1,'different_command','succeeded',now()-interval '50 days'),
 (7,1,'current_command','running',null),
 (8,1,'current_command','succeeded',now()-interval '2 days');
 insert into strategy_candidates values
 ('${uuid(1)}','approved',now()-interval '100 days'),
 ('${uuid(2)}','research_only',now()-interval '100 days'),
 ('${uuid(3)}','rejected',now()-interval '100 days'),
 ('${uuid(4)}','converted_to_signal',now()-interval '100 days'),
 ('${uuid(5)}','rejected',now()-interval '100 days'),
 ('${uuid(6)}','rejected',now()-interval '2 days'),
 ('${uuid(7)}','candidate',now()-interval '100 days');
 insert into signals values('${uuid(900)}','${uuid(5)}');
 insert into candles values
 ('${uuid(1)}','1h',now()-interval '20 days'),
 ('${uuid(2)}','4h',now()-interval '60 days'),
 ('${uuid(3)}','5m',now()-interval '14 days'),
 ('${uuid(4)}','15m',now()-interval '6 days'),
 ('${uuid(5)}','1h',now()-interval '31 days'),
 ('${uuid(6)}','4h',now()-interval '91 days'),
 ('${uuid(7)}','1d',now()-interval '399 days'),
 ('${uuid(8)}','1d',now()-interval '401 days'),
 ('${uuid(9)}','unknown_frame',now()-interval '900 days');
 insert into indicator_snapshots values('${uuid(1)}',now()-interval '8 days'),('${uuid(2)}',now()-interval '6 days');
 insert into execution_monitor_heartbeats values
 ('${uuid(1)}','binance','live','account-a','${first}','a',now()-interval '40 days'),
 ('${uuid(2)}','binance','live','account-a','${first}','a',now()-interval '30 days'),
 ('${uuid(3)}','binance','live','account-b','${second}','b',now()-interval '20 days'),
 ('${uuid(4)}','binance','live','account-b','${second}','b',now()-interval '10 days'),
 ('${uuid(5)}','bybit','demo',null,null,null,now()-interval '40 days'),
 ('${uuid(6)}','bybit','demo',null,null,null,now()-interval '30 days');
 insert into cron_heartbeats values
 ('${uuid(1)}','hashibot_old',now()-interval '60 days'),
 ('${uuid(2)}','hashibot_old',now()-interval '30 days'),
 ('${uuid(3)}','restaurant_old',now()-interval '60 days');
 insert into telegram_alert_digest values
 ('${uuid(1)}','trade-supervisor',now()-interval '60 days'),
 ('${uuid(2)}','trade-supervisor',now()-interval '2 days'),
 ('${uuid(3)}','unrelated-provider',now()-interval '60 days');
 insert into hashibot_retention_archive values
 ('${uuid(1)}','candles',now()-interval '31 days','{}'),
 ('${uuid(2)}','indicator_snapshots',now()-interval '31 days','{}'),
 ('${uuid(3)}','execution_orders',now()-interval '900 days','{}'),
 ('${uuid(4)}','commerce_payment_attempts',now()-interval '900 days','{}'),
 ('${uuid(5)}','strategy_candidates',now()-interval '900 days','{}'),
 ('${uuid(6)}','candles',now()-interval '10 days','{}');
 `);
}
const protectedTables=['signals','commerce_payment_attempts','phase_h_entitlements','execution_orders','execution_orders_legacy_status_backup','signal_updates','hashibot_command_queue','restaurant_orders'];
async function protectedRows(db){return Object.fromEntries(await Promise.all(protectedTables.map(async table=>[table,(await db.query(`select * from ${table} order by id`)).rows])));}

test('migration performs no cleanup, disables archival policies and leaves maintenance OFF',async()=>{
 const db=await fixture();try{
  await seed(db);const before=await protectedRows(db);
  await assert.rejects(db.query('select hashibot_cleanup_noncritical(false,true)'),/not unique/,'the actual predecessor overloads are ambiguous');
  await db.exec(migration);
  assert.equal((await db.query('select count(*) n from candles')).rows[0].n,9);
  assert.equal((await db.query('select count(*) n from hashibot_private.runtime_retention_cursors')).rows[0].n,0);
  assert.equal((await db.query("select active from cron.job where jobname='hashibot_resource_history_hourly'")).rows[0].active,false);
  assert.deepEqual((await db.query("select enabled,archive_enabled from hashibot_retention_policies where table_name in('signal_updates','hashibot_command_queue')")).rows,[{enabled:false,archive_enabled:false},{enabled:false,archive_enabled:false}]);
  assert.deepEqual(await protectedRows(db),before);
 }finally{await db.close();}
});

test('real bounded SQL advances past protected pages; retired jobs clean up while financial, research, account and signal history survives',async()=>{
 const db=await fixture();try{
  await seed(db);await db.exec(migration);const before=await protectedRows(db);
  // Poisoning the legacy policy table must never expand the fixed target set.
  await db.exec("update hashibot_retention_policies set enabled=true,archive_enabled=true;insert into hashibot_retention_policies values('commerce_payment_attempts','created_at',1,true,true,'poisoned',now())");
  const firstPage=(await db.query('select cleanup_hashibot_resource_history(2) result')).rows[0].result;
  assert.equal(firstPage.targets.find(t=>t.table_name==='strategy_candidates').rows_deleted,0);
  assert.equal(firstPage.targets.find(t=>t.table_name==='strategy_candidates').last_scanned,uuid(2));
  for(let i=0;i<8;i++){
   const r=(await db.query('select cleanup_hashibot_resource_history(2) result')).rows[0].result;
   assert.ok(r.rows_scanned<=16);
   assert.ok(r.targets.every(t=>t.rows_scanned<=2&&t.rows_deleted<=2));
  }
  assert.deepEqual((await db.query('select runid from cron.job_run_details order by runid')).rows.map(r=>r.runid),[1,2,5,6,7,8]);
  assert.deepEqual(await ids(db,'strategy_candidates'),[1,2,4,5,6,7].map(uuid));
  assert.deepEqual(await ids(db,'candles'),[1,2,4,7,9].map(uuid));
  assert.deepEqual(await ids(db,'indicator_snapshots'),[uuid(2)]);
  assert.deepEqual(await ids(db,'execution_monitor_heartbeats'),[2,4,6].map(uuid));
  assert.deepEqual(await ids(db,'cron_heartbeats'),[uuid(2),uuid(3)]);
  assert.deepEqual(await ids(db,'telegram_alert_digest'),[uuid(2),uuid(3)]);
  assert.deepEqual(await ids(db,'hashibot_retention_archive'),[3,4,5,6].map(uuid));
  assert.deepEqual(await protectedRows(db),before);
 }finally{await db.close();}
});

test('administrator dry run is read-only; customer, forged metadata and service-role maintenance callers are denied',async()=>{
 const db=await fixture();try{
  await seed(db);await db.exec(migration);
  const before=await protectedRows(db);
  for(const role of ['anon','authenticated','service_role']){
   await asRole(db,role,first,async()=>{
    await assert.rejects(db.query('select cleanup_hashibot_resource_history(2)'),/permission denied/);
    await assert.rejects(db.query("select hashibot_private.runtime_retention_page('candles',true,2)"),/permission denied/);
    await assert.rejects(db.query('select hashibot_retention_report()'),/permission denied|ADMIN_REQUIRED/);
    await assert.rejects(db.query('select hashibot_cleanup_noncritical(true,false,2)'),/permission denied|ADMIN_REQUIRED/);
   });
  }
  const preview=await asRole(db,'authenticated',admin,()=>db.query('select hashibot_retention_report() result'));
  assert.equal(preview.rows[0].result.mode,'dry_run');assert.equal(preview.rows[0].result.archive,false);
  assert.equal((await db.query('select count(*) n from hashibot_private.runtime_retention_cursors')).rows[0].n,0);
  assert.equal((await db.query('select count(*) n from candles')).rows[0].n,9);
  await asRole(db,'authenticated',admin,()=>db.query('select hashibot_cleanup_noncritical(true,true,2)'));
  await asRole(db,'authenticated',admin,()=>db.query('select hashibot_cleanup_noncritical(false,true)'));
  await db.query("update profiles set role='user' where id=$1",[admin]);
  await asRole(db,'authenticated',admin,()=>assert.rejects(db.query('select hashibot_retention_report()'),/ADMIN_REQUIRED/));
  assert.deepEqual(await protectedRows(db),before);
 }finally{await db.close();}
});

test('batch limits are enforced, arbitrary targets rejected and restored-only absent tables are skipped',async()=>{
 const db=await fixture();try{
  await seed(db);await db.exec(migration);
  for(const batch of [0,5001,null])await assert.rejects(db.query('select cleanup_hashibot_resource_history($1)',[batch]),/RETENTION_ARGUMENT_INVALID/);
  await assert.rejects(db.query("select hashibot_private.runtime_retention_page('commerce_payment_attempts',true,2)"),/RETENTION_TARGET_NOT_APPROVED/);
  await db.exec('drop table cron_heartbeats;drop table hashibot_cron_consolidation_backup');
  const result=(await db.query('select cleanup_hashibot_resource_history(5000) result')).rows[0].result;
  assert.equal(result.batch_limit_per_table,1000);assert.equal(result.maximum_rows_scanned,8000);
  assert.equal(result.targets.find(t=>t.table_name==='cron_heartbeats').reason,'TABLE_ABSENT');
  assert.deepEqual((await db.query('select runid from cron.job_run_details where runid in(3,4) order by runid')).rows.map(r=>r.runid),[4],'current job cleaned; unproven retired job preserved without restored ownership table');
 }finally{await db.close();}
});

test('maintenance failures roll back earlier deletes and cursors as one atomic SQL call',async()=>{
 const db=await fixture();try{
  await seed(db);await db.exec(migration);
  await db.exec("insert into hashibot_private.runtime_retention_cursors values('candles','bad-uuid',now())");
  const before=(await db.query('select count(*) n from cron.job_run_details')).rows[0].n;
  await assert.rejects(db.query('select cleanup_hashibot_resource_history(1000)'),/invalid input syntax for type uuid/);
  assert.equal((await db.query('select count(*) n from cron.job_run_details')).rows[0].n,before);
  assert.deepEqual((await db.query('select target from hashibot_private.runtime_retention_cursors')).rows,[{target:'candles'}]);
 }finally{await db.close();}
});

test('expired owner-review copies retain their actual predecessor cleanup while original ledgers and current downloads remain',async()=>{
 const db=await fixture();try{
  await seed(db);await db.exec(migration);const before=await protectedRows(db);
  await db.exec(`
   insert into hashibot_private.owner_review_exports values
    ('${uuid(1001)}',now()-interval '1 hour'),('${uuid(1002)}',now()+interval '1 hour'),('${uuid(1003)}',now()-interval '1 hour');
   insert into hashibot_private.owner_review_export_rows values
    ('${uuid(1001)}','signals',1,'{}'),('${uuid(1001)}','signals',2,'{}'),('${uuid(1001)}','signals',3,'{}'),
    ('${uuid(1002)}','signals',1,'{}'),('${uuid(1002)}','signals',2,'{}');
  `);
  const first=(await db.query('select cleanup_hashibot_resource_history(2) result')).rows[0].result;
  assert.equal(first.ownerReviewRowsRemoved,2);assert.equal(first.ownerReviewExportsRemoved,1);
  assert.equal((await db.query('select count(*) n from hashibot_private.owner_review_export_rows')).rows[0].n,3);
  const second=(await db.query('select cleanup_hashibot_resource_history(2) result')).rows[0].result;
  assert.equal(second.ownerReviewRowsRemoved,1);assert.equal(second.ownerReviewExportsRemoved,1);
  assert.deepEqual((await db.query('select id from hashibot_private.owner_review_exports')).rows,[{id:uuid(1002)}]);
  assert.equal((await db.query('select count(*) n from hashibot_private.owner_review_export_rows')).rows[0].n,2);
  assert.deepEqual(await protectedRows(db),before);
 }finally{await db.close();}
});
