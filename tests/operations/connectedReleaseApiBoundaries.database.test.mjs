import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const migration=await readFile('supabase/migrations/20261216043710_connected_release_api_boundaries.sql','utf8');
const owner= '11111111-1111-4111-8111-111111111111';
const first= '22222222-2222-4222-8222-222222222222';
const second='33333333-3333-4333-8333-333333333333';
const reportViews=[
  'active_trade_management_truth','clean_trade_audit_view','execution_proof_latest_approved',
  'execution_runtime_truth','grade_performance_view','intelligence_event_health',
  'intelligence_feed_health','intelligence_feed_quality','provider_100_trade_readiness_view',
  'provider_execution_performance','provider_research_metrics','provider_truth_contract',
  'scheduler_truth_view','signal_analytics_view','signal_performance_summary_by_market_view',
  'signal_performance_summary_view','strategy_performance_by_market_view',
  'strategy_performance_view','symbol_performance_view','telegram_delivery_health','timeframe_performance_view',
];
const serviceContracts=[
  'acquire_execution_monitor_lease(text,uuid,text,text,uuid,uuid,integer)',
  'cleanup_telegram_content_history(timestamptz,integer)',
  'consume_hashibridge_pairing(text,text,text,jsonb)',
  'prune_mt5_market_data(uuid)',
  'release_expired_founding_reservations()',
  'upsert_canonical_trade_truth(uuid,text,text,text,text,text,text,boolean,boolean,boolean,numeric,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,text,text,text,numeric,text,text,text,text,text,numeric,numeric,numeric,text,text[],text,integer)',
  'hashibot_disable_intelligence_test_crons()',
  'claim_telegram_fulfillment(integer)',
  'consume_vip_telegram_onboarding(text,bigint,text,text)',
  'resolve_execution_account_credentials(uuid,text,text,uuid,text)',
  'onboard_execution_account(text,uuid,text,text,text,text,text,boolean,boolean,boolean)',
  'rollback_onboarded_execution_account(uuid)',
  'sync_mt5_account(uuid,jsonb,jsonb,jsonb,jsonb)',
];
const retired=[
  'admin_review_mpesa_request(uuid,text,text)',
  'admin_mutate_vip_entitlement(uuid,text,integer,text)',
  'process_whop_commerce_event(text,text,text,text,text,text,text,text,text,text,text,timestamptz,timestamptz,boolean,timestamptz,jsonb)',
];
const restored=['hashibot_enable_observation_mode()','hashibot_install_observation_cron()','hashibot_runtime_cleanup(interval)'];

async function sourceFunction(file,name){
  const sql=await readFile(`supabase/migrations/${file}`,'utf8');
  const match=new RegExp(`create\\s+(?:or\\s+replace\\s+)?function\\s+public\\.${name}\\s*\\(`,'i').exec(sql);
  assert.ok(match,`source definition ${name}`);
  const declaration=sql.slice(match.index);
  const tag=/\bas\s+(\$[a-zA-Z_0-9]*\$)/i.exec(declaration);
  assert.ok(tag);
  const end=declaration.indexOf(tag[1],tag.index+tag[0].length);
  assert.ok(end>0);
  return declaration.slice(0,end+tag[1].length)+';';
}

async function asRole(db,role,actor,run){
  assert.ok(['anon','authenticated','service_role'].includes(role));
  await db.exec(`set role ${role}`);
  // Untrusted profile metadata must never provide administrator authority.
  await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({role,sub:actor,user_metadata:{role:'admin'}})]);
  try{return await run();}finally{await db.exec('reset role');await db.query("select set_config('request.jwt.claims','{}',false)");}
}

