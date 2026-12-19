import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createStrategyDatabase,strategyPacket,completeContext,recordCandidate,planPacket,admit,row,now,owner,frozen} from '../aiPolicy/strategyGpt.database.fixtures.ts';
import {configuredProfileAccount} from './standardProfiles.database.fixtures.ts';
import {authorizationFixture,OBSERVED} from '../aiPolicy/authorization.fixtures.ts';
import {authorizeCanonicalAccountSignal} from '../../supabase/functions/_shared/production-account-authorization.ts';
import {BYBIT_IDENTITY,BYBIT_BASIS} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';

async function database(){const db=await createStrategyDatabase();try{
 for(const name of ['20261218103000_ai_personal_demo_compound.sql','20261219010000_forex_weekend_policy.sql','20261219011000_admin_demo_signal_mirror.sql'])
  await db.exec(frozen(await readFile('supabase/migrations/'+name,'utf8')));
 return db;
}catch(e){await db.close();throw e;}}
async function demo(db:any){
 const id=await configuredProfileAccount(db),a=await row(db,'select * from connected_execution_accounts where id=$1',[id]);
 await db.query("insert into hashibot_private.ai_bybit_preferences(account_id,customer_id,watchlist) values($1,$2,'ALL')",[id,owner]);
 await db.query("insert into provider_connections(id,customer_id,execution_account_id,provider,state,capabilities) values(gen_random_uuid(),$1,$2,'BYBIT','VERIFIED','{\"trading\":true,\"verified\":true,\"withdrawal\":false}')",[owner,id]);
 return a;
}
async function enable(db:any,a:any){return(await row(db,"select admin_set_demo_signal_mirror($1,$2,$3,1,true,fixture_ai_now()+interval '1 day','Owner requests demo subscriber sampling') r",[owner,a.id,a.execution_instance_id])).r;}

