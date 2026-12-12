import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {customerReleaseDatabase} from './support/customerReleaseDatabase.ts';

function sqlFunction(source:string,name:string){
 const start=source.search(new RegExp('create(?: or replace)? function public\\.'+name+'\\s*\\(','i'));
 assert.ok(start>=0,name);const body=source.indexOf('$$',start),end=source.indexOf('$$;',body+2);
 assert.ok(end>body,name);return source.slice(start,end+3);
}
test('Cell47 customer migration patches the actual prior native functions after the shared customer release migration',async()=>{
 const db=await customerReleaseDatabase();
 try{
  await db.exec(`create table prop_profit_cycles(id uuid primary key);
   create table account_observed_risk_tracking(execution_account_id uuid);
   alter table account_live_permissions add authorized_at timestamptz;
   alter table customer_system_certification_runs add strategy_id text,add strategy_version text;`);
  const admin=await readFile('supabase/migrations/20261208120000_cell47_crypto_prop.sql','utf8');
  const native=await readFile('supabase/migrations/20261208130000_cell47_execution_authority.sql','utf8');
  await db.exec(sqlFunction(admin,'admin_set_cell47_account_controls'));
  for(const name of ['enqueue_cell47_mt5_entry','claim_cell47_mt5_command','queue_cell47_mt5_harvest'])await db.exec(sqlFunction(native,name));
  await db.exec(await readFile('supabase/migrations/20261212131000_cell47_customer_execution_scope.sql','utf8'));
  const definitions=(await db.query<{name:string;definition:string}>(`select proname name,pg_get_functiondef(p.oid) definition from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and proname in('admin_set_cell47_account_controls','enqueue_cell47_mt5_entry','claim_cell47_mt5_command','queue_cell47_mt5_harvest')`)).rows;
  assert.equal(definitions.length,4);
  const byName=Object.fromEntries(definitions.map(r=>[r.name,r.definition]));
  assert.match(byName.admin_set_cell47_account_controls,/cell47_customer_selection_valid/);
  assert.match(byName.admin_set_cell47_account_controls,/next_mode:='PERSONAL'/);
  assert.match(byName.enqueue_cell47_mt5_entry,/cell47_live_entry_authorized\(a.id,i.signal->>'engine',s.equity,risk_pct\)/);
  assert.match(byName.claim_cell47_mt5_command,/cell47_live_entry_authorized/);
  assert.match(byName.claim_cell47_mt5_command,/s.captured_at between clock_timestamp\(\)-interval '45 seconds'/);
  assert.match(byName.queue_cell47_mt5_harvest,/environment in\('demo','live'\)/);
 }finally{await db.close();}
});
