import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const values={SIGNAL_FOREX_PROVIDER:'oanda',OANDA_SIGNAL_ENVIRONMENT:'practice',OANDA_SIGNAL_FEED_ID:'owner-analysis',
 OANDA_SIGNAL_ACCOUNT_ID:'101-001-1234567-001',OANDA_SIGNAL_TOKEN:'synthetic_oanda_token_for_offline_tests'};
const identity={provider:'oanda',environment:'practice',feed_identity:'oanda:practice:owner-analysis',
 available_symbols:['XAUUSD','EURUSD','GBPUSD','USDJPY','AUDUSD','USDCAD'],missing_symbols:[]};
async function fixture(){
 const db=new PGlite();
 await db.exec(`
 create role anon;create role authenticated;create role service_role;
 create schema auth;create schema hashibot_private;create schema vault;create schema cron;
 create function auth.role() returns text language sql as $$select coalesce(nullif(current_setting('request.jwt.claim.role',true),''),'service_role')$$;
 create table auth.users(id uuid primary key,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz);
 create table public.hashibot_profiles(id uuid primary key,role text);
 create table public.profiles(id uuid primary key,role text,customer_data text);
 create table vault.secrets(id uuid primary key default gen_random_uuid(),name text,secret text);
 create view vault.decrypted_secrets as select id,name,secret as decrypted_secret from vault.secrets;
 create function vault.create_secret(p_secret text,p_name text,p_description text) returns uuid language plpgsql as $$declare ref uuid;begin insert into vault.secrets(secret,name) values(p_secret,p_name) returning id into ref;return ref;end$$;
 create function vault.update_secret(p_id uuid,p_secret text) returns void language sql as $$update vault.secrets set secret=p_secret where id=p_id$$;
 create table public.ai_generation_budget_policy(id integer primary key,enabled boolean,updated_by uuid,updated_at timestamptz);
 create table public.telegram_audience_configuration(audience text primary key,chat_id text,enabled boolean,bot_permission_verified_at timestamptz,updated_at timestamptz);
 create table public.phase_o_destinations(id uuid primary key default gen_random_uuid(),platform text,enabled boolean,permission_verified_at timestamptz,configuration_state text);
 create table public.telegram_hub_audit(id uuid default gen_random_uuid(),actor_id uuid,action text,audience text,details jsonb);
 create table public.scanner_config(id int primary key,is_enabled boolean,scan_forex_enabled boolean,signal_enable_forex boolean);
 create table public.scanner_resource_lease(id boolean primary key,token uuid,expires_at timestamptz);
 create table public.ai_opportunity_runs(id uuid primary key default gen_random_uuid(),status text,input jsonb,expires_at timestamptz);
 create table public.ai_opportunity_plans(id uuid primary key default gen_random_uuid(),status text,plan jsonb);
 create table public.conditional_signal_setups(id uuid primary key default gen_random_uuid(),market text,status text);
 create table public.vip_engine_state(id int primary key,state jsonb);
 create table public.vip_engine_shadow_state(id int primary key,state jsonb);
 create table public.vip_native_signal_state(mode text primary key,state jsonb);
 create table hashibot_private.signal_runtime_settings(id boolean primary key,lane text,markets text[]);
 create table cron.job(jobid bigint primary key,active boolean);
 insert into scanner_config values(1,false,false,false);
 insert into hashibot_private.signal_runtime_settings values(true,'OFF',array['crypto']);
 insert into vip_engine_state values(1,'{}');insert into vip_engine_shadow_state values(1,'{}');
 insert into vip_native_signal_state values('PUBLISH','{}'),('SHADOW','{}');
 insert into cron.job values(1,false);
 insert into ai_generation_budget_policy values(1,false,null,now());
 `);
 for(const name of ['20261216132936_signal_secure_connections.sql','20261217004921_signal_forex_owner_settings.sql'])await db.exec(await readFile('supabase/migrations/'+name,'utf8'));
 const actor=crypto.randomUUID(),other=crypto.randomUUID();
 await db.query('insert into auth.users values($1,now(),null,null),($2,now(),null,null)',[actor,other]);
 await db.query("insert into hashibot_profiles values($1,'admin'),($2,'customer')",[actor,other]);
 await db.query("insert into profiles values($1,'admin','Beirut unchanged')",[other]);
 const save=(revision,input=values,who=actor)=>db.query('select save_hashibot_signal_forex_connection($1,$2,$3) as result',[who,revision,JSON.stringify(input)]);
 const verify=(revision,input=identity,verified=true,error=null)=>db.query('select record_hashibot_signal_forex_verification($1,$2,$3,$4,$5) as result',[actor,revision,verified,JSON.stringify(input),error]);
 const load=async()=>(await db.query('select load_hashibot_signal_forex_connection() as result')).rows[0].result;
 return {db,actor,other,save,verify,load};
}

