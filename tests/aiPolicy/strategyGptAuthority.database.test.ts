import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createStrategyDatabase,strategyPacket,strategyObservation,completeContext,recordCandidate,planPacket,admit,row,now,owner} from './strategyGpt.database.fixtures.ts';
import {aiOpportunityHash,canonicalAiValue} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {strategyCandidateHash,discoverStrategyCandidates,admitStrategyCandidate} from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
import {observeStrategyComparison} from '../../supabase/functions/_shared/strategy-gpt-comparison.ts';
import {aiOpportunityEvidenceScope,opportunityPlansFromResponse} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {initialAiOpportunityState,initialStrategyGptOpportunityState} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {packet as originalPacket} from './gptFirst.fixtures.ts';
import {buildStrategyContextInput} from '../../supabase/functions/_shared/strategy-gpt-context.ts';
import {strategyOpportunityPlan} from '../../supabase/functions/_shared/strategy-gpt-runtime.ts';

test('paid cached context admits one truthful ACTIVE signal, preserves room policy, and cannot project an account order',async()=>{
 const db=await createStrategyDatabase();try{
  await db.exec("update telegram_channel_content_policy set content=jsonb_set(content,'{conditional_setups}','false')");
  const controls=(await db.query('select audience,enabled,content,version from telegram_channel_content_policy order by audience')).rows;
  const p=await strategyPacket(db),c=await completeContext(db,p);
  const cached=(await row(db,'select begin_strategy_gpt_context($1,$2,$3,$4,$5,$6) r',p.args)).r;
  assert.equal(cached.state,'CACHED');assert.equal(cached.run.claim_token,undefined);
  assert.equal((await row(db,'select count(*) n from ai_opportunity_observation_claims')).n,0,'cached context cannot consume original-account discovery bars');
  await recordCandidate(db,p,c);
  const plan=await planPacket(p,c),result=await admit(db,p.candidate.id,plan);
  assert.deepEqual(result,{allowed:true,created:true,opportunity_id:plan.plan.id});
  assert.deepEqual(await admit(db,p.candidate.id,plan),{allowed:true,created:false,opportunity_id:plan.plan.id});
  assert.equal((await row(db,"select hashibot_private.ai_slots('vip_crypto',hashibot_private.ai_day()) n")).n,1);
  const summary=(await row(db,'select strategy_gpt_comparison_summary() r')).r;
  assert.equal(summary.totals.candidateCount,1);assert.equal(summary.totals.gptApprovedAtFirstQuote,1);
  assert.equal(summary.totals.liveAdmissions,1);assert.equal(summary.totals.gptMatchedPending,1);assert.equal(summary.totals.baselineNetExpectancy,null);
  assert.equal((await row(db,'select count(*) n from ai_opportunity_events where event_type=\'WATCH\'')).n,0);
  assert.equal((await row(db,'select count(*) n from ai_generation_requests')).n,1,'only the real paid context generation is recorded');
  assert.equal((await row(db,"select hashibot_private.ai_standard_profile_plan_matches($1,'SIGNAL_CRYPTO') ok",[JSON.stringify(plan.plan)])).ok,true);
  assert.equal((await row(db,"select hashibot_private.ai_standard_profile_plan_matches_before_strategy_gpt($1,'SIGNAL_CRYPTO') ok",[JSON.stringify(plan.plan)])).ok,false,'old profile retains its 0.25R ceiling');
  assert.equal((await row(db,"select hashibot_private.ai_standard_profile_plan_matches($1,'PERSONAL_CRYPTO') ok",[JSON.stringify(plan.plan)])).ok,false);
  assert.equal((await row(db,'select project_ai_opportunity_for_execution($1,$2) n',[plan.plan.id,plan.plan.provenance.planHash])).n,0);
  assert.ok((await row(db,'select publish_ai_opportunity_events($1) n',[plan.plan.id])).n>0);
  assert.equal((await row(db,"select payload->>'source' source from canonical_lifecycle_events where event_key=$1",['ai-opportunity:'+plan.event.id])).source,'STRATEGY_GPT');
  await db.query("select set_config('fixture.ai.now',$1,false)",[new Date(now+60000).toISOString()]);
  assert.equal((await row(db,"select ai_opportunity_publication_truth($1,'vip_crypto') r",[plan.event.id])).r.allowed,true,'captured native quote is proved at admission and can traverse the publication queue');
  await db.query("select set_config('fixture.ai.now',$1,false)",[new Date(now+95000).toISOString()]);
  assert.equal((await row(db,"select ai_opportunity_publication_truth($1,'vip_crypto') r",[plan.event.id])).r.reason,'STRATEGY_GPT_PUBLICATION_QUOTE_EXPIRED');
  assert.equal((await row(db,"select hashibot_private.ai_slots('vip_crypto',hashibot_private.ai_day()) n")).n,1);
  assert.deepEqual((await db.query('select audience,enabled,content,version from telegram_channel_content_policy order by audience')).rows,controls);
 }finally{await db.close();}
});

