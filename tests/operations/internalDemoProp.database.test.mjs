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
const helperFile=resolve('.tmp/operations-http/internal-demo-helper.mjs');
await build({entryPoints:['supabase/functions/_shared/execution-setup-request.ts'],outfile:helperFile,bundle:true,platform:'node',format:'esm',logLevel:'silent'});
const {executionSetupDraft}=await import(pathToFileURL(helperFile).href);
const personal={provider:'BYBIT',mode:'PERSONAL',environment:'demo',stage:null,firm_preset:null};
const prop={provider:'MT5',mode:'PROP',environment:'demo',stage:'VERIFICATION',firm_preset:'FTMO_TWO_STEP'};
async function coreFixture(){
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

const internalMigration=await sql('20261217002253_internal_demo_prop_rehearsal');
const preset=provider=>provider==='MT5'?'HASHIBOT_DEMO_MT5_PROP':'HASHIBOT_DEMO_BYBIT_PROP';
async function fixture(){
 const db=await coreFixture();
 await db.exec(table(await sql('20261017014250_measured_execution_lineage'),'account_observed_risk_tracking'));
 await db.exec(table(await sql('20261113140000_prop_funded_profit_cutoff'),'prop_profit_cycles'));
 await db.exec(`alter table prop_profit_cycles drop constraint prop_profit_cycles_target_pct_check;
  alter table prop_profit_cycles add constraint prop_profit_cycles_target_pct_check check(target_pct in(2,3,4,5));
  alter table prop_profit_cycles add profit_behavior text,add payout_wait_days integer not null default 14 check(payout_wait_days between 1 and 60),add program_id text,add program_version text,add program_rules jsonb,add initial_balance numeric,add highest_booked_balance numeric,add cycle_start_floor numeric,add cycle_highest_booked_balance numeric,add maximum_loss_floor numeric,add baseline_observed_at timestamptz,add ai_source_version integer;
  create table ai_execution_reservations(execution_account_id uuid,state text);
  create table hyro_instant_bindings(execution_account_id uuid);create table hyro_instant_cycles(id uuid,execution_account_id uuid,customer_id uuid,profile_revision uuid,cycle_number int,opened_at timestamptz,baseline_balance numeric);
  create table account_signal_authorization_jobs(execution_account_id uuid,state text,dispatch_state text,last_error text,updated_at timestamptz);
  alter table execution_account_runtime_proof add id bigint generated always as identity,add environment text,add monitor_status text;
  create table mt5_account_snapshots(id bigint generated always as identity,owner_id uuid,account_id uuid,bridge_id text,terminal_authenticated boolean,read_status jsonb,positions jsonb,orders jsonb,captured_at timestamptz,balance numeric,equity numeric,currency text,terminal_identity jsonb);
  create function ai_account_entry_current(p_account uuid,p_signal uuid) returns boolean language sql stable as $$select exists(select 1 from connected_execution_accounts a where a.id=p_account and a.policy_overrides#>>'{ai_execution,enabled}'='true')$$;
 `);
 const ai=await sql('20261213130000_ai_execution_authority');
 for(const name of ['ai_bybit_usdt_finance','ai_setup_current_snapshot','ai_crypto_prop_base_policy','admin_confirm_ai_execution_baseline','admin_set_ai_execution_controls','latch_ai_account_objective_stop'])await db.exec(fn(ai,name).replaceAll('from profiles','from hashibot_profiles'));
 await db.exec(fn(await sql('20261213140000_ai_native_ledger_archive'),'ai_native_ledger_scope'));
 await db.exec(internalMigration);
 return db;
}
async function draft(db,provider='BYBIT',stage='CHALLENGE',subject=owner){return prepare(db,{provider,mode:'PROP',environment:'demo',stage,firm_preset:preset(provider)},{subject});}
async function observe(db,id,{stale=false,flat=true,credit=0,environment='demo',balance=10000}={}){
 const a=await readAccount(db,id),nativeId=crypto.randomUUID();
 await db.query("update connected_execution_accounts set provider_account_identity=$2,credential_ref='fixture-ref',credentials_verified_at=now() where id=$1",[id,nativeId]);
 if(a.provider==='bybit'){
  await db.query(`insert into execution_account_runtime_proof(customer_id,provider,account_id,execution_instance_id,credential_ref,observed_at,account_state,environment,monitor_status)
   values($1,'bybit',$2,$3,'fixture-ref',clock_timestamp()-$4::interval,$5,$6,'healthy')`,[a.customer_id,a.account_id,a.execution_instance_id,stale?'2 minutes':'0 seconds',JSON.stringify({flat_verified:flat,wallet:{list:[{accountType:'UNIFIED',coin:[{coin:'USDT',walletBalance:String(balance),equity:String(balance),bonus:String(credit),borrowAmount:'0',spotBorrow:'0'}]}]}}),environment]);
 }else{
  await db.query("insert into mt5_accounts values($1,$2,'fixture-bridge','fixture-ref')",[nativeId,a.customer_id]);
  await db.query(`insert into mt5_account_snapshots(owner_id,account_id,bridge_id,terminal_authenticated,read_status,positions,orders,captured_at,balance,equity,currency,terminal_identity)
   values($1,$2,'fixture-bridge',true,'{"positions":true,"orders":true}',$3,'[]',clock_timestamp()-$4::interval,$5,$5,'USD',jsonb_build_object('provider_environment',$6::text,'account_credit_amount',$7::numeric,'credit_observed_at',clock_timestamp()))`,[a.customer_id,nativeId,JSON.stringify(flat?[]:[{ticket:1}]),stale?'2 minutes':'0 seconds',balance,environment,credit]);
 }
 return readAccount(db,id);
}
async function attach(db,id,actor=owner){
 const a=await readAccount(db,id),base=a.provider==='MT5_PROP'?executionSetupDraft({provider:'MT5',mode:'PROP',environment:'demo',stage:a.policy_overrides.requested_execution_setup.stage,firm_preset:'HASHIBOT_DEMO_MT5_PROP'}).initialPolicy:null;
 return (await db.query('select prepare_internal_demo_prop_rehearsal($1,$2,$3,$4) result',[actor,id,a.policy_overrides.ai_execution.version,base?JSON.stringify(base):null])).rows[0].result;
}

test('ordinary owner Bybit and MT5 demo attach real AI policies for every rehearsal stage without a purchase or firm-issued proof',async()=>{
 const db=await fixture();try{
  for(const provider of ['BYBIT','MT5'])for(const stage of ['CHALLENGE','VERIFICATION','FUNDED','INSTANT']){
   const d=await draft(db,provider,stage);await observe(db,d.execution_account_id);const first=await attach(db,d.execution_account_id),a=await readAccount(db,d.execution_account_id);
   assert.equal(first.state,'SAVED_PAUSED');assert.equal(first.firm_issued,false);assert.equal(first.payment_created,false);assert.equal(first.execution_enabled,false);
   assert.equal(a.policy_profile_id,`pol_internal_demo_${a.provider.toLowerCase()}_${a.account_mode.toLowerCase()}_v1`);assert.equal(a.policy_overrides.base_policy.max_risk_per_trade_pct,.25);assert.equal(a.policy_overrides.ai_execution.source,'AI_ONLY');assert.equal(a.policy_overrides.ai_execution.enabled,false);assert.equal(a.policy_overrides.ai_execution.program_terms,null);
   assert.equal(a.policy_overrides.approved_prop_rules.source_kind,'INTERNAL_REHEARSAL');assert.equal(a.policy_overrides.approved_prop_rules.firm_issued,false);assert.equal(a.policy_overrides.provider_phase_confirmation,undefined);assert.equal(a.policy_overrides.internal_demo_phase.provider_confirmed,false);
   assert.equal((await db.query('select internal_demo_prop_ready(a) ready from connected_execution_accounts a where id=$1',[a.id])).rows[0].ready,true);
   const assignments=(await db.query('select * from account_brain_assignments where execution_account_id=$1 and superseded_at is null',[a.id])).rows;assert.equal(assignments.length,1);assert.deepEqual(assignments[0].strategy_permissions,['AI_ORIGIN']);
   const tracked=(await db.query('select * from account_observed_risk_tracking where execution_account_id=$1',[a.id])).rows[0];assert.equal(Number(tracked.initial_balance),10000);
   const repeated=await attach(db,a.id);assert.equal(repeated.reused,true);assert.deepEqual((await readAccount(db,a.id)).policy_overrides,a.policy_overrides,'retry does not reset progress or increment the policy');
   if(provider==='BYBIT'){const scope=(await db.query('select ai_native_ledger_scope($1,$2) scope',[a.id,owner])).rows[0].scope;assert.equal(scope.environment,'DEMO');assert.equal(scope.baselineBalance,10000);assert.equal(scope.baselineId,a.policy_overrides.internal_demo_phase.receipt_id);}
   const cycles=(await db.query('select * from prop_profit_cycles where execution_account_id=$1',[a.id])).rows;assert.equal(cycles.length,['FUNDED','INSTANT'].includes(stage)?1:0);if(cycles.length)assert.equal(cycles[0].payout_wait_days,0);
  }
  assert.equal((await db.query('select count(*)::int n from commerce_payment_attempts')).rows[0].n,0);
 }finally{await db.close();}
});

test('internal rehearsal rejects live, foreign owner, stale/nonflat/credit snapshots and real firm evidence without mutating account policy',async()=>{
 const db=await fixture();try{
  await assert.rejects(draft(db,'BYBIT','CHALLENGE',customer),/INTERNAL_DEMO_OWN_ACCOUNT_REQUIRED/);
  for(const provider of ['BYBIT','MT5'])for(const settings of [{stale:true},{flat:false},{credit:10},{environment:'live'},{balance:30000}]){
   const d=await draft(db,provider);await observe(db,d.execution_account_id,settings);const before=(await readAccount(db,d.execution_account_id)).policy_overrides;
   await assert.rejects(attach(db,d.execution_account_id),/CURRENT_FLAT_NATIVE_BASELINE_REQUIRED|INTERNAL_DEMO_ZERO_NATIVE_CREDIT_REQUIRED|INTERNAL_DEMO_MAXIMUM_BALANCE_25000/);
   assert.deepEqual((await readAccount(db,d.execution_account_id)).policy_overrides,before);
  }
  const d=await draft(db);await observe(db,d.execution_account_id);
  await assert.rejects(attach(db,d.execution_account_id,customer),/HASHIBOT_ADMIN_REQUIRED/);
  await db.query("update connected_execution_accounts set environment='live' where id=$1",[d.execution_account_id]);await assert.rejects(attach(db,d.execution_account_id),/INTERNAL_DEMO_OWN_ACCOUNT_REQUIRED/);
  await db.query("update connected_execution_accounts set environment='demo',policy_overrides=policy_overrides||'{\"approved_prop_rules\":{\"firm_profile\":\"CFT_BYBIT_2STEP\"}}'::jsonb where id=$1",[d.execution_account_id]);await assert.rejects(attach(db,d.execution_account_id),/INTERNAL_DEMO_FRESH_ACCOUNT_REQUIRED/);
  await db.exec('set role authenticated');try{await assert.rejects(db.query('select prepare_internal_demo_prop_rehearsal($1,$2,1,null)',[owner,d.execution_account_id]),error=>error.code==='42501');}finally{await db.exec('reset role');}
 }finally{await db.close();}
});

test('current SQL entry guard rejects rehearsal identity, rule, environment and role changes; official baseline path cannot overwrite it',async()=>{
 const db=await fixture();try{
  const d=await draft(db);await observe(db,d.execution_account_id);await attach(db,d.execution_account_id);
  const a=await readAccount(db,d.execution_account_id),original=a.policy_overrides;
  const allowed=async()=>{return(await db.query('select ai_account_entry_current($1,$2) allowed',[a.id,crypto.randomUUID()])).rows[0].allowed;};
  await db.query("update connected_execution_accounts set policy_overrides=jsonb_set(policy_overrides,'{ai_execution,enabled}','true') where id=$1",[a.id]);assert.equal(await allowed(),true);
  for(const [path,value] of [[['approved_prop_rules','total_loss_cap_pct'],99],[['approved_prop_rules','firm_issued'],true],[['internal_demo_phase','provider_confirmed'],true],[['ai_execution','market'],'forex'],[['ai_execution','harvest_mode'],'PROVIDER_MINIMUM']]){
   await db.query('update connected_execution_accounts set policy_overrides=jsonb_set($2::jsonb,$3::text[],$4::jsonb) where id=$1',[a.id,JSON.stringify({...original,ai_execution:{...original.ai_execution,enabled:true}}),path,JSON.stringify(value)]);assert.equal(await allowed(),false);
  }
  await db.query("update connected_execution_accounts set policy_overrides=$2::jsonb,environment='live' where id=$1",[a.id,JSON.stringify({...original,ai_execution:{...original.ai_execution,enabled:true}})]);assert.equal(await allowed(),false);
  await db.query("update connected_execution_accounts set environment='demo' where id=$1",[a.id]);await db.query("update hashibot_profiles set role='user' where id=$1",[owner]);assert.equal(await allowed(),false);await db.query("update hashibot_profiles set role='admin' where id=$1",[owner]);
  await assert.rejects(db.query('select admin_confirm_ai_execution_baseline($1,$1,$2,$3,$4)',[owner,a.id,original.ai_execution.version,JSON.stringify({reviewed:true,reference:'not a firm'})]),/INTERNAL_DEMO_BASELINE_ALREADY_RECORDED/);
  await assert.rejects(db.query('select admin_set_ai_execution_controls($1,$1,$2,$3,$4)',[owner,a.id,original.ai_execution.version,JSON.stringify({...original.ai_execution,version:original.ai_execution.version+1,harvest_mode:'PROVIDER_MINIMUM'})]),/INTERNAL_DEMO_PROP_POLICY_REQUIRED/);
 }finally{await db.close();}
});
