import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {build} from 'esbuild';
import {PGlite} from '@electric-sql/pglite';
import {accountSchema} from './support/accountSchema.mjs';
const owner='11111111-1111-4111-8111-111111111111',customer='22222222-2222-4222-8222-222222222222',shared='33333333-3333-4333-8333-333333333333';
const sql=async name=>readFile(`supabase/migrations/${name}.sql`,'utf8');
const forward=await sql('20261030170618_account_forward_activation');
const setup=await sql('20261015221031_customer_account_setup_integrity');
const completion=await sql('20260926210000_phase_h_completion');
const identitySql=await sql('20261216122704_hashibot_application_identity_boundary');
const requestMigration=await sql('20261216133724_hashibot_requested_execution_preferences');
const handoffMigration=await sql('20261217001501_execution_setup_handoff');
const fn=(source,name)=>{const at=source.search(new RegExp(`create (?:or replace )?function public\\.${name}\\(`));assert.ok(at>=0,name);const start=source.slice(at);const tag=start.match(/\bas\s+(\$[a-z_]*\$)/i)[1];const first=start.indexOf(tag);return start.slice(0,start.indexOf(tag,first+tag.length)+tag.length+1);};
const table=(source,name)=>{const found=source.match(new RegExp(`create table (?:if not exists )?public\\.${name}\\s*\\([\\s\\S]*?\\);`));assert.ok(found,name);return found[0];};
await mkdir('.tmp/operations-http',{recursive:true});
const helperFile=resolve('.tmp/operations-http/setup-handoff-helper.mjs');
await build({entryPoints:['supabase/functions/_shared/execution-setup-request.ts'],outfile:helperFile,bundle:true,platform:'node',format:'esm',logLevel:'silent'});
const {executionSetupDraft}=await import(pathToFileURL(helperFile).href);
const personal={provider:'BYBIT',mode:'PERSONAL',environment:'demo',stage:null,firm_preset:null};
const prop={provider:'MT5',mode:'PROP',environment:'demo',stage:'VERIFICATION',firm_preset:'FTMO_TWO_STEP'};
async function fixture(){
 const db=new PGlite();await db.exec(accountSchema);
 await db.exec(`create schema hashibot_private;
  insert into auth.users values('${shared}');
  create table hashibot_profiles(id uuid primary key references auth.users(id),role text);
  insert into hashibot_profiles values('${owner}','admin'),('${customer}','user');
  insert into profiles values('${shared}','admin');
  create function is_hashibot_member() returns boolean language sql as $$select exists(select 1 from hashibot_profiles where id=auth.uid())$$;
  create function is_hashibot_admin() returns boolean language sql as $$select exists(select 1 from hashibot_profiles where id=auth.uid() and role='admin')$$;
  alter table connected_execution_accounts alter credential_ref drop not null;
  alter table connected_execution_accounts add runtime_control text not null default 'PAUSE_NEW_ENTRIES';
  create table phase_h_entitlements(id uuid primary key default gen_random_uuid(),customer_id uuid,product_code text,state text,source text,valid_from timestamptz,valid_until timestamptz,account_limit integer,feature_permissions jsonb,execution_account_id uuid,grant_reason text);
  create table execution_entitlement_bindings(customer_id uuid,entitlement_id uuid unique,execution_account_id uuid unique,state text,activated_at timestamptz,revoked_at timestamptz);
  create table commerce_payment_attempts(id uuid primary key,customer_id uuid,state text);
 `);
 for(const name of ['customer_account_setup_requests','customer_brain_change_requests'])await db.exec(table(setup,name));
 await db.exec(table(completion,'additional_account_requests'));
 await db.exec(requestMigration);
 await db.exec(fn(forward,'create_customer_execution_account'));
 // These production functions were patched from shared profiles to HashiBot
 // membership by the identity-boundary migration. Apply that same replacement.
 assert.ok(identitySql.includes('hashibot_profiles'));
 await db.exec(fn(forward,'grant_owner_demo_access').replaceAll('from profiles','from hashibot_profiles'));
 await db.exec(fn(await sql('20261212120000_phase3_prop_account_modes'),'assign_customer_account_brain'));
 await db.exec(fn(await sql('20261112172016_account_strategy_selection'),'admin_assign_customer_account_brain').replaceAll('public.profiles','public.hashibot_profiles'));
 const ai=await sql('20261213130000_ai_execution_authority');
 await db.exec(fn(ai,'default_ai_execution_policy'));await db.exec(fn(ai,'enforce_ai_execution_source'));
 await db.exec('create trigger account_ai_source_required before insert or update on connected_execution_accounts for each row execute function enforce_ai_execution_source();');
 await db.exec(handoffMigration);
 return db;
}
async function prepare(db,input,{actor=owner,subject=owner,key=crypto.randomUUID(),request=null,policy}={}){
 const draft=executionSetupDraft(input);
 return (await db.query('select prepare_hashibot_execution_setup($1,$2,$3,$4,$5,$6) result',[actor,subject,JSON.stringify(draft.preferences),key,request,(policy===undefined?draft.initialPolicy:policy)===null?null:JSON.stringify(policy===undefined?draft.initialPolicy:policy)])).rows[0].result;
}
const readAccount=(db,id)=>db.query('select * from connected_execution_accounts where id=$1',[id]).then(r=>r.rows[0]);

