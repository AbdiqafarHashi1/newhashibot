import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const migrationNames=await readdir('supabase/migrations');
async function launchMigration(suffix){
  const matches=migrationNames.filter(name=>name.endsWith(suffix));
  assert.equal(matches.length,1,`one recorded migration for ${suffix}`);
  return readFile(`supabase/migrations/${matches[0]}`,'utf8');
}
const migration=await launchMigration('_hashibot_application_identity_boundary.sql');
const validation=await launchMigration('_validate_hashibot_application_membership.sql');
const owner='11111111-1111-4111-8111-111111111111';
const legacy='22222222-2222-4222-8222-222222222222';
const beirut='33333333-3333-4333-8333-333333333333';
const fresh='44444444-4444-4444-8444-444444444444';
const second='55555555-5555-4555-8555-555555555555';
const ordinary='66666666-6666-4666-8666-666666666666';

async function sourceFunction(file,name){
  const sql=await readFile(`supabase/migrations/${file}`,'utf8');
  const found=new RegExp(`create\\s+(?:or\\s+replace\\s+)?function\\s+public\\.${name}\\s*\\(`,'i').exec(sql);
  assert.ok(found,`source ${name}`);
  const declaration=sql.slice(found.index),tag=/\bas\s+(\$[a-zA-Z_0-9]*\$)/i.exec(declaration);
  assert.ok(tag);
  return declaration.slice(0,declaration.indexOf(tag[1],tag.index+tag[0].length)+tag[1].length)+';';
}

async function asRole(db,role,actor,run){
  await db.exec(`set role ${role}`);
  await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({role,sub:actor,user_metadata:{role:'admin',hashibot_application:'fresh-launch-v1'}})]);
  try{return await run();}finally{await db.exec('reset role');await db.query("select set_config('request.jwt.claims','{}',false)");}
}

async function signup(db,id,{marker=true,createdAt=null}={}){
  await db.query(`insert into auth.users(id,email,created_at,raw_user_meta_data,email_confirmed_at)
    values($1,$2,coalesce($3::timestamptz,clock_timestamp()),$4,now())`,
  [id,`${id}@example.test`,createdAt,JSON.stringify({full_name:'Fresh customer',role:'admin',is_admin:true,...(marker?{hashibot_application:'fresh-launch-v1'}:{})})]);
}

