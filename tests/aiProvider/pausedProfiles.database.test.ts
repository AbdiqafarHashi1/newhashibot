import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {PGlite} from '@electric-sql/pglite';
import {createStandardProfileDatabase,installStandardProfiles,installPausedProfileEditing,setupProfileSource,configuredProfileAccount,prepareProfileInput,completeProfileSource,profileRow as row,initialProfileNow} from './standardProfiles.database.fixtures.ts';
import {owner,other} from './authority.database.fixtures.ts';
import {SOURCE_AT,iso,observation,opportunityConsumerOptions,bar,feed} from '../aiPolicy/aiOpportunity.fixtures.ts';
import {parseAiConsumerCatalog} from '../../supabase/functions/_shared/ai-consumer-catalog.ts';
import {AI_CONSUMER_PROFILES,AI_CONSUMER_HOLDING_BOUNDS,type AiConsumerCatalog} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
import {AI_OPPORTUNITY_DECISION_POLICY,buildAiOpportunityInput,aiOpportunityEvidenceScope,type AiOpportunityInput,type AiOpportunityPolicy} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {aiOpportunityHash,canonicalAiValue} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {initialAiOpportunityState,advanceAiOpportunity} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {scannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import {scannerReviewInput,scannerReviewBatchKey,type ScannerAiPolicy} from '../../supabase/functions/_shared/scanner-ai-review.ts';
import {vipCandidate} from '../../supabase/functions/_shared/vip-engine/unified-arbitration.ts';

const edited={maximumHoldingSeconds:{SCALP:null,INTRADAY:14400},preferredManagement:'FULL_TARGET'};
async function state(db:PGlite){return(await row(db,'select ai_consumer_profile_edit_state() value')).value;}
async function catalog(db:PGlite):Promise<AiConsumerCatalog>{const s=await state(db);return parseAiConsumerCatalog({revision:s.revision,profiles:s.catalog});}
async function save(db:PGlite,revision=1,profile='PERSONAL_CRYPTO',changes:unknown=edited,actor=owner){return(await row(db,'select save_ai_consumer_profile($1,$2,$3,$4) value',[actor,revision,profile,JSON.stringify(changes)])).value;}
async function program(db:PGlite,mode:'OFF'|'PUBLISH'|'SHADOW',patch:Record<string,unknown>={}){
 const p=await row(db,'select * from ai_opportunity_program');
 return(await row(db,'select save_ai_opportunity_program($1,$2,$3) value',[owner,p.version,JSON.stringify({mode,valid_until:mode==='OFF'?null:iso(initialProfileNow+86400000),...patch})])).value;
}
async function claimInput(db:PGlite,input:AiOpportunityInput,source=aiOpportunityEvidenceScope(input)){return(await row(db,'select begin_ai_opportunity_generation($1,$2,$3,$4,$5,$6) value',[await aiOpportunityHash(input),await aiOpportunityHash(source),JSON.stringify(input),canonicalAiValue(input),input.policyVersion,canonicalAiValue(source)])).value;}
async function review(db:PGlite,current:AiConsumerCatalog){
 let p=await row<ScannerAiPolicy>(db,'select * from scanner_ai_review_policy');
 if(p.mode==='OFF'){await db.query("select save_scanner_ai_review_policy($1,$2,'REVIEW',12,2,24,300,8000,512,$3)",[owner,p.version,iso(initialProfileNow+86400000)]);p=await row(db,'select * from scanner_ai_review_policy');}
 const policy={...p,approved_at:new Date(p.approved_at!).toISOString(),valid_until:new Date(p.valid_until!).toISOString()};
 const candidate=vipCandidate('vip-v1:CR-COMPRESSION:BTCUSDT:LONG:1','BTCUSDT','vip_crypto','LONG','native',101,95,105,Array.from({length:55},(_,i)=>bar(SOURCE_AT-(54-i)*900000,100,102,99,101)),{strategyId:'CR-COMPRESSION',frame:'15m',source:'BINANCE_SPOT_KLINES',regime:'Observed stable range',entryExpiresAt:initialProfileNow+300000,management:'Original stop and named target',maximumHoldingSeconds:2700},current);
 const input=scannerReviewInput([candidate],{pipelineMode:'PUBLISH',now:initialProfileNow,policy,catalog:current}),key=await scannerReviewBatchKey(input,policy.version),run=crypto.randomUUID();
 await db.query('insert into scanner_runs(id)values($1)',[run]);
 return{input,begin:async()=>(await row(db,"select begin_scanner_ai_review($1,$2,'PUBLISH',$3,$4) value",[key,run,policy.version,JSON.stringify(input)])).value};
}

test('paused owner edits change one supported profile, revise all ten and retain immutable compact history without enabling anything',async()=>{
 const db=await createStandardProfileDatabase();try{
  const initial=await state(db);assert.equal(initial.editable,true);assert.deepEqual(initial.blockers,[]);assert.deepEqual(initial.catalog,AI_CONSUMER_PROFILES);
  const p=await row(db,'select * from ai_opportunity_program');assert.equal(p.mode,'OFF');assert.equal(p.max_symbols_per_pass,16);assert.equal(p.max_plans_per_run,4);assert.equal(p.daily_generation_limit,96);assert.equal(p.min_interval_seconds,900);assert.deepEqual(p.frames,['15m']);
  assert.deepEqual((await row(db,'select decision_policy from ai_standard_consumer_catalog')).decision_policy,AI_OPPORTUNITY_DECISION_POLICY);
  assert.deepEqual((await db.query<{symbol:string}>("select symbol from ai_opportunity_roster where market='forex' and enabled order by symbol")).rows.map(r=>r.symbol),['AUDUSD','EURUSD','GBPUSD','USDCAD','USDJPY','XAUUSD']);
  assert.equal((await row(db,"select count(*)::int n from ai_opportunity_roster where market='crypto' and enabled")).n,15);
  for(const role of ['anon','authenticated'])for(const signature of ['public.ai_consumer_profile_edit_state()','public.save_ai_consumer_profile(uuid,integer,text,jsonb)'])assert.equal((await row(db,"select has_function_privilege($1,$2,'EXECUTE') allowed",[role,signature])).allowed,false);
  assert.equal((await row(db,"select has_table_privilege('service_role','ai_standard_consumer_catalog','UPDATE') allowed")).allowed,false);
  await assert.rejects(save(db,1,'PERSONAL_CRYPTO',edited,other),/ADMIN_AUTHORIZATION_REQUIRED/);
  for(const changes of [{purpose:'invented'},{allowedTracks:['SWING']},{preferredManagement:'TRAIL_WITHOUT_STOP'},{maximumHoldingSeconds:{SCALP:null,INTRADAY:null}},{maximumHoldingSeconds:{SCALP:299,INTRADAY:900}},{maximumHoldingSeconds:{SCALP:14401,INTRADAY:900}},{maximumHoldingSeconds:{SCALP:300,INTRADAY:901}},{maximumHoldingSeconds:{SCALP:300,INTRADAY:86401}},{maximumHoldingSeconds:{SCALP:300}}])await assert.rejects(save(db,1,'PERSONAL_CRYPTO',changes),/AI_CONSUMER_PROFILE_/);
  const result=await save(db);assert.equal(result.state,'SAVED');assert.equal(result.revision,2);assert.equal(result.editable,true);assert.equal(result.catalog.length,10);assert.ok(result.catalog.every((x:any)=>x.revision===2));
  const selected=result.catalog.find((x:any)=>x.id==='PERSONAL_CRYPTO');assert.deepEqual(selected.maximumHoldingSeconds,edited.maximumHoldingSeconds);assert.deepEqual(selected.allowedTracks,['INTRADAY']);assert.equal(selected.preferredManagement,'FULL_TARGET');
  for(const profile of initial.catalog)if(profile.id!=='PERSONAL_CRYPTO')assert.deepEqual(result.catalog.find((x:any)=>x.id===profile.id),{...profile,revision:2});
  assert.equal((await save(db,2)).state,'UNCHANGED');await assert.rejects(save(db,1),/CHANGED_RELOAD_REQUIRED/);
  const history=await row(db,'select * from ai_consumer_profile_history');assert.equal(history.previous_revision,1);assert.equal(history.revision,2);assert.equal(history.actor_id,owner);assert.deepEqual(history.new_values,edited);
  assert.equal((await row(db,'select count(*)::int n from ai_consumer_profile_history')).n,1);
  await assert.rejects(db.exec("update ai_consumer_profile_history set profile_id='SIGNAL_CRYPTO'"),/HISTORY_IMMUTABLE/);
  assert.equal((await row(db,'select mode from ai_opportunity_program')).mode,'OFF');assert.equal((await row(db,'select is_enabled from scanner_config')).is_enabled,false);assert.equal((await row(db,'select count(*)::int n from ai_generation_requests')).n,0);
  assert.deepEqual(AI_CONSUMER_HOLDING_BOUNDS,{SCALP:{minimum:300,maximum:14400,step:300},INTRADAY:{minimum:900,maximum:86400,step:300}});
 }finally{await db.close();}
});

test('installing coverage defaults preserves a running source and its already-approved disabled Forex pairs',async()=>{
 const db=await createStandardProfileDatabase(false);try{
  await installStandardProfiles(db,false);await setupProfileSource(db);
  await db.exec("update ai_opportunity_roster set enabled=false where symbol='EURUSD'");
  const source=(await row(db,'select to_jsonb(p) value from ai_opportunity_program p')).value,roster=(await db.query('select * from ai_opportunity_roster order by market,symbol')).rows;
  await installPausedProfileEditing(db);
  assert.deepEqual((await row(db,'select to_jsonb(p) value from ai_opportunity_program p')).value,source);
  assert.deepEqual((await db.query('select * from ai_opportunity_roster order by market,symbol')).rows,roster);
  assert.equal((await state(db)).editable,false);assert.ok((await state(db)).blockers.some((b:any)=>b.code==='AI_PROFILE_SOURCE_MUST_BE_OFF'));
 }finally{await db.close();}
});

test('source, scanner, running accounts and in-flight claims block edits; a collected stale hybrid pass cannot claim after revision changes',async()=>{
 const db=await createStandardProfileDatabase();try{
  const a=await configuredProfileAccount(db);assert.ok((await state(db)).blockers.some((b:any)=>b.code==='AI_PROFILE_ACTIVE_EXECUTION_ACCOUNTS'));await assert.rejects(save(db),/AI_PROFILE_EDIT_BLOCKED/);
  await db.query("update connected_execution_accounts set runtime_control='PAUSE_NEW_ENTRIES' where id=$1",[a]);
  await db.exec('update scanner_config set is_enabled=true');assert.ok((await state(db)).blockers.some((b:any)=>b.code==='AI_PROFILE_SCANNER_MUST_BE_OFF'));await assert.rejects(save(db),/AI_PROFILE_EDIT_BLOCKED/);await db.exec('update scanner_config set is_enabled=false');
  await setupProfileSource(db);const source=await prepareProfileInput(db),claim=await source.begin();assert.equal(claim.state,'CLAIMED');
  assert.ok((await state(db)).blockers.some((b:any)=>b.code==='AI_PROFILE_SOURCE_CLAIMS_PENDING'));await program(db,'OFF');await assert.rejects(save(db),/AI_PROFILE_EDIT_BLOCKED/);
  await db.query("select finish_ai_opportunity_generation($1,$2,null,'[]',null,'OWNER_PAUSED_NO_GENERATION')",[claim.run.id,claim.run.claim_token]);
  const old=await review(db,await catalog(db));assert.equal((await state(db)).editable,true);
  assert.equal((await save(db)).revision,2);await assert.rejects(old.begin(),/SCANNER_AI_CONSUMER_PROFILE_CHANGED/);
  assert.equal((await row(db,'select count(*)::int n from scanner_ai_reviews')).n,0);
  const fresh=await review(db,await catalog(db)),pending=await fresh.begin();assert.equal(pending.state,'CLAIMED');
  assert.ok((await state(db)).blockers.some((b:any)=>b.code==='AI_PROFILE_HYBRID_REVIEWS_PENDING'));await assert.rejects(save(db,2,'PERSONAL_CRYPTO',{preferredManagement:'TP1_THEN_RUNNER'}),/AI_PROFILE_EDIT_BLOCKED/);
  await db.query("select set_config('fixture.ai.now',$1,false)",[iso(initialProfileNow+91000)]);
  assert.equal((await state(db)).editable,true,'an expired claim cannot create a current approval');assert.equal((await row(db,'select count(*)::int n from ai_generation_requests')).n,0);
 }finally{await db.close();}
});

test('queued and uncertain native entries block editing while existing protected positions and close work remain untouched',async()=>{
 const db=await createStandardProfileDatabase();try{
  const a=await configuredProfileAccount(db,{market:'forex',running:false}),command=crypto.randomUUID();
  await db.query("insert into mt5_commands(id,account_id,operation,payload,status,expires_at)values($1,$2,'OPEN_POSITION',$3,'received',fixture_ai_now()+interval '1 minute')",[command,a,JSON.stringify({execution_account_id:a})]);
  assert.ok((await state(db)).blockers.some((b:any)=>b.code==='AI_PROFILE_MT5_ENTRIES_PENDING'));await assert.rejects(save(db),/AI_PROFILE_EDIT_BLOCKED/);
  await db.query("update mt5_commands set status='unknown',expires_at=fixture_ai_now()-interval '1 minute' where id=$1",[command]);assert.equal((await state(db)).editable,false,'expiry does not resolve an uncertain submission');
  await db.query("update mt5_commands set operation='CLOSE_POSITION',status='received',expires_at=fixture_ai_now()+interval '1 minute' where id=$1",[command]);
  const truth=crypto.randomUUID();await db.query("insert into mt5_account_execution_truth(id,customer_id,execution_account_id,lifecycle_state)values($1,$2,$3,'SUBMISSION_UNCERTAIN')",[truth,owner,a]);
  assert.ok((await state(db)).blockers.some((b:any)=>b.code==='AI_PROFILE_MT5_ENTRY_RECONCILIATION'));await assert.rejects(save(db),/AI_PROFILE_EDIT_BLOCKED/);
  await db.query("update mt5_account_execution_truth set lifecycle_state='PROTECTED' where id=$1",[truth]);
  assert.equal((await save(db)).state,'SAVED');assert.equal((await row(db,'select operation,status from mt5_commands where id=$1',[command])).operation,'CLOSE_POSITION');assert.equal((await row(db,'select lifecycle_state from mt5_account_execution_truth where id=$1',[truth])).lifecycle_state,'PROTECTED');
 }finally{await db.close();}
});

test('edited holding limits govern current demand and source claims; the saved revision reaches a real new plan',async()=>{
 const db=await createStandardProfileDatabase();try{
  await save(db,1,'SIGNAL_CRYPTO',{maximumHoldingSeconds:{SCALP:300,INTRADAY:null}});await setupProfileSource(db);await program(db,'PUBLISH',{frames:['15m']});
  const demand=(await row(db,'select ai_consumer_profile_demand(false) value')).value;assert.equal(demand.revision,2);assert.ok(!demand.scopes.some((s:any)=>s.profileId==='SIGNAL_CRYPTO'));
  assert.equal((await row(db,"select hashibot_private.ai_standard_profile_frame('SIGNAL_CRYPTO','15m',true,true) value")).value,false);
  await program(db,'OFF');await save(db,2,'SIGNAL_CRYPTO',{maximumHoldingSeconds:{SCALP:900,INTRADAY:null}});await program(db,'PUBLISH');
  const input=await prepareProfileInput(db,{frame:'15m'}),claimed=await input.begin();assert.equal(claimed.state,'CLAIMED');assert.equal(input.input.consumerProfileRevision,3);
  const done=await completeProfileSource(db,input.input,claimed);assert.equal(done.result.state,'COMPLETE');assert.equal(done.plans[0].consumerProfile!.revision,3);assert.equal(done.plans[0].maxHoldBars,1);
  assert.equal((await row(db,"select hashibot_private.ai_standard_profile_plan_matches($1,'SIGNAL_CRYPTO') allowed",[JSON.stringify(done.plans[0])])).allowed,true);
  const stale=structuredClone(input.input);stale.consumerProfileRevision=2;stale.consumerProfiles=stale.consumerProfiles.map(p=>({...p,revision:2}));await assert.rejects(claimInput(db,stale),/AI_CONSUMER_PROFILE_INPUT_REQUIRED/);
 }finally{await db.close();}
});

test('all sixteen focused assets fit one actual bounded source request; six-plan and daily limits do not alter the shared money allowance',async()=>{
 const db=await createStandardProfileDatabase();try{
  await setupProfileSource(db);await program(db,'PUBLISH',{frames:['15m'],max_symbols_per_pass:16,max_plans_per_run:6,daily_generation_limit:192,min_interval_seconds:900});
  await assert.rejects(program(db,'PUBLISH',{max_plans_per_run:7}),/check constraint/);await assert.rejects(program(db,'PUBLISH',{max_symbols_per_pass:17}),/check constraint/);await assert.rejects(program(db,'PUBLISH',{daily_generation_limit:193}),/check constraint/);
  const coins=['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','AVAXUSDT','LINKUSDT','DOTUSDT'],fx=['XAUUSD','EURUSD','GBPUSD','USDJPY','AUDUSD','USDCAD'];
  const observations=[...coins.map(s=>observation(s,initialProfileNow,'15m')),...fx.map(s=>scannerObservation(s,'vip_forex_gold','15m',Array.from({length:60},(_,i)=>bar(SOURCE_AT-(59-i)*900000,99,102,98,100)),{source:'SIGNAL_FOREX_READER',provider:'MT5',identity:'fixture-observed-forex',url:'https://fixture.example/candles',priceBasis:'BID'},[],initialProfileNow)!)];
  const p=await row<AiOpportunityPolicy>(db,'select * from ai_opportunity_program'),policy={...p,approved_at:new Date(p.approved_at!).toISOString(),valid_until:new Date(p.valid_until!).toISOString()};
  const input=await buildAiOpportunityInput(observations,policy,initialProfileNow,{requested:16,failed:[],...opportunityConsumerOptions([...coins,...fx],['SIGNAL_CRYPTO','SIGNAL_FOREX'],await catalog(db))});
  assert.equal(input.observations.length,16);assert.equal(input.maxPlans,6);assert.equal(new Set(input.observations.map(o=>o.symbol)).size,16);
  assert.equal((await row(db,'select ai_unreviewed_opportunity_observations($1) value',[JSON.stringify(observations)])).value.length,16);
  await assert.rejects(db.query('select ai_unreviewed_opportunity_observations($1)',[JSON.stringify([...observations,observation('LTCUSDT',initialProfileNow,'15m')])]),/AI_MARKET_OBSERVATION_INPUT_INVALID/);
  const money=await row(db,'select to_jsonb(p) value from ai_generation_budget_policy p');
  const forged=structuredClone(input);forged.maxPlans=7;await assert.rejects(claimInput(db,forged,aiOpportunityEvidenceScope(input)),/AI_OPPORTUNITY_PLAN_LIMIT_INVALID/);
  const claim=await claimInput(db,input);assert.equal(claim.state,'CLAIMED');const done=await completeProfileSource(db,input,claim,{empty:true});assert.equal(done.result.state,'COMPLETE');assert.deepEqual(done.result.opportunity_ids,[]);
  assert.equal((await row(db,'select count(*)::int n from ai_generation_requests')).n,1);assert.deepEqual((await row(db,'select to_jsonb(p) value from ai_generation_budget_policy p')).value,money.value);assert.equal((await row(db,'select count(*)::int n from ai_opportunity_observation_claims')).n,16);
 }finally{await db.close();}
});

test('profile edit changes hashed account evidence and revokes old entry bindings while delivered active-plan outcomes continue',async()=>{
 const db=await createStandardProfileDatabase();try{
  await setupProfileSource(db);const a=await configuredProfileAccount(db),source=await prepareProfileInput(db,{profileIds:['PERSONAL_CRYPTO','SIGNAL_CRYPTO']}),claim=await source.begin(),done=await completeProfileSource(db,source.input,claim),plan=done.plans[0];
  const activeNow=SOURCE_AT+310000;await db.query("select set_config('fixture.ai.now',$1,false)",[iso(activeNow)]);
  const active=advanceAiOpportunity(plan,initialAiOpportunityState(plan),feed(plan,activeNow,[bar(SOURCE_AT+300000)],101),activeNow);await db.query('select advance_ai_opportunity($1,$2,1,$3,$4)',[plan.id,plan.provenance.planHash,JSON.stringify(active.state),JSON.stringify(active.events)]);
  assert.equal((await row(db,'select project_ai_opportunity_for_execution($1,$2) n',[plan.id,plan.provenance.planHash])).n,1);
  await db.query('select publish_ai_opportunity_events($1)',[plan.id]);const event=active.events.find(e=>e.type==='ACTIVE')!,work=await row(db,'select id from signal_publication_work where event_key=$1',['ai-opportunity:'+event.id+':vip_crypto']);
  await db.query("insert into canonical_telegram_delivery_parts(publication_work_id,message_part,state,telegram_message_id,telegram_chat_id)values($1,0,'DELIVERED','profile-edit-fixture','-1001234567890')",[work.id]);
  await program(db,'OFF');await db.query("update connected_execution_accounts set runtime_control='PAUSE_NEW_ENTRIES' where id=$1",[a]);assert.ok((await state(db)).blockers.some((b:any)=>b.code==='AI_PROFILE_AUTHORIZATION_WORK_PENDING'));
  await db.query("update account_signal_authorization_jobs set state='RECORDED',dispatch_state='EXPIRED' where execution_account_id=$1",[a]);
  // A native reservation retains its exact artifact/capacity identity even while
  // paused. Only an observed entry can leave the pending-entry edit boundary.
  const decision='profile-edit-reservation',artifact={execution_plan_id:'profile-edit-plan',routing:{account_id:a,canonical_symbol:plan.symbol,provider_symbol:plan.symbol},ai_management:{kind:'TP1_THEN_RUNNER',opportunityId:plan.id},risk_decision:{decision_id:decision},orders:[{role:'ENTRY',quantity:1}]};
  await db.query("insert into execution_account_policy_decisions(id,customer_id,execution_account_id,signal_id,decision)values($1,$2,$3,$4,'ALLOW')",[decision,owner,a,plan.id]);
  await db.query("insert into certified_runtime_artifacts(evaluation_id,account_id,strategy_plan_id,risk_decision,capital_allocation_plan,execution_plan)values('profile-edit-evaluation',$1,'profile-edit-fixture','{}','{}',$2)",[a,JSON.stringify(artifact)]);
  await db.query("insert into ai_execution_reservations(decision_id,customer_id,execution_account_id,signal_id,execution_plan_id,ai_source_version,risk_amount,margin_amount,notional_amount)values($1,$2,$3,$4,'profile-edit-plan',1,5,10,100)",[decision,owner,a,plan.id]);
  for(const status of ['RESERVED','SUBMITTED','UNCERTAIN']){await db.query('update ai_execution_reservations set state=$1 where decision_id=$2',[status,decision]);assert.ok((await state(db)).blockers.some((b:any)=>b.code==='AI_PROFILE_ENTRY_RESERVATIONS_PENDING'));await assert.rejects(save(db),/AI_PROFILE_EDIT_BLOCKED/);}
  await db.query("update ai_execution_reservations set state='OBSERVED' where decision_id=$1",[decision]);
  const load=async()=>(await row(db,'select load_ai_execution_authorization_input($1,$2,$3) value',[owner,a,plan.id])).value;
  const before=await load();assert.equal(before.consumer_profile_catalog.revision,1);assert.equal((await save(db)).state,'SAVED');const after=await load();assert.equal(after.consumer_profile_catalog.revision,2);assert.notEqual(after.evidence_hash,before.evidence_hash);
  assert.equal((await row(db,"select hashibot_private.ai_standard_profile_plan_matches($1,'PERSONAL_CRYPTO') allowed",[JSON.stringify(plan)])).allowed,false);assert.equal((await row(db,'select ai_account_entry_current($1,$2) allowed',[a,plan.id])).allowed,false);
  const later=SOURCE_AT+610000;await db.query("select set_config('fixture.ai.now',$1,false)",[iso(later)]);const reached=advanceAiOpportunity(plan,active.state,feed(plan,later,[bar(SOURCE_AT+600000,101,106,100,105)]),later);
  await db.query('select advance_ai_opportunity($1,$2,2,$3,$4)',[plan.id,plan.provenance.planHash,JSON.stringify(reached.state),JSON.stringify(reached.events)]);const tp1=reached.events.find(e=>e.type==='TP1')!;assert.ok(tp1);
  assert.equal((await row(db,'select ai_opportunity_publication_truth($1,$2) value',[tp1.id,'vip_crypto'])).value.allowed,true);assert.deepEqual((await row(db,'select plan from ai_opportunity_plans where id=$1',[plan.id])).plan,plan);
  assert.equal((await row(db,'select count(*)::int n from execution_orders')).n,0);
 }finally{await db.close();}
});

test('rotating crypto plans retain the observed trend direction at the actual database finish boundary',async()=>{
 for(const reverse of [false,true]){
  const db=await createStandardProfileDatabase();try{
   await setupProfileSource(db);const current=await catalog(db),p=await row<AiOpportunityPolicy>(db,'select * from ai_opportunity_program'),policy={...p,approved_at:new Date(p.approved_at!).toISOString(),valid_until:new Date(p.valid_until!).toISOString()};
   const candles=Array.from({length:60},(_,i)=>{const close=90+i*.2;return bar(SOURCE_AT-(59-i)*900000,close-.1,close+2,close-2,close);});
   const base=observation('NEARUSDT',initialProfileNow,'15m'),observed=scannerObservation('NEARUSDT','vip_crypto','15m',candles,base,[],initialProfileNow)!;
   assert.equal(observed.facts.meanAlignment,'UPWARD_ALIGNMENT');
   const marker={id:'trend-candidate:'+observed.id,kind:'AI_TREND_CANDIDATE',source:'HASHIBOT_OBSERVED_TREND_SCREEN',symbol:'NEARUSDT',url:observed.url,observedAt:iso(initialProfileNow),expiresAt:iso(initialProfileNow+90000),facts:{role:'ROTATING_TREND',direction:'buy',observationId:observed.id,quoteVolume24h:1000000,efficiency:.8,screeningRank:1}};
   const input=await buildAiOpportunityInput([observed],policy,initialProfileNow,{requested:1,failed:[],context:[marker],...opportunityConsumerOptions(['NEARUSDT'],['SIGNAL_CRYPTO'],current)});
   const claim=await claimInput(db,input),done=await completeProfileSource(db,input,claim,{mutatePlan:plan=>{if(reverse){plan.side='sell';plan.confirmation.operator='BELOW';plan.stop=105;plan.tp1=95;plan.tp2=90;}}});
   assert.equal(done.result.state,reverse?'HELD':'COMPLETE');if(reverse)assert.equal(done.result.reason,'AI_OPPORTUNITY_ROTATING_TREND_REQUIRED');
  }finally{await db.close();}
 }
});
