import assert from 'node:assert/strict';
import test from 'node:test';
import type {PGlite} from '@electric-sql/pglite';
import {createAiOpportunityDatabase,preProfileAiOpportunityEvidenceScope} from '../aiPolicy/aiOpportunity.database.fixtures.ts';
import {iso,bar,feed,opportunityResponse,opportunityConsumerOptions} from '../aiPolicy/aiOpportunity.fixtures.ts';
import {buildAiOpportunityInput,opportunityPlansFromResponse,type AiOpportunityPolicy} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {aiOpportunityHash,canonicalAiValue} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {advanceAiOpportunity,initialAiOpportunityState} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {scannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import {AI_SPOT_IDENTITY,AI_SPOT_BASIS} from '../../supabase/functions/_shared/ai-opportunity-feed.ts';
import {projectSubscriberMediaCard} from '../../supabase/functions/_shared/subscriber-media-card.ts';
import {owner} from './contentPolicy.database.fixtures.ts';
import {installAdminStopPresentation} from './adminStopPolicy.database.fixtures.ts';

const row=async(db:PGlite,sql:string,args:unknown[]=[]) => (await db.query<any>(sql,args)).rows[0];
for(const terminal of ['TP2','SL'] as const)test(`AI ${terminal} image uses actual source/activation SQL with public watches disabled`,async()=>{
 const base=Math.floor(Date.now()/300_000)*300_000-1_200_000,initial=base+10_000;
 const db=await createAiOpportunityDatabase({now:iso(initial)});try{
  await installAdminStopPresentation(db,{frozenClock:true});
  await db.exec('update phase_o_agent_configurations set enabled=true,monthly_budget_units=40000000;');
  await db.query('update ai_generation_model_prices set valid_until=$1',[iso(initial+86_400_000)]);
  await db.query('select save_ai_generation_budget($1,true,5000000,80000000,2000000,40000000,$2,$3)',[owner,iso(initial-86_400_000),iso(initial+2_592_000_000)]);
  await db.query('select save_ai_opportunity_program($1,1,$2)',[owner,JSON.stringify({mode:'PUBLISH',valid_until:iso(initial+86_400_000),free_sample_every:1,min_interval_seconds:60,timeout_ms:8000,max_output_tokens:512})]);
  const stored=await row(db,'select * from ai_opportunity_program');
  const policy={...stored,approved_at:new Date(stored.approved_at).toISOString(),valid_until:new Date(stored.valid_until).toISOString()} as AiOpportunityPolicy;
  const observation=scannerObservation('BTCUSDT','vip_crypto','5m',Array.from({length:60},(_,i)=>bar(base-(59-i)*300_000,99,102,98,100)),{source:'BINANCE_SPOT_KLINES',provider:'BINANCE',identity:AI_SPOT_IDENTITY,url:AI_SPOT_IDENTITY,priceBasis:AI_SPOT_BASIS},[],initial)!;
  const input=await buildAiOpportunityInput([observation],policy,initial,{requested:1,failed:[],...opportunityConsumerOptions()});
  const source=preProfileAiOpportunityEvidenceScope(input),inputHash=await aiOpportunityHash(input),sourceHash=await aiOpportunityHash(source);
  const claim=(await row(db,'select begin_ai_opportunity_generation($1,$2,$3,$4,$5,$6) r',[inputHash,sourceHash,JSON.stringify(input),canonicalAiValue(input),policy.version,canonicalAiValue(source)])).r;
  const paid=(await row(db,"select reserve_ai_generation($1,'ai_opportunity_generation','CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6.2-sol','deep',20000,512) r",['ai-opportunity:'+inputHash])).r;
  const response=await opportunityResponse(input,{generationId:paid.generation_id});
  await db.query("select settle_ai_generation($1,$2,'SUCCEEDED','gpt-6.2-sol','resp-fixture','req-fixture',100,250,350,0,0,0,500,null)",[paid.generation_id,paid.reservation_token]);
  const [plan]=await opportunityPlansFromResponse(input,response,initial),unsigned=structuredClone(plan);unsigned.provenance.planHash='';
  await db.query('select finish_ai_opportunity_generation($1,$2,$3,$4,$5,null)',[claim.run.id,claim.run.claim_token,paid.generation_id,JSON.stringify([{plan,canonical:canonicalAiValue(unsigned),source_canonical:canonicalAiValue(input.observations[0])}]),JSON.stringify(response)]);
  await db.query('select publish_ai_opportunity_events($1)',[plan.id]);
  assert((await db.query<any>('select status,last_error from signal_publication_work')).rows.every(w=>w.status==='suppressed'&&w.last_error==='TELEGRAM_CONTENT_MUTED:conditional_setups'));
  await db.exec('update subscriber_media_settings set enabled=true;');
  async function advance(prior:ReturnType<typeof initialAiOpportunityState>,at:number,candle:ReturnType<typeof bar>,entry?:number){
   await db.query("select set_config('fixture.ai.now',$1,false)",[iso(at)]);
   const next=advanceAiOpportunity(plan,prior,feed(plan,at,[candle],entry),at);
   await db.query('select advance_ai_opportunity($1,$2,$3,$4,$5)',[plan.id,plan.provenance.planHash,prior.version,JSON.stringify(next.state),JSON.stringify(next.events)]);
   await db.query('select publish_ai_opportunity_events($1)',[plan.id]);return next;
  }
  async function delivered(eventId:string,message:string,destination='vip_crypto'){
   const work=await row(db,'select * from signal_publication_work where event_key=$1',['ai-opportunity:'+eventId+':'+destination]);
   assert.notEqual(work.status,'suppressed',work.last_error);
   await db.query("update signal_publication_work set status='processing',lease_token=gen_random_uuid(),lease_expires_at=fixture_ai_now()+interval '5 minutes' where id=$1",[work.id]);
   const checked=(await row(db,'select hashibot_private.telegram_work_content_policy(w,true) r from signal_publication_work w where id=$1',[work.id])).r;
   assert.equal(checked.allowed,true,JSON.stringify(checked));
   await db.query("insert into canonical_telegram_delivery_parts(publication_work_id,message_part,state,telegram_message_id,telegram_chat_id) values($1,0,'DELIVERED',$2,$3)",[work.id,message,destination==='admin'?'-1009876543210':'-1001234567890']);
   await db.query("update signal_publication_work set status='sent' where id=$1",[work.id]);return work;
  }
  const active=await advance(initialAiOpportunityState(plan),base+310_000,bar(base+300_000),101);
  await delivered(active.events.find(e=>e.type==='ACTIVE')!.id,'700');
  let end;
  if(terminal==='TP2'){
   const first=await advance(active.state,base+610_000,bar(base+600_000,101,106,100,105));
   await delivered(first.events.find(e=>e.type==='TP1')!.id,'701');
   end=await advance(first.state,base+910_000,bar(base+900_000,106,111,105,110));
  }else end=await advance(active.state,base+610_000,bar(base+600_000,101,102,94,95));
  const result=end.events.find(e=>e.type===terminal)!;assert(result);
  const destination=terminal==='SL'?'admin':'vip_crypto';
  const resultWork=await delivered(result.id,'702',destination);
  if(terminal==='SL'){
   const publicWork=(await db.query<any>('select destination,status,last_error from signal_publication_work where entity_id=$1 and destination<>\'admin\'',[resultWork.entity_id])).rows;
   assert(publicWork.length>0);assert(publicWork.every(w=>w.status==='suppressed'&&w.last_error==='TELEGRAM_STOP_OUTCOME_ADMIN_ONLY'));
   const proof=(await row(db,'select canonical_admin_stop_source($1) r',[resultWork.id])).r;
   assert.equal(proof.allowed,true,JSON.stringify(proof));assert.equal(proof.source_signal_receipt.message_id,'700');
   const truth=(await row(db,"select ai_opportunity_publication_truth($1,'admin') r",[result.id])).r;
   assert.equal(truth.allowed,true,JSON.stringify(truth));assert.equal(truth.plan.id,plan.id);assert.equal(truth.event.type,'SL');
  }
  const image=await row(db,'select * from subscriber_lifecycle_media where publication_work_id=$1',[resultWork.id]);
  assert(image?.id,JSON.stringify(await row(db,'select subscriber_media_error from signal_publication_work where id=$1',[resultWork.id])));assert.equal(image.state,'PENDING');assert.equal(image.parent_message_id,terminal==='SL'?'702':'700');
  assert.equal(image.destination,destination);
  if(terminal==='SL'){assert.equal(image.parent_delivery_id,image.text_delivery_id);assert.equal(image.source_snapshot.source_signal_receipt.message_id,'700');}
  assert.equal(projectSubscriberMediaCard(image.source_snapshot,destination).outcome,terminal==='SL'?'STOP':'TP2');
  const forged=structuredClone(image.source_snapshot);forged.ai_origin.event.price+=1;
  assert.equal((await row(db,"select hashibot_private.subscriber_tp1_media_eligible($1,$2,null) r",[JSON.stringify(forged),destination])).r,false);
  await db.query("update telegram_audience_configuration set chat_id='-1009999999999' where audience=$1",[terminal==='SL'?'ADMIN':'VIP_CRYPTO']);
  assert.equal((await row(db,"select hashibot_private.subscriber_tp1_media_eligible($1,$2,null) r",[JSON.stringify(image.source_snapshot),destination])).r,false);
 }finally{await db.close();}
});
