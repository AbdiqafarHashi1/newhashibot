import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import {
  connectorHistorySnapshotSql, prepareContainedConnectorMigration, prepareConnectorIdentityRepair,
} from '../../scripts/phase-p/contained-connector-migration.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const path = 'supabase/migrations/20260801000000_fixture_source.sql';
const source = `-- Retained source header.
begin;
create table public.fixture_application_event(id integer primary key);
insert into public.fixture_application_event values(1);
select cron.schedule('hashibot_new_worker','* * * * *','select 1');
commit;
-- Retained source footer.
`;

async function fixture() {
  const db = new PGlite();
  await db.exec(`
    create schema supabase_migrations;
    create table supabase_migrations.schema_migrations(version text primary key,name text,statements text[]);
    insert into supabase_migrations.schema_migrations values('20260526042530',null,null),
      ('20260730140000','old_source',array['select 1;']);
    create schema cron;
    create table cron.job(jobid bigint generated always as identity primary key,
      jobname text unique,schedule text,command text,active boolean not null default true);
    insert into cron.job(jobname,active) values('hashibot_old_worker',false),('hashibotXother_application',true);
    create function cron.schedule(p_name text,p_schedule text,p_command text) returns bigint
    language plpgsql as $$ declare result bigint;begin
      insert into cron.job(jobname,schedule,command) values(p_name,p_schedule,p_command)
      returning jobid into result;return result;end$$;
    create function cron.alter_job(job_id bigint,active boolean) returns void
    language plpgsql as $$begin update cron.job j set active=alter_job.active where j.jobid=job_id;end$$;
  `);
  return db;
}

async function prepare(db, sql = source) {
  const history = (await db.query(connectorHistorySnapshotSql)).rows[0];
  return prepareContainedConnectorMigration({path,sql,expectedSourceSha256:sha(sql),history});
}

async function recordConnectorRow(db, prepared) {
  // Explicit connector fixture: this is not an assertion about its live API.
  await db.query(`insert into supabase_migrations.schema_migrations values($1,$2,$3)`,
    ['20261216055500',prepared.operationName,[prepared.query]]);
  return (await db.query(`select *,md5(array_to_string(statements,E'\\n')) as "statementsFingerprint"
    from supabase_migrations.schema_migrations where version='20261216055500'`)).rows[0];
}

test('contained source applies atomically, pauses owned jobs and repairs only its verified fresh identity', async () => {
  const db = await fixture();
  try {
    const old = (await db.query('select * from supabase_migrations.schema_migrations order by version')).rows;
    const prepared = await prepare(db);
    assert.equal(prepared.removedBoundaries.length,2);
    assert.equal(prepared.sourceSha256,sha(source));
    await db.exec(prepared.query);
    const jobs = Object.fromEntries((await db.query('select jobname,active from cron.job')).rows.map(x=>[x.jobname,x.active]));
    assert.deepEqual(jobs,{hashibot_old_worker:false,hashibotXother_application:true,hashibot_new_worker:false});
    const row = await recordConnectorRow(db,prepared);
    const repair = prepareConnectorIdentityRepair(prepared,row);
    await db.exec(repair);
    const all = (await db.query('select * from supabase_migrations.schema_migrations order by version')).rows;
    assert.deepEqual(all.slice(0,2),old);
    assert.equal(all[2].version,'20260801000000');
    assert.equal(all[2].name,'fixture_source');
    assert.deepEqual(all[2].statements,row.statements);
    assert.equal((await db.query('select count(*)::int n from fixture_application_event')).rows[0].n,1);
  } finally { await db.close(); }
});

test('an uncertain connector result cannot replay its source before identity reconciliation', async () => {
  const db = await fixture();
  try {
    const prepared = await prepare(db);
    await db.exec(prepared.query);
    await recordConnectorRow(db,prepared);
    const freshHistory = (await db.query(connectorHistorySnapshotSql)).rows[0];
    const retry = prepareContainedConnectorMigration({path,sql:source,expectedSourceSha256:sha(source),history:freshHistory});
    await assert.rejects(db.exec(retry.query),/SOURCE_ALREADY_APPLIED_OR_RECEIPT_NEEDS_RECONCILIATION/);
    await db.exec('rollback;');
    assert.equal((await db.query('select count(*)::int n from fixture_application_event')).rows[0].n,1);
  } finally { await db.close(); }
});

