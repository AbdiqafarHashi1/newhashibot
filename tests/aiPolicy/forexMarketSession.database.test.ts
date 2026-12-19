import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createStrategyDatabase,frozen,row} from './strategyGpt.database.fixtures.ts';
import {forexMarketSession,forexHoldingCrossesWeekend} from '../../supabase/functions/_shared/forex-market-session.ts';

test('SQL and runtime share DST boundaries, deny fresh weekend entries, and preserve active management',async()=>{
 const db=await createStrategyDatabase();
 try{
  await db.exec(frozen(await readFile('supabase/migrations/20261219010000_forex_weekend_policy.sql','utf8')));
  for(const [close,open] of [
   ['2026-12-18T21:59:00Z','2026-12-20T22:05:00Z'],
   ['2026-06-19T20:59:00Z','2026-06-21T21:05:00Z'],
   ['2026-03-06T21:59:00Z','2026-03-08T21:05:00Z'],
   ['2026-10-30T20:59:00Z','2026-11-01T22:05:00Z'],
  ])for(const time of [Date.parse(close)-1,Date.parse(close),Date.parse(open)-1,Date.parse(open)]){
   const iso=new Date(time).toISOString();
   const actual=await row(db,"select forex_market_entry_allowed('forex',$1) fx,forex_market_entry_allowed('crypto',$1) crypto,forex_market_holding_allowed($1,86400) holding",[iso]);
   assert.equal(actual.fx,forexMarketSession(time).isOpen,iso);assert.equal(actual.crypto,true);
   assert.equal(actual.holding,!forexHoldingCrossesWeekend(time,86_400_000),iso);
  }
  assert.equal((await row(db,"select forex_market_entry_allowed(null,now()) n")).n,false);
  assert.equal((await row(db,"select count(*) n from pg_trigger where tgrelid='ai_opportunity_plans'::regclass and tgname='ai_forex_market_session_guard'")).n,1);
  // Exercise the exact production trigger with a small table so fixtures do
  // not need to forge a paid context receipt just to test session transitions.
  await db.exec(`create table fixture_weekend_plans(id integer primary key,plan jsonb,status text);
   create trigger fixture_session before insert or update on fixture_weekend_plans for each row
    execute function hashibot_private.ai_forex_market_session_guard();`);
  await db.query("select set_config('fixture.ai.now',$1,false)",['2026-12-18T20:00:00Z']);
  await db.exec(`insert into fixture_weekend_plans values(1,'{"market":"forex"}','ACTIVE'),(2,'{"market":"forex"}','WATCH');`);
  await db.query("select set_config('fixture.ai.now',$1,false)",['2026-12-19T08:00:00Z']);
  for(const status of ['WATCH','ARMED','ACTIVE'])await assert.rejects(()=>db.query('insert into fixture_weekend_plans values(3,$1,$2)',[JSON.stringify({market:'forex'}),status]),/FOREX_WEEKEND_MARKET_CLOSED/);
  await assert.rejects(()=>db.exec("update fixture_weekend_plans set status='ACTIVE' where id=2"),/FOREX_WEEKEND_MARKET_CLOSED/);
  await db.exec("update fixture_weekend_plans set status='ACTIVE' where id=1;update fixture_weekend_plans set status='CLOSED' where id=1;update fixture_weekend_plans set status='INVALIDATED' where id=2;insert into fixture_weekend_plans values(3,'{\"market\":\"crypto\"}','ACTIVE');");
  assert.deepEqual((await db.query<{status:string}>('select status from fixture_weekend_plans order by id')).rows.map(r=>r.status),['CLOSED','INVALIDATED','ACTIVE']);
  assert.equal((await row(db,"select admit_strategy_gpt_opportunity('weekend', '{\"market\":\"forex\"}','{}','{}','{}') r")).r.reason,'FOREX_WEEKEND_MARKET_CLOSED');
  assert.equal((await row(db,"select has_function_privilege('authenticated','public.forex_market_entry_allowed(text,timestamptz)','EXECUTE') allowed")).allowed,false);
 }finally{await db.close();}
});
