import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';

test('Cell 47 migrations latch Funded harvest and cooldown across observations',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`
   create role service_role; create role anon; create role authenticated;
   create schema auth;
   create table auth.users(id uuid primary key);
   create function auth.role() returns text language sql as $$select 'service_role'::text$$;
   create table profiles(id uuid primary key,role text);
   create table connected_execution_accounts(id uuid primary key,customer_id uuid,provider text,environment text,provider_account_identity text,
     account_id text,execution_instance_id uuid,credential_ref text,enabled boolean,execution_enabled boolean,runtime_control text,
     phase_h_certification_status text,account_mode text,policy_profile_id text,policy_version text,policy_overrides jsonb,updated_at timestamptz);
   create table mt5_accounts(id uuid,user_id uuid);
   create table mt5_account_snapshots(id bigint,account_id uuid,captured_at timestamptz,positions jsonb,orders jsonb,owner_id uuid,bridge_id text,terminal_authenticated boolean,read_status jsonb);
   create table mt5_commands(id uuid unique,account_id uuid,status text,expires_at timestamptz);
   create table mt5_account_execution_truth(id uuid,command_id uuid,execution_account_id uuid,lifecycle_state text);
   create table crypto_account_execution_truth(execution_account_id uuid,lifecycle_state text);
   create table execution_account_runtime_proof(customer_id uuid,provider text,account_id text,execution_instance_id uuid,credential_ref text,
      monitor_status text,observed_at timestamptz,account_state jsonb);
   create table phase_h_audit_events(customer_id uuid,execution_account_id uuid,actor_id uuid,event_type text,safe_metadata jsonb);
   create table telegram_links(user_id uuid,telegram_user_id bigint,status text);
   create table signals(id uuid,expires_at timestamptz,status text,market_type text,mode_slug text,source text,signal_identity text);
   create table conditional_execution_links(signal_id uuid,state text);
   create table account_signal_authorization_jobs(customer_id uuid,execution_account_id uuid,signal_id uuid,policy_version text,state text,last_error text,
     updated_at timestamptz,unique(execution_account_id,signal_id,policy_version));
   create table account_observed_risk_tracking(execution_account_id uuid,customer_id uuid,currency text,last_observed_at timestamptz,
     tracking_day date,continuity_state text,daily_starting_balance numeric,last_equity numeric,last_balance numeric);
   create table account_closed_provider_outcomes(execution_account_id uuid,customer_id uuid,currency text,closed_at timestamptz,net_pnl numeric,id uuid,execution_truth_id uuid);
   create table prop_profit_cycles(id uuid primary key default gen_random_uuid(),execution_account_id uuid,customer_id uuid,cycle_number int,
     baseline_balance numeric,target_pct numeric,state text,profit_behavior text,payout_wait_days int,last_observed_at timestamptz,
     triggered_at timestamptz,closed_balance numeric,first_trade_at timestamptz);
   create table prop_daily_sessions(account_id uuid not null,session_date date,opening_balance_usd numeric,realized_pnl_usd numeric,
     unrealized_pnl_usd numeric,session_locked boolean,lock_reason text,updated_at timestamptz);
   create table customer_system_certification_runs(id uuid primary key);
   create table account_live_permissions(execution_account_id uuid,customer_id uuid,revoked_at timestamptz,expires_at timestamptz,
     maximum_equity numeric,maximum_risk_pct numeric,certification_run_id uuid,demo_account_id uuid);
   create function execution_environment_permitted(uuid) returns boolean language sql as $$select true$$;
  `);
  for(const name of ['20261208120000_cell47_crypto_prop.sql','20261208130000_cell47_execution_authority.sql'])
   await db.exec(readFileSync(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8'));
  const owner='ba732abc-1051-4f14-ba5a-d8d922a9e050',account='7314baae-4303-4601-b06d-b4c78096ab1c',revision='cc6bd9db-627e-4bd4-b4b2-171f634c5033';
  const rules={account_stage:'FUNDED',profile_revision:revision,bundle:'CELL47_CRYPTO_PROP',initial_balance:25000,
    approved_at:'2025-01-01T00:00:00Z',funded_throttle:{trigger_dd:-.036,recover_dd:-.016},payout_harvest:{mid_month:.04,month_end_min:.02}};
  await db.query(`insert into connected_execution_accounts(id,customer_id,provider,account_id,execution_instance_id,credential_ref,policy_overrides)
     values($1,$2,'bybit','test-account',$1,'credential',jsonb_build_object('approved_prop_rules',$3::jsonb))`,[account,owner,JSON.stringify(rules)]);
  await db.query(`insert into account_observed_risk_tracking values($1,$2,'USD',now(),(now() at time zone 'UTC')::date,'OBSERVED',25000,24000,24500)`,[account,owner]);
  await db.query(`insert into execution_account_runtime_proof
    select customer_id,'bybit','test-account',execution_account_id,'credential','healthy',last_observed_at,'{"positions":[],"open_orders":[]}'
    from account_observed_risk_tracking`);
  await db.query(`insert into account_closed_provider_outcomes
    select $1::uuid,$2::uuid,'USD',now()-(n||' hours')::interval,-10,gen_random_uuid(),gen_random_uuid() from generate_series(1,3) n`,[account,owner]);
  const observe=async()=>(await db.query('select observe_cell47_funded($1,$2) as result',[account,revision])).rows[0].result;
  const first=await observe();
  assert.equal(first.funded_reduced,true);
  assert.ok(Date.parse(first.cooldown_until)>Date.now()+46*3600000);
  await db.exec('update account_observed_risk_tracking set last_balance=26000,last_equity=26000');
  const harvest=await observe();
  assert.equal(harvest.id,first.id);
  assert.equal(harvest.state,'PAYOUT_WAIT');
  assert.equal(harvest.harvest_amount,1000);
  assert.equal(harvest.equity_high_water,26000);
  assert.equal((await observe()).harvest_amount,1000);
  assert.equal((await db.query('select count(*) from prop_daily_sessions')).rows[0].count,1);
 }finally{await db.close();}
});