async function fixture({withRestored=true}={}){
  const db=new PGlite();
  await db.exec(`
    create role anon;create role authenticated;create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$select(current_setting('request.jwt.claims',true)::jsonb->>'sub')::uuid$$;
    create function auth.role() returns text language sql stable as $$select current_setting('request.jwt.claims',true)::jsonb->>'role'$$;
    grant usage on schema auth to anon,authenticated,service_role;
    create table profiles(id uuid primary key,role text not null);
    insert into profiles values('${owner}','admin'),('${first}','user'),('${second}','user');
    create function public.is_admin() returns boolean language sql stable security definer set search_path=public as $$select exists(select 1 from profiles where id=auth.uid() and role='admin')$$;

    create table phase_h_products(code text primary key,name text,price_cents integer,capacity integer,active boolean);
    insert into phase_h_products values('VIP_SIGNALS','VIP Signals',350000,20,true);
    grant all on phase_h_products to anon,authenticated,service_role;
    grant update(price_cents),select(price_cents) on phase_h_products to public,anon,authenticated;

    create table mt5_accounts(id uuid primary key,user_id uuid,nickname text,execution_enabled boolean,password_ciphertext text);
    insert into mt5_accounts values('${first}','${first}','first account',false,'cipher1'),('${second}','${second}','second account',false,'cipher2');
    alter table mt5_accounts enable row level security;
    create policy mt5_accounts_owner_read on mt5_accounts for select using(auth.uid()=user_id or public.is_admin());
    create policy mt5_accounts_owner_update on mt5_accounts for update using(auth.uid()=user_id or public.is_admin()) with check(auth.uid()=user_id or public.is_admin());
    grant select,update on mt5_accounts to authenticated;grant all on mt5_accounts to service_role;
    create view mt5_accounts_safe as select id,user_id,nickname,execution_enabled from mt5_accounts;
    grant all on mt5_accounts_safe to anon,authenticated,service_role;
    grant select(nickname),update(execution_enabled) on mt5_accounts_safe to public,anon,authenticated;

    create table private_execution_evidence(id integer primary key,customer_id uuid,balance numeric,payload jsonb);
    insert into private_execution_evidence values(1,'${first}',120,'{"protection":"confirmed"}'),(2,'${second}',240,'{"protection":"confirmed"}');
    grant select on private_execution_evidence to service_role;
    create view certified_execution_account_latest as select * from private_execution_evidence;
    create view certified_runtime_latest as select * from private_execution_evidence;
    grant all on certified_execution_account_latest,certified_runtime_latest to anon,authenticated,service_role;

    create table restaurant_orders(id integer primary key,status text);
    insert into restaurant_orders values(1,'paid');
    create view v_restaurant_share_balance as select * from restaurant_orders;
    create view v_seller_items as select * from restaurant_orders;
    grant all on v_restaurant_share_balance,v_seller_items to anon,authenticated,service_role;
    create function current_restaurant_id() returns uuid language sql security definer as $$select '${second}'::uuid$$;

    create table packages(id uuid primary key,slug text,name text);
    insert into packages values('${owner}','crypto_signal_room','Signal Room');
    create table customer_subscriptions(id uuid primary key,user_id uuid,package_id uuid,package_name text,access_status text,payment_status text,starts_at timestamptz,expires_at timestamptz);
    insert into customer_subscriptions values('${first}','${first}','${owner}','Signal Room','active','paid',now()-interval '1 day',now()+interval '1 day'),('${second}','${second}','${owner}','Signal Room','expired','expired',now()-interval '31 days',now()-interval '1 day');
    create table access_requests(id uuid primary key,user_id uuid,created_at timestamptz,product_slug text,status text,admin_note text);
    create table telegram_links(user_id uuid,status text);
    insert into telegram_links values('${first}','connected');
    create table signals(id integer primary key);
    insert into signals values(1),(2);
    create table signal_outcomes(id integer primary key);
    insert into signal_outcomes values(1),(2);

    create table execution_monitor_leases(execution_scope_key text primary key,customer_id uuid,provider text,account_id text,execution_instance_id uuid,run_id uuid,state text,acquired_at timestamptz default now(),expires_at timestamptz,completed_at timestamptz);
  `);
  await db.exec(await sourceFunction('20261216014810_legacy_operator_authorization.sql','legacy_runtime_report_authorized'));
  await db.exec('revoke all on function legacy_runtime_report_authorized() from public,anon;grant execute on function legacy_runtime_report_authorized() to authenticated,service_role');
  for(const name of reportViews){
    const source=name==='provider_execution_performance'?'active_trade_management_truth':'private_execution_evidence';
    await db.exec(`create view ${name} as select id,customer_id,balance,payload from ${source};grant all on ${name} to anon,authenticated,service_role;grant select(payload),update(balance) on ${name} to public,anon,authenticated`);
  }
  await db.exec('create view dependent_operator_report as select * from active_trade_management_truth;grant select on dependent_operator_report to anon,authenticated,service_role');
  // ACL tests deliberately use callable fixtures with the exact retained RPC
  // identities. The account lease, customer-access and destructive reset tests
  // additionally execute the real predecessor/source bodies below.
  for(const signature of [...serviceContracts,...retired,...(withRestored?restored:[])]){
    await db.exec(`create function ${signature} returns integer language sql security definer as $$select 1$$;grant execute on function ${signature} to anon,authenticated,service_role`);
  }
  await db.exec(`drop function ${serviceContracts[0]}`);
  await db.exec(await sourceFunction('20260722001000_phase5c_execution_account_ownership.sql','acquire_execution_monitor_lease'));
  await db.exec(`grant execute on function ${serviceContracts[0]} to anon,authenticated,service_role;revoke all on function ${retired[2]} from public,service_role`);
  await db.exec(await sourceFunction('20260708120000_093_customer_access_admin_approval.sql','get_customer_access_state'));
  await db.exec(await sourceFunction('20260609003000_056_b6_5_true_small_batch_reset_hotfix.sql','admin_reset_trading_history_batch'));
  await db.exec('grant execute on function get_customer_access_state(uuid),admin_reset_trading_history_batch(integer,boolean) to anon,authenticated,service_role');
  return db;
}