test('first baseline quote and first context decision stay frozen when a later current context permits the same candidate',async()=>{
 const db=await createStrategyDatabase();try{
  const empty=(await row(db,'select strategy_gpt_comparison_summary() r')).r;
  assert.equal(empty.performanceEstablished,false);assert.equal(empty.basis,'REFERENCE_BARS_NOT_PROVIDER_FILLS');
  assert.equal(empty.totals.candidateCount,0);assert.equal(empty.totals.baselineEligible,0);assert.equal(empty.totals.completed,0);
  assert.equal(empty.totals.baselineNetExpectancy,null);assert.equal(empty.totals.baselineProfitFactor,null);assert.deepEqual(empty.groups,[]);
  await assert.rejects(()=>row(db,"select strategy_gpt_comparison_summary(fixture_ai_now()-interval '31 days')"),/WINDOW_INVALID/);
  const p=await strategyPacket(db);
  await recordCandidate(db,p);
  const first=await row(db,'select * from hashibot_private.strategy_gpt_candidates');
  const c=await completeContext(db,p);await recordCandidate(db,p,c);
  const later=await row(db,'select * from hashibot_private.strategy_gpt_candidates');
  assert.deepEqual(later.baseline_admission,first.baseline_admission);
  assert.equal(later.baseline_context_decision,'HOLD');assert.equal(later.baseline_context_run_id,null);
  assert.equal(later.context_decision,'APPROVE');assert.equal(later.context_run_id,c.run.id);
  const changed={...p.candidate,stop:p.candidate.stop-0.01};
  const changedHash=await strategyCandidateHash(changed);
  await assert.rejects(()=>row(db,'select record_strategy_gpt_candidate($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[
   changed.id,changedHash,JSON.stringify(changed),canonicalAiValue(changed),JSON.stringify(p.observation),canonicalAiValue(p.observation),
   JSON.stringify({...p.admission,eligible:false,reasons:['CHANGED_LEVEL_FIXTURE']}),c.run.id,'APPROVE',c.review.reason]),/STRATEGY_CANDIDATE_HISTORY_IMMUTABLE/);
  const listed=(await row(db,'select list_strategy_gpt_comparison_candidates(100) r')).r;
  assert.equal(listed[0].baseline_context_decision,'HOLD');assert.equal(listed[0].candidate_canonical,undefined);
  const {marketEvidence:_,...baseline}=p.admission;
  const bar={at:p.candidate.confirmedAt+300000,open:101.4,high:p.candidate.tp1+0.1,low:101.2,close:p.candidate.tp1,volume:100};
  const at=bar.at+1000,outcome=observeStrategyComparison(p.candidate,baseline,[bar],at,later.outcome);
  assert.equal(outcome.state,'TP');assert.equal(outcome.final,true);
  await db.query("select set_config('fixture.ai.now',$1,false)",[new Date(at).toISOString()]);
  assert.deepEqual((await row(db,'select record_strategy_gpt_outcome($1,$2) r',[p.candidate.id,JSON.stringify(outcome)])).r,outcome);
  assert.equal((await row(db,'select jsonb_array_length(list_strategy_gpt_comparison_candidates(100)) n')).n,0);
  const summary=(await row(db,'select strategy_gpt_comparison_summary() r')).r;
  assert.equal(summary.totals.candidateCount,1);assert.equal(summary.totals.baselineEligible,1);assert.equal(summary.totals.completed,1);
  assert.equal(summary.totals.gptApprovedAtFirstQuote,0);assert.equal(summary.totals.gptMatchedCompleted,0);
  assert.equal(summary.totals.gptMatchedNetExpectancy,null);assert.equal(summary.totals.baselineProfitFactor,null);
  assert.ok(Math.abs(summary.totals.baselineNetExpectancy-outcome.netR!)<1e-10);
  assert.equal(summary.groups[0].market,'crypto');assert.equal(summary.groups[0].track,'SCALP');assert.equal(summary.groups[0].family,'BREAKOUT_RETEST');
  assert.equal(summary.performanceEstablished,false);assert.equal(summary.originalAi.plans,0);
  await assert.rejects(()=>row(db,'select record_strategy_gpt_outcome($1,$2)',[p.candidate.id,JSON.stringify({...outcome,netR:999})]),/FINAL_IMMUTABLE/);
 }finally{await db.close();}
});

