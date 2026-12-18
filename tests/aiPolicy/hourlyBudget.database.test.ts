import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import type {PGlite} from '@electric-sql/pglite';
import {createAiOpportunityDatabase} from './aiOpportunity.database.fixtures.ts';
import {owner,customer} from '../telegram/contentPolicy.database.fixtures.ts';
import {settleIntelligenceMarkets} from '../../supabase/functions/_shared/intelligence-schedule.ts';

const migration='supabase/migrations/20261214082338_hourly_ai_budget_and_retention.sql';
const first='2030-01-01T08:00:00Z';
const scalar=async(db:PGlite,sql:string,args:unknown[]=[]) => (await db.query<any>(sql,args)).rows[0];
async function setup(now=first){
 const db=await createAiOpportunityDatabase({now});
 const clock=(value:string)=>value.replace(/\b(?:clock_timestamp|now)\(\)/g,'fixture_ai_now()');
 try{
  await db.exec(clock(await readFile('supabase/migrations/20261213031923_bounded_web_news_research.sql','utf8')));
  await db.exec(clock(await readFile(migration,'utf8')));
  await db.exec("update phase_o_agent_configurations set enabled=true,monthly_budget_units=40000000;update ai_generation_model_prices set valid_until='2031-01-01';");
  await db.query("select save_ai_generation_budget($1,true,5000000,100000000,2000000,40000000,'2030-01-01','2030-02-01')",[owner]);
  return db;
 }catch(error){await db.close();throw error;}
}
async function reserve(db:PGlite,key:string){
 return (await scalar(db,"select reserve_ai_generation($1,'market_intelligence','CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6.2-sol','deep',1000,128) result",[key])).result;
}
// Existing historical charges are seeded without running the present-day pacing
// check. All requests under test below execute the real reservation/trigger SQL.
async function history(db:PGlite,rows:{key:string;operation:string;cost:number;at:string}[]){
 await db.exec('alter table ai_generation_requests disable trigger ai_credit_period_pacing');
 try{
  for(const r of rows)await db.query(`insert into ai_generation_requests
   (request_key,operation,role,task,provider,requested_model,status,input_token_bound,max_output_tokens,
    reserved_units,charged_units,reserved_cost_microusd,charged_cost_microusd,price_snapshot,day_start,credit_period_start,credit_period_end,created_at)
   values($1,$2,'CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6.2-sol','SUCCEEDED',1,128,129,1,$3,$3,'{}',date_trunc('day',$4::timestamptz),'2030-01-01','2030-02-01',$4)`,[r.key,r.operation,r.cost,r.at]);
 }finally{await db.exec('alter table ai_generation_requests enable trigger ai_credit_period_pacing');}
}

test('hourly budget migration enforces the owner $100 maximum, scaled allocations and administrator authority',async()=>{
 const db=await setup();try{
  await assert.rejects(db.query("select save_ai_generation_budget($1,true,5000000,100000001,2000000,40000000,'2030-01-01','2030-02-01')",[owner]),/AI_MONTHLY_HUNDRED_DOLLAR_LIMIT/);
  await assert.rejects(db.query("select save_ai_generation_budget($1,true,5000000,100000000,2000000,40000000,'2030-01-01','2030-02-01')",[customer]),/ADMIN_AUTHORIZATION_REQUIRED/);
  await assert.rejects(db.exec('update ai_generation_budget_policy set period_cost_cap_microusd=101000000'),/ai_monthly_hundred_dollar_ceiling/);
  const overview=(await scalar(db,'select ai_generation_usage_overview() result')).result;
  assert.equal(overview.allocation.version,1);assert.equal(overview.allocation.discovery.allocated_microusd,70000000);
  assert.equal(overview.allocation.news.allocated_microusd,10000000);assert.equal(overview.allocation.channels.allocated_microusd,10000000);
  assert.equal(overview.allocation.reserve.allocated_microusd,10000000);
  await db.query("select save_ai_generation_budget($1,true,5000000,50000000,2000000,40000000,'2030-01-01','2030-02-01')",[owner]);
  assert.equal((await scalar(db,'select ai_generation_usage_overview() result')).result.allocation.discovery.allocated_microusd,35000000);
  await db.exec("set fixture.role='authenticated';set fixture.viewer='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'");
  await assert.rejects(db.query('select ai_generation_usage_overview()'),/ADMIN_AUTHORIZATION_REQUIRED/);
  assert.equal((await scalar(db,"select has_function_privilege('authenticated','public.save_ai_generation_budget_before_hourly_ceiling(uuid,boolean,bigint,bigint,bigint,bigint,timestamptz,timestamptz)','EXECUTE') allowed")).allowed,false);
 }finally{await db.close();}
});

