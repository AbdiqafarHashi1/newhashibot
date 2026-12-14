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

import {readFile} from 'node:fs/promises';
import {authorizationFixture} from '../aiPolicy/authorization.fixtures.ts';
import {assessAiExecutionCapacity,resolveAiCapacityPolicy} from '../../supabase/functions/_shared/ai-execution-capacity.ts';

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

async function fixture(provider: 'MT5_PERSONAL'|'BINANCE'|'BYBIT'='MT5_PERSONAL',maximum=2) {
 const db=await createAiExecutionDatabase({now:iso(initialNow)});
 try {
  await db.exec((await readFile('supabase/migrations/20261213150000_execution_capacity_guards.sql','utf8')).replace(/\b(?:clock_timestamp|now)\(\)/g,'fixture_ai_now()'));
  const plans=await activeOpportunities(db,['BTCUSDT','ETHUSDT','SOLUSDT']),a=await executionAccount(db);
  const f=await authorizationFixture(provider,'crypto');
  const replacements:Record<string,string>={[f.evidence.account.id]:a.id,[f.evidence.account.customer_id]:owner,[f.evidence.account.policy_version]:'opaque-v7','2026-12-14T12:00:15.000Z':iso(activeNow),'2026-12-14T12:00:20.000Z':iso(activeNow)};
  const replace=(v:any):any=>typeof v==='string'?(replacements[v]??v):Array.isArray(v)?v.map(replace):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,value])=>[k,replace(value)])):v;
  const x=replace(f.evidence);x.policy.policy_id='account-policy';
  x.account.policy_overrides.policy_configuration={preset:'BALANCED',riskPerTradePct:.2,maxConcurrentPositions:maximum};
  x.account.policy_overrides.base_policy=x.policy;x.context.environment=provider==='BINANCE'?'TESTNET':'DEMO';
  await db.query("update connected_execution_accounts set provider=$2,environment=$3,policy_preset='BALANCED',policy_overrides=$4,provider_health='healthy',runtime_control='START',execution_enabled=true where id=$1",[a.id,provider.startsWith('MT5')?provider:provider.toLowerCase(),provider==='BINANCE'?'testnet':'demo',JSON.stringify(x.account.policy_overrides)]);
  for(const plan of plans) {
   await db.query('select project_ai_opportunity_for_execution($1,$2)',[plan.id,plan.provenance.planHash]);
   const nativeSymbol=provider.startsWith('MT5')?plan.symbol.replace('USDT','USD')+'.r':plan.symbol;
   const cap={...x.capabilities,provider_symbol:nativeSymbol};
   await db.query("insert into account_policy_evidence(customer_id,execution_account_id,execution_instance_id,credential_ref,provider,symbol,observed_at,account_context,contract_specification,routing_policy,capabilities,pending_orders,source_reference,ai_evidence) select customer_id,id,execution_instance_id,credential_ref,upper(provider),$2,fixture_ai_now(),$3,$4,$5,$6,0,'native-capacity-fixture',$7 from connected_execution_accounts where id=$1",[a.id,plan.symbol,JSON.stringify(x.context),JSON.stringify({...x.contract,symbol:plan.symbol,broker_symbol:nativeSymbol}),JSON.stringify(x.routing_policy),JSON.stringify(cap),JSON.stringify(x.ai_evidence)]);
  }
  const load=async(plan=plans[0])=>(await row(db,'select load_production_account_authorization_input($1,$2,$3) result',[owner,a.id,plan.id])).result;
  async function proposal(index:number) {
   const source=plans[index],fresh=await load(source),management=aiManagementForOpportunity(source);
   const capacity=assessAiExecutionCapacity({accountId:a.id,customerId:owner,provider,providerEvidenceId:fresh.provider_evidence_id,symbol:source.symbol,providerSymbol:fresh.capabilities.provider_symbol,management,context:fresh.context,policy:resolveAiCapacityPolicy(fresh.policy,{preset:fresh.account.policy_preset,...fresh.account.policy_overrides.policy_configuration}),reservations:fresh.ai_reservations,personalMaximumPositions:Math.min(4,maximum)});
   const decision:any={authorityVersion:'account-policy-authority/v1',decisionId:'capacity-decision-'+index,customerId:owner,accountId:a.id,signalId:source.id,immutableAccountIdentity:a.id,policyProfileId:'account-policy',policyVersion:'opaque-v7',brainProvider:provider,brainFamily:'PERSONAL',brainVersion:'1',decision:'ALLOW',reasonCodes:['AI_SOURCE_CONFIRMED_OBJECTIVE_FEASIBLE'],authorizedRiskPct:.2,
    executionIntent:{intentId:'capacity-intent-'+index,approvedQuantity:1,positionPlan:{expected_risk_amount:6,required_margin:10,cost_reserve_amount:.2,expected_notional:101}},configuration:{preset:'BALANCED'},evaluatedAt:iso(activeNow),
    aiAdmission:{schema:'ai-execution-admission/v1',opportunityId:source.id,planHash:source.provenance.planHash,sourceVersion:2,assetEligibility:{eligible:true},capacity,objective:{decision:'TAKE',accountId:a.id,customerId:owner,accountPolicyVersion:'opaque-v7',planHash:source.provenance.planHash,observedAt:iso(activeNow),expiresAt:iso(activeNow+30000),authorizedRiskAmount:20},capital:{maximumRiskAmount:20,maximumMarginAmount:500,maximumNotionalAmount:1000}}};
   const orders=provider.startsWith('MT5')?[{role:'ENTRY_TP1',client_order_id:'child-'+index+'-1',quantity:.5},{role:'ENTRY_TP2',client_order_id:'child-'+index+'-2',quantity:.5}]:[{role:'ENTRY',client_order_id:'entry-'+index,quantity:1}];
   const plan:any={schema_version:'execution-plan/v1',status:'PLANNED',evaluation_id:'capacity-evaluation-'+index,execution_plan_id:'capacity-plan-'+index,provider,routing:{account_id:a.id,canonical_symbol:source.symbol,provider_symbol:fresh.capabilities.provider_symbol,environment:fresh.context.environment},strategy_plan:fresh.strategy_plan,ai_management:management,orders,
    risk_decision:{decision_id:decision.decisionId,account:{id:a.id,customer_id:owner},authorized_envelope:{authorized_risk_percent:.2}},capital_allocation_plan:{allocation:{quantity:1}}};
   return {source,fresh,decision,plan,commit:(hash=fresh.evidence_hash,d=decision,p=plan)=>row(db,'select commit_production_account_authorization($1,$2,$3,$4,$5,$6,$7) result',[owner,a.id,source.id,'capacity-key-'+index,hash,JSON.stringify(d),JSON.stringify(p)])};
  }
  return {db,a,plans,load,proposal};
 } catch(e) {await db.close();throw e;}
}

