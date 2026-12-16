import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { statements } from '../../scripts/phase-p/sql-inventory.mjs';

const migration = readFileSync('supabase/migrations/20261216014419_restored_trade_truth_rpc_compatibility.sql','utf8');
const ownershipSource = readFileSync('supabase/migrations/20260722001000_phase5c_execution_account_ownership.sql','utf8');
const quarantineSource = readFileSync('supabase/migrations/20260620120000_085_xp_execution_safety_runtime_truth.sql','utf8');
const recoverySource = readFileSync('supabase/migrations/20260707100000_090_v1_final_recovery_backend.sql','utf8');
const lineageSource = readFileSync('supabase/migrations/20261017014250_measured_execution_lineage.sql','utf8');
const statement = (sql,start) => {
  const found=statements(sql).find(s=>s.sql.toLowerCase().startsWith(start.toLowerCase()));
  if(!found)throw Error(`fixture source not found: ${start}`);return found.sql;
};
const oldTradeRpc=statement(ownershipSource,'CREATE OR REPLACE FUNCTION public.upsert_trade_management_truth(');
const tradeArguments=oldTradeRpc.slice(oldTradeRpc.indexOf('(')+1,oldTradeRpc.indexOf(') RETURNS'));
const signature24='uuid,text,text,text,text,text,text,boolean,boolean,boolean,numeric,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,integer,text,text,text,text';
const orderA='10000000-0000-4000-8000-000000000001';
const orderB='10000000-0000-4000-8000-000000000002';
const orderNext='10000000-0000-4000-8000-000000000003';
const customerA='20000000-0000-4000-8000-000000000001';
const customerB='20000000-0000-4000-8000-000000000002';
const instanceA='30000000-0000-4000-8000-000000000001';
const instanceB='30000000-0000-4000-8000-000000000002';
const scopeA=`${customerA}:binance:demo-a:${instanceA}`;
const scopeB=`${customerB}:binance:demo-b:${instanceB}`;

async function fixture() {
  const db=new PGlite();
  // Restored shape: side is required, qty is retained, status has no default,
  // and the compatibility columns written by the old RPC are absent.
  await db.exec(`
    create role anon;create role authenticated;create role service_role;
    create table public.execution_orders(
      id uuid primary key,customer_id uuid,execution_provider text,environment text,
      symbol text,direction text,account_id text,execution_instance_id uuid,
      credential_ref text,execution_scope_key text
    );
    insert into execution_orders values
      ('${orderA}','${customerA}','binance','testnet','BTCUSDT','long','demo-a','${instanceA}','opaque-a','${scopeA}'),
      ('${orderB}','${customerB}','binance','testnet','BTCUSDT','long','demo-b','${instanceB}','opaque-b','${scopeB}'),
      ('${orderNext}','${customerA}','binance','testnet','BTCUSDT','long','demo-a','${instanceA}','opaque-a','${scopeA}');
    create table public.trade_management_truth(
      id uuid primary key default gen_random_uuid(),provider text not null,environment text not null,
      symbol text not null,side text not null,qty numeric not null default 0,
      status text not null,protection_status text not null default 'unknown',
      execution_order_id uuid unique,entry_price numeric,mark_price numeric,unrealized_pnl numeric,
      sl_present boolean not null default false,tp1_present boolean not null default false,tp2_present boolean not null default false,
      latest_sync_at timestamptz not null default now(),repair_attempts integer default 0,
      recovery_status text not null default 'none',latest_error text,last_action_taken text,failed_stage text,
      created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
      customer_id uuid,account_id text,execution_instance_id uuid,credential_ref text,execution_scope_key text
    );
    insert into trade_management_truth(provider,environment,symbol,side,qty,status,protection_status)
      values('binance','testnet','LEGACYUSDT','long',2,'closed','closed');
    ${statement(ownershipSource,'CREATE UNIQUE INDEX IF NOT EXISTS trade_management_truth_owned_position_uidx')}
    ${statement(recoverySource,'CREATE UNIQUE INDEX IF NOT EXISTS idx_hashibot_one_active_trade_per_provider_symbol')}
    ${statement(ownershipSource,'CREATE OR REPLACE FUNCTION public.assert_trade_truth_ownership_immutable()')}
    create trigger trade_management_truth_ownership_guard before insert or update on trade_management_truth
      for each row execute function public.assert_trade_truth_ownership_immutable();
    ${oldTradeRpc}
    -- Exact restored overload shape; sentinel body only reproduces dispatch
    -- ambiguity. The repaired body is actual application SQL below.
    create function public.upsert_trade_management_truth(${tradeArguments},p_failed_stage text default null)
      returns void language plpgsql security definer as $$begin raise exception 'legacy24 sentinel';end$$;
    ${statement(quarantineSource,'CREATE TABLE IF NOT EXISTS public.problem_symbol_quarantine')}
    alter table problem_symbol_quarantine add occurrence_count integer not null default 1,
      add resolved boolean not null default false,add resolved_at timestamptz;
    ${statement(quarantineSource,'CREATE OR REPLACE FUNCTION public.record_symbol_failure(')}
    create function public.record_symbol_failure(p_symbol text,p_provider text,
      p_reason text default 'UNKNOWN_PROVIDER_FAILURE',p_metadata jsonb default '{}')
      returns void language plpgsql security definer as $$begin raise exception 'legacy4 sentinel';end$$;
    grant all on trade_management_truth to service_role;
    grant select on problem_symbol_quarantine to service_role;
    grant usage on schema public to service_role,anon,authenticated;
  `);
  return db;
}