test('cost, book, source, context approval and stale entry gates fail closed without consuming a room slot',async()=>{
 const db=await createStrategyDatabase();try{
  const p=await strategyPacket(db),c=await completeContext(db,p);
  await assert.rejects(()=>recordCandidate(db,p,undefined,{decision:'APPROVE',reason:c.review.reason}),/APPROVAL_UNPROVED/);
  for(const admission of [
   {...p.admission,netRewardR:p.admission.netRewardR!+1},
   {...p.admission,entryHigh:p.admission.entryHigh!+1},
   {...p.admission,marketEvidence:null},
   {...p.admission,marketEvidence:{...p.book,askSize:0}},
   {...p.admission,evidence:{...p.admission.evidence,policy:{...p.policy,roundTripFeeBps:0}}},
   {...p.admission,evidence:{...p.admission.evidence,quote:{...p.quote,identity:'OTHER_SOURCE'}}},
  ])await assert.rejects(()=>recordCandidate(db,p,c,{admission}),/ECONOMICS_INVALID/);
  await recordCandidate(db,p,c);const plan=await planPacket(p,c);
  const wrong=structuredClone(plan);wrong.plan.stop-=0.01;wrong.plan.provenance.planHash='';wrong.canonical=canonicalAiValue(wrong.plan);wrong.plan.provenance.planHash=await aiOpportunityHash(wrong.plan);
  await assert.rejects(()=>admit(db,p.candidate.id,wrong),/PLAN_BINDING_INVALID/);
  await db.query("select set_config('fixture.ai.now',$1,false)",[new Date(now+16000).toISOString()]);
  assert.equal((await admit(db,p.candidate.id,plan)).reason,'STRATEGY_CANDIDATE_ECONOMICS_NOT_CURRENT');
  assert.equal((await row(db,'select count(*) n from ai_opportunity_plans')).n,0);
  assert.equal((await row(db,"select hashibot_private.ai_slots('vip_crypto',hashibot_private.ai_day()) n")).n,0);
 }finally{await db.close();}
});