async function fixture({ownerConfirmed=true}={}){
  const db=new PGlite();
  await db.exec(`
    create role anon;create role authenticated;create role service_role bypassrls;
    create schema auth;create schema storage;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claims',true)::jsonb->>'sub','')::uuid$$;
    create function auth.role() returns text language sql stable as $$select current_setting('request.jwt.claims',true)::jsonb->>'role'$$;
    grant usage on schema auth to anon,authenticated,service_role;
    create table auth.users(id uuid primary key,email text,phone text,created_at timestamptz not null default now(),email_confirmed_at timestamptz,raw_user_meta_data jsonb not null default '{}',is_anonymous boolean default false);
    grant select(id,email,email_confirmed_at,raw_user_meta_data) on auth.users to service_role;
    create table public.profiles(id uuid primary key,auth_user_id uuid unique references auth.users(id) on delete cascade,email text,phone text,full_name text,role text,created_at timestamptz default now(),updated_at timestamptz default now());
    create function public.handle_new_user() returns trigger language plpgsql security definer set search_path=public as $$begin
      insert into public.profiles(id,auth_user_id,email,full_name,role)values(new.id,new.id,new.email,coalesce(new.raw_user_meta_data->>'full_name',''),'user');return new;end$$;
    create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();
    insert into auth.users(id,email,created_at,email_confirmed_at)values
      ('${owner}','cabdiqafaar111@gmail.com',now()-interval '30 days',${ownerConfirmed?'now()':'null'}),
      ('${legacy}','shared@example.test',now()-interval '30 days',now()),
      ('${beirut}','beirut@example.test',now()-interval '30 days',now());
    update profiles set role='admin' where id='${owner}';
    create function is_admin() returns boolean language sql stable security definer set search_path=public as $$select exists(select 1 from profiles where id=auth.uid() and role='admin')$$;
    alter table profiles enable row level security;
    create policy shared_profile_read on profiles for select to authenticated using(auth_user_id=auth.uid() or is_admin());
    create policy shared_profile_update on profiles for update to authenticated using(auth_user_id=auth.uid()) with check(auth_user_id=auth.uid());
    grant select on profiles to authenticated;grant update(full_name,phone) on profiles to authenticated;
    create table admin_profiles(id uuid primary key references auth.users(id),restaurant_id uuid,role text);
    insert into admin_profiles values('${beirut}','${beirut}','admin');
    create function current_restaurant_id() returns uuid language sql stable security definer set search_path=public as $$select restaurant_id from admin_profiles where id=auth.uid()$$;
    create function current_user_role() returns text language sql stable security definer set search_path=public as $$select role from admin_profiles where id=auth.uid()$$;
    create table restaurants(id uuid primary key,name text,settings jsonb);
    insert into restaurants values('${beirut}','Beirut','{"till":"preserve"}');
    create table menu_items(id uuid primary key,name text,price numeric,image_url text);
    insert into menu_items values('${beirut}','Mixed Grill',1500,'https://project/storage/v1/object/public/menu-images/grill.jpg');
    grant select on menu_items to anon,authenticated;
    create table orders(id uuid primary key,profile_id uuid references profiles(id) on delete set null,customer_email text,status text);
    insert into orders values('${legacy}','${legacy}','shared@example.test','delivered');
    create table carts(id uuid primary key,profile_id uuid references profiles(id) on delete set null);
    insert into carts values('${beirut}','${beirut}');
    alter table carts enable row level security;
    create policy cart_own on carts for all to authenticated using(profile_id in(select id from profiles where auth_user_id=auth.uid())) with check(profile_id in(select id from profiles where auth_user_id=auth.uid()));
    grant select on carts to authenticated;
    create table audit_logs(id integer primary key,actor_user_id uuid,action text);insert into audit_logs values(1,'${beirut}','restaurant.update');
    create table storage.objects(id uuid primary key,owner uuid,bucket_id text,name text);
    insert into storage.objects values('${beirut}','${beirut}','menu-images','grill.jpg');

    create table packages(id uuid primary key,slug text,name text,active boolean);
    insert into packages values('${owner}','crypto_personal_bot','Crypto Personal',true);
    alter table packages enable row level security;
    create policy public_catalog on packages for select to public using(active);
    create policy admin_catalog on packages for select to public using(is_admin());
    grant select on packages to anon,authenticated;
    create function ai_consumer_profile_catalog() returns jsonb language sql security definer set search_path=public as $$
      select jsonb_build_object('profiles',coalesce(jsonb_agg(jsonb_build_object('id',profiles.id)),'[]')) from profiles
    $$;
    create table customer_subscriptions(id uuid primary key,user_id uuid,profile_id uuid,package_id uuid,package_name text,product_slug text,access_status text,payment_status text,starts_at timestamptz,expires_at timestamptz,revoked_at timestamptz,created_at timestamptz default now());
    insert into customer_subscriptions values('${legacy}','${legacy}','${legacy}','${owner}','Crypto Personal','crypto_personal_bot','active','paid',now()-interval '1 day',now()+interval '1 day',null,now());
    alter table customer_subscriptions enable row level security;
    create policy subscription_own on customer_subscriptions for select to authenticated using(user_id=auth.uid() or is_admin());
    grant select on customer_subscriptions to authenticated;
    create table access_requests(id uuid primary key default gen_random_uuid(),user_id uuid,created_at timestamptz default now(),product_slug text,status text,admin_note text);
    alter table access_requests enable row level security;
    create policy request_own on access_requests for all to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
    grant select,insert,update on access_requests to authenticated;
    create table user_access(id uuid primary key default gen_random_uuid(),user_id uuid,status text);
    insert into user_access(user_id,status)values('${legacy}','active');
    alter table user_access enable row level security;
    create policy access_own on user_access for select to authenticated using(user_id=auth.uid() or is_admin());
    grant select on user_access to authenticated;
    create table telegram_links(id uuid primary key default gen_random_uuid(),user_id uuid,status text,telegram_user_id bigint,updated_at timestamptz default now());
    create table telegram_onboarding_tokens(id uuid primary key default gen_random_uuid(),user_id uuid,product_slug text,token_hash text,expires_at timestamptz,purpose text,used_at timestamptz,replaced_at timestamptz);
    create table phase_h_entitlements(id uuid primary key default gen_random_uuid(),customer_id uuid,product_code text,state text,source text,valid_from timestamptz,valid_until timestamptz,revoked_at timestamptz,revoke_reason text,account_limit integer,feature_permissions jsonb,granted_at timestamptz,grant_reason text,commercial_version text,created_at timestamptz default now(),updated_at timestamptz default now(),source_payment_id uuid);
    alter table phase_h_entitlements enable row level security;
    create policy entitlement_own on phase_h_entitlements for select to authenticated using(customer_id=auth.uid() or is_admin());
    grant select on phase_h_entitlements to authenticated;
    create table commerce_payment_attempts(id uuid primary key,customer_id uuid,state text,safe_evidence jsonb,provider text,amount_minor bigint,currency text);
    create table release1_manual_vip_grants(id uuid primary key,customer_id uuid,entitlement_id uuid,revoked_at timestamptz,granted_at timestamptz,valid_until timestamptz);
    create table telegram_fulfillment_requests(id uuid primary key default gen_random_uuid(),customer_id uuid,entitlement_id uuid,access_type text,audience text,action text,idempotency_key text unique);
    create table commerce_audit_events(id uuid primary key default gen_random_uuid(),customer_id uuid,actor_id uuid,event_type text,safe_metadata jsonb);
    create table phase_o_attribution_events(id uuid primary key default gen_random_uuid(),customer_id uuid references profiles(id));
    create function phase_o_attribute_signup()returns trigger language plpgsql security definer set search_path=public as $$begin insert into phase_o_attribution_events(customer_id)values(new.id);return new;end$$;
    create trigger trg_phase_o_attr_signup after insert on profiles for each row execute function phase_o_attribute_signup();
    grant all on customer_subscriptions,access_requests,user_access,telegram_links,telegram_onboarding_tokens,phase_h_entitlements,commerce_payment_attempts,release1_manual_vip_grants,telegram_fulfillment_requests,commerce_audit_events to service_role;
  `);
  for(const [file,name] of [
    ['20261216043710_connected_release_api_boundaries.sql','get_customer_access_state'],
    ['20260725120000_customer_security_and_runtime_hardening.sql','get_customer_entitlements'],
    ['20261030012342_release1_four_hour_guide_and_manual_vip.sql','has_product_entitlement'],
    ['20260928120000_phase_i_atomic_commerce_processor.sql','enroll_free_signals'],
    ['20260928180000_phase_j_telegram_membership.sql','create_telegram_link_token'],
  ])await db.exec(await sourceFunction(file,name));
  await db.exec('revoke all on function enroll_free_signals(uuid) from public,anon,authenticated;grant execute on function enroll_free_signals(uuid) to service_role');
  return db;
}

