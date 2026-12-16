import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const names=await readdir('supabase/migrations');
async function migration(suffix){
  const matches=names.filter(name=>name.endsWith(suffix));
  assert.equal(matches.length,1);
  return readFile(`supabase/migrations/${matches[0]}`,'utf8');
}
const identity=await migration('_hashibot_application_identity_boundary.sql');
const boundary=await migration('_hashibot_prop_membership_boundary.sql');
const prop=await readFile('supabase/migrations/20260910090000_professional_prop_product.sql','utf8');
const owner='11111111-1111-4111-8111-111111111111';
const legacy='22222222-2222-4222-8222-222222222222';
const fresh='33333333-3333-4333-8333-333333333333';
const tables=['prop_account_configs','prop_audit_events','prop_simulation_runs'];

async function asRole(db,role,actor,run){
  await db.exec(`set role ${role}`);
  await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({role,sub:actor,user_metadata:{role:'admin',hashibot_application:'fresh-launch-v1'}})]);
  try{return await run();}finally{await db.exec('reset role');await db.query("select set_config('request.jwt.claims','{}',false)");}
}
const config=(db,user,id)=>db.query(`insert into prop_account_configs(id,user_id,profile_id,profile_version,mode,account_size,currency,configuration)
 values($1,$2,'membership-proof','1','HISTORICAL_PROP_SIMULATION',1000,'USD','{}')`,[id,user]);
const audit=(db,user,parent,id)=>db.query(`insert into prop_audit_events(id,user_id,prop_account_id,occurred_at,actor,old_state,new_state,trigger,profile_version,snapshot)
 values($1,$2,$3,now(),'membership-proof','NOT_STARTED','NOT_STARTED','TEST','1','{}')`,[id,user,parent]);
const simulation=(db,user,parent)=>db.query(`insert into prop_simulation_runs(user_id,prop_account_id,run_type,canonical_run_id,canonical_run_hash,result)
 values($1,$2,'MEMBERSHIP_PROOF','not-executed','not-executed','{}')`,[user,parent]);

async function fixture(){
  const db=new PGlite();
  await db.exec(`
    create role anon;create role authenticated;create role service_role bypassrls;
    create schema auth;create schema storage;
    create function auth.uid()returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claims',true)::jsonb->>'sub','')::uuid$$;
    create function auth.role()returns text language sql stable as $$select current_setting('request.jwt.claims',true)::jsonb->>'role'$$;
    grant usage on schema auth to anon,authenticated,service_role;
    create table auth.users(id uuid primary key,email text,created_at timestamptz not null default now(),email_confirmed_at timestamptz,raw_user_meta_data jsonb not null default '{}',is_anonymous boolean default false);
    create table profiles(id uuid primary key,auth_user_id uuid unique references auth.users(id) on delete cascade,email text,full_name text,role text,created_at timestamptz default now(),updated_at timestamptz default now());
    create function handle_new_user()returns trigger language plpgsql security definer set search_path=public as $$begin
      insert into profiles(id,auth_user_id,email,full_name,role)values(new.id,new.id,new.email,coalesce(new.raw_user_meta_data->>'full_name',''),'user');return new;end$$;
    create trigger on_auth_user_created after insert on auth.users for each row execute function handle_new_user();
    insert into auth.users(id,email,created_at,email_confirmed_at)values
      ('${owner}','cabdiqafaar111@gmail.com',now()-interval '30 days',now()),
      ('${legacy}','shared@example.test',now()-interval '30 days',now());
    update profiles set role='admin' where id in('${owner}','${legacy}');
    create function is_admin()returns boolean language sql stable security definer set search_path=public as $$select exists(select 1 from profiles where id=auth.uid() and role='admin')$$;
    alter table profiles enable row level security;
    create policy shared_profile_read on profiles for select to authenticated using(auth_user_id=auth.uid() or is_admin());
    grant select on profiles to authenticated;
    create table restaurants(id uuid primary key,name text,settings jsonb);
    insert into restaurants values('${legacy}','Beirut','{"payments":"preserved"}');
    create table menu_items(id uuid primary key,name text,price numeric,image_url text);
    insert into menu_items values('${legacy}','Mixed Grill',1500,'https://project/storage/v1/object/public/menu-images/grill.jpg');
    grant select on menu_items to anon,authenticated;
    create table orders(id uuid primary key,profile_id uuid references profiles(id),status text);
    insert into orders values('${legacy}','${legacy}','delivered');
    create table carts(id uuid primary key,profile_id uuid references profiles(id));
    insert into carts values('${legacy}','${legacy}');
    alter table carts enable row level security;
    create policy own_cart on carts for all to authenticated using(profile_id=auth.uid()) with check(profile_id=auth.uid());
    grant select on carts to authenticated;
    create table storage.objects(id uuid primary key,owner uuid,bucket_id text,name text);
    insert into storage.objects values('${legacy}','${legacy}','menu-images','grill.jpg');
    create table mt5_accounts(id uuid primary key);
  `);
  await db.exec(prop);
  await db.exec('grant select,insert,update,delete on prop_account_configs,prop_audit_events,prop_simulation_runs to authenticated,service_role');
  await db.exec(identity);
  return db;
}

