import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const predecessor=await readFile('supabase/migrations/20261216024006_bounded_runtime_data_retention.sql','utf8');
const migration=await readFile('supabase/migrations/20261216044750_bounded_monitor_retention_lookup.sql','utf8');
const baseline=predecessor.slice(predecessor.indexOf('create schema if not exists hashibot_private;'),predecessor.indexOf('create function hashibot_private.runtime_retention_sweep('));
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const zero='00000000-0000-0000-0000-000000000000';
const customer='11111111-1111-4111-8111-111111111111';
const otherCustomer='22222222-2222-4222-8222-222222222222';

async function fixture(){
 const db=new PGlite();
 await db.exec(`
  create role anon;create role authenticated;create role service_role bypassrls;
  create table execution_monitor_heartbeats(id uuid primary key,provider text,environment text,
   account_id text,customer_id uuid,execution_scope_key text,started_at timestamptz,metadata jsonb);
  create index monitor_provider_started on execution_monitor_heartbeats(provider,environment,started_at desc);
  create index monitor_scope_started on execution_monitor_heartbeats(execution_scope_key,started_at desc);
  create table candles(id uuid primary key,timeframe text,open_time timestamptz);
  create table execution_account_runtime_proof(id int primary key,account_state jsonb);
  create table execution_orders(id int primary key,status text);
  create table account_closed_provider_outcomes(id int primary key,net_pnl numeric);
  create table commerce_payment_attempts(id int primary key,status text);
  create table restaurant_orders(id int primary key,status text);
  insert into execution_account_runtime_proof values(1,'{"equity":1001,"margin":10,"positions":[{"symbol":"BTCUSDT","quantity":1}]}');
  insert into execution_orders values(1,'protected_native');
  insert into account_closed_provider_outcomes values(1,12.50);
  insert into commerce_payment_attempts values(1,'SUCCEEDED');
  insert into restaurant_orders values(1,'paid');
 `);
 await db.exec(baseline);
 return db;
}
async function page(db,execute,batch=1000){return(await db.query("select hashibot_private.runtime_retention_page('execution_monitor_heartbeats',$1,$2) result",[execute,batch])).rows[0].result;}
async function ids(db){return(await db.query('select id::text id from execution_monitor_heartbeats order by id')).rows.map(x=>x.id);}
async function financial(db){const tables=['execution_account_runtime_proof','execution_orders','account_closed_provider_outcomes','commerce_payment_attempts','restaurant_orders'];return Object.fromEntries(await Promise.all(tables.map(async table=>[table,(await db.query(`select * from ${table} order by id`)).rows])));}
function nodes(plan){return[plan,...(plan.Plans??[]).flatMap(nodes)];}

test('forward migration preserves API identity, performs no cleanup and refuses a changed predecessor',async()=>{
 const db=await fixture();try{
  await db.exec(`insert into execution_monitor_heartbeats values('${uuid(1)}','bybit','demo',null,null,null,now()-interval '90 days','{}')`);
  const before=(await db.query("select 'hashibot_private.runtime_retention_page(text,boolean,integer)'::regprocedure::oid oid")).rows[0].oid;
  await db.exec(migration);
  assert.equal((await db.query("select 'hashibot_private.runtime_retention_page(text,boolean,integer)'::regprocedure::oid oid")).rows[0].oid,before);
  assert.deepEqual(await ids(db),[uuid(1)]);
  assert.equal((await db.query('select count(*) n from hashibot_private.runtime_retention_cursors')).rows[0].n,0);
  await assert.rejects(db.exec(migration),/RETENTION_PREDECESSOR_SOURCE_MISMATCH/);
 }finally{await db.close();}
});

test('mixed exact scopes retain latest ties, null distinctions, fresh evidence and unknown chronology',async()=>{
 const db=await fixture();try{
  const rows=[
   [1,'bybit','demo',null,null,null,40],[2,'bybit','demo',null,null,null,30],[3,'bybit','demo',null,null,null,30],
   [4,'bybit','demo','',null,null,50],[5,'bybit','demo','',null,null,45],
   [6,'bybit','demo',null,null,'',60],[7,'bybit','demo',null,null,'',55],
   [8,'bybit','demo',null,zero,null,70],[9,'bybit','demo',null,zero,null,65],
   [10,'bybit','demo','owned',customer,'scope',80],[11,'bybit','demo','owned',customer,'scope',75],
   [12,'bybit','demo','owned',otherCustomer,'scope',90],[13,'bybit','demo','owned',otherCustomer,'scope',85],
   [14,'bybit','live','owned',customer,'scope',100],[15,'bybit','live','owned',customer,'scope',95],
   [16,'unrelated-provider','live',null,null,null,900],
   [17,'binance','testnet','current',customer,'current',20],[18,'binance','testnet','current',customer,'current',2],
   [19,'bybit','demo',null,null,'unknown-clock',20],[20,'bybit','demo',null,null,'unknown-clock',null],
   [21,'bybit',null,null,null,null,20],[22,'bybit',null,null,null,null,10],
  ];
  // One transaction fixes now(), so tied timestamps really are equal.
  await db.exec('begin');
  for(const [id,provider,environment,account,owner,scope,age] of rows)await db.query(
   "insert into execution_monitor_heartbeats values($1,$2,$3,$4,$5,$6,now()-make_interval(days=>$7),$8)",
   [uuid(id),provider,environment,account,owner,scope,age,{row:id,equity:1000+id,protection:'observed'}]);
  await db.exec('commit');
  const before=await financial(db),retained=[2,3,5,7,9,11,13,15,16,18,19,20,21,22].map(uuid);
  const retainedPayload=(await db.query('select id,metadata from execution_monitor_heartbeats where id=any($1::uuid[]) order by id',[retained])).rows;
  await db.exec(migration);
  const dry=await page(db,false,4);assert.equal(dry.rows_scanned,4);assert.equal(dry.rows_deleted,0);
  assert.equal((await db.query('select count(*) n from hashibot_private.runtime_retention_cursors')).rows[0].n,0);
  for(let i=0;i<8;i++){
   const r=await page(db,true,4);
   assert.ok(r.rows_scanned<=4&&r.rows_deleted<=r.rows_scanned&&r.latest_scope_lookups<=4);
   if(r.cycle_complete)break;
   assert.ok(i<7,'bounded cursor must finish the complete source cycle');
  }
  assert.deepEqual(await ids(db),retained);
  assert.deepEqual((await db.query('select id,metadata from execution_monitor_heartbeats order by id')).rows,retainedPayload);
  assert.deepEqual(await financial(db),before);
 }finally{await db.close();}
});

