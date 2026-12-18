import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync,readdirSync} from 'node:fs';
import type {PGlite} from '@electric-sql/pglite';
import {createAiOpportunityDatabase,preProfileAiOpportunityEvidenceScope} from '../aiPolicy/aiOpportunity.database.fixtures.ts';
import {iso,bar,opportunityResponse,opportunityConsumerOptions} from '../aiPolicy/aiOpportunity.fixtures.ts';
import {buildAiOpportunityInput,opportunityPlansFromResponse,type AiOpportunityPolicy} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {aiOpportunityHash,canonicalAiValue} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {scannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import {AI_SPOT_IDENTITY,AI_SPOT_BASIS} from '../../supabase/functions/_shared/ai-opportunity-feed.ts';
import {installAdminStopPresentation} from './adminStopPolicy.database.fixtures.ts';
import {owner} from './contentPolicy.database.fixtures.ts';

const rows=async(db:PGlite,sql:string,args:unknown[]=[]) => (await db.query<any>(sql,args)).rows;
const row=async(db:PGlite,sql:string,args:unknown[]=[]) => (await rows(db,sql,args))[0];
const destinations=['vip_crypto','vip_forex_gold','free'];
const base=Math.floor(Date.now()/300000)*300000-1200000,initial=base+10000;

async function eventWork(db:PGlite,destination:string,type='WATCH',createdAt?:string){
 const source=crypto.randomUUID(),work=crypto.randomUUID();
 await db.query("insert into canonical_lifecycle_events(id,event_key,event_type,event_version,occurred_at,payload) values($1,$2,'AI_OPPORTUNITY',1,fixture_ai_now(),$3)",
  [source,'restoration:'+source,JSON.stringify({event_type:type})]);
 await db.query("insert into signal_publication_work(id,entity_type,entity_id,event_key,event_type,event_version,destination,status,created_at) values($1,'lifecycle_event',$2,$3,'AI_OPPORTUNITY',1,$4,'pending',coalesce($5::timestamptz,clock_timestamp()))",
  [work,source,'restoration:'+source+':'+destination,destination,createdAt??null]);
 return work;
}

async function qualifiedWatch(db:PGlite){
 await db.exec('update phase_o_agent_configurations set enabled=true,monthly_budget_units=40000000;');
 await db.query('update ai_generation_model_prices set valid_until=$1',[iso(initial+86400000)]);
 await db.query('select save_ai_generation_budget($1,true,5000000,80000000,2000000,40000000,$2,$3)',[owner,iso(initial-86400000),iso(initial+2592000000)]);
 await db.query('select save_ai_opportunity_program($1,1,$2)',[owner,JSON.stringify({mode:'PUBLISH',valid_until:iso(initial+86400000),free_sample_every:1,min_interval_seconds:60,timeout_ms:8000,max_output_tokens:512})]);
 const saved=await row(db,'select * from ai_opportunity_program');
 const policy={...saved,approved_at:iso(new Date(saved.approved_at).getTime()),valid_until:iso(new Date(saved.valid_until).getTime())} as AiOpportunityPolicy;
 const observation=scannerObservation('BTCUSDT','vip_crypto','5m',Array.from({length:60},(_,i)=>bar(base-(59-i)*300000,99,102,98,100)),
  {source:'BINANCE_SPOT_KLINES',provider:'BINANCE',identity:AI_SPOT_IDENTITY,url:AI_SPOT_IDENTITY,priceBasis:AI_SPOT_BASIS},[],initial)!;
 const input=await buildAiOpportunityInput([observation],policy,initial,{requested:1,failed:[],...opportunityConsumerOptions()});
 const scope=preProfileAiOpportunityEvidenceScope(input),inputHash=await aiOpportunityHash(input),sourceHash=await aiOpportunityHash(scope);
 const claim=(await row(db,'select begin_ai_opportunity_generation($1,$2,$3,$4,$5,$6) r',[inputHash,sourceHash,JSON.stringify(input),canonicalAiValue(input),policy.version,canonicalAiValue(scope)])).r;
 const paid=(await row(db,"select reserve_ai_generation($1,'ai_opportunity_generation','CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6.2-sol','deep',20000,512) r",['ai-opportunity:'+inputHash])).r;
 const response=await opportunityResponse(input,{generationId:paid.generation_id});
 await db.query("select settle_ai_generation($1,$2,'SUCCEEDED','gpt-6.2-sol','resp-fixture','req-fixture',100,250,350,0,0,0,500,null)",[paid.generation_id,paid.reservation_token]);
 const [plan]=await opportunityPlansFromResponse(input,response,initial),unsigned=structuredClone(plan);unsigned.provenance.planHash='';
 await db.query('select finish_ai_opportunity_generation($1,$2,$3,$4,$5,null)',[claim.run.id,claim.run.claim_token,paid.generation_id,
  JSON.stringify([{plan,canonical:canonicalAiValue(unsigned),source_canonical:canonicalAiValue(input.observations[0])}]),JSON.stringify(response)]);
 await db.query('select publish_ai_opportunity_events($1)',[plan.id]);
 return plan;
}

test('restoring public watches admits fresh qualified work without replaying muted watches or publishing stops',async()=>{
 const db=await createAiOpportunityDatabase({now:iso(initial)});try{
  await installAdminStopPresentation(db,{frozenClock:true});
  const priorPolicies=await rows(db,'select * from telegram_channel_content_policy order by audience');
  const priorCutoffs=await rows(db,'select * from hashibot_private.telegram_content_discard_before order by audience,category');
  const old=await Promise.all(destinations.map(destination=>eventWork(db,destination)));
  for(const id of old){
   const work=await row(db,'select * from signal_publication_work where id=$1',[id]);
   assert.equal(work.status,'suppressed');assert.equal(work.last_error,'TELEGRAM_CONTENT_MUTED:conditional_setups');
  }
  // Recovery changes the delivery switch only; it never rewrites old queue
  // statuses, pause boundaries, source qualification or stop routing.
  const migrations=readdirSync('supabase/migrations').filter(name=>name.endsWith('_restore_clear_watch_posts.sql'));
  assert.equal(migrations.length,1);
  await db.exec(readFileSync('supabase/migrations/'+migrations[0],'utf8'));
  assert.deepEqual(await rows(db,'select * from hashibot_private.telegram_content_discard_before order by audience,category'),priorCutoffs);
  for(const prior of priorPolicies){
   const policy=await row(db,'select * from telegram_channel_content_policy where audience=$1',[prior.audience]);
   assert.deepEqual(policy.content,prior.audience==='ADMIN'?prior.content:{...prior.content,conditional_setups:true});
   assert.equal(policy.version,prior.version+(prior.audience==='ADMIN'?0:1));
   assert.equal(policy.enabled,prior.enabled);assert.equal(policy.tp1_image_daily_cap,prior.tp1_image_daily_cap);
  }
  for(const id of old){
   await db.query("update signal_publication_work set status='pending',last_error=null where id=$1",[id]);
   const work=await row(db,'select status,last_error from signal_publication_work where id=$1',[id]);
   assert.equal(work.status,'suppressed');assert.equal(work.last_error,'TELEGRAM_CONTENT_MUTED:conditional_setups');
  }
  for(const destination of destinations){
   const stale=await eventWork(db,destination,'WATCH',iso(initial-1000));
   assert.equal((await row(db,'select status from signal_publication_work where id=$1',[stale])).status,'suppressed');
   const fresh=await eventWork(db,destination);
   assert.equal((await row(db,'select status from signal_publication_work where id=$1',[fresh])).status,'pending');
   const check=(await row(db,'select hashibot_private.telegram_work_content_policy(w,true) r from signal_publication_work w where id=$1',[fresh])).r;
   assert.equal(check.allowed,false,'opening a content switch cannot substitute for source proof');
  }
  const plan=await qualifiedWatch(db);
  const actual=await rows(db,"select w.*,hashibot_private.telegram_work_content_policy(w,true) proof from signal_publication_work w join canonical_lifecycle_events e on e.id=w.entity_id where e.payload->>'opportunity_id'=$1",[plan.id]);
  assert.deepEqual(actual.map(w=>w.destination).sort(),['free','vip_crypto']);
  assert(actual.every(w=>w.status==='pending'&&w.proof.allowed===true));
  // The content toggle does not grant a Free sample when its qualification is absent.
  await db.query('delete from vip_free_samples where setup_id=$1',['ai-opportunity:'+plan.id]);
  const free=(await row(db,"select hashibot_private.telegram_work_content_policy(w,true) r from signal_publication_work w where id=$1",[actual.find(w=>w.destination==='free').id])).r;
  assert.equal(free.allowed,false);
  assert.equal((await row(db,'select free_sample_every from ai_opportunity_program')).free_sample_every,1);
  for(const destination of destinations){
   const stopped=await eventWork(db,destination,'SL');
   const work=await row(db,'select * from signal_publication_work where id=$1',[stopped]);
   assert.equal(work.status,'suppressed');assert.equal(work.last_error,'TELEGRAM_STOP_OUTCOME_ADMIN_ONLY');
   assert.equal((await row(db,"select status from signal_publication_work where entity_id=$1 and destination='admin'",[work.entity_id])).status,'pending');
  }
 }finally{await db.close();}
});