test('one shared reserve cannot be spent independently by several AI task groups',async()=>{
 const db=await setup('2030-01-31T08:00:00Z');try{
  await history(db,[{key:'discovery:past',operation:'scanner_candidate_review',cost:80000000,at:'2030-01-20'},
   {key:'web-news:crypto:past:v1',operation:'web_news_research',cost:10000000,at:'2030-01-20'}]);
  // Channels retain their own $10; the shared $10 reserve is already in discovery.
  await reserve(db,'intelligence:channel-allowed');
  await assert.rejects(reserve(db,'web-news:crypto:extra:v1'),/AI_TASK_ALLOCATION_EXHAUSTED/);
  const overview=(await scalar(db,'select ai_generation_usage_overview() result')).result;
  assert.equal(overview.allocation.reserve.charged_microusd,10000000);
  assert.equal(overview.allocation.news.charged_microusd,10000000);
  assert.equal((await scalar(db,"select count(*)::int n from ai_generation_requests where request_key='web-news:crypto:extra:v1'")).n,0);
 }finally{await db.close();}
});

test('a web reservation increase cannot bypass remaining-days pacing after its initial text reservation',async()=>{
 const db=await setup();try{
  await history(db,[{key:'earlier-today',operation:'scanner_candidate_review',cost:2000000,at:first}]);
  await db.query("update web_news_research_policy set enabled=true,approved_by=$1,approved_at='2030-01-01',valid_until='2030-01-02',price_valid_until='2031-01-01' where id=1",[owner]);
  await assert.rejects(db.query("select reserve_ai_web_research('web-news:crypto:2030-01-01T08:00:v1','gpt-6.2-sol',512,'crypto',1)"),/AI_CREDIT_PERIOD_PACING_LIMIT/);
  assert.equal((await scalar(db,"select count(*)::int n from ai_generation_requests where request_key like 'web-news:%'")).n,0);
 }finally{await db.close();}
});

test('settlement records unexpected actual charges and pauses future calls; cleanup cannot erase the spend meter',async()=>{
 const db=await setup();try{
  const r=await reserve(db,'intelligence:unexpected-usage');
  const settled=(await scalar(db,"select settle_ai_generation($1,$2,'SUCCEEDED','gpt-6.2-sol','resp-1','req-1',2000,500,2500,0,0,0,10,null) result",[r.generation_id,r.reservation_token])).result;
  assert.equal(settled.state,'UNKNOWN');assert.equal(settled.charged_cost_microusd,9000);
  assert.equal((await scalar(db,'select enabled from ai_generation_budget_policy')).enabled,false);
  await assert.rejects(reserve(db,'intelligence:after-unknown'),/AI_BUDGET_DISABLED/);
  await assert.rejects(db.query('delete from ai_generation_requests where id=$1',[r.generation_id]),/AI_USAGE_HISTORY_IMMUTABLE/);
  assert.equal((await scalar(db,'select charged_cost_microusd from ai_generation_requests where id=$1',[r.generation_id])).charged_cost_microusd,9000);
 }finally{await db.close();}
});