test('a successful all-HOLD context remains usable as a real negative receipt, and non-service roles cannot mutate comparison history',async()=>{
 const db=await createStrategyDatabase();try{
  const p=await strategyPacket(db),c=await completeContext(db,p,'HOLD');
  assert.equal((await row(db,'select status from ai_opportunity_runs where id=$1',[c.run.id])).status,'COMPLETE');
  await recordCandidate(db,p,c);
  await assert.rejects(()=>recordCandidate(db,p,c,{decision:'APPROVE'}),/APPROVAL_UNPROVED/);
  assert.equal((await row(db,'select count(*) n from ai_opportunity_plans')).n,0);
  for(const role of ['anon','authenticated','service_role']){
   assert.equal((await row(db,"select has_table_privilege($1,'hashibot_private.strategy_gpt_candidates','UPDATE') ok",[role])).ok,false);
   assert.equal((await row(db,"select has_function_privilege($1,'hashibot_private.strategy_gpt_plan_receipt_valid(jsonb,boolean)','EXECUTE') ok",[role])).ok,false);
  }
  for(const role of ['anon','authenticated'])assert.equal((await row(db,"select has_function_privilege($1,'public.admit_strategy_gpt_opportunity(text,jsonb,text,jsonb,jsonb)','EXECUTE') ok",[role])).ok,false);
  assert.equal((await row(db,"select has_function_privilege('anon','public.strategy_gpt_comparison_summary(timestamptz)','EXECUTE') ok")).ok,false);
  await assert.rejects(()=>db.exec("update hashibot_private.strategy_gpt_candidates set baseline_context_decision='APPROVE'"),/HISTORY_IMMUTABLE/);
 }finally{await db.close();}
});

test('context calls keep the same money ledger but do not consume original hourly claims or the original account symbol lane',async()=>{
 const db=await createStrategyDatabase();try{
  const p=await strategyPacket(db),context=await completeContext(db,p);
  const {input,response}=await originalPacket(p.program,true),scope=aiOpportunityEvidenceScope(input),hash=await aiOpportunityHash(input);
  const claim=(await row(db,'select begin_ai_opportunity_generation($1,$2,$3,$4,$5,$6) r',
   [hash,await aiOpportunityHash(scope),JSON.stringify(input),canonicalAiValue(input),p.program.version,canonicalAiValue(scope)])).r;
  assert.equal(claim.state,'CLAIMED',JSON.stringify(claim));
  const paid=(await row(db,"select reserve_ai_generation($1,'ai_opportunity_generation','CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6-luna','routine',20000,512) r",['ai-opportunity:'+hash])).r;
  await db.query("select settle_ai_generation($1,$2,'SUCCEEDED','gpt-6-luna','resp-fixture','req-fixture',100,250,350,0,0,0,500,null)",[paid.generation_id,paid.reservation_token]);
  response.generationId=paid.generation_id;response.model='gpt-6-luna';
  const plans=await opportunityPlansFromResponse(input,response,now);
  const items=plans.map((plan,i)=>{const unsigned=structuredClone(plan);unsigned.provenance.planHash='';const book=input.bybit![i].book;
   return {plan,canonical:canonicalAiValue(unsigned),source_canonical:canonicalAiValue(input.observations.find(o=>o.id===plan.source.observationId)),book,initial:initialAiOpportunityState(plan,book,now)};});
  assert.equal((await row(db,'select finish_ai_opportunity_generation($1,$2,$3,$4,$5,null) r',[claim.run.id,claim.run.claim_token,paid.generation_id,JSON.stringify(items),JSON.stringify(response)])).r.state,'COMPLETE');
  await recordCandidate(db,p,context);const plan=await planPacket(p,context);
  assert.equal((await admit(db,p.candidate.id,plan)).allowed,true,'a subscriber reference does not occupy the original account source lane');
  assert.equal((await row(db,"select count(*) n from ai_opportunity_plans where plan->>'symbol'='BTCUSDT' and status='ACTIVE'")).n,2);
  const originalEvent=(await row(db,"select e.id from ai_opportunity_events e join ai_opportunity_plans p on p.id=e.opportunity_id where p.plan->>'origin'='AI_ORIGIN' and e.event_type='ACTIVE' limit 1")).id;
  assert.equal((await row(db,"select ai_opportunity_publication_truth($1,'vip_crypto') r",[originalEvent])).r.reason,'STRATEGY_GPT_REPLACES_ORIGINAL_SIGNAL_DISCOVERY');
  assert.equal((await row(db,'select count(*) n from ai_generation_requests')).n,2);
 }finally{await db.close();}
});