test('source failure rolls back new schema and schedules; active jobs or history drift block before source', async () => {
  const db = await fixture();
  try {
    const broken = await prepare(db,source.replace('commit;','select missing_source_dependency();\ncommit;'));
    await assert.rejects(db.exec(broken.query),/missing_source_dependency/);
    await db.exec('rollback;');
    assert.equal((await db.query("select to_regclass('fixture_application_event') name")).rows[0].name,null);
    assert.equal((await db.query("select count(*)::int n from cron.job where jobname='hashibot_new_worker'")).rows[0].n,0);
    const prepared = await prepare(db);
    await db.exec("update cron.job set active=true where jobname='hashibot_old_worker';");
    await assert.rejects(db.exec(prepared.query),/HASHIBOT_JOBS_MUST_ALREADY_BE_PAUSED/);
    await db.exec('rollback;');
    await db.exec("update cron.job set active=false where jobname='hashibot_old_worker';update supabase_migrations.schema_migrations set name='external_change' where version='20260526042530';");
    await assert.rejects(db.exec(prepared.query),/RECONCILIATION_HISTORY_CHANGED/);
    await db.exec('rollback;');
    assert.equal((await db.query("select to_regclass('fixture_application_event') name")).rows[0].name,null);
  } finally { await db.close(); }
});

test('identity repair refuses altered receipt, differing SQL, wrong hashes and post-capture history changes', async () => {
  const db = await fixture();
  try {
    const prepared = await prepare(db);
    await db.exec(prepared.query);
    const row = await recordConnectorRow(db,prepared);
    assert.throws(()=>prepareConnectorIdentityRepair({...prepared,sourceVersion:'20260101000000'},row),/PREPARED_QUERY_CHANGED/);
    assert.throws(()=>prepareConnectorIdentityRepair(prepared,{...row,statements:['select 1;']}),/APPLIED_STATEMENTS_DIFFER/);
    assert.throws(()=>prepareConnectorIdentityRepair(prepared,{...row,statementsFingerprint:'0'.repeat(32)}),/OBSERVED_STATEMENTS_FINGERPRINT_REQUIRED/);
    const repair = prepareConnectorIdentityRepair(prepared,row);
    await db.exec("update supabase_migrations.schema_migrations set name='different' where version='20260730140000';");
    await assert.rejects(db.exec(repair),/RECONCILIATION_HISTORY_CHANGED/);
    await db.exec('rollback;');
    assert.equal((await db.query("select count(*)::int n from supabase_migrations.schema_migrations where version='20261216055500'")).rows[0].n,1);
    assert.equal((await db.query("select count(*)::int n from supabase_migrations.schema_migrations where version='20260801000000'")).rows[0].n,0);
  } finally { await db.close(); }
});

test('wrapper refuses unsupported transaction boundaries, concurrent DDL and source hash mismatch', async () => {
  const history={count:0,fingerprint:'d751713988987e9331980363e24189ce'};
  const make=sql=>prepareContainedConnectorMigration({path,sql,expectedSourceSha256:sha(sql),history});
  assert.throws(()=>make('begin;select 1;commit;select 2;'),/UNSUPPORTED_SOURCE_TRANSACTION_BOUNDARIES/);
  assert.throws(()=>make('select 1;commit;'),/UNSUPPORTED_SOURCE_TRANSACTION_BOUNDARIES/);
  assert.throws(()=>make('create index concurrently i on t(id);'),/NONTRANSACTIONAL_SOURCE/);
  assert.throws(()=>make('update supabase_migrations.schema_migrations set name=null;'),/MUST_NOT_EDIT_LEDGER/);
  assert.throws(()=>prepareContainedConnectorMigration({path,sql:source,expectedSourceSha256:'0'.repeat(64),history}),/SOURCE_MIGRATION_HASH_CHANGED/);
});

