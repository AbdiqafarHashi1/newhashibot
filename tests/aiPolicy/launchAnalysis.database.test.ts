import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createStandardProfileDatabase,profileRow as row} from '../aiProvider/standardProfiles.database.fixtures.ts';
import {launchSymbols} from './launchCoverage.fixtures.ts';

test('actual fourteen-market migration retains service-role and source-use wrappers without granting source rights',async()=>{
 const db=await createStandardProfileDatabase();try{
  await db.exec(`create table hashibot_profiles as select * from profiles;
   alter table connected_execution_accounts add launch_archived_at timestamptz;
   create function public.is_hashibot_admin() returns boolean language sql security definer as $$select exists(select 1 from hashibot_profiles where id=auth.uid() and role='admin')$$;
   create function public.is_hashibot_member() returns boolean language sql security definer as $$select exists(select 1 from hashibot_profiles where id=auth.uid())$$;`);
  for(const file of ['20261214082340_hourly_multi_timeframe_ai_discovery.sql','20261218020100_bybit_originals.sql','20261218020200_consumer_limits.sql','20261218020300_bybit_controls.sql','20261218020400_market_evidence.sql','20261218113000_ai_private_owner_demo.sql'])
   await db.exec((await readFile('supabase/migrations/'+file,'utf8')).replace(/\b(?:clock_timestamp|now)\(\)/g,'public.fixture_ai_now()'));
  const wrapper=(await row(db,"select pg_get_functiondef('public.ai_market_context(text[])'::regprocedure) d")).d;
  await assert.rejects(row(db,'select ai_market_context($1) v',[launchSymbols]),/MARKET_SCOPE_INVALID/);
  await db.exec(await readFile('supabase/migrations/20261218123000_ai_launch_analysis.sql','utf8'));
  const result=(await row(db,'select ai_market_context($1) v',[launchSymbols])).v;
  assert.deepEqual(result.sourceUse,{kind:'COMMERCIAL'});assert.equal(result.rights,null);
  assert.equal((await row(db,'select count(*)::int n from hashibot_private.ai_market_rights')).n,0);
  assert.equal((await row(db,"select pg_get_functiondef('public.ai_market_context(text[])'::regprocedure) d")).d,wrapper);
  await assert.rejects(row(db,'select ai_market_context($1)',[[...launchSymbols,'LTCUSDT']]),/MARKET_SCOPE_INVALID/);
  await db.exec("select set_config('request.jwt.claim.role','authenticated',false)");
  await assert.rejects(row(db,'select ai_market_context($1)',[launchSymbols]),/MARKET_SCOPE_INVALID/);
 }finally{await db.close();}
});