async function executable(db:any){
 const a=await demo(db),f=await authorizationFixture('BYBIT','crypto'),delta=now-Date.parse(OBSERVED);
 const replacements:Record<string,string>={[f.evidence.account.id]:a.id,[f.evidence.account.customer_id]:owner,[f.evidence.account.policy_version]:a.policy_version,
  [f.evidence.account.provider_account_identity]:a.provider_account_identity};
 const replace=(v:any):any=>typeof v==='string'?(replacements[v]??(/^2026-12-\d\dT/.test(v)?new Date(Date.parse(v)+delta).toISOString():v)):
  Array.isArray(v)?v.map(replace):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,value])=>[k,replace(value)])):v;
 const x=replace(f.evidence);x.policy.policy_id=a.policy_profile_id;x.account.policy_overrides.base_policy=x.policy;
 x.account.policy_overrides.ai_execution.version=1;x.ai_evidence.objective.scope.aiSourceVersion=1;
 for(const field of ['phase','ledger','risk'])x.ai_evidence.objective[field].scope.aiSourceVersion=1;
 await db.query('update connected_execution_accounts set policy_overrides=$2 where id=$1',[a.id,JSON.stringify(x.account.policy_overrides)]);
 await db.query('insert into account_brain_assignments(customer_id,execution_account_id,policy_version,risk_preference) values($1,$2,$3,.5)',[owner,a.id,a.policy_version]);
 const entitlement=crypto.randomUUID();await db.query("insert into phase_h_entitlements values($1,$2,'ACTIVE','OWNER_DEMO',fixture_ai_now()+interval '1 day',$3,'FOUNDING_AUTO_EXECUTION',null)",[entitlement,owner,a.id]);
 await db.query("insert into execution_entitlement_bindings values($1,$2,$3,'ACTIVE')",[owner,a.id,entitlement]);
 await db.query("select set_config('fixture.ai.now',$1,false)",[new Date(now-1000).toISOString()]);await enable(db,a);
 await db.query('update hashibot_private.admin_demo_signal_mirrors set valid_until=$2 where account_id=$1',[a.id,new Date(now+10000).toISOString()]);
 await db.query("select set_config('fixture.ai.now',$1,false)",[new Date(now).toISOString()]);
 const packet=await strategyPacket(db),context=await completeContext(db,packet);await recordCandidate(db,packet,context);const source=await planPacket(packet,context);await admit(db,packet.candidate.id,source);
 assert.equal((await row(db,'select project_ai_opportunity_for_execution($1,$2) n',[source.plan.id,source.plan.provenance.planHash])).n,1);
 Object.assign(x.ai_evidence.quote,{price:packet.book.ask,bid:packet.book.bid,ask:packet.book.ask,identity:'BYBIT:demo:BTCUSDT:USDT_PERPETUAL'});
 await db.query("insert into account_policy_evidence(customer_id,execution_account_id,execution_instance_id,credential_ref,provider,symbol,observed_at,account_context,contract_specification,routing_policy,capabilities,pending_orders,source_reference,ai_evidence) select customer_id,id,execution_instance_id,credential_ref,upper(provider),'BTCUSDT',fixture_ai_now(),$2,$3,$4,$5,0,'native-demo-mirror-fixture',$6 from connected_execution_accounts where id=$1",
 [a.id,JSON.stringify(x.context),JSON.stringify(x.contract),JSON.stringify(x.routing_policy),JSON.stringify(x.capabilities),JSON.stringify(x.ai_evidence)]);
 const load=async()=>(await row(db,'select load_production_account_authorization_input($1,$2,$3) value',[owner,a.id,source.plan.id])).value;
 let proposal:any;const transport={rpc:async(name:string,args:any)=>{
  if(name==='load_production_account_authorization_input')return {data:await load()};
  if(name==='commit_production_account_authorization'){proposal=args;return {data:{id:args.p_decision.decisionId,decision:args.p_decision.decision}};}
  throw Error('UNEXPECTED_RPC:'+name);
 }};
 await authorizeCanonicalAccountSignal(transport,{customerId:owner,accountId:a.id,signalId:source.plan.id,idempotencyKey:'actual-demo-mirror'},new Date(now).toISOString(),
  {clock:()=>now,sourceQuote:{provider:'BYBIT',identity:BYBIT_IDENTITY,symbol:'BTCUSDT',instrumentType:'USDT_PERPETUAL',priceBasis:BYBIT_BASIS,quoteCurrency:'USDT',price:packet.book.ask,observedAt:new Date(now).toISOString(),expiresAt:new Date(now+15000).toISOString()}});
 assert.ok(['ALLOW','REDUCE'].includes(proposal.p_decision.decision),JSON.stringify(proposal.p_decision));
 const commit=(d=proposal.p_decision,p=proposal.p_execution_plan)=>row(db,'select commit_production_account_authorization($1,$2,$3,$4,$5,$6,$7) value',[owner,a.id,source.plan.id,'actual-demo-mirror',proposal.p_evidence_hash,JSON.stringify(d),JSON.stringify(p)]);
 return {a,source,load,proposal,commit};
}
test('actual SQL admits only future subscribed STRATEGY_GPT to opted-in exact Bybit owner demo, preserving origin and5minute window',async()=>{
 const db=await database();try{
  const a=await demo(db);
  await db.query("select set_config('fixture.ai.now',$1,false)",[new Date(now-1000).toISOString()]);await enable(db,a);
  await db.query("select set_config('fixture.ai.now',$1,false)",[new Date(now).toISOString()]);
  const p=await strategyPacket(db),c=await completeContext(db,p);await recordCandidate(db,p,c);const plan=await planPacket(p,c);await admit(db,p.candidate.id,plan);
  const project=()=>row(db,'select project_ai_opportunity_for_execution($1,$2) n',[plan.plan.id,plan.plan.provenance.planHash]);
  assert.equal((await project()).n,1);
  const source=await row(db,'select * from ai_execution_signals where id=$1',[plan.plan.id]);
  assert.equal(source.signal.source,'strategy_gpt');assert.equal(source.strategy_plan.evidence.strategy_specific.ai_origin.plan.origin,'STRATEGY_GPT');
  assert.equal(source.strategy_plan.evidence.strategy_specific.ai_origin.plan.provenance.planHash,plan.plan.provenance.planHash);
  assert.equal((await project()).n,0,'idempotent projection must never duplicate a job');
  assert.equal((await row(db,'select ai_account_entry_current($1,$2) ok',[a.id,plan.plan.id])).ok,true);
  await db.query("select set_config('fixture.ai.now',$1,false)",[new Date(now+120000).toISOString()]);
  assert.equal((await row(db,'select ai_account_entry_current($1,$2) ok',[a.id,plan.plan.id])).ok,true,'a genuine5minute strategy window survives a90second reference delay');
  const other=await configuredProfileAccount(db);assert.equal((await row(db,'select ai_account_entry_current($1,$2) ok',[other,plan.plan.id])).ok,false);
  await db.query("update connected_execution_accounts set environment='live' where id=$1",[a.id]);
  assert.equal((await row(db,'select ai_account_entry_current($1,$2) ok',[a.id,plan.plan.id])).ok,false,'live route cannot inherit demo opt-in');
  await db.query("update connected_execution_accounts set environment='demo' where id=$1",[a.id]);
  await db.query("select set_config('fixture.ai.now',$1,false)",[new Date(now+301000).toISOString()]);
  assert.equal((await row(db,'select ai_account_entry_current($1,$2) ok',[a.id,plan.plan.id])).ok,false,'expired strategies cannot replay');
 }finally{await db.close();}
});
test('actual source, native evidence, admission and protected plan pass final SQL; null, forged and excessive sizes fail closed',async()=>{
 const db=await database();try{
  const f=await executable(db),fresh=await f.load(),d=f.proposal.p_decision;
  assert.equal(fresh.admission,'STRATEGY_GPT');assert.equal(d.aiAdmission.sourceOrigin,'STRATEGY_GPT');
  const assertMirror=(decision=d,evidence=fresh)=>db.query('select hashibot_private.assert_demo_mirror_commit($1,$2)',[JSON.stringify(evidence),JSON.stringify(decision)]);
  await assertMirror();
  for(const [area,key] of [['positionPlan','expected_risk_amount'],['positionPlan','required_margin'],['positionPlan','leverage'],['positionPlan','quantity'],['positionPlan','expected_notional'],['capital','maximumRiskAmount'],['capital','maximumMarginAmount'],['capital','maximumNotionalAmount'],['capital','maximumLeverage']]){
   for(const value of [null,undefined,'NaN','Infinity']){
    const bad=structuredClone(d);(area==='positionPlan'?bad.executionIntent.positionPlan:bad.aiAdmission.capital)[key]=value;
    await assert.rejects(assertMirror(bad),/ADMIN_DEMO_FINITE_NATIVE_CAPITAL_REQUIRED/);
    await assert.rejects(f.commit(bad),/AI_ACCOUNT_OBJECTIVE_RECEIPT_REQUIRED|ADMIN_DEMO_FINITE_NATIVE_CAPITAL_REQUIRED/);
   }
  }
  for(const change of [(v:any)=>v.aiAdmission.demoMirror.accountId=crypto.randomUUID(),(v:any)=>v.aiAdmission.sourceOrigin='AI_ORIGIN']){
   const bad=structuredClone(d);change(bad);await assert.rejects(f.commit(bad),/CURRENT_ADMIN_DEMO_MIRROR_APPROVAL_REQUIRED/);
  }
  const excess=structuredClone(d);excess.aiAdmission.capital.maximumRiskAmount=1000000;await assert.rejects(f.commit(excess),/ADMIN_DEMO_NATIVE_RISK_OR_MARGIN_CHANGED/);
  const missing=structuredClone(fresh);delete missing.context.free_margin;await assert.rejects(assertMirror(d,missing),/ADMIN_DEMO_FINITE_NATIVE_CAPITAL_REQUIRED/);
  assert.equal((await f.commit()).value.decision,d.decision);
  assert.equal((await row(db,'select count(*)::int n from ai_execution_reservations where execution_account_id=$1',[f.a.id])).n,1);
  assert.equal((await row(db,'select count(*)::int n from certified_runtime_artifacts where account_id=$1',[f.a.id])).n,1);
  assert.equal((await f.commit()).value.idempotent,true);
  const expiry=new Date(now+10000).toISOString();
  const final=(await row(db,'select assert_ai_reserved_entry_capacity($1,$2) value',[f.a.id,f.proposal.p_execution_plan.execution_plan_id])).value;
  assert.equal(Date.parse(final.expiresAt),Date.parse(expiry),'provider submission receipt cannot outlive the known mirror approval');
  await db.query("select set_config('fixture.ai.now',$1,false)",[new Date(now+10001).toISOString()]);
  await assert.rejects(db.query('select assert_ai_reserved_entry_capacity($1,$2)',[f.a.id,f.proposal.p_execution_plan.execution_plan_id]),/ADMIN_DEMO_MIRROR_APPROVAL_NO_LONGER_CURRENT/);
 }finally{await db.close();}
});
test('exact demo opt-in rejects foreign owner, stale instance/version, Prop andlive, and never exposes private control rows',async()=>{
 const db=await database();try{
  const a=await demo(db);
  for(const patch of [{actor:'22222222-2222-4222-8222-222222222222'},{instance:crypto.randomUUID()},{version:2}]){
   await assert.rejects(()=>db.query("select admin_set_demo_signal_mirror($1,$2,$3,$4,true,fixture_ai_now()+interval '1 day','Owner demo approval')",[patch.actor??owner,a.id,patch.instance??a.execution_instance_id,patch.version??1]),/ADMIN_OWNER_REQUIRED|CURRENT_OWNER_BYBIT_DEMO_SCOPE_REQUIRED/);
  }
  for(const [field,value] of [['environment','live'],['account_mode','PROP_EVALUATION']]){
   await db.query(`update connected_execution_accounts set ${field}=$2 where id=$1`,[a.id,value]);await assert.rejects(()=>enable(db,a),/CURRENT_OWNER_BYBIT_DEMO_SCOPE_REQUIRED/);
   await db.query(`update connected_execution_accounts set ${field}=$2 where id=$1`,[a.id,field==='environment'?'demo':'PERSONAL']);
  }
  await enable(db,a);
  await assert.rejects(db.query('select admin_original_status()'),/HASHIBOT_ADMIN_REQUIRED/);
  // Local fixture authentication only; the production activation uses a guarded
  // database-admin transaction and never manufactures a request JWT.
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[owner]);
  const status=(await row(db,'select admin_original_status() value')).value;
  assert.deepEqual(Object.keys(status.accounts.find((r:any)=>r.id===a.id).demoMirror).sort(),['enabled','validUntil']);
  assert.equal(status.accounts.find((r:any)=>r.id===a.id).demoMirror.enabled,true);
  for(const role of ['anon','authenticated','service_role'])assert.equal((await row(db,"select has_table_privilege($1,'hashibot_private.admin_demo_signal_mirrors','INSERT') ok",[role])).ok,false);
  assert.equal((await row(db,"select has_function_privilege('authenticated','public.project_ai_opportunity_for_execution(uuid,text)','EXECUTE') ok")).ok,false);
 }finally{await db.close();}
});