async function preservedState(db){
  const state={};
  for(const table of ['profiles','admin_profiles','restaurants','menu_items','orders','carts','audit_logs','storage.objects'])state[table]=(await db.query(`select to_jsonb(t) data from ${table} t order by id`)).rows;
  state.policies=(await db.query("select tablename,policyname,roles,cmd,qual,with_check from pg_policies where tablename in('profiles','carts','orders','menu_items','audit_logs') order by tablename,policyname")).rows;
  state.functions=(await db.query("select proname,pg_get_functiondef(oid) definition from pg_proc where proname in('handle_new_user','is_admin','current_restaurant_id','current_user_role') order by proname")).rows;
  state.authTrigger=(await db.query("select pg_get_triggerdef(oid) definition from pg_trigger where tgname='on_auth_user_created'")).rows;
  return state;
}

test('launch imports only the confirmed owner and preserves Beirut records, URLs, policies and shared Auth trigger',async()=>{
  const db=await fixture();try{
    const before=await preservedState(db);
    await db.exec(migration);await db.exec(migration);
    assert.deepEqual(await preservedState(db),before);
    assert.deepEqual((await db.query('select id,role from hashibot_profiles')).rows,[{id:owner,role:'admin'}]);
    assert.equal((await db.query("select count(*)::int n from hashibot_profiles where role='user'")).rows[0].n,0);
    assert.equal((await asRole(db,'authenticated',beirut,()=>db.query('select current_restaurant_id() id'))).rows[0].id,beirut);
    assert.equal((await asRole(db,'authenticated',beirut,()=>db.query('select * from carts'))).rows.length,1);
    assert.equal((await db.query("select count(*)::int n from pg_trigger where tgname='trg_phase_o_attr_signup' and tgrelid='public.profiles'::regclass")).rows[0].n,0);
    assert.equal((await db.query("select count(*)::int n from pg_trigger where tgname='trg_phase_o_attr_signup' and tgrelid='public.hashibot_profiles'::regclass")).rows[0].n,1);
    assert.deepEqual((await db.query('select ai_consumer_profile_catalog() result')).rows[0].result,{profiles:[{id:owner}]},'routine relation rewrites preserve profiles JSON keys');
  }finally{await db.close();}
});