async function asRole(db,role,fn) {
  await db.exec(`set role ${role};`);
  try{return await fn();}finally{await db.exec('reset role;');}
}
async function writeTruth(db,id=orderA,extra={}) {
  const args={p_execution_order_id:id,p_provider:'binance',p_environment:'testnet',p_symbol:'BTCUSDT',
    p_direction:'long',p_status:'protected_native',p_protection_status:'protected_native',
    p_sl_present:true,p_tp1_present:true,p_tp2_present:true,p_entry_price:100,p_quantity:2,
    p_sl_price:95,p_tp1_price:105,p_tp2_price:110,...extra};
  const keys=Object.keys(args);
  return asRole(db,'service_role',()=>db.query(`select public.upsert_trade_management_truth(${keys.map((k,i)=>`${k}:=$${i+1}`).join(',')})`,Object.values(args)));
}

test('earlier lineage migration safely skips the absent three-argument quarantine overload on restored state',async()=>{
  const db=await fixture();
  try{
    assert.equal((await db.query("select to_regprocedure('public.record_symbol_failure(text,text,text)') name")).rows[0].name,null);
    const permissions=statements(lineageSource).find(s=>s.sql.includes("IF to_regprocedure('public.record_symbol_failure(text,text,text)') IS NOT NULL THEN"));
    assert.ok(permissions,'exact earlier permission block must remain identifiable');
    await db.exec(permissions.sql);
    assert.equal((await db.query("select to_regprocedure('public.record_symbol_failure(text,text,text)') name")).rows[0].name,null);
    assert.equal((await db.query("select has_function_privilege('anon','public.record_symbol_failure(text,text,text,jsonb,integer,integer)','EXECUTE') allowed")).rows[0].allowed,false);
    assert.equal((await db.query("select has_function_privilege('service_role','public.record_symbol_failure(text,text,text,jsonb,integer,integer)','EXECUTE') allowed")).rows[0].allowed,true);
    await db.exec(migration);
    await asRole(db,'service_role',()=>db.query("select record_symbol_failure('__ORDERED_UPGRADE__','binance','EXCHANGE_REJECT')"));
    assert.equal((await db.query("select failure_count from problem_symbol_quarantine where symbol='__ORDERED_UPGRADE__'")).rows[0].failure_count,1);
  }finally{await db.close();}
});

