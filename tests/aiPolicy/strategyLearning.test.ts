import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {learningPriority, validLearning} from '../../supabase/functions/_shared/strategy-learning.ts';

test('only fresh, bounded numerical history and positive independent windows can affect order',()=>{
 const asOf=1234567890;
 const row={family:'TREND_PULLBACK',track:'SCALP',n:31,symbols:3,days:8,trainN:20,testN:11,trainR:.2,testR:.1};
 const brief={schema:'signal-learning/v1',asOf,rows:[],priorities:[row]};
 const c:any={market:'crypto',track:row.track,strategyId:row.family,evidence:{spacingModel:'range-wick/v1'}};
 assert.equal(learningPriority(brief,c,asOf),1);
 assert.equal(learningPriority(brief,{...c,market:'forex'},asOf),0);
 assert.equal(learningPriority(brief,{...c,track:'INTRADAY'},asOf),0);
 assert.equal(learningPriority(brief,c,asOf-1),0);
 assert.equal(learningPriority(brief,c,asOf+36*3600000+1),0);
 for(const change of [{testR:0},{days:2},{symbols:1},{testN:1},{comment:'any string'},{trainR:Infinity}]){
  assert.equal(learningPriority({...brief,priorities:[{...row,...change}]},c,asOf),0);
 }
});

test('daily review is private, idempotent, source-bound and waits for the complete horizon',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`
   create role anon;create role authenticated;create role service_role;
   create schema auth;create function auth.role() returns text language sql as $$select 'service_role'::text$$;
   create schema hashibot_private;
   create table hashibot_private.strategy_gpt_candidates(candidate_key text primary key,
    candidate jsonb,observation jsonb,admission jsonb,created_at timestamptz,context_run_id uuid,opportunity_id uuid,
    context_decision text,context_reason text,baseline_admission jsonb,baseline_context_decision text);
   create table hashibot_private.ai_market_windows(key text,snapshot jsonb);
  `);
  await db.exec(await readFile('supabase/migrations/20261220022500_daily_strategy_learning.sql','utf8'));
  const one=async(sql:string)=>(await db.query<any>(sql)).rows[0];
  assert.deepEqual(await one(`select has_table_privilege('authenticated','hashibot_private.strategy_learning_daily','select') as read,
   has_function_privilege('anon','public.record_strategy_learning(jsonb,jsonb)','execute') as write,
   has_function_privilege('service_role','hashibot_private.refresh_strategy_learning(timestamptz)','execute') as refresh`),
   {read:false,write:false,refresh:false});
  await db.exec(`select public.record_strategy_learning('[]','[{"candidate":{"id":"strategy-gpt:miss","market":"crypto","track":"SCALP","side":"buy","symbol":"BTCUSDT","strategyId":"TREND_PULLBACK"},"reason":"NO_QUOTE"}]');
   update hashibot_private.strategy_learning_misses set observed_at='2025-01-01 00:01Z';
   insert into hashibot_private.strategy_gpt_candidates(candidate_key,created_at,candidate,admission,context_run_id,context_decision)
   select k,'2025-01-01 00:00:10Z',jsonb_build_object('market','crypto','symbol','BTCUSDT','sourceSymbol','BTCUSDT',
    'source',jsonb_build_object('identity','feed'),'strategyId','TREND_PULLBACK','track','SCALP','timeframe','5m','side','buy',
    'confirmedAt',1735689600000,'maxHoldBars',h,'stop',98,'tp1',104,'atr',2,'confirmationBoundary',98.5),
    '{"entryPrice":100,"eligible":true,"modeledCostPerUnit":0.5,"evidence":{"quote":{"observedAt":1735689610000}}}',
    gen_random_uuid(),'HOLD' from (values('first',2),('gap',3),('pending',4)) z(k,h);
   insert into hashibot_private.strategy_learning_bars values
    ('feed','BTCUSDT','5m',1735689900000,100,105,90,99,false),
    ('feed','BTCUSDT','5m',1735690200000,99,105,97,100,false),
    ('other','BTCUSDT','5m',1735690500000,100,105,97,100,false),
    ('feed','BTCUSDT','5m',1735690500000,100,105,97,100,true);`);
  const refresh="select hashibot_private.refresh_strategy_learning('2025-01-01 00:16Z') brief";
  const {brief}=await one(refresh);
  assert.equal(validLearning(brief,Date.parse('2025-01-01T00:17Z')),true);
  assert.deepEqual(brief,(await one(refresh)).brief);
  assert.deepEqual(await one('select scored,unpriced,candidates from hashibot_private.strategy_learning_daily'),{scored:1,unpriced:1,candidates:3});
  assert.equal(brief.rows[0].bucket,'held');assert.equal(brief.priorities.length,0);
  assert.deepEqual(await one('select result,exit_ms::text as stamp,net_r::float as r,ambiguous from hashibot_private.strategy_learning_results'),
   {result:'STOP',stamp:'1735690200000',r:-1,ambiguous:true});
  const path=await one(`select net_r::float as r,split_r::float as split,delayed_r::float as delayed
    from hashibot_private.learning_path('[[1,0,-1,-1,-1],[2,-1,2,-1,1],[3,1,4,-0.1,4]]',2,4,0.5,2,-1.5)`);
  assert.equal(path.r,1.4);assert.equal(path.split,.2);assert.equal(path.delayed,3);
  await assert.rejects(db.query("select hashibot_private.refresh_strategy_learning(now()+interval '1 day')"),/FUTURE_CUTOFF/);
 }finally{await db.close();}
});

