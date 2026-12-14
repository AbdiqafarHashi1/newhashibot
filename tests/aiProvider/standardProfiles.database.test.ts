import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AI_CONSUMER_PROFILES,AI_CONSUMER_PROFILE_REVISION,AI_DEFAULT_CONSUMER_CATALOG,AI_PROFILE_ENTRY_QUALITY,aiConsumerProfilePlanReasons,aiConsumerProfileForAccount} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
import {AI_OPPORTUNITY_DECISION_POLICY,aiOpportunityEvidenceScope} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {aiOpportunityHash,canonicalAiValue} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {initialAiOpportunityState,advanceAiOpportunity} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {SOURCE_AT,iso,opportunity,observation,bar,feed} from '../aiPolicy/aiOpportunity.fixtures.ts';
import {createStandardProfileDatabase,installStandardProfiles,setupProfileSource,configuredProfileAccount,prepareProfileInput,completeProfileSource,profileRow as row,initialProfileNow} from './standardProfiles.database.fixtures.ts';
import {owner} from './authority.database.fixtures.ts';
import {scannerReviewInput,scannerReviewBatchKey,validateScannerAiOutput,type ScannerAiPolicy} from '../../supabase/functions/_shared/scanner-ai-review.ts';
import {vipCandidate} from '../../supabase/functions/_shared/vip-engine/unified-arbitration.ts';

test('SQL profile catalog, new-entry suitability and mode mapping agree with canonical TypeScript; no customer write API exists',async()=>{
 const db=await createStandardProfileDatabase();try{
  assert.deepEqual((await row(db,'select ai_consumer_profile_catalog() value')).value,AI_CONSUMER_PROFILES);
  const saved=await row(db,'select revision,entry_quality,decision_policy from ai_standard_consumer_catalog');
  assert.equal(saved.revision,AI_CONSUMER_PROFILE_REVISION);assert.deepEqual(saved.entry_quality,AI_PROFILE_ENTRY_QUALITY);assert.deepEqual(saved.decision_policy,AI_OPPORTUNITY_DECISION_POLICY);
  for(const market of ['crypto','forex'] as const)for(const mode of ['PERSONAL','PROP_EVALUATION','PROP_FUNDED','PROP_INSTANT','UNKNOWN']){
   assert.equal((await row(db,'select hashibot_private.ai_account_standard_profile_id($1,$2) id',[mode,market])).id,aiConsumerProfileForAccount(mode,market,AI_DEFAULT_CONSUMER_CATALOG)?.id??null);
  }
  for(const profile of AI_CONSUMER_PROFILES){
   const plan=await opportunity({market:profile.market,track:'INTRADAY',timeframe:'15m',maxHoldBars:profile.maximumHoldingSeconds.INTRADAY!/900,entry:{kind:'NEXT_OBSERVED_OPEN',maxChaseR:.25},consumerProfile:{schema:'ai-consumer-profile-binding/v1',revision:1,profileIds:[profile.id]}});
   for(const patch of [{},{maxHoldBars:plan.maxHoldBars+1},{track:'SCALP',timeframe:'5m',maxHoldBars:6},{timeframe:'5m'},{entry:{kind:'NEXT_OBSERVED_OPEN',maxChaseR:.5}},{management:{kind:'TP1_THEN_RUNNER',tp1Fraction:.25,breakEvenAfterTp1:true}},{tp2:108},{consumerProfile:{...plan.consumerProfile,revision:2}}]){
    const changed={...plan,...patch};const expected=aiConsumerProfilePlanReasons(changed,profile.id,AI_DEFAULT_CONSUMER_CATALOG).length===0;
    assert.equal((await row(db,'select hashibot_private.ai_standard_profile_plan_matches($1,$2) allowed',[JSON.stringify(changed),profile.id])).allowed,expected,profile.id+JSON.stringify(patch));
   }
  }
  for(const role of ['anon','authenticated'])for(const signature of ['public.ai_consumer_profile_catalog()','public.ai_consumer_profile_demand(boolean)','public.ai_unreviewed_opportunity_observations(jsonb)']){
   assert.equal((await row(db,'select has_function_privilege($1,$2,\'EXECUTE\') allowed',[role,signature])).allowed,false);
  }
  for(const signature of ['public.begin_ai_opportunity_generation_before_profiles(text,text,jsonb,text,integer,text)','public.ai_account_entry_current_before_profiles(uuid,uuid)','public.ai_hybrid_strategy_publication_allowed_before_profiles(text,jsonb,text)'])
   assert.equal((await row(db,"select has_function_privilege('service_role',$1,'EXECUTE') allowed",[signature])).allowed,false);
  assert.equal((await row(db,"select has_table_privilege('service_role','ai_standard_consumer_catalog','UPDATE') allowed")).allowed,false);
  assert.equal((await row(db,"select has_table_privilege('service_role','ai_opportunity_observation_claims','INSERT') allowed")).allowed,false);
 }finally{await db.close();}
});