test('the actual combined-scanner migration commits with scanning, entry and monitoring off while preserving account evidence', async () => {
  const db=await fixture();
  try {
    await db.exec(`
      create table scanner_config(id integer primary key,is_enabled boolean,schedule_enabled boolean,
        scan_forex_enabled boolean,scan_crypto_enabled boolean,auto_send_telegram boolean,
        supervisor_enabled boolean,operator_news_brain_enabled boolean,execution_paused boolean,
        supervisor_paused boolean,auto_repair_paused boolean,telegram_operational_paused boolean,
        prevent_duplicate_symbol_signals boolean,min_score integer);
      insert into scanner_config values(1,false,false,false,false,false,false,false,true,true,true,true,true,85);
      alter table scanner_config add column signal_enable_crypto boolean default true;
      create table hashibot_scheduler_jobs(job_name text primary key,payload_template jsonb,updated_at timestamptz,
        installed_disabled boolean,enabled_after_certification boolean);
      insert into hashibot_scheduler_jobs values('hashibot_prod_scanner_5m','{}',now(),true,false);
      create table connected_execution_accounts(id integer primary key,enabled boolean,is_operational boolean,
        execution_enabled boolean,monitor_enabled boolean,runtime_control text,credential_ref text,provider_health text);
      insert into connected_execution_accounts values(1,true,true,true,true,'START','unchanged-reference','healthy'),
        (2,true,true,false,true,'EMERGENCY_STOP','second-reference','unknown');
      create table mt5_accounts(id integer primary key,account_type text,execution_mode text,execution_enabled boolean,
        monitor_enabled boolean,operational boolean,terminal_authenticated boolean,trade_permission boolean,credential_ref text);
      insert into mt5_accounts values(1,'demo',null,true,true,true,true,true,'mt5-reference');
      create table execution_provider_controls(provider text,enabled boolean,entry_enabled boolean,monitor_enabled boolean,
        recovery_enabled boolean,protection_recovery_enabled boolean,paused boolean,kill_switch boolean);
      insert into execution_provider_controls values('bybit',true,true,true,true,true,false,true);
      create table execution_settings(id integer,testnet_enabled boolean,auto_execute_testnet boolean,
        auto_execute_enabled boolean,live_trading_enabled boolean,bot_paused boolean,governor_enabled boolean);
      insert into execution_settings values(1,true,true,true,false,false,true);
    `);
    const sql=readFileSync(new URL('../../supabase/migrations/20260902120000_102_prop_personal_execution_mode_and_scanner_combined.sql',import.meta.url),'utf8');
    const prepared=await prepare(db,sql);
    await db.exec(prepared.query);
    assert.deepEqual((await db.query('select * from scanner_config')).rows[0],{
      id:1,is_enabled:false,schedule_enabled:false,scan_forex_enabled:false,scan_crypto_enabled:false,
      auto_send_telegram:false,supervisor_enabled:false,operator_news_brain_enabled:false,
      execution_paused:true,supervisor_paused:true,auto_repair_paused:true,telegram_operational_paused:true,
      prevent_duplicate_symbol_signals:true,min_score:85,signal_enable_crypto:false,signal_enable_forex:false,
    });
    assert.deepEqual((await db.query('select enabled,is_operational,execution_enabled,monitor_enabled,runtime_control,credential_ref,provider_health from connected_execution_accounts order by id')).rows,[
      {enabled:false,is_operational:false,execution_enabled:false,monitor_enabled:false,runtime_control:'PAUSE_NEW_ENTRIES',credential_ref:'unchanged-reference',provider_health:'healthy'},
      {enabled:false,is_operational:false,execution_enabled:false,monitor_enabled:false,runtime_control:'EMERGENCY_STOP',credential_ref:'second-reference',provider_health:'unknown'},
    ]);
    assert.deepEqual((await db.query('select * from mt5_accounts')).rows[0],{
      id:1,account_type:'demo',execution_mode:'demo',execution_enabled:false,monitor_enabled:false,operational:false,
      terminal_authenticated:true,trade_permission:true,credential_ref:'mt5-reference',
    });
    assert.deepEqual((await db.query('select * from execution_provider_controls')).rows[0],{
      provider:'bybit',enabled:false,entry_enabled:false,monitor_enabled:false,recovery_enabled:false,
      protection_recovery_enabled:false,paused:true,kill_switch:true,
    });
    assert.deepEqual((await db.query('select * from execution_settings')).rows[0],{
      id:1,testnet_enabled:false,auto_execute_testnet:false,auto_execute_enabled:false,
      live_trading_enabled:false,bot_paused:true,governor_enabled:true,
    });
    assert.deepEqual((await db.query('select payload_template,installed_disabled,enabled_after_certification from hashibot_scheduler_jobs')).rows[0],{
      payload_template:{run_type:'scheduled',market_mode:'combined'},installed_disabled:true,enabled_after_certification:false,
    });
  } finally {await db.close();}
});

