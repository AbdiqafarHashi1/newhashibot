import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createAiExecutionDatabase} from './authority.database.fixtures.ts';
import type {PGlite} from '@electric-sql/pglite';
import {owner,other} from './authority.database.fixtures.ts';
import {SOURCE_AT,iso,observation,opportunityResponse,opportunityConsumerOptions,bar,feed} from '../aiPolicy/aiOpportunity.fixtures.ts';
import {preProfileAiOpportunityEvidenceScope} from '../aiPolicy/aiOpportunity.database.fixtures.ts';
import {buildAiOpportunityInput,opportunityPlansFromResponse,type AiOpportunityPolicy} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {aiOpportunityHash,canonicalAiValue,aiManagementForOpportunity} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {initialAiOpportunityState,advanceAiOpportunity} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {phase3PropAccountRules} from '../../supabase/functions/_shared/prop-program.ts';
import {buildCell47AccountSelection} from '../../supabase/functions/_shared/prop-account-profile.ts';
import {HYRO_INSTANT_PRESET} from '../../supabase/functions/_shared/hyro-instant-program.ts';
import {DEFAULT_BYBIT_PROP_EVALUATION_POLICY,DEFAULT_BYBIT_PROP_FUNDED_POLICY,DEFAULT_BYBIT_PROP_INSTANT_POLICY} from '../../supabase/functions/_shared/account-execution-brain/contracts.ts';

const initialNow=SOURCE_AT+10000,activeNow=SOURCE_AT+310000;
async function row<T=any>(db:PGlite,sql:string,args:any[]=[]):Promise<T>{return (await db.query<T>(sql,args)).rows[0];}
const fixtureTerms=(accountId:string,revision:string,phase:string)=>({schema:'ai-execution-program-terms/v1',sourceReference:'https://provider.example/fixture-terms',profileRevision:revision,phase,dailyLossPct:5,totalLossPct:10,targetPct:phase==='FUNDED'?null:10,minimumTradingDays:4,tradingDayBasis:'ENTRY_DAY',profitableDayMinimumPct:null,newsTradingAllowed:true,weekendHoldingAllowed:true,accountId,customerId:owner,policyVersion:'opaque-v7',accountCurrency:'USD',verifiedBy:owner,verifiedAt:iso(activeNow)});
async function activeOpportunities(db:PGlite,symbols=['BTCUSDT']){
 await db.exec("update phase_o_agent_configurations set enabled=true,monthly_budget_units=40000000;update ai_generation_model_prices set valid_until='2031-01-01';");
 await db.query("select save_ai_generation_budget($1,true,5000000,80000000,2000000,40000000,'2030-01-01T00:00:00Z','2030-01-31T00:00:00Z')",[owner]);
 await db.query('select save_ai_opportunity_program($1,1,$2)',[owner,JSON.stringify({mode:'PUBLISH',valid_until:iso(initialNow+86400000),min_interval_seconds:60,timeout_ms:8000,max_output_tokens:512})]);
 const raw=await row<AiOpportunityPolicy>(db,'select * from ai_opportunity_program'),policy={...raw,approved_at:new Date(raw.approved_at!).toISOString(),valid_until:new Date(raw.valid_until!).toISOString()};
 const input=await buildAiOpportunityInput(symbols.map(symbol=>observation(symbol)),policy,initialNow,{requested:symbols.length,failed:[],...opportunityConsumerOptions(symbols)});
 const source=preProfileAiOpportunityEvidenceScope(input);
 const inputHash=await aiOpportunityHash(input),sourceKey=await aiOpportunityHash(source);
 const claimed=(await row(db,'select begin_ai_opportunity_generation($1,$2,$3,$4,$5,$6) result',[inputHash,sourceKey,JSON.stringify(input),canonicalAiValue(input),policy.version,canonicalAiValue(source)])).result;
 const reserved=(await row(db,"select reserve_ai_generation($1,'ai_opportunity_generation','CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6.2-sol','deep',20000,512) result",['ai-opportunity:'+inputHash])).result;
 const response=await opportunityResponse(input,{generationId:reserved.generation_id});
 if(symbols.length>1){const output=response.structured as {plans:Record<string,unknown>[]};output.plans=input.observations.map(o=>({...output.plans[0],observationId:o.id,evidenceIds:[o.id]}));response.text=JSON.stringify(output);}
 await db.query("select settle_ai_generation($1,$2,'SUCCEEDED','gpt-6.2-sol','resp-fixture','req-fixture',100,250,350,0,0,0,500,null)",[reserved.generation_id,reserved.reservation_token]);
 const plans=await opportunityPlansFromResponse(input,response,initialNow),items=plans.map(plan=>{const unsigned=structuredClone(plan);unsigned.provenance.planHash='';return {plan,canonical:canonicalAiValue(unsigned),source_canonical:canonicalAiValue(input.observations.find(o=>o.id===plan.source.observationId))};});
 await db.query('select finish_ai_opportunity_generation($1,$2,$3,$4,$5,null)',[claimed.run.id,claimed.run.claim_token,reserved.generation_id,JSON.stringify(items),JSON.stringify(response)]);
 await db.query("select set_config('fixture.ai.now',$1,false)",[iso(activeNow)]);
 for(const plan of plans){const advanced=advanceAiOpportunity(plan,initialAiOpportunityState(plan),feed(plan,activeNow,[bar(SOURCE_AT+300000)],101),activeNow);
  assert.equal(advanced.state.status,'ACTIVE');
  await db.query('select advance_ai_opportunity($1,$2,1,$3,$4)',[plan.id,plan.provenance.planHash,JSON.stringify(advanced.state),JSON.stringify(advanced.events)]);
 }
 return plans;
}
async function activeOpportunity(db:PGlite){return (await activeOpportunities(db))[0];}
async function executionAccount(db:PGlite,start=true){
 const id=crypto.randomUUID(),native=crypto.randomUUID(),bridge='bridge:'+id;
 await db.query("insert into connected_execution_accounts(id,customer_id,account_id,provider_account_identity,provider,environment,credential_ref,credentials_verified_at,policy_profile_id,policy_version,policy_preset,policy_overrides,account_mode,immutable_identity,enabled,execution_enabled,monitor_enabled,provider_health,last_synchronized_at) values($1::uuid,$2,$3,$3,'MT5_PERSONAL','demo','bound-secret',fixture_ai_now(),'account-policy','opaque-v7','PROP_SAFE','{\"policy_configuration\":{\"preset\":\"PROP_SAFE\",\"riskPerTradePct\":0.2}}','PERSONAL',$1::uuid::text,true,false,true,'healthy',fixture_ai_now())",[id,owner,native]);
 await db.query("insert into mt5_bridge_registry(bridge_id,status,lease_expires_at) values($1,'healthy',fixture_ai_now()+interval '1 hour')",[bridge]);
 await db.query("insert into mt5_accounts(id,user_id,bridge_id,credential_ref,provider_health,last_heartbeat_at,server) values($1,$2,$3,'bound-secret','healthy',fixture_ai_now(),'FixtureBroker-Demo')",[native,owner,bridge]);
 await db.query("insert into mt5_account_snapshots(account_id,owner_id,bridge_id,captured_at,terminal_identity,terminal_authenticated,read_status,positions,orders,history,balance,equity,margin,free_margin,currency,leverage) values($1,$2,$3,fixture_ai_now(),$4,true,'{\"positions\":true,\"orders\":true,\"history\":true}','[]','[]','[]',10000,10000,0,10000,'USD',100)",[native,owner,bridge,JSON.stringify({provider_environment:'DEMO',hedging:true,account_login:'123456',account_server:'FixtureBroker-Demo',account_credit_amount:0,credit_observed_at:iso(activeNow),history_coverage:{from:iso(activeNow-86400000),to:iso(activeNow)}})]);
 await db.query("insert into account_brain_assignments(customer_id,execution_account_id,policy_version,risk_preference) values($1,$2,'opaque-v7',.2)",[owner,id]);
 const entitlement=crypto.randomUUID();await db.query("insert into phase_h_entitlements values($1,$2,'ACTIVE','OWNER_DEMO',fixture_ai_now()+interval '1 day',$3,'FOUNDING_AUTO_EXECUTION',null)",[entitlement,owner,id]);
 await db.query("insert into execution_entitlement_bindings values($1,$2,$3,'ACTIVE')",[owner,id,entitlement]);await db.query('insert into risk_acknowledgements values($1,$2)',[owner,id]);
 const defaults=(await row(db,'select policy_overrides from connected_execution_accounts where id=$1',[id])).policy_overrides.ai_execution;
 assert.equal(defaults.enabled,false);
 const policy={...defaults,version:2,enabled:true,market:'crypto'};
 await assert.rejects(db.query('select admin_set_ai_execution_controls($1,$2,$3,1,$4)',[other,owner,id,JSON.stringify(policy)]),/ADMIN_REQUIRED/);
 await db.query('select admin_set_ai_execution_controls($1,$1,$2,1,$3)',[owner,id,JSON.stringify(policy)]);
 if(start)await db.query("select set_customer_account_runtime($1,$1,$2,'START')",[owner,id]);
 return {id,native,bridge,entitlement,policy};
}