test('exact setup choices prepare correct paused modes, markets and real initial policy, with owner demo access and no purchases',async()=>{
 const db=await fixture();try{
  const variants=[personal,{...personal,provider:'BINANCE',environment:'testnet'},{...personal,provider:'MT5'},prop,{...prop,stage:'FUNDED'},{...prop,stage:'INSTANT',firm_preset:'FTMO_INSTANT'},{...prop,firm_preset:'CFT_2STEP'}, {...prop,provider:'BYBIT',firm_preset:'CFT_BYBIT_2STEP'},{...prop,provider:'BYBIT',firm_preset:'HYRO_BYBIT_2STEP',stage:'FUNDED'}, {...prop,provider:'BYBIT',firm_preset:'HYRO_BYBIT_INSTANT_20261212',stage:'INSTANT'}];
  for(const input of variants){
   const expected=executionSetupDraft(input),receipt=await prepare(db,input),a=await readAccount(db,receipt.execution_account_id);
   assert.equal(a.account_mode,expected.accountMode);assert.equal(a.phase_h_asset_class,expected.market.toUpperCase());assert.deepEqual(a.policy_overrides.requested_execution_setup,expected.preferences);
   assert.equal(a.execution_enabled,false);assert.equal(a.monitor_enabled,false);assert.equal(a.enabled,false);assert.equal(a.credential_ref,null);assert.equal(a.runtime_control,'PAUSE_NEW_ENTRIES');assert.equal(a.policy_overrides.ai_execution.source,'AI_ONLY');assert.equal(a.policy_overrides.ai_execution.enabled,false);assert.equal(a.policy_overrides.ai_execution.market,expected.market);
   assert.equal(a.policy_overrides.approved_prop_rules,undefined,'a selection never claims purchased rules');
   assert.ok(receipt.owner_demo_access.expires_at);assert.equal(receipt.owner_demo_access.payment_created,false);
   if(input.mode==='PROP'){assert.equal(a.policy_overrides.prop_setup.program_id,input.firm_preset);assert.equal(a.policy_overrides.prop_setup.phase,input.stage);}
   if(expected.initialPolicy){assert.equal(a.policy_profile_id,expected.initialPolicy.policy_id);assert.equal(receipt.policy_state,'ASSIGNED');assert.deepEqual(a.policy_overrides.base_policy,expected.initialPolicy);assert.deepEqual(a.policy_overrides.policy_configuration.allowedStrategies,[]);const assignment=(await db.query('select * from account_brain_assignments where execution_account_id=$1',[a.id])).rows[0];assert.deepEqual(assignment.strategy_permissions,['AI_ORIGIN']);assert.equal(assignment.assigned_by,owner);}
   else {assert.equal(a.policy_profile_id,null);assert.equal(receipt.policy_state,'PROGRAM_REVIEW_REQUIRED');}
  }
  assert.equal((await db.query('select count(*)::int n from commerce_payment_attempts')).rows[0].n,0);
  assert.equal((await db.query('select count(*)::int n from phase_h_entitlements')).rows[0].n,variants.length);
 }finally{await db.close();}
});

test('request assignment is tenant-bound and idempotent without granting customer access or resetting later account state',async()=>{
 const db=await fixture();try{
  const preferences=executionSetupDraft(prop).preferences;
  const request=(await db.query('select request_hashibot_execution_setup($1,$2) result',[customer,JSON.stringify(preferences)])).rows[0].result;
  const receipt=await prepare(db,prop,{subject:customer,request:request.id});
  const first=await readAccount(db,receipt.execution_account_id);
  assert.equal(first.customer_id,customer);assert.equal(receipt.owner_demo_access,null);
  assert.deepEqual((await db.query('select execution_account_id,state from additional_account_requests where id=$1',[request.id])).rows[0],{execution_account_id:first.id,state:'READY_FOR_SETUP'});
  const repeat=await prepare(db,prop,{subject:customer,request:request.id,key:'a different browser retry'});assert.equal(repeat.execution_account_id,first.id);assert.equal(repeat.reused,true);
  await assert.rejects(prepare(db,prop,{subject:owner,request:request.id}),/MATCHING_SETUP_REQUEST_REQUIRED/);
  await assert.rejects(prepare(db,{...prop,stage:'FUNDED'},{subject:customer,request:request.id}),/MATCHING_SETUP_REQUEST_REQUIRED/);
  await db.query("update connected_execution_accounts set execution_enabled=true,runtime_control='START' where id=$1",[first.id]);
  const activeRetry=await prepare(db,prop,{subject:customer,request:request.id});assert.equal(activeRetry.execution_enabled,true);assert.equal((await readAccount(db,first.id)).runtime_control,'START');
  assert.equal((await db.query('select count(*)::int n from connected_execution_accounts')).rows[0].n,1);
  assert.equal((await db.query('select count(*)::int n from account_brain_assignments')).rows[0].n,1);
  assert.equal((await db.query('select count(*)::int n from phase_h_entitlements')).rows[0].n,0);
 }finally{await db.close();}
});

