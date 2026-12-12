import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {accountSchema} from './support/accountSchema.mjs';
import {configurePropDraftStage} from '../../supabase/functions/_shared/prop-draft-stage.ts';
import {executionDraftRoute,validateOnboardingDraft} from '../../supabase/functions/_shared/onboarding-input.ts';
import {onboardingAccountPolicy} from '../../supabase/functions/_shared/onboarding-policy.ts';
import {phase3PropAccountRules} from '../../supabase/functions/_shared/prop-program.ts';
import {PHASE3_PROP_PROGRAMS,type Phase3Program} from '../../supabase/functions/_shared/phase3-prop-programs.ts';
import {accountTierPreset,defaultTierStrategies} from '../../supabase/functions/_shared/execution-tier-presets.ts';
import {resolveVersionedAccountPolicy} from '../../supabase/functions/_shared/account-policy-authority.ts';
import {validateAdminAccountControls} from '../../supabase/functions/_shared/admin-account-controls.ts';
import {houseMoneyRisk,equityMode} from '../../supabase/functions/_shared/house-money-risk.ts';
import {initialOnboarding,normalizeOnboarding} from '../../src/lib/onboardingWorkflow.ts';
const owner='11111111-1111-4111-8111-111111111111',admin='22222222-2222-4222-8222-222222222222';
function draftFixture(){
 const state:any={id:'a',customer_id:'c',provider:'MT5_PROP',account_mode:'PROP_EVALUATION',provider_account_identity:'draft:a',policy_profile_id:null,policy_overrides:{preserved:true},execution_enabled:false,updated_at:'2026-12-12T00:00:00Z'};
 let writes=0;
 const db={from(){let update:any;const filters:Record<string,unknown>={};const q:any={select:()=>q,eq:(k:string,v:unknown)=>{filters[k]=v;return q},is:(k:string,v:unknown)=>{filters[k]=v;return q},update:(v:any)=>{update=v;return q},maybeSingle:async()=>{if(Object.entries(filters).some(([k,v])=>state[k]!==v))return{data:null};if(update){Object.assign(state,update);writes++}return {data:{...state}}}};return q}};
 return {state,db,writes:()=>writes};
}
test('named Instant setup persists phase and program without granting execution or rewriting another account',async()=>{
 const route=executionDraftRoute({provider:'MT5',mode:'PROP',environment:'live',prop_phase:'INSTANT',prop_program:'FTMO_INSTANT'});
 assert.equal(route.propProgram,'FTMO_INSTANT');assert.equal(route.environment,'live');
 const f=draftFixture();await configurePropDraftStage(f.db,'c','a',route.propPhase,route.propProgram);
 assert.equal(f.state.account_mode,'PROP_INSTANT');assert.deepEqual(f.state.policy_overrides.prop_setup,{phase:'INSTANT',program_id:'FTMO_INSTANT',selected_by:'c'});assert.equal(f.state.execution_enabled,false);assert.equal(f.state.policy_overrides.preserved,true);
 await configurePropDraftStage(f.db,'c','a','INSTANT','FTMO_INSTANT');assert.equal(f.writes(),1);
 await assert.rejects(configurePropDraftStage(f.db,'c','a','INSTANT','FUNDEDNEXT_STELLAR_INSTANT'),/PROGRAM_IDEMPOTENCY_CONFLICT/);
 await assert.rejects(configurePropDraftStage(f.db,'foreign','a','INSTANT','FTMO_INSTANT'),/OWNED_PROP/);
 assert.throws(()=>executionDraftRoute({provider:'MT5',mode:'PROP',prop_phase:'FUNDED',prop_program:'FTMO_INSTANT'}),/PROGRAM_PHASE/);
 assert.throws(()=>executionDraftRoute({provider:'BYBIT',mode:'PERSONAL',prop_phase:'INSTANT',prop_program:'FTMO_INSTANT'}),/PROP_ACCOUNT/);
 const preferences=normalizeOnboarding({...initialOnboarding,mode:'PROP',propPhase:'INSTANT',risk:.5});assert.equal(preferences.risk,.35);assert.equal(validateOnboardingDraft(preferences).propPhase,'INSTANT');
});
test('Instant has independent policy lineage, risk limits and strategy defaults',()=>{
 const base=onboardingAccountPolicy('MT5_PROP','PROP_INSTANT');
 assert.equal(base.policy_id,'pol_mt5_prop_instant_v1');assert.equal(base.account_type,'PROP_INSTANT');
 assert.equal(accountTierPreset('MT5_PROP','PROP_INSTANT'),'PROP_INSTANT_INCOME');
 assert.deepEqual(defaultTierStrategies('MT5_PROP','demo','PROP_INSTANT'),['forex.custom-replacement-gold-rsi-h1-v1']);
 const a:any={id:'a',customerId:'c',provider:base.provider,accountType:base.account_type,policyProfileId:base.policy_id,policyVersion:base.policy_version};
 const p=resolveVersionedAccountPolicy(a,base,{preset:'PROP_SAFE',houseMoney:'house-money/v1',riskPerTradePct:.2});assert.equal(p.max_risk_per_trade_pct,.2);assert.equal(p.max_portfolio_risk_pct,.7);assert.equal(p.max_daily_drawdown_pct,1.5);assert.equal(p.max_total_drawdown_pct,5);
 assert.throws(()=>resolveVersionedAccountPolicy(a,base,{preset:'PROP_SAFE',riskPerTradePct:.5}),/BOUND_VIOLATION/);
 assert.throws(()=>resolveVersionedAccountPolicy(a,onboardingAccountPolicy('MT5_PROP','PROP_EVALUATION'),{preset:'PROP_SAFE'}),/LINEAGE/);
 const account={id:'a',customer_id:'c',provider:'MT5_PROP',environment:'live',account_mode:'PROP_INSTANT',policy_profile_id:base.policy_id,policy_version:base.policy_version,policy_overrides:{policy_configuration:{preset:'PROP_SAFE',houseMoney:'house-money/v1',riskPerTradePct:.2}}};
 const rules=phase3PropAccountRules('FUNDEDNEXT_STELLAR_INSTANT',10000,'INSTANT');
 assert.equal(validateAdminAccountControls(account,{limits:{houseMoney:'house-money/v1'},propRules:rules}).propRules.program_id,'FUNDEDNEXT_STELLAR_INSTANT');
 assert.throws(()=>validateAdminAccountControls(account,{limits:{houseMoney:'house-money/v1'},propRules:phase3PropAccountRules('FTMO_TWO_STEP',10000,'FUNDED')}),/PHASE_MISMATCH/);
});
test('provider-managed objectives replace only legacy profit locks, preserving account loss limits',()=>{
 const at='2026-12-12T10:00:00Z',f={customerId:'c',accountId:'a',observedAt:at,monthlyPnlPct:9,dailyPnlPct:0,peakDrawdownPct:0,totalDrawdownPct:0,consecutiveLosses:0,phase:1 as const};
 assert.equal(equityMode('PROP_INSTANT'),'PROP_INSTANT_INCOME');
 assert.equal(houseMoneyRisk('PROP_CHALLENGE_PASS',f,at).block_reason,'CHALLENGE_PHASE_TARGET_LOCK');
 assert.equal(houseMoneyRisk('PROP_CHALLENGE_PASS',f,at,false,1,'STANDARD',true).block_reason,null);
 assert.equal(houseMoneyRisk('PROP_FUNDED_INCOME',f,at).block_reason,'FUNDED_MONTHLY_TARGET_LOCK');
 assert.equal(houseMoneyRisk('PROP_FUNDED_INCOME',f,at,false,1,'STANDARD',true).block_reason,null);
 assert.equal(houseMoneyRisk('PROP_INSTANT_INCOME',f,at).applied_risk_pct,.35);
 assert.equal(houseMoneyRisk('PROP_INSTANT_INCOME',{...f,consecutiveLosses:2},at).applied_risk_pct,.175);
 assert.equal(houseMoneyRisk('PROP_INSTANT_INCOME',{...f,dailyPnlPct:-1.5},at).block_reason,'INSTANT_DAILY_HALT');
 assert.equal(houseMoneyRisk('PROP_INSTANT_INCOME',{...f,totalDrawdownPct:5},at).block_reason,'INSTANT_TOTAL_HALT');
});
async function database(){
 const db=new PGlite();await db.exec(accountSchema);await db.exec(await readFile('supabase/migrations/20261015221031_customer_account_setup_integrity.sql','utf8'));
 await db.exec(`alter table connected_execution_accounts add column runtime_control text default 'START';alter table crypto_account_execution_truth add column id uuid;
 create table mt5_account_execution_truth(id uuid,execution_account_id uuid,customer_id uuid,lifecycle_state text);
 create table account_policy_evidence(id uuid default gen_random_uuid(),execution_account_id uuid,customer_id uuid,observed_at timestamptz,account_context jsonb,contract_specification jsonb);
 create table account_closed_provider_outcomes(execution_account_id uuid,customer_id uuid,execution_truth_id uuid,closed_at timestamptz,currency text,net_pnl numeric);
 create table signals(id uuid primary key,market_type text,mode_slug text,source text,signal_identity text,status text,expires_at timestamptz);
 create table conditional_execution_links(signal_id uuid,state text);
 create table account_signal_authorization_jobs(customer_id uuid,execution_account_id uuid,signal_id uuid,policy_version text,state text default 'PENDING',last_error text,updated_at timestamptz,unique(execution_account_id,signal_id,policy_version));
 create function execution_environment_permitted(uuid) returns boolean language sql as $$select true$$;
 create function enqueue_cell47_account_intents() returns integer language sql as $$select 0$$;`);
 await db.exec(await readFile('supabase/migrations/20261118120000_house_money_state.sql','utf8'));
 await db.exec(await readFile('supabase/migrations/20261212120000_phase3_prop_account_modes.sql','utf8'));
 await db.query("insert into profiles values($1,'user'),($2,'admin')",[owner,admin]);return db;
}
async function createAccount(db:PGlite,mode='PROP_INSTANT',provider='MT5_PROP'){
 const id=crypto.randomUUID();await db.query("insert into connected_execution_accounts(id,customer_id,provider,environment,account_mode,enabled,execution_enabled,monitor_enabled,policy_overrides) values($1,$2,$3,'live',$4,false,false,false,'{}')",[id,owner,provider,mode]);return id;
}
test('database accepts exact factory terms for every stage/reward and rejects altered source, phase and absent clock',async()=>{
 const db=await database();try{
  for(const program of Object.keys(PHASE3_PROP_PROGRAMS) as Phase3Program[]){
   const stages=PHASE3_PROP_PROGRAMS[program].targets.length?['CHALLENGE','VERIFICATION','FUNDED'] as const:['INSTANT'] as const;
   for(const phase of stages){for(const reward of program==='FUNDEDNEXT_STELLAR_TWO_STEP'?['TIMED','THREE_PROFIT_DAYS','ON_DEMAND'] as const:['TIMED'] as const){
    const rules=phase3PropAccountRules(program,10000,phase,{rewardOption:reward});const mode=phase==='INSTANT'?'PROP_INSTANT':phase==='FUNDED'?'PROP_FUNDED':'PROP_EVALUATION';
    const validate=async(value:any,scope=mode)=>(await db.query('select phase3_prop_rules_validated($1,$2) ok',[JSON.stringify(value),scope])).rows[0].ok;
    assert.equal(await validate(rules),true,`${program}/${phase}/${reward}`);
    assert.equal(await validate({...rules,source_reference:'invented'}),false);
    assert.equal(await validate(rules,'PERSONAL'),false);
    assert.equal(await validate({...rules,initial_balance:'10000'}),false);
    assert.equal(await validate({...rules,reset_timezone:null}),false);
    if(program!=='FTMO_TWO_STEP')assert.equal(await validate({...rules,account_type:'SWING'}),false);
   }}
  }
 }finally{await db.close()}
});
test('database persists isolated Instant policy and bounded controls while preserving other account defaults',async()=>{
 const db=await database();try{
  const id=await createAccount(db),other=await createAccount(db,'PERSONAL','MT5_PERSONAL');
  const base=onboardingAccountPolicy('MT5_PROP','PROP_INSTANT');
  const assign=(customer=owner,risk=.25,policy=base)=>db.query('select assign_customer_account_brain($1,$2,$3,$4,$5,$6)',[customer,id,risk,['GOLD_BREAKOUT'],'instant-policy',JSON.stringify(policy)]);
  await assert.rejects(assign(owner,.5),/UNSAFE_PREFERENCE/);await assert.rejects(assign(admin),/OWNERSHIP/);await assert.rejects(assign(owner,.25,onboardingAccountPolicy('MT5_PROP','PROP_EVALUATION')),/LINEAGE/);await assign();
  let a:any=(await db.query('select * from connected_execution_accounts where id=$1',[id])).rows[0];
  assert.equal(a.policy_profile_id,'pol_mt5_prop_instant_v1');assert.equal(a.execution_enabled,false);assert.equal(a.policy_overrides.policy_configuration.houseMoney,'house-money/v1');assert.equal(a.policy_overrides.policy_configuration.maxOpenRiskPct,.7);assert.deepEqual(a.policy_overrides.policy_configuration.allowedStrategies,['forex.custom-replacement-gold-rsi-h1-v1']);
  const rules=phase3PropAccountRules('FUNDEDNEXT_STELLAR_INSTANT',10000,'INSTANT');const config=a.policy_overrides.policy_configuration;
  const save=(actor=admin,c=config,r=rules)=>db.query('select admin_set_account_controls($1,$2,$3,$4,$5)',[actor,owner,id,JSON.stringify(c),JSON.stringify(r)]);
  await assert.rejects(save(owner),/ADMIN_REQUIRED/);await assert.rejects(save(admin,{...config,riskPerTradePct:1}),/INSTANT_POLICY_BOUNDS/);await assert.rejects(save(admin,config,{...rules,total_loss_cap_pct:10}),/PROGRAM_TERMS/);await save();
  a=(await db.query('select * from connected_execution_accounts where id=$1',[id])).rows[0];assert.equal(a.policy_overrides.approved_prop_rules.execution_account_id,id);assert.equal(a.policy_overrides.approved_prop_rules.approved_by,admin);assert.equal(a.policy_overrides.approved_prop_rules.daily_loss_cap_pct,null);
  assert.equal((await db.query('select policy_profile_id from connected_execution_accounts where id=$1',[other])).rows[0].policy_profile_id,null);
  await db.query("update connected_execution_accounts set environment='demo' where id=$1",[other]);const personal=onboardingAccountPolicy('MT5_PERSONAL','PERSONAL');await db.query('select assign_customer_account_brain($1,$2,.25,$3,$4,$5)',[owner,other,['FOREX_TREND'],'legacy-default',JSON.stringify(personal)]);
  assert.deepEqual((await db.query('select policy_overrides from connected_execution_accounts where id=$1',[other])).rows[0].policy_overrides.policy_configuration.allowedStrategies,['forex.native-squeeze-15-48-2-3-usdjpy-h12']);
  await db.exec("set request.jwt.claim.role='authenticated'");await assert.rejects(save(),/SERVICE_ROLE/);
 }finally{await db.close()}
});
test('producer routes Instant forex signals once and preserves crypto/Cell47/owner-trial exclusions',async()=>{
 const db=await database();try{
  const id=await createAccount(db),cell47=await createAccount(db),trial=await createAccount(db),forex=crypto.randomUUID(),cryptoSignal=crypto.randomUUID();
  await db.exec("update connected_execution_accounts set enabled=true,execution_enabled=true,policy_profile_id='pol_mt5_prop_instant_v1',policy_version='1.0.0',runtime_control='START'");
  await db.query("update connected_execution_accounts set policy_overrides='{\"approved_prop_rules\":{\"bundle\":\"CELL47_CRYPTO_PROP\"}}' where id=$1",[cell47]);await db.query("update connected_execution_accounts set policy_overrides='{\"owner_crypto_personal_trial\":{}}' where id=$1",[trial]);
  for(const [signal,market] of [[forex,'forex'],[cryptoSignal,'crypto']]){await db.query("insert into signals values($1::uuid,$2,'conditional_execution','scanner',$1::text,'active',now()+interval '1 hour')",[signal,market]);await db.query("insert into conditional_execution_links values($1,'PROJECTED')",[signal]);}
  assert.equal((await db.query('select enqueue_production_account_authorizations() added')).rows[0].added,1);assert.equal((await db.query('select enqueue_production_account_authorizations() added')).rows[0].added,0);
  assert.deepEqual((await db.query('select execution_account_id,signal_id from account_signal_authorization_jobs')).rows,[{execution_account_id:id,signal_id:forex}]);
 }finally{await db.close()}
});
test('broker server clock requires same bound snapshot; Instant loss latches and persisted risk remain scoped',async()=>{
 const db=await database();try{
  const id=await createAccount(db),rules=phase3PropAccountRules('FUNDEDNEXT_STELLAR_INSTANT',10000,'INSTANT');
  await db.query('update connected_execution_accounts set policy_overrides=$2 where id=$1',[id,JSON.stringify({approved_prop_rules:rules})]);
  const at=(await db.query('select clock_timestamp() as at')).rows[0].at as string,stamp=new Date(at).toISOString();
  const offset=180,day=new Date(Date.parse(stamp)+offset*60000).toISOString().slice(0,10);
  const c:any={balance:10000,equity:10000,updated_at:stamp,prop_rules:{...rules,ledger_complete:true,evidence_observed_at:stamp,provider_day:day,server_utc_offset_minutes:offset},exposure:{active_position_count:0},daily_drawdown:{starting_balance:10000},total_drawdown:{initial_balance:10000,high_water_mark:10000}};
  const evidence=crypto.randomUUID();await db.query("insert into account_policy_evidence values($1,$2,$3,$4,$5,'{\"account_currency\":\"USD\"}')",[evidence,id,owner,stamp,JSON.stringify(c)]);
  const observe=()=>db.query('select observe_house_money_account($1,$2,$3) facts',[owner,id,stamp]);assert.equal((await observe()).rows[0].facts.dailyPnlPct,0);
  await db.query("update account_risk_state set block_reason='INSTANT_DAILY_HALT' where execution_account_id=$1",[id]);assert.equal((await observe()).rows[0].facts.latchedReason,'INSTANT_DAILY_HALT');
  await db.query("update account_risk_state set day_key='1900-01-01' where execution_account_id=$1",[id]);assert.equal((await observe()).rows[0].facts.latchedReason,null);
  c.prop_rules.server_utc_offset_minutes=0;await db.query('update account_policy_evidence set account_context=$2 where id=$1',[evidence,JSON.stringify(c)]);await assert.rejects(observe(),/AUTHENTICATED_BROKER_RESET_CLOCK/);
  const persist=(risk:number)=>db.query('select persist_house_money_decision($1,$2,$3,$4)',[owner,id,stamp,JSON.stringify({base_risk_pct:risk,applied_risk_pct:risk,equity_phase:'INSTANT_INCOME',block_reason:null})]);
  await persist(.35);await assert.rejects(persist(.36),/RISK_CEILING/);await assert.rejects(db.query('select persist_house_money_decision($1,$2,$3,$4)',[admin,id,stamp,'{}']),/ACCOUNT_SCOPE/);
 }finally{await db.close()}
});