test('new publication, AI, commerce and editorial controls are paused without erasing their configuration or business records', async () => {
  const db=await fixture();
  try {
    const sql=`
      create table ai_opportunity_program(id integer primary key,mode text check(mode in('OFF','SHADOW','PUBLISH')),scalp_enabled boolean,frames text[]);
      insert into ai_opportunity_program values(1,'PUBLISH',true,array['15m','1h']);
      create table scanner_ai_review_policy(mode text);insert into scanner_ai_review_policy values('RERANK');
      create table opportunity_scout_policy(mode text);insert into opportunity_scout_policy values('WATCHLIST');
      create table ai_generation_budget_policy(enabled boolean,monthly_budget integer);insert into ai_generation_budget_policy values(true,100);
      create table web_news_research_policy(enabled boolean,daily_request_limit integer);insert into web_news_research_policy values(true,4);
      create table vip_signal_strategy_controls(strategy_id text,publication_enabled boolean,shadow_enabled boolean,enabled_symbols text[]);
      insert into vip_signal_strategy_controls values('retained-strategy',true,true,array['XAUUSD']);
      create table phase_o_agent_configurations(role text,enabled boolean,model text,secret_reference text);
      insert into phase_o_agent_configurations values('EDITOR',true,'configured-model','existing-secret-ref');
      create table phase_o_destinations(enabled boolean,external_identity_ref text);insert into phase_o_destinations values(true,'existing-channel-ref');
      create table telegram_audience_configuration(enabled boolean,chat_id text);insert into telegram_audience_configuration values(true,'channel-reference');
      create table signal_editorial_program(enabled boolean,education_enabled boolean,free_enabled boolean);insert into signal_editorial_program values(true,true,true);
      create table release1_free_guide_programs(enabled boolean,templates jsonb);insert into release1_free_guide_programs values(true,'{"en":"kept"}');
      create table subscriber_media_settings(enabled boolean);insert into subscriber_media_settings values(true);
      create table telegram_channel_content_policy(enabled boolean,content jsonb);insert into telegram_channel_content_policy values(true,'{"signals":true}');
      create table commerce_provider_configuration(provider text,enabled boolean,secret_id text,verified_products jsonb);
      insert into commerce_provider_configuration values('PAYPAL',true,'merchant-secret-ref','{"VIP":true}');
      create table commerce_manual_payment_settings(enabled boolean,recipient_phone text);insert into commerce_manual_payment_settings values(true,'private-recipient');
      create table commerce_product_prices(active boolean,configured boolean,amount_minor integer);insert into commerce_product_prices values(true,true,3500);
      create table phase_h_entitlements(state text,customer_id text);insert into phase_h_entitlements values('ACTIVE','customer-reference');
      create table commerce_payment_attempts(status text,amount_minor integer);insert into commerce_payment_attempts values('VERIFIED',3500);
      create table ai_opportunity_roster(enabled boolean,symbol text);insert into ai_opportunity_roster values(true,'BTCUSDT');
      create table execution_monitor_schedules(enabled boolean,scheduled boolean,last_success boolean);insert into execution_monitor_schedules values(true,true,true);
      create table hashibridge_instances(execution_enabled boolean,shared_secret_ref text);insert into hashibridge_instances values(true,'bridge-secret-ref');
      create table prop_account_configs(manual_control text,configuration jsonb);insert into prop_account_configs values('START','{"control":"START","risk":1}'),('EMERGENCY_STOP','{}');
      create table customer_onboarding_provisioning(runtime_control text,payment_verified boolean);insert into customer_onboarding_provisioning values('RESUME',true);
    `;
    await db.exec((await prepare(db,sql)).query);
    assert.deepEqual((await db.query('select * from ai_opportunity_program')).rows[0],{id:1,mode:'OFF',scalp_enabled:true,frames:['15m','1h']});
    assert.deepEqual((await db.query("select mode from scanner_ai_review_policy union all select mode from opportunity_scout_policy")).rows,[{mode:'OFF'},{mode:'OFF'}]);
    for(const table of ['ai_generation_budget_policy','web_news_research_policy','phase_o_agent_configurations','phase_o_destinations',
      'telegram_audience_configuration','signal_editorial_program','release1_free_guide_programs','subscriber_media_settings',
      'telegram_channel_content_policy','commerce_provider_configuration','commerce_manual_payment_settings','execution_monitor_schedules']) {
      assert.equal((await db.query(`select count(*)::integer n from ${table} where enabled is distinct from false`)).rows[0].n,0,table);
    }
    assert.deepEqual((await db.query('select * from vip_signal_strategy_controls')).rows[0],{strategy_id:'retained-strategy',publication_enabled:false,shadow_enabled:false,enabled_symbols:['XAUUSD']});
    assert.deepEqual((await db.query('select * from phase_o_agent_configurations')).rows[0],{role:'EDITOR',enabled:false,model:'configured-model',secret_reference:'existing-secret-ref'});
    assert.deepEqual((await db.query('select * from commerce_provider_configuration')).rows[0],{provider:'PAYPAL',enabled:false,secret_id:'merchant-secret-ref',verified_products:{VIP:true}});
    assert.deepEqual((await db.query('select * from commerce_product_prices')).rows[0],{active:true,configured:true,amount_minor:3500});
    assert.deepEqual((await db.query('select * from phase_h_entitlements')).rows[0],{state:'ACTIVE',customer_id:'customer-reference'});
    assert.deepEqual((await db.query('select * from commerce_payment_attempts')).rows[0],{status:'VERIFIED',amount_minor:3500});
    assert.deepEqual((await db.query('select * from ai_opportunity_roster')).rows[0],{enabled:true,symbol:'BTCUSDT'});
    assert.deepEqual((await db.query('select * from execution_monitor_schedules')).rows[0],{enabled:false,scheduled:false,last_success:true});
    assert.deepEqual((await db.query('select * from hashibridge_instances')).rows[0],{execution_enabled:false,shared_secret_ref:'bridge-secret-ref'});
    assert.deepEqual((await db.query('select * from customer_onboarding_provisioning')).rows[0],{runtime_control:'PAUSE_NEW_ENTRIES',payment_verified:true});
    assert.deepEqual((await db.query('select * from prop_account_configs order by manual_control')).rows,[
      {manual_control:'EMERGENCY_STOP',configuration:{}},{manual_control:'STOP_NEW_ENTRIES',configuration:{control:'START',risk:1}},
    ]);
  } finally {await db.close();}
});