test('authority rejects cross-app identities, forged policy lineage, environment mismatches and direct customer writes atomically',async()=>{
 const db=await fixture();try{
  await assert.rejects(prepare(db,personal,{actor:shared}),/HASHIBOT_ADMIN_REQUIRED/);
  await assert.rejects(prepare(db,personal,{subject:shared}),/HASHIBOT_ACCOUNT_REQUIRED/);
  await assert.rejects(prepare(db,personal,{policy:{...executionSetupDraft(personal).initialPolicy,account_type:'PROP_FUNDED'}}),/APPROVED_POLICY_LINEAGE_REQUIRED/);
  assert.throws(()=>executionSetupDraft({...personal,environment:'testnet'}),/INVALID_SETUP_PREFERENCES/);
  assert.throws(()=>executionSetupDraft({...prop,provider:'BYBIT',firm_preset:'HYRO_BYBIT_INSTANT_20261212',stage:'INSTANT',environment:'live'}),/INVALID_SETUP_PREFERENCES/);
  assert.throws(()=>executionSetupDraft({...personal,execution_enabled:true}),/INVALID_SETUP_PREFERENCES/);
  assert.equal((await db.query('select count(*)::int n from connected_execution_accounts')).rows[0].n,0,'failed policy assignment rolls the draft back');
  const key='same';const first=await prepare(db,personal,{key});const again=await prepare(db,personal,{key});assert.equal(again.execution_account_id,first.execution_account_id);assert.equal(again.owner_demo_access.expires_at,first.owner_demo_access.expires_at);
  await assert.rejects(prepare(db,{...personal,environment:'live'},{key}),/IDEMPOTENCY_CONTENT_CONFLICT/);
  await db.exec('set role authenticated');try{await assert.rejects(prepare(db,personal),error=>error.code==='42501');}finally{await db.exec('reset role');}
  const live=await prepare(db,{...personal,environment:'live'});assert.equal(live.owner_demo_access,null);assert.equal(live.execution_enabled,false);
 }finally{await db.close();}
});

test('actual Edge handoff handler uses server policy and rejects customer or shared-app elevation before RPC',async()=>{
 const db=await fixture(),prior={Deno:globalThis.Deno,client:globalThis.__handoffService};let calls=0,handler;
 try{
  globalThis.__handoffService={auth:{getUser:async token=>({data:{user:{admin:{id:owner},customer:{id:customer,user_metadata:{role:'admin'}},shared:{id:shared}}[token]??null}})},
   from(table){assert.equal(table,'hashibot_profiles');let id;const q={select(){return q},eq(column,value){assert.equal(column,'id');id=value;return q},async maybeSingle(){return {data:(await db.query('select role from hashibot_profiles where id=$1',[id])).rows[0]??null};}};return q;},
   async rpc(name,args){assert.equal(name,'prepare_hashibot_execution_setup');calls++;try{return{data:(await db.query('select prepare_hashibot_execution_setup($1,$2,$3,$4,$5,$6) result',[args.p_actor,args.p_customer,JSON.stringify(args.p_preferences),args.p_idempotency_key,args.p_request,args.p_initial_policy===null?null:JSON.stringify(args.p_initial_policy)])).rows[0].result};}catch(error){return{data:null,error};}}
  };
  globalThis.Deno={env:{get:()=>''},serve:value=>{handler=value}};
  const outfile=resolve(`.tmp/operations-http/handoff-${crypto.randomUUID()}.mjs`);
  await build({entryPoints:['supabase/functions/phase-h-authority/index.ts'],outfile,bundle:true,platform:'node',format:'esm',logLevel:'silent',plugins:[{name:'handoff-service',setup(b){b.onResolve({filter:/^(npm:|jsr:)/},args=>({path:args.path,namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path.includes('supabase-js')?'export const createClient=()=>globalThis.__handoffService;':'export {};',loader:'js'}));}}]});
  await import(pathToFileURL(outfile).href);
  const call=async(token,body)=>{const response=await handler(new Request('https://fixture.invalid/phase-h-authority',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify(body)}));return{status:response.status,body:await response.json()};};
  const input={action:'prepare_execution_setup',preferences:personal,idempotency_key:'edge',customer_id:customer};
  for(const token of ['customer','shared'])assert.equal((await call(token,input)).status,403);
  assert.equal((await call('unknown',input)).status,401);assert.equal(calls,0);
  const success=await call('admin',{...input,policy:{enabled:true},execution_enabled:true});assert.equal(success.status,201);assert.equal(success.body.data.customer_id,customer);assert.equal(success.body.data.execution_enabled,false);assert.equal(success.body.data.owner_demo_access,null);
  assert.equal((await call('admin',input)).status,200);
  assert.equal((await call('admin',{...input,preferences:{...personal,apiSecret:'never stored'}})).status,422);
  assert.equal((await call('admin',{...input,request_id:'bad'})).status,422);assert.equal(calls,2);
 }finally{globalThis.Deno=prior.Deno;globalThis.__handoffService=prior.client;await db.close();}
});
