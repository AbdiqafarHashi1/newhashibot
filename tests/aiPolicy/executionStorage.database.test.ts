import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import type {PGlite} from '@electric-sql/pglite';
import {createAiOpportunityDatabase,preProfileAiOpportunityEvidenceScope} from './aiOpportunity.database.fixtures.ts';
import {SOURCE_AT,iso,observation,opportunityResponse,opportunityConsumerOptions} from './aiOpportunity.fixtures.ts';
import {buildAiOpportunityInput,opportunityPlansFromResponse,type AiOpportunityPolicy} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {aiOpportunityHash,canonicalAiValue} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {owner} from '../telegram/contentPolicy.database.fixtures.ts';

async function row<T=any>(db:PGlite,sql:string,args:unknown[]=[]):Promise<T>{return (await db.query<T>(sql,args)).rows[0];}
test('actual storage migration removes only future duplicate text while preserving source/hash gates, old history and paid plan completion',async()=>{
 const now=SOURCE_AT+10000,db=await createAiOpportunityDatabase({now:iso(now)});
 try{
  await db.exec("update phase_o_agent_configurations set enabled=true,monthly_budget_units=40000000;update ai_generation_model_prices set valid_until='2031-01-01';");
  await db.query("select save_ai_generation_budget($1,true,5000000,80000000,2000000,40000000,'2030-01-01T00:00:00Z','2030-01-31T00:00:00Z')",[owner]);
  await db.query('select save_ai_opportunity_program($1,1,$2)',[owner,JSON.stringify({mode:'PUBLISH',valid_until:iso(now+86400000),min_interval_seconds:60,timeout_ms:8000,max_output_tokens:512})]);
  const policyRow=await row<AiOpportunityPolicy>(db,'select * from ai_opportunity_program');
  const policy={...policyRow,approved_at:new Date(policyRow.approved_at!).toISOString(),valid_until:new Date(policyRow.valid_until!).toISOString()};
  async function prepare(symbol:string,time:number){
   const input=await buildAiOpportunityInput([observation(symbol,time)],policy,time,{requested:1,failed:[],...opportunityConsumerOptions([symbol])});
   const source=preProfileAiOpportunityEvidenceScope(input);
   const hash=await aiOpportunityHash(input),sourceKey=await aiOpportunityHash(source),canonical=canonicalAiValue(input);
   const args=[hash,sourceKey,JSON.stringify(input),canonical,policy.version,canonicalAiValue(source)];
   return {input,hash,canonical,args,begin:()=>row(db,'select begin_ai_opportunity_generation($1,$2,$3,$4,$5,$6) result',args).then(x=>x.result)};
  }
  const old=await prepare('BTCUSDT',now),oldRun=await old.begin();assert.equal(oldRun.state,'CLAIMED');
  assert.equal((await row(db,'select input_canonical from ai_opportunity_runs where id=$1',[oldRun.run.id])).input_canonical,old.canonical);
  await db.exec(await readFile('supabase/migrations/20261213151000_execution_storage_savings.sql','utf8'));
  assert.equal((await row(db,'select input_canonical from ai_opportunity_runs where id=$1',[oldRun.run.id])).input_canonical,old.canonical);
  const later=now+61000;await db.query("select set_config('fixture.ai.now',$1,false)",[iso(later)]);
  const next=await prepare('ETHUSDT',later);
  for(const [index,value,error]of [[0,'0'.repeat(64),/INPUT_INVALID/],[3,'{}',/INPUT_INVALID/],[1,'0'.repeat(64),/SOURCE_KEY_INVALID/]] as const){
   const invalid=[...next.args];invalid[index]=value;
   await assert.rejects(db.query('select begin_ai_opportunity_generation($1,$2,$3,$4,$5,$6)',invalid),error);
  }
  const claim=await next.begin();assert.equal(claim.state,'CLAIMED');assert.equal(claim.run.input_canonical,null);
  assert.equal((await next.begin()).state,'CACHED');
  const stored=await row(db,'select input,input_hash,source_key,input_canonical from ai_opportunity_runs where id=$1',[claim.run.id]);
  assert.deepEqual(stored.input,next.input);assert.equal(stored.input_canonical,null);
  assert.equal(await aiOpportunityHash(stored.input),stored.input_hash);assert.equal(canonicalAiValue(stored.input),next.canonical);
  assert.equal(stored.source_key,next.args[1]);
  const reserve=(await row(db,"select reserve_ai_generation($1,'ai_opportunity_generation','CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6.2-sol','deep',20000,512) result",['ai-opportunity:'+next.hash])).result;
  const response=await opportunityResponse(next.input,{generationId:reserve.generation_id});
  await db.query("select settle_ai_generation($1,$2,'SUCCEEDED','gpt-6.2-sol','resp-fixture','req-fixture',100,250,350,0,0,0,500,null)",[reserve.generation_id,reserve.reservation_token]);
  const [plan]=await opportunityPlansFromResponse(next.input,response,later),unsigned=structuredClone(plan);unsigned.provenance.planHash='';
  const item={plan,canonical:canonicalAiValue(unsigned),source_canonical:canonicalAiValue(next.input.observations[0])};
  const finish=(items:unknown[])=>row(db,'select finish_ai_opportunity_generation($1,$2,$3,$4,$5,null) result',[claim.run.id,claim.run.claim_token,reserve.generation_id,JSON.stringify(items),JSON.stringify(response)]);
  await assert.rejects(finish([{...item,source_canonical:'{}'}]),/SOURCE_BINDING_INVALID/);
  const changed=structuredClone(item);changed.plan.stop-=1;await assert.rejects(finish([changed]),/PLAN_HASH_INVALID/);
  assert.deepEqual((await finish([item])).result.opportunity_ids,[plan.id]);
  assert.equal((await finish([item])).result.state,'CACHED');
  assert.equal((await row(db,'select plan from ai_opportunity_plans where id=$1',[plan.id])).plan.provenance.inputHash,next.hash);
  for(const role of ['anon','authenticated'])assert.equal((await row(db,"select has_function_privilege($1,'public.begin_ai_opportunity_generation(text,text,jsonb,text,integer,text)','EXECUTE') allowed",[role])).allowed,false);
  assert.match((await row(db,"select indexdef from pg_indexes where schemaname='public' and indexname='ai_opportunity_runs_created_at'")).indexdef,/\(created_at DESC\)/);
 }finally{await db.close();}
});
