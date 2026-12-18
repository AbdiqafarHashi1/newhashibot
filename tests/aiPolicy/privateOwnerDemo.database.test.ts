import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import type {PGlite} from '@electric-sql/pglite';
import {createStandardProfileDatabase,configuredProfileAccount,setupProfileSource,profileRow as row} from '../aiProvider/standardProfiles.database.fixtures.ts';
import {owner,other} from '../aiProvider/authority.database.fixtures.ts';
import {aiOpportunityHash,canonicalAiValue} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {aiOpportunityEvidenceScope,buildAiOpportunityInput,opportunityPlansFromResponse} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {initialAiOpportunityState} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {packet,now} from './gptFirst.fixtures.ts';

const migration='20261218113000_ai_private_owner_demo.sql';
const until=new Date(now+86400000).toISOString();
async function fixture(){
 const db=await createStandardProfileDatabase();try{
  await db.exec(`create table hashibot_profiles as select * from profiles;
   alter table connected_execution_accounts add launch_archived_at timestamptz;
   create function public.is_hashibot_admin() returns boolean language sql security definer as $$select exists(select 1 from hashibot_profiles where id=auth.uid() and role='admin')$$;
   create function public.is_hashibot_member() returns boolean language sql security definer as $$select exists(select 1 from hashibot_profiles where id=auth.uid())$$;`);
  for(const m of ['20261214082340_hourly_multi_timeframe_ai_discovery.sql','20261218020100_bybit_originals.sql','20261218020200_consumer_limits.sql','20261218020300_bybit_controls.sql','20261218020400_market_evidence.sql',migration])
   await db.exec((await readFile('supabase/migrations/'+m,'utf8')).replace(/\b(?:clock_timestamp|now)\(\)/g,'public.fixture_ai_now()'));
  return db;
 }catch(error){await db.close();throw error;}
}
async function account(db:PGlite,options:{running?:boolean;symbols?:string[]}={}){
 const id=await configuredProfileAccount(db,{running:false,symbols:options.symbols});
 await db.query(`update connected_execution_accounts set display_label='Owner Bybit demo',
  policy_overrides=jsonb_set(policy_overrides,'{ai_execution,personal_capital}',jsonb_build_object('baselineId','fixture-private',
   'baselineAt',fixture_ai_now(),'baselineCashBalanceAmount',5000,'scope',jsonb_build_object('accountId',id,'customerId',customer_id,
    'provider','BYBIT','environment','DEMO','accountPolicyVersion',policy_version)))||
   jsonb_build_object('provider_credit_confirmation',jsonb_build_object('verified',true,'execution_account_id',id,'customer_id',customer_id,
    'provider_account_identity',provider_account_identity,'policy_version',policy_version,'baseline_id','fixture-private',
    'baseline_at',fixture_ai_now(),'baseline_credit_amount',0)) where id=$1`,[id]);
 await db.query("insert into phase_h_entitlements select gen_random_uuid(),customer_id,'ACTIVE','OWNER_DEMO',fixture_ai_now()+interval '1 day',id,'FOUNDING_AUTO_EXECUTION',null from connected_execution_accounts where id=$1",[id]);
 await db.query("insert into execution_entitlement_bindings select customer_id,execution_account_id,id,'ACTIVE' from phase_h_entitlements where execution_account_id=$1",[id]);
 await db.query('insert into risk_acknowledgements select customer_id,id from connected_execution_accounts where id=$1',[id]);
 await observe(db,id);
 if(options.running)await start(db,id);
 return id;
}
async function observe(db:PGlite,id:string){
 await db.query(`insert into execution_account_runtime_proof(customer_id,provider,account_id,execution_instance_id,credential_ref,observed_at,account_state,environment,monitor_status)
 select customer_id,provider,account_id,execution_instance_id,credential_ref,fixture_ai_now(),
 '{"flat_verified":true,"wallet":{"list":[{"accountType":"UNIFIED","coin":[{"coin":"USDT","walletBalance":"5000","equity":"5000","bonus":"0","borrowAmount":"0","spotBorrow":"0"}]}]}}',environment,'healthy'
 from connected_execution_accounts where id=$1`,[id]);
}
async function start(db:PGlite,id:string){await db.query("update connected_execution_accounts set execution_enabled=true,runtime_control='START',policy_overrides=jsonb_set(policy_overrides,'{ai_execution,enabled}','true') where id=$1",[id]);}
async function setup(db:PGlite,id:string,mode='SHADOW',actor=owner){
 const version=(await row(db,'select version from ai_opportunity_program')).version;
 return (await row(db,'select admin_set_ai_private_owner_demo($1,$2,$3,$4,$5,$6) result',[actor,id,version,mode,until,'Owner authorized private demo verification'])).result;
}
async function save(db:PGlite,value:unknown){const version=(await row(db,'select version from ai_opportunity_program')).version;return(await row(db,'select save_ai_opportunity_program($1,$2,$3) result',[owner,version,JSON.stringify(value)])).result;}
async function source(db:PGlite){
 const p=await row(db,'select * from ai_opportunity_program');
 const policy={...p,approved_at:p.approved_at.toISOString(),valid_until:p.valid_until.toISOString()};
 const template=await packet({...policy,source_use:{kind:'COMMERCIAL'}});
 const catalog=await row(db,'select revision,profiles from ai_standard_consumer_catalog');
 const input=await buildAiOpportunityInput(template.input.observations,policy,now,{requested:2,failed:[],
  consumerCatalog:catalog,consumerProfileIds:['PERSONAL_CRYPTO'],consumerScopes:template.input.consumerScopes.filter(p=>p.profileId==='PERSONAL_CRYPTO'),
  multiTimeframe:template.input.multiTimeframe,bybit:template.input.bybit,ownerGuidance:template.input.ownerGuidance});
 const response=template.response;response.requestKey='ai-opportunity:'+await aiOpportunityHash(input);
 for(const p of (response.structured as any).plans)p.profileIds=['PERSONAL_CRYPTO'];
 response.text=JSON.stringify(response.structured);
 const scope=aiOpportunityEvidenceScope(input),hash=await aiOpportunityHash(input);
 const claim=(await row(db,'select begin_ai_opportunity_generation($1,$2,$3,$4,$5,$6) result',[hash,await aiOpportunityHash(scope),JSON.stringify(input),canonicalAiValue(input),p.version,canonicalAiValue(scope)])).result;
 assert.equal(claim.state,'CLAIMED');
 return {input,response,claim,hash};
}
async function complete(db:PGlite,prepared:Awaited<ReturnType<typeof source>>){
 const {input,response,claim,hash}=prepared;
 const reserve=(await row(db,"select reserve_ai_generation($1,'ai_opportunity_generation','CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6-luna','routine',20000,512) result",['ai-opportunity:'+hash])).result;
 await db.query("select settle_ai_generation($1,$2,'SUCCEEDED','gpt-6-luna','resp-fixture','req-fixture',100,250,350,0,0,0,500,null)",[reserve.generation_id,reserve.reservation_token]);
 response.generationId=reserve.generation_id;response.model='gpt-6-luna';
 const plans=await opportunityPlansFromResponse(input,response,now);
 const items=plans.map((plan,i)=>{const copy=structuredClone(plan);copy.provenance.planHash='';const book=input.bybit![i].book;
  return {plan,canonical:canonicalAiValue(copy),source_canonical:canonicalAiValue(input.observations.find(o=>o.id===plan.source.observationId)),book,initial:initialAiOpportunityState(plan,book,now)};});
 const result=(await row(db,'select finish_ai_opportunity_generation($1,$2,$3,$4,$5,null) result',[claim.run.id,claim.run.claim_token,reserve.generation_id,JSON.stringify(items),JSON.stringify(response)])).result;
 assert.equal(result.state,'COMPLETE');return {plans,items};
}