test('fresh explicit signup creates a normal HashiBot profile; pre-reset metadata changes and unrelated signups cannot re-enroll',async()=>{
  const db=await fixture();try{
    await db.exec(migration);
    await db.query('update auth.users set raw_user_meta_data=$1 where id=$2',[JSON.stringify({hashibot_application:'fresh-launch-v1',role:'admin'}),legacy]);
    await signup(db,fresh);await signup(db,ordinary,{marker:false});await signup(db,second,{createdAt:'2020-01-01T00:00:00Z'});
    assert.deepEqual((await db.query('select id,role from hashibot_profiles order by id')).rows,[{id:owner,role:'admin'},{id:fresh,role:'user'}]);
    assert.equal((await db.query('select count(*)::int n from phase_o_attribution_events')).rows[0].n,1,'only new HashiBot opt-in produces attribution');
    assert.equal((await db.query('select count(*)::int n from profiles')).rows[0].n,6,'shared profile creation is preserved for all Auth signups');
    assert.equal((await asRole(db,'authenticated',legacy,()=>db.query('select * from hashibot_profiles'))).rows.length,0);
    await asRole(db,'authenticated',legacy,()=>assert.rejects(db.query('insert into hashibot_profiles(id,email)values($1,$2)',[legacy,'shared@example.test']),/permission denied/));
  }finally{await db.close();}
});

test('scoped profiles enforce self-only access, immediate admin revocation and fixed signup roles while public catalogs stay readable',async()=>{
  const db=await fixture();try{
    await db.exec(migration);await signup(db,fresh);await signup(db,second);
    assert.deepEqual((await asRole(db,'authenticated',fresh,()=>db.query('select id from hashibot_profiles'))).rows,[{id:fresh}]);
    assert.equal((await asRole(db,'authenticated',owner,()=>db.query("select id from hashibot_profiles where role='user'"))).rows.length,2);
    await asRole(db,'authenticated',fresh,()=>assert.rejects(db.exec("update hashibot_profiles set role='admin'"),/permission denied/));
    await asRole(db,'authenticated',fresh,()=>assert.rejects(db.exec("update hashibot_profiles set email='other@example.test'"),/permission denied/));
    await asRole(db,'authenticated',fresh,()=>db.exec("update hashibot_profiles set full_name='Updated name'"));
    await asRole(db,'anon',null,async()=>{
      assert.deepEqual((await db.query('select is_hashibot_admin() admin,is_hashibot_member() member')).rows,[{admin:false,member:false}]);
      assert.equal((await db.query('select slug from packages')).rows[0].slug,'crypto_personal_bot');
      assert.equal((await db.query('select image_url from menu_items')).rows[0].image_url,'https://project/storage/v1/object/public/menu-images/grill.jpg');
      await assert.rejects(db.query('select * from hashibot_profiles'),/permission denied/);
    });
    await db.query("update hashibot_profiles set role='user' where id=$1",[owner]);
    assert.equal((await asRole(db,'authenticated',owner,()=>db.query('select is_hashibot_admin() admin'))).rows[0].admin,false);
    assert.equal((await asRole(db,'authenticated',owner,()=>db.query('select is_admin() shared_admin'))).rows[0].shared_admin,true,'shared helper semantics stay intact');
  }finally{await db.close();}
});