test('sequential news markets fit the actual $3/$80 policy without overlapping 262144-token reservations',async()=>{
 const at='2030-01-18T09:00:00Z';
 for(const mode of ['parallel','sequential']){
  const db=await setup(at);try{
   await db.query("select save_ai_generation_budget($1,true,3000000,80000000,2000000,40000000,'2030-01-01','2030-02-01')",[owner]);
   await history(db,[{key:'discovery:earlier',operation:'scanner_candidate_review',cost:850000,at}]);
   await db.query("update web_news_research_policy set enabled=true,approved_by=$1,approved_at=$2,valid_until='2030-01-19',price_valid_until='2031-01-01' where id=1",[owner,at]);
   const reserveWeb=async(market:string)=>(await scalar(db,"select reserve_ai_web_research($1,'gpt-6.2-sol',2200,$2,1) result",[`web-news:${market}:2030-01-18T09:v1`,market])).result;
   if(mode==='parallel'){
    const attempts=await Promise.allSettled(['crypto','forex'].map(reserveWeb));
    assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1);
    assert.match(String((attempts.find(r=>r.status==='rejected') as PromiseRejectedResult).reason),/AI_COST_CAP_EXHAUSTED/);
    assert.equal((await scalar(db,"select count(*)::int n from ai_generation_requests where operation='web_news_research'")).n,1,'Failed reservation rolls back its preliminary text row');
   }else{
    const results=await settleIntelligenceMarkets(Date.parse(at),async(market)=>{
     const r=await reserveWeb(market);
     assert.equal(Number(r.reserved_cost_microusd),1342720);assert.equal(Number(r.reserved_units),264344);
     return (await scalar(db,"select settle_ai_web_research($1,$2,'SUCCEEDED','gpt-6.2-sol','resp-web','request-web',2100,800,2900,0,0,0,250,null,1) result",[r.generation_id,r.reservation_token])).result;
    },()=>Date.parse(at));
    assert.equal(results.filter(r=>r.status==='fulfilled').length,2);
    assert.ok(results.every(r=>r.status==='fulfilled'&&Number(r.value.charged_cost_microusd)===22200));
    const overview=(await scalar(db,'select ai_generation_usage_overview() result')).result;
    assert.equal(overview.allocation.discovery.allocated_microusd,56000000);assert.equal(overview.allocation.news.allocated_microusd,8000000);
    assert.equal(overview.allocation.channels.allocated_microusd,8000000);assert.equal(overview.allocation.reserve.allocated_microusd,8000000);
    const policy=await scalar(db,'select daily_cost_cap_microusd,period_cost_cap_microusd from ai_generation_budget_policy');
    assert.equal(Number(policy.daily_cost_cap_microusd),3000000);assert.equal(Number(policy.period_cost_cap_microusd),80000000);
   }
  }finally{await db.close();}
 }
});

test('sequential news cannot bypass a full daily allowance or exhausted news/shared allocation',async()=>{
 const at='2030-01-18T09:00:00Z';
 for(const scope of ['daily','allocation']){
  const db=await setup(at);try{
   await db.query("select save_ai_generation_budget($1,true,3000000,80000000,2000000,40000000,'2030-01-01','2030-02-01')",[owner]);
   await history(db,scope==='daily'?[{key:'discovery:earlier',operation:'scanner_candidate_review',cost:1700000,at}]:
    [{key:'web-news:crypto:past:v1',operation:'web_news_research',cost:15000000,at:'2030-01-17T09:00:00Z'}]);
   await db.query("update web_news_research_policy set enabled=true,approved_by=$1,approved_at=$2,valid_until='2030-01-19',price_valid_until='2031-01-01' where id=1",[owner,at]);
   const results=await settleIntelligenceMarkets(Date.parse(at),async market=>scalar(db,"select reserve_ai_web_research($1,'gpt-6.2-sol',2200,$2,1)",[`web-news:${market}:2030-01-18T09:v1`,market]),()=>Date.parse(at));
   assert.equal(results.filter(r=>r.status==='rejected').length,2);
   for(const r of results)assert.match(String((r as PromiseRejectedResult).reason),scope==='daily'?/AI_COST_CAP_EXHAUSTED/:/AI_TASK_ALLOCATION_EXHAUSTED/);
   assert.equal((await scalar(db,"select count(*)::int n from ai_generation_requests where request_key like '%2030-01-18T09%'")).n,0);
  }finally{await db.close();}
 }
});
