import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const original=await readFile('supabase/migrations/20261218020400_market_evidence.sql','utf8');
const migration=await readFile('supabase/migrations/20261219000000_market_cooldown_merge.sql','utf8');
const row=async(db,sql,args=[]) => (await db.query(sql,args)).rows[0];
async function fixture(apply=true){
 const db=new PGlite();
 await db.exec(`
  create role anon;create role authenticated;create role service_role;
  create schema auth;create schema hashibot_private;
  create function auth.role() returns text language sql stable as $$select nullif(current_setting('fixture.role',true),'')$$;
  grant usage on schema auth to anon,authenticated,service_role;
  create table ai_opportunity_roster(source_symbol text primary key);
  insert into ai_opportunity_roster values('BTCUSDT');
  select set_config('fixture.role','service_role',false);
 `);
 // Use the real predecessor tables, functions, checks and grants. The remaining
 // predecessor statements patch unrelated publication/account functions.
 await db.exec(original.slice(0,original.indexOf('create or replace function pg_temp.patch_original')));
 if(apply)await db.exec(migration);
 return db;
}
const save=(db,receipt,windows={})=>db.query('select public.save_ai_market_context($1::jsonb,$2::jsonb)',
 [JSON.stringify(windows),JSON.stringify(receipt?{BYBIT:receipt}:{})]);
const health=db=>row(db,'select * from hashibot_private.ai_market_health where venue=\'BYBIT\'');
const now=async db=>Number((await row(db,'select floor(extract(epoch from clock_timestamp())*1000)::bigint value')).value);
const healthy=(at,calls={kline:3})=>({status:'PRIMARY_HEALTHY',calls,weight:Object.values(calls).reduce((a,b)=>a+b,0),blockedUntil:0,failures:0,reason:null,lastGood:at});
const failure=(at,extra={})=>({...healthy(at-1000,{kline:2}),status:'DEGRADED',blockedUntil:at+600000,failures:4,reason:'MARKET_RATE_LIMIT',...extra});

test('real predecessor loses an active cooldown; forward UPSERT protects it from a delayed healthy receipt and retains additive accounting',async()=>{
 const db=await fixture(false);try{
  const at=await now(db),held=failure(at),ok=healthy(at+1000);
  await db.exec('begin');await save(db,held);await save(db,ok);
  assert.equal((await health(db)).receipt.blockedUntil,0,'reproduce the uncoordinated predecessor overwrite');
  await db.exec('rollback');
  await db.exec(migration);await save(db,held);await save(db,ok);
  const stored=await health(db);
  assert.equal(stored.status,'DEGRADED');assert.equal(stored.receipt.status,'DEGRADED');
  assert.equal(stored.receipt.blockedUntil,held.blockedUntil);assert.equal(stored.receipt.failures,4);
  assert.equal(stored.receipt.reason,'MARKET_RATE_LIMIT');assert.equal(stored.receipt.lastGood,ok.lastGood);
  assert.equal(Number(stored.calls),5);assert.equal(Number(stored.weight),5);
  assert.deepEqual(stored.receipt.calls,{kline:3},'receipt keeps this write\'s endpoint delta while table totals accumulate');
 }finally{await db.close();}
});