test('real PostgreSQL plan bounds legacy47655-row cleanup to one page and two indexed scope lookups',async()=>{
 const db=await fixture();try{
  await db.exec(`insert into execution_monitor_heartbeats
   select ('00000000-0000-4000-8000-'||lpad(g::text,12,'0'))::uuid,
    case when g%2=1 or g>47650 then 'bybit' else 'binance' end,
    case when g%2=1 or g>47650 then 'demo' else 'testnet' end,
    null,null,null,now()-interval '14 days'-g*interval '1 second',jsonb_build_object('row',g)
   from generate_series(1,47655) g`);
  await db.exec(migration);await db.exec('analyze execution_monitor_heartbeats');
  const groups=(await db.query('select provider,count(*) n from execution_monitor_heartbeats group by provider order by provider')).rows;
  assert.deepEqual(groups,[{provider:'binance',n:23825},{provider:'bybit',n:23830}]);
  const query=migration.match(/sql:=\$query\$([\s\S]*?)\$query\$;/)[1];
  const removed=migration.match(/sql:=sql\|\|\$query\$(,removed[\s\S]*?)\$query\$;/)[1];
  await db.exec('begin');
  const explained=(await db.query('explain(analyze,buffers,format json) '+query+removed,[zero,1000])).rows[0]['QUERY PLAN'];
  await db.exec('rollback');
  const allNodes=nodes(explained[0].Plan),lookups=allNodes.filter(p=>p['Index Name']==='execution_monitor_heartbeats_retention_scope_idx');
  assert.equal(lookups.length,1,JSON.stringify(explained));
  assert.equal(lookups[0]['Actual Loops'],2,JSON.stringify(lookups));
  assert.equal(lookups[0]['Actual Rows'],1,JSON.stringify(lookups));
  assert.equal(allNodes.filter(p=>p['Node Type']==='Seq Scan'&&p['Relation Name']==='execution_monitor_heartbeats').length,0,JSON.stringify(explained));
  const inputPage=allNodes.find(p=>p['Node Type']==='Limit'&&p['Subplan Name']==='CTE page');
  assert.equal(inputPage?.['Actual Rows'],1000,JSON.stringify(explained));
  const dry=await page(db,false,1000);assert.equal(dry.rows_scanned,1000);assert.equal(dry.latest_scope_lookups,2);assert.equal(dry.rows_matched,998);
  const actual=await page(db,true,1000);assert.equal(actual.rows_deleted,998);assert.equal(actual.rows_scanned,1000);assert.equal(actual.latest_scope_lookups,2);
  assert.equal((await db.query('select count(*) n from execution_monitor_heartbeats')).rows[0].n,46657);
  assert.deepEqual((await db.query('select id::text id from execution_monitor_heartbeats order by id limit 2')).rows.map(r=>r.id),[uuid(1),uuid(2)]);
  await mkdir('.tmp/bounded-monitor-retention',{recursive:true});
  await writeFile('.tmp/bounded-monitor-retention/explain.json',JSON.stringify({engine:'PGlite PostgreSQL',version:(await db.query('select version() version')).rows[0].version,fixtureRows:47655,groups,explainAnalyze:explained,dryRun:dry,executedPage:actual},null,2)+'\n');
 }finally{await db.close();}
});

test('other retention targets, private permissions, argument bounds and absent-table behavior survive',async()=>{
 const db=await fixture();try{
  await db.exec(`insert into candles values('${uuid(1)}','1h',now()-interval '40 days'),('${uuid(2)}','4h',now()-interval '40 days')`);
  await db.exec(migration);
  const r=(await db.query("select hashibot_private.runtime_retention_page('candles',true,10) result")).rows[0].result;
  assert.equal(r.rows_deleted,1);assert.deepEqual((await db.query('select id::text id from candles')).rows,[{id:uuid(2)}]);
  for(const batch of [null,0,5001])await assert.rejects(page(db,true,batch),/RETENTION_ARGUMENT_INVALID/);
  await assert.rejects(page(db,null,10),/RETENTION_ARGUMENT_INVALID/);
  await assert.rejects(db.query("select hashibot_private.runtime_retention_page('execution_orders',true,10)"),/RETENTION_TARGET_NOT_APPROVED/);
  for(const role of ['anon','authenticated','service_role']){
   await db.exec(`set role ${role}`);
   try{await assert.rejects(db.query('select hashibot_private.runtime_monitor_retention_page(true,10)'),/permission denied/);}
   finally{await db.exec('reset role');}
  }
  await db.exec('drop table execution_monitor_heartbeats');
  assert.equal((await page(db,true,10)).reason,'TABLE_ABSENT');
 }finally{await db.close();}
});