test('admin control is optimistic, keeps tracks and budgets, validates explicit Forex costs, and OFF works while evidence is unavailable',async()=>{
 const db=await createStrategyDatabase();try{
  const before=await row(db,'select * from ai_opportunity_program'),budget=await row(db,'select * from ai_generation_budget_policy');
  await assert.rejects(()=>row(db,'select save_strategy_gpt_configuration($1,$2,true,$3)',[crypto.randomUUID(),before.version,JSON.stringify({})]),/ADMIN_REQUIRED/);
  await assert.rejects(()=>row(db,'select save_strategy_gpt_configuration($1,$2,true,$3)',[owner,before.version-1,JSON.stringify({})]),/VERSION_CONFLICT/);
  for(const costs of [{roundTripFeeBps:-1,slippageBps:0,fundingBps:0,costEvidenceId:'x'},{roundTripFeeBps:0,slippageBps:0,fundingBps:0,costEvidenceId:' '},{roundTripFeeBps:0,slippageBps:0,costEvidenceId:'x'}])
   await assert.rejects(()=>row(db,'select save_strategy_gpt_configuration($1,$2,true,$3)',[owner,before.version,JSON.stringify(costs)]),/COST_POLICY_INVALID/);
  const costs={roundTripFeeBps:0,slippageBps:1,fundingBps:0,costEvidenceId:'fixture:explicit-forex-cost-scenario'};
  await row(db,'select save_strategy_gpt_configuration($1,$2,true,$3)',[owner,before.version,JSON.stringify(costs)]);
  await db.exec("delete from hashibot_private.ai_market_rights;update ai_generation_budget_policy set enabled=false");
  const saved=(await row(db,'select save_strategy_gpt_configuration($1,$2,false,null) r',[owner,before.version+1])).r.program;
  assert.equal(saved.strategy_gpt_enabled,false);assert.deepEqual(saved.strategy_gpt_forex_costs,costs);
  for(const key of ['scalp_enabled','intraday_enabled','swing_enabled','daily_generation_limit','max_output_tokens'])assert.deepEqual(saved[key],before[key]);
  const afterBudget=await row(db,'select * from ai_generation_budget_policy');
  for(const key of ['daily_cost_cap_microusd','period_cost_cap_microusd','daily_token_cap','period_token_cap'])assert.deepEqual(afterBudget[key],budget[key]);
  const migration=await readFile('supabase/migrations/20261218181051_strategy_gpt_context_authority.sql','utf8');
  const repair=migration.split('-- BEGIN_PUBLIC_CONDITIONAL_OFF_REPAIR')[1].split('-- END_PUBLIC_CONDITIONAL_OFF_REPAIR')[0].replace(/clock_timestamp\(\)/g,'public.fixture_ai_now()');
  await db.exec("update telegram_channel_content_policy set content=jsonb_set(content,'{conditional_setups}','true') where audience in('FREE','VIP_CRYPTO','VIP_FOREX_GOLD')");
  const rooms=(await db.query('select audience,content,version from telegram_channel_content_policy order by audience')).rows as any[];
  await db.exec(repair);
  const off=(await db.query('select audience,content,version from telegram_channel_content_policy order by audience')).rows as any[];
  for(let i=0;i<rooms.length;i++)assert.deepEqual(off[i],rooms[i].audience==='ADMIN'?rooms[i]:{...rooms[i],version:rooms[i].version+1,content:{...rooms[i].content,conditional_setups:false}});
  assert.equal((await row(db,"select count(*) n from hashibot_private.telegram_content_discard_before where audience in('FREE','VIP_CRYPTO','VIP_FOREX_GOLD') and category='conditional_setups' and discarded_at=fixture_ai_now()")).n,3);
  await db.exec(repair);assert.deepEqual((await db.query('select audience,content,version from telegram_channel_content_policy order by audience')).rows,off);
 }finally{await db.close();}
});

