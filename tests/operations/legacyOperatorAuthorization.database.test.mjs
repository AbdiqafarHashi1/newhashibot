import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const migration = await readFile('supabase/migrations/20261216014810_legacy_operator_authorization.sql', 'utf8');
const admin = '11111111-1111-4111-8111-111111111111';
const first = '22222222-2222-4222-8222-222222222222';
const second = '33333333-3333-4333-8333-333333333333';

async function asRole(db, role, actor, run) {
  assert.ok(['anon', 'authenticated', 'service_role'].includes(role));
  await db.exec(`set role ${role}`);
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({role, sub: actor, user_metadata: {role: 'admin'}})]);
  try { return await run(); }
  finally { await db.exec('reset role'); await db.query("select set_config('request.jwt.claims', '{}', false)"); }
}

async function fixture({restored = true} = {}) {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$select (current_setting('request.jwt.claims',true)::jsonb->>'sub')::uuid$$;
    create function auth.role() returns text language sql stable as $$select current_setting('request.jwt.claims',true)::jsonb->>'role'$$;
    grant usage on schema auth to anon,authenticated,service_role;
    create table profiles(id uuid primary key, role text not null);
    insert into profiles values('${admin}','admin'),('${first}','user'),('${second}','user');
    create table execution_orders(id int primary key, customer_id uuid, account_id uuid, provider text, environment text, symbol text, status text, stale_checked_at timestamptz, stale_cleanup_reason text, updated_at timestamptz);
    insert into execution_orders values
      (1,'${first}','${first}','binance','testnet','BTCUSDT','protected',null,null,now()),
      (2,'${second}','${second}','bybit','live','BTCUSDT','protected',null,null,now());
    alter table execution_orders enable row level security;
    create policy customer_reads on execution_orders for select to authenticated using(customer_id=auth.uid());
    grant select on execution_orders to authenticated,service_role;
  `);
  // Install the actual predecessor cleanup body, then reproduce the restored
  // hosted grants. The reporting fixture deliberately has the same owner-view
  // dependency and legacy RPC body, with two customers' sensitive ledger rows.
  const source = await readFile('supabase/migrations/20260608200345_20260608220000_051_b6_5_full_schema_catchup_and_reset_fix.sql', 'utf8');
  const start = source.indexOf('CREATE OR REPLACE FUNCTION public.mark_stale_testnet_execution_orders(');
  await db.exec(source.slice(start, source.indexOf('$$;', start) + 3));
  await db.exec('grant execute on function mark_stale_testnet_execution_orders(text,text[],text,text) to anon,authenticated,service_role');
  if (restored) {
    await db.exec(`
      create view runtime_truth as select customer_id,account_id,provider,environment,status from execution_orders;
      create view runtime_proof_view as select * from runtime_truth;
      create function runtime_truth_function() returns setof runtime_truth language sql stable security definer set search_path=public as $$select * from public.runtime_truth$$;
      grant execute on function runtime_truth_function() to public,anon,authenticated,service_role;
      grant all on runtime_truth,runtime_proof_view to anon,authenticated,service_role;
      grant select(status),update(status) on runtime_truth,runtime_proof_view to public,anon,authenticated,service_role;
      create view dependent_operator_report as select * from runtime_proof_view;
      grant select on dependent_operator_report to anon,authenticated,service_role;
    `);
  } else {
    // A clean automatic chain has runtime_proof_view, but no restored-only
    // runtime_truth relation/RPC. It must receive the same authorization fence.
    await db.exec('create view runtime_proof_view as select customer_id,account_id,provider,environment,status from execution_orders; grant all on runtime_proof_view to anon,authenticated,service_role;');
  }
  return db;
}

test('the old cleanup mutates two customers sharing a symbol; the actual forward SQL disables every caller without touching rows', async () => {
  const db = await fixture();
  try {
    await db.exec('begin');
    const old = await asRole(db, 'anon', first, () => db.query("select mark_stale_testnet_execution_orders('BTCUSDT') count"));
    assert.equal(old.rows[0].count, 2, 'restored SECURITY DEFINER path bypassed provider/account RLS');
    await db.exec('rollback');
    const before = (await db.query('select * from execution_orders order by id')).rows;
    await db.exec(migration);
    for (const role of ['anon', 'authenticated']) {
      await asRole(db, role, first, () => assert.rejects(db.query("select mark_stale_testnet_execution_orders('BTCUSDT')"), /permission denied/));
    }
    await asRole(db, 'service_role', null, () => assert.rejects(db.query("select mark_stale_testnet_execution_orders('BTCUSDT')"), /LEGACY_UNSCOPED_CLEANUP_DISABLED/));
    await assert.rejects(db.query('select mark_stale_testnet_execution_orders()'), /LEGACY_UNSCOPED_CLEANUP_DISABLED/);
    assert.deepEqual((await db.query('select * from execution_orders order by id')).rows, before);
    const permission = (await db.query("select prosecdef from pg_proc where oid='mark_stale_testnet_execution_orders(text,text[],text,text)'::regprocedure")).rows[0];
    assert.equal(permission.prosecdef, false);
  } finally { await db.close(); }
});

test('guarded views preserve admin/service reporting and stop direct, column, RPC and owner-view bypasses for both customers', async () => {
  const db = await fixture();
  try {
    assert.equal((await asRole(db, 'anon', null, () => db.query('select * from runtime_truth_function()'))).rows.length, 2);
    const columnsBefore = (await db.query("select table_name,column_name,data_type from information_schema.columns where table_schema='public' and table_name in ('runtime_truth','runtime_proof_view') order by table_name,ordinal_position")).rows;
    await db.exec(migration);
    await db.exec(migration);
    assert.deepEqual((await db.query("select table_name,column_name,data_type from information_schema.columns where table_schema='public' and table_name in ('runtime_truth','runtime_proof_view') order by table_name,ordinal_position")).rows, columnsBefore);
    for (const actor of [first, second]) {
      await asRole(db, 'authenticated', actor, async () => {
        assert.equal((await db.query('select * from execution_orders')).rows.length, 1, 'owned data remains available through existing RLS');
        for (const view of ['runtime_truth', 'runtime_proof_view', 'dependent_operator_report']) {
          assert.equal((await db.query(`select * from ${view}`)).rows.length, 0, `${view} cannot disclose the other account`);
        }
        await assert.rejects(db.query('select * from runtime_truth_function()'), /permission denied/);
        await assert.rejects(db.query("update runtime_truth set status='closed'"), /permission denied|cannot update view/);
      });
    }
    await asRole(db, 'anon', null, async () => {
      for (const view of ['runtime_truth', 'runtime_proof_view']) {
        await assert.rejects(db.query(`select status from ${view}`), /permission denied/, 'explicit legacy column grants were removed');
      }
      await assert.rejects(db.query('select * from runtime_truth_function()'), /permission denied/);
      // A separately granted owner-security dependent view must not restore data.
      try { assert.equal((await db.query('select * from dependent_operator_report')).rows.length, 0); }
      catch (error) { assert.match(String(error), /permission denied/); }
    });
    await asRole(db, 'authenticated', admin, async () => {
      for (const view of ['runtime_truth', 'runtime_proof_view', 'dependent_operator_report']) {
        assert.equal((await db.query(`select * from ${view}`)).rows.length, 2, 'current admin retains the existing direct-view contract');
      }
    });
    await asRole(db, 'service_role', null, async () => {
      assert.equal((await db.query('select * from runtime_truth_function()')).rows.length, 2);
      assert.equal((await db.query('select * from runtime_proof_view')).rows.length, 2);
    });
    await db.query("update profiles set role='user' where id=$1", [admin]);
    assert.equal((await asRole(db, 'authenticated', admin, () => db.query('select * from runtime_proof_view'))).rows.length, 0, 'revocation is effective on the next read');
    const acl = (await db.query("select has_column_privilege('anon','runtime_truth','status','SELECT') anon_column,has_column_privilege('authenticated','runtime_truth','status','UPDATE') customer_update,has_table_privilege('service_role','runtime_truth','UPDATE') service_update")).rows[0];
    assert.deepEqual(acl, {anon_column: false, customer_update: false, service_update: false});
    const views = (await db.query("select reloptions from pg_class where oid in ('runtime_truth'::regclass,'runtime_proof_view'::regclass)")).rows;
    assert.ok(views.every(row => row.reloptions.includes('security_barrier=true')));
    assert.equal((await db.query("select prosecdef from pg_proc where oid='runtime_truth_function()'::regprocedure")).rows[0].prosecdef, false);
  } finally { await db.close(); }
});

test('clean-chain absence of restored-only objects remains supported; a wrong report object type rolls back the whole hardening', async () => {
  const db = await fixture({restored: false});
  try {
    await db.exec('create table runtime_truth(id integer)');
    await assert.rejects(db.exec(migration), /LEGACY_RUNTIME_REPORT_VIEW_REQUIRED/);
    await db.exec('rollback');
    assert.equal((await db.query("select prosecdef from pg_proc where oid='mark_stale_testnet_execution_orders(text,text[],text,text)'::regprocedure")).rows[0].prosecdef, true, 'a failed migration must not install only part of the new authority');
    assert.equal((await db.query("select to_regprocedure('public.legacy_runtime_report_authorized()') routine")).rows[0].routine, null);
    await db.exec('drop table runtime_truth');
    await db.exec(migration);
    assert.equal((await db.query("select to_regclass('public.runtime_truth') relation,to_regprocedure('public.runtime_truth_function()') routine")).rows[0].relation, null);
    assert.equal((await asRole(db, 'authenticated', first, () => db.query('select * from runtime_proof_view'))).rows.length, 0);
    assert.equal((await asRole(db, 'authenticated', admin, () => db.query('select * from runtime_proof_view'))).rows.length, 2);
    assert.equal((await db.query('select count(*)::int n from execution_orders')).rows[0].n, 2);
  } finally { await db.close(); }
});
