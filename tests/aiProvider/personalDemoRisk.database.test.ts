import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import type {PGlite} from '@electric-sql/pglite';
import {createAiExecutionDatabase,owner,other} from './authority.database.fixtures.ts';
import {DEFAULT_BYBIT_PERSONAL_POLICY} from '../../supabase/functions/_shared/account-execution-brain/contracts.ts';
import {buildAiPersonalDemoCapitalLimits} from '../../supabase/functions/_shared/ai-personal-demo-risk.ts';

async function row(db:PGlite,sql:string,args:unknown[]=[]):Promise<any>{return(await db.query(sql,args)).rows[0];}
async function database(){const db=await createAiExecutionDatabase();try{
 await db.exec('create table hashibot_profiles as select * from profiles;alter table connected_execution_accounts add launch_archived_at timestamptz;');
 await db.exec(await readFile('supabase/migrations/20261218103000_ai_personal_demo_compound.sql','utf8'));return db;
}catch(e){await db.close();throw e;}}
async function account(db:PGlite){
 const id=crypto.randomUUID(),native='native-'+id,base=DEFAULT_BYBIT_PERSONAL_POLICY,config={preset:'CONSERVATIVE',riskPerTradePct:.5,maxOpenRiskPct:2,allowedStrategies:['original-strategy'],houseMoney:'house-money/v1'};
 await db.query("insert into connected_execution_accounts(id,customer_id,account_id,provider_account_identity,provider,environment,credential_ref,credentials_verified_at,policy_profile_id,policy_version,policy_preset,policy_overrides,account_mode,immutable_identity,enabled,execution_enabled,monitor_enabled,runtime_control,provider_health,last_synchronized_at) values($1,$2,$3,$3,'bybit','demo','bound-secret',clock_timestamp(),$4,'1.0.0','CONSERVATIVE',$5,'PERSONAL',$3,true,false,true,'PAUSE_NEW_ENTRIES','healthy',clock_timestamp())",[id,owner,native,base.policy_id,JSON.stringify({base_policy:base,policy_configuration:config})]);
 await db.query("insert into account_brain_assignments(customer_id,execution_account_id,brain_family,policy_version,risk_preference,strategy_permissions,assignment_reason,assigned_by) values($1,$2,'PERSONAL_BYBIT_CRYPTO','1.0.0',.5,array['CRYPTO_TREND'],'FIXTURE_ORIGINAL',$1)",[owner,id]);
 const a=await row(db,'select * from connected_execution_accounts where id=$1',[id]);
 await observe(db,a);return {a,base,config};
}
async function observe(db:PGlite,a:any,patch:{age?:string;balance?:number;flat?:boolean;environment?:string;credit?:number}={}){
 const balance=patch.balance??1000;
 await db.query("insert into execution_account_runtime_proof(customer_id,provider,account_id,execution_instance_id,credential_ref,observed_at,account_state,environment,monitor_status) values($1,'bybit',$2,$3,'bound-secret',clock_timestamp()-$4::interval,$5,$6,'healthy')",[owner,a.account_id,a.execution_instance_id,patch.age??'0 seconds',JSON.stringify({flat_verified:patch.flat??true,wallet:{list:[{accountType:'UNIFIED',coin:[{coin:'USDT',walletBalance:String(balance),equity:String(balance),bonus:String(patch.credit??0),borrowAmount:'0',spotBorrow:'0'}]}]}}),patch.environment??'demo']);
}
const setup=()=>({reviewed:true,reference:'Owner reviewed demo compound allocation',risk_profile:'DEMO_AGGRESSIVE_COMPOUND_V1',personal_capital:buildAiPersonalDemoCapitalLimits(1000,10000)});
const confirm=(db:PGlite,id:string,version=1,value:any=setup(),actor=owner)=>row(db,'select admin_confirm_ai_execution_baseline($1,$2,$3,$4,$5) result',[actor,owner,id,version,JSON.stringify(value)]).then(x=>x.result);