test('actual Forex SQL enforces confirmed admin, service-only Vault access, CAS and no activation',async()=>{
 const {db,actor,other,save,verify,load}=await fixture();try{
  assert.equal(await load(),null);
  await assert.rejects(save(0,values,other),/CONFIRMED_HASHIBOT_ADMIN_REQUIRED/);
  await db.query('update auth.users set email_confirmed_at=null where id=$1',[actor]);
  await assert.rejects(save(0),/CONFIRMED_HASHIBOT_ADMIN_REQUIRED/);
  await db.query("update auth.users set email_confirmed_at=now(),banned_until=now()+interval '1 day' where id=$1",[actor]);
  await assert.rejects(save(0),/CONFIRMED_HASHIBOT_ADMIN_REQUIRED/);
  await db.query('update auth.users set banned_until=null where id=$1',[actor]);
  const saved=(await save(0)).rows[0].result;assert.equal(saved.revision,1);assert.equal(saved.state,'SAVED');
  assert.equal((await load()).verified_revision,null);
  await assert.rejects(save(0),/CHANGED_RELOAD_REQUIRED/);
  await assert.rejects(save(1,{UNKNOWN_SECRET:'forbidden'}),/FIELDS_INVALID/);
  await assert.rejects(save(1,{OANDA_SIGNAL_ACCOUNT_ID:'../../trades'}),/FIELDS_INVALID/);
  assert.equal((await save(1,{OANDA_SIGNAL_TOKEN:'',OANDA_SIGNAL_ACCOUNT_ID:''})).rows[0].result.state,'UNCHANGED');
  assert.equal((await load()).values.OANDA_SIGNAL_TOKEN,values.OANDA_SIGNAL_TOKEN);
  assert.equal((await verify(1)).rows[0].result.state,'VERIFIED');
  assert.equal((await load()).verified_revision,1);
  await assert.rejects(verify(0),/CHANGED_RELOAD_REQUIRED/);
  await assert.rejects(verify(1,{...identity,account:values.OANDA_SIGNAL_ACCOUNT_ID}),/VERIFICATION_INVALID/);
  await assert.rejects(verify(1,{...identity,available_symbols:[]}),/VERIFICATION_INVALID/);
  await assert.rejects(verify(1,{...identity,missing_symbols:null}),/VERIFICATION_INVALID/);
  const parallel=await Promise.allSettled([save(1,{OANDA_SIGNAL_TOKEN:'replacement_token_one_offline_only'}),save(1,{OANDA_SIGNAL_TOKEN:'replacement_token_two_offline_only'})]);
  assert.equal(parallel.filter(r=>r.status==='fulfilled').length,1);assert.equal(parallel.filter(r=>r.status==='rejected').length,1);
  const current=await load();assert.equal(current.revision,2);assert.equal(current.verified_revision,null);assert.equal(current.verified_at,null);
  assert.equal((await db.query('select count(*)::int as n from vault.secrets')).rows[0].n,1);
  const state=(await db.query('select to_jsonb(c) as row from hashibot_private.signal_forex_connection c')).rows[0].row;
  const audit=(await db.query('select jsonb_agg(details) as rows from telegram_hub_audit')).rows[0].rows;
  assert.doesNotMatch(JSON.stringify([saved,state,audit]),/synthetic_oanda_token|replacement_token|101-001-1234567/);
  assert.deepEqual((await db.query('select * from scanner_config')).rows,[{id:1,is_enabled:false,scan_forex_enabled:false,signal_enable_forex:false}]);
  assert.equal((await db.query('select active from cron.job')).rows[0].active,false);
  assert.equal((await db.query('select enabled from ai_generation_budget_policy')).rows[0].enabled,false);
  assert.equal((await db.query('select customer_data from profiles')).rows[0].customer_data,'Beirut unchanged');
  for(const role of ['anon','authenticated']){
   const grants=(await db.query("select has_function_privilege($1,'public.load_hashibot_signal_forex_connection()','execute') as read,has_function_privilege($1,'public.save_hashibot_signal_forex_connection(uuid,integer,jsonb)','execute') as write,has_function_privilege($1,'public.record_hashibot_signal_forex_verification(uuid,integer,boolean,jsonb,text)','execute') as verify,has_table_privilege($1,'hashibot_private.signal_forex_connection','select') as direct",[role])).rows[0];
   assert.deepEqual(grants,{read:false,write:false,verify:false,direct:false});
  }
  await db.exec("set request.jwt.claim.role='authenticated'");
  await assert.rejects(load(),/SERVICE_ROLE_REQUIRED/);await assert.rejects(save(2),/CONFIRMED_HASHIBOT_ADMIN_REQUIRED/);
 }finally{await db.close();}
});