test('actual AI execution authority migration installs over the source/runtime, existing admission, native claims and prop cycles',async()=>{
  const db=await createAiExecutionDatabase();try{
    const result=await db.query<{present:string|null}>("select to_regprocedure('mark_ai_execution_reservations_observed(uuid,uuid,text[],uuid)')::text present");
    assert.ok(result.rows[0].present);
    for(const role of ['anon','authenticated'])assert.equal((await db.query<{allowed:boolean}>("select has_function_privilege($1,'public.ai_certified_entry_current(text,text)','EXECUTE') allowed",[role])).rows[0].allowed,false);
    for(const policy of [DEFAULT_BYBIT_PROP_EVALUATION_POLICY,DEFAULT_BYBIT_PROP_FUNDED_POLICY,DEFAULT_BYBIT_PROP_INSTANT_POLICY])assert.deepEqual((await row(db,'select ai_crypto_prop_base_policy($1,$2) policy',[policy.provider,policy.account_type])).policy,policy);
  }finally{await db.close();}
});

test('reviewed Cell47 and Phase3 baselines preserve account history and existing cycles when confirmation is repeated',async()=>{
 const db=await createAiExecutionDatabase({now:iso(activeNow)});try{
  for(const name of ['CELL47_EVALUATION','CELL47_FUNDED','PHASE3_EVALUATION','PHASE3_INSTANT'] as const){
   const a=await executionAccount(db,false),cell=name.startsWith('CELL47'),mode=name.endsWith('EVALUATION')?'PROP_EVALUATION':name.endsWith('INSTANT')?'PROP_INSTANT':'PROP_FUNDED';
   await db.query("update connected_execution_accounts set provider='MT5_PROP',account_mode=$2 where id=$1",[a.id,mode]);
   const account=await row(db,'select * from connected_execution_accounts where id=$1',[a.id]);
   const raw=cell?buildCell47AccountSelection(account,'CFT_2STEP',mode==='PROP_FUNDED'?'FUNDED':'PHASE_1',10000):phase3PropAccountRules(mode==='PROP_INSTANT'?'FTMO_INSTANT':'FTMO_TWO_STEP',10000,mode==='PROP_INSTANT'?'INSTANT':'CHALLENGE',{automationPermitted:true,eaEntitlementVerified:true});
   const rules={...raw,execution_account_id:a.id,customer_id:owner,policy_version:'opaque-v7',approved_by:owner,approved_at:iso(activeNow),...(cell?{profile_revision:crypto.randomUUID()}:{})};
   const revision=String((rules as any).profile_version??(rules as any).profile_revision),program=cell?'CFT_2STEP':mode==='PROP_INSTANT'?'FTMO_INSTANT':'FTMO_TWO_STEP',phase=mode==='PROP_EVALUATION'?'PHASE_1':mode==='PROP_INSTANT'?'INSTANT':'FUNDED';
   await db.query("update connected_execution_accounts a set policy_overrides=policy_overrides||jsonb_build_object('approved_prop_rules',$2::jsonb,'ai_execution',default_ai_execution_policy(a)||$3::jsonb) where id=$1",[a.id,JSON.stringify(rules),JSON.stringify({version:2,enabled:true,program_terms:cell?fixtureTerms(a.id,revision,phase):null,market:cell?'crypto':'forex'})]);
   const setup={reference:'https://provider.example/statement',reviewed:true,phase,program_id:program,program_version:revision,baseline_credit_amount:0};
   const confirm=(version:number,value=setup)=>row(db,'select admin_confirm_ai_execution_baseline($1,$1,$2,$3,$4) result',[owner,a.id,version,JSON.stringify(value)]);
   const first=(await confirm(2)).result;assert.equal(first.state,'SAVED_PAUSED',name);
   const tracking=await row(db,'select * from account_observed_risk_tracking where execution_account_id=$1',[a.id]);
   assert.equal(Number(tracking.initial_balance),10000,name);
   const confirmation=(await row(db,'select policy_overrides from connected_execution_accounts where id=$1',[a.id])).policy_overrides.provider_phase_confirmation;
   assert.equal(confirmation.phase,phase);assert.equal(confirmation.program_id,program);
   if(mode==='PROP_INSTANT'){const floor=(await row(db,'select maximum_loss_floor from prop_profit_cycles where id=$1',[first.cycle_id])).maximum_loss_floor;assert.notEqual(floor,null);assert.ok(Number.isFinite(Number(floor)));}
   const repeated=(await confirm(3)).result;assert.equal(repeated.cycle_id,first.cycle_id,name);
   const after=await row(db,'select * from account_observed_risk_tracking where execution_account_id=$1',[a.id]);
   assert.equal(Number(after.initial_balance),Number(tracking.initial_balance),name);assert.equal(String(after.inception_at),String(tracking.inception_at),name);assert.equal(Number(after.total_peak_equity),Number(tracking.total_peak_equity),name);
   assert.equal((await row(db,'select policy_overrides from connected_execution_accounts where id=$1',[a.id])).policy_overrides.provider_phase_confirmation.phase_started_at,confirmation.phase_started_at,name);
   if(name==='CELL47_EVALUATION'){
    // Model an existing phase with prior days and a higher observed peak. A
    // reviewed terms revision is not a newly purchased/reset trading phase.
    const inception=iso(activeNow-2*86400000),revised=crypto.randomUUID(),savedPolicy=(await row(db,'select policy_overrides from connected_execution_accounts where id=$1',[a.id])).policy_overrides;
    savedPolicy.approved_prop_rules.profile_revision=revised;savedPolicy.ai_execution.program_terms.profileRevision=revised;savedPolicy.provider_phase_confirmation.phase_started_at=inception;
    await db.query('update connected_execution_accounts set policy_overrides=$2 where id=$1',[a.id,JSON.stringify(savedPolicy)]);
    await db.query('update account_observed_risk_tracking set inception_at=$2,total_peak_equity=10500,daily_peak_equity=10500 where execution_account_id=$1',[a.id,inception]);
    const prior=await row(db,'select * from account_observed_risk_tracking where execution_account_id=$1',[a.id]);
    await db.query("select set_config('fixture.ai.now',$1,false)",[iso(activeNow+20000)]);
    assert.equal((await confirm(4,{...setup,program_version:revised})).result.policy.version,5);
    const retained=await row(db,'select * from account_observed_risk_tracking where execution_account_id=$1',[a.id]);
    for(const field of ['initial_balance','inception_at','total_peak_equity','daily_starting_balance','daily_peak_equity','tracking_day'])assert.equal(String(retained[field]),String(prior[field]),'same-phase terms revision must retain '+field);
    assert.equal(Date.parse((await row(db,'select policy_overrides from connected_execution_accounts where id=$1',[a.id])).policy_overrides.provider_phase_confirmation.phase_started_at),Date.parse(inception));
    await db.query("select set_config('fixture.ai.now',$1,false)",[iso(activeNow)]);
   }
  }
  assert.equal((await row(db,"select count(*)::int n from mt5_commands where operation in('CLOSE_POSITION','CLOSE_ALL','CANCEL_ORDER')")).n,0);
 }finally{await db.close();}
});

