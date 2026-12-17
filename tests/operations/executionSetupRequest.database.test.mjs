import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir,mkdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {build} from 'esbuild';
import {PGlite} from '@electric-sql/pglite';

const names=(await readdir('supabase/migrations')).filter(name=>name.endsWith('_hashibot_requested_execution_preferences.sql'));
assert.equal(names.length,1);
const migration=await readFile(`supabase/migrations/${names[0]}`,'utf8');
const predecessor=await readFile('supabase/migrations/20260926210000_phase_h_completion.sql','utf8');
const tableSql=predecessor.match(/create table if not exists public\.additional_account_requests\([\s\S]*?\);/)[0];
const owner='11111111-1111-4111-8111-111111111111',customer='22222222-2222-4222-8222-222222222222',other='33333333-3333-4333-8333-333333333333',shared='44444444-4444-4444-8444-444444444444';
const personal={provider:'BYBIT',mode:'PERSONAL',environment:'demo',stage:null,firm_preset:null};
const prop={provider:'MT5',mode:'PROP',environment:'demo',stage:'VERIFICATION',firm_preset:'FTMO_TWO_STEP'};
const stored=input=>({version:'setup-request/v1',status:'REQUESTED',...input});
async function asRole(db,role,actor,run){
 await db.exec(`set role ${role}`);await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({role,sub:actor})]);
 try{return await run();}finally{await db.exec('reset role');await db.query("select set_config('request.jwt.claims','{}',false)");}
}
async function fixture(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
  create schema auth;create schema storage;create schema hashibot_private;
  create function auth.uid()returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claims',true)::jsonb->>'sub','')::uuid$$;
  create function auth.role()returns text language sql stable as $$select current_setting('request.jwt.claims',true)::jsonb->>'role'$$;
  grant usage on schema auth to authenticated,service_role;
  create table auth.users(id uuid primary key,email text);
  insert into auth.users values('${owner}','owner@example.test'),('${customer}','customer@example.test'),('${other}','other@example.test'),('${shared}','shared@example.test');
  create table profiles(id uuid primary key,role text,preferences jsonb);
  insert into profiles values('${shared}','admin','{"restaurant":"preserve"}');
  create function handle_new_user()returns trigger language plpgsql as $$begin return new;end$$;
  create trigger on_auth_user_created after insert on auth.users for each row execute function handle_new_user();
  create function is_admin()returns boolean language sql stable as $$select exists(select 1 from profiles where id=auth.uid() and role='admin')$$;
  create table hashibot_profiles(id uuid primary key references auth.users(id),role text);
  insert into hashibot_profiles values('${owner}','admin'),('${customer}','user'),('${other}','user');
  grant select on hashibot_profiles to service_role;
  create function is_hashibot_admin()returns boolean language sql stable security definer set search_path=public as $$select exists(select 1 from hashibot_profiles where id=auth.uid() and role='admin')$$;
  create function is_hashibot_member()returns boolean language sql stable security definer set search_path=public as $$select exists(select 1 from hashibot_profiles where id=auth.uid())$$;
  create table menu_items(id int primary key,image_url text);insert into menu_items values(1,'https://beirut.example/storage/menu.jpg');
  create table orders(id int primary key,profile_id uuid);insert into orders values(1,'${shared}');
  create table storage.objects(id int primary key,name text);insert into storage.objects values(1,'menu.jpg');
  create table connected_execution_accounts(id uuid primary key);create table phase_h_entitlements(id uuid primary key);
 `);
 await db.exec(tableSql);
 await db.exec(`alter table additional_account_requests add constraint hashibot_additional_account_requests_member_fk foreign key(customer_id)references hashibot_profiles(id);
  alter table additional_account_requests enable row level security;
  create policy additional_account_owner_read on additional_account_requests for select to authenticated using(customer_id=auth.uid() or is_hashibot_admin());
  create policy hashibot_application_member on additional_account_requests as restrictive for all to authenticated using(is_hashibot_member()) with check(is_hashibot_member());
  grant select on additional_account_requests to authenticated;grant all on additional_account_requests to service_role;
 `);
 return db;
}
async function protectedSnapshot(db){
 const value={};
 for(const table of ['auth.users','profiles','hashibot_profiles','menu_items','orders','storage.objects','connected_execution_accounts','phase_h_entitlements'])value[table]=(await db.query(`select to_jsonb(t) row from ${table} t order by id`)).rows;
 value.policies=(await db.query("select * from pg_policies where tablename='additional_account_requests' order by policyname")).rows;
 value.authTriggers=(await db.query("select pg_get_triggerdef(oid) definition from pg_trigger where tgrelid='auth.users'::regclass and not tgisinternal order by tgname")).rows;
 value.sharedHelpers=(await db.query("select proname,pg_get_functiondef(oid) definition from pg_proc where proname in('handle_new_user','is_admin') order by proname")).rows;
 return value;
}
const request=(db,id,input)=>db.query('select request_hashibot_execution_setup($1,$2::jsonb) result',[id,JSON.stringify(input)]).then(result=>result.rows[0].result);

test('requested preferences are durable and repeated pending selections reuse one atomic row without changing shared or financial state',async()=>{
 const db=await fixture();try{
  await db.query('insert into additional_account_requests(customer_id,provider)values($1,$2)',[customer,'BYBIT']);
  const before=await protectedSnapshot(db);
  await db.exec(migration);await db.exec(migration);
  assert.equal((await db.query('select requested_preferences from additional_account_requests')).rows[0].requested_preferences,null,'historical provider-only rows are not guessed');
  await asRole(db,'service_role',owner,async()=>{
   const first=await request(db,customer,stored(prop));assert.equal(first.state,'AWAITING_ENTITLEMENT');assert.equal(first.reused,false);assert.deepEqual(first.requested_preferences,stored(prop));
   const repeats=await Promise.all(Array.from({length:8},()=>request(db,customer,stored(prop))));
   assert.ok(repeats.every(row=>row.id===first.id&&row.reused));
   for(const state of ['AWAITING_SLOT','READY_FOR_SETUP']){
    await db.query('update additional_account_requests set state=$1 where id=$2',[state,first.id]);
    const again=await request(db,customer,stored(prop));assert.equal(again.id,first.id);assert.equal(again.state,state);
   }
   const changed=await request(db,customer,stored({...prop,stage:'FUNDED'}));assert.notEqual(changed.id,first.id);
   const another=await request(db,other,stored(prop));assert.notEqual(another.id,first.id);
   await assert.rejects(db.query('insert into additional_account_requests(customer_id,provider,requested_preferences)values($1,$2,$3)',[customer,'MT5',JSON.stringify(stored(prop))]),error=>error.code==='23505');
   await db.query("update additional_account_requests set state='CANCELLED' where id=$1",[first.id]);
   assert.notEqual((await request(db,customer,stored(prop))).id,first.id,'an explicitly cancelled request can be requested again');
  });
  assert.deepEqual(await protectedSnapshot(db),before);
  await asRole(db,'authenticated',customer,async()=>{
   assert.ok((await db.query('select customer_id from additional_account_requests')).rows.every(row=>row.customer_id===customer));
   await assert.rejects(request(db,customer,stored(personal)),error=>error.code==='42501');
   await assert.rejects(db.query('insert into additional_account_requests(customer_id,provider)values($1,$2)',[customer,'BYBIT']),error=>error.code==='42501');
  });
  await asRole(db,'authenticated',shared,async()=>assert.equal((await db.query('select * from additional_account_requests')).rows.length,0));
 }finally{await db.close();}
});

test('SQL rejects invalid modes, unknown fields, secrets, approval claims and excluded shared identities',async()=>{
 const db=await fixture();try{
  await db.exec(migration);const before=await protectedSnapshot(db);
  const invalid=[null,{},[],stored({...personal,provider:'TELEGRAM'}),stored({...personal,environment:'testnet'}),stored({...personal,mode:'PROP'}),stored({...prop,provider:'BYBIT'}),stored({...prop,firm_preset:'UNKNOWN'}),stored({...prop,firm_preset:'FTMO_INSTANT'}),stored({...personal,stage:'FUNDED'}),{...stored(personal),status:'APPROVED'},{...stored(personal),role:'admin'},{...stored(personal),execution_enabled:true},{...stored(personal),apiSecret:'must-not-be-stored'}];
  await asRole(db,'service_role',owner,async()=>{
   for(const input of invalid)await assert.rejects(request(db,customer,input),/INVALID_SETUP_PREFERENCES/);
   await assert.rejects(request(db,shared,stored(personal)),/HASHIBOT_ACCOUNT_REQUIRED/);
   await assert.rejects(db.query('insert into additional_account_requests(customer_id,provider,requested_preferences)values($1,$2,$3)',[customer,'BYBIT',JSON.stringify({...stored(personal),approved:true})]),error=>error.code==='23514');
   const variants=[personal,{...personal,provider:'BINANCE',environment:'testnet'},prop,{...prop,firm_preset:'FTMO_INSTANT',stage:'INSTANT'},{...prop,provider:'BYBIT',firm_preset:'CFT_BYBIT_2STEP'},{...prop,provider:'BYBIT',firm_preset:'HYRO_BYBIT_2STEP',environment:'live',stage:'FUNDED'}];
   for(const input of variants)assert.deepEqual((await request(db,customer,stored(input))).requested_preferences,stored(input));
  });
  assert.deepEqual(await protectedSnapshot(db),before);
  assert.equal((await db.query('select count(*)::int n from additional_account_requests')).rows[0].n,6);
 }finally{await db.close();}
});

test('actual Edge handler binds requested setup to its current member, validates fields and cannot elevate customer trading authority',async()=>{
 const db=await fixture(),prior={Deno:globalThis.Deno,client:globalThis.__executionSetupService};
 try{
  await db.exec(migration);let handler,rpcCalls=0;
  const identities={customer:{id:customer,user_metadata:{role:'admin'}},other:{id:other},admin:{id:owner},shared:{id:shared}};
  globalThis.__executionSetupService={
   auth:{getUser:async token=>({data:{user:identities[token]??null}})},
   from(table){assert.equal(table,'hashibot_profiles');let id;const query={select(){return query},eq(column,value){assert.equal(column,'id');id=value;return query},async maybeSingle(){return{data:(await db.query('select role from hashibot_profiles where id=$1',[id])).rows[0]??null}}};return query},
   async rpc(name,args){assert.equal(name,'request_hashibot_execution_setup');rpcCalls++;try{return{data:await request(db,args.p_customer,args.p_preferences)}}catch(error){return{error:{message:error.message}}}}
  };
  globalThis.Deno={env:{get:()=>''},serve:value=>{handler=value}};
  await mkdir('.tmp/operations-http',{recursive:true});const outfile=`.tmp/operations-http/execution-request-${crypto.randomUUID()}.mjs`;
  await build({entryPoints:['supabase/functions/phase-h-authority/index.ts'],outfile,bundle:true,platform:'node',format:'esm',logLevel:'silent',plugins:[{name:'request-service',setup(b){b.onResolve({filter:/^(npm:|jsr:)/},args=>({path:args.path,namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path.includes('supabase-js')?'export const createClient=()=>globalThis.__executionSetupService;':'export {};',loader:'js'}))}}]});
  await import(pathToFileURL(resolve(outfile)).href);
  const call=async(token,body)=>{const response=await handler(new Request('https://fixture.invalid/phase-h-authority',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify(body)}));return{status:response.status,body:await response.json()}};
  await asRole(db,'service_role',owner,async()=>{
   const input={action:'request_additional_account',preferences:prop};
   const first=await call('customer',{...input,customer_id:other});assert.equal(first.status,201);assert.deepEqual(first.body.data.requested_preferences,stored(prop));
   const repeat=await call('customer',input);assert.equal(repeat.status,200);assert.equal(repeat.body.data.id,first.body.data.id);assert.equal(repeat.body.data.reused,true);
   assert.equal((await db.query('select customer_id from additional_account_requests where id=$1',[first.body.data.id])).rows[0].customer_id,customer,'browser customer_id cannot redirect ownership');
   const before=rpcCalls;
   for(const preferences of [{...prop,role:'admin'},{...prop,approved:true},{...prop,api_key:'must-not-be-stored'},{...prop,provider:['MT5']},{...prop,stage:'INSTANT'},{provider:'BYBIT'}])assert.equal((await call('customer',{action:'request_additional_account',preferences})).status,422);
   assert.equal((await call('shared',input)).status,403);assert.equal((await call('unknown',input)).status,401);
   for(const action of ['create_account_draft','submit_credentials','grant_owner_demo_access','assign_brain','set_account_control'])assert.equal((await call('customer',{action,...prop})).status,403);
   assert.equal(rpcCalls,before,'invalid input and restricted actions never reach a write RPC');
   assert.equal((await db.query('select count(*)::int n from additional_account_requests')).rows[0].n,1);
  });
 }finally{globalThis.Deno=prior.Deno;globalThis.__executionSetupService=prior.client;await db.close();}
});