test('source replacement cannot race an active scanner, generation, or open Forex lifecycle',async()=>{
 const {db,save,verify}=await fixture();try{
  await save(0);await verify(1);
  const replacement={OANDA_SIGNAL_FEED_ID:'replacement'};
  await db.exec("update scanner_config set is_enabled=true,scan_forex_enabled=true,signal_enable_forex=true;update hashibot_private.signal_runtime_settings set lane='PUBLISH',markets=array['forex']");
  await assert.rejects(save(1,replacement),/PAUSE_SCANNING_FIRST/);
  await db.exec("update scanner_config set is_enabled=false;insert into scanner_resource_lease values(true,gen_random_uuid(),now()+interval '1 minute')");
  await assert.rejects(save(1,replacement),/SCANNER_RUN_IN_PROGRESS/);await db.exec('delete from scanner_resource_lease');
  await db.exec("insert into ai_opportunity_runs(status,input,expires_at) values('PENDING','{\"observations\":[{\"channel\":\"vip_forex_gold\"}]}',now()+interval '1 minute')");
  await assert.rejects(save(1,replacement),/SOURCE_RUN_IN_PROGRESS/);await db.exec('delete from ai_opportunity_runs');
  for(const table of ['ai_opportunity_plans','conditional_signal_setups']){
   await db.exec(table==='ai_opportunity_plans'?"insert into ai_opportunity_plans(status,plan) values('ACTIVE','{\"market\":\"forex\"}')":"insert into conditional_signal_setups(market,status) values('forex','ARMED')");
   await assert.rejects(save(1,replacement),/OPEN_SIGNALS_MUST_FINISH/);await db.exec('delete from '+table);
  }
  for(const table of ['vip_engine_state','vip_engine_shadow_state','vip_native_signal_state']){
   await db.exec(`update ${table} set state='{"active":{"one":{"symbol":"XAUUSD"}}}'`);
   await assert.rejects(save(1,replacement),/OPEN_SIGNALS_MUST_FINISH/);await db.exec(`update ${table} set state='{}'`);
  }
  await db.exec("update vip_engine_state set state='{\"active\":[{\"symbol\":\"XAUUSD\"}]}'");
  await assert.rejects(save(1,replacement),/STATE_INSPECTION_REQUIRED/);
  await db.exec("update vip_engine_state set state='{\"active\":{\"one\":{\"symbol\":\"BTCUSDT\"}}}'");
  assert.equal((await save(1,replacement)).rows[0].result.revision,2);
 }finally{await db.close();}
});