test('old paid receipts grant zero access and shared login cannot recreate free/Telegram/onboarding data',async()=>{
  const db=await fixture();try{
    const access='select * from get_customer_access_state($1)';
    assert.equal((await asRole(db,'authenticated',legacy,()=>db.query(access,[legacy]))).rows[0].signal_access_enabled,true,'fixture reproduces old paid access');
    await db.exec(migration);
    await asRole(db,'authenticated',legacy,async()=>{
      for(const sql of [access,'select * from get_customer_entitlements($1)'])await assert.rejects(db.query(sql,[legacy]),/HASHIBOT_ACCOUNT_REQUIRED/);
      assert.equal((await db.query("select has_product_entitlement($1,'crypto_personal_bot') allowed",[legacy])).rows[0].allowed,false);
      assert.equal((await db.query('select * from user_access')).rows.length,0);
      assert.equal((await db.query('select * from customer_subscriptions')).rows.length,0);
      await assert.rejects(db.query('insert into access_requests(user_id,status)values($1,$2)',[legacy,'pending']),/row.level security/);
      await assert.rejects(db.query('select create_telegram_link_token(false)'),/HASHIBOT_ACCOUNT_REQUIRED/);
    });
    await asRole(db,'service_role',null,async()=>{
      await assert.rejects(db.query('select enroll_free_signals($1)',[legacy]),/HASHIBOT_ACCOUNT_REQUIRED/);
      await assert.rejects(db.query("insert into phase_h_entitlements(customer_id,product_code,state)values($1,'VIP_SIGNALS','ACTIVE')",[legacy]),/foreign key/);
    });
    assert.equal((await db.query('select count(*)::int n from customer_subscriptions')).rows[0].n,1,'migration does not erase receipts or reset data');
    assert.equal((await db.query('select count(*)::int n from phase_h_entitlements')).rows[0].n,0);
    await signup(db,fresh);
    assert.equal((await asRole(db,'service_role',null,()=>db.query('select enroll_free_signals($1) result',[fresh]))).rows[0].result.state,'ACTIVE');
    assert.equal((await asRole(db,'authenticated',fresh,()=>db.query(access,[fresh]))).rows[0].execution_access_enabled,false);
    await asRole(db,'authenticated',fresh,()=>db.query('insert into access_requests(user_id,status)values($1,$2)',[fresh,'pending']));
  }finally{await db.close();}
});

test('missing or unconfirmed owner aborts the scoped launch without changing Beirut',async()=>{
  const db=await fixture({ownerConfirmed:false});try{
    const before=await preservedState(db);
    await assert.rejects(db.exec(migration),/CONFIRMED_HASHIBOT_OWNER_REQUIRED/);
    await db.exec('rollback');
    assert.deepEqual(await preservedState(db),before);
    assert.equal((await db.query("select to_regclass('public.hashibot_profiles') target")).rows[0].target,null);
  }finally{await db.close();}
});

