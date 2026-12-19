import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const migration=readFileSync('supabase/migrations/20261219175630_demo_rejected_configuration_reservation.sql','utf8');
const preflightMigration=readFileSync('supabase/migrations/20261219184433_demo_bybit_preflight_reservation.sql','utf8');
const quantityMigration=readFileSync('supabase/migrations/20261219180830_demo_pretransport_quantity_rejection.sql','utf8');
const owner='11111111-1111-4111-8111-111111111111',account='22222222-2222-4222-8222-222222222222',signal='33333333-3333-4333-8333-333333333333';

test('only terminal pre-entry demo leverage failures release margin after fresh flat proof',async()=>{
 const db=new PGlite();
 const check=async()=>{
  await db.query('select reconcile_ai_execution_reservations($1,$2)',[owner,account]);
  return (await db.query<{state:string}>('select state from ai_execution_reservations')).rows[0].state;
 };
 try{
  await db.exec(`
   create schema auth;
   create function auth.role() returns text language sql as $$ select 'service_role'::text $$;
   create table ai_execution_reservations(customer_id uuid,execution_account_id uuid,signal_id uuid,decision_id text,execution_plan_id text,state text,updated_at timestamptz);
   create table crypto_account_execution_truth(customer_id uuid,execution_account_id uuid,execution_plan_id text,lifecycle_state text,signal_id uuid);
   create table mt5_account_execution_truth(like crypto_account_execution_truth);
   create table connected_execution_accounts(id uuid,customer_id uuid,account_id text,provider text,environment text,execution_instance_id text,credential_ref text,account_mode text,launch_archived_at timestamptz,enabled boolean,monitor_enabled boolean,policy_version text,provider_account_identity text);
   create table hashibot_profiles(id uuid,role text);
   create table account_signal_authorization_jobs(execution_account_id uuid,customer_id uuid,signal_id uuid,decision_id text,state text,dispatch_state text,dispatch_claimed_at timestamptz,dispatch_receipt jsonb,updated_at timestamptz);
   create table execution_account_policy_decisions(id text,execution_account_id uuid,customer_id uuid,signal_id uuid,policy_version text,decision text,decision_evidence jsonb);
   create table execution_account_runtime_proof(customer_id uuid,account_id text,provider text,environment text,execution_instance_id text,credential_ref text,monitor_status text,observed_at timestamptz,account_state jsonb);
   create table certified_runtime_artifacts(account_id text,execution_plan jsonb,execution_attempt jsonb);
   create table certified_runtime_events(account_id text,execution_plan_id text,event_type text,sequence int,payload jsonb,normalized_status text);
   create table execution_orders(customer_id uuid,account_id text,execution_provider text,environment text,raw_exchange_response jsonb,signal_id uuid);
   insert into ai_execution_reservations values ('${owner}','${account}','${signal}','d','plan','RESERVED',now()-interval '10 minutes');
   insert into connected_execution_accounts values ('${account}','${owner}','venue','bybit','demo','instance','ref','PERSONAL',null,true,true,'v','native');
   insert into hashibot_profiles values ('${owner}','admin');
   insert into account_signal_authorization_jobs values ('${account}','${owner}','${signal}','d','RECORDED','FAILED',now()-interval '10 minutes','{"canonical_state":"REJECTED","success":false,"execution_plan_id":"plan"}',now()-interval '9 minutes');
   insert into execution_account_policy_decisions values ('d','${account}','${owner}','${signal}','v','ALLOW','{"aiAdmission":{"demoSignalSampling":{"schema":"ai-demo-signal-mirror/v1","mode":"SAMPLE_ALL_PUBLISHED","provider":"BYBIT","environment":"DEMO","accountId":"${account}","customerId":"${owner}","approvedBy":"${owner}","providerAccountIdentity":"native"}}}');
   insert into execution_account_runtime_proof values ('${owner}','venue','bybit','demo','instance','ref','healthy',now(),'{"flat_verified":true,"native_reads":{"positions":true,"orders":true},"bybit_snapshot":{"positions":[],"orders":[]}}');
   insert into certified_runtime_artifacts values ('${account}','{"execution_plan_id":"plan","risk_decision":{"decision_id":"d"},"ai_management":{"opportunityId":"${signal}"}}',jsonb_build_object('execution_plan_id','plan','lease_expires_at',now()-interval '8 minutes'));
   insert into certified_runtime_events values ('${account}','plan','CONFIGURATION_REQUESTED',1,'{"normalized_status":"SET_LEVERAGE"}'),('${account}','plan','PLAN_REJECTED',3,'{"error":{"message":"BYBIT_LEVERAGE_NOT_CONFIRMED"}}');
  `);
  await db.exec(migration);
  await db.exec(quantityMigration);
  await db.exec(quantityMigration);
  await db.exec(preflightMigration);
  await db.exec(preflightMigration);
  for(const change of [
   "update hashibot_profiles set role='customer'",
   "update connected_execution_accounts set environment='live'",
   "update execution_account_policy_decisions set decision_evidence='{}'",
   "update execution_account_runtime_proof set observed_at=now()-interval '5 minutes'",
   "update execution_account_runtime_proof set credential_ref='other'",
   "update execution_account_runtime_proof set account_state=jsonb_set(account_state,'{bybit_snapshot,orders}','[{}]')",
   "update execution_account_runtime_proof set account_state=jsonb_set(account_state,'{bybit_snapshot,positions}','[{}]')",
   "update account_signal_authorization_jobs set dispatch_receipt=dispatch_receipt||jsonb_build_object('entry_timing','present')",
   "update certified_runtime_artifacts set execution_attempt=jsonb_build_object('execution_plan_id','plan','lease_expires_at',now()+interval '1 minute')",
   "delete from certified_runtime_events where event_type='PLAN_REJECTED'",
   `insert into certified_runtime_events values ('${account}','plan','ENTRY_REQUESTED',2,'{}')`,
   `insert into crypto_account_execution_truth values ('${owner}','${account}','plan','ENTRY_SUBMITTED','${signal}')`,
   `insert into execution_orders values ('${owner}','venue','bybit','demo','{"certified_execution_plan_id":"plan"}',null)`,
  ]){
   await db.exec('begin;'+change);
   assert.equal(await check(),'RESERVED',change);
   await db.exec('rollback');
  }
  await db.exec("begin;update account_signal_authorization_jobs set dispatch_state='UNKNOWN'");
  assert.equal(await check(),'UNCERTAIN');
  await db.exec('rollback');
  await db.exec(`begin;
    update certified_runtime_events set event_type='ENTRY_SUBMISSION_REQUESTED' where sequence=1;
    update certified_runtime_events set event_type='ENTRY_REJECTED',normalized_status='rejected',
      payload='{"error":{"message":"SOME_OTHER_REJECTION"}}' where sequence=3;`);
  assert.equal(await check(),'RESERVED');
  for(const message of ['AI_CURRENT_NATIVE_SIZE_OR_LIQUIDITY_REQUIRED','AI_DEMO_NATIVE_GRID_CHANGED',
   'AI_DEMO_NATIVE_ORDER_SIZE_INVALID','AI_DEMO_NATIVE_BOOK_DEPTH_INSUFFICIENT']){
   await db.exec('savepoint preflight');
   await db.query("update certified_runtime_events set payload=jsonb_build_object('error',jsonb_build_object('message',$1::text)) where sequence=3",[message]);
   await db.exec("savepoint flat_check; update execution_account_runtime_proof set account_state='{}'");
   assert.equal(await check(),'RESERVED');await db.exec('rollback to flat_check');
   assert.equal(await check(),'RELEASED');await db.exec('rollback to preflight');
  }
  await db.exec(`update certified_runtime_events set payload='{"error":{"message":"phase_f_truth_binding_failed:PHASE_D_QUANTITY_LINEAGE_MISMATCH"}}' where sequence=3`);
  for(const unsafe of [
   "update certified_runtime_events set payload=payload||jsonb_build_object('provider_order_id','native') where sequence=3",
   "update account_signal_authorization_jobs set dispatch_receipt=dispatch_receipt||jsonb_build_object('entry_timing','present')",
   `insert into certified_runtime_events values ('${account}','plan','ENTRY_ACKNOWLEDGED',2,'{}')`,
   `insert into execution_orders values ('${owner}','venue','bybit','demo','{"ai_management":{"opportunityId":"${signal}"}}',null)`
  ]){
   await db.exec('savepoint before_change;'+unsafe);
   assert.equal(await check(),'RESERVED',unsafe);
   await db.exec('rollback to before_change');
  }
  assert.equal(await check(),'RELEASED');
  await db.exec('rollback');
  assert.equal(await check(),'RELEASED');
  assert.equal(await check(),'RELEASED');
 }finally{await db.close()}
});
