import {assertAiExecutionLineage} from '../../supabase/functions/_shared/ai-execution-admission.ts';
import {renderAiOpportunity} from '../../supabase/functions/_shared/ai-opportunity-publication.ts';
import {subscriberSymbol} from '../../supabase/functions/_shared/subscriber-copy.ts';
import {exposureFactors} from '../../supabase/functions/_shared/portfolio-exposure.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createStandardProfileDatabase,configuredProfileAccount,setupProfileSource,profileRow as row} from '../aiProvider/standardProfiles.database.fixtures.ts';
import {aiOpportunityHash,canonicalAiValue} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {aiOpportunityEvidenceScope,opportunityPlansFromResponse} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {bar,feed,SOURCE_AT} from './aiOpportunity.fixtures.ts';
import {advanceAiOpportunity,initialAiOpportunityState} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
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
for(const [mode,alias] of [['PUBLISH',false],['SHADOW',false],['PUBLISH',true]] as const)test(mode+(alias?' with native contract alias':'')+' paused migration and actual SQL enforce ranked source admission, direct ACTIVE, conditional WATCH and idempotency',async()=>{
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
 if(mode==='PUBLISH'){
  assert.equal((await row(db,"select hashibot_private.ai_baseline_ready(a) ok from connected_execution_accounts a where id=$1",[account])).ok,false);
  await db.query("insert into risk_acknowledgements select customer_id,id from connected_execution_accounts where id=$1",[account]);
  await db.query(`update connected_execution_accounts set policy_overrides=jsonb_set(policy_overrides,'{ai_execution,personal_capital}',
   jsonb_build_object('baselineId','test','baselineAt',fixture_ai_now(),'baselineCashBalanceAmount',5000,
    'scope',jsonb_build_object('accountId',id,'customerId',customer_id,'provider','BYBIT','environment','DEMO','accountPolicyVersion',policy_version)))||
   jsonb_build_object('provider_credit_confirmation',jsonb_build_object('verified',true,'execution_account_id',id,'customer_id',customer_id,
   'provider_account_identity',provider_account_identity,'policy_version',policy_version,'baseline_id','test','baseline_at',fixture_ai_now(),'baseline_credit_amount',0))
   where id=$1`,[account]);
  assert.equal((await row(db,"select hashibot_private.ai_baseline_ready(a) ok from connected_execution_accounts a where id=$1",[account])).ok,true);
 }
 const p=await row(db,'select * from ai_opportunity_program');
 const {input,response}=await packet({...p,approved_at:p.approved_at.toISOString(),valid_until:p.valid_until.toISOString()},mode==='SHADOW',alias?['PEPEUSDT','ETHUSDT']:undefined);
 const scope=aiOpportunityEvidenceScope(input),hash=await aiOpportunityHash(input);
 const begin=async()=>(await row(db,'select begin_ai_opportunity_generation($1,$2,$3,$4,$5,$6) result',[hash,await aiOpportunityHash(scope),JSON.stringify(input),canonicalAiValue(input),input.policyVersion,canonicalAiValue(scope)])).result;
 const claim=await begin();assert.equal(claim.state,'CLAIMED');
 await assert.rejects(row(db,"select reserve_ai_generation($1,'ai_opportunity_generation','CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6-luna','routine',20000,512) result",['ai-opportunity:'+hash]),/MARKET_COMMERCIAL_PERMISSION_REQUIRED/);
 await db.exec("insert into hashibot_private.ai_market_rights values('BYBIT','fixture-only','2030-01-02',gen_random_uuid())");
 const reserved=(await row(db,"select reserve_ai_generation($1,'ai_opportunity_generation','CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6-luna','routine',20000,512) result",['ai-opportunity:'+hash])).result;
 await db.query("select settle_ai_generation($1,$2,'SUCCEEDED','gpt-6-luna','resp-fixture','req-fixture',100,250,350,0,0,0,500,null)",[reserved.generation_id,reserved.reservation_token]);
 response.generationId=reserved.generation_id;response.model='gpt-6-luna';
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
  const projection=(await row(db,'select load_ai_execution_authorization_input(customer_id,id,$2) result from connected_execution_accounts where id=$1',[account,first.id])).result;
  assert.equal(first.symbol,alias?'PEPEUSDT':'BTCUSDT');
  assert.equal(first.sourceSymbol,alias?'1000PEPEUSDT':'BTCUSDT');
  assert.equal(projection.signal.symbol,first.sourceSymbol);
  assert.equal(projection.strategy_plan.market_context.symbol,first.sourceSymbol);
  assert.deepEqual(projection.strategy_plan.evidence.strategy_specific.ai_origin.plan,first);
  await assertAiExecutionLineage(projection,now);
  const wrongInstrument={...projection,signal:{...projection.signal,symbol:alias?first.symbol:'OTHERUSDT'}};
  await assert.rejects(assertAiExecutionLineage(wrongInstrument,now),/AI_NATIVE_SIGNAL_SYMBOL_MISMATCH/);
  const truth=async(k:string)=>(await row(db,"select ai_opportunity_publication_truth(id,'vip_crypto') t from ai_opportunity_events where event_type=$1",[k])).t;
  await db.exec("update hashibot_private.ai_market_rights set valid_until=fixture_ai_now()");
  assert.equal((await truth('ACTIVE')).reason,'MARKET_COMMERCIAL_PERMISSION_REQUIRED');
  assert.equal((await truth('WATCH')).allowed,false);
  assert.equal((await row(db,"select count(*) n from hashibot_private.ai_daily_admissions")).n,0);
  await db.exec("update hashibot_private.ai_market_rights set valid_until='2030-01-02'");
  assert.equal((await truth('ACTIVE')).allowed,true);assert.equal((await truth('ACTIVE')).allowed,true);
  const active=await truth('ACTIVE');
  const message=renderAiOpportunity({...active,opportunity_id:first.id,plan_hash:first.provenance.planHash,event_id:active.event.id},'vip_crypto',now);
  assert.ok(message.startsWith('<b>'+(first.side==='buy'?'🟢':'🔴')+' '+subscriberSymbol(first.sourceSymbol)+' — '+(first.side==='buy'?'BUY':'SELL')+'</b>'));
  assert.match(message,/✅ CONFIRMED/);
  assert.equal((await truth('WATCH')).allowed,true);
  assert.equal((await row(db,"select count(*) n from hashibot_private.ai_daily_admissions where consumer='vip_crypto'")).n,2);
  await db.exec("select hashibot_private.ai_take_slot('vip_crypto',gen_random_uuid(),null,false) from generate_series(1,3)");
  const profiles=async()=> (await row(db,"select ai_consumer_profile_demand(false) d")).d.scopes.map((s:any)=>s.profileId);
  assert.deepEqual(await profiles(),['PERSONAL_CRYPTO']);
  await db.query("select hashibot_private.ai_take_slot($1,gen_random_uuid(),gen_random_uuid()::text,false) from generate_series(1,3)",[account]);
  assert.deepEqual(await profiles(),[]);
  assert.equal((await truth('WATCH')).allowed,true);
  await db.exec(`insert into canonical_telegram_delivery_parts(publication_work_id,message_part,state,telegram_message_id,telegram_chat_id)
   select w.id,0,'DELIVERED','999','12345' from signal_publication_work w join canonical_lifecycle_events c on c.id=w.entity_id
   where w.destination='vip_crypto' and c.payload->>'event_type'='ACTIVE'`);
  const advance=async(s:typeof items[0]['initial'],f:ReturnType<typeof feed>,t:number)=>{
   await db.query("select set_config('fixture.ai.now',$1,false)",[new Date(t).toISOString()]);
   const {state,events}=advanceAiOpportunity(first,s,f,t);
   const receipt=await row(db,"select advance_ai_opportunity($1,$2,$3,$4,$5) v",[first.id,first.provenance.planHash,s.version,JSON.stringify(state),JSON.stringify(events)]);
   assert.equal(receipt.v.state,'SAVED');
   await row(db,"select publish_ai_opportunity_events($1)",[first.id]);
   return state;
  };
  const held=await advance(items[0].initial,{...feed(first,now+1000,[]),error:'UNAVAILABLE'},now+1000);
  const alert=await row(db,"select ai_opportunity_publication_truth(id,'admin') a,ai_opportunity_publication_truth(id,'vip_crypto') v from ai_opportunity_events where event_type='DATA_GAP'");
  assert.equal(alert.a.allowed,true);assert.equal(alert.v.allowed,false);
  const t=SOURCE_AT+300000;
  await advance(held,feed(first,t,[bar(t,100,107,99,106)]),t);
  assert.equal((await truth('TP1')).allowed,true);
  assert.equal((await row(db,"select count(*) n from hashibot_private.ai_daily_admissions where consumer='vip_crypto'")).n,5);
 }else assert.equal((await row(db,"select count(*) n from signal_publication_work where event_type='AI_OPPORTUNITY'")).n,0);
 }finally{await db.close();}
});
test('Nairobi slot locks are per room/account, retry safe, persist after closure and have no client grants',async()=>{
 const db=await fixture();try{
 for(const s of ['XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT','BTCUSDT']){
  const factors=exposureFactors(s);
  assert.deepEqual((await row(db,'select ai_capacity_exposure_factors($1) f',[s])).f,factors);
  assert.ok(factors.includes('CURRENCY_USD'));
 }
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
 assert.equal(admin.accounts[0].bonusReady,false);
 assert.ok(Number.isInteger(admin.usage.todayTokens)&&Number.isInteger(admin.usage.periodTokens));
 await db.exec("reset role");
 const permitted=async(m:string,s:string)=>(await row(db,'select hashibot_private.ai_market_allowed(a,$2,$3) v from connected_execution_accounts a where id=$1',[a,m,s])).v;
 assert.equal(await permitted('forex','GBPUSDUSDT'),false);
 assert.equal(await permitted('crypto','BTCUSDT'),true);assert.equal(await permitted('crypto','ETHUSDT'),false);
 await row(db,"select admin_bybit_policy($1,true,'GBPUSDUSDT','fixture-verified')",[a]);
 assert.equal(await permitted('forex','GBPUSDUSDT'),true);
 await db.query("update connected_execution_accounts set credential_ref='different-fixture' where id=$1",[a]);
 assert.equal(await permitted('forex','GBPUSDUSDT'),false);
 assert.equal((await row(db,'select my_bybit_watchlist($1) v',[a])).v.bonus,false);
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
test('reservation trigger keeps manual exits counted and requires verified daily trading cash flows for bonus readiness',async()=>{
 const db=await fixture();try{
 const id=await configuredProfileAccount(db,{running:false});
 // Simulate the output of the existing execution commit without placing an order.
 await db.exec(`create temp table fixture_slots(decision_id text,execution_account_id uuid,customer_id uuid,signal_id uuid,
 execution_plan_id text,state text,risk_amount numeric);
 create trigger test_reservation after insert or update of state on fixture_slots for each row execute function hashibot_private.ai_entry_slot();`);
 const insert=async()=>db.query("insert into fixture_slots select gen_random_uuid()::text,id,customer_id,gen_random_uuid(),gen_random_uuid()::text,'RESERVED',5 from connected_execution_accounts where id=$1",[id]);
 for(let i=0;i<3;i++)await insert();
 await db.exec("update fixture_slots set state='OBSERVED';update fixture_slots set state='RELEASED'");
 await assert.rejects(insert(),/DAILY_LIMIT/);
 await db.query(`update connected_execution_accounts set policy_overrides=jsonb_set(policy_overrides,'{ai_execution,personal_capital}',
 '{"baselineId":"fixture","baselineAt":"2029-12-31T00:00:00Z"}') where id=$1`,[id]);
 const ledger=(await row(db,`insert into ai_native_ledger_archives(scope_key,customer_id,execution_account_id,provider,environment,provider_account_id,
  provider_account_identity,execution_instance_id,credential_ref,baseline_id,baseline_at,baseline_balance,currency,covered_through,reconciled_through,high_water_through)
  select 'fixture',customer_id,id,'BYBIT','DEMO',account_id,provider_account_identity,execution_instance_id,credential_ref,'personal:fixture',
  '2029-12-31T00:00:00Z',5000,'USDT',fixture_ai_now(),fixture_ai_now(),fixture_ai_now() from connected_execution_accounts where id=$1 returning id`,[id])).id;
 const cash=async(k:string,v:number)=>db.query("insert into ai_native_ledger_events values($1,'CASH',gen_random_uuid()::text,fixture_ai_now(),$2,$3,false,'{}','fixture',fixture_ai_now())",[ledger,k,v]);
 await db.exec("set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111'");
 const status=async()=>(await row(db,"select my_bybit_watchlist($1) v",[id])).v;
 await cash('DEPOSIT',1000);await cash('TRADING',-3);
 assert.equal((await status()).confirmed,3);assert.equal((await status()).net,-3);
 await cash('TRADING',8);assert.equal((await status()).bonusReady,false);
 await row(db,'select admin_bybit_policy($1,true)',[id]);
 assert.equal((await status()).bonusReady,true);
 await assert.rejects(insert(),/DAILY_LIMIT/); // no ranked plan or objective receipt
 // Exercise the actual table and both reservation triggers. A temporary
 // table alone cannot catch the fourth reservation blocking itself.
 const owner='11111111-1111-4111-8111-111111111111',signal=crypto.randomUUID();
 const decision='fixture-bonus',execution='bonus-execution',expiresAt='2030-01-01T09:01:00Z';
 const source={id:signal,symbol:'BTCUSDT',market:'crypto',provenance:{planHash:'c'.repeat(64)},
   decision:{schema:'bybit-decision/v1',rank:1,rewardR:2.5,maxSpreadBps:4,rankExpiresAt:expiresAt}};
 const objective={plannedNetRewardToRisk:2.2,riskHeadroomAmount:20,authorizedRiskAmount:5,expiresAt};
 const artifact={execution_plan_id:execution,routing:{account_id:id,canonical_symbol:'BTCUSDT',provider_symbol:'BTCUSDT'},
   ai_management:{kind:'FULL_TARGET',opportunityId:signal},risk_decision:{decision_id:decision},orders:[{role:'ENTRY',quantity:1}]};
 await db.query(`with r as (insert into ai_opportunity_runs(input_hash,source_key,policy_version,mode,input,input_canonical,expires_at)
  values(repeat('a',64),repeat('b',64),1,'PUBLISH',$4,$4::jsonb::text,$1) returning id)
  insert into ai_opportunity_plans(id,plan_hash,plan,state,status,version,policy_version,mode,run_id,free_sampled)
  select $2,repeat('c',64),$3,'{"status":"ACTIVE","version":1}','ACTIVE',1,1,'PUBLISH',id,false from r`,[expiresAt,signal,JSON.stringify(source),JSON.stringify((await packet()).input)]);
 await db.query("insert into ai_execution_signals(id,opportunity_id,plan_hash,signal,strategy_plan,created_at,expires_at) values($1,$1,repeat('c',64),'{}','{}',fixture_ai_now(),$2)",[signal,expiresAt]);
 await db.query("insert into execution_account_policy_decisions(id,customer_id,execution_account_id,signal_id,decision,decision_evidence)values($1,$2,$3,$4,'ALLOW',$5)",[decision,owner,id,signal,JSON.stringify({aiAdmission:{objective}})]);
 await db.query("insert into certified_runtime_artifacts(evaluation_id,account_id,strategy_plan_id,risk_decision,capital_allocation_plan,execution_plan)values('fixture-bonus',$1,'bonus','{}','{}',$2)",[id,JSON.stringify(artifact)]);
 const reserve=()=>db.query(`insert into ai_execution_reservations(decision_id,customer_id,execution_account_id,signal_id,execution_plan_id,ai_source_version,risk_amount,margin_amount,notional_amount)
  values($1,$2,$3,$4,$5,1,5,10,100)`,[decision,owner,id,signal,execution]);
 await cash('TRADING',-10);
 await assert.rejects(reserve(),/DAILY_LIMIT/);
 await cash('TRADING',10);
 await reserve();
 assert.equal((await status()).used,4);
 await assert.rejects(insert(),/DAILY_LIMIT/);
 await db.exec("select set_config('fixture.ai.now','2030-01-01T09:10:00Z',false)");
 assert.equal((await status()).bonusReady,false);
 }finally{await db.close();}
});