test('an empty Auth schema installs without fabricating an owner and supports explicit fresh enrollment',async()=>{
  const db=new PGlite();try{
    await db.exec(`
      create role anon;create role authenticated;create role service_role bypassrls;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claims',true)::jsonb->>'sub','')::uuid$$;
      grant usage on schema auth to anon,authenticated,service_role;
      create table auth.users(id uuid primary key,email text,created_at timestamptz not null default now(),email_confirmed_at timestamptz,raw_user_meta_data jsonb not null default '{}',is_anonymous boolean default false);
      create table profiles(id uuid primary key references auth.users(id) on delete cascade,email text,full_name text,role text,created_at timestamptz default now());
      create function handle_new_user() returns trigger language plpgsql security definer set search_path=public as $$begin
        insert into profiles(id,email,full_name,role)values(new.id,new.email,coalesce(new.raw_user_meta_data->>'full_name',''),'user');return new;end$$;
      create trigger on_auth_user_created after insert on auth.users for each row execute function handle_new_user();
    `);
    await db.exec(migration);
    assert.equal((await db.query('select count(*)::int n from hashibot_profiles')).rows[0].n,0);
    assert.equal((await db.query('select count(*)::int n from auth.users')).rows[0].n,0);
    await signup(db,fresh);
    assert.deepEqual((await db.query('select id,role from hashibot_profiles')).rows,[{id:fresh,role:'user'}]);
    assert.deepEqual((await db.query('select id,role from profiles')).rows,[{id:fresh,role:'user'}]);
  }finally{await db.close();}
});

test('followup validates exactly the 28 membership constraints after legacy cleanup and leaves shared constraints untouched',async()=>{
  const db=await fixture();try{
    const scopes=[
      ['user_access','user_id'],['customer_subscriptions','user_id'],['access_requests','user_id'],
      ['customer_bot_setups','user_id'],['phase_h_entitlements','customer_id'],
      ['customer_onboarding_sessions','customer_id'],['customer_onboarding_provisioning','customer_id'],
      ['customer_account_setup_requests','customer_id'],['customer_brain_change_requests','customer_id'],
      ['customer_execution_owner_approvals','customer_id'],['customer_execution_strategy_bindings','customer_id'],
      ['execution_entitlement_bindings','customer_id'],['provider_connections','customer_id'],
      ['account_brain_assignments','customer_id'],['account_live_permissions','customer_id'],
      ['assisted_setup_requests','customer_id'],['additional_account_requests','customer_id'],
      ['founding_slot_reservations','customer_id'],['risk_acknowledgements','customer_id'],
      ['commerce_checkout_sessions','customer_id'],['commerce_subscriptions','customer_id'],
      ['commerce_manual_payments','customer_id'],['commerce_customer_links','user_id'],
      ['telegram_links','user_id'],['telegram_onboarding_tokens','user_id'],
      ['telegram_memberships','customer_id'],['telegram_fulfillment_requests','customer_id'],
      ['release1_manual_vip_grants','customer_id'],
    ];
    for(const [table,column] of scopes){
      if(!(await db.query('select to_regclass($1) relation',[`public.${table}`])).rows[0].relation)
        await db.exec(`create table ${table}(id uuid primary key default gen_random_uuid(),${column} uuid)`);
    }
    await db.exec('alter table carts add constraint unrelated_beirut_profile_fk foreign key(profile_id) references profiles(id) not valid');
    await db.exec(migration);
    const before=await preservedState(db);
    await assert.rejects(db.exec(validation),/foreign key/);
    await db.exec('rollback');
    assert.equal((await db.query("select count(*)::int n from pg_constraint where confrelid='hashibot_profiles'::regclass and convalidated")).rows[0].n,0);
    assert.equal((await db.query('select count(*)::int n from customer_subscriptions')).rows[0].n,1,'validation never removes legacy receipts');
    await db.exec('delete from user_access;delete from customer_subscriptions;delete from access_requests');
    await db.exec(validation);await db.exec(validation);
    assert.deepEqual((await db.query("select count(*)::int total,count(*) filter(where convalidated)::int validated from pg_constraint where confrelid='hashibot_profiles'::regclass")).rows,[{total:28,validated:28}]);
    assert.equal((await db.query("select convalidated from pg_constraint where conname='unrelated_beirut_profile_fk'")).rows[0].convalidated,false);
    assert.deepEqual(await preservedState(db),before);
  }finally{await db.close();}
});
