import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const migration=await readFile('supabase/migrations/20261216120102_connected_account_read_only_inspection.sql','utf8');
const customer='11111111-1111-4111-8111-111111111111',instance='22222222-2222-4222-8222-222222222222',credential='33333333-3333-4333-8333-333333333333',other='44444444-4444-4444-8444-444444444444';
const scope=`${customer}:bybit:native:${instance}`;
const pins=[customer,'bybit','native','demo',instance,credential,scope];
const query='select * from public.inspect_execution_account_credentials($1,$2,$3,$4,$5,$6,$7)';
async function fixture(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create schema vault;
 create function auth.role() returns text language sql stable as $$select nullif(current_setting('request.jwt.claim.role',true),'')$$;
 grant usage on schema public,auth to anon,authenticated,service_role;
 create table connected_execution_accounts(customer_id uuid,provider text,account_id text,environment text,execution_instance_id uuid,credential_ref text,enabled boolean,execution_enabled boolean,monitor_enabled boolean);
 create table vault.decrypted_secrets(id uuid,decrypted_secret text);`);
 await db.query('insert into connected_execution_accounts values($1,$2,$3,$4,$5,$6,false,false,false)',pins.slice(0,6));
 await db.query('insert into vault.decrypted_secrets values($1,$2)',[credential,JSON.stringify({api_key:'fixture-key',api_secret:'fixture-secret'})]);
 await db.exec(migration);
 return db;
}
async function role(db,name,claim,fn){
 await db.exec(`set role ${name}`);await db.query("select set_config('request.jwt.claim.role',$1,false)",[claim]);
 try{return await fn();}finally{await db.exec('reset role');}
}

test('separate service-only inspection reads an exact disabled identity without changing activation or normal execution RPC',async()=>{
 const db=await fixture();try{
  const before=(await db.query('select to_jsonb(a) as row from connected_execution_accounts a')).rows;
  const result=await role(db,'service_role','service_role',()=>db.query(query,pins));
  assert.deepEqual(result.rows,[{api_key:'fixture-key',api_secret:'fixture-secret'}]);
  assert.deepEqual((await db.query('select to_jsonb(a) as row from connected_execution_accounts a')).rows,before);
  const original=await readFile('supabase/migrations/20260722001000_phase5c_execution_account_ownership.sql','utf8');
  const start=original.indexOf('CREATE OR REPLACE FUNCTION public.resolve_execution_account_credentials('),end=original.indexOf('CREATE OR REPLACE FUNCTION public.assert_execution_ownership_immutable',start);
  await db.exec(original.slice(start,end));
  const trading=await role(db,'service_role','service_role',()=>db.query('select * from public.resolve_execution_account_credentials($1,$2,$3,$4,$5)',[customer,'bybit','native',instance,credential]));
  assert.deepEqual(trading.rows,[],'normal execution credential RPC must still reject disabled account');
 }finally{await db.close();}
});

test('anonymous, customer and missing service claims cannot inspect any credential',async()=>{
 const db=await fixture();try{
  for(const actor of ['anon','authenticated'])await assert.rejects(role(db,actor,actor,()=>db.query(query,pins)),/permission denied/);
  await assert.rejects(role(db,'service_role','',()=>db.query(query,pins)),/SERVICE_ROLE_REQUIRED/);
  await assert.rejects(role(db,'service_role','authenticated',()=>db.query(query,pins)),/SERVICE_ROLE_REQUIRED/);
  const grants=await db.query("select has_function_privilege('anon','public.inspect_execution_account_credentials(uuid,text,text,text,uuid,text,text)','EXECUTE') as anon,has_function_privilege('authenticated','public.inspect_execution_account_credentials(uuid,text,text,text,uuid,text,text)','EXECUTE') as customer");
  assert.deepEqual(grants.rows,[{anon:false,customer:false}]);
 }finally{await db.close();}
});

test('every identity pin, ambiguity and credential rotation fail closed before any other account secret can be read',async()=>{
 const db=await fixture();try{
  const cases=[
   [other,'bybit','native','demo',instance,credential,`${other}:bybit:native:${instance}`],
   [customer,'binance','native','testnet',instance,credential,`${customer}:binance:native:${instance}`],
   [customer,'bybit','other','demo',instance,credential,`${customer}:bybit:other:${instance}`],
   [customer,'bybit','native','live',instance,credential,scope],
   [customer,'bybit','native','demo',other,credential,`${customer}:bybit:native:${other}`],
   [customer,'bybit','native','demo',instance,other,scope],
   [...pins.slice(0,6),'wrong-scope'],[...pins.slice(0,5),null,scope],
  ];
  for(const input of cases)await assert.rejects(role(db,'service_role','service_role',()=>db.query(query,input)),/INSPECTION_ACCOUNT_(SCOPE|PINS)_REQUIRED/);
  await db.exec('insert into connected_execution_accounts select * from connected_execution_accounts');
  await assert.rejects(role(db,'service_role','service_role',()=>db.query(query,pins)),/INSPECTION_ACCOUNT_SCOPE_REQUIRED/);
  await db.exec('delete from connected_execution_accounts where ctid in(select ctid from connected_execution_accounts limit 1)');
  await db.query('update connected_execution_accounts set credential_ref=$1',[other]);
  await assert.rejects(role(db,'service_role','service_role',()=>db.query(query,pins)),/INSPECTION_ACCOUNT_SCOPE_REQUIRED/);
  await assert.rejects(role(db,'service_role','service_role',()=>db.query(query,[...pins.slice(0,5),other,scope])),/INSPECTION_CREDENTIAL_UNAVAILABLE/);
 }finally{await db.close();}
});