test('the next daily snapshot compares like markets only, retaining zero delayed samples and rejecting unbound history',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`
   create role anon;create role authenticated;create role service_role;
   create schema auth;create function auth.role() returns text language sql as $$select 'service_role'::text$$;
   create schema hashibot_private;
   create table hashibot_private.strategy_gpt_candidates(candidate_key text primary key,
    candidate jsonb,observation jsonb,admission jsonb,created_at timestamptz,context_run_id uuid,opportunity_id uuid,
    context_decision text,context_reason text,baseline_admission jsonb,baseline_context_decision text);
   create table hashibot_private.ai_market_windows(key text,snapshot jsonb);
  `);
  await db.exec(await readFile('supabase/migrations/20261220022500_daily_strategy_learning.sql','utf8'));
  const migration=await readFile('supabase/migrations/20261220032000_paired_strategy_context.sql','utf8');
  await db.exec(migration.slice(migration.indexOf('create or replace function hashibot_private.refresh_strategy_learning')).replace('commit;',''));
  await db.exec(`insert into hashibot_private.strategy_gpt_candidates(candidate_key,created_at,candidate,admission,context_run_id,context_decision)
    select k,'2025-01-01 00:00:10Z',jsonb_build_object('market',k,'symbol',k,'sourceSymbol',k,
    'source',jsonb_build_object('identity','feed'),'strategyId','FAILED_BREAKOUT','track','SCALP','timeframe','5m','side','buy',
    'confirmedAt',1735689600000,'maxHoldBars',2,'stop',98,'tp1',104,'atr',2,'confirmationBoundary',98.5),
    '{"entryPrice":100,"eligible":true,"modeledCostPerUnit":0.5,"evidence":{"quote":{"observedAt":1735689610000}}}',
    gen_random_uuid(),'HOLD' from (values('crypto'),('forex')) z(k);
   insert into hashibot_private.strategy_learning_bars values
    ('feed','crypto','5m',1735689900000,100,105,90,99,false),
    ('feed','crypto','5m',1735690200000,99,105,97,100,false),
    ('feed','forex','5m',1735689900000,100,105,90,101,false),
    ('feed','forex','5m',1735690200000,101,105,99,104,false);`);
  const query="select hashibot_private.refresh_strategy_learning('2025-01-01 00:16Z') brief";
  const {brief}=(await db.query<any>(query)).rows[0];
  assert.deepEqual((await db.query<any>(query)).rows[0].brief,brief);
  const time=Date.parse('2025-01-01T00:17Z');
  assert.equal(validLearning(brief,time),true);
  assert.deepEqual(brief.rows.map((r:any)=>[r.market,r.n,r.meanR,r.costR,r.delayN]),[['crypto',1,-1,.2,1],['forex',1,1.4,.2,0]]);
  assert.equal(brief.rows[1].delayDelta,null);
  brief.rows[0].market='other';assert.equal(validLearning(brief,time),false);
 }finally{await db.close()}
});