test('restored fixture reproduces overlapping defaults, absent RPC columns and partial-index inference failures',async()=>{
  const db=await fixture();
  try{
    await assert.rejects(writeTruth(db),/is not unique/);
    await assert.rejects(db.query("select record_symbol_failure(p_provider:='binance',p_symbol:='BTCUSDT',p_reason:='EXCHANGE_REJECT',p_metadata:='{}'::jsonb)"),/is not unique/);
    await db.exec(`drop function public.upsert_trade_management_truth(${signature24});`);
    await assert.rejects(writeTruth(db),/column "direction".*does not exist/);
    await assert.rejects(db.exec(`insert into trade_management_truth(provider,environment,symbol,side,status)
      values('binance','testnet','BTCUSDT','long','protected')
      on conflict(execution_scope_key,provider,environment,symbol,side) do update set status=excluded.status;`),/no unique or exclusion constraint matching/);
  }finally{await db.close();}
});

test('forward repair preserves legacy rows and supports two customers holding the same symbol',async()=>{
  const db=await fixture();
  try{
    const before=(await db.query("select * from trade_management_truth where symbol='LEGACYUSDT'")).rows[0];
    await db.exec(migration);
    const after=(await db.query("select * from trade_management_truth where symbol='LEGACYUSDT'")).rows[0];
    for(const key of Object.keys(before))assert.deepEqual(after[key],before[key]);
    assert.equal(after.direction,null);assert.equal(after.quantity,null);
    await writeTruth(db,orderA,{p_direction:'buy',p_failed_stage:'SL_RECOVERY'});
    await writeTruth(db,orderB,{p_quantity:3});
    const rows=(await db.query("select * from trade_management_truth where symbol='BTCUSDT' order by account_id")).rows;
    assert.equal(rows.length,2);
    assert.deepEqual(rows.map(r=>[r.customer_id,r.account_id,r.execution_scope_key]),[[customerA,'demo-a',scopeA],[customerB,'demo-b',scopeB]]);
    assert.deepEqual(rows.map(r=>[r.side,r.direction,Number(r.qty),Number(r.quantity)]),[['long','long',2,2],['long','long',3,3]]);
    assert.equal(rows[0].failed_stage,'SL_RECOVERY');
    assert.equal((await db.query("select count(*)::int n from pg_proc where pronamespace='public'::regnamespace and proname='upsert_trade_management_truth'")).rows[0].n,1);
  }finally{await db.close();}
});

test('same-position truth rejects a different active order and permits the next trade only after closure',async()=>{
  const db=await fixture();
  try{
    await db.exec(migration);
    const ordersBefore=(await db.query('select * from execution_orders order by id')).rows;
    await writeTruth(db,orderA,{p_failed_stage:'PREVIOUS_STAGE'});
    const initial=(await db.query('select id from trade_management_truth where execution_order_id=$1',[orderA])).rows[0].id;
    await assert.rejects(writeTruth(db,orderNext),/another active or untracked order owns/);
    assert.equal((await db.query('select execution_order_id from trade_management_truth where id=$1',[initial])).rows[0].execution_order_id,orderA);
    await writeTruth(db,orderA,{p_status:'closed_tp',p_protection_status:'closed',p_quantity:0});
    await writeTruth(db,orderNext,{p_entry_price:120,p_quantity:4,p_sl_price:115});
    const next=(await db.query('select * from trade_management_truth where id=$1',[initial])).rows[0];
    assert.equal(next.execution_order_id,orderNext);
    assert.equal(Number(next.entry_price),120);assert.equal(Number(next.qty),4);
    assert.equal(next.failed_stage,null);
    assert.deepEqual((await db.query('select * from execution_orders order by id')).rows,ordersBefore);
  }finally{await db.close();}
});