async function snapshotBeirut(db){
  const result={};
  for(const table of ['auth.users','profiles','restaurants','menu_items','orders','carts','storage.objects'])result[table]=(await db.query(`select to_jsonb(t) record from ${table} t order by id`)).rows;
  result.policies=(await db.query("select * from pg_policies where tablename in('profiles','carts','orders','menu_items') order by tablename,policyname")).rows;
  result.sharedFunctions=(await db.query("select proname,pg_get_functiondef(oid) definition from pg_proc where proname in('handle_new_user','is_admin') order by proname")).rows;
  result.authTriggers=(await db.query("select pg_get_triggerdef(oid) definition from pg_trigger where tgrelid='auth.users'::regclass and not tgisinternal order by tgname")).rows;
  return result;
}

test('the prop boundary preserves Beirut and blocks shared Auth owners on all three live SQL policies',async()=>{
  const db=await fixture();try{
    await asRole(db,'authenticated',legacy,async()=>{
      await config(db,legacy,'legacy-reproduction');
      await audit(db,legacy,'legacy-reproduction','legacy-audit');
      await simulation(db,legacy,'legacy-reproduction');
    });
    await db.exec("delete from prop_account_configs where id='legacy-reproduction'");
    const before=await snapshotBeirut(db);
    await db.exec(boundary);await db.exec(boundary);
    assert.deepEqual(await snapshotBeirut(db),before);
    await config(db,owner,'owner-parent');
    await asRole(db,'authenticated',legacy,async()=>{
      assert.equal((await db.query('select is_hashibot_member() member,is_admin() beirut_admin')).rows[0].member,false);
      assert.equal((await db.query('select is_admin() beirut_admin')).rows[0].beirut_admin,true);
      const writes=[()=>config(db,legacy,'legacy-denied'),()=>audit(db,legacy,'owner-parent','audit-denied'),()=>simulation(db,legacy,'owner-parent')];
      for(const write of writes)await assert.rejects(write,error=>error.code==='42501');
      for(const table of tables)assert.equal((await db.query(`select * from ${table}`)).rows.length,0);
      assert.equal((await db.query('select * from carts')).rows.length,1,'shared Beirut login remains usable');
    });
    const constraints=(await db.query("select conname,convalidated from pg_constraint where conname like 'hashibot_prop_%_member_fk' order by conname")).rows;
    assert.equal(constraints.length,3);assert.ok(constraints.every(row=>row.convalidated));
    const policies=(await db.query("select polpermissive from pg_policy where polname='hashibot_application_member' and polrelid in('prop_account_configs'::regclass,'prop_audit_events'::regclass,'prop_simulation_runs'::regclass)")).rows;
    assert.equal(policies.length,3);assert.ok(policies.every(row=>!row.polpermissive));
  }finally{await db.close();}
});

test('fresh enrolled members keep own prop configuration, audit and simulation while backend stale identity writes fail',async()=>{
  const db=await fixture();try{
    await db.exec(boundary);
    await db.query("insert into auth.users(id,email,created_at,email_confirmed_at,raw_user_meta_data)values($1,'fresh@example.test',clock_timestamp(),now(),'{\"hashibot_application\":\"fresh-launch-v1\",\"role\":\"admin\"}')",[fresh]);
    assert.deepEqual((await db.query('select role from hashibot_profiles where id=$1',[fresh])).rows,[{role:'user'}]);
    await asRole(db,'authenticated',fresh,async()=>{
      await config(db,fresh,'fresh-prop');await audit(db,fresh,'fresh-prop','fresh-audit');await simulation(db,fresh,'fresh-prop');
      for(const table of tables)assert.equal((await db.query(`select * from ${table}`)).rows.length,1);
      await assert.rejects(config(db,owner,'cannot-create-for-owner'),error=>error.code==='42501');
    });
    await asRole(db,'service_role',legacy,async()=>{
      const writes=[['prop_account_configs',()=>config(db,legacy,'stale-service')],['prop_audit_events',()=>audit(db,legacy,'fresh-prop','stale-audit')],['prop_simulation_runs',()=>simulation(db,legacy,'fresh-prop')]];
      for(const [table,write] of writes)await assert.rejects(write,error=>error.code==='23503'&&error.message.includes(`hashibot_${table}_member_fk`));
      await config(db,fresh,'fresh-service');await audit(db,fresh,'fresh-service','fresh-service-audit');await simulation(db,fresh,'fresh-service');
    });
    for(const table of tables)assert.equal((await db.query(`select count(*)::int n from ${table} where user_id=$1`,[legacy])).rows[0].n,0);
  }finally{await db.close();}
});

test('an unexpected stale prop row aborts validation instead of deleting or hiding customer data',async()=>{
  const db=await fixture();try{
    await config(db,legacy,'unexpected-stale');
    await assert.rejects(db.exec(boundary),error=>error.code==='23503');
    await db.exec('rollback');
    assert.equal((await db.query("select count(*)::int n from prop_account_configs where id='unexpected-stale'")).rows[0].n,1);
    assert.equal((await db.query("select count(*)::int n from pg_constraint where conname like 'hashibot_prop_%_member_fk'")).rows[0].n,0,'all three changes are atomic');
  }finally{await db.close();}
});