test('shorter and longer out-of-order failures retain the longest active hold, its reason, maximum failures and unavailable status',async()=>{
 const db=await fixture();try{
  const at=await now(db),long=failure(at,{status:'UNAVAILABLE',reason:'MARKET_ACCESS_DENIED'});
  await save(db,long);
  await save(db,failure(at,{blockedUntil:at+60000,failures:7,reason:'MARKET_RATE_LIMIT'}));
  let stored=await health(db);
  assert.equal(stored.receipt.blockedUntil,long.blockedUntil);assert.equal(stored.receipt.failures,7);
  assert.equal(stored.receipt.reason,'MARKET_ACCESS_DENIED');assert.equal(stored.status,'UNAVAILABLE');
  const longer=failure(at,{blockedUntil:at+900000,failures:5,reason:'MARKET_RATE_LIMIT'});
  await save(db,longer);stored=await health(db);
  assert.equal(stored.receipt.blockedUntil,longer.blockedUntil);assert.equal(stored.receipt.failures,7);
  assert.equal(stored.receipt.reason,'MARKET_RATE_LIMIT');assert.equal(stored.status,'UNAVAILABLE');
  assert.equal(stored.receipt.status,'UNAVAILABLE');
  await save(db,healthy(at+2000,{}));stored=await health(db);
  assert.equal(stored.receipt.blockedUntil,longer.blockedUntil);assert.equal(stored.receipt.failures,7);
  assert.equal(Number(stored.calls),6);assert.equal(Number(stored.weight),6,'zero-call final checkpoints do not count an earlier request twice');
 }finally{await db.close();}
});

test('expired cooldowns recover normally and a subsequent real provider failure opens a new hold',async()=>{
 const db=await fixture();try{
  const at=await now(db),ok=healthy(at);
  await save(db,failure(at,{blockedUntil:at-1,status:'UNAVAILABLE',reason:'MARKET_ACCESS_DENIED'}));
  await save(db,ok);let stored=await health(db);
  assert.equal(stored.status,'PRIMARY_HEALTHY');assert.deepEqual(stored.receipt,ok);
  const renewed=failure(at,{blockedUntil:at+60000,failures:1});
  await save(db,renewed);stored=await health(db);
  assert.equal(stored.status,'DEGRADED');assert.deepEqual(stored.receipt,renewed);
 }finally{await db.close();}
});

test('health merge keeps monotonic native windows, roster scope, schema and idempotent migration behavior',async()=>{
 const db=await fixture();try{
  const at=await now(db),held=failure(at);
  const window=open=>({open,rows:Array.from({length:61},(_,i)=>[String(open-i*300000),'100','101','99','100','10','1000'])});
  await save(db,held,{'BYBIT:BTCUSDT:5m':window(300000)});
  await save(db,null,{'BYBIT:BTCUSDT:5m':window(600000),'BYBIT:ETHUSDT:5m':window(600000)});
  await save(db,null,{'BYBIT:BTCUSDT:5m':window(300000)});
  assert.deepEqual((await db.query('select * from hashibot_private.ai_market_windows')).rows,
   [{key:'BYBIT:BTCUSDT:5m',snapshot:window(600000)}]);
  const before=await health(db);await db.exec(migration);assert.deepEqual(await health(db),before);
  assert.equal((await row(db,"select prosecdef from pg_proc where oid='public.save_ai_market_context(jsonb,jsonb)'::regprocedure")).prosecdef,true);
 }finally{await db.close();}
});

test('only the service role can save; both SQL grants and the JWT role guard remain in force',async()=>{
 const db=await fixture();try{
  for(const role of ['anon','authenticated']){
   await db.exec(`set role ${role}`);
   await db.query("select set_config('fixture.role',$1,false)",[role]);
   await assert.rejects(save(db,healthy(0)),/permission denied/);
   await db.exec('reset role');
  }
  await assert.rejects(save(db,healthy(0)),/MARKET_SCOPE_INVALID/,'function owner still needs the service claim');
  await db.exec('set role service_role');
  await db.query("select set_config('fixture.role','service_role',false)");
  await save(db,healthy(0));await db.exec('reset role');
  assert.equal((await health(db)).status,'PRIMARY_HEALTHY');
  const acl=await row(db,"select has_function_privilege('anon','public.save_ai_market_context(jsonb,jsonb)','execute') anon,has_function_privilege('authenticated','public.save_ai_market_context(jsonb,jsonb)','execute') authenticated,has_function_privilege('service_role','public.save_ai_market_context(jsonb,jsonb)','execute') service_role");
  assert.deepEqual(acl,{anon:false,authenticated:false,service_role:true});
 }finally{await db.close();}
});
