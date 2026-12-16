import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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