test('purchased HYRO configuration uses the Instant brain and reuses its actual native cycle without resetting warnings',async()=>{
 const db=await createAiExecutionDatabase({now:iso(activeNow)});try{
  const a=await executionAccount(db,false);
  await db.query("update connected_execution_accounts set provider='bybit' where id=$1",[a.id]);
  const account=await row(db,'select * from connected_execution_accounts where id=$1',[a.id]);
  const rules=buildCell47AccountSelection(account,HYRO_INSTANT_PRESET,'FUNDED',10000,['C2_DONCHIAN'],owner,false,{actorAuthorized:true});
  const issued=iso(SOURCE_AT-3*86400000),raw={schema:'bybit-signed-account-snapshot/v1',observed_at:iso(activeNow),wallet:{list:[{accountType:'UNIFIED',coin:[{coin:'USDT',walletBalance:'10000',equity:'10000',totalPositionIM:'0',totalOrderIM:'0',borrowAmount:'0',spotBorrow:'0',bonus:'0',locked:'0',usdValue:'10000'}]}]},positions:[],orders:[]};
  await db.query("insert into execution_account_runtime_proof(customer_id,provider,account_id,execution_instance_id,credential_ref,observed_at,account_state,environment,monitor_status) values($1,'bybit',$2,$3,'bound-secret',fixture_ai_now(),$4,'demo','healthy')",[owner,account.account_id,account.execution_instance_id,JSON.stringify({flat_verified:true,positions:[],open_orders:[],bybit_snapshot:raw})]);
  const binding={initial_balance:10000,currency:'USDT',issued_at:issued,contract_reference:'https://hyro.example/actual-purchase',contract_verified:true,automation_permission_reference:'https://hyro.example/account-automation-approval',automation_permission_verified:true};
  await db.query('select configure_hyro_instant_program($1,$2,$3,$4)',[owner,a.id,JSON.stringify(rules),JSON.stringify(binding)]);
  const configured=await row(db,'select * from connected_execution_accounts where id=$1',[a.id]);
  assert.equal(configured.account_mode,'PROP_INSTANT');assert.equal(configured.policy_profile_id,'pol_bybit_prop_instant_v1');
  assert.equal((await row(db,'select brain_family from account_brain_assignments where execution_account_id=$1 and superseded_at is null',[a.id])).brain_family,'PROP_BYBIT_CRYPTO');
  const current=configured.policy_overrides.ai_execution,version=Number(current.version),aiPolicy={...current,version:version+1,enabled:true,objective:'PROP_INSTANT',market:'crypto'};
  await db.query('select admin_set_ai_execution_controls($1,$1,$2,$3,$4)',[owner,a.id,version,JSON.stringify(aiPolicy)]);
  const before=await row(db,'select * from hyro_instant_cycles where execution_account_id=$1 order by cycle_number desc limit 1',[a.id]);
  const setup={reference:'https://hyro.example/actual-purchase',reviewed:true,phase:'INSTANT',program_id:'HYRO_INSTANT',program_version:'2026-12-12',baseline_credit_amount:0};
  const confirm=(v:number,value:any=setup)=>row(db,'select admin_confirm_ai_execution_baseline($1,$1,$2,$3,$4) result',[owner,a.id,v,JSON.stringify(value)]);
  const first=(await confirm(version+1)).result;assert.equal(first.cycle_id,before.id);
  assert.equal((await row(db,'select count(*)::int n from prop_profit_cycles where execution_account_id=$1',[a.id])).n,0);
  await db.query('update hyro_instant_cycles set margin_warning_count=1 where id=$1',[before.id]);
  assert.equal((await confirm(version+2)).result.cycle_id,before.id);
  const repeated=await row(db,'select * from hyro_instant_cycles where id=$1',[before.id]);assert.equal(repeated.margin_warning_count,1);assert.equal(String(repeated.opened_at),String(before.opened_at));assert.equal(repeated.cycle_number,before.cycle_number);
  await db.query("update hyro_instant_cycles set state='PAYOUT_WAIT',objective_locked=true where id=$1",[before.id]);
  await assert.rejects(confirm(version+3,{...setup,new_cycle:true}));
  const waiting=await row(db,'select * from hyro_instant_cycles where id=$1',[before.id]);assert.equal(waiting.state,'PAYOUT_WAIT');assert.equal(waiting.objective_locked,true);assert.equal(waiting.margin_warning_count,1);
 }finally{await db.close();}
});