test('a delayed but economic source entry publishes for ninety seconds after its actual quote within the five-minute source window',async()=>{
 const db=await createStrategyDatabase();try{
  const p=await strategyPacket(db),context=await completeContext(db,p),createdAt=p.candidate.confirmedAt+150000;
  p.book.at=createdAt;p.quote.observedAt=createdAt;
  p.admission={...admitStrategyCandidate(p.candidate,p.quote,p.policy,createdAt),marketEvidence:p.book};
  await db.query("select set_config('fixture.ai.now',$1,false)",[new Date(createdAt).toISOString()]);
  await recordCandidate(db,p,context);const plan=await planPacket(p,context,createdAt);
  assert.equal(plan.plan.provenance.generatedAt,context.response.generatedAt);
  assert.equal(plan.plan.collaboration!.candidateCreatedAt,new Date(createdAt).toISOString());
  assert.equal((await admit(db,p.candidate.id,plan)).allowed,true);
  await db.query("select set_config('fixture.ai.now',$1,false)",[new Date(createdAt+60000).toISOString()]);
  assert.equal((await row(db,"select ai_opportunity_publication_truth($1,'vip_crypto') r",[plan.event.id])).r.allowed,true);
  await db.query("select set_config('fixture.ai.now',$1,false)",[new Date(createdAt+95000).toISOString()]);
  assert.equal((await row(db,"select ai_opportunity_publication_truth($1,'vip_crypto') r",[plan.event.id])).r.reason,'STRATEGY_GPT_PUBLICATION_QUOTE_EXPIRED');
 }finally{await db.close();}
});

test('missing review decisions, invented invalidation prices, and unpaid responses cannot authorize context; empty genuine reviews complete as HOLD coverage',async()=>{
 const db=await createStrategyDatabase();try{
  const p=await strategyPacket(db),claim=(await row(db,'select begin_strategy_gpt_context($1,$2,$3,$4,$5,$6) r',p.args)).r;
  await assert.rejects(()=>row(db,'select finish_strategy_gpt_context($1,$2,$3,$4,null)',[claim.run.id,claim.run.claim_token,crypto.randomUUID(),JSON.stringify({})]),/PAID_RECEIPT_REQUIRED/);
  const paid=(await row(db,"select reserve_ai_generation($1,'ai_opportunity_generation','CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6.2-sol','deep',20000,512) r",['ai-opportunity:'+p.hash])).r;
  await db.query("select settle_ai_generation($1,$2,'SUCCEEDED','gpt-6.2-sol','resp-context-fixture','req-context-fixture',100,250,350,0,0,0,500,null)",[paid.generation_id,paid.reservation_token]);
  const review:any={symbol:p.candidate.symbol,sourceIdentity:p.candidate.source.identity,market:'crypto',regime:'TREND_UP',allowedSides:['buy'],allowedFamilies:['BREAKOUT_RETEST'],allowedTracks:['SCALP'],rank:1,reason:'Observed source stays above the range.',evidenceIds:[p.observation.id],invalidateBelow:null,invalidateAbove:null};
  const response:any={generationId:paid.generation_id,responseId:'resp-context-fixture',model:'gpt-6.2-sol',generatedAt:new Date(now).toISOString(),inputHash:p.hash,requestKey:'ai-opportunity:'+p.hash,promptVersion:'strategy-gpt-context/v1',reviews:[review]};
  const finish=()=>row(db,'select finish_strategy_gpt_context($1,$2,$3,$4,null) r',[claim.run.id,claim.run.claim_token,paid.generation_id,JSON.stringify(response)]);
  await assert.rejects(finish,/REVIEW_INVALID/);
  review.decision='APPROVE';review.invalidateBelow=99.123456;
  await assert.rejects(finish,/INVALIDATION_UNOBSERVED/);
  response.reviews=[];
  assert.equal((await finish()).r.state,'COMPLETE');
  assert.equal((await row(db,'select hashibot_private.strategy_gpt_context_decision($1,$2,$3,fixture_ai_now()) r',[claim.run.id,JSON.stringify(p.candidate),p.candidate.referenceEntry])).r.decision,'HOLD');
 }finally{await db.close();}
});

