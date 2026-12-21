import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const account='11111111-1111-1111-1111-111111111111',signal='22222222-2222-2222-2222-222222222222';
const migration='supabase/migrations/20261221053100_owner_demo_preflight.sql';
test('preflight is service-only, reports no identifiers, checks recent dispatch and only returns filters to a bound active owner job',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`
   create role service_role;create role anon;create role authenticated;
   create schema auth; create schema hashibot_private;
   create function auth.role() returns text language sql as $$select current_setting('request.jwt.claim.role',true)$$;
   create table connected_execution_accounts(id uuid,customer_id uuid,account_id text,provider text,environment text,
    execution_instance_id uuid,credential_ref text,execution_enabled boolean,runtime_control text,policy_version text,approved boolean);
   create table account_signal_authorization_jobs(execution_account_id uuid,customer_id uuid,signal_id uuid,policy_version text,
    state text,dispatch_state text,updated_at timestamptz);
   create table execution_account_runtime_proof(customer_id uuid,account_id text,execution_instance_id uuid,credential_ref text,
    provider text,environment text,monitor_status text,observed_at timestamptz);
   create table ai_opportunity_plans(id uuid,mode text,status text,plan jsonb);
   create table hashibot_private.strategy_gpt_candidates(opportunity_id uuid,context_decision text,updated_at timestamptz,admission jsonb);
   create function hashibot_private.ai_demo_signal_mirror_scope(a connected_execution_accounts) returns jsonb language sql as
    $$select case when a.approved then '{}'::jsonb end$$;
   create function hashibot_private.ai_demo_signal_plan_allowed(a connected_execution_accounts,o ai_opportunity_plans)
    returns boolean language sql as $$select a.approved$$;
   insert into connected_execution_accounts values
    ('${account}','${signal}','secret-account','binance','testnet','${signal}','private-credential',true,'START','v1',true),
    ('${signal}','${signal}','other','bybit','demo','${account}','other-credential',true,'RESUME','v2',true);
   insert into execution_account_runtime_proof values
    ('${signal}','secret-account','${signal}','private-credential','binance','testnet','healthy',now()-interval '2 seconds');
   insert into account_signal_authorization_jobs values ('${account}','${signal}','${signal}','v1','PENDING',null,now());
   insert into ai_opportunity_plans values ('${signal}','PUBLISH','ACTIVE',
    '{"origin":"STRATEGY_GPT","market":"crypto","symbol":"BTCUSDT","sourceSymbol":"BTCUSDT"}');
   insert into hashibot_private.strategy_gpt_candidates values ('${signal}','APPROVE',now(),
    '{"eligible":true,"preflight":{"schema":"demo-preflight/v1","binance":{"rule":{"environment":"testnet","instrument":{"symbol":"BTCUSDT"}}}}}');
  `);
  await db.exec(await readFile(migration,'utf8'));
  const status=async()=>(await db.query<{v:unknown}>('select owner_demo_preflight_status() as v')).rows[0].v;
  const rule=async(sym='BTCUSDT')=>(await db.query<{v:unknown}>('select owner_demo_preflight_rule($1,$2,$3) as v',[account,signal,sym])).rows[0].v;
  await assert.rejects(status,/SERVICE_ROLE_REQUIRED/);await assert.rejects(()=>rule(),/SERVICE_ROLE_REQUIRED/);
  await db.exec("set request.jwt.claim.role='service_role';set role anon;");
  await assert.rejects(status,/permission denied/);
  await db.exec('reset role;set role authenticated;');await assert.rejects(()=>rule(),/permission denied/);
  await db.exec('reset role;set role service_role;');
  assert.deepEqual(await status(),{bybit:'STALE',binance:'FRESH'});
  assert.deepEqual(await rule(),{environment:'testnet',instrument:{symbol:'BTCUSDT'}});
  assert.equal(await rule('ETHUSDT'),null);
  await db.exec("reset role; update account_signal_authorization_jobs set state='RECORDED',dispatch_state='SENT',updated_at=now();");
  assert.deepEqual(await status(),{bybit:'STALE',binance:'STALE'});
  for(const change of [
   "update ai_opportunity_plans set mode='SHADOW'","update ai_opportunity_plans set status='EXPIRED'",
   "update connected_execution_accounts set approved=false","update connected_execution_accounts set environment='live'",
   "update account_signal_authorization_jobs set policy_version='wrong'","delete from account_signal_authorization_jobs",
   "update hashibot_private.strategy_gpt_candidates set updated_at=now()-interval '61 seconds'"
  ]){
   await db.exec('begin;'+change);assert.equal(await rule(),null,change);await db.exec('rollback');
  }
  await db.exec("update connected_execution_accounts set runtime_control='PAUSE'");
  assert.deepEqual(await status(),{bybit:'INACTIVE',binance:'INACTIVE'});assert.equal(await rule(),null);
 }finally{await db.close();}
});
