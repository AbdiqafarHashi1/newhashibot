import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createStandardProfileDatabase,setupProfileSource,profileRow as row} from '../aiProvider/standardProfiles.database.fixtures.ts';
import {aiOpportunityHash,canonicalAiValue} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {aiOpportunityEvidenceScope,opportunityPlansFromResponse} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {initialAiOpportunityState} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {packet,now} from './gptFirst.fixtures.ts';
const migrations=['20261214082340_hourly_multi_timeframe_ai_discovery','20261218020100_bybit_originals','20261218020200_consumer_limits'];
async function fixture(){
 const db=await createStandardProfileDatabase();
 for(const m of migrations)await db.exec((await readFile('supabase/migrations/'+m+'.sql','utf8')).replace(/\b(?:clock_timestamp|now)\(\)/g,'public.fixture_ai_now()'));
 return db;
}
test('paused migration and actual SQL enforce ranked source admission, direct ACTIVE, conditional WATCH and idempotency',async()=>{
 const db=await fixture();try{
 assert.equal((await row(db,'select mode from ai_opportunity_program')).mode,'OFF');
 await setupProfileSource(db,'SHADOW');
 const p=await row(db,'select * from ai_opportunity_program');
 const {input,response}=await packet({...p,approved_at:p.approved_at.toISOString(),valid_until:p.valid_until.toISOString()});
 const scope=aiOpportunityEvidenceScope(input),hash=await aiOpportunityHash(input);
 const begin=async()=>(await row(db,'select begin_ai_opportunity_generation($1,$2,$3,$4,$5,$6) result',[hash,await aiOpportunityHash(scope),JSON.stringify(input),canonicalAiValue(input),input.policyVersion,canonicalAiValue(scope)])).result;
 const claim=await begin();assert.equal(claim.state,'CLAIMED');
 const reserved=(await row(db,"select reserve_ai_generation($1,'ai_opportunity_generation','CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6.2-sol','deep',20000,512) result",['ai-opportunity:'+hash])).result;
 await db.query("select settle_ai_generation($1,$2,'SUCCEEDED','gpt-6.2-sol','resp-fixture','req-fixture',100,250,350,0,0,0,500,null)",[reserved.generation_id,reserved.reservation_token]);
 response.generationId=reserved.generation_id;
 const plans=await opportunityPlansFromResponse(input,response,now);
 const items=plans.map((plan,i)=>{
  const unsigned=structuredClone(plan);unsigned.provenance.planHash='';
  const book=input.bybit![i].book;
  return {plan,canonical:canonicalAiValue(unsigned),source_canonical:canonicalAiValue(input.observations.find(o=>o.id===plan.source.observationId)),book,initial:initialAiOpportunityState(plan,book,now)};
 });
 const finish=async()=>(await row(db,'select finish_ai_opportunity_generation($1,$2,$3,$4,$5,null) result',[claim.run.id,claim.run.claim_token,reserved.generation_id,JSON.stringify(items),JSON.stringify(response)])).result;
 items[0].book.at-=20000;await assert.rejects(finish(),/IMMEDIATE_REFERENCE/);items[0].book.at+=20000;
 assert.equal((await finish()).state,'COMPLETE');assert.equal((await finish()).state,'CACHED');
 assert.deepEqual((await db.query('select event_type from ai_opportunity_events order by event_type')).rows,[{event_type:'ACTIVE'},{event_type:'WATCH'}]);
 }finally{await db.close();}
});
test('Nairobi slot locks are per room/account, retry safe, persist after closure and have no client grants',async()=>{
 const db=await fixture();try{
 const claim=async(k:string,id:string,bonus=false)=>(await row(db,'select hashibot_private.ai_take_slot($1,$2,$3,$4) ok',[k,id,k.startsWith('vip')?null:'decision'+id,bonus])).ok;
 const ids=Array.from({length:7},()=>crypto.randomUUID());
 for(const id of ids.slice(0,5))assert.equal(await claim('vip_crypto',id),true);
 assert.equal(await claim('vip_crypto',ids[0]),true);assert.equal(await claim('vip_crypto',ids[5]),false);
 assert.equal(await claim('vip_forex_gold',ids[5]),true);
 const a=crypto.randomUUID(),b=crypto.randomUUID();
 for(const id of ids.slice(0,3))assert.equal(await claim(a,id),true);
 assert.equal(await claim(a,ids[3],true),false);
 await db.query("update hashibot_private.ai_daily_admissions set state='CONFIRMED' where consumer=$1",[a]);
 assert.equal(await claim(a,ids[3]),false);assert.equal(await claim(b,ids[4]),true);
 assert.equal(await claim(a,ids[3],true),true);assert.equal(await claim(a,ids[6],true),false);
 assert.equal((await row(db,"select has_function_privilege('authenticated','hashibot_private.ai_take_slot(text,uuid,text,boolean)','EXECUTE') grant_ok")).grant_ok,false);
 await db.exec("select set_config('fixture.ai.now','2030-01-01T21:00:00Z',false)");
 assert.equal(await claim(a,ids[6]),true);assert.equal(await claim(a,ids[0]),false);assert.equal(await claim('vip_crypto',ids[5]),true);
 }finally{await db.close();}
});