test('demand respects actual mode, assets, channel controls, pauses and health; SHADOW is explicit diagnostic scope',async()=>{
 const db=await createStandardProfileDatabase();try{
  await setupProfileSource(db);
  const read=async(shadow=false)=>(await row(db,'select ai_consumer_profile_demand($1) value',[shadow])).value;
  const publicDemand=await read();assert.deepEqual(publicDemand.scopes.map((x:any)=>x.profileId),['SIGNAL_CRYPTO','SIGNAL_FOREX']);
  assert.ok(publicDemand.scopes.every((x:any)=>x.audienceCount===2&&x.accountCount===0));
  await db.exec('update telegram_audience_configuration set enabled=false');
  const btc=await configuredProfileAccount(db,{symbols:['BTCUSDT']}),eth=await configuredProfileAccount(db,{symbols:['ETHUSDT']});
  const funded=await configuredProfileAccount(db,{mode:'PROP_FUNDED',symbols:['BTCUSDT']});
  let demand=await read();assert.deepEqual(demand.scopes,[
   {profileId:'FUNDED_CRYPTO',symbols:['BTCUSDT'],consumerCount:1,audienceCount:0,accountCount:1},
   {profileId:'PERSONAL_CRYPTO',symbols:['BTCUSDT','ETHUSDT'],consumerCount:2,audienceCount:0,accountCount:2},
  ]);
  assert.ok(!JSON.stringify(demand).includes(btc));
  await db.query("update connected_execution_accounts set runtime_control='PAUSE_NEW_ENTRIES' where id=$1",[btc]);
  await db.query("update connected_execution_accounts set policy_overrides=policy_overrides||'{\"ai_objective_stop\":{}}'::jsonb where id=$1",[funded]);
  demand=await read();assert.deepEqual(demand.scopes[0].symbols,['ETHUSDT']);assert.equal(demand.scopes[0].consumerCount,1);
  await db.query("update connected_execution_accounts set last_synchronized_at=fixture_ai_now()-interval '6 minutes' where id=$1",[eth]);
  assert.deepEqual((await read()).scopes,[]);
  const input=await prepareProfileInput(db);assert.equal((await input.begin()).reason,'AI_NO_ENABLED_CONSUMERS');
  assert.equal((await row(db,'select count(*)::int n from ai_opportunity_runs')).n,0);
  await assert.rejects(read(true),/SHADOW_MODE_REQUIRED/);
  await setupProfileSource(db,'SHADOW');const diagnostic=await read(true);
  assert.equal(diagnostic.shadow,true);assert.equal(diagnostic.scopes.length,10);assert.ok(diagnostic.scopes.every((x:any)=>x.consumerCount===0));
  await db.exec("update telegram_audience_configuration set enabled=true where audience='FREE';update telegram_channel_content_policy set content=jsonb_set(jsonb_set(content,'{new_signals}','false'),'{conditional_setups}','false')where audience='FREE'");
  assert.deepEqual((await read()).scopes,[]);
 }finally{await db.close();}
});

