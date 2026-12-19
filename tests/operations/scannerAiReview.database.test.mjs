import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';

const schema=`
create role anon;create role authenticated;create role service_role;
create schema auth;create table auth.users(id uuid primary key);
create function auth.role() returns text language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claim.role',true),''),'service_role')$$;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table scanner_runs(id uuid primary key);
create table profiles(id uuid primary key references auth.users(id),role text);
create function public.is_admin() returns boolean language sql security definer stable as $$select exists(select 1 from profiles where id=auth.uid() and role='admin')$$;
create table phase_o_agent_configurations(role text primary key,enabled boolean not null default false,model text not null default 'gemini-3.7-flash',paused_at timestamptz,monthly_budget_units integer not null default 0,permitted_tasks text[] default array['MARKET_CONTEXT','EDUCATION'],updated_by uuid references auth.users(id),updated_at timestamptz default now());
insert into phase_o_agent_configurations(role)values('CONTENT_PROOF'),('GROWTH_ENGAGEMENT'),('CUSTOMER_GUIDE');
create table phase_o_campaigns(id uuid primary key default gen_random_uuid(),status text default 'DRAFT',budget_units integer default 0,spent_units integer default 0,updated_at timestamptz default now());
create table phase_o_agent_jobs(id uuid primary key default gen_random_uuid(),role text references phase_o_agent_configurations,task text,campaign_id uuid references phase_o_campaigns,status text default 'CLAIMED',lease_expires_at timestamptz default now()+interval '5 minutes');
create table phase_o_drafts(id uuid primary key default gen_random_uuid(),job_id uuid references phase_o_agent_jobs,version integer,content text,content_hash text,artifact_id uuid,destination_id uuid,offer_code text,usage_units integer default 0);
create table phase_o_usage(id uuid primary key default gen_random_uuid(),job_id uuid not null references phase_o_agent_jobs,campaign_id uuid references phase_o_campaigns,role text,model text,usage_units integer,created_at timestamptz default now());
create table phase_o_audit(id bigint generated always as identity,actor_id uuid,event_type text,entity_type text,entity_id text,safe_metadata jsonb,created_at timestamptz default now());
`;

