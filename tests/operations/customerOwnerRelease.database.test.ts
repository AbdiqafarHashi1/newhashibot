import {test} from 'node:test';
import assert from 'node:assert/strict';
import {customerReleaseDatabase,customerReleaseAccount,owner,other} from './support/customerReleaseDatabase.ts';
import {ownerApprovedExecutionReleases} from '../../supabase/functions/_shared/owner-approved-execution-catalog.ts';
import {goldTurboDraft,validateGoldTurboConfig} from '../../supabase/functions/_shared/gold-turbo-admin.ts';
const gold=ownerApprovedExecutionReleases().find(r=>r.strategy_id==='forex.custom-replacement-gold-rsi-h1-v1')!;
const select=async(db:any,a:any,ids=[gold.strategy_id],expected:string[]=[],replace=false,actor=owner)=>db.query('select admin_set_owner_approved_strategies($1,$2,$3,$4,$5,$6) result',[actor,a.customer_id,a.id,JSON.stringify(expected),JSON.stringify(ids),replace]);
const start=async(db:any,a:any,actor=a.customer_id)=>db.query("select set_customer_account_runtime($1,$2,$3,'START') result",[actor,a.customer_id,a.id]);
async function liveGrant(db:any,a:any){const cert=crypto.randomUUID(),demo=crypto.randomUUID();await db.query("insert into customer_system_certification_runs values($1,$2,$3,'PASSED','VERIFIED')",[cert,demo,a.customer_id]);await db.query("insert into account_live_permissions select id,customer_id,$2,$3,policy_version,jsonb_build_object('preset',policy_preset)||policy_overrides->'policy_configuration',20000,.25,now()+interval '1 hour',null from connected_execution_accounts where id=$1",[a.id,demo,cert]);}
test('customer approved selection starts every Forex mode, remains account bound and preserves real live and payment gates',async()=>{
 const db=await customerReleaseDatabase();try{
  for(const mode of ['PERSONAL','PROP_EVALUATION','PROP_FUNDED','PROP_INSTANT']){
   const a=await customerReleaseAccount(db,mode);await assert.rejects(select(db,a,undefined,[],false,other),/ADMIN_REQUIRED/);
   await select(db,a);assert.equal((await db.query('select owner_approved_account_binding_current($1) ok',[a.id])).rows[0].ok,false);
   await start(db,a);assert.equal((await db.query('select owner_approved_account_binding_current($1) ok',[a.id])).rows[0].ok,true);
  }
  const live=await customerReleaseAccount(db,'PROP_INSTANT','live');await select(db,live);await assert.rejects(start(db,live),/CURRENT_ENVIRONMENT_AUTHORIZATION/);
  await liveGrant(db,live);await start(db,live);await db.query('update account_live_permissions set revoked_at=clock_timestamp() where execution_account_id=$1',[live.id]);await assert.rejects(start(db,live),/CURRENT_ENVIRONMENT_AUTHORIZATION/);
  const unpaid=await customerReleaseAccount(db);await select(db,unpaid);await db.query("update execution_entitlement_bindings set state='INACTIVE' where execution_account_id=$1",[unpaid.id]);await assert.rejects(start(db,unpaid),/VERIFIED_ACCOUNT_PAYMENT/);
  await assert.rejects(db.query("select admin_set_owner_approved_strategies($1,$1,$2,'[]',$3,false)",[owner,unpaid.id,JSON.stringify([gold.strategy_id])]),/ACCOUNT_OWNERSHIP/);
  await assert.rejects(db.query("update owner_approved_strategy_releases set configuration_hash='tampered' where id=$1",[gold.id]),/IMMUTABLE/);
  await db.query("update owner_approved_strategy_releases set state='DISABLED' where id=$1",[gold.id]);assert.equal((await db.query('select owner_approved_account_binding_current($1) ok',[live.id])).rows[0].ok,false);
  assert.equal((await db.query('select count(*)::int n from customer_execution_strategy_bindings')).rows[0].n,0);
  assert.equal((await db.query('select count(*)::int n from backtest_runs')).rows[0].n,0);
  assert.equal((await db.query('select count(*)::int n from strategy_release_candidates')).rows[0].n,0);
 }finally{await db.close()}
});
test('customer owner release reaches durable load and commit without a fabricated qualified set, and rejects changed plans',async()=>{
 const db=await customerReleaseDatabase();try{
  const a=await customerReleaseAccount(db),foreign=await customerReleaseAccount(db);await select(db,a);await start(db,a);
  const signal=crypto.randomUUID(),candidate=crypto.randomUUID(),created=new Date().toISOString();
  const strategy={identity:{strategy_id:gold.strategy_id,strategy_version:gold.strategy_version,certification_status:'RESEARCH'},provenance:{owner_approved_release_id:gold.id,owner_approved_release_version:gold.release_version,owner_approved_configuration_hash:gold.configuration_hash,measured_release_id:null,evaluated_parameters:gold.immutable_configuration.strategies[0].parameters}};
  await db.query("insert into signals(id,source,signal_identity,candidate_id,strategy_id,strategy_version,symbol,timeframe,market_type,status,created_at,expires_at) values($1,'scanner',$2,$3,$4,$5,'XAUUSD','1h','forex','active',now(),now()+interval '1 minute')",[signal,'owner-customer:'+signal,candidate,gold.strategy_id,gold.strategy_version]);
  await db.query('insert into certified_strategy_plans(evaluation_id,candidate_id,strategy_id,strategy_version,strategy_plan) values($1,$2,$3,$4,$5)',['eval:'+candidate,candidate,gold.strategy_id,gold.strategy_version,JSON.stringify(strategy)]);
  await db.query("insert into account_policy_evidence(customer_id,execution_account_id,execution_instance_id,credential_ref,provider,symbol,observed_at,account_context,contract_specification,routing_policy,capabilities,pending_orders,source_reference) select customer_id,id,execution_instance_id,credential_ref,provider,'XAUUSD',clock_timestamp(),'{\"equity\":10000}','{}','{}','{}',0,'account-fixture' from connected_execution_accounts where id=$1",[a.id]);
  const load=async(account=a)=>(await db.query('select load_production_account_authorization_input($1,$2,$3) value',[account.customer_id,account.id,signal])).rows[0].value as any;
  const fresh=await load();assert.equal(fresh.owner_approved_selection_valid,true);assert.equal(fresh.owner_approved_release.id,gold.id);assert.equal(fresh.measured_release,null);assert.equal(fresh.qualified_set,null);assert.equal(fresh.provisioning,null);assert.equal((await load(foreign)).owner_approved_selection_valid,false);
  const decision={authorityVersion:'account-policy-authority/v1',decisionId:'customer-approved-decision',customerId:a.customer_id,accountId:a.id,signalId:signal,immutableAccountIdentity:a.id,policyProfileId:'account-policy',policyVersion:'1',brainProvider:a.provider,brainFamily:'PERSONAL',brainVersion:'1',decision:'ALLOW',reasonCodes:['OWNER_APPROVED_EXTERNAL_TEST'],authorizedRiskPct:.2,executionIntent:{intentId:'customer-intent',approvedQuantity:.1},configuration:{preset:'PROP_SAFE',allowedStrategies:[gold.strategy_id]},evaluatedAt:created};
  const plan={schema_version:'execution-plan/v1',status:'PLANNED',evaluation_id:'customer-eval',execution_plan_id:'customer-plan',routing:{account_id:a.id},strategy_plan:strategy,risk_decision:{decision_id:decision.decisionId,account:{id:a.id,customer_id:a.customer_id},authorized_envelope:{authorized_risk_percent:.2}},capital_allocation_plan:{allocation:{quantity:.1}}};
  const commit=(hash=fresh.evidence_hash,d=decision,p=plan)=>db.query('select commit_production_account_authorization($1,$2,$3,$4,$5,$6,$7) result',[a.customer_id,a.id,signal,'customer-key',hash,JSON.stringify(d),JSON.stringify(p)]);
  await assert.rejects(commit('stale'),/EVIDENCE_CHANGED/);await assert.rejects(commit(fresh.evidence_hash,{...decision,authorizedRiskPct:.3}),/NOT_EXECUTABLE/);
  const altered=structuredClone(plan);altered.strategy_plan.provenance.evaluated_parameters={entry_engine_version:2};await assert.rejects(commit(fresh.evidence_hash,decision,altered),/OWNER_APPROVED_PLAN_LINEAGE/);
  assert.equal((await commit()).rows[0].result.decision,'ALLOW');assert.equal((await commit()).rows[0].result.idempotent,true);
  await db.query("update owner_approved_strategy_releases set state='DISABLED' where id=$1",[gold.id]);const revoked=await load();assert.equal(revoked.owner_approved_selection_valid,false);assert.equal(revoked.owner_approved_release,null);await assert.rejects(db.query('select assert_owner_approved_execution_lineage($1)',[JSON.stringify(fresh)]),/CURRENT_OWNER_APPROVED_SELECTION/);
 }finally{await db.close()}
});
test('customer native Gold Turbo and explicit private-trial replacement are paused, bounded and independent',async()=>{
 const db=await customerReleaseDatabase();try{
  for(const environment of ['demo','live']){
   const a=await customerReleaseAccount(db,'PERSONAL',environment),turbo=validateGoldTurboConfig(a,{...goldTurboDraft(null),enabled:true,commission_quote_per_lot_per_side:1,slippage_quote_per_side:.02});
   await db.query("update connected_execution_accounts set policy_overrides=policy_overrides||jsonb_build_object('gold_turbo',$2::jsonb) where id=$1",[a.id,JSON.stringify(turbo)]);
   assert.equal((await db.query('select owner_approved_gold_turbo_selection($1) ok',[a.id])).rows[0].ok,true);
   if(environment==='live'){await assert.rejects(start(db,a),/CURRENT_ENVIRONMENT_AUTHORIZATION/);await liveGrant(db,a)}await start(db,a);
   assert.equal((await db.query('select count(*)::int n from customer_execution_owner_approvals where execution_account_id=$1',[a.id])).rows[0].n,0);
   await db.query("update connected_execution_accounts set policy_overrides=policy_overrides#-'{gold_turbo,selection_mode}' where id=$1",[a.id]);assert.equal((await db.query('select owner_approved_gold_turbo_selection($1) ok',[a.id])).rows[0].ok,false);
  }
  const a=await customerReleaseAccount(db),foreign=await customerReleaseAccount(db);await db.query("update connected_execution_accounts set policy_overrides=policy_overrides||'{\"owner_forex_phase3_trial\":{\"profile_revision\":\"previous\"}}' where id in($1,$2)",[a.id,foreign.id]);
  await assert.rejects(select(db,a),/PRIVATE_TRIAL_REPLACEMENT_CONFIRMATION/);
  await db.query("insert into cell47_account_intents values($1,'CLAIMED',null,now())",[a.id]);await assert.rejects(select(db,a,undefined,[],true),/UNRESOLVED_EXECUTION/);await db.query("update cell47_account_intents set state='PENDING' where execution_account_id=$1",[a.id]);
  const result=await select(db,a,undefined,[],true);assert.equal(result.rows[0].result.replacedPrivateTrial,true);
  const saved=(await db.query('select execution_enabled,monitor_enabled,runtime_control,policy_overrides from connected_execution_accounts where id=$1',[a.id])).rows[0];assert.equal(saved.execution_enabled,false);assert.equal(saved.monitor_enabled,true);assert.equal(saved.runtime_control,'PAUSE_NEW_ENTRIES');assert.equal(Object.hasOwn(saved.policy_overrides,'owner_forex_phase3_trial'),false);assert.equal((await db.query('select state from cell47_account_intents where execution_account_id=$1',[a.id])).rows[0].state,'EXPIRED');
  assert.equal((await db.query("select policy_overrides ? 'owner_forex_phase3_trial' present from connected_execution_accounts where id=$1",[foreign.id])).rows[0].present,true);
  await start(db,a);assert.equal((await db.query('select owner_approved_account_binding_current($1) ok',[a.id])).rows[0].ok,true);
  await assert.rejects(select(db,a,undefined,[],false),/CONFIGURATION_CHANGED/);
 }finally{await db.close()}
});