test('capacity migration binds actual whole-plan children and independently rejects forged capacity/child receipts',async()=>{
 const f=await fixture();try {
  const p=await f.proposal(0),bad=structuredClone(p.decision);bad.aiAdmission.capacity.maximumPositions=99;
  await assert.rejects(p.commit(undefined,bad),/AI_ACCOUNT_CAPACITY_CHANGED/);
  const child=structuredClone(p.plan);child.orders.pop();await assert.rejects(p.commit(undefined,p.decision,child),/AI_WHOLE_PLAN_POSITION_CAPACITY_REQUIRED/);
  const forgedKind=structuredClone(child),forgedReceipt=structuredClone(p.decision);forgedKind.ai_management.kind='FULL_TARGET';forgedReceipt.aiAdmission.capacity.physicalPositionsRequired=1;
  await assert.rejects(p.commit(undefined,forgedReceipt,forgedKind),/AI_WHOLE_PLAN_POSITION_CAPACITY_REQUIRED/);
  assert.equal((await p.commit()).result.decision,'ALLOW');
  const r=await row(f.db,'select position_slots,canonical_symbol,provider_symbol,management_kind from ai_execution_reservations');
  assert.deepEqual(r,{position_slots:2,canonical_symbol:'BTCUSDT',provider_symbol:'BTCUSD.r',management_kind:'TP1_THEN_RUNNER'});
  await f.db.query("update connected_execution_accounts set account_id=id::text,policy_overrides=policy_overrides||jsonb_build_object('mt5_account_id',provider_account_identity) where id=$1",[f.a.id]);
  const native=(await row(f.db,'select assert_ai_reserved_entry_capacity($1,$2) result',[f.a.id,p.plan.execution_plan_id])).result;
  assert.notEqual(f.a.native,f.a.id);assert.equal(native.nativeAccountId,f.a.native);assert.equal(native.accountId,f.a.id);
  assert.equal((await row(f.db,'select ai_certified_entry_current($1,$2) allowed',[p.plan.execution_plan_id,f.a.id])).allowed,true);
  await assert.rejects(f.db.query("update ai_execution_reservations set position_slots=1"),/AI_RESERVATION_CAPACITY_IMMUTABLE/);
  for(const role of ['anon','authenticated'])assert.equal((await row(f.db,"select has_function_privilege($1,'public.assert_ai_reserved_entry_capacity(uuid,text)','EXECUTE') allowed",[role])).allowed,false);
  await assert.rejects(f.db.query("update connected_execution_accounts set policy_overrides=jsonb_set(policy_overrides,'{policy_configuration,maxConcurrentPositions}','1.5') where id=$1",[f.a.id]),/POLICY_BOUND_VIOLATION/);
 }finally{await f.db.close();}
});