test('one bounded day-completion entry reserves the provider day across two independently generated opportunities',async()=>{
 const db=await createAiExecutionDatabase({now:iso(initialNow)});try{
  const sources=await activeOpportunities(db,['BTCUSDT','ETHUSDT']),a=await executionAccount(db,false);assert.equal(sources.length,2);
  await db.query("update connected_execution_accounts set provider='MT5_PROP',account_mode='PROP_EVALUATION' where id=$1",[a.id]);
  const account=await row(db,'select * from connected_execution_accounts where id=$1',[a.id]),revision=crypto.randomUUID();
  const rules={...buildCell47AccountSelection(account,'CFT_2STEP','PHASE_1',10000),execution_account_id:a.id,customer_id:owner,policy_version:'opaque-v7',profile_revision:revision,approved_by:owner,approved_at:iso(activeNow)};
  await db.query("update connected_execution_accounts set policy_overrides=policy_overrides||jsonb_build_object('approved_prop_rules',$2::jsonb) where id=$1",[a.id,JSON.stringify(rules)]);
  await db.query('select admin_set_ai_execution_controls($1,$1,$2,2,$3)',[owner,a.id,JSON.stringify({...a.policy,version:3,objective:'PROP_TWO_STEP',day_completion_enabled:true,program_terms:fixtureTerms(a.id,revision,'PHASE_1')})]);
  const baseline=(await row(db,'select admin_confirm_ai_execution_baseline($1,$1,$2,3,$3) result',[owner,a.id,JSON.stringify({reviewed:true,reference:'https://provider.example/statement',phase:'PHASE_1',program_id:'CFT_2STEP',program_version:revision,baseline_credit_amount:0})])).result;
  await db.query("update account_brain_assignments set brain_family='PROP_MT5_STRICT' where execution_account_id=$1 and superseded_at is null",[a.id]);
  await db.query("select set_customer_account_runtime($1,$1,$2,'START')",[owner,a.id]);
  for(const source of sources){
   await db.query('select project_ai_opportunity_for_execution($1,$2)',[source.id,source.provenance.planHash]);
   await db.query("insert into account_policy_evidence(customer_id,execution_account_id,execution_instance_id,credential_ref,provider,symbol,observed_at,account_context,contract_specification,routing_policy,capabilities,pending_orders,source_reference,ai_evidence) select customer_id,id,execution_instance_id,credential_ref,provider,$2,fixture_ai_now(),'{\"equity\":10000,\"balance\":10000,\"free_margin\":10000}','{}','{}','{}',0,'bounded-day-native-fixture',$3 from connected_execution_accounts where id=$1",[a.id,source.symbol,JSON.stringify({objective:{phase:{phase:'PHASE_1',verified:true,sourceReference:'https://provider.example/statement'},ledger:{providerDayAtObservation:'2030-01-01',entryDayIds:[],qualifyingDayIds:[]}}})]);
  }
  const admission=async(index:number)=>{
   const source=sources[index],fresh=(await row(db,'select load_production_account_authorization_input($1,$2,$3) result',[owner,a.id,source.id])).result;
   const decision:any={authorityVersion:'account-policy-authority/v1',decisionId:'bounded-day-'+index,customerId:owner,accountId:a.id,signalId:source.id,immutableAccountIdentity:a.id,policyProfileId:'account-policy',policyVersion:'opaque-v7',brainProvider:'MT5_PROP',brainFamily:'PROP_MT5_STRICT',brainVersion:'1',decision:'REDUCE',reasonCodes:['BOUNDED_DAY_COMPLETION'],authorizedRiskPct:.01,configuration:{preset:'PROP_SAFE'},evaluatedAt:iso(activeNow),
    executionIntent:{intentId:'bounded-day-intent-'+index,approvedQuantity:.1,positionPlan:{expected_risk_amount:.6,required_margin:1,cost_reserve_amount:.02,expected_notional:10.1}},
    aiAdmission:{schema:'ai-execution-admission/v1',opportunityId:source.id,planHash:source.provenance.planHash,sourceVersion:baseline.policy.version,assetEligibility:{eligible:true},objective:{decision:'REDUCE',accountId:a.id,customerId:owner,accountPolicyVersion:'opaque-v7',planHash:source.provenance.planHash,observedAt:iso(activeNow),expiresAt:iso(activeNow+30000),authorizedRiskAmount:1,phase:'PHASE_1',dayCompletion:{phase:'PHASE_1',providerDay:'2030-01-01',maximumRiskAmount:1}},capital:{maximumRiskAmount:1,maximumMarginAmount:500,maximumNotionalAmount:1000}}};
   const plan={schema_version:'execution-plan/v1',status:'PLANNED',evaluation_id:'bounded-day-evaluation-'+index,execution_plan_id:'bounded-day-plan-'+index,routing:{account_id:a.id},strategy_plan:fresh.strategy_plan,ai_management:aiManagementForOpportunity(source),risk_decision:{decision_id:decision.decisionId,account:{id:a.id,customer_id:owner},authorized_envelope:{authorized_risk_percent:.01}},capital_allocation_plan:{allocation:{quantity:.1}}};
   return {decision,commit:(d=decision)=>row(db,'select commit_production_account_authorization($1,$2,$3,$4,$5,$6,$7) result',[owner,a.id,source.id,'bounded-day-key-'+index,fresh.evidence_hash,JSON.stringify(d),JSON.stringify(plan)])};
  };
  const first=await admission(0),wrong=structuredClone(first.decision);wrong.aiAdmission.objective.dayCompletion.providerDay='2030-01-02';await assert.rejects(first.commit(wrong),/AI_BOUNDED_DAY_COMPLETION_EVIDENCE_REQUIRED/);
  assert.equal((await first.commit()).result.decision,'REDUCE');
  const second=await admission(1);await assert.rejects(second.commit(),/AI_PROVIDER_DAY_ENTRY_ALREADY_RESERVED/);
  assert.equal((await row(db,'select count(*)::int n from ai_execution_reservations')).n,1);
 }finally{await db.close();}
});