test('private setup is owned, paused, verified, scoped and audited; source Save preserves it and never grants commercial permission',async()=>{
 const db=await fixture();try{
  assert.equal((await row(db,'select mode from ai_opportunity_program')).mode,'OFF');
  assert.deepEqual((await row(db,'select source_use from ai_opportunity_program')).source_use,{kind:'COMMERCIAL'});
  const id=await account(db,{symbols:['BTCUSDT','ETHUSDT']});await setupProfileSource(db,'SHADOW');
  await assert.rejects(setup(db,id,'SHADOW',other),/ADMIN_REQUIRED/);
  const initialVersion=(await row(db,'select version from ai_opportunity_program')).version;
  await assert.rejects(row(db,'select admin_set_ai_private_owner_demo($1,$2,$3,null,$4,$5)',[owner,id,initialVersion,until,'Owner private demo reference']),/PRIVATE_DEMO_SETUP_INVALID/);
  const result=await setup(db,id);const use=result.program.source_use;
  assert.equal(use.kind,'PRIVATE_OWNER_DEMO');assert.equal(result.program.mode,'SHADOW');assert.deepEqual(result.program.enabled_markets,['crypto']);
  assert.equal((await row(db,'select execution_enabled from connected_execution_accounts where id=$1',[id])).execution_enabled,false);
  assert.equal((await row(db,'select count(*)::int n from hashibot_private.ai_market_rights')).n,0);
  const demand=(await row(db,'select ai_consumer_profile_demand(true) d')).d;
  assert.deepEqual(demand.sourceUse,use);assert.deepEqual(demand.scopes,[{profileId:'PERSONAL_CRYPTO',symbols:['BTCUSDT','ETHUSDT'],consumerCount:1,audienceCount:0,accountCount:1}]);
  const market=(await row(db,"select ai_market_context(array['BTCUSDT']) m")).m;assert.equal(market.privateScopeAllowed,true);assert.deepEqual(market.sourceUse,use);assert.equal(market.rights,null);
  await db.query('update phase_h_entitlements set execution_account_id=$2 where execution_account_id=$1',[id,crypto.randomUUID()]);
  assert.equal((await row(db,"select ai_market_context(array['BTCUSDT']) m")).m.privateScopeAllowed,false);
  await db.query('update phase_h_entitlements set execution_account_id=$1 where customer_id=$2',[id,owner]);
  assert.deepEqual((await save(db,{mode:'SHADOW',valid_until:until})).program.source_use,use);
  assert.deepEqual((await save(db,{mode:'SHADOW',valid_until:until,source_use:use})).program.source_use,use);
  await assert.rejects(save(db,{mode:'SHADOW',valid_until:until,source_use:{kind:'COMMERCIAL'}}),/AI_SOURCE_USE_SETUP_REQUIRED/);
  await assert.rejects(save(db,{mode:'SHADOW',valid_until:until,enabled_markets:['crypto','forex']}),/PRIVATE_DEMO_SOURCE_SCOPE_REQUIRED/);
  await db.exec("set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';set request.jwt.claim.role='authenticated'");
  const status=(await row(db,'select admin_original_status() r')).r;assert.deepEqual(status.sourceUse,use);assert.equal(status.privateScopeAllowed,true);assert.equal(status.privateAccountLabel,'Owner Bybit demo');
  await db.exec("set request.jwt.claim.role='service_role'");
  for(const role of ['anon','authenticated','service_role'])assert.equal((await row(db,"select has_table_privilege($1,'hashibot_private.ai_private_owner_demo_scopes','INSERT') allowed",[role])).allowed,false);
  assert.equal((await row(db,"select count(*)::int n from phase_o_audit where event_type='AI_PRIVATE_OWNER_DEMO_CONFIGURED'")).n,1);
 }finally{await db.close();}
});