test('scanner AI SQL policy, claims, shared allowance and immutable selection receipts',async(t)=>{
 // Start at 00:01 EAT to reproduce the midnight boundary. Advance the
 // PGlite clock instead of moving reviews into the preceding Nairobi day.
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-19T21:01:00Z')});
 const db=new PGlite(),owner=crypto.randomUUID(),customer=crypto.randomUUID(),run=crypto.randomUUID();
 try{
  await db.exec(schema);
  await db.exec(await readFile('supabase/migrations/20261213014408_professional_ai_generation_budget.sql','utf8'));
  await db.exec(await readFile('supabase/migrations/20261213023842_bounded_scanner_ai_review.sql','utf8'));
  await db.query('insert into auth.users values($1),($2)',[owner,customer]);
  await db.query("insert into profiles values($1,'admin'),($2,'user')",[owner,customer]);
  await db.query('insert into scanner_runs values($1)',[run]);
  await db.exec('update phase_o_agent_configurations set enabled=true,monthly_budget_units=10000000');
  await db.query("select save_ai_generation_budget($1,true,100000000,500000000,10000000,50000000,now()-interval '1 hour',now()+interval '20 days')",[owner]);
  const getPolicy=async()=>(await db.query('select * from scanner_ai_review_policy')).rows[0];
  const save=async(mode='SHADOW',extra={})=>{
   const p=await getPolicy();
   return (await db.query("select to_jsonb(save_scanner_ai_review_policy($1,$2,$3,12,$4,$5,300,8000,2400,clock_timestamp()+interval '7 days')) value",[extra.actor??owner,extra.version??p.version,mode,extra.shift??2,extra.limit??24])).rows[0].value;
  };
  const makeInput=async(extra={})=>({contract:'qualified-scanner-review/v1',scope:'VIP_SIGNAL_SELECTION',pipelineMode:'PUBLISH',
   candidates:[{id:'a',symbol:'BTCUSDT',channel:'vip_crypto',direction:'LONG',lane:'native',score:90},{id:'b',symbol:'BTCUSDT',channel:'vip_crypto',direction:'LONG',lane:'legacy',score:89},{id:'c',symbol:'ETHUSDT',channel:'vip_crypto',direction:'LONG',lane:'native',score:80}],
   baselineOrder:['a','b','c'],baselineWinners:['a','c'],conflictIds:[],
   expiresAt:(await db.query("select clock_timestamp()+interval '90 seconds' as expiry")).rows[0].expiry.toISOString(),...extra});
  const begin=async(char,extra={})=>{
   const p=await getPolicy();return(await db.query('select begin_scanner_ai_review($1,$2,$3,$4,$5::jsonb) value',[char.repeat(64),run,extra.mode??'PUBLISH',extra.version??p.version,JSON.stringify(await makeInput(extra.input))])).rows[0].value;
  };
  const reserve=async(row,provider='openai')=>(await db.query("select reserve_ai_generation($1,'scanner_candidate_review','CONTENT_PROOF','MARKET_CONTEXT',$2,'gpt-6.2-sol','deep',1000,512,null,null) value",['scanner-review:'+row.batch_key,provider])).rows[0].value;
  const settle=async(g)=>(await db.query("select settle_ai_generation($1,$2,'SUCCEEDED','gpt-6.2-sol','resp_fixture','req_fixture',100,20,120,5,10,0,200,null) value",[g.generation_id,g.reservation_token])).rows[0].value;
  const finish=async(row,g,order=['b','a','c'],winners=['b','c'],reason=null,token=row.claim_token)=>(await db.query('select finish_scanner_ai_review($1,$2,$3,$4::jsonb,$5::text[],$6::text[],$7::jsonb,$8) value',[row.id,token,g?.generation_id??null,reason?null:JSON.stringify({assessment:[],ranking:order.map(candidateId=>({candidateId})),conflicts:[],researchSuggestions:[],uncertainties:[]}),reason?null:order,reason?null:winners,JSON.stringify({provider:'forged',responseId:'forged',generationId:'forged'}),reason])).rows[0].value;
  const allowNext=()=>t.mock.timers.tick(301000);
  let first,firstGeneration;
  await t.test('starts OFF; explicit expiring admin authority and optimistic version are required',async()=>{
   assert.equal((await getPolicy()).mode,'OFF');assert.equal((await begin('a')).reason,'SCANNER_AI_POLICY_INACTIVE');
   await assert.rejects(save('RERANK',{actor:customer}),/ADMIN_AUTHORIZATION_REQUIRED/);
   const p=await save('SHADOW');assert.equal(p.version,2);assert.equal(p.mode,'SHADOW');
   await assert.rejects(save('RERANK',{version:1}),/POLICY_CHANGED_RELOAD_REQUIRED/);
   await assert.rejects(db.query('select save_scanner_ai_review_policy($1,2,$2,12,2,24,300,8000,2400,null)',[owner,'RERANK']),/EXPIRY_REQUIRED/);
   assert.equal((await db.query("select count(*)::int n from phase_o_audit where event_type='SCANNER_AI_POLICY_SAVED'")).rows[0].n,1);
  });
  await t.test('only actual VIP signal claims can reserve shared tokens, never execution or a synthetic batch',async()=>{
   await assert.rejects(begin('a',{mode:'EXECUTION'}),/SCOPE_OR_INPUT_INVALID/);
   await assert.rejects(begin('a',{input:{scope:'OBSERVED_ACCOUNT_EXECUTION'}}),/SCOPE_OR_INPUT_INVALID/);
   await assert.rejects(reserve({batch_key:'f'.repeat(64)}),/ACTIVE_CLAIM_REQUIRED/);
   first=(await begin('a')).review;assert.ok(first.claim_token);assert.equal(first.status,'PENDING');
   await assert.rejects(reserve(first,'gemini'),/AI_MARKET_PROVIDER_REQUIRED/);
   firstGeneration=await reserve(first);assert.ok(firstGeneration.generation_id);
   assert.equal((await db.query('select operation from ai_generation_requests where id=$1',[firstGeneration.generation_id])).rows[0].operation,'scanner_candidate_review');
   await assert.rejects(reserve(first),/AI_REQUEST_ALREADY_RESERVED/);
  });
  await t.test('SHADOW persists the actual AI order but leaves baseline selected and takes provenance from the ledger',async()=>{
   await settle(firstGeneration);
   const done=await finish(first,firstGeneration);assert.equal(done.status,'SHADOW');assert.deepEqual(done.proposed_winners,['b','c']);assert.deepEqual(done.selected_winners,['a','c']);
   assert.equal(done.provenance.provider,'openai');assert.equal(done.provenance.responseId,'resp_fixture');assert.equal(done.provenance.generationId,firstGeneration.generation_id);
   assert.equal('claim_token'in done,false);assert.equal('input_snapshot'in done,false);
   const cached=await begin('a');assert.equal(cached.state,'CACHED');assert.equal(cached.review.id,first.id);assert.equal('claim_token'in cached.review,false);
   assert.equal((await db.query('select count(*)::int n from ai_generation_requests')).rows[0].n,1);
  });
  await t.test('new material batches respect minimum interval and per-day counts including failed reviews',async()=>{
   assert.equal((await begin('b')).reason,'SCANNER_AI_MIN_INTERVAL');
   await allowNext();await save('RERANK',{limit:1});assert.equal((await begin('b')).reason,'SCANNER_AI_DAILY_LIMIT');
   await save('RERANK',{limit:24});
  });
  await t.test('RERANK verifies set, displacement, lane/symbol caps and successful generation before selection',async()=>{
   const r=(await begin('b')).review,g=await reserve(r);await settle(g);
   await assert.rejects(finish(r,g,['b','a','unknown']),/CANDIDATE_SET_CHANGED/);
   await assert.rejects(finish(r,g,['b','a','c'],['b','a','c']),/SELECTION_RECEIPT_INVALID/);
   await assert.rejects(finish(r,g,['b','a','c'],['b','c'],null,crypto.randomUUID()),/CLAIM_INVALID/);
   const done=await finish(r,g);assert.equal(done.status,'RERANK_SELECTED');assert.deepEqual(done.selected_order,['b','a','c']);assert.deepEqual(done.selected_winners,['b','c']);
   const replay=await finish(r,g,['a','b','c'],['a','c']);assert.deepEqual(replay.selected_winners,['b','c']);
   await allowNext();await save('RERANK',{shift:0});
   const zero=(await begin('c')).review,zg=await reserve(zero);await settle(zg);await assert.rejects(finish(zero,zg),/RANK_SHIFT_EXCEEDED/);
   const same=await finish(zero,zg,['a','b','c'],['a','c']);assert.deepEqual(same.selected_order,same.baseline_order);
  });
  await t.test('mid-request pause, failure and expiry can never authorize a rerank or refund the paid ledger',async()=>{
   await allowNext();await save('RERANK');const r=(await begin('d')).review,g=await reserve(r);await settle(g);
   await save('OFF');const done=await finish(r,g);assert.equal(done.status,'FALLBACK');assert.equal(done.safe_reason,'SCANNER_AI_POLICY_CHANGED');assert.deepEqual(done.selected_winners,['a','c']);
   await allowNext();await save('RERANK');const uncertain=(await begin('e')).review,ug=await reserve(uncertain);
   const failure=await finish(uncertain,ug,null,null,'AI_PROVIDER_UNAVAILABLE');assert.equal(failure.status,'FALLBACK');assert.equal(failure.output,null);
   const charge=(await db.query('select status,charged_units,reserved_units from ai_generation_requests where id=$1',[ug.generation_id])).rows[0];assert.equal(charge.status,'RESERVED');assert.equal(charge.charged_units,charge.reserved_units);
   await allowNext();const expired=(await begin('f')).review;await db.query("update scanner_ai_reviews set expires_at=clock_timestamp()-interval '1 second' where id=$1",[expired.id]);
   const reused=await begin('f');assert.equal(reused.state,'CACHED');assert.equal(reused.review.status,'FALLBACK');assert.equal(reused.review.safe_reason,'SCANNER_AI_CLAIM_EXPIRED');
   await assert.rejects(reserve(expired),/ACTIVE_CLAIM_REQUIRED/);
  });
  await t.test('SQL conflict abstention and capacity are identical even when a submitted order prefers a blocked direction',async()=>{
   const c=[{id:'spot',symbol:'PEPEUSDT',channel:'vip_crypto',direction:'LONG',lane:'native'},{id:'perp',symbol:'1000PEPEUSDT',channel:'vip_crypto',direction:'SHORT',lane:'legacy'},...Array.from({length:6},(_,i)=>({id:'n'+i,symbol:'COIN'+i,channel:'vip_crypto',direction:'LONG',lane:'native'})),...Array.from({length:4},(_,i)=>({id:'l'+i,symbol:'PAIR'+i,channel:'vip_forex_gold',direction:'LONG',lane:'legacy'}))];
   const selected=(await db.query('select scanner_ai_selected_candidates($1::jsonb,$2::text[]) value',[JSON.stringify(c),c.map(x=>x.id)])).rows[0].value;
   assert.deepEqual(selected,['n0','n1','n2','n3','l0','l1']);
  });
  await t.test('the forward operation extension retains editorial and intelligence accounting and global budget denial',async()=>{
   const market=(await db.query("select reserve_ai_generation('forward-market','market_intelligence','CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6.2-sol','deep',1000,512,null,null) value")).rows[0].value;assert.ok(market.generation_id);
   const job=(await db.query("insert into phase_o_agent_jobs(role,task)values('CONTENT_PROOF','EDUCATION')returning id")).rows[0].id;
   const editorial=(await db.query("select reserve_ai_generation('forward-editorial','editorial','CONTENT_PROOF','EDUCATION','openai','gpt-6.2-sol','deep',1000,512,$1,null) value",[job])).rows[0].value;assert.ok(editorial.generation_id);
   await allowNext();const waiting=(await begin('0')).review;
   await db.exec('update ai_generation_budget_policy set daily_cost_cap_microusd=1');await assert.rejects(reserve(waiting),/AI_COST_CAP_EXHAUSTED/);
   await finish(waiting,null,null,null,'AI_COST_CAP_EXHAUSTED');
   assert.equal((await db.query("select count(*)::int n from ai_generation_requests where request_key=$1",['scanner-review:'+waiting.batch_key])).rows[0].n,0);
  });
  await t.test('customers cannot read GPT receipts or change policy; Admin overview excludes claim tokens and raw snapshots',async()=>{
   const overview=(await db.query('select scanner_ai_review_overview() value')).rows[0].value;assert.ok(overview.day.reviews>=5);assert.equal(overview.scope,'VIP_SIGNAL_SELECTION');assert.equal(overview.execution_authority,false);assert.ok(overview.recent.every(r=>!('claim_token'in r)&&!('input_snapshot'in r)));
   await db.query("select set_config('request.jwt.claim.role','authenticated',false),set_config('request.jwt.claim.sub',$1,false)",[customer]);
   await assert.rejects(db.query('select scanner_ai_review_overview()'),/ADMIN_AUTHORIZATION_REQUIRED/);
   await db.exec('set role authenticated');assert.equal((await db.query('select id,output from scanner_ai_reviews')).rows.length,0);assert.equal((await db.query('select * from scanner_ai_review_policy')).rows.length,0);
   await assert.rejects(db.query('select claim_token from scanner_ai_reviews'),/permission denied/);
   await assert.rejects(db.query('update scanner_ai_review_policy set mode=$1',['RERANK']),/permission denied/);
   await db.exec('reset role');
   await db.query("select set_config('request.jwt.claim.sub',$1,false)",[owner]);await db.exec('set role authenticated');assert.ok((await db.query('select id,output from scanner_ai_reviews')).rows.length>0);
   await assert.rejects(db.query('select claim_token from scanner_ai_reviews'),/permission denied/);
  });
 }finally{await db.close();}
});