test('actual reviewed baseline atomically aligns demo risk, preserves loss history, and restores prior Standard policy',async()=>{
 const db=await database();try{
  const {a,base,config}=await account(db);
  // The existing risk day belongs to the UTC provider observation, even after local midnight.
  await db.query("insert into account_observed_risk_tracking(execution_account_id,customer_id,currency,initial_balance,inception_at,total_peak_equity,tracking_day,daily_starting_balance,daily_peak_equity,last_balance,last_equity,last_observed_at,source_reference,continuity_state,reset_timezone) values($1,$2,'USDT',1200,clock_timestamp()-interval '1 day',1250,(select timezone('UTC',observed_at)::date from execution_account_runtime_proof where customer_id=$2 and account_id=$3),1100,1150,1000,1000,clock_timestamp()-interval '1 minute','earlier-native','OBSERVED','UTC')",[a.id,owner,a.account_id]);
  const saved=await confirm(db,a.id);assert.equal(saved.state,'SAVED_PAUSED');assert.equal(saved.policy.risk_profile,'DEMO_AGGRESSIVE_COMPOUND_V1');assert.equal(saved.policy.version,2);
  assert.equal(saved.policy.personal_capital.scope.accountId,a.id);assert.equal(saved.policy.personal_capital.scope.environment,'DEMO');assert.equal(saved.policy.personal_capital.approvedBy,owner);assert.equal(saved.policy.personal_capital.baselineCashBalanceAmount,1000);
  const current=await row(db,'select * from connected_execution_accounts where id=$1',[a.id]);assert.equal(current.execution_enabled,false);assert.equal(current.runtime_control,'PAUSE_NEW_ENTRIES');assert.equal(current.policy_preset,'GROWTH');assert.equal(current.policy_overrides.base_policy.max_risk_per_trade_pct,3);assert.equal(current.policy_overrides.base_policy.max_portfolio_risk_pct,5);assert.equal(current.policy_overrides.policy_configuration.maxDailyDrawdownPct,6);assert.equal(current.policy_overrides.policy_configuration.maxTotalDrawdownPct,15);assert.equal(current.policy_overrides.policy_configuration.houseMoney,undefined);
  const assignment=await row(db,'select * from account_brain_assignments where execution_account_id=$1 and superseded_at is null',[a.id]);assert.equal(Number(assignment.risk_preference),3);assert.deepEqual(assignment.strategy_permissions,['AI_ORIGIN']);
  const history=await row(db,'select initial_balance,total_peak_equity,daily_starting_balance,daily_peak_equity from account_observed_risk_tracking where execution_account_id=$1',[a.id]);assert.deepEqual(Object.values(history).map(Number),[1200,1250,1100,1150]);
  const standard={...setup(),risk_profile:'STANDARD',personal_capital:{...buildAiPersonalDemoCapitalLimits(1000,10000),riskPerTradePct:.5}};
  await observe(db,a);const restored=await confirm(db,a.id,2,standard);assert.equal(restored.policy.risk_profile,'STANDARD');assert.equal(restored.policy.version,3);
  const restoredAccount=await row(db,'select * from connected_execution_accounts where id=$1',[a.id]);assert.equal(restoredAccount.policy_preset,'CONSERVATIVE');assert.deepEqual(restoredAccount.policy_overrides.base_policy,base);assert.deepEqual(restoredAccount.policy_overrides.policy_configuration,config);assert.equal(restoredAccount.policy_overrides.ai_demo_risk_previous,undefined);assert.equal(restoredAccount.execution_enabled,false);
  assert.equal(Number((await row(db,'select risk_preference from account_brain_assignments where execution_account_id=$1 and superseded_at is null',[a.id])).risk_preference),.5);
  assert.equal((await row(db,"select count(*)::int n from phase_h_audit_events where event_type='AI_PERSONAL_DEMO_RISK_PROFILE_CONFIRMED' and execution_account_id=$1",[a.id])).n,2);
  for(const role of ['anon','authenticated','service_role'])assert.equal((await row(db,"select has_function_privilege($1,'public.admin_confirm_ai_execution_baseline_before_demo_compound(uuid,uuid,uuid,integer,jsonb)','EXECUTE') allowed",[role])).allowed,false);
 }finally{await db.close();}
});
test('foreign, active, live, stale and altered reviewed scopes fail transactionally; generic save cannot manufacture capital authority',async()=>{
 const db=await database();try{
  const {a}=await account(db);
  await assert.rejects(confirm(db,a.id,1,setup(),other),/ADMIN_REQUIRED/);
  await assert.rejects(confirm(db,a.id,0),/VERSION_CONFLICT/);
  for(const change of [{reviewed:false},{personal_capital:{...setup().personal_capital,riskPerTradePct:5}},{personal_capital:{...setup().personal_capital,hardPerTradeRiskAmount:30}},{personal_capital:{...setup().personal_capital,approvedPrincipalAmount:1001}}])await assert.rejects(confirm(db,a.id,1,{...setup(),...change}),/REVIEWED_|RISK_PROFILE_LIMITS|CAPITAL_BASELINE_LIMIT/);
  for(const [column,value]of [['environment','live'],['environment','testnet'],['account_mode','PROP_EVALUATION'],['execution_enabled',true],['monitor_enabled',false]]){
   await db.query(`update connected_execution_accounts set ${column}=$2 where id=$1`,[a.id,value]);await assert.rejects(confirm(db,a.id),/RISK_PROFILE_SCOPE|OWNED_PAUSED/);
   await db.query(`update connected_execution_accounts set ${column}=$2 where id=$1`,[a.id,column==='environment'?'demo':column==='account_mode'?'PERSONAL':column==='execution_enabled'?false:true]);
  }
  await db.query("update execution_account_runtime_proof set observed_at=clock_timestamp()-interval '31 seconds' where account_id=$1",[a.account_id]);await assert.rejects(confirm(db,a.id),/CURRENT_FLAT_NATIVE_BASELINE_REQUIRED/);
  const untouched=await row(db,'select policy_overrides from connected_execution_accounts where id=$1',[a.id]);assert.equal(untouched.policy_overrides.ai_execution.version,1);assert.equal(untouched.policy_overrides.ai_demo_risk_previous,undefined);
  await observe(db,a);const saved=await confirm(db,a.id);const generic=(policy:any)=>db.query('select admin_set_ai_execution_controls($1,$1,$2,2,$3)',[owner,a.id,JSON.stringify(policy)]);
  await assert.rejects(generic({...saved.policy,version:3,risk_profile:'STANDARD'}),/AI_CAPITAL_BASELINE_SETUP_REQUIRED/);
  await assert.rejects(generic({...saved.policy,version:3,personal_capital:{...saved.policy.personal_capital,riskPerTradePct:5}}),/AI_CAPITAL_BASELINE_SETUP_REQUIRED/);
  await generic({...saved.policy,version:3,enabled:true,quality_profile:'A_PLUS_V1'});
  assert.equal((await row(db,'select execution_enabled from connected_execution_accounts where id=$1',[a.id])).execution_enabled,false,'policy enablement still does not activate execution');
 }finally{await db.close();}
});
test('mixed-release commit guard requires scoped risk and original-plan A+ receipts, including current percent caps',async()=>{
 const db=await database();try{
  const {a}=await account(db),saved=await confirm(db,a.id),p=saved.policy.personal_capital;
  await db.query("select admin_set_ai_execution_controls($1,$1,$2,2,$3)",[owner,a.id,JSON.stringify({...saved.policy,version:3,quality_profile:'A_PLUS_V1'})]);
  const evidence={account:{id:a.id},context:{account_id:a.id,user_id:owner,environment:'DEMO'},ai_evidence:{personalCapital:{snapshot:{snapshotId:'snapshot-current',dailyLossUsedAmount:0}}},ai_opportunity:{plan:{source:{source:'BYBIT_LINEAR_KLINES',provider:'BYBIT',instrumentType:'USDT_PERPETUAL'},decision:{rank:1,maxSpreadBps:4}}}};
  const decision={authorizedRiskPct:3,aiPersonalRisk:{profile:'DEMO_AGGRESSIVE_COMPOUND_V1',approvalId:p.approvalId,capitalPolicyVersion:p.scope.capitalPolicyVersion},executionIntent:{positionPlan:{expected_risk_amount:30}},aiAdmission:{personalCapital:{budget:{approvalId:p.approvalId,baselineId:p.baselineId,snapshotId:'snapshot-current',eligibleCapitalAmount:1000,reservedRiskAmount:0,newEntryRiskAmount:30,portfolioRiskRemainingAmount:50,dailyRiskRemainingAmount:60}},entryQuality:{schema:'ai-entry-quality/v1',profile:'A_PLUS_V1',eligible:true,reasonCodes:[],metrics:{rank:1,grossRewardR:2,netRewardR:1.5,chaseR:.1,spreadBps:4}}}};
  const guard=(d:any=decision,e:any=evidence)=>db.query('select hashibot_private.assert_ai_demo_account_profiles_commit($1,$2)',[JSON.stringify(e),JSON.stringify(d)]);
  await guard();for(const mutate of [(d:any)=>delete d.aiPersonalRisk,(d:any)=>d.aiPersonalRisk.approvalId='other',(d:any)=>d.aiAdmission.personalCapital.budget.newEntryRiskAmount=31,(d:any)=>d.aiAdmission.personalCapital.budget.portfolioRiskRemainingAmount=500,(d:any)=>d.aiAdmission.personalCapital.budget.dailyRiskRemainingAmount=600]){const d=structuredClone(decision);mutate(d);await assert.rejects(guard(d),/AI_DEMO_RISK_PROFILE_COMMIT_REQUIRED/);}
  for(const mutate of [(d:any)=>delete d.aiAdmission.entryQuality,(d:any)=>d.aiAdmission.entryQuality.metrics.rank=3,(d:any)=>d.aiAdmission.entryQuality.metrics.netRewardR=1.4,(d:any)=>d.aiAdmission.entryQuality.metrics.chaseR=.11,(d:any)=>d.aiAdmission.entryQuality.metrics.spreadBps=4.1]){const d=structuredClone(decision);mutate(d);await assert.rejects(guard(d),/AI_A_PLUS_PROFILE_COMMIT_REQUIRED/);}
  const e=structuredClone(evidence);e.context.environment='LIVE';await assert.rejects(guard(decision,e),/AI_DEMO_RISK_PROFILE_COMMIT_REQUIRED/);
  const definition=(await row(db,"select pg_get_functiondef('public.assert_ai_execution_commit(jsonb,jsonb,jsonb)'::regprocedure) definition")).definition;assert.match(definition,/assert_ai_demo_account_profiles_commit\(p_evidence,p_decision\)/);
 }finally{await db.close();}
});