test('reversed batch hashes match SQL; NO_OPPORTUNITY is successful and cannot be retried by policy, clock, consumer or subset changes',async()=>{
 const db=await createStandardProfileDatabase();try{
  await setupProfileSource(db);
  const original=await prepareProfileInput(db,{symbols:['ETHUSDT','BTCUSDT']});
  assert.deepEqual(aiOpportunityEvidenceScope(original.input).observations.map(o=>o.id),[...original.input.observations].map(o=>o.id).sort());
  const first=await original.begin();assert.equal(first.state,'CLAIMED');
  const done=await completeProfileSource(db,original.input,first,{empty:true});assert.equal(done.result.state,'COMPLETE');assert.deepEqual(done.result.opportunity_ids,[]);
  assert.equal((await row(db,'select status from ai_opportunity_runs where id=$1',[first.run.id])).status,'NO_OPPORTUNITY');
  assert.equal((await row(db,'select count(*)::int n from ai_opportunity_plans')).n,0);
  assert.equal((await row(db,'select count(*)::int n from ai_opportunity_observation_claims')).n,2);
  assert.equal((await original.begin()).state,'CACHED');
  const malformed=[...original.args];malformed[0]='0'.repeat(64);
  await assert.rejects(db.query('select begin_ai_opportunity_generation($1,$2,$3,$4,$5,$6)',malformed),/INPUT_INVALID/);
  await setupProfileSource(db);
  const reversed=await prepareProfileInput(db,{symbols:['BTCUSDT','ETHUSDT'],now:initialProfileNow+1000});
  const repeat=await reversed.begin();assert.equal(repeat.state,'CACHED');assert.equal(repeat.run.id,first.run.id);
  const subset=await prepareProfileInput(db,{symbols:['BTCUSDT'],now:initialProfileNow+1000});
  const repeatedOne=await subset.begin();assert.equal(repeatedOne.state,'CACHED');assert.equal(repeatedOne.reason,'AI_MARKET_OBSERVATION_ALREADY_REVIEWED');
  const all=[observation('BTCUSDT'),observation('ETHUSDT'),observation('SOLUSDT')].map(o=>({id:o.id,identity:o.identity,bars:o.bars}));
  assert.deepEqual((await row(db,'select ai_unreviewed_opportunity_observations($1) value',[JSON.stringify(all)])).value,[all[2].id]);
  assert.equal((await row(db,'select count(*)::int n from ai_generation_requests')).n,1);
  assert.equal((await row(db,'select count(*)::int n from ai_opportunity_runs')).n,1);
  await assert.rejects(db.query("update ai_opportunity_runs set market_evidence_key=$1",['0'.repeat(64)]),/EVIDENCE_IDENTITY_IMMUTABLE/);
  await assert.rejects(db.query("update ai_opportunity_runs set input='{}'"),/EVIDENCE_IDENTITY_IMMUTABLE/);
 }finally{await db.close();}
});

test('paid begin rejects unused observations and scalp evidence for an intraday-only consumer before reserving a run',async()=>{
 const db=await createStandardProfileDatabase();try{
  await setupProfileSource(db);await configuredProfileAccount(db,{mode:'PROP_EVALUATION'});
  const source=await prepareProfileInput(db),unused=structuredClone(source.input),wrongFrame=structuredClone(source.input),extraConsumer=structuredClone(source.input);
  unused.observations.push(observation('ETHUSDT'));unused.coverage.available=2;
  wrongFrame.consumerProfiles=[structuredClone(AI_CONSUMER_PROFILES.find(p=>p.id==='EVALUATION_CRYPTO')!)];
  wrongFrame.consumerScopes=[{profileId:'EVALUATION_CRYPTO',symbols:['BTCUSDT']}];
  extraConsumer.consumerProfiles.unshift(...structuredClone(wrongFrame.consumerProfiles));extraConsumer.consumerScopes.unshift(...structuredClone(wrongFrame.consumerScopes));
  for(const [input,reason] of [[unused,/AI_CONSUMER_OBSERVATION_NOT_SCOPED/],[wrongFrame,/AI_CONSUMER_SCOPE_NOT_CURRENT/],[extraConsumer,/AI_CONSUMER_SCOPE_NOT_CURRENT/]] as const){
   const evidence=aiOpportunityEvidenceScope(input);
   await assert.rejects(db.query('select begin_ai_opportunity_generation($1,$2,$3,$4,$5,$6)',[await aiOpportunityHash(input),await aiOpportunityHash(evidence),JSON.stringify(input),canonicalAiValue(input),input.policyVersion,canonicalAiValue(evidence)]),reason);
  }
  assert.equal((await row(db,'select count(*)::int n from ai_opportunity_runs')).n,0);
  assert.equal((await row(db,'select count(*)::int n from ai_generation_requests')).n,0);
 }finally{await db.close();}
});

