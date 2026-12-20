import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const migration=readFileSync('supabase/migrations/20261219175630_demo_rejected_configuration_reservation.sql','utf8');
const preflightMigration=readFileSync('supabase/migrations/20261219184433_demo_bybit_preflight_reservation.sql','utf8');
const quantityMigration=readFileSync('supabase/migrations/20261219180830_demo_pretransport_quantity_rejection.sql','utf8');
const owner='11111111-1111-4111-8111-111111111111',account='22222222-2222-4222-8222-222222222222',signal='33333333-3333-4333-8333-333333333333';

test('only proven terminal demo rejections release reservations after fresh flat proof',async()=>{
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
  await db.exec(`
   create schema hashibot_private;
   create function hashibot_private.ai_demo_signal_mirror_scope(a connected_execution_accounts)
    returns jsonb language sql as $$select jsonb_build_object('schema','ai-demo-signal-mirror/v1',
     'mode','SAMPLE_ALL_PUBLISHED','provider',upper(a.provider),'environment',upper(a.environment),
     'accountId',a.id,'customerId',a.customer_id,'approvedBy',a.customer_id,'providerAccountIdentity',a.provider_account_identity)$$;
   create table ai_opportunity_plans(id uuid,mode text,plan jsonb,plan_hash text);
   insert into ai_opportunity_plans values ('${signal}','PUBLISH','{"market":"crypto"}','hash');
   alter table account_signal_authorization_jobs add column last_error text;
  `);
  const rangeMigration=readFileSync('supabase/migrations/20261220022600_demo_unclaimed_range_reservation.sql','utf8');
  await db.exec(rangeMigration);
  await db.exec(rangeMigration);
  // Reproduce the production invoker permissions instead of relying on
  // the fixture owner's ability to call private helpers.
  await db.exec(`
   create role anon;create role authenticated;create role service_role;
   grant usage on schema auth,hashibot_private to service_role;
   grant select on all tables in schema public to service_role;
   grant update on ai_execution_reservations to service_role;
   revoke all on function hashibot_private.ai_demo_signal_mirror_scope(connected_execution_accounts) from public,service_role;
   set role service_role;
  `);
  await assert.rejects(check(),/permission denied for function ai_demo_signal_mirror_scope/);
  await db.exec('reset role');
  const scopeRepair=readFileSync('supabase/migrations/20261220025300_owner_demo_reservation_scope.sql','utf8');
  await db.exec(scopeRepair);
  await db.exec(scopeRepair);
  const capacityMigration=readFileSync('supabase/migrations/20261220220000_owner_demo_capacity_rejections.sql','utf8');
  await db.exec(capacityMigration);
  await db.exec(capacityMigration);
  const roleCheck=async()=>{
   await db.exec('set role service_role');
   try{return await check();}finally{await db.exec('reset role');}
  };
  const allowed=await db.query(`select
   has_function_privilege('authenticated','hashibot_private.owner_demo_grant_matches(uuid,uuid,text)','execute') app,
   has_function_privilege('anon','hashibot_private.owner_demo_grant_matches(uuid,uuid,text)','execute') guest,
   has_function_privilege('service_role','hashibot_private.ai_demo_signal_mirror_scope(connected_execution_accounts)','execute') raw,
   (select prosecdef from pg_proc where proname='reconcile_ai_execution_reservations') privileged`);
  assert.deepEqual(allowed.rows,[{app:false,guest:false,raw:false,privileged:false}]);
  await db.exec(`begin;
   delete from certified_runtime_events;
   update certified_runtime_artifacts set execution_attempt=null,
    execution_plan=execution_plan||'{"status":"PLANNED","provider":"BYBIT","routing":{"account_id":"${account}","environment":"DEMO"},"ai_management":{"opportunityId":"${signal}","planHash":"hash"}}';
   update account_signal_authorization_jobs set last_error='AI_STRATEGY_GPT_ENTRY_RANGE_INVALID',
    dispatch_receipt='{"reason":"AI_STRATEGY_GPT_ENTRY_RANGE_INVALID","success":false,"canonical_state":null,"execution_plan_id":"plan"}';
  `);
  const remainsReserved=async(change:string)=>{
   await db.exec('savepoint rejected;'+change);
   assert.equal(await roleCheck(),'RESERVED',change);
   await db.exec('rollback to rejected');
  };
  for(const change of [
   "update hashibot_profiles set role='customer'",
   "update connected_execution_accounts set environment='live'",
   "update execution_account_policy_decisions set decision_evidence='{}'",
   "update execution_account_runtime_proof set observed_at=now()-interval '3 minutes'",
   "update execution_account_runtime_proof set credential_ref='other'",
   "update execution_account_runtime_proof set account_state=jsonb_set(account_state,'{bybit_snapshot,positions}','[{}]')",
   "update execution_account_runtime_proof set account_state=jsonb_set(account_state,'{bybit_snapshot,orders}','[{}]')",
   "update account_signal_authorization_jobs set updated_at=now()-interval '1 minute'",
   "update account_signal_authorization_jobs set last_error='OTHER'",
   "update account_signal_authorization_jobs set dispatch_receipt=dispatch_receipt||jsonb_build_object('entry_timing',null)",
   "update certified_runtime_artifacts set execution_attempt='{}'",
   "update certified_runtime_artifacts set execution_plan=jsonb_set(execution_plan,'{ai_management,planHash}','\"other\"')",
   "insert into certified_runtime_artifacts select * from certified_runtime_artifacts",
   `insert into certified_runtime_events values ('${account}','plan','CLAIM_ACQUIRED',1,'{}','claimed')`,
   `insert into execution_orders values ('${owner}','venue','bybit','demo','{"certified_execution_plan_id":"plan"}',null)`,
   `insert into crypto_account_execution_truth values ('${owner}','${account}','plan','ENTRY_SUBMITTED','${signal}')`,
  ])await remainsReserved(change);
  await db.exec('savepoint bybit');
  assert.equal(await roleCheck(),'RELEASED');
  await db.exec('rollback to bybit');
  await db.exec(`
   update connected_execution_accounts set provider='binance',environment='testnet';
   update execution_account_runtime_proof set provider='binance',environment='testnet',
    account_state='{"flat_verified":true,"native_reads":{"positions":true,"orders":true},"open_positions_count":0,"open_binance_orders":[],"open_binance_positions":[]}';
   update execution_account_policy_decisions set decision_evidence=jsonb_build_object(
    'aiAdmission',jsonb_build_object('demoSignalSampling',hashibot_private.ai_demo_signal_mirror_scope(a))) from connected_execution_accounts a;
   update certified_runtime_artifacts set execution_plan=execution_plan||
    '{"provider":"BINANCE","routing":{"account_id":"${account}","environment":"TESTNET"}}';
  `);
  await remainsReserved("update execution_account_runtime_proof set account_state=jsonb_set(account_state,'{open_binance_orders}','[{}]')");
  await remainsReserved("update execution_account_runtime_proof set account_state=account_state-'open_binance_positions'");
  assert.equal(await roleCheck(),'RELEASED');
  await db.exec('rollback');
  for(const [venue,env,initial,reason] of [
   ['bybit','demo','UNCERTAIN','AI_NATIVE_CAPACITY_REVALIDATION_REQUIRED'],
   ['binance','testnet','RESERVED','AI_PHYSICAL_POSITION_CAPACITY_REACHED'],
  ]){
   await db.exec(`begin;
    update ai_execution_reservations set state='${initial}';
    update connected_execution_accounts set provider='${venue}',environment='${env}';
    update execution_account_runtime_proof set provider='${venue}',environment='${env}',observed_at=now(),
     account_state=case when '${venue}'='binance' then
       '{"flat_verified":true,"native_reads":{"positions":true,"orders":true},"open_positions_count":0,"open_binance_orders":[],"open_binance_positions":[]}'::jsonb
       else account_state end;
    update execution_account_policy_decisions set decision_evidence=jsonb_build_object(
     'aiAdmission',jsonb_build_object('demoSignalSampling',hashibot_private.ai_demo_signal_mirror_scope(a))) from connected_execution_accounts a;
    update certified_runtime_artifacts set execution_plan=execution_plan||
     '{"status":"PLANNED","provider":"${venue.toUpperCase()}","routing":{"account_id":"${account}","environment":"${env.toUpperCase()}"},"ai_management":{"opportunityId":"${signal}","planHash":"hash"}}';
    update account_signal_authorization_jobs set last_error='FAILED',dispatch_receipt=dispatch_receipt||'{"reason":null}';
    delete from certified_runtime_events;
    insert into certified_runtime_events values
     ('${account}','plan','PLAN_ACCEPTED',1,'{}','planned'),
     ('${account}','plan','CLAIM_ACQUIRED',2,'{}','claimed'),
     ('${account}','plan','CONFIGURATION_REQUESTED',3,'{}','submitted'),
     ('${account}','plan','CONFIGURATION_ACKNOWLEDGED',4,'{"provider_order_id":"margin"}','acknowledged'),
     ('${account}','plan','CONFIGURATION_REQUESTED',5,'{}','submitted'),
     ('${account}','plan','CONFIGURATION_ACKNOWLEDGED',6,'{"provider_order_id":"leverage"}','acknowledged'),
     ('${account}','plan','ENTRY_SUBMISSION_REQUESTED',7,'{}','submitted'),
     ('${account}','plan','ENTRY_REJECTED',8,'{"error":{"message":"${reason}"}}','rejected');
   `);
   for(const change of [
    "update connected_execution_accounts set environment='live'",
    "update execution_account_policy_decisions set decision_evidence='{}'",
    "update execution_account_runtime_proof set observed_at=now()-interval '3 minutes'",
    `update execution_account_runtime_proof set account_state=account_state||'{"flat_verified":false}'`,
    "update execution_account_runtime_proof set credential_ref='other'",
    `update account_signal_authorization_jobs set dispatch_receipt=dispatch_receipt||'{"entry_timing":null}'`,
    "update account_signal_authorization_jobs set updated_at=now()",
    "update certified_runtime_artifacts set execution_attempt=jsonb_build_object('execution_plan_id','plan','lease_expires_at',now()+interval '1 minute')",
    "update certified_runtime_artifacts set execution_attempt=jsonb_build_object('execution_plan_id','plan','lease_expires_at','invalid')",
    "update certified_runtime_artifacts set execution_attempt=jsonb_build_object('execution_plan_id','plan','lease_expires_at','-infinity')",
    "update certified_runtime_events set payload='{}' where sequence=8",
    `update certified_runtime_events set payload=payload||'{"provider_order_id":"order"}' where sequence=8`,
    "delete from certified_runtime_events where sequence=7",
    `insert into certified_runtime_events values ('${account}','plan','ENTRY_ACKNOWLEDGED',9,'{}','acknowledged')`,
    `insert into crypto_account_execution_truth values ('${owner}','${account}','plan','ENTRY_SUBMITTED','${signal}')`,
    `insert into execution_orders values ('${owner}','venue','${venue}','${env}','{"certified_execution_plan_id":"plan"}',null)`,
   ]){
    await db.exec('savepoint unsafe_capacity;'+change);
    assert.equal(await roleCheck(),initial,change);
    await db.exec('rollback to unsafe_capacity');
   }
   await db.exec("savepoint unknown; update account_signal_authorization_jobs set dispatch_state='UNKNOWN'");
   assert.equal(await roleCheck(),'UNCERTAIN');
   await db.exec('rollback to unknown');
   assert.equal(await roleCheck(),'RELEASED');
   assert.equal(await roleCheck(),'RELEASED');
   await db.exec('rollback');
  }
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