test('MT5 safe view enforces existing owner/admin RLS and rejects every browser mutation, including column grants',async()=>{
  const db=await fixture();try{
    assert.equal((await asRole(db,'anon',null,()=>db.query('select * from mt5_accounts_safe'))).rows.length,2,'reproduces restored anonymous disclosure');
    await asRole(db,'authenticated',first,()=>db.exec(`update mt5_accounts_safe set execution_enabled=true where id='${second}'`));
    assert.equal((await db.query('select execution_enabled from mt5_accounts where id=$1',[second])).rows[0].execution_enabled,true,'reproduces cross-customer owner-view mutation');
    await db.exec('update mt5_accounts set execution_enabled=false');
    const before=(await db.query('select * from mt5_accounts order by id')).rows;
    const definition=(await db.query("select pg_get_viewdef('mt5_accounts_safe'::regclass,true) definition")).rows[0].definition;
    await db.exec(migration);await db.exec(migration);
    assert.equal((await db.query("select pg_get_viewdef('mt5_accounts_safe'::regclass,true) definition")).rows[0].definition,definition);
    for(const actor of [first,second]){
      assert.deepEqual((await asRole(db,'authenticated',actor,()=>db.query('select id from mt5_accounts_safe'))).rows,[{id:actor}]);
    }
    for(const role of ['anon','authenticated','service_role'])await asRole(db,role,role==='authenticated'?owner:null,async()=>{
      if(role==='anon')await assert.rejects(db.query('select nickname from mt5_accounts_safe'),/permission denied/);
      else assert.equal((await db.query('select * from mt5_accounts_safe')).rows.length,2);
      await assert.rejects(db.exec('update mt5_accounts_safe set execution_enabled=true'),/permission denied/);
    });
    assert.deepEqual((await db.query('select * from mt5_accounts order by id')).rows,before);
  }finally{await db.close();}
});

