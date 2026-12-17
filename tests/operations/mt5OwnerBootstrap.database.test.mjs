import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {build} from 'esbuild';
import {runInNewContext} from 'node:vm';
import {createRequire} from 'node:module';
import {webcrypto,createHash} from 'node:crypto';
const owner='11111111-1111-4111-8111-111111111111',customer='22222222-2222-4222-8222-222222222222',shared='33333333-3333-4333-8333-333333333333',unconfirmed='44444444-4444-4444-8444-444444444444';
const execution='55555555-5555-4555-8555-555555555555',native='66666666-6666-4666-8666-666666666666';
const hash=value=>createHash('sha256').update(value).digest('hex');
const migration=await readFile('supabase/migrations/20261217005253_mt5_owner_bootstrap.sql','utf8');
const functionSql=(sql,name)=>{const at=sql.search(new RegExp(`create (?:or replace )?function public\\.${name}\\(`,'i'));assert.ok(at>=0,name);const source=sql.slice(at),tag=source.match(/\bas\s+(\$[a-z_]*\$)/i)[1],first=source.indexOf(tag);return source.slice(0,source.indexOf(tag,first+tag.length)+tag.length+1);};
async function fixture(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create schema vault;create schema hashibot_private;
 create function auth.role() returns text language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claim.role',true),''),'service_role')$$;
 create table auth.users(id uuid primary key,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz);
 insert into auth.users values('${owner}',now(),null,null),('${customer}',now(),null,null),('${shared}',now(),null,null),('${unconfirmed}',null,null,null);
 create table hashibot_profiles(id uuid primary key references auth.users,role text);insert into hashibot_profiles values('${owner}','admin'),('${customer}','user'),('${unconfirmed}','admin');
 create table vault.secrets(id uuid primary key default gen_random_uuid(),name text unique,decrypted_secret text);
 create view vault.decrypted_secrets as select * from vault.secrets;
 create function vault.create_secret(value text,label text,description text) returns uuid language plpgsql as $$declare reference uuid;begin insert into vault.secrets(name,decrypted_secret) values(label,value) returning id into reference;return reference;end$$;
 create table connected_execution_accounts(id uuid primary key,customer_id uuid,provider text,environment text,account_mode text default 'PERSONAL',provider_account_identity text,credentials_verified_at timestamptz,credential_ref text,
 execution_enabled boolean not null default false,runtime_control text default 'PAUSE_NEW_ENTRIES',provider_health text,enabled boolean,monitor_enabled boolean,last_synchronized_at timestamptz,phase_h_certification_status text,policy_overrides jsonb default '{}',updated_at timestamptz default now());
 insert into connected_execution_accounts(id,customer_id,provider,environment) values('${execution}','${owner}','MT5_PERSONAL','demo');
 create table provider_connections(id uuid primary key default gen_random_uuid(),customer_id uuid,execution_account_id uuid,provider text,environment text,state text,bridge_identity text,capabilities jsonb default '{}',last_verified_at timestamptz,last_heartbeat_at timestamptz,safe_error_code text,updated_at timestamptz);
 insert into provider_connections(customer_id,execution_account_id,provider,environment,state) values('${owner}','${execution}','MT5','demo','NOT_STARTED');
 create table mt5_bridge_registry(id uuid default gen_random_uuid(),bridge_id text primary key,owner_id uuid,worker_id text,status text,last_heartbeat_at timestamptz,lease_expires_at timestamptz,revoked_at timestamptz,hostname text,platform text,agent_version text,process_id text,started_at timestamptz,supported_account_classes text[],startup_stage text,command_polling_state text,last_error_code text,last_error_message text,ip_address text,connection_info jsonb default '{}');
 create table mt5_accounts(id uuid primary key default gen_random_uuid(),user_id uuid,owner_kind text,broker text,server text,account_number_ciphertext bytea,password_ciphertext bytea,account_number_hash text,account_number_last4 text,nickname text,currency text,leverage integer,
 account_type text,execution_mode text,credential_capability text,credential_ref uuid not null default gen_random_uuid(),operational boolean default false,monitor_enabled boolean default true,execution_enabled boolean default false,connection_status text,provider_health text,policy jsonb default '{}',bridge_id text references mt5_bridge_registry,terminal_authenticated boolean default false,last_heartbeat_at timestamptz,last_sync_at timestamptz,updated_at timestamptz default now(),created_at timestamptz default now(),unique(user_id,broker,server,account_number_hash));
 create view mt5_accounts_safe as select id,user_id,broker,server,credential_ref,nickname,account_type,execution_mode,execution_enabled,bridge_id from mt5_accounts;
 create table hashibridge_pairing_codes(id uuid primary key default gen_random_uuid(),customer_id uuid,execution_account_id uuid,connection_id uuid,code_hash text,expires_at timestamptz,used_at timestamptz,revoked_at timestamptz,attempt_count integer default 0,created_at timestamptz default now());
 create unique index one_pending_pairing on hashibridge_pairing_codes(execution_account_id) where used_at is null and revoked_at is null;
 create table phase_h_audit_events(id uuid default gen_random_uuid(),customer_id uuid,execution_account_id uuid,actor_id uuid,event_type text,safe_metadata jsonb);
 create table mt5_scanner_feeds(id uuid default gen_random_uuid(),bridge_id text unique,feed_identity text unique,history_account_id uuid,owner_controlled boolean,execution_account_id uuid,enabled boolean,status text,last_heartbeat_at timestamptz,last_valid_candle_at timestamptz,validation_evidence jsonb default '{}');
 `);
 const bridge=await readFile('supabase/migrations/20260729020000_phase5d_bridge_registration_hotfix.sql','utf8');await db.exec(functionSql(bridge,'register_mt5_bridge'));
 const pairing=await readFile('supabase/migrations/20261030172615_bounded_live_execution.sql','utf8');await db.exec(functionSql(pairing,'consume_customer_environment_pairing'));
 await db.exec(migration);
 return db;
}
const bundleCache=new Map();
async function bundle(name){if(!bundleCache.has(name))bundleCache.set(name,build({entryPoints:[`supabase/functions/${name}/index.ts`],bundle:true,platform:'node',format:'cjs',write:false,logLevel:'silent',plugins:[{name:'platform',setup(b){b.onResolve({filter:/^(npm:|jsr:)/},a=>({path:a.path,namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path.includes('supabase-js')?'export const createClient=()=>globalThis.__client;':'export {};',loader:'js'}));}}]}));return (await bundleCache.get(name)).outputFiles[0].text;}
function clientFor(db,calls){
 const columns=/^[a-z_][a-z0-9_]*$/;
 function query(table){assert.ok(columns.test(table));let filters=[],values=[],selected='*',limit=null,operation='select',changes;
  const q={select(fields='*'){selected=fields;return q;},eq(field,value){assert.ok(columns.test(field));values.push(value);filters.push(`${field}=$${values.length}`);return q;},in(field,list){assert.ok(columns.test(field));const slots=list.map(value=>{values.push(value);return `$${values.length}`});filters.push(`${field} in(${slots.join(',')})`);return q;},insert(value){operation='insert';changes=value;return q;},update(value){operation='update';changes=value;return q;},limit(value){limit=value;return q;},async single(){return execute(true,true)},async maybeSingle(){return execute(true,false)},then(resolve,reject){return execute(false,false).then(resolve,reject)}};
  async function execute(single,required){try{let sql,params=[...values];if(operation==='select'){assert.ok(selected==='*'||selected.split(',').every(v=>columns.test(v)));sql=`select ${selected} from ${table}${filters.length?' where '+filters.join(' and '):''}${limit!==null?' limit '+Number(limit):''}`;}
   else {const keys=Object.keys(changes);assert.ok(keys.every(k=>columns.test(k)));const bound=keys.map(k=>{const value=changes[k];params.push(k.endsWith('_ciphertext')?Buffer.from(value.slice(2),'hex'):value&&typeof value==='object'?JSON.stringify(value):value);return `$${params.length}`;});sql=operation==='insert'?`insert into ${table}(${keys.join(',')}) values(${bound.join(',')}) returning ${selected}`:`update ${table} set ${keys.map((k,i)=>`${k}=${bound[i]}`).join(',')}${filters.length?' where '+filters.join(' and '):''} returning ${selected}`;}
   calls.push(`${operation}:${table}`);const rows=(await db.query(sql,params)).rows.map(row=>Object.fromEntries(Object.entries(row).map(([key,value])=>[key,value instanceof Uint8Array?'\\x'+Buffer.from(value).toString('hex'):value])));if(required&&rows.length!==1)throw Error('EXPECTED_SINGLE');return {data:single?rows[0]??null:rows,error:null};
   }catch(error){return {data:null,error:{message:error.message,code:error.code}};}}
  return q;
 }
 const order={ensure_mt5_credential_key:['p_candidate'],read_mt5_credential_key:['p_reference'],mt5_owner_bootstrap_status:['p_actor','p_account','p_execution_account'],provision_mt5_owner_bootstrap:['p_actor','p_account','p_execution_account','p_expected_revision','p_expected_bridge','p_token_hash','p_pairing_hash'],resolve_mt5_bootstrap_token:['p_token_hash'],register_scoped_mt5_bridge:['p_token_hash','p_instance','p_hostname','p_platform','p_agent_version','p_process_id'],consume_customer_environment_pairing:['p_customer_id','p_execution_account_id','p_mt5_account_id','p_bridge_id','p_worker_id','p_code_hash','p_environment']};
 return {auth:{getUser:async token=>({data:{user:{admin:{id:owner},customer:{id:customer},shared:{id:shared,user_metadata:{role:'admin'}},unconfirmed:{id:unconfirmed}}[token]??null},error:null})},from:query,async rpc(name,args){calls.push(`rpc:${name}`);assert.ok(order[name],name);try{const params=order[name].map(k=>args[k]);return {data:(await db.query(`select public.${name}(${params.map((_,i)=>`$${i+1}`).join(',')}) value`,params)).rows[0].value,error:null};}catch(error){return {data:null,error:{message:error.message,code:error.code}};}}};
}
async function endpoint(db,name,env={}){let handler;const calls=[],logs=[];runInNewContext(await bundle(name),{__client:clientFor(db,calls),Request,Response,Headers,URL,TextEncoder,TextDecoder,crypto:webcrypto,require:createRequire(import.meta.url),console:{error:()=>logs.push('error'),warn:()=>logs.push('warn'),log:()=>{}},fetch(){throw Error('NETWORK_FORBIDDEN');},Deno:{env:{get:key=>({SUPABASE_URL:'https://local.invalid',SUPABASE_ANON_KEY:'public-fixture',SUPABASE_SERVICE_ROLE_KEY:'private-fixture',...env})[key]},serve:value=>{handler=value}}});return {calls,logs,async call(action,body={},token='admin'){const headers={'Content-Type':'application/json',...(name==='mt5-bridge'?{'X-MT5-Bridge-Token':token}:token?{Authorization:`Bearer ${token}`}:{})};const response=await handler(new Request(`https://local.invalid/functions/v1/${name}${name==='mt5-bridge'?'?action='+action:''}`,{method:'POST',headers,body:JSON.stringify(name==='mt5-bridge'?body:{action,...body})}));return {status:response.status,body:await response.json(),headers:response.headers};}};}
const details={executionAccountId:execution,broker:'Fixture Broker',server:'Fixture-Demo',accountNumber:'123456789',password:'synthetic-demo-password',nickname:'Demo',currency:'USD',leverage:100,accountType:'demo',executionMode:'demo',ownerKind:'customer',credentialCapability:'master',operational:false};
async function connect(api,patch={}){const r=await api.call('connect',{...details,...patch});assert.equal(r.status,200,JSON.stringify(r.body));return r.body.accountId;}
async function provision(api,id,patch={}){const r=await api.call('provision_bridge',{accountId:id,executionAccountId:execution,expectedRevision:0,expectedBridgeId:null,...patch});assert.equal(r.status,201,JSON.stringify(r.body));return r.body.bootstrap;}
const bodyFor=(b,instance=crypto.randomUUID())=>({bridge_id:b.bridge_id,worker_id:b.worker_id,account_id:b.account_id,owner_id:b.owner_id,credential_ref:b.credential_ref,instance_id:instance});

test('actual HTTP creates versioned Vault credentials and an atomic paused scoped download; admin, CAS and secret boundaries hold',async()=>{
 const db=await fixture();try{const api=await endpoint(db,'mt5-accounts');
  for(const actor of ['customer','shared',''])assert.equal((await api.call('connect',details,actor)).status,actor?403:401);
  const id=await connect(api);const row=(await db.query('select * from mt5_accounts where id=$1',[id])).rows[0];assert.equal(row.credential_key_version,2);assert.ok(row.credential_key_ref);assert.equal(row.execution_enabled,false);assert.equal(row.bridge_id,null);assert.equal((await db.query('select count(*)::int n from vault.secrets')).rows[0].n,1);
  assert.equal((await api.call('bootstrap_status',{accountId:id},'unconfirmed')).status,403);
  const state=await api.call('bootstrap_status',{accountId:id});assert.equal(state.body.bootstrap.revision,0);assert.equal(state.body.bootstrap.can_provision,true);assert.ok(!JSON.stringify(state.body).includes('token'));
  const b=await provision(api,id);assert.match(b.bridge_token,/^hbmt5_[a-f0-9]{64}$/);assert.match(b.pairing_code,/^\d{10}$/);assert.equal(b.execution_enabled,false);assert.ok(Date.parse(b.pairing_expires_at)>Date.now()+55*60_000);
  const stored=(await db.query('select * from hashibot_private.mt5_bridge_bootstraps where account_id=$1',[id])).rows[0];assert.equal(stored.token_hash,hash(b.bridge_token));assert.ok(!JSON.stringify(stored).includes(b.bridge_token));
  const canonical=(await db.query('select * from connected_execution_accounts where id=$1',[execution])).rows[0];assert.equal(canonical.execution_enabled,false);assert.equal(canonical.runtime_control,'PAUSE_NEW_ENTRIES');assert.equal(canonical.credentials_verified_at,null);assert.equal(canonical.provider_account_identity,null);
  const repeated=await api.call('provision_bridge',{accountId:id,executionAccountId:execution,expectedRevision:0,expectedBridgeId:null});assert.equal(repeated.status,409);assert.match(repeated.body.error.code,/CHANGED_RELOAD/);assert.equal((await db.query('select revision from hashibot_private.mt5_bridge_bootstraps')).rows[0].revision,1);
  const safe=await api.call('bootstrap_status',{accountId:id});assert.equal(safe.body.bootstrap.revision,1);assert.ok(!JSON.stringify(safe.body).includes(b.bridge_token));assert.match(safe.headers.get('Cache-Control'),/no-store/);
  await db.exec('set role authenticated');await assert.rejects(db.query('select * from hashibot_private.mt5_bridge_bootstraps'),/permission denied/);await assert.rejects(db.query('select ensure_mt5_credential_key($1)',['a'.repeat(64)]),/permission denied/);await db.exec('reset role');
 }finally{await db.close();}
});

test('actual scoped bridge HTTP binds every action, decrypts only its own credential, requires native pairing and supports safe restart',async()=>{
 const db=await fixture();try{const api=await endpoint(db,'mt5-accounts'),id=await connect(api),b=await provision(api,id),bridge=await endpoint(db,'mt5-bridge'),body=bodyFor(b);
  const deniedBefore=bridge.calls.length;
  for(const patch of [{account_id:customer},{owner_id:customer},{bridge_id:'other'},{worker_id:'other'},{instance_id:'invalid'}])assert.equal((await bridge.call('register_bridge',{...body,...patch},b.bridge_token)).status,403);
  assert.equal(bridge.calls.slice(deniedBefore).filter(x=>x==='rpc:register_scoped_mt5_bridge').length,0);
  assert.equal((await bridge.call('register_bridge',body,'hbmt5_'+'f'.repeat(64))).status,401);
  assert.equal((await bridge.call('register_bridge',body,b.bridge_token)).status,200);
  const credential=await bridge.call('retrieve_credential',body,b.bridge_token);assert.equal(credential.status,200);assert.equal(credential.body.credential.login,details.accountNumber);assert.equal(credential.body.credential.password,details.password);assert.match(credential.headers.get('Cache-Control'),/no-store/);
  assert.equal((await bridge.call('discover_accounts',{...body,account_ids:[customer]},b.bridge_token)).status,403);
  const discovered=await bridge.call('discover_accounts',{...body,account_ids:[id]},b.bridge_token);assert.deepEqual(discovered.body.accounts.map(a=>a.account_id),[id]);
  const proof={connected:true,environment:'demo',trade_allowed:true,trade_expert:true};const pair={...body,execution_account_id:execution,pairing_code:b.pairing_code,account_proof:proof};
  assert.equal((await bridge.call('pair_customer_account',{...pair,account_proof:{...proof,environment:'live'}},b.bridge_token)).status,403);
  assert.equal((await bridge.call('pair_customer_account',{...pair,account_proof:{...proof,connected:false}},b.bridge_token)).status,409);
  const paired=await bridge.call('pair_customer_account',pair,b.bridge_token);assert.equal(paired.status,200,JSON.stringify(paired.body));assert.equal(paired.body.pairing.execution_enabled,false);
  assert.equal((await db.query('select provider_account_identity from connected_execution_accounts where id=$1',[execution])).rows[0].provider_account_identity,id);
  for(const action of ['assign_account','discover_accounts','retrieve_credential','heartbeat','poll_commands','ack_command','sync_state','sync_symbols','pair_customer_account','gold_turbo_lease']){
   const changed=await bridge.call(action,{...pair,account_id:customer},b.bridge_token);assert.equal(changed.status,403,action);
  }
  assert.equal((await bridge.call('publish_market_data',{...body,feed_identity:'customer-feed'},b.bridge_token)).status,403);
  const next=bodyFor(b);assert.equal((await bridge.call('register_bridge',next,b.bridge_token)).status,409,'copied package may not replace current process');
  await db.query("update mt5_bridge_registry set lease_expires_at=now()-interval '1 minute' where bridge_id=$1",[b.bridge_id]);
  assert.equal((await bridge.call('register_bridge',next,b.bridge_token)).status,200);
  assert.equal((await bridge.call('heartbeat',body,b.bridge_token)).status,403,'old process lost its scope');
  await db.query('update mt5_accounts set operational=true where id=$1',[id]);assert.equal((await bridge.call('assign_account',next,b.bridge_token)).status,200,'restart keeps canonical assignment');
  await db.exec("update hashibridge_pairing_codes set expires_at=now()-interval '1 hour'");
  const restart=await bridge.call('pair_customer_account',{...pair,instance_id:next.instance_id},b.bridge_token);assert.equal(restart.status,200);assert.equal(restart.body.pairing.reused,true);
  await db.exec("update provider_connections set state='DISCONNECTED'");assert.equal((await bridge.call('pair_customer_account',{...pair,instance_id:next.instance_id},b.bridge_token)).status,401,'revocation cannot be bypassed');
  for(const action of ['register_bridge','retrieve_credential','heartbeat'])assert.equal((await bridge.call(action,next,b.bridge_token)).status,401,'disconnected token cannot '+action);
  await db.query('update mt5_accounts set user_id=$1 where id=$2',[customer,id]);assert.equal((await bridge.call('retrieve_credential',next,b.bridge_token)).status,401,'current owner drift revokes access');
 }finally{await db.close();}
});

test('replacement is explicit and CAS guarded; live, owner, activity and dedicated feed restrictions are current',async()=>{
 const db=await fixture();try{const api=await endpoint(db,'mt5-accounts'),id=await connect(api),b=await provision(api,id);const args=[owner,id,execution,1,b.bridge_id,hash('new-fixture-token'),hash('0123456789')];
  await db.query("update mt5_bridge_registry set status='online',lease_expires_at=now()+interval '1 minute' where bridge_id=$1",[b.bridge_id]);await assert.rejects(db.query('select provision_mt5_owner_bootstrap($1,$2,$3,$4,$5,$6,$7)',args),/RUNNING_STOP/);
  await db.query("update mt5_bridge_registry set status='offline',lease_expires_at=now()-interval '1 minute' where bridge_id=$1",[b.bridge_id]);
  await db.exec('update connected_execution_accounts set execution_enabled=true');await assert.rejects(db.query('select provision_mt5_owner_bootstrap($1,$2,$3,$4,$5,$6,$7)',args),/PAUSE_ENTRIES/);await db.exec('update connected_execution_accounts set execution_enabled=false');
  await db.exec("update connected_execution_accounts set environment='live'");assert.equal((await db.query('select resolve_mt5_bootstrap_token($1) value',[hash(b.bridge_token)])).rows[0].value,null);await db.exec("update connected_execution_accounts set environment='demo'");
  const replacement=(await db.query('select provision_mt5_owner_bootstrap($1,$2,$3,$4,$5,$6,$7) value',args)).rows[0].value;assert.equal(replacement.revision,2);assert.notEqual(replacement.bridge_id,b.bridge_id);assert.equal((await db.query('select resolve_mt5_bootstrap_token($1) value',[hash(b.bridge_token)])).rows[0].value,null);assert.ok((await db.query('select revoked_at from mt5_bridge_registry where bridge_id=$1',[b.bridge_id])).rows[0].revoked_at);
  const feed=await connect(api,{executionAccountId:undefined,ownerKind:'system',credentialCapability:'investor',accountNumber:'987654321',nickname:'Feed'});const f=await provision(api,feed,{executionAccountId:null});assert.equal(f.purpose,'SCANNER_FEED');assert.equal(f.pairing_code,null);assert.equal(f.pairing_expires_at,null);assert.equal(f.execution_account_id,null);
  const endpointFeed=await endpoint(db,'mt5-bridge'),body=bodyFor(f);assert.equal((await endpointFeed.call('register_bridge',body,f.bridge_token)).status,200);
  for(const action of ['poll_commands','ack_command','pair_customer_account','gold_turbo_lease','sync_state'])assert.equal((await endpointFeed.call(action,body,f.bridge_token)).status,403);
  assert.equal((await endpointFeed.call('publish_market_data',{...body,feed_identity:'wrong'},f.bridge_token)).status,403);
  await db.query('update mt5_accounts set execution_enabled=true where id=$1',[feed]);assert.equal((await endpointFeed.call('retrieve_credential',body,f.bridge_token)).status,401);
 }finally{await db.close();}
});

test('environment-encrypted credentials stay version 1; Vault rows ignore later environment changes and legacy rows never silently change keys',async()=>{
 const db=await fixture();try{const key='synthetic-legacy-envelope-key-0123456789',api=await endpoint(db,'mt5-accounts',{MT5_CREDENTIAL_ENCRYPTION_KEY:key}),id=await connect(api),b=await provision(api,id);assert.equal((await db.query('select credential_key_version from mt5_accounts where id=$1',[id])).rows[0].credential_key_version,1);assert.equal((await db.query('select count(*)::int n from vault.secrets')).rows[0].n,0);
  const body=bodyFor(b),bridge=await endpoint(db,'mt5-bridge',{MT5_CREDENTIAL_ENCRYPTION_KEY:key});assert.equal((await bridge.call('register_bridge',body,b.bridge_token)).status,200);assert.equal((await bridge.call('retrieve_credential',body,b.bridge_token)).body.credential.password,details.password);
  const missing=await endpoint(db,'mt5-bridge');assert.equal((await missing.call('retrieve_credential',body,b.bridge_token)).status,500);assert.equal((await db.query('select count(*)::int n from vault.secrets')).rows[0].n,0);
  const fallback=await endpoint(db,'mt5-accounts'),feed=await connect(fallback,{executionAccountId:undefined,ownerKind:'system',credentialCapability:'investor',accountNumber:'987654321'}),f=await provision(fallback,feed,{executionAccountId:null}),fb=bodyFor(f);
  const changed=await endpoint(db,'mt5-bridge',{MT5_CREDENTIAL_ENCRYPTION_KEY:'different-synthetic-key-0123456789'});assert.equal((await changed.call('register_bridge',fb,f.bridge_token)).status,200);assert.equal((await changed.call('retrieve_credential',fb,f.bridge_token)).body.credential.password,details.password);
 }finally{await db.close();}
});

test('unused bootstrap expiry and pairing revocation remove credential access; only a validated feed issuance survives initial expiry',async()=>{
 const db=await fixture();try{const api=await endpoint(db,'mt5-accounts'),id=await connect(api),b=await provision(api,id),bridge=await endpoint(db,'mt5-bridge'),body=bodyFor(b);
  await db.exec("update hashibridge_pairing_codes set expires_at=now()-interval '1 second'");
  for(const action of ['register_bridge','retrieve_credential','heartbeat'])assert.equal((await bridge.call(action,body,b.bridge_token)).status,401,action);
  await db.exec("update hashibridge_pairing_codes set expires_at=now()+interval '1 hour',revoked_at=now()");assert.equal((await bridge.call('register_bridge',body,b.bridge_token)).status,401);
  const feed=await connect(api,{executionAccountId:undefined,ownerKind:'system',credentialCapability:'investor',accountNumber:'987654321'}),f=await provision(api,feed,{executionAccountId:null});
  await db.query("update hashibot_private.mt5_bridge_bootstraps set issued_at=now()-interval '2 hours' where account_id=$1",[feed]);
  const resolve=()=>db.query('select resolve_mt5_bootstrap_token($1) value',[hash(f.bridge_token)]).then(r=>r.rows[0].value);
  assert.equal(await resolve(),null);await db.query("update mt5_bridge_registry set status='online',last_heartbeat_at=now() where bridge_id=$1",[f.bridge_id]);assert.equal(await resolve(),null,'heartbeat alone does not activate feed');
  await db.query("update mt5_scanner_feeds set last_heartbeat_at=now(),last_valid_candle_at=now(),validation_evidence=$1::jsonb where bridge_id=$2",[JSON.stringify({bridge_id:'foreign',feed_identity:f.feed_identity,candle_rows:100}),f.bridge_id]);assert.equal(await resolve(),null,'foreign evidence cannot activate feed');
  await db.query("update mt5_scanner_feeds set validation_evidence=$1::jsonb where bridge_id=$2",[JSON.stringify({bridge_id:f.bridge_id,feed_identity:f.feed_identity,candle_rows:100}),f.bridge_id]);assert.equal((await resolve()).account_id,feed);
  await db.query('update mt5_scanner_feeds set enabled=false where bridge_id=$1',[f.bridge_id]);assert.equal(await resolve(),null);
 }finally{await db.close();}
});