test('missing profiles and unsupported geometry are durably held, with no plan or automatic retry',async()=>{
 for(const change of ['UNBOUND','LONG_HOLD','UNSUPPORTED_MANAGEMENT']as const){
  const db=await createStandardProfileDatabase();try{
   await setupProfileSource(db);const source=await prepareProfileInput(db),claim=await source.begin();
   const done=await completeProfileSource(db,source.input,claim,{mutatePlan:p=>{
    if(change==='UNBOUND')delete p.consumerProfile;else if(change==='LONG_HOLD')p.maxHoldBars=13;else p.management.tp1Fraction=.25;
   }});
   assert.equal(done.result.state,'HELD',change);assert.match(done.result.reason,/CONSUMER_PROFILE/);
   assert.equal((await row(db,'select count(*)::int n from ai_opportunity_plans')).n,0);
   assert.equal((await source.begin()).state,'CACHED');
  }finally{await db.close();}
 }
});

test('profile binding routes a confirmed scalp only to its compatible market and Personal mode; catalog/mode changes block final entry',async()=>{
 const db=await createStandardProfileDatabase();try{
  await setupProfileSource(db);const personal=await configuredProfileAccount(db),evaluation=await configuredProfileAccount(db,{mode:'PROP_EVALUATION'}),forex=await configuredProfileAccount(db,{market:'forex'});
  const source=await prepareProfileInput(db,{profileIds:['PERSONAL_CRYPTO','SIGNAL_CRYPTO']}),claim=await source.begin();
  const done=await completeProfileSource(db,source.input,claim),plan=done.plans[0];assert.equal(done.result.state,'COMPLETE');
  await db.query('select publish_ai_opportunity_events($1)',[plan.id]);
  const watch=(await row(db,"select id from ai_opportunity_events where opportunity_id=$1 and event_type='WATCH'",[plan.id])).id;
  assert.equal((await row(db,'select ai_opportunity_publication_truth($1,$2) value',[watch,'vip_crypto'])).value.allowed,true);
  assert.equal((await row(db,'select ai_opportunity_publication_truth($1,$2) value',[watch,'vip_forex_gold'])).value.allowed,false);
  const activeNow=SOURCE_AT+310000;await db.query("select set_config('fixture.ai.now',$1,false)",[iso(activeNow)]);
  const advanced=advanceAiOpportunity(plan,initialAiOpportunityState(plan),feed(plan,activeNow,[bar(SOURCE_AT+300000)],101),activeNow);
  await db.query('select advance_ai_opportunity($1,$2,1,$3,$4)',[plan.id,plan.provenance.planHash,JSON.stringify(advanced.state),JSON.stringify(advanced.events)]);
  assert.equal((await row(db,'select project_ai_opportunity_for_execution($1,$2) n',[plan.id,plan.provenance.planHash])).n,1);
  assert.deepEqual((await db.query<{execution_account_id:string}>('select execution_account_id from account_signal_authorization_jobs')).rows.map(r=>r.execution_account_id),[personal]);
  assert.equal((await row(db,'select ai_account_entry_current($1,$2) value',[personal,plan.id])).value,true);
  for(const account of [evaluation,forex])assert.equal((await row(db,'select ai_account_entry_current($1,$2) value',[account,plan.id])).value,false);
  const evidence={account:{id:personal},ai_opportunity:{plan}};
  const decision={aiAdmission:{profileSuitability:{profileId:'PERSONAL_CRYPTO',revision:1,eligible:true,reasonCodes:[]},objective:{plannedNetRewardToRisk:1.2}}};
  await db.query('select hashibot_private.assert_ai_consumer_profile_commit($1,$2)',[JSON.stringify(evidence),JSON.stringify(decision)]);
  const forged=structuredClone(decision);forged.aiAdmission.profileSuitability.profileId='EVALUATION_CRYPTO';
  await assert.rejects(db.query('select hashibot_private.assert_ai_consumer_profile_commit($1,$2)',[JSON.stringify(evidence),JSON.stringify(forged)]),/CONSUMER_PROFILE_COMMIT_REQUIRED/);
  const expensive=structuredClone(decision);expensive.aiAdmission.objective.plannedNetRewardToRisk=.99;
  await assert.rejects(db.query('select hashibot_private.assert_ai_consumer_profile_commit($1,$2)',[JSON.stringify(evidence),JSON.stringify(expensive)]),/CONSUMER_PROFILE_COMMIT_REQUIRED/);
  await db.query("update connected_execution_accounts set account_mode='PROP_EVALUATION' where id=$1",[personal]);
  assert.equal((await row(db,'select ai_account_entry_current($1,$2) value',[personal,plan.id])).value,false);
  await db.query("update connected_execution_accounts set account_mode='PERSONAL' where id=$1",[personal]);
  await db.exec('update ai_standard_consumer_catalog set revision=2');
  assert.equal((await row(db,'select ai_account_entry_current($1,$2) value',[personal,plan.id])).value,false);
  assert.deepEqual((await row(db,'select plan from ai_opportunity_plans where id=$1',[plan.id])).plan,plan);
  assert.equal((await row(db,'select count(*)::int n from execution_orders')).n,0);
 }finally{await db.close();}
});