test('private SHADOW funds a real bounded generation receipt without commercial rights, never projects or publishes, and cannot be relabelled',async()=>{
 const db=await fixture();try{
  const id=await account(db);await setupProfileSource(db,'SHADOW');const setupResult=await setup(db,id);
  const prepared=await source(db);
  for(const use of [undefined,{kind:'COMMERCIAL'} as const,{kind:'PRIVATE_OWNER_DEMO',scopeId:crypto.randomUUID()} as const]){
   const input=structuredClone(prepared.input);if(use===undefined)delete input.sourceUse;else input.sourceUse=use;
   const scope=aiOpportunityEvidenceScope(input);
   await assert.rejects(row(db,'select begin_ai_opportunity_generation($1,$2,$3,$4,$5,$6)',[
    await aiOpportunityHash(input),await aiOpportunityHash(scope),JSON.stringify(input),canonicalAiValue(input),input.policyVersion,canonicalAiValue(scope)]),/AI_SOURCE_USE_BINDING_REQUIRED/);
  }
  assert.equal((await row(db,'select count(*)::int n from ai_generation_requests')).n,0);
  const {plans}=await complete(db,prepared);
  assert.equal((await row(db,'select count(*)::int n from ai_generation_requests where status=\'SUCCEEDED\'')).n,1);
  assert.equal((await row(db,'select count(*)::int n from hashibot_private.ai_market_rights')).n,0);
  for(const p of plans){assert.equal((await row(db,'select project_ai_opportunity_for_execution($1,$2) n',[p.id,p.provenance.planHash])).n,0);assert.equal((await row(db,'select publish_ai_opportunity_events($1) n',[p.id])).n,0);}
  const denied=async()=>{for(const e of (await db.query<{id:string}>('select id from ai_opportunity_events')).rows){for(const dest of ['vip_crypto','vip_forex_gold','free','admin']){
   const r=(await row(db,'select ai_opportunity_publication_truth($1,$2) r',[e.id,dest])).r;assert.equal(r.allowed,false);assert.equal(r.reason,'AI_PRIVATE_OWNER_DEMO_PUBLICATION_DISABLED');
  }}};await denied();
  assert.equal((await row(db,'select count(*)::int n from signal_publication_work')).n,0);
  await assert.rejects(db.query("update ai_opportunity_plans set mode='PUBLISH' where id=$1",[plans[0].id]),/AI_PRIVATE_SOURCE_LINEAGE_IMMUTABLE/);
  await assert.rejects(db.query("update ai_opportunity_runs set input_hash=repeat('f',64) where id=$1",[prepared.claim.run.id]),/AI_PRIVATE_SOURCE_LINEAGE_IMMUTABLE/);
  await assert.rejects(db.query("update hashibot_private.ai_private_owner_demo_scopes set owner_id=$2 where id=$1",[setupResult.program.source_use.scopeId,other]),/AI_PRIVATE_SCOPE_IDENTITY_IMMUTABLE/);
  const version=(await row(db,'select version from ai_opportunity_program')).version;
  const cleared=(await row(db,'select admin_clear_ai_private_owner_demo($1,$2,$3) r',[owner,version,'End private demo source test'])).r;
  assert.equal(cleared.program.mode,'OFF');assert.deepEqual(cleared.program.source_use,{kind:'COMMERCIAL'});
  await db.exec("insert into hashibot_private.ai_market_rights values('BYBIT','fixture-licensed-only','2031-01-01',gen_random_uuid())");
  await save(db,{mode:'PUBLISH',valid_until:until});
  await denied();for(const p of plans)assert.equal((await row(db,'select publish_ai_opportunity_events($1) n',[p.id])).n,0);
  const overview=(await row(db,'select ai_opportunity_overview() r')).r;assert.ok(overview.plans.every((p:any)=>p.source_use.kind==='PRIVATE_OWNER_DEMO'));
  assert.equal((await row(db,'select count(*)::int n from signal_publication_work')).n,0);
 }finally{await db.close();}
});