test('all retained operator reports require current administrator/service claims even through owner views; restaurant access and evidence survive',async()=>{
  const db=await fixture();try{
    const restaurantBefore=(await db.query("select relname,relacl,reloptions from pg_class where relname in('v_seller_items','v_restaurant_share_balance') order by relname")).rows;
    const evidenceBefore=(await db.query('select * from private_execution_evidence order by id')).rows;
    assert.equal((await asRole(db,'anon',null,()=>db.query('select * from active_trade_management_truth'))).rows.length,2);
    await db.exec(migration);
    for(const name of reportViews){
      await asRole(db,'anon',null,()=>assert.rejects(db.query(`select payload from ${name}`),/permission denied/));
      assert.equal((await asRole(db,'authenticated',first,()=>db.query(`select * from ${name}`))).rows.length,0,name);
      assert.equal((await asRole(db,'authenticated',owner,()=>db.query(`select * from ${name}`))).rows.length,2,name);
      assert.equal((await asRole(db,'service_role',null,()=>db.query(`select * from ${name}`))).rows.length,2,name);
      await asRole(db,'authenticated',owner,()=>assert.rejects(db.query(`update ${name} set balance=0`),/permission denied|cannot update view/));
      const mutationRights=(await db.query("select has_table_privilege('authenticated',$1,'UPDATE') authenticated,has_column_privilege('authenticated',$1,'balance','UPDATE') column_update,has_table_privilege('service_role',$1,'UPDATE') service",[name])).rows[0];
      assert.deepEqual(mutationRights,{authenticated:false,column_update:false,service:false});
    }
    assert.equal((await asRole(db,'authenticated',first,()=>db.query('select * from dependent_operator_report'))).rows.length,0);
    for(const name of ['certified_execution_account_latest','certified_runtime_latest']){
      for(const role of ['anon','authenticated'])await asRole(db,role,owner,()=>assert.rejects(db.query(`select * from ${name}`),/permission denied/));
      assert.equal((await asRole(db,'service_role',null,()=>db.query(`select * from ${name}`))).rows.length,2);
    }
    await db.query("update profiles set role='user' where id=$1",[owner]);
    assert.equal((await asRole(db,'authenticated',owner,()=>db.query('select * from dependent_operator_report'))).rows.length,0,'admin revocation applies immediately');
    assert.deepEqual((await db.query('select * from private_execution_evidence order by id')).rows,evidenceBefore);
    assert.deepEqual((await db.query("select relname,relacl,reloptions from pg_class where relname in('v_seller_items','v_restaurant_share_balance') order by relname")).rows,restaurantBefore);
    assert.deepEqual((await asRole(db,'anon',null,()=>db.query('select * from v_seller_items'))).rows,[{id:1,status:'paid'}]);
    assert.equal((await asRole(db,'anon',null,()=>db.query('select current_restaurant_id() id'))).rows[0].id,second);
  }finally{await db.close();}
});

test('exact worker RPC grants deny browsers, retain service lease and duplicate prevention, and do not revive retired Whop processing',async()=>{
  const db=await fixture();try{
    const args=[`${first}:bybit:fixture:${second}`,first,'bybit','fixture',second,owner,45];
    const lease='select acquire_execution_monitor_lease($1,$2,$3,$4,$5,$6,$7) acquired';
    assert.equal((await asRole(db,'anon',null,()=>db.query(lease,args))).rows[0].acquired,true,'reproduces anonymous monitor lease interference');
    await db.exec('delete from execution_monitor_leases');
    await db.exec(migration);
    for(const signature of [...serviceContracts,...restored]){
      const rights=(await db.query("select has_function_privilege('anon',$1,'EXECUTE') anon,has_function_privilege('authenticated',$1,'EXECUTE') authenticated,has_function_privilege('service_role',$1,'EXECUTE') service",[signature])).rows[0];
      assert.deepEqual(rights,{anon:false,authenticated:false,service:true},signature);
    }
    for(const signature of retired){
      const rights=(await db.query("select has_function_privilege('anon',$1,'EXECUTE') anon,has_function_privilege('authenticated',$1,'EXECUTE') authenticated",[signature])).rows[0];
      assert.deepEqual(rights,{anon:false,authenticated:false},signature);
    }
    assert.equal((await db.query("select has_function_privilege('service_role',$1,'EXECUTE') allowed",[retired[2]])).rows[0].allowed,false);
    for(const role of ['anon','authenticated'])await asRole(db,role,first,()=>assert.rejects(db.query(lease,args),/permission denied/));
    await asRole(db,'service_role',null,async()=>{
      assert.equal((await db.query(lease,args)).rows[0].acquired,true);
      assert.equal((await db.query(lease,args)).rows[0].acquired,false,'duplicate monitor claim still fails');
    });
    assert.equal((await db.query('select count(*)::int n from execution_monitor_leases')).rows[0].n,1);
  }finally{await db.close();}
});