test('legacy delivered plans retain their lifecycle after migration; old sources cannot gain new profile authority',async()=>{
 const db=await createStandardProfileDatabase(false);try{
  await setupProfileSource(db);const source=await prepareProfileInput(db,{legacyScope:true}),claim=await source.begin();
  const done=await completeProfileSource(db,source.input,claim,{mutatePlan:p=>{delete p.consumerProfile;}}),plan=done.plans[0];
  const activeNow=SOURCE_AT+310000;await db.query("select set_config('fixture.ai.now',$1,false)",[iso(activeNow)]);
  const advanced=advanceAiOpportunity(plan,initialAiOpportunityState(plan),feed(plan,activeNow,[bar(SOURCE_AT+300000)],101),activeNow);
  await db.query('select advance_ai_opportunity($1,$2,1,$3,$4)',[plan.id,plan.provenance.planHash,JSON.stringify(advanced.state),JSON.stringify(advanced.events)]);
  await db.query('select publish_ai_opportunity_events($1)',[plan.id]);
  const active=advanced.events.find(e=>e.type==='ACTIVE')!;
  const work=await row(db,"select id from signal_publication_work where event_key=$1",['ai-opportunity:'+active.id+':vip_crypto']);
  await db.query("insert into canonical_telegram_delivery_parts(publication_work_id,message_part,state,telegram_message_id,telegram_chat_id)values($1,0,'DELIVERED','old-fixture-message','-1001234567890')",[work.id]);
  await installStandardProfiles(db);
  assert.equal((await row(db,'select ai_opportunity_publication_truth($1,$2) value',[active.id,'vip_crypto'])).value.reason,'AI_SIGNAL_CONSUMER_PROFILE_MISMATCH');
  assert.equal((await row(db,'select project_ai_opportunity_for_execution($1,$2) n',[plan.id,plan.provenance.planHash])).n,0);
  assert.deepEqual((await row(db,'select ai_unreviewed_opportunity_observations($1) value',[JSON.stringify(source.input.observations)])).value,[]);
  const later=SOURCE_AT+610000;await db.query("select set_config('fixture.ai.now',$1,false)",[iso(later)]);
  const reached=advanceAiOpportunity(plan,advanced.state,feed(plan,later,[bar(SOURCE_AT+600000,101,106,100,105)]),later);
  await db.query('select advance_ai_opportunity($1,$2,2,$3,$4)',[plan.id,plan.provenance.planHash,JSON.stringify(reached.state),JSON.stringify(reached.events)]);
  const tp1=reached.events.find(e=>e.type==='TP1')!;assert.ok(tp1);
  assert.equal((await row(db,'select ai_opportunity_publication_truth($1,$2) value',[tp1.id,'vip_crypto'])).value.allowed,true);
  assert.deepEqual((await row(db,'select plan from ai_opportunity_plans where id=$1',[plan.id])).plan,plan);
 }finally{await db.close();}
});