test('expired OANDA token rotates with open plans only on the identical source, paused discovery and no in-flight pass',async()=>{
 const {db,save,verify,load}=await fixture();try{
  await save(0);await verify(1);
  await db.exec(`
   insert into ai_opportunity_plans(status,plan) values('ACTIVE','{"market":"forex"}');
   insert into conditional_signal_setups(market,status) values('forex','ACTIVE');
   update vip_engine_state set state='{"active":{"one":{"symbol":"XAUUSD"}}}';
   update vip_engine_shadow_state set state='{"pending":{"one":{"symbol":"EURUSD"}}}';
   update vip_native_signal_state set state='{"positions":{"one":{"symbol":"GBPUSD"}}}';
  `);
  const rotation={OANDA_SIGNAL_TOKEN:'replacement_token_same_source_offline'};
  await db.exec("update scanner_config set is_enabled=true,scan_forex_enabled=true,signal_enable_forex=true;update hashibot_private.signal_runtime_settings set lane='PUBLISH',markets=array['forex']");
  await assert.rejects(save(1,rotation),/PAUSE_SCANNING_FIRST/);
  await db.exec("update scanner_config set is_enabled=false;insert into scanner_resource_lease values(true,gen_random_uuid(),now()+interval '1 minute')");
  await assert.rejects(save(1,rotation),/SCANNER_RUN_IN_PROGRESS/);await db.exec('delete from scanner_resource_lease');
  await db.exec("insert into ai_opportunity_runs(status,input,expires_at) values('PENDING','{\"observations\":[{\"channel\":\"vip_forex_gold\"}]}',now()+interval '1 minute')");
  await assert.rejects(save(1,rotation),/SOURCE_RUN_IN_PROGRESS/);await db.exec('delete from ai_opportunity_runs');
  for(const changed of [
   {OANDA_SIGNAL_ACCOUNT_ID:'101-001-7654321-001'}, {OANDA_SIGNAL_FEED_ID:'another-source'},
   {OANDA_SIGNAL_ENVIRONMENT:'live'}, {SIGNAL_FOREX_PROVIDER:'mt5',MT5_MARKET_DATA_FEED_ID:'another-owner'},
  ])await assert.rejects(save(1,{...rotation,...changed}),/OPEN_SIGNALS_MUST_FINISH/);
  await assert.rejects(save(1,{...rotation,token_only_rotation:true}),/FIELDS_INVALID/);
  const result=(await save(1,rotation)).rows[0].result;assert.equal(result.state,'SAVED');assert.equal(result.revision,2);
  const pending=await load();assert.equal(pending.verified_revision,null);assert.equal(pending.verified_at,null);
  assert.deepEqual(pending.identity,{});assert.deepEqual(pending.values,{...values,...rotation});
  assert.equal((await db.query("select status from ai_opportunity_plans")).rows[0].status,'ACTIVE');
  assert.equal((await db.query("select status from conditional_signal_setups")).rows[0].status,'ACTIVE');
  assert.equal((await db.query('select is_enabled from scanner_config')).rows[0].is_enabled,false);
  assert.equal((await db.query('select active from cron.job')).rows[0].active,false);
  assert.equal((await db.query('select enabled from ai_generation_budget_policy')).rows[0].enabled,false);
  await assert.rejects(verify(1),/CHANGED_RELOAD_REQUIRED/);
  assert.equal((await verify(2)).rows[0].result.state,'VERIFIED');assert.equal((await load()).verified_revision,2);
  for(const role of ['anon','authenticated','service_role'])assert.equal((await db.query("select has_function_privilege($1,'hashibot_private.assert_signal_forex_change_safe(boolean)','execute') as allowed",[role])).rows[0].allowed,false);
 }finally{await db.close();}
});