test('ownership boundary, account identity checks and service-only RPC grants remain enforced',async()=>{
  const db=await fixture();
  try{
    await db.exec(migration);await writeTruth(db);
    for(const extra of [{p_provider:'bybit'},{p_environment:'demo'},{p_symbol:'ETHUSDT'},{p_direction:'short'},{p_status:null}]){
      await assert.rejects(writeTruth(db,orderA,extra),/owned execution order required|identity or status invalid/);
    }
    await assert.rejects(writeTruth(db,'10000000-0000-4000-8000-000000000099'),/owned execution order required/);
    await assert.rejects(db.query('update trade_management_truth set customer_id=$1 where execution_order_id=$2',[customerB,orderA]),/ownership is immutable/);
    for(const role of ['anon','authenticated']){
      await asRole(db,role,async()=>{
        await assert.rejects(db.query("select record_symbol_failure('BTCUSDT','binance','EXCHANGE_REJECT')"),/permission denied/);
        await assert.rejects(db.query("select record_symbol_failure('binance','BTCUSDT','EXCHANGE_REJECT','{}'::jsonb)"),/permission denied/);
        await assert.rejects(db.query(`select upsert_trade_management_truth($1,'binance','testnet','BTCUSDT','long','protected_native','protected_native',true,true,true)`,[orderA]),/permission denied/);
      });
    }
  }finally{await db.close();}
});

test('PostgREST-style position conflict list works without a predicate and preserves mapped execution identity',async()=>{
  const db=await fixture();
  try{
    await db.exec(migration);await writeTruth(db);
    await asRole(db,'service_role',()=>db.query(`insert into trade_management_truth(
      customer_id,account_id,execution_instance_id,credential_ref,execution_scope_key,
      provider,environment,symbol,side,qty,status,protection_status)
      values($1,'demo-a',$2,'opaque-a',$3,'binance','testnet','BTCUSDT','long',1,'protected_native','protected_native')
      on conflict(execution_scope_key,provider,environment,symbol,side)
      do update set qty=excluded.qty,status=excluded.status returning id`,[customerA,instanceA,scopeA]));
    const row=(await db.query('select execution_order_id,qty from trade_management_truth where execution_scope_key=$1',[scopeA])).rows[0];
    assert.equal(row.execution_order_id,orderA);assert.equal(Number(row.qty),1);
  }finally{await db.close();}
});

test('legacy and metadata-bearing quarantine calls resolve with shared counters and retained threshold policy',async()=>{
  const db=await fixture();
  try{
    await db.exec(migration);
    await asRole(db,'service_role',async()=>{
      await db.query("select record_symbol_failure('__COUNTER__','binance','EXCHANGE_REJECT')");
      await db.query("select record_symbol_failure(p_provider:='binance',p_symbol:='__COUNTER__',p_reason:='EXCHANGE_REJECT',p_metadata:='{\"evidence\":true}'::jsonb)");
      const before=(await db.query("select failure_count,occurrence_count,disabled_for_execution from problem_symbol_quarantine where symbol='__COUNTER__'")).rows[0];
      assert.deepEqual(before,{failure_count:2,occurrence_count:2,disabled_for_execution:false});
      await db.query("select record_symbol_failure('binance','__COUNTER__','EXCHANGE_REJECT','{}'::jsonb,3,15)");
      await db.query("select record_symbol_failure('__DEFAULT_REASON__','binance')");
    });
    const row=(await db.query("select * from problem_symbol_quarantine where symbol='__COUNTER__'")).rows[0];
    assert.equal(row.failure_count,3);assert.equal(row.occurrence_count,3);
    assert.equal(row.disabled_for_execution,true);assert.equal(row.disabled_for_repair,true);
    assert.equal(row.metadata.evidence,true);assert.ok(row.cooldown_until);
    assert.equal((await db.query("select reason from problem_symbol_quarantine where symbol='__DEFAULT_REASON__'")).rows[0].reason,'UNKNOWN_PROVIDER_FAILURE');
    assert.equal((await db.query("select to_regprocedure('public.record_symbol_failure(text,text,text,jsonb)') name")).rows[0].name,null);
  }finally{await db.close();}
});