test('hybrid Signal profile gate keeps frozen native frames/management and rejects unbounded, swing, mismatched or overlong receipts',async()=>{
 const db=await createStandardProfileDatabase();try{
  const context={frame:'30m',management:'Original frozen range rotation',consumerProfile:{schema:'signal-consumer-profile/v1',revision:1,profileId:'SIGNAL_FOREX',track:'INTRADAY',timeframe:'30m',maximumHoldingSeconds:14400,management:'Original frozen range rotation'}};
  const allowed=async(value:unknown)=>(await row(db,'select hashibot_private.ai_signal_profile_context_matches($1,$2) value',[JSON.stringify(value),'vip_forex_gold'])).value;
  assert.equal(await allowed(context),true);
  for(const patch of [{maximumHoldingSeconds:null},{maximumHoldingSeconds:21601},{track:'SWING'},{revision:2},{profileId:'SIGNAL_CRYPTO'},{timeframe:'15m'},{management:'Changed by model'}])
   assert.equal(await allowed({...context,consumerProfile:{...context.consumerProfile,...patch}}),false);
  assert.equal(await allowed({frame:'30m',management:context.management}),false);
  const followup=await row(db,"select ai_hybrid_strategy_publication_allowed('VIP_CONDITIONAL',$1,'vip_forex_gold') value",[JSON.stringify({channel:'vip_forex_gold',lifecycle:{signal_status:'TP1'}})]);
  assert.equal(followup.value.allowed,true);
 }finally{await db.close();}
});