test('two concurrent stale admissions cannot both reserve the last MT5 split; reload cannot inflate its cap',async()=>{
 const f=await fixture();try {
  const first=await f.proposal(0),second=await f.proposal(1);
  const results=await Promise.allSettled([first.commit(),second.commit()]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.match(String((results.find(r=>r.status==='rejected') as PromiseRejectedResult).reason),/ACCOUNT_EVIDENCE_CHANGED/);
  assert.equal((await row(f.db,'select sum(position_slots)::int n from ai_execution_reservations')).n,2);
  const loser=results[0].status==='rejected'?0:1,reloaded=await f.proposal(loser);
  await assert.rejects(reloaded.commit(),/AI_PHYSICAL_POSITION_CAPACITY_REACHED/);
  assert.equal((await row(f.db,'select count(*)::int n from certified_runtime_artifacts')).n,1);
 }finally{await f.db.close();}
});

test('exchange one-way reservations allow two distinct setups, then hold the third and recheck actual account policy before send',async()=>{
 for(const provider of ['BINANCE','BYBIT'] as const) {
  const f=await fixture(provider);try {
   const first=await f.proposal(0);await first.commit();
   const second=await f.proposal(1);await second.commit();
   assert.equal((await row(f.db,'select sum(position_slots)::int n from ai_execution_reservations')).n,2);
   await assert.rejects((await f.proposal(2)).commit(),/AI_PHYSICAL_POSITION_CAPACITY_REACHED/);
   const receipt=(await row(f.db,'select assert_ai_reserved_entry_capacity($1,$2) result',[f.a.id,first.plan.execution_plan_id])).result;
   assert.equal(receipt.reservedPhysicalPositions,1);assert.equal(receipt.physicalPositionsRequired,1);
   await f.db.query("update connected_execution_accounts set policy_overrides=jsonb_set(policy_overrides,'{policy_configuration,maxConcurrentPositions}','1') where id=$1",[f.a.id]);
   await assert.rejects(f.db.query('select assert_ai_reserved_entry_capacity($1,$2)',[f.a.id,first.plan.execution_plan_id]),/AI_PHYSICAL_POSITION_CAPACITY_REACHED/);
  }finally{await f.db.close();}
 }
});

test('SQL per-symbol and shared currency exposure include pending reservations and exact observed proof avoids double count',async()=>{
 const f=await fixture('BYBIT',4);try {
  const first=await f.proposal(0);await first.commit();
  const second=await f.proposal(1);
  await f.db.query("update connected_execution_accounts set policy_overrides=jsonb_set(policy_overrides,'{policy_configuration,maxCorrelatedRiskPct}','0.1') where id=$1",[f.a.id]);
  const changed=await f.proposal(1);
  await assert.rejects(changed.commit(),/CORRELATED_RISK_CAPACITY_EXCEEDED/);
  await f.db.query("update connected_execution_accounts set policy_overrides=jsonb_set(policy_overrides,'{policy_configuration,maxCorrelatedRiskPct}','3') where id=$1",[f.a.id]);
  const fresh=await f.load(first.source);
  const current=(await row(f.db,"select ai_execution_capacity_state($1,'TP1_THEN_RUNNER') result",[JSON.stringify(fresh)])).result;
  assert.equal(current.sameSymbolOccupied,1);assert.equal(current.correlatedOpenRiskAmount,6);
  await f.db.query("update ai_execution_reservations set state='OBSERVED',observed_evidence_id=$1 where decision_id=$2",[fresh.provider_evidence_id,first.decision.decisionId]);
  const observed=(await row(f.db,"select ai_execution_capacity_state($1,'TP1_THEN_RUNNER') result",[JSON.stringify(fresh)])).result;
  assert.equal(observed.reservedPhysicalPositions,0);
  const other=await f.load(second.source),stale=(await row(f.db,"select ai_execution_capacity_state($1,'TP1_THEN_RUNNER') result",[JSON.stringify(other)])).result;
  assert.equal(stale.reservedPhysicalPositions,1);
 }finally{await f.db.close();}
});

