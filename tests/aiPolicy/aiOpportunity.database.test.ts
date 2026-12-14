import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {PGlite} from '@electric-sql/pglite';
import {createAiOpportunityDatabase,preProfileAiOpportunityEvidenceScope} from './aiOpportunity.database.fixtures.ts';
import {SOURCE_AT,iso,observation,opportunityResponse,opportunityConsumerOptions,bar,feed} from './aiOpportunity.fixtures.ts';
import {buildAiOpportunityInput,opportunityPlansFromResponse,type AiOpportunityPolicy} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {aiOpportunityHash,canonicalAiValue} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {initialAiOpportunityState,advanceAiOpportunity} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {owner,customer} from '../telegram/contentPolicy.database.fixtures.ts';
import {projectSubscriberMediaCard} from '../../supabase/functions/_shared/subscriber-media-card.ts';
import {scannerReviewInput,scannerReviewBatchKey,validateScannerAiOutput,type ScannerAiPolicy} from '../../supabase/functions/_shared/scanner-ai-review.ts';
import {vipCandidate} from '../../supabase/functions/_shared/vip-engine/unified-arbitration.ts';
import {AI_DEFAULT_CONSUMER_CATALOG} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
const initialNow=SOURCE_AT+10000;
async function row<T=any>(db:PGlite,sql:string,args:any[]=[]):Promise<T>{return (await db.query<T>(sql,args)).rows[0];}
async function setup(db:PGlite){
 await db.exec("update phase_o_agent_configurations set enabled=true,monthly_budget_units=40000000;update ai_generation_model_prices set valid_until='2031-01-01';");
 await db.query("select save_ai_generation_budget($1,true,5000000,80000000,2000000,40000000,'2030-01-01T00:00:00Z','2030-01-31T00:00:00Z')",[owner]);
 await db.query("select save_ai_opportunity_program($1,1,$2)",[owner,JSON.stringify({mode:'PUBLISH',valid_until:iso(initialNow+86400000),free_sample_every:1,min_interval_seconds:60,timeout_ms:8000,max_output_tokens:512})]);
}
async function prepared(db:PGlite){
 const p=await row<AiOpportunityPolicy>(db,'select * from ai_opportunity_program');
 const policy={...p,approved_at:new Date(p.approved_at!).toISOString(),valid_until:new Date(p.valid_until!).toISOString()};
 const input=await buildAiOpportunityInput([observation()],policy,initialNow,{requested:1,failed:[],...opportunityConsumerOptions()});
 const source=preProfileAiOpportunityEvidenceScope(input);
 const inputHash=await aiOpportunityHash(input),sourceKey=await aiOpportunityHash(source);
 const begin=()=>row(db,'select begin_ai_opportunity_generation($1,$2,$3,$4,$5,$6) result',[inputHash,sourceKey,JSON.stringify(input),canonicalAiValue(input),policy.version,canonicalAiValue(source)]).then(x=>x.result);
 return {input,source,inputHash,sourceKey,begin};
}
test('actual SQL binds paid receipts to immutable source plans, CAS transitions, room parents and owner-only controls',async()=>{
 const db=await createAiOpportunityDatabase({now:iso(initialNow)});try{
  assert.equal((await row(db,'select mode from ai_opportunity_program')).mode,'OFF');
  await assert.rejects(db.query('select save_ai_opportunity_program($1,1,$2)',[customer,JSON.stringify({mode:'OFF'})]),/ADMIN_AUTHORIZATION_REQUIRED/);
  await setup(db);await assert.rejects(db.query('select save_ai_opportunity_program($1,1,$2)',[owner,JSON.stringify({mode:'OFF'})]),/CHANGED_RELOAD/);
  const {input,source,inputHash,sourceKey,begin}=await prepared(db);
  await assert.rejects(db.query("select reserve_ai_generation('ai-opportunity:unclaimed','ai_opportunity_generation','CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6.2-sol','deep',20000,512)"),/ACTIVE_CLAIM_REQUIRED/);
  await assert.rejects(db.query('select begin_ai_opportunity_generation($1,$2,$3,$4,2,$5)',[inputHash,'0'.repeat(64),JSON.stringify(input),canonicalAiValue(input),canonicalAiValue(source)]),/SOURCE_KEY_INVALID/);
  const claimed=await begin();assert.equal(claimed.state,'CLAIMED');assert.equal((await begin()).state,'CACHED');
  const changedClock={...input,asOf:iso(initialNow+1000)};assert.equal((await row(db,'select begin_ai_opportunity_generation($1,$2,$3,$4,2,$5) result',[await aiOpportunityHash(changedClock),sourceKey,JSON.stringify(changedClock),canonicalAiValue(changedClock),canonicalAiValue(source)])).result.state,'CACHED');
  const reserved=(await row(db,"select reserve_ai_generation($1,'ai_opportunity_generation','CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6.2-sol','deep',20000,512) result",['ai-opportunity:'+inputHash])).result;
  const response=await opportunityResponse(input,{generationId:reserved.generation_id});
  await db.query("select settle_ai_generation($1,$2,'SUCCEEDED','gpt-6.2-sol','resp-fixture','req-fixture',100,250,350,0,0,0,500,null)",[reserved.generation_id,reserved.reservation_token]);
  const [plan]=await opportunityPlansFromResponse(input,response,initialNow),unsigned=structuredClone(plan);unsigned.provenance.planHash='';
  const item={plan,canonical:canonicalAiValue(unsigned),source_canonical:canonicalAiValue(input.observations[0])};
  const finish=(items:any[])=>row(db,'select finish_ai_opportunity_generation($1,$2,$3,$4,$5,null) result',[claimed.run.id,claimed.run.claim_token,reserved.generation_id,JSON.stringify(items),JSON.stringify(response)]);
  const tampered=structuredClone(item);tampered.plan.tp1=106;await assert.rejects(finish([tampered]),/PLAN_HASH_INVALID/);
  const done=(await finish([item])).result;assert.deepEqual(done.opportunity_ids,[plan.id]);assert.equal((await finish([item])).result.state,'CACHED');
  await assert.rejects(db.query("update ai_opportunity_plans set plan=jsonb_set(plan,'{stop}','94') where id=$1",[plan.id]),/SOURCE_IMMUTABLE/);
  await assert.rejects(db.query('delete from ai_opportunity_events where opportunity_id=$1',[plan.id]),/HISTORY_IMMUTABLE/);
  await db.query('select publish_ai_opportunity_events($1)',[plan.id]);
  assert.equal((await row(db,'select count(*)::int n from signal_publication_work')).n,2);
  const watch=(await row(db,"select id from ai_opportunity_events where opportunity_id=$1 and event_type='WATCH'",[plan.id])).id;
  assert.equal((await row(db,'select ai_opportunity_publication_truth($1,$2) result',[watch,'vip_crypto'])).result.allowed,true);
  assert.equal((await row(db,'select ai_opportunity_publication_truth($1,$2) result',[watch,'vip_forex_gold'])).result.allowed,false);
  const now=SOURCE_AT+300000+10000;await db.query("select set_config('fixture.ai.now',$1,false)",[iso(now)]);
  const advanced=advanceAiOpportunity(plan,initialAiOpportunityState(plan),feed(plan,now,[bar(SOURCE_AT+300000)],101),now);
  const save=()=>row(db,'select advance_ai_opportunity($1,$2,1,$3,$4) result',[plan.id,plan.provenance.planHash,JSON.stringify(advanced.state),JSON.stringify(advanced.events)]);
  assert.equal((await save()).result.state,'SAVED');assert.equal((await save()).result.state,'CONFLICT');
  await db.query('select publish_ai_opportunity_events($1)',[plan.id]);
  assert.equal((await row(db,'select ai_opportunity_publication_truth($1,$2) result',[watch,'vip_crypto'])).result.allowed,false);
  const active=advanced.events.find(e=>e.type==='ACTIVE')!;assert.equal((await row(db,'select ai_opportunity_publication_truth($1,$2) result',[active.id,'vip_crypto'])).result.allowed,true);
  const later=SOURCE_AT+600000+10000;await db.query("select set_config('fixture.ai.now',$1,false)",[iso(later)]);
  const reached=advanceAiOpportunity(plan,advanced.state,feed(plan,later,[bar(SOURCE_AT+600000,101,106,100,105)]),later);
  await db.query('select advance_ai_opportunity($1,$2,2,$3,$4)',[plan.id,plan.provenance.planHash,JSON.stringify(reached.state),JSON.stringify(reached.events)]);
  const tp1=reached.events[0];assert.equal((await row(db,'select ai_opportunity_publication_truth($1,$2) result',[tp1.id,'vip_crypto'])).result.reason,'AI_OPPORTUNITY_PARENT_UNDELIVERED');
  const work=await row(db,"select * from signal_publication_work where event_key=$1",['ai-opportunity:'+active.id+':vip_crypto']);
  await db.query("insert into canonical_telegram_delivery_parts(publication_work_id,message_part,state,telegram_message_id,telegram_chat_id)values($1,0,'DELIVERED','700','-1001234567890')",[work.id]);
  await db.query("update signal_publication_work set status='sent' where id=$1",[work.id]);
  assert.equal((await row(db,'select ai_opportunity_publication_truth($1,$2) result',[tp1.id,'vip_crypto'])).result.allowed,true);
  await db.exec('update subscriber_media_settings set enabled=true;');await db.query('select publish_ai_opportunity_events($1)',[plan.id]);
  const tpWork=await row(db,"select * from signal_publication_work where event_key=$1",['ai-opportunity:'+tp1.id+':vip_crypto']);
  await db.query("insert into canonical_telegram_delivery_parts(publication_work_id,message_part,state,telegram_message_id,telegram_chat_id)values($1,0,'DELIVERED','701','-1001234567890')",[tpWork.id]);await db.query("update signal_publication_work set status='sent' where id=$1",[tpWork.id]);
  const image=await row(db,'select * from subscriber_lifecycle_media where publication_work_id=$1',[tpWork.id]);assert.ok(image.id);assert.equal(image.state,'PENDING');
  assert.equal(projectSubscriberMediaCard(image.source_snapshot,'vip_crypto').outcome,'TP1');
  assert.equal((await row(db,'select count(*)::int n from subscriber_tp1_media_reservations')).n,1);
  await db.query("update signal_publication_work set status='sent' where id=$1",[tpWork.id]);assert.equal((await row(db,'select count(*)::int n from subscriber_lifecycle_media')).n,1);
  const claimedImage=await row(db,"select * from claim_subscriber_lifecycle_media('ai-source-fixture',1)");assert.equal(claimedImage.id,image.id);
  const admitted=(await row(db,"select begin_subscriber_media_send($1,$2,'phase-o-artifacts',$3,$4) result",[image.id,claimedImage.lease_token,'subscriber-media/'+image.id+'/'+'a'.repeat(64)+'.png','a'.repeat(64)])).result;assert.equal(admitted.allowed,true);
  assert.equal((await row(db,'select count(*)::int n from telegram_tp1_image_daily_slots')).n,1);
  await db.query("select finish_subscriber_media($1,$2,'UNCERTAIN',null,'fixture request outcome unknown',null)",[image.id,claimedImage.lease_token]);
  assert.equal((await row(db,'select count(*)::int n from telegram_tp1_image_daily_slots')).n,1);assert.equal((await db.query("select * from claim_subscriber_lifecycle_media('no-retry',1)")).rows.length,0);
  const forged=structuredClone(image.source_snapshot);forged.ai_origin.plan.tp1+=1;
  assert.equal((await row(db,"select hashibot_private.subscriber_tp1_media_eligible($1,'vip_crypto',null) eligible",[JSON.stringify(forged)])).eligible,false);
  await db.exec("update telegram_audience_configuration set chat_id='-1009999999999' where audience='VIP_CRYPTO'");
  assert.equal((await row(db,'select ai_opportunity_publication_truth($1,$2) result',[tp1.id,'vip_crypto'])).result.reason,'AI_OPPORTUNITY_PARENT_UNDELIVERED');
  for(const role of ['anon','authenticated'])assert.equal((await row(db,"select has_function_privilege($1,'public.advance_ai_opportunity(uuid,text,integer,jsonb,jsonb)','EXECUTE') allowed",[role])).allowed,false);
  // Even an accidentally mirrored legacy-shaped preview must not leak an AI
  // sample onto the customer website. A genuine older strategy preview remains.
  for(const [key,symbol]of [['ai-opportunity:'+plan.id,'BTCUSDT'],['vip-v1:fixture:ETHUSDT:LONG:1','ETHUSDT']]){
   const eventId=crypto.randomUUID(),workId=crypto.randomUUID();
   await db.query("insert into canonical_lifecycle_events(id,event_key,event_type,event_version,occurred_at,payload)values($1,$2,'VIP_FREE_SAMPLE',1,$3,$4)",[eventId,key+':FREE_PREVIEW',iso(initialNow-1000),JSON.stringify({kind:'PREVIEW',reference:eventId.slice(0,12),symbol,direction:'LONG'})]);
   await db.query("insert into signal_publication_work(id,entity_type,entity_id,event_type,event_version,destination,status)values($1,'lifecycle_event',$2,'VIP_FREE_SAMPLE',1,'free','sent')",[workId,eventId]);
   await db.query("insert into canonical_telegram_delivery_parts(publication_work_id,message_part,state,telegram_message_id,telegram_chat_id)values($1,0,'DELIVERED','900','-1003234567890')",[workId]);
   if(symbol==='ETHUSDT')await db.query("insert into vip_free_samples(sample_day,channel,setup_id,signal_event_id)values('2029-12-31','vip_crypto',$1,$2)",[key,eventId]);
  }
  await db.exec(`set fixture.viewer='${customer}';set fixture.role='authenticated';set role authenticated;`);
  assert.equal((await db.query('select * from ai_opportunity_plans')).rows.length,0);await assert.rejects(db.query('select ai_opportunity_overview()'),/ADMIN_AUTHORIZATION_REQUIRED/);
  assert.deepEqual((await db.query<{symbol:string}>('select * from my_crypto_free_sample()')).rows.map(r=>r.symbol),['ETHUSDT']);assert.equal((await db.query('select * from my_forex_free_sample()')).rows.length,0);
 }finally{await db.close();}
});
test('monthly allowance pacing charges uncertainty and handles the final Nairobi credit day without a reset',async()=>{
 const db=await createAiOpportunityDatabase({now:iso(initialNow)});try{
  await db.exec("update phase_o_agent_configurations set enabled=true,monthly_budget_units=1000000;update ai_generation_model_prices set valid_until='2031-01-01';");
  await db.query("select save_ai_generation_budget($1,true,50000,14000,1000000,2000000,'2029-12-31T21:00:00Z','2030-01-03T21:00:00Z')",[owner]);
  const reserve=(key:string)=>row(db,"select reserve_ai_generation($1,'market_intelligence','CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6.2-sol','deep',1000,128) result",[key]);
  const first=(await reserve('pace-a')).result;assert.equal(Number(first.reserved_cost_microusd),3780);
  await db.query("select settle_ai_generation($1,$2,'UNKNOWN',null,null,null,null,null,null,null,null,null,100,'AI_FIXTURE_UNKNOWN')",[first.generation_id,first.reservation_token]);
  await assert.rejects(reserve('pace-b'),/CREDIT_PERIOD_PACING_LIMIT/);
  await db.query("select set_config('fixture.ai.now','2030-01-03T20:59:59.999Z',false)");
  assert.ok((await reserve('last-day-a')).result.generation_id);assert.ok((await reserve('last-day-b')).result.generation_id);
  await assert.rejects(reserve('last-day-c'),/COST_CAP_EXHAUSTED|CREDIT_PERIOD_PACING_LIMIT/);
  await db.query("select set_config('fixture.ai.now','2030-01-03T21:00:00Z',false)");await assert.rejects(reserve('expired-period'),/CREDIT_PERIOD_INACTIVE/);
 }finally{await db.close();}
});
test('actual REVIEW SQL cannot publish a held candidate, changed levels, expired receipt or changed policy',async()=>{
 const db=await createAiOpportunityDatabase({now:iso(initialNow)});try{
  await setup(db);await db.query("select save_scanner_ai_review_policy($1,1,'REVIEW',12,2,24,300,8000,512,$2)",[owner,iso(initialNow+86400000)]);
  const stored=await row<ScannerAiPolicy>(db,'select * from scanner_ai_review_policy'),policy={...stored,approved_at:new Date(stored.approved_at!).toISOString(),valid_until:new Date(stored.valid_until!).toISOString()};
  const bars=Array.from({length:55},(_,i)=>bar(SOURCE_AT-(54-i)*900000,100,102,99,101));
  const ids=['vip-v1:CR-COMPRESSION:BTCUSDT:LONG:1','vip-v1:CR-COMPRESSION:ETHUSDT:LONG:1'];
  const cs=['BTCUSDT','ETHUSDT'].map((symbol,i)=>vipCandidate(ids[i],symbol,'vip_crypto','LONG','native',101,95,105,bars,{strategyId:'CR-COMPRESSION',frame:'15m',source:'BINANCE_SPOT_KLINES',regime:'Observed stable range',entryExpiresAt:initialNow+300000,management:'Original stop and named target',maximumHoldingSeconds:2700},AI_DEFAULT_CONSUMER_CATALOG));
  const input=scannerReviewInput(cs,{pipelineMode:'PUBLISH',now:initialNow,policy,catalog:AI_DEFAULT_CONSUMER_CATALOG}),key=await scannerReviewBatchKey(input,policy.version);
  const scannerRun=crypto.randomUUID();await db.query('insert into scanner_runs(id)values($1)',[scannerRun]);
  const claimed=(await row(db,"select begin_scanner_ai_review($1,$2,'PUBLISH',$3,$4) result",[key,scannerRun,policy.version,JSON.stringify(input)])).result;
  assert.equal(claimed.state,'CLAIMED');
  const g=(await row(db,"select reserve_ai_generation($1,'scanner_candidate_review','CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6.2-sol','deep',10000,512) result",['scanner-review:'+key])).result;
  await db.query("select settle_ai_generation($1,$2,'SUCCEEDED','gpt-6.2-sol','resp-review','req-review',100,250,350,0,0,0,500,null)",[g.generation_id,g.reservation_token]);
  const claim=(id:string)=>({text:'The supplied setup supports this decision while external context remains uncertain.',sourceIds:[id],factRefs:[]});
  const output={assessment:[claim('candidate:'+ids[0])],ranking:input.baselineOrder.map(candidateId=>({candidateId,reason:claim('candidate:'+candidateId)})),conflicts:[],researchSuggestions:[],uncertainties:[claim('coverage')],approvals:input.baselineOrder.map(candidateId=>({candidateId,decision:candidateId===ids[0]?'APPROVE':'HOLD',reason:claim('candidate:'+candidateId)}))};
  validateScannerAiOutput(output,input,2,'REVIEW');
  const finish=(out:unknown,winners:string[])=>row(db,'select finish_scanner_ai_review($1,$2,$3,$4,$5,$6,$7,null) result',[claimed.review.id,claimed.review.claim_token,g.generation_id,JSON.stringify(out),input.baselineOrder,winners,JSON.stringify({validation:'PASSED'})]);
  await assert.rejects(finish({...output,approvals:[]},[ids[0]]),/APPROVALS_REQUIRED/);await assert.rejects(finish(output,ids),/SELECTION_RECEIPT_INVALID/);
  const completed=(await finish(output,[ids[0]])).result;assert.equal(completed.status,'REVIEW_SELECTED');assert.deepEqual(completed.selected_order,[ids[0]]);assert.deepEqual(completed.selected_winners,[ids[0]]);
  const payload=(i:number)=>({setup_id:ids[i],channel:'vip_crypto',lifecycle:{signal_status:'CONFIRMED',parent_conditional_id:ids[i],symbol:cs[i].symbol,direction:'LONG',strategy_id:'CR-COMPRESSION',entry_price:101,sl:95,tp1:105}});
  const allowed=(p:unknown)=>row(db,"select ai_hybrid_strategy_publication_allowed('VIP_CONDITIONAL',$1,'vip_crypto') result",[JSON.stringify(p)]).then(r=>r.result);
  assert.equal((await allowed(payload(0))).allowed,true);assert.equal((await allowed(payload(1))).reason,'AI_HYBRID_CURRENT_APPROVAL_REQUIRED');
  const changed=payload(0);changed.lifecycle.sl=94;assert.equal((await allowed(changed)).allowed,false);
  assert.equal((await row(db,'select scanner_ai_review_overview() result')).result.day.generated,1);
  await db.query("select set_config('fixture.ai.now',$1,false)",[iso(initialNow+91000)]);assert.equal((await allowed(payload(0))).allowed,false);
  await db.query("select set_config('fixture.ai.now',$1,false)",[iso(initialNow)]);await db.query("select save_scanner_ai_review_policy($1,2,'OFF',12,2,24,300,8000,512,null)",[owner]);assert.equal((await allowed(payload(0))).reason,'AI_HYBRID_REVIEW_INACTIVE');
 }finally{await db.close();}
});
