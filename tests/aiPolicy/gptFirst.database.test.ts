import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createStandardProfileDatabase,configuredProfileAccount,setupProfileSource,profileRow as row} from '../aiProvider/standardProfiles.database.fixtures.ts';
import {aiOpportunityHash,canonicalAiValue} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {aiOpportunityEvidenceScope,opportunityPlansFromResponse} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {initialAiOpportunityState} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {packet,now} from './gptFirst.fixtures.ts';
const migrations=['20261214082340_hourly_multi_timeframe_ai_discovery','20261218020100_bybit_originals','20261218020200_consumer_limits','20261218020300_bybit_controls','20261218020400_market_evidence'];
async function fixture(){
 const db=await createStandardProfileDatabase();
 await db.exec(`create table hashibot_profiles(id uuid primary key,role text);
 insert into hashibot_profiles values('11111111-1111-4111-8111-111111111111','admin'),('22222222-2222-4222-8222-222222222222','user');
 create function public.is_hashibot_admin() returns boolean language sql security definer as $$select exists(select 1 from hashibot_profiles where id=auth.uid() and role='admin')$$;
 create function public.is_hashibot_member() returns boolean language sql security definer as $$select exists(select 1 from hashibot_profiles where id=auth.uid())$$;`);
 for(const m of migrations)await db.exec((await readFile('supabase/migrations/'+m+'.sql','utf8')).replace(/\b(?:clock_timestamp|now)\(\)/g,'public.fixture_ai_now()'));
 return db;
}
for(const mode of ['PUBLISH','SHADOW'] as const)test(mode+' paused migration and actual SQL enforce ranked source admission, direct ACTIVE, conditional WATCH and idempotency',async()=>{
 const db=await fixture();try{
 assert.equal((await row(db,'select mode from ai_opportunity_program')).mode,'OFF');
 await setupProfileSource(db,mode);
 await db.exec("update telegram_audience_configuration set enabled=false");
 assert.equal((await row(db,'select ai_consumer_profile_demand($1) v',[mode==='SHADOW'])).v.scopes.length,0);
 await db.exec("update telegram_audience_configuration set enabled=true,chat_id='12345',bot_permission_verified_at=fixture_ai_now() where audience='VIP_CRYPTO'");
 const account=await configuredProfileAccount(db);
 if(mode==='PUBLISH'){
  await db.query("insert into phase_h_entitlements select gen_random_uuid(),customer_id,'ACTIVE','OWNER_DEMO',fixture_ai_now()+interval '1 day',id,'FOUNDING_AUTO_EXECUTION',null from connected_execution_accounts where id=$1",[account]);
  await db.query("insert into execution_entitlement_bindings select customer_id,execution_account_id,id,'ACTIVE' from phase_h_entitlements where execution_account_id=$1",[account]);
 }
 const p=await row(db,'select * from ai_opportunity_program');
 const {input,response}=await packet({...p,approved_at:p.approved_at.toISOString(),valid_until:p.valid_until.toISOString()},mode==='SHADOW');
 const scope=aiOpportunityEvidenceScope(input),hash=await aiOpportunityHash(input);
 const begin=async()=>(await row(db,'select begin_ai_opportunity_generation($1,$2,$3,$4,$5,$6) result',[hash,await aiOpportunityHash(scope),JSON.stringify(input),canonicalAiValue(input),input.policyVersion,canonicalAiValue(scope)])).result;
 const claim=await begin();assert.equal(claim.state,'CLAIMED');
 await assert.rejects(row(db,"select reserve_ai_generation($1,'ai_opportunity_generation','CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6.2-sol','deep',20000,512) result",['ai-opportunity:'+hash]),/MARKET_COMMERCIAL_PERMISSION_REQUIRED/);
 await db.exec("insert into hashibot_private.ai_market_rights values('BYBIT','fixture-only','2030-01-02',gen_random_uuid())");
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
 const first=plans[0];
 const project=async()=> (await row(db,"select project_ai_opportunity_for_execution($1,$2) n",[first.id,first.provenance.planHash])).n;
 assert.equal(await project(),mode==='PUBLISH'?1:0);assert.equal(await project(),0);
 for(const plan of plans)await row(db,'select publish_ai_opportunity_events($1)',[plan.id]);
 if(mode==='PUBLISH'){
  const truth=async(k:string)=>(await row(db,"select ai_opportunity_publication_truth(id,'vip_crypto') t from ai_opportunity_events where event_type=$1",[k])).t;
  assert.equal((await truth('ACTIVE')).allowed,true);assert.equal((await truth('ACTIVE')).allowed,true);
  assert.equal((await truth('WATCH')).allowed,true);
  assert.equal((await row(db,"select count(*) n from hashibot_private.ai_daily_admissions where consumer='vip_crypto'")).n,2);
  await db.exec("select hashibot_private.ai_take_slot('vip_crypto',gen_random_uuid(),null,false) from generate_series(1,3)");
  const profiles=async()=> (await row(db,"select ai_consumer_profile_demand(false) d")).d.scopes.map((s:any)=>s.profileId);
  assert.deepEqual(await profiles(),['PERSONAL_CRYPTO']);
  await db.query("select hashibot_private.ai_take_slot($1,gen_random_uuid(),gen_random_uuid()::text,false) from generate_series(1,3)",[account]);
  assert.deepEqual(await profiles(),[]);
  assert.equal((await truth('WATCH')).allowed,true);
 }else assert.equal((await row(db,"select count(*) n from signal_publication_work where event_type='AI_OPPORTUNITY'")).n,0);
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
test('user-scoped watchlists cannot approve permissions or budget, stale proof blocks bonus and FX',async()=>{
 const db=await fixture();try{
 const a=await configuredProfileAccount(db,{running:false});
 const me='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
 await db.exec("set role authenticated;set request.jwt.claim.sub='"+other+"'");
 await assert.rejects(row(db,'select my_bybit_watchlist($1)',[a]),/no rows/);
 await assert.rejects(row(db,'select admin_bybit_policy($1,true)',[a]),/ADMIN_REQUIRED/);
 await assert.rejects(row(db,'select admin_original_status()'),/ADMIN_REQUIRED/);
 await assert.rejects(row(db,'select * from hashibot_private.ai_daily_admissions'),/permission denied/);
 await db.exec("set request.jwt.claim.sub='"+me+"'");
 for(const [scope,syms] of [['CRYPTO',['BTCUSDT']],['FOREX_GOLD',['XAUUSDT']],['ALL',['BTCUSDT','GBPUSDUSDT']]]){
  const v=(await row(db,'select my_bybit_watchlist($1,$2,$3) v',[a,scope,syms])).v;
  assert.deepEqual(v.symbols,syms);assert.equal(v.scope,scope);assert.equal(v.bonus,false);assert.equal(v.bonusReady,false);
 }
 await assert.rejects(row(db,"select my_bybit_watchlist($1,'CRYPTO',array['EURUSDUSDT'])",[a]));
 await assert.rejects(row(db,"select my_bybit_watchlist($1,'FOREX_GOLD',array['EURUSD+'])",[a]));
 await row(db,'select admin_bybit_policy($1,true)',[a]);
 assert.equal((await row(db,"select my_bybit_watchlist($1) v",[a])).v.bonusReady,false);
 const admin=(await row(db,'select admin_original_status() v')).v;assert.equal(admin.crypto,0);assert.equal(admin.accounts.length,1);
 await db.exec("reset role");
 const permitted=async(m:string,s:string)=>(await row(db,'select hashibot_private.ai_market_allowed(a,$2,$3) v from connected_execution_accounts a where id=$1',[a,m,s])).v;
 assert.equal(await permitted('forex','GBPUSDUSDT'),false);
 assert.equal(await permitted('crypto','BTCUSDT'),true);assert.equal(await permitted('crypto','ETHUSDT'),false);
 }finally{await db.close();}
});
test('free alone cannot keep paid discovery awake and a new day restores VIP demand',async()=>{
 const db=await fixture();try{
 await setupProfileSource(db);
 const demand=async()=> (await row(db,'select ai_consumer_profile_demand(false) v')).v.scopes;
 await db.exec("update telegram_audience_configuration set enabled=audience='FREE'");
 assert.equal((await demand()).length,0);
 await db.exec("update telegram_audience_configuration set enabled=true,chat_id='12345',bot_permission_verified_at=fixture_ai_now() where audience='VIP_CRYPTO'");
 assert.ok((await demand()).length>0);
 await db.exec("select hashibot_private.ai_take_slot('vip_crypto',gen_random_uuid(),null,false) from generate_series(1,5)");
 assert.equal((await demand()).length,0);
 await db.exec("select set_config('fixture.ai.now','2030-01-01T21:00:00Z',false)");
 assert.ok((await demand()).length>0);
 }finally{await db.close();}
});
