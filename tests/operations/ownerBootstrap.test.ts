import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {configuredOwnerAllowed} from '../../supabase/functions/_shared/owner-bootstrap';
const owner='11111111-1111-4111-8111-111111111111',buyer='22222222-2222-4222-8222-222222222222';
test('bootstrap requires the exact server-configured and email-verified identity',()=>{
 assert.equal(configuredOwnerAllowed(undefined,{id:owner,email_confirmed_at:'2026-01-01'}),false);
 assert.equal(configuredOwnerAllowed(owner,{id:buyer,email_confirmed_at:'2026-01-01'}),false);
 assert.equal(configuredOwnerAllowed(owner,{id:owner}),false);
 assert.equal(configuredOwnerAllowed(owner,{id:owner,email_confirmed_at:'2026-01-01'}),true);
});
test('profile column security rejects self-promotion, anonymous bootstrap and repeated owners; verified service bootstrap is atomic',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;
   create function auth.uid()returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   grant usage on schema auth,public to authenticated,service_role;
   create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_user_meta_data jsonb);
   create table public.profiles(id uuid primary key,email text,full_name text,role text default 'user',updated_at timestamptz default now());
   create table audit_logs(id uuid default gen_random_uuid(),actor_user_id uuid,action text,entity_type text,entity_id uuid,metadata jsonb);
   create function no_admin_exists()returns boolean language sql security definer as $$select not exists(select 1 from profiles where role='admin')$$;
   grant all on all tables in schema public to authenticated,service_role;
   grant select on profiles to authenticated;
   create policy "Users can read own profile" on profiles for select to authenticated using(auth.uid()=id);
   create policy "Users can update own profile" on profiles for update to authenticated using(auth.uid()=id) with check(auth.uid()=id);
   insert into auth.users values('${owner}','owner@example.test',now(),'{}'),('${buyer}','buyer@example.test',null,'{"role":"admin"}');
   insert into profiles(id,email,role)values('${owner}','owner@example.test','user'),('${buyer}','buyer@example.test','user');`);
  await db.exec(await readFile('supabase/migrations/20261212204508_secure_owner_bootstrap.sql','utf8'));
  await db.exec(`set role authenticated;select set_config('request.jwt.claim.sub','${buyer}',false);`);
  await assert.rejects(db.exec(`update profiles set role='admin' where id='${buyer}'`),/permission denied/i);
  await assert.rejects(db.exec(`select bootstrap_configured_owner('${buyer}')`),/permission denied/i);
  await db.exec(`update profiles set full_name='Customer' where id='${buyer}'`);
  await db.exec(`select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',false)`);
  await assert.rejects(db.exec("insert into profiles(id,email,role)values('33333333-3333-4333-8333-333333333333','new@example.test','admin')"),/row.level security/i);
  await db.exec("insert into profiles(id,email,role)values('33333333-3333-4333-8333-333333333333','new@example.test','user')");
  await db.exec('reset role;set role service_role;');
  await assert.rejects(db.exec(`select bootstrap_configured_owner('${buyer}')`),/VERIFIED_OWNER_REQUIRED/);
  const first=await db.query<{state:{state:string}}>('select bootstrap_configured_owner($1) state',[owner]);
  assert.equal(first.rows[0].state.state,'OWNER_ACTIVATED');
  const second=await db.query<{state:{state:string}}>('select bootstrap_configured_owner($1) state',[owner]);
  assert.equal(second.rows[0].state.state,'ALREADY_ADMIN');
  await db.exec('reset role;');
  assert.equal((await db.query<{n:number}>('select count(*)::int n from audit_logs')).rows[0].n,1);
  await db.exec(`update auth.users set email_confirmed_at=now() where id='${buyer}';set role service_role;`);
  await assert.rejects(db.exec(`select bootstrap_configured_owner('${buyer}')`),/OWNER_BOOTSTRAP_CLOSED/);
 }finally{await db.close();}
});

test('actual signup trigger always creates an ordinary customer even with hostile user metadata',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create schema auth;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb);create table profiles(id uuid primary key,email text,full_name text,role text,created_at timestamptz,updated_at timestamptz);`);
  const source=await readFile('supabase/migrations/20260526055533_004_fix_profiles_rls_and_trigger.sql','utf8');
  await db.exec(source.slice(source.indexOf('CREATE OR REPLACE FUNCTION handle_new_user()')));
  await db.query('insert into auth.users values($1,$2,$3)',[buyer,'buyer@example.test',JSON.stringify({role:'admin',is_admin:true,full_name:'New customer'})]);
  const rows=await db.query<{role:string;full_name:string}>('select role,full_name from profiles where id=$1',[buyer]);
  assert.deepEqual(rows.rows,[{role:'user',full_name:'New customer'}]);
 }finally{await db.close();}
});