test('a failed pause or a cross-table reactivation aborts the entire migration instead of committing an active control', async () => {
  const db=await fixture();
  try {
    await db.exec(`create table ai_generation_budget_policy(enabled boolean);insert into ai_generation_budget_policy values(false);
      create table web_news_research_policy(enabled boolean);insert into web_news_research_policy values(false);
      create function revive_budget() returns trigger language plpgsql as $$begin
        update ai_generation_budget_policy set enabled=true;return new;end$$;
      create trigger revive_budget after update on web_news_research_policy for each row execute function revive_budget();`);
    const sql='create table must_rollback(id integer);update web_news_research_policy set enabled=true;';
    await assert.rejects(db.exec((await prepare(db,sql)).query),/HASHIBOT_RUNTIME_PAUSE_NOT_CONFIRMED: ai_generation_budget_policy/);
    await db.exec('rollback;');
    assert.equal((await db.query("select to_regclass('must_rollback') name")).rows[0].name,null);
    assert.deepEqual((await db.query('select enabled from ai_generation_budget_policy')).rows,[{enabled:false}]);
    assert.deepEqual((await db.query('select enabled from web_news_research_policy')).rows,[{enabled:false}]);
  } finally {await db.close();}
});

test('unknown control types fail closed while tables not yet introduced remain optional', async () => {
  const db=await fixture();
  try {
    await db.exec("create table scanner_config(is_enabled text);insert into scanner_config values('true');");
    await assert.rejects(db.exec((await prepare(db)).query),/HASHIBOT_RUNTIME_CONTROL_TYPE_CHANGED: scanner_config.is_enabled/);
    await db.exec('rollback;');
    assert.equal((await db.query("select to_regclass('fixture_application_event') name")).rows[0].name,null);
    assert.deepEqual((await db.query('select is_enabled from scanner_config')).rows,[{is_enabled:'true'}]);
  } finally {await db.close();}
});