test('actual approved hybrid REVIEW receipts reach VIP and Free only with the current frozen Signal profile',async()=>{
 const db=await createStandardProfileDatabase();try{
  await setupProfileSource(db);await db.query("select save_scanner_ai_review_policy($1,1,'REVIEW',12,2,24,300,8000,512,$2)",[owner,iso(initialProfileNow+86400000)]);
  const stored=await row<ScannerAiPolicy>(db,'select * from scanner_ai_review_policy'),policy={...stored,approved_at:new Date(stored.approved_at!).toISOString(),valid_until:new Date(stored.valid_until!).toISOString()};
  const bars=Array.from({length:55},(_,i)=>bar(SOURCE_AT-(54-i)*900000,100,102,99,101));
  const candidates=['BTCUSDT','ETHUSDT','SOLUSDT'].map(symbol=>vipCandidate('vip-v1:CR-COMPRESSION:'+symbol+':LONG:1',symbol,'vip_crypto','LONG','native',101,95,105,bars,{strategyId:'CR-COMPRESSION',frame:'15m',source:'BINANCE_SPOT_KLINES',regime:'Observed stable range',entryExpiresAt:initialProfileNow+300000,management:'Original stop and named target',maximumHoldingSeconds:2700},AI_DEFAULT_CONSUMER_CATALOG));
  const input=scannerReviewInput(candidates,{pipelineMode:'PUBLISH',now:initialProfileNow,policy,catalog:AI_DEFAULT_CONSUMER_CATALOG});
  // Model the older raw REVIEW contract: an approved receipt alone must not
  // turn an unprofiled or unbounded candidate into current delivery authority.
  delete (input.candidates[1].context as any).consumerProfile;
  (input.candidates[2].context as any).consumerProfile.maximumHoldingSeconds=null;
  const key=await scannerReviewBatchKey(input,policy.version),scannerRun=crypto.randomUUID();
  await db.query('insert into scanner_runs(id)values($1)',[scannerRun]);
  const reviewArgs=[key,scannerRun,policy.version,JSON.stringify(input)];
  await assert.rejects(db.query("select begin_scanner_ai_review($1,$2,'PUBLISH',$3,$4)",reviewArgs),/SCANNER_AI_CONSUMER_PROFILE_CHANGED/);
  assert.equal((await row(db,"select has_function_privilege('service_role','public.begin_scanner_ai_review_before_profile_editing(text,uuid,text,integer,jsonb)','EXECUTE') allowed")).allowed,false);
  // The fixture owner alone can build a historical approval through the revoked
  // predecessor, proving old stored receipts cannot bypass the new final gate.
  const claimed=(await row(db,"select begin_scanner_ai_review_before_profile_editing($1,$2,'PUBLISH',$3,$4) result",reviewArgs)).result;
  assert.equal(claimed.state,'CLAIMED');
  const g=(await row(db,"select reserve_ai_generation($1,'scanner_candidate_review','CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6.2-sol','deep',10000,512) result",['scanner-review:'+key])).result;
  await db.query("select settle_ai_generation($1,$2,'SUCCEEDED','gpt-6.2-sol','resp-review','req-review',100,250,350,0,0,0,500,null)",[g.generation_id,g.reservation_token]);
  const claim=(id:string)=>({text:'The supplied setup supports this decision while external context remains uncertain.',sourceIds:[id],factRefs:[]});
  const output={assessment:[claim('candidate:'+candidates[0].id)],ranking:input.baselineOrder.map(candidateId=>({candidateId,reason:claim('candidate:'+candidateId)})),conflicts:[],researchSuggestions:[],uncertainties:[claim('coverage')],approvals:input.baselineOrder.map(candidateId=>({candidateId,decision:'APPROVE',reason:claim('candidate:'+candidateId)}))};
  validateScannerAiOutput(output,input,2,'REVIEW');
  const completed=(await row(db,'select finish_scanner_ai_review($1,$2,$3,$4,$5,$6,$7,null) result',[claimed.review.id,claimed.review.claim_token,g.generation_id,JSON.stringify(output),input.baselineOrder,input.baselineWinners,JSON.stringify({validation:'PASSED'})])).result;
  assert.equal(completed.status,'REVIEW_SELECTED');assert.equal(completed.selected_winners.length,3);
  const payload=(i:number)=>({setup_id:candidates[i].id,channel:'vip_crypto',lifecycle:{signal_status:'CONFIRMED',parent_conditional_id:candidates[i].id,symbol:candidates[i].symbol,direction:'LONG',strategy_id:'CR-COMPRESSION',entry_price:101,sl:95,tp1:105}});
  const allowed=async(event:string,p:unknown,destination='vip_crypto')=>(await row(db,'select ai_hybrid_strategy_publication_allowed($1,$2,$3) result',[event,JSON.stringify(p),destination])).result;
  assert.equal((await allowed('VIP_CONDITIONAL',payload(0))).allowed,true);
  for(const i of [1,2])assert.equal((await allowed('VIP_CONDITIONAL',payload(i))).reason,'AI_SIGNAL_CONSUMER_PROFILE_MISMATCH');
  for(const i of [0,1]){
   const id=crypto.randomUUID();await db.query("insert into canonical_lifecycle_events(id,event_key,event_type,event_version,occurred_at,payload)values($1,$2,'VIP_CONDITIONAL',1,fixture_ai_now(),$3)",[id,'hybrid-profile:'+id,JSON.stringify(payload(i))]);
   assert.equal((await allowed('VIP_FREE_SAMPLE',{kind:'PREVIEW',reference:id.slice(0,12)},'free')).allowed,i===0);
  }
  await db.exec('update ai_standard_consumer_catalog set revision=2');
  assert.equal((await allowed('VIP_CONDITIONAL',payload(0))).reason,'AI_SIGNAL_CONSUMER_PROFILE_MISMATCH');
  assert.equal((await allowed('VIP_CONDITIONAL',{...payload(0),lifecycle:{...payload(0).lifecycle,signal_status:'TP1'}})).allowed,true);
 }finally{await db.close();}
});