test('native Personal baseline is explicit and scoped; objective target latches only new entries until an audited flat-cycle review',async()=>{
 const db=await createAiExecutionDatabase({now:iso(initialNow)});try{
  const source=await activeOpportunity(db),a=await executionAccount(db,false);
  const setup={reference:'https://broker.example/statements/native-fixture',reviewed:true,baseline_credit_amount:0,personal_capital:{approvedPrincipalAmount:1000,riskPerTradePct:.2,profitReinvestmentFraction:.5,maximumTradingCapitalAmount:2000,hardPerTradeRiskAmount:5,hardPortfolioRiskAmount:15,hardDailyLossAmount:20,maximumMarginUtilizationPct:20,minimumFreeMarginReservePct:80,maximumCryptoLeverage:2,maximumGrossExposureMultiple:2,maximumConcurrentPositions:1}};
  const confirm=(expected=2,value=setup,actor=owner)=>row(db,'select admin_confirm_ai_execution_baseline($1,$2,$3,$4,$5) result',[actor,owner,a.id,expected,JSON.stringify(value)]);
  await assert.rejects(confirm(2,setup,other),/ADMIN_REQUIRED/);
  await assert.rejects(confirm(2,{...setup,reviewed:false}),/REVIEWED_PROVIDER_BASELINE_REFERENCE_REQUIRED/);
  await assert.rejects(confirm(2,{...setup,personal_capital:{...setup.personal_capital,approvedPrincipalAmount:10001}}),/PERSONAL_CAPITAL_BASELINE_LIMIT/);
  const saved=(await confirm()).result;assert.equal(saved.state,'SAVED_PAUSED');assert.equal(saved.policy.version,3);assert.equal(saved.policy.personal_capital.baselineCashBalanceAmount,10000);assert.equal(saved.policy.personal_capital.scope.accountPolicyVersion,'opaque-v7');
  const baseline=saved.policy.personal_capital.baselineId;
  await assert.rejects(confirm(),/AI_ACCOUNT_POLICY_VERSION_CONFLICT/);
  await db.query("select set_customer_account_runtime($1,$1,$2,'START')",[owner,a.id]);
  await db.query('select project_ai_opportunity_for_execution($1,$2)',[source.id,source.provenance.planHash]);
  const review={accountId:a.id,customerId:owner,signalId:source.id,aiSourceVersion:3,accountPolicyVersion:'opaque-v7',decision:'PAUSE',phase:'PERSONAL',reasonCodes:['HARVEST_TARGET_REACHED_STOP_NEW_ENTRIES']};
  await db.query('insert into ai_account_objective_reviews(customer_id,execution_account_id,signal_id,source_version,review,observed_at) values($1,$2,$3,3,$4,fixture_ai_now())',[owner,a.id,source.id,JSON.stringify(review)]);
  const paused=await row(db,'select runtime_control,execution_enabled,policy_overrides from connected_execution_accounts where id=$1',[a.id]);
  assert.equal(paused.runtime_control,'PAUSE_NEW_ENTRIES');assert.equal(paused.execution_enabled,true);assert.ok(paused.policy_overrides.ai_objective_stop);
  assert.equal(paused.policy_overrides.ai_execution.personal_capital.baselineId,baseline);
  await assert.rejects(db.query("select set_customer_account_runtime($1,$1,$2,'START')",[owner,a.id]),/AI_OBJECTIVE_STOP_REVIEW_REQUIRED/);
  await assert.rejects(confirm(3),/AI_OBJECTIVE_NEW_PHASE_OR_CYCLE_REVIEW_REQUIRED/);
  const next=(await confirm(3,{...setup,new_cycle:true} as typeof setup)).result;
  assert.equal(next.policy.version,4);assert.notEqual(next.policy.personal_capital.baselineId,baseline);
  assert.equal((await row(db,"select policy_overrides ? 'ai_objective_stop' stopped from connected_execution_accounts where id=$1",[a.id])).stopped,false);
  assert.equal((await row(db,"select count(*)::int n from mt5_commands where operation in('CLOSE_POSITION','CLOSE_ALL','CANCEL_ORDER')")).n,0);
 }finally{await db.close();}
});