test('configured generic Forex uses its real bid/ask source and explicit costs, accepts a fresh pre-assembly tick, and does not depend on Bybit rights',async()=>{
 const db=await createStrategyDatabase();try{
  const before=await row(db,'select version from ai_opportunity_program');
  const costs={roundTripFeeBps:0,slippageBps:1,fundingBps:0,costEvidenceId:'fixture:explicit-forex-cost-scenario'};
  await row(db,'select save_strategy_gpt_configuration($1,$2,true,$3)',[owner,before.version,JSON.stringify(costs)]);
  await db.exec("update ai_opportunity_program set enabled_markets=array['crypto','forex'];update ai_opportunity_roster set enabled=true where symbol='EURUSD';update telegram_audience_configuration set enabled=true,chat_id='23456',bot_permission_verified_at=fixture_ai_now() where audience='VIP_FOREX_GOLD';delete from hashibot_private.ai_market_rights;");
  const p=await strategyPacket(db),source={source:'SIGNAL_FOREX_READER' as const,provider:'OANDA',identity:'fixture:oanda:bid',priceBasis:'BID'};
  const fx=(frame:'5m'|'1h')=>{
   const o=strategyObservation('BTCUSDT',frame),facts={...o.facts};
   for(const k of ['lastClose','previousClose','rangeHigh','rangeLow','mean20','atr14'] as const)facts[k]=facts[k]/100;
   facts.mean50=facts.mean50===null?null:facts.mean50/100;
   return {...o,...source,id:`scanner:SIGNAL_FOREX_READER:EURUSD:${frame}:${o.closedAt}`,symbol:'EURUSD',sourceSymbol:'EURUSD',channel:'vip_forex_gold' as const,
    bars:o.bars.map(b=>({...b,open:b.open/100,high:b.high/100,low:b.low/100,close:b.close/100})),facts};
  };
  const observation=fx('5m'),candidate=discoverStrategyCandidates(observation,{now,tracks:['SCALP']}).candidates.find(c=>c.strategyId==='BREAKOUT_RETEST')!;
  const input=await buildStrategyContextInput([observation,fx('1h')],p.program,{consumerCatalog:p.catalog,consumerScopes:[{profileId:'SIGNAL_FOREX',symbols:['EURUSD']}]},now),hash=await aiOpportunityHash(input);
  const quote={sourceSymbol:'EURUSD',provider:source.provider,identity:source.identity,priceBasis:source.priceBasis,observedAt:now-5000,bid:candidate.referenceEntry,ask:candidate.referenceEntry+0.00001,tickSize:0.00001};
  const policy={...costs,spreadReserveFraction:0,minimumNetRewardR:1,maximumSpreadBps:10,maximumAdverseAtr:0.5,quoteMaxAgeMs:30000};
  const admission={...admitStrategyCandidate(candidate,quote,policy,now),marketEvidence:null};assert.equal(admission.eligible,true,JSON.stringify(admission));
  const packet={...p,observation,candidate,input,hash,args:[hash,hash,JSON.stringify(input),canonicalAiValue(input),p.program.version,canonicalAiValue(input)],quote,policy,admission} as any;
  const context=await completeContext(db,packet);await recordCandidate(db,packet,context);
  const plan=await strategyOpportunityPlan(candidate,observation,admission,context.run as any,context.review,p.program,p.catalog,now);
  const costProof={schema:'strategy-gpt-cost-proof/v1' as const,candidateHash:await strategyCandidateHash(candidate),...costs,spreadReserveFraction:0,minimumNetRewardR:1};
  const state=initialStrategyGptOpportunityState(plan,{source:{...source,sourceSymbol:'EURUSD'},observedAt:new Date(quote.observedAt).toISOString(),bid:quote.bid,ask:quote.ask},costProof,now);
  const event={id:plan.id+':ACTIVE:'+quote.observedAt,opportunityId:plan.id,planHash:plan.provenance.planHash,type:'ACTIVE',at:new Date(quote.observedAt).toISOString(),price:state.entryPrice,reason:'Configured source quote and explicit costs are proved.',stateVersion:1};
  const unsigned=structuredClone(plan);unsigned.provenance.planHash='';
  const result=await admit(db,candidate.id,{plan,state,event,canonical:canonicalAiValue(unsigned)});
  assert.equal(result.allowed,true,JSON.stringify(result));
  assert.equal((await row(db,"select hashibot_private.ai_slots('vip_forex_gold',hashibot_private.ai_day()) n")).n,1);
  assert.equal((await row(db,"select hashibot_private.ai_slots('vip_crypto',hashibot_private.ai_day()) n")).n,0);
  assert.equal((await row(db,"select ai_opportunity_publication_truth($1,'vip_forex_gold') r",[event.id])).r.allowed,true);
 }finally{await db.close();}
});

