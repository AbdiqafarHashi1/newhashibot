import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const account='33333333-3333-4333-8333-333333333333',instance='44444444-4444-4444-8444-444444444444';
const accountAlias='fixture-owner-demo',scopeKey=`${owner}:bybit:${accountAlias}:${instance}`;
const request={symbol:'ETHUSDT',side:'BUY',notionalCap:20,maxHoldSeconds:30};
const row=async(db:PGlite,sql:string,args:unknown[]=[]) => (await db.query<any>(sql,args)).rows[0];
async function database(){
 const db=new PGlite();try{
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
   create schema auth;create schema hashibot_private;
   grant usage on schema auth to anon,authenticated,service_role;
   create function auth.role() returns text language sql stable as $$select nullif(current_setting('fixture.role',true),'')$$;
   set fixture.role='service_role';
   create table auth.users(id uuid primary key);insert into auth.users values('${owner}'),('${other}');
   create table hashibot_profiles(id uuid primary key references auth.users(id),role text);insert into hashibot_profiles values('${owner}','admin'),('${other}','customer');
   create table connected_execution_accounts(id uuid primary key,customer_id uuid references auth.users(id),provider text,environment text,account_mode text,
    account_id text,execution_instance_id uuid,credential_ref text,provider_account_identity text,
    enabled boolean,monitor_enabled boolean,execution_enabled boolean,runtime_control text,
    launch_archived_at timestamptz,credentials_verified_at timestamptz,policy_overrides jsonb,
    environment_permitted boolean not null default true,notes text);
   create function public.execution_environment_permitted(p_account uuid) returns boolean language sql stable as $$select environment_permitted from connected_execution_accounts where id=p_account$$;
   create table phase_h_entitlements(id uuid primary key,customer_id uuid,execution_account_id uuid,source text,state text,valid_until timestamptz);
   create table execution_entitlement_bindings(execution_account_id uuid,customer_id uuid,entitlement_id uuid,state text);
   create table crypto_account_execution_truth(execution_account_id uuid,customer_id uuid,lifecycle_state text not null);
   create table ai_execution_reservations(execution_account_id uuid,customer_id uuid,state text not null);
   grant select,update on connected_execution_accounts to service_role;`);
  const policy={ai_execution:{personal_capital:{scope:{accountId:account,customerId:owner,provider:'BYBIT',environment:'DEMO'},approvedBy:owner,approvalId:'fixture-capital-approval',maximumCryptoLeverage:50,hardPerTradeRiskAmount:5}}};
  await db.query("insert into connected_execution_accounts(id,customer_id,provider,environment,account_mode,account_id,execution_instance_id,credential_ref,provider_account_identity,enabled,monitor_enabled,execution_enabled,runtime_control,credentials_verified_at,policy_overrides) values($1,$2,'bybit','demo','PERSONAL',$3,$4,'fixture-vault-ref','fixture-provider-identity',true,true,false,'PAUSE_NEW_ENTRIES',clock_timestamp()-interval '1 hour',$5)",[account,owner,accountAlias,instance,JSON.stringify(policy)]);
  const entitlement=crypto.randomUUID();await db.query("insert into phase_h_entitlements values($1,$2,$3,'OWNER_DEMO','ACTIVE',clock_timestamp()+interval '1 day')",[entitlement,owner,account]);
  await db.query("insert into execution_entitlement_bindings values($1,$2,$3,'ACTIVE')",[account,owner,entitlement]);
  // Use the actual production monitor table and acquisition function.
  const monitor=readFileSync('supabase/migrations/20260722001000_phase5c_execution_account_ownership.sql','utf8');
  await db.exec(monitor.slice(monitor.indexOf('CREATE TABLE IF NOT EXISTS public.execution_monitor_leases'),monitor.indexOf('-- credential_ref is a UUID string')));
  await db.exec(readFileSync('supabase/migrations/20261218134000_owner_bybit_demo_lifecycle.sql','utf8'));return db;
 }catch(error){await db.close();throw error;}
}
async function claim(db:PGlite,run=crypto.randomUUID(),body:unknown=request,who=owner,acct=account){
 return (await row(db,'select claim_owner_demo_lifecycle($1,$2,$3,$4) r',[who,acct,run,body==null?null:JSON.stringify(body)])).r;
}
async function save(db:PGlite,r:any,journal:unknown,release=false){
 return (await row(db,'select save_owner_demo_lifecycle($1,$2,$3,$4,$5) r',[r.id,r.lease_token,r.version,JSON.stringify(journal),release])).r;
}
const aborted=(journal:any,final:Record<string,unknown>={ownOrdersRemaining:0,noEntrySubmission:true,flat:false})=>({...journal,state:'ABORTED',final});
const issue=async(db:PGlite,body:unknown)=>(await row(db,'select issue_owner_demo_invocation($1) token',[JSON.stringify(body)])).token as string;
const consume=async(db:PGlite,token:string,body:unknown)=>(await row(db,'select consume_owner_demo_invocation($1,$2) consumed',[token,JSON.stringify(body)])).consumed;

test('lifecycle RPCs are service-only and the operator issuer retains strict function ACLs',async()=>{
 const db=await database();try{
  const signatures=['claim_owner_demo_lifecycle(uuid,uuid,uuid,jsonb)','save_owner_demo_lifecycle(uuid,uuid,integer,jsonb,boolean)','owner_demo_lifecycle_status(uuid,uuid,uuid)','issue_owner_demo_invocation(jsonb)','consume_owner_demo_invocation(text,jsonb)'];
  for(const signature of signatures)for(const role of ['anon','authenticated','service_role'])
   assert.equal((await row(db,"select has_function_privilege($1,$2,'EXECUTE') allowed",[role,'public.'+signature])).allowed,role==='service_role',`${role}:${signature}`);
  for(const table of ['owner_demo_lifecycle_tests','owner_demo_invocation_tickets'])for(const role of ['anon','authenticated','service_role'])
   assert.equal((await row(db,"select has_table_privilege($1,$2,'SELECT') allowed",[role,'hashibot_private.'+table])).allowed,false);
  await db.exec("set fixture.role='authenticated'");await assert.rejects(claim(db),/SERVICE_ROLE_REQUIRED/);
  await db.exec("set fixture.role='service_role'");
  for(const role of ['anon','authenticated']){
   await db.exec('set role '+role);
   await assert.rejects(issue(db,{action:'start',run_id:crypto.randomUUID(),customer_id:owner,execution_account_id:account}),/permission denied/);
   await assert.rejects(claim(db),/permission denied/);
   await db.exec('reset role');
  }
 }finally{await db.close();}
});

test('new demo runs require exact paused approved owner scope, current entitlement, and no live reservations',async()=>{
 const db=await database();try{
  const invalidRequests=[null,{...request,symbol:'BTCUSDT'},{...request,side:'SELL'},{...request,notionalCap:51},{...request,maxHoldSeconds:61},{...request,maxHoldSeconds:30.1},{...request,extra:true}];
  for(const body of invalidRequests)await assert.rejects(claim(db,crypto.randomUUID(),body),/BOUNDED_REQUEST_REQUIRED/);
  await assert.rejects(claim(db,crypto.randomUUID(),request,other),/OWNER_DEMO_ACCOUNT_REQUIRED/);
  const variations:[string,string][]=[
   ["provider='binance'","provider='bybit'"],["environment='live'","environment='demo'"],["account_mode='PROP'","account_mode='PERSONAL'"],
   ['enabled=false','enabled=true'],['monitor_enabled=false','monitor_enabled=true'],['execution_enabled=true','execution_enabled=false'],
   ["runtime_control='RUN'","runtime_control='PAUSE_NEW_ENTRIES'"],['launch_archived_at=clock_timestamp()','launch_archived_at=null'],
   ['credentials_verified_at=null',"credentials_verified_at=clock_timestamp()-interval '1 hour'"],['environment_permitted=false','environment_permitted=true'],
   ["credential_ref=''","credential_ref='fixture-vault-ref'"],["provider_account_identity=''","provider_account_identity='fixture-provider-identity'"]];
  for(const [bad,restore] of variations){await db.exec('update connected_execution_accounts set '+bad);await assert.rejects(claim(db),/PAUSED_APPROVED_ACCOUNT_REQUIRED/,bad);await db.exec('update connected_execution_accounts set '+restore);}
  const approved=(await row(db,'select policy_overrides from connected_execution_accounts')).policy_overrides;
  for(const mutation of [
   (p:any)=>{p.scope.accountId=other;},(p:any)=>{p.scope.customerId=other;},(p:any)=>{p.approvedBy=other;},
   (p:any)=>{p.maximumCryptoLeverage=0;},(p:any)=>{p.hardPerTradeRiskAmount=0;},(p:any)=>{delete p.approvalId;},
  ]){const changed=structuredClone(approved);mutation(changed.ai_execution.personal_capital);await db.query('update connected_execution_accounts set policy_overrides=$1',[JSON.stringify(changed)]);await assert.rejects(claim(db),/PAUSED_APPROVED_ACCOUNT_REQUIRED/);}
  await db.query('update connected_execution_accounts set policy_overrides=$1',[JSON.stringify(approved)]);
  await db.exec("update hashibot_profiles set role='customer' where role='admin'");await assert.rejects(claim(db),/PAUSED_APPROVED_ACCOUNT_REQUIRED/);await db.query("update hashibot_profiles set role='admin' where id=$1",[owner]);
  await db.exec("update phase_h_entitlements set source='CUSTOMER' ");await assert.rejects(claim(db),/PAUSED_APPROVED_ACCOUNT_REQUIRED/);await db.exec("update phase_h_entitlements set source='OWNER_DEMO'");
  await db.exec("update phase_h_entitlements set valid_until=clock_timestamp()-interval '1 second'");await assert.rejects(claim(db),/PAUSED_APPROVED_ACCOUNT_REQUIRED/);await db.exec("update phase_h_entitlements set valid_until=clock_timestamp()+interval '1 hour'");
  await db.query("insert into crypto_account_execution_truth values($1,$2,'ENTRY_SUBMITTED')",[account,owner]);await assert.rejects(claim(db),/PAUSED_APPROVED_ACCOUNT_REQUIRED/);await db.exec("update crypto_account_execution_truth set lifecycle_state='CLOSED'");
  await db.query("insert into ai_execution_reservations values($1,$2,'RESERVED')",[account,owner]);await assert.rejects(claim(db),/PAUSED_APPROVED_ACCOUNT_REQUIRED/);await db.exec("update ai_execution_reservations set state='RELEASED'");
  const r=await claim(db);assert.equal(r.scope.maximum_test_risk,1);assert.equal(r.scope.maximum_leverage,20);assert.equal(r.scope.execution_scope_key,scopeKey);
  assert.equal((await row(db,'select count(*)::int n from hashibot_private.owner_demo_lifecycle_tests')).n,1,'failed scope checks never create runs');
 }finally{await db.close();}
});

test('one active run per account and same-run binding/idempotence share the real monitor lock',async()=>{
 const db=await database();try{
  const r=await claim(db);await assert.rejects(claim(db,r.id),/OWNER_DEMO_RUN_BUSY/);await assert.rejects(claim(db,r.id,{...request,notionalCap:21}),/RUN_BINDING_MISMATCH/);
  await assert.rejects(claim(db),/owner_demo_lifecycle_one_active/);
  const unrelated=crypto.randomUUID();const held=(await row(db,"select acquire_execution_monitor_lease($1,$2,'bybit',$3,$4,$5,120) held",[scopeKey,owner,accountAlias,instance,unrelated])).held;assert.equal(held,false);
  const released=await save(db,r,{...r.journal,state:'WAITING_ENTRY'},true);assert.equal(released.lease_token,null);assert.equal(released.completed_at,null);
  const resumed=await claim(db,r.id,null);assert.equal(resumed.id,r.id);assert.notEqual(resumed.lease_token,r.lease_token);assert.deepEqual(resumed.request,request);
  const status=(await row(db,'select owner_demo_lifecycle_status($1,$2,$3) r',[owner,account,r.id])).r;assert(!('lease_token'in status));assert.equal(status.version,1);
  await assert.rejects(db.query('select owner_demo_lifecycle_status($1,$2,$3)',[other,account,r.id]),/RUN_NOT_FOUND/);
  const finished=await save(db,resumed,aborted(resumed.journal));assert(finished.completed_at);assert.equal(finished.lease_token,null);
  assert.deepEqual(await claim(db,r.id,request),finished,'completed exact run is idempotent');
  await assert.rejects(claim(db,r.id,{...request,notionalCap:22}),/RUN_BINDING_MISMATCH/);
  const fresh=await claim(db);assert.notEqual(fresh.id,r.id);
 }finally{await db.close();}
});

test('normal monitor contention rolls back a new journal; lost shared monitor lease rejects saves',async()=>{
 const db=await database();try{
  const monitorRun=crypto.randomUUID();assert.equal((await row(db,"select acquire_execution_monitor_lease($1,$2,'bybit',$3,$4,$5,120) ok",[scopeKey,owner,accountAlias,instance,monitorRun])).ok,true);
  await assert.rejects(claim(db),/OWNER_DEMO_ACCOUNT_MONITOR_BUSY/);assert.equal((await row(db,'select count(*)::int n from hashibot_private.owner_demo_lifecycle_tests')).n,0);
  await db.exec("update execution_monitor_leases set expires_at=clock_timestamp()-interval '1 second'");const r=await claim(db);
  await db.query('update execution_monitor_leases set run_id=$1',[monitorRun]);await assert.rejects(save(db,r,{...r.journal,state:'PREFLIGHT'}),/SHARED_MONITOR_LEASE_LOST/);
  assert.equal((await row(db,'select version from hashibot_private.owner_demo_lifecycle_tests where id=$1',[r.id])).version,0);
  await db.query("update execution_monitor_leases set run_id=$1,expires_at=clock_timestamp()-interval '1 second'",[r.id]);await assert.rejects(save(db,r,r.journal),/SHARED_MONITOR_LEASE_LOST/);
 }finally{await db.close();}
});

test('plan, protection, preflight, and each command request/time/acknowledgement remain immutable',async()=>{
 const db=await database();try{
  let r=await claim(db);const command={request:{symbol:'ETHUSDT',orderLinkId:'unit-entry',qty:'0.001'},requestedAt:'2026-12-18T11:00:00.000Z',state:'REQUESTED'};
  r=await save(db,r,{...r.journal,state:'ENTRY_REQUESTED',plan:{quantity:0.001},preflight:{flat:true},protection:{stopPrice:100},commands:{entry:command}});
  for(const changed of [
   {...r.journal,plan:{quantity:0.002}},{...r.journal,preflight:{flat:false}},{...r.journal,protection:{stopPrice:99}},
  ])await assert.rejects(save(db,r,changed),/IMMUTABLE_JOURNAL_REQUIRED/);
  for(const commands of [{},{entry:{...command,request:{...command.request,qty:'0.002'}}},{entry:{...command,requestedAt:'2026-12-18T11:01:00.000Z'}}])
   await assert.rejects(save(db,r,{...r.journal,commands}),/COMMAND_IMMUTABLE/);
  r=await save(db,r,{...r.journal,commands:{entry:{...command,state:'ACKNOWLEDGED',ackId:'native-entry'}}});
  await assert.rejects(save(db,r,{...r.journal,commands:{entry:{...r.journal.commands.entry,ackId:'different'}}}),/COMMAND_IMMUTABLE/);
  await assert.rejects(save(db,{...r,version:r.version-1},r.journal),/LEASE_OR_VERSION_LOST/);
  await assert.rejects(save(db,{...r,lease_token:crypto.randomUUID()},r.journal),/LEASE_OR_VERSION_LOST/);
 }finally{await db.close();}
});

test('ABORTED missing native proof never releases; proven no-entry abort may preserve an existing unrelated position',async()=>{
 const db=await database();try{
  const r=await claim(db);
  for(const final of [{},{ownOrdersRemaining:0},{ownOrdersRemaining:0,noEntrySubmission:false},{ownOrdersRemaining:0,flat:true},{ownOrdersRemaining:1,noEntrySubmission:true}])
   await assert.rejects(save(db,r,aborted(r.journal,final)),/NATIVE_TERMINAL_PROOF_REQUIRED/);
  assert.equal((await row(db,'select completed_at from hashibot_private.owner_demo_lifecycle_tests where id=$1',[r.id])).completed_at,null);
  const done=await save(db,r,aborted(r.journal,{ownOrdersRemaining:0,noEntrySubmission:true,flat:false}));assert(done.completed_at);assert.equal(done.journal.final.flat,false);
  assert.equal((await row(db,'select state from execution_monitor_leases')).state,'completed');
  const entry=await claim(db),withEntry=await save(db,entry,{...entry.journal,commands:{entry:{request:{qty:'0.001'},requestedAt:'2026-12-18T11:00:00Z'}}});
  await assert.rejects(save(db,withEntry,aborted(withEntry.journal,{ownOrdersRemaining:0,noEntrySubmission:true,flat:false})),/NATIVE_TERMINAL_PROOF_REQUIRED/);
  const cancel=await save(db,withEntry,aborted(withEntry.journal,{ownOrdersRemaining:0,entryTerminalUnfilled:true,flat:true}));assert(cancel.completed_at);
 }finally{await db.close();}
});

test('COMPLETE requires native flatness, fill reconciliation, and zero remaining owned orders',async()=>{
 const db=await database();try{
  const r=await claim(db);
  for(const final of [{ownOrdersRemaining:0},{ownOrdersRemaining:0,flat:true},{ownOrdersRemaining:0,flat:true,fillsReconciled:false},{ownOrdersRemaining:1,flat:true,fillsReconciled:true}])
   await assert.rejects(save(db,r,{...r.journal,state:'COMPLETE',final}),/NATIVE_TERMINAL_PROOF_REQUIRED/);
  const done=await save(db,r,{...r.journal,state:'COMPLETE',final:{ownOrdersRemaining:0,flat:true,fillsReconciled:true}});assert(done.completed_at);
 }finally{await db.close();}
});

test('service-role account updates work when inactive and cannot change an active test scope or enable entries',async()=>{
 const db=await database();try{
  await db.exec("set role service_role;update connected_execution_accounts set notes='before run'");
  const r=await claim(db);await db.exec("update connected_execution_accounts set notes='during run'");
  for(const change of ["execution_enabled=true","runtime_control='RUN'","enabled=false","monitor_enabled=false","credential_ref='other-ref'","provider_account_identity='other-provider'","environment='live'","account_id='other-account'","policy_overrides='{}'"])
   await assert.rejects(db.exec('update connected_execution_accounts set '+change),/UNFINISHED_RECOVER_BEFORE_ACCOUNT_CHANGE/);
  await save(db,r,aborted(r.journal));await db.exec("update connected_execution_accounts set execution_enabled=true,runtime_control='RUN'");
  assert.equal((await row(db,'select execution_enabled from connected_execution_accounts')).execution_enabled,true);
 }finally{await db.close();}
});

test('operator invocation tickets are exact-body, single-use, short-lived, hashed, and account scoped',async()=>{
 const db=await database();try{
  const body={action:'start',run_id:crypto.randomUUID(),customer_id:owner,execution_account_id:account};
  const token=await issue(db,body);assert.equal(token.length,72);
  const stored=await row(db,'select token_hash,extract(epoch from(expires_at-created_at)) seconds from hashibot_private.owner_demo_invocation_tickets');
  assert.match(stored.token_hash,/^[0-9a-f]{64}$/);assert.notEqual(stored.token_hash,token);assert(Number(stored.seconds)>119&&Number(stored.seconds)<=120);
  assert.equal(await consume(db,token,{...body,action:'close'}),false);assert.equal(await consume(db,token,{...body,run_id:crypto.randomUUID()}),false);
  assert.equal(await consume(db,token,body),true);assert.equal(await consume(db,token,body),false);
  const expired=await issue(db,body);await db.exec("update hashibot_private.owner_demo_invocation_tickets set expires_at=clock_timestamp()-interval '1 second' where consumed_at is null");assert.equal(await consume(db,expired,body),false);
  assert.equal(await consume(db,'wrong-length',body),false);
  await assert.rejects(issue(db,{...body,customer_id:other}),/OPERATOR_SCOPE_REQUIRED/);
  await assert.rejects(issue(db,{...body,action:'enable'}),/OPERATOR_SCOPE_REQUIRED/);
  await assert.rejects(issue(db,{...body,run_id:'bad'}),/OPERATOR_SCOPE_REQUIRED/);
  await assert.rejects(issue(db,{...body,run_id:'------------------------------------'}),/OPERATOR_SCOPE_REQUIRED/);
  const missing={...body} as any;delete missing.run_id;await assert.rejects(issue(db,missing),/OPERATOR_SCOPE_REQUIRED/);
 }finally{await db.close();}
});

test('only the ticket issuer accepts an actual postgres session without a JWT claim',async()=>{
 const db=await database();try{
  const body={action:'start',run_id:crypto.randomUUID(),customer_id:owner,execution_account_id:account};
  await db.exec('set session authorization postgres;reset fixture.role');
  const identity=await row(db,'select current_user,session_user,auth.role() claim_role');assert.equal(identity.session_user,'postgres');assert.equal(identity.current_user,'postgres');assert.equal(identity.claim_role,null);
  const operatorToken=await issue(db,body);assert.equal(operatorToken.length,72);
  await assert.rejects(consume(db,operatorToken,body),/SERVICE_ROLE_REQUIRED/);
  await assert.rejects(claim(db),/SERVICE_ROLE_REQUIRED/);
  await assert.rejects(db.query('select owner_demo_lifecycle_status($1,$2,$3)',[owner,account,body.run_id]),/SERVICE_ROLE_REQUIRED/);
  await assert.rejects(db.query('select save_owner_demo_lifecycle($1,$2,0,$3)',[body.run_id,crypto.randomUUID(),JSON.stringify({schema:'owner-demo-lifecycle/v1',kind:'OPERATOR_DEMO_TEST',commands:{}})]),/SERVICE_ROLE_REQUIRED/);
  for(const role of ['anon','authenticated']){await db.exec('set role '+role);await assert.rejects(issue(db,body),/permission denied/);await db.exec('reset role');}
  await db.exec("set fixture.role='service_role';set session authorization service_role");
  const serviceIdentity=await row(db,'select current_user,session_user,auth.role() claim_role');assert.equal(serviceIdentity.session_user,'service_role');assert.equal(serviceIdentity.claim_role,'service_role');
  const serviceToken=await issue(db,body);assert.equal(serviceToken.length,72);
  assert.equal(await consume(db,operatorToken,body),true);assert.equal(await consume(db,serviceToken,body),true);
 }finally{await db.close();}
});