test('private PUBLISH projects only its exact active demo binding and cannot survive pause, identity changes, expiry or scope revocation',async()=>{
 const db=await fixture();try{
  const id=await account(db),another=await account(db,{running:true});await setupProfileSource(db,'SHADOW');
  const use=(await setup(db,id,'PUBLISH')).program.source_use;
  assert.deepEqual((await row(db,'select ai_consumer_profile_demand(false) d')).d.scopes,[],'a paused private target cannot fund executable discovery even with another account running');
  await start(db,id);const demand=(await row(db,'select ai_consumer_profile_demand(false) d')).d;
  assert.equal(demand.scopes.length,1);assert.equal(demand.scopes[0].accountCount,1);assert.equal(demand.scopes[0].audienceCount,0);
  const prepared=await source(db),{plans}=await complete(db,prepared),first=plans[0];
  assert.equal((await row(db,'select project_ai_opportunity_for_execution($1,$2) n',[first.id,first.provenance.planHash])).n,1);
  assert.deepEqual((await db.query('select execution_account_id from account_signal_authorization_jobs')).rows,[{execution_account_id:id}]);
  const allowed=async(a=id)=>(await row(db,'select ai_account_entry_current($1,$2) ok',[a,first.id])).ok;
  assert.equal(await allowed(),true);assert.equal(await allowed(another),false);
  const original=await row(db,'select * from connected_execution_accounts where id=$1',[id]);
  for(const [column,value] of [['execution_enabled',false],['runtime_control','PAUSE_NEW_ENTRIES'],['environment','live'],['environment','testnet'],['account_mode','PROP_EVALUATION'],['execution_instance_id',crypto.randomUUID()],['credential_ref','replaced-credential'],['provider_account_identity','replaced-native'],['launch_archived_at',new Date(now).toISOString()]] as [string,string|boolean][]){
   await db.query(`update connected_execution_accounts set ${column}=$2 where id=$1`,[id,value]);assert.equal(await allowed(),false,String(column));
   await db.query(`update connected_execution_accounts set ${column}=$2 where id=$1`,[id,original[column]??null]);
  }
  assert.equal(await allowed(),true);
  await db.query("select set_config('fixture.ai.now',$1,false)",[new Date(Date.parse(until)+1000).toISOString()]);
  await db.query('update connected_execution_accounts set last_synchronized_at=fixture_ai_now() where id=$1',[id]);
  await db.query("update phase_h_entitlements set valid_until=fixture_ai_now()+interval '1 day' where execution_account_id=$1",[id]);await observe(db,id);
  assert.equal((await row(db,'select hashibot_private.ai_private_demo_scope_current($1) ok',[JSON.stringify(use)])).ok,false,'expired private scope remains denied with otherwise fresh account proof');
  await db.query("select set_config('fixture.ai.now',$1,false)",[new Date(now).toISOString()]);
  await db.query('update connected_execution_accounts set last_synchronized_at=fixture_ai_now() where id=$1',[id]);assert.equal(await allowed(),true);
  await db.query('update hashibot_private.ai_private_owner_demo_scopes set revoked_at=fixture_ai_now() where id=$1',[use.scopeId]);
  assert.equal(await allowed(),false);assert.equal((await row(db,"select ai_market_context(array['BTCUSDT']) m")).m.privateScopeAllowed,false);
  assert.deepEqual((await row(db,'select ai_consumer_profile_demand(false) d')).d.scopes,[]);
  await assert.rejects(db.query('update hashibot_private.ai_private_owner_demo_scopes set revoked_at=null where id=$1',[use.scopeId]),/AI_PRIVATE_SCOPE_IDENTITY_IMMUTABLE/);
  assert.equal((await row(db,'select publish_ai_opportunity_events($1) n',[first.id])).n,0);
 }finally{await db.close();}
});