test('the server verifies the exact intraday half exit and preserves the original comparison',async()=>{
 const db=await createStrategyDatabase();try{
  await db.exec(await readFile('supabase/migrations/20261220001500_strategy_intraday_runner.sql','utf8'));
  await db.exec("update ai_opportunity_program set intraday_enabled=true,frames=array['5m','15m','1h']");
  const p=await strategyPacket(db,'BTCUSDT',now,'15m'),c=await completeContext(db,p);
  await recordCandidate(db,p,c);
  const packet=await planPacket(p,c),plan=packet.plan;
  assert.equal(plan.tp2,p.candidate.tp1);
  assert.equal(plan.tp1,102.2);
  assert.deepEqual(plan.management,{kind:'TP1_THEN_RUNNER',tp1Fraction:0.5,breakEvenAfterTp1:true});
  const valid=async(value:unknown)=>(await row(db,"select hashibot_private.strategy_gpt_plan_receipt_valid($1,false) ok",[JSON.stringify(value)])).ok;
  assert.equal(await valid(plan),true);
  await db.exec(await readFile('supabase/migrations/20261220010000_strategy_track_spacing.sql','utf8'));
  assert.equal(await valid(plan),true,'legacy intraday plans survive the spacing upgrade');
  for(const change of [{tp1:plan.tp1+0.001},{tp2:plan.tp2+1},{stop:plan.stop+0.01},
   {management:{...plan.management,tp1Fraction:0.2}},{management:{...plan.management,breakEvenAfterTp1:false}},
   {decision:{...plan.decision,rewardR:100}}])assert.equal(await valid({...plan,...change}),false);
  const result=await admit(db,p.candidate.id,packet);
  assert.equal(result.allowed,true,JSON.stringify(result));
  assert.equal((await row(db,"select ai_opportunity_publication_truth($1,'vip_crypto') r",[packet.event.id])).r.allowed,true);
  assert.equal((await row(db,'select candidate from hashibot_private.strategy_gpt_candidates where candidate_key=$1',[p.candidate.id])).candidate.management.kind,'FULL_TARGET');
 }finally{await db.close();}
});

test('SQL binds the exact track, family and side to the paid review without granting crossed permissions',async()=>{
 const db=await createStrategyDatabase();try{
  const fix=await readFile('supabase/migrations/20261220032000_paired_strategy_context.sql','utf8');
  await db.exec(fix.split('-- Preserve earlier cutoffs')[0]+'commit;');
  const p=await strategyPacket(db);
  p.input.setupPolicy={holdBars:{SCALP:12,INTRADAY:16,SWING:48},structure:[]};
  p.hash=await aiOpportunityHash(p.input);
  p.args=[p.hash,p.hash,JSON.stringify(p.input),canonicalAiValue(p.input),p.program.version,canonicalAiValue(p.input)];
  const c=await completeContext(db,p,'APPROVE',[p.candidate.track+':BREAKOUT_RETEST:sell']);
  const result=(await row(db,'select hashibot_private.strategy_gpt_context_decision($1,$2,$3,fixture_ai_now()) r',[c.run.id,JSON.stringify(p.candidate),p.admission.entryPrice])).r;
  assert.equal(result.reason,'STRATEGY_CONTEXT_COMBINATION_HELD');
  await assert.rejects(()=>recordCandidate(db,p,c));
 }finally{await db.close()}
});