test('actual paid source receipt reaches private AI admission, capital reservation and exact MT5 claim; revoked entry leaves management claimable',async()=>{
 const db=await createAiExecutionDatabase({now:iso(initialNow)});try{
  const source=await activeOpportunity(db),a=await executionAccount(db);
  assert.equal((await row(db,'select project_ai_opportunity_for_execution($1,$2) n',[source.id,source.provenance.planHash])).n,1);
  assert.equal((await row(db,'select count(*)::int n from signals')).n,0);
  assert.equal((await row(db,'select count(*)::int n from strategy_release_candidates')).n,0);
  assert.equal((await row(db,'select count(*)::int n from backtest_runs')).n,0);
  const proof=(await row(db,"insert into account_policy_evidence(customer_id,execution_account_id,execution_instance_id,credential_ref,provider,symbol,observed_at,account_context,contract_specification,routing_policy,capabilities,pending_orders,source_reference,ai_evidence) select customer_id,id,execution_instance_id,credential_ref,provider,'BTCUSDT',fixture_ai_now(),'{\"equity\":10000,\"balance\":10000,\"free_margin\":10000}','{}','{}','{}',0,'native-fixture','{}' from connected_execution_accounts where id=$1 returning id",[a.id])).id;
  const load=async()=> (await row(db,'select load_production_account_authorization_input($1,$2,$3) result',[owner,a.id,source.id])).result;
  const fresh=await load();assert.equal(fresh.admission,'AI_ORIGIN');assert.equal(fresh.ai_entry_current,true);assert.equal(fresh.product,'CRYPTO_PERSONAL');assert.equal(fresh.measured_release,null);assert.equal(fresh.qualified_set,null);assert.equal(fresh.provider_evidence_id,proof);
  const management=aiManagementForOpportunity(source);
  const decision:any={authorityVersion:'account-policy-authority/v1',decisionId:'ai-decision',customerId:owner,accountId:a.id,signalId:source.id,immutableAccountIdentity:a.id,policyProfileId:'account-policy',policyVersion:'opaque-v7',brainProvider:'MT5_PERSONAL',brainFamily:'PERSONAL',brainVersion:'1',decision:'ALLOW',reasonCodes:['AI_SOURCE_CONFIRMED_OBJECTIVE_FEASIBLE'],authorizedRiskPct:.2,
    executionIntent:{intentId:'ai-intent',approvedQuantity:1,positionPlan:{expected_risk_amount:6,required_margin:10,cost_reserve_amount:.2,expected_notional:101}},configuration:{preset:'PROP_SAFE'},evaluatedAt:iso(activeNow),
    aiAdmission:{schema:'ai-execution-admission/v1',opportunityId:source.id,planHash:source.provenance.planHash,sourceVersion:2,assetEligibility:{eligible:true},objective:{decision:'TAKE',accountId:a.id,customerId:owner,accountPolicyVersion:'opaque-v7',planHash:source.provenance.planHash,observedAt:iso(activeNow),expiresAt:iso(activeNow+30000),authorizedRiskAmount:20},capital:{maximumRiskAmount:20,maximumMarginAmount:500,maximumNotionalAmount:1000}}};
  const orders=[{role:'ENTRY_TP1',client_order_id:'ai-child-1',quantity:.5,stop_loss:95,take_profit:105,provider_payload:{symbol:'BTCUSD.r',side:'buy',action:'market',type_filling:1}},{role:'ENTRY_TP2',client_order_id:'ai-child-2',quantity:.5,stop_loss:95,take_profit:110,provider_payload:{symbol:'BTCUSD.r',side:'buy',action:'market',type_filling:1}}];
  const plan:any={schema_version:'execution-plan/v1',status:'PLANNED',evaluation_id:'ai-evaluation',execution_plan_id:'ai-execution-plan',provider:'MT5_PERSONAL',routing:{account_id:a.id,provider_symbol:'BTCUSD.r',environment:'DEMO'},strategy_plan:fresh.strategy_plan,ai_management:management,orders,
    risk_decision:{decision_id:decision.decisionId,account:{id:a.id,customer_id:owner},authorized_envelope:{authorized_risk_percent:.2}},capital_allocation_plan:{allocation:{quantity:1}}};
  const projection=await row(db,"select strategy_plan=$2::jsonb as equal, strategy_plan#>>'{entry_plan,maximum_slippage,value}' as sql_slippage, $2::jsonb#>>'{entry_plan,maximum_slippage,value}' as client_slippage from ai_execution_signals where id=$1",[source.id,JSON.stringify(plan.strategy_plan)]);
  assert.equal(projection.equal,true,JSON.stringify(projection));
  const commit=(hash=fresh.evidence_hash,d=decision,p=plan)=>row(db,'select commit_production_account_authorization($1,$2,$3,$4,$5,$6,$7) result',[owner,a.id,source.id,'ai-key',hash,JSON.stringify(d),JSON.stringify(p)]);
  await assert.rejects(commit('stale-evidence'),/ACCOUNT_EVIDENCE_CHANGED/);
  const excessive=structuredClone(decision);excessive.executionIntent.positionPlan.expected_risk_amount=21;await assert.rejects(commit(fresh.evidence_hash,excessive),/AI_ACCOUNT_OBJECTIVE_OR_CAPITAL_CHANGED/);
  const changedSource=structuredClone(plan);changedSource.strategy_plan.risk_proposal.initial_stop=94;await assert.rejects(commit(fresh.evidence_hash,decision,changedSource),/AI_ACCOUNT_OBJECTIVE_OR_CAPITAL_CHANGED/);
  assert.equal((await commit()).result.decision,'ALLOW');assert.equal((await commit()).result.idempotent,true);
  assert.deepEqual((await row(db,'select state,risk_amount::float8 risk,margin_amount::float8 margin,notional_amount::float8 notional from ai_execution_reservations')).state,'RESERVED');
  assert.equal((await row(db,'select margin_amount::float8 margin from ai_execution_reservations')).margin,10.2);
  await db.query("update account_signal_authorization_jobs set state='RECORDED',decision_id=$2 where signal_id=$1",[source.id,decision.decisionId]);
  assert.equal((await db.query('select * from claim_account_dispatch(10)')).rows.length,1);
  await db.query('select assert_confirmed_account_entry($1,$2,$3)',[owner,a.id,source.id]);
  await assert.rejects(db.query('select assert_confirmed_account_entry($1,$2,$3)',[other,a.id,source.id]),/CURRENT_AI_ENTRY_REQUIRED/);
  const claimKey='native-command-claim',claim=()=>row(db,'select claim_certified_execution($1,$2,$3) result',[plan.execution_plan_id,a.id,JSON.stringify([{key:claimKey,owner:'fixture-worker',now:iso(activeNow),lease_expires_at:iso(activeNow+30000)}])]);
  assert.equal((await claim()).result[claimKey].outcome,'ACQUIRED');assert.equal((await claim()).result[claimKey].outcome,'CONFLICT');
  await db.query("update certified_runtime_claims set state='completed',completed_at=fixture_ai_now() where idempotency_key=$1",[claimKey]);
  const payload={phase_d_decision_id:decision.decisionId,certified:true,deterministic_identity:claimKey,execution_plan_id:plan.execution_plan_id,execution_account_id:a.id,signal_id:source.id,policy_version:'opaque-v7',symbol:'BTCUSD.r',side:'BUY',quantity:1,stop_loss:95,take_profit_1:105,take_profit_2:110,maximum_holding_seconds:management.maxHoldingSeconds,ai_management:management,ai_market:'crypto',native_child_orders:orders.map(o=>({client_order_id:o.client_order_id,role:o.role,quantity:o.quantity,symbol:o.provider_payload.symbol,side:o.provider_payload.side,action:o.provider_payload.action,sl:o.stop_loss,tp:o.take_profit,fill_policy:o.provider_payload.type_filling}))};
  const command=crypto.randomUUID();await db.query("insert into mt5_commands(id,account_id,bridge_id,operation,payload,idempotency_key,status,expires_at) values($1,$2,$3,'OPEN_POSITION',$4,$5,'received',fixture_ai_now()+interval '1 minute')",[command,a.native,a.bridge,JSON.stringify(payload),claimKey]);
  assert.equal((await row(db,'select ai_mt5_command_current($1,$2,$3) allowed',[JSON.stringify({payload}),owner,a.native])).allowed,true);
  const wrong=structuredClone(payload);wrong.native_child_orders[0].sl=94;assert.equal((await row(db,'select ai_mt5_command_current($1,$2,$3) allowed',[JSON.stringify({payload:wrong}),owner,a.native])).allowed,false);
  assert.equal((await db.query<{id:string}>('select * from claim_mt5_command($1,$2,$3,$4)',[a.native,owner,a.bridge,'fixture-worker'])).rows[0]?.id,command);
  await db.query("update account_signal_authorization_jobs set dispatch_state='SENT' where decision_id=$1",[decision.decisionId]);
  await db.query('select reconcile_ai_execution_reservations($1,$2)',[owner,a.id]);
  const observe=(ids:string[],actor=owner,id=proof)=>db.query('select mark_ai_execution_reservations_observed($1,$2,$3,$4)',[actor,a.id,ids,id]);
  await assert.rejects(observe([decision.decisionId],other),/ACCOUNT_OWNERSHIP_REQUIRED/);
  await assert.rejects(observe(['other-account-decision']),/AI_RESERVATION_SCOPE_MISMATCH/);
  await observe([decision.decisionId]);assert.equal((await row(db,'select state from ai_execution_reservations')).state,'OBSERVED');
  assert.equal((await load()).ai_reservations[0].state,'OBSERVED');
  await db.query("select set_config('fixture.ai.now',$1,false)",[iso(activeNow+1000)]);
  await db.query("insert into account_policy_evidence(customer_id,execution_account_id,execution_instance_id,credential_ref,provider,symbol,observed_at,account_context,contract_specification,routing_policy,capabilities,pending_orders,source_reference) select customer_id,execution_account_id,execution_instance_id,credential_ref,provider,symbol,fixture_ai_now(),account_context,contract_specification,routing_policy,capabilities,pending_orders,'new-native-fixture' from account_policy_evidence where id=$1",[proof]);
  assert.equal((await load()).ai_reservations[0].state,'SUBMITTED','a newer account proof cannot reuse an observation from the old snapshot');
  await observe([]);assert.equal((await row(db,'select state from ai_execution_reservations')).state,'SUBMITTED');
  const staleProof=(await row(db,"insert into account_policy_evidence(customer_id,execution_account_id,execution_instance_id,credential_ref,provider,symbol,observed_at,account_context,contract_specification,routing_policy,capabilities,pending_orders,source_reference) select customer_id,execution_account_id,execution_instance_id,credential_ref,provider,symbol,observed_at-interval '31 seconds',account_context,contract_specification,routing_policy,capabilities,pending_orders,'stale-native-fixture' from account_policy_evidence where id=$1 returning id",[proof])).id;
  await assert.rejects(observe([decision.decisionId],owner,staleProof),/AI_RESERVATION_CURRENT_PROVIDER_EVIDENCE_REQUIRED/);
  await db.query('select save_ai_opportunity_program($1,2,$2)',[owner,JSON.stringify({mode:'PUBLISH',valid_until:iso(initialNow+86400000),min_interval_seconds:60,timeout_ms:8000,max_output_tokens:512})]);
  assert.equal((await row(db,'select ai_account_entry_current($1,$2) allowed',[a.id,source.id])).allowed,false,'changing the approved source revision stops new admissions from old plans');
  await assert.rejects(db.query('select assert_confirmed_account_entry($1,$2,$3)',[owner,a.id,source.id]),/CURRENT_AI_ENTRY_REQUIRED/);
  await assert.rejects(db.query('select claim_certified_execution($1,$2,$3)',[plan.execution_plan_id,a.id,JSON.stringify([{key:'new-after-source-revision',owner:'fixture-worker',now:iso(activeNow+1000),lease_expires_at:iso(activeNow+30000)}])]),/AI_CERTIFIED_ENTRY_NO_LONGER_ADMISSIBLE/);
  const sourceRevisionSync=crypto.randomUUID();await db.query("insert into mt5_commands(id,account_id,bridge_id,operation,payload,idempotency_key,status,expires_at) values($1,$2,$3,'SYNC_ACCOUNT','{}','source-revision-management','received',fixture_ai_now()+interval '1 minute')",[sourceRevisionSync,a.native,a.bridge]);
  assert.equal((await db.query<{id:string}>('select * from claim_mt5_command($1,$2,$3,$4)',[a.native,owner,a.bridge,'fixture-worker'])).rows[0]?.id,sourceRevisionSync);
  assert.equal((await row(db,'select status from ai_opportunity_plans where id=$1',[source.id])).status,'ACTIVE','the persisted active plan remains available for its original position management');
  await db.query('select admin_set_ai_execution_controls($1,$1,$2,2,$3)',[owner,a.id,JSON.stringify({...a.policy,version:3,enabled:false})]);
  assert.equal((await row(db,'select ai_certified_entry_current($1,$2) allowed',[plan.execution_plan_id,a.id])).allowed,false);
  assert.equal((await claim()).result[claimKey].outcome,'COMPLETED_NOOP');
  await assert.rejects(db.query('select claim_certified_execution($1,$2,$3)',[plan.execution_plan_id,a.id,JSON.stringify([{key:'new-after-pause',owner:'fixture-worker',now:iso(activeNow),lease_expires_at:iso(activeNow+30000)}])]),/AI_CERTIFIED_ENTRY_NO_LONGER_ADMISSIBLE/);
  const sync=crypto.randomUUID();await db.query("insert into mt5_commands(id,account_id,bridge_id,operation,payload,idempotency_key,status,expires_at) values($1,$2,$3,'SYNC_ACCOUNT','{}','management-still-running','received',fixture_ai_now()+interval '1 minute')",[sync,a.native,a.bridge]);
  assert.equal((await db.query<{id:string}>('select * from claim_mt5_command($1,$2,$3,$4)',[a.native,owner,a.bridge,'fixture-worker'])).rows[0]?.id,sync);
 }finally{await db.close();}
});