test('private claim is rechecked before spend and commercial generation retains its independent permission gate',async()=>{
 const db=await fixture();try{
  const id=await account(db);await setupProfileSource(db,'SHADOW');const configured=await setup(db,id);
  const p=await source(db);
  await db.query('update hashibot_private.ai_private_owner_demo_scopes set revoked_at=fixture_ai_now() where id=$1',[configured.program.source_use.scopeId]);
  await assert.rejects(complete(db,p),/PRIVATE_DEMO_SOURCE_SCOPE_REQUIRED/);
  assert.equal((await row(db,'select count(*)::int n from ai_generation_requests')).n,0);
  const v=(await row(db,'select version from ai_opportunity_program')).version;
  await row(db,'select admin_clear_ai_private_owner_demo($1,$2,$3)',[owner,v,'Restore commercial source paused']);
  await save(db,{mode:'SHADOW',valid_until:until});
  await db.exec("update telegram_audience_configuration set enabled=true,chat_id='12345',bot_permission_verified_at=fixture_ai_now() where audience='VIP_CRYPTO'");
  // No fresh market input is retried into a second claim; a standalone fresh
  // database below proves the unchanged commercial paid gate.
 }finally{await db.close();}
 const commercial=await fixture();try{
  await setupProfileSource(commercial,'SHADOW');
  await commercial.exec("update telegram_audience_configuration set enabled=true,chat_id='12345',bot_permission_verified_at=fixture_ai_now() where audience='VIP_CRYPTO'");
  const policy=await row(commercial,'select * from ai_opportunity_program');const {input}=await packet({...policy,approved_at:policy.approved_at.toISOString(),valid_until:policy.valid_until.toISOString()},true);
  const scope=aiOpportunityEvidenceScope(input),hash=await aiOpportunityHash(input);
  assert.equal((await row(commercial,'select begin_ai_opportunity_generation($1,$2,$3,$4,$5,$6) r',[hash,await aiOpportunityHash(scope),JSON.stringify(input),canonicalAiValue(input),policy.version,canonicalAiValue(scope)])).r.state,'CLAIMED');
  await assert.rejects(row(commercial,"select reserve_ai_generation($1,'ai_opportunity_generation','CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6-luna','routine',20000,512)",['ai-opportunity:'+hash]),/MARKET_COMMERCIAL_PERMISSION_REQUIRED/);
 }finally{await commercial.close();}
});
