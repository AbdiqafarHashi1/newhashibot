import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const feed='https://api.bybit.com/v5/market/kline';
const run='aabbbbaa-8888-4444-9999-222211110000';
const strategy='supabase/migrations/20261221053300_strategy_lab.sql';
test('private lab freezes receipts and scores only complete, correctly timed native paths',async t=>{
 const db=new PGlite();
 const one=async(sql:string,args:any[]=[])=> (await db.query<any>(sql,args)).rows[0];
 try{
  await db.exec(`
   create role anon;create role authenticated;create role service_role;
   create schema auth;create function auth.role() returns text language sql as $$select current_setting('fixture.auth',true)$$;
   set fixture.auth='service_role';
   create schema hashibot_private;
   create table public.ai_opportunity_runs(id uuid primary key,status text,input jsonb,response jsonb);
   create table hashibot_private.strategy_gpt_candidates(candidate_key text primary key,
    candidate jsonb,observation jsonb,admission jsonb,created_at timestamptz,context_run_id uuid,opportunity_id uuid,
    context_decision text,context_reason text,baseline_admission jsonb,baseline_context_decision text);
   create table hashibot_private.ai_market_windows(key text,snapshot jsonb);
  `);
  await db.exec(await readFile('supabase/migrations/20261220022500_daily_strategy_learning.sql','utf8'));
  const {now,cut}=await one(`select (floor(extract(epoch from clock_timestamp())/300)*300000)::float as now,
    (extract(epoch from (date_trunc('day',clock_timestamp() at time zone 'Africa/Nairobi') at time zone 'Africa/Nairobi'))*1000)::float cut`);
  const idea={origin:'RULE',symbol:'BTCUSDT',frame:'5m',side:'buy',method:'VWAP_RECLAIM',
   regime:'UPTREND',variant:'crypto',session:'LONDON',feed,bar_ms:now-300000,entry:100,stop:98,target:104,cost_bps:20};
  const paper={...idea,origin:'GPT',method:'RECLAIM_BUY',run_id:run,symbol:'1000PEPEUSDT'};
  const add=async(rows:any[])=> (await one('select public.record_strategy_lab($1) n',[JSON.stringify(rows)])).n;
  const context=async(symbols:string[],history=true,memory=true)=>
   (await one('select public.strategy_lab_context($1,$2,$3) data',[symbols,history,memory])).data;
  const refresh='select hashibot_private.refresh_strategy_lab() stats';
  const runInput={schema:'strategy-gpt-context/v1',observations:[
   {symbol:'PEPEUSDT',sourceSymbol:'1000PEPEUSDT',frame:'5m',identity:feed,closedAt:now}]};
  const runOutput={reviews:[{symbol:'PEPEUSDT',sourceIdentity:feed,regime:'RANGE'},
   {symbol:'BTCUSDT',sourceIdentity:feed,regime:'TREND_DOWN',reason:'omit me'}]};
  await one("insert into public.ai_opportunity_runs values($1,'COMPLETE',$2,$3)",[run,runInput,runOutput]);
  await db.exec(`
   insert into hashibot_private.strategy_gpt_candidates(candidate_key,created_at,candidate,admission,context_decision,context_run_id)
    select k,to_timestamp(${cut}/1000)-interval '1 day',
     '{"source":{"identity":"${feed}"},"sourceSymbol":"BTCUSDT","symbol":"BTCUSDT","strategyId":"TREND_PULLBACK","side":"sell","timeframe":"5m"}',
     jsonb_build_object('eligible',true,'confirmation',jsonb_build_object('reasons',case when k='local' then '["refused"]' else '[]' end::jsonb)),
     case when k='approved' then 'APPROVE' else 'HOLD' end,'${run}'
    from unnest(array['approved','held','local']) k;
   insert into hashibot_private.strategy_learning_results(candidate_key,cutoff,exit_ms,result,net_r,favorable_r,adverse_r,ambiguous)
    select candidate_key,to_timestamp(${cut}/1000),${cut},'TIME',case when candidate_key='held' then -1 else .25 end,1,1,false
    from hashibot_private.strategy_gpt_candidates;
  `);
  await db.exec(await readFile(strategy,'utf8'));
  await t.test('seed memory separates decisions, keeps raw prose private and enforces RPC access',async()=>{
   assert.deepEqual(await one(`select
    has_table_privilege('service_role','hashibot_private.strategy_lab_trials','insert') as direct,
    has_table_privilege('authenticated','hashibot_private.strategy_lab_daily','select') as memory,
    has_function_privilege('service_role','hashibot_private.refresh_strategy_lab()','execute') as refresh,
    has_function_privilege('anon','public.record_strategy_lab(jsonb)','execute') as write,
    has_function_privilege('authenticated','public.strategy_lab_context(text[],boolean,boolean)','execute') as read`),
    {direct:false,memory:false,refresh:false,write:false,read:false});
   const {feedback}=await context(['BTCUSDT']);
   assert.deepEqual(feedback.map((r:any[])=>r.slice(4)),[
    ['DOWNTREND','APPROVED',1,1,0,.25],['DOWNTREND','HOLD',1,0,1,-1],['DOWNTREND','LOCAL',1,1,0,.25]]);
   assert(!JSON.stringify(feedback).includes('omit me'));
   assert.deepEqual(await context(['BTCUSDT'],false,false),{hours:{},feedback:[]});
   await db.exec("set fixture.auth='authenticated'");
   await assert.rejects(add([idea]),/SERVICE_ROLE_REQUIRED/);
   await assert.rejects(context(['BTCUSDT']),/SERVICE_ROLE_REQUIRED/);
   await db.exec("set fixture.auth='service_role'");
  });
  await t.test('close-stamped native archive excludes disputed, other-source and future bars',async()=>{
   const hour=Math.floor(now/3600000)*3600000;
   await db.exec(`insert into hashibot_private.strategy_learning_bars
    select '${feed}','BTCUSDT','1h',${hour}-i::bigint*3600000,100,102,98,101,i=1 from generate_series(-1,205)i;
    insert into hashibot_private.strategy_learning_bars values('other','BTCUSDT','1h',${hour}-3600000,1,2,1,2,false)`);
   const {hours}=await context(['BTCUSDT','BTCUSDT']);
   assert.equal(hours.BTCUSDT.length,200);
   assert.deepEqual(hours.BTCUSDT.at(-1),[hour,100,102,98,101]);
   assert.equal(hours.BTCUSDT.at(-2)[0],hour-7200000);
   assert.deepEqual((await context(['ETHUSDT'])),{hours:{},feedback:[]});
  });
  await t.test('no overwrites, stale data, invented GPT provenance, extra fields or underpriced costs',async()=>{
   assert.equal(await add([idea,paper,idea]),2);
   assert.equal(await add([{...idea,target:120}]),0);
   for(const other of [{...idea,bar_ms:now},{...paper,symbol:'BTCUSDT'},{...paper,method:'RECLAIM_SELL'},
    {...idea,cost_bps:18},{...idea,feed:'other'},{...idea,note:'test'},{...idea,stop:'99'}]){
    await assert.rejects(add([other]));
   }
   await assert.rejects(add(Array(251).fill(idea)),/LAB_BATCH_INVALID/);
   assert.equal((await one("select target::int as v from hashibot_private.strategy_lab_trials where origin='RULE'")).v,104);
   assert.equal((await one(refresh)).stats.scored,0);
  });
  await t.test('DB receipt controls the first future open, fixed brackets, gap loss and maturity across all horizons',async()=>{
   const start=cut-72*3600000;
   // Advance the private test clock by moving receipt times only in this fixture.
   await db.exec(`truncate hashibot_private.strategy_lab_daily;
    insert into hashibot_private.strategy_lab_trials(origin,symbol,frame,method,feed,bar_ms,side,regime,variant,session,entry,stop,target,cost_bps)
    select 'RULE',s,f,case f when '5m' then 'VWAP_RECLAIM' when '15m' then 'SESSION_MOMENTUM' else 'DAILY_TREND_CONTINUATION' end,
     '${feed}',0,case when s='AVAXUSDT' then 'sell' else 'buy' end,'RANGE','crypto','TOKYO',100,
     case when s='AVAXUSDT' then 102 else 98 end,case when s='AVAXUSDT' then 96 else 104 end,30
    from (values ('ETHUSDT','5m'),('SOLUSDT','5m'),('LINKUSDT','5m'),('ADAUSDT','15m'),('AVAXUSDT','1h'),('XRPUSDT','1h')) z(s,f);
    update hashibot_private.strategy_lab_trials set received_at=to_timestamp(${start}/1000)-interval '10 seconds'
      +case when symbol='XRPUSDT' then interval '25 hours' else interval '0' end;
    insert into hashibot_private.strategy_learning_bars
    select '${feed}',p.symbol,'5m',${start}+i*300000,
      case when p.symbol='ETHUSDT' and i=1 then 101 when p.symbol='LINKUSDT' and i=2 then 95 else 100 end,
      case when i=0 or i=1 and p.symbol in ('BTCUSDT','1000PEPEUSDT','ETHUSDT','SOLUSDT') then 105 else 101 end,
      case when i=0 or p.symbol='BTCUSDT' and i=1 or p.symbol='LINKUSDT' and i=2 or p.symbol='AVAXUSDT' and i=576 then 95 else 99 end,
      100,p.symbol='SOLUSDT' and i=12
    from hashibot_private.strategy_lab_trials p cross join lateral generate_series(0,case frame when '1h' then 576 when '15m' then 48 else 12 end) i;`);
   const {stats}=await one(refresh);
   assert.deepEqual(stats,(await one(refresh)).stats);
   assert.deepEqual([stats.scored,stats.gaps,stats.noFill],[5,1,1]);
   const outcomes=(await db.query<any>(`select symbol,result,open_ms::float,exit_ms::float,ambiguous,net_r::float r
     from hashibot_private.strategy_lab_results join hashibot_private.strategy_lab_trials on trial_id=id order by symbol`)).rows;
   const get=(s:string)=>outcomes.find(x=>x.symbol===s+'USDT');
   assert.equal(get('BTC').open_ms,start);assert.equal(get('BTC').result,'STOP');assert(get('BTC').ambiguous);assert.equal(get('BTC').r,-1);
   assert.equal(get('1000PEPE').result,'TARGET');assert(Math.abs(get('1000PEPE').r-3.8/2.2)<1e-9);
   assert.equal(get('ETH').result,'NO_FILL');assert.equal(get('ETH').r,null);
   assert.equal(get('LINK').result,'STOP');assert(get('LINK').r < -2);
   assert.equal(get('SOL').result,'GAP');assert.equal(get('SOL').r,null);
   assert.equal(get('ADA').result,'TIME');assert.equal(get('ADA').exit_ms,start+48*300000);
   assert.equal(get('AVAX').result,'TARGET');assert.equal(get('AVAX').exit_ms,start+576*300000);
   assert.equal(get('XRP'),undefined);
   const {feedback}=await context(['BTCUSDT','1000PEPEUSDT','ETHUSDT','SOLUSDT']);
   assert(feedback.some((x:any[])=>x[5]==='PAPER_GPT'&&x[7]===1));
   assert(feedback.some((x:any[])=>x[5]==='PAPER_RULE'&&x[8]===1));
   assert.equal(feedback.length,5);
  });
 }finally{await db.close();}
});