test('legacy access RPC preserves own/admin/service response while blocking other customers and null identities',async()=>{
  const db=await fixture();try{
    const rpc='select * from get_customer_access_state($1)';
    assert.equal((await asRole(db,'anon',null,()=>db.query(rpc,[first]))).rows[0].payment_status,'paid');
    const before=(await asRole(db,'authenticated',first,()=>db.query(rpc,[first]))).rows;
    await db.exec(migration);
    assert.deepEqual((await asRole(db,'authenticated',first,()=>db.query(rpc,[first]))).rows,before);
    await asRole(db,'anon',null,()=>assert.rejects(db.query(rpc,[first]),/permission denied/));
    for(const [actor,target] of [[first,second],[null,first],[first,null]])await asRole(db,'authenticated',actor,()=>assert.rejects(db.query(rpc,[target]),/CUSTOMER_ACCESS_SCOPE_REQUIRED/));
    for(const [role,actor] of [['authenticated',owner],['service_role',null]]){
      assert.equal((await asRole(db,role,actor,()=>db.query(rpc,[second]))).rows[0].access_status,'expired');
    }
    assert.equal((await db.query('select count(*)::int n from customer_subscriptions')).rows[0].n,2);
  }finally{await db.close();}
});

test('anonymous reset bypass is closed before destructive statements; current administrator and trusted service contracts remain',async()=>{
  const db=await fixture();try{
    const reset='select admin_reset_trading_history_batch(1,false) result';
    assert.equal((await asRole(db,'anon',null,()=>db.query(reset))).rows[0].result.deleted_count,1,'reproduces anonymous destructive bypass in predecessor');
    await db.exec('insert into signal_outcomes values(1),(2) on conflict do nothing');
    await db.exec(migration);
    await asRole(db,'anon',null,()=>assert.rejects(db.query(reset),/permission denied/));
    for(const actor of [first,null])await asRole(db,'authenticated',actor,()=>assert.rejects(db.query(reset),/admin-only/));
    assert.equal((await db.query('select count(*)::int n from signal_outcomes')).rows[0].n,2);
    assert.equal((await asRole(db,'authenticated',owner,()=>db.query(reset))).rows[0].result.deleted_count,1);
    assert.equal((await asRole(db,'service_role',null,()=>db.query(reset))).rows[0].result.deleted_count,1);
    assert.equal((await db.query('select count(*)::int n from signals')).rows[0].n,2,'bounded admin reset still removes one dependency group per call');
  }finally{await db.close();}
});

test('product pricing/capacity reads survive while table and column browser writes are denied',async()=>{
  const db=await fixture();try{
    const before=(await db.query('select * from phase_h_products')).rows;
    await db.exec(migration);
    assert.equal((await db.query("select relrowsecurity from pg_class where oid='phase_h_products'::regclass")).rows[0].relrowsecurity,true);
    for(const actor of [first,owner])await asRole(db,'authenticated',actor,async()=>{
      assert.deepEqual((await db.query('select * from phase_h_products')).rows,before);
      await assert.rejects(db.exec('update phase_h_products set price_cents=0'),/permission denied/);
      await assert.rejects(db.exec('delete from phase_h_products'),/permission denied/);
    });
    await asRole(db,'anon',null,()=>assert.rejects(db.query('select price_cents from phase_h_products'),/permission denied/));
    assert.deepEqual((await db.query('select * from phase_h_products')).rows,before);
    await asRole(db,'service_role',null,()=>db.exec('update phase_h_products set capacity=21'));
    assert.equal((await db.query('select capacity from phase_h_products')).rows[0].capacity,21);
  }finally{await db.close();}
});

test('unexpected view types abort the whole migration; absent restored-only helpers need not be fabricated',async()=>{
  const db=await fixture({withRestored:false});try{
    await db.exec('drop view intelligence_feed_quality;create table intelligence_feed_quality(id integer)');
    await assert.rejects(db.exec(migration),/CONNECTED_OPERATOR_VIEW_REQUIRED/);
    await db.exec('rollback');
    assert.equal((await db.query("select relrowsecurity from pg_class where oid='phase_h_products'::regclass")).rows[0].relrowsecurity,false,'no partial catalog change');
    assert.equal((await asRole(db,'anon',null,()=>db.query('select * from mt5_accounts_safe'))).rows.length,2,'no partially altered view');
    await db.exec('drop table intelligence_feed_quality;create view intelligence_feed_quality as select * from private_execution_evidence');
    await db.exec('drop view signal_performance_summary_by_market_view, strategy_performance_by_market_view');
    await db.exec(migration);
    for(const name of restored)assert.equal((await db.query('select to_regprocedure($1) routine',[name])).rows[0].routine,null);
  }finally{await db.close();}
});
