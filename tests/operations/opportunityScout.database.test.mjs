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

test('opportunity scout SQL permits bounded unqualified discovery and proves watchlist source without signal authority',async(t)=>{
 const db=new PGlite(),owner=crypto.randomUUID(),customer=crypto.randomUUID(),run=crypto.randomUUID();
 try{
  await db.exec(schema);
  for(const name of ['20261213014408_professional_ai_generation_budget.sql','20261213023842_bounded_scanner_ai_review.sql','20261213031434_bounded_opportunity_scout.sql'])await db.exec(await readFile('supabase/migrations/'+name,'utf8'));
  await db.query('insert into auth.users values($1),($2)',[owner,customer]);await db.query("insert into profiles values($1,'admin'),($2,'user')",[owner,customer]);await db.query('insert into scanner_runs values($1)',[run]);
  await db.exec('update phase_o_agent_configurations set enabled=true,monthly_budget_units=10000000');
  await db.query("select save_ai_generation_budget($1,true,100000000,500000000,10000000,50000000,now()-interval '1 hour',now()+interval '20 days')",[owner]);
  const policy=async()=>(await db.query('select * from opportunity_scout_policy')).rows[0];
  const save=async(mode='SHADOW',extra={})=>{const p=await policy();return (await db.query("select to_jsonb(save_opportunity_scout_policy($1,$2,$3,8,12,3,$4,1800,8000,2400,'{}',clock_timestamp()+interval '7 days')) value",[extra.actor??owner,extra.version??p.version,mode,extra.limit??12])).rows[0].value;};
  const makeInput=async(extra={})=>{const clock=(await db.query("select clock_timestamp() as observed,clock_timestamp()+interval '10 minutes' as expiry")).rows[0];return {contract:'opportunity-scout/v1',scope:'VIP_OPPORTUNITY_DISCOVERY',pipelineMode:'PUBLISH',qualifiedCandidateCount:0,
   snapshots:[{id:'source-btc',symbol:'BTCUSDT',sourceSymbol:'BTCUSDT',channel:'vip_crypto',frame:'1h',source:'BINANCE_SPOT_KLINES',provider:'BINANCE',identity:'https://api.binance.com/api/v3/klines',url:'https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1h',priceBasis:'Spot reference',strategyIds:['NATIVE-TREND'],closedAt:clock.observed.getTime(),windowStart:clock.observed.getTime()-31*3600000,
    bars:Array.from({length:32},(_,i)=>({at:clock.observed.getTime()-(31-i)*3600000,open:100,high:102,low:99,close:101,volume:100})),facts:{lastClose:101,rangeHigh:102,rangeLow:99}}],evidence:[],asOf:clock.observed.toISOString(),expiresAt:clock.expiry.toISOString(),...extra};};
  const begin=async(char,extra={})=>{const p=await policy();return(await db.query('select begin_opportunity_scout($1,$2,$3,$4,$5::jsonb) value',[char.repeat(64),run,extra.mode??'PUBLISH',p.version,JSON.stringify(await makeInput(extra.input))])).rows[0].value;};
  const reserve=async(row,provider='openai')=>(await db.query("select reserve_ai_generation($1,'opportunity_scout','CONTENT_PROOF','MARKET_CONTEXT',$2,'gpt-6.2-sol','deep',2000,512,null,null) value",['opportunity-scout:'+row.batch_key,provider])).rows[0].value;
  const settle=async(g)=>(await db.query("select settle_ai_generation($1,$2,'SUCCEEDED','gpt-6.2-sol','resp_scout','req_scout',100,20,120,5,10,0,300,null) value",[g.generation_id,g.reservation_token])).rows[0].value;
  const publication=r=>({content_id:'opportunity-scout:'+r.batch_key+':crypto',content_type:'WATCHLIST_UPDATE',audience:'vip',title:'WATCHLIST · NOT A CONFIRMED SIGNAL',sections:[{body:'Watch the observed structure; wait for a separate strategy confirmation.'}],source_type:'OPPORTUNITY_SCOUT',source_ids:[r.id],generated_at:r.input_snapshot.asOf,expires_at:r.expires_at,market_scope:['crypto'],evidence_class:'LIVE',author_type:'SYSTEM',requires_approval:false,approval_state:'NOT_REQUIRED',compliance_state:'APPROVED',dedupe_key:'opportunity-scout:'+r.batch_key+':crypto'});
  const out={classification:'WATCHLIST',assessment:[],opportunities:[{observationId:'source-btc',symbol:'BTCUSDT',bias:'BULLISH',strategyIds:['NATIVE-TREND']}],uncertainty:[]};
  const finish=async(r,g,extra={})=>(await db.query('select finish_opportunity_scout($1,$2,$3,$4::jsonb,$5::jsonb,$6::jsonb,$7) value',[r.id,extra.token??r.claim_token,g?.generation_id??null,JSON.stringify(extra.reason?null:extra.output??out),JSON.stringify(extra.publications??[publication(r)]),JSON.stringify({provider:'forged',responseId:'forged'}),extra.reason??null])).rows[0].value;
  const next=()=>db.exec("update opportunity_scout_reviews set created_at=clock_timestamp()-interval '1801 seconds'");
  let first,firstG;
  await t.test('OFF is default and unapproved browser/customer changes are rejected',async()=>{
   assert.equal((await policy()).mode,'OFF');assert.equal((await begin('a')).reason,'OPPORTUNITY_SCOUT_POLICY_INACTIVE');
   await assert.rejects(save('WATCHLIST',{actor:customer}),/ADMIN_AUTHORIZATION_REQUIRED/);await save('SHADOW');
   await assert.rejects(save('WATCHLIST',{version:1}),/POLICY_CHANGED_RELOAD_REQUIRED/);
   await assert.rejects(db.query("select save_opportunity_scout_policy($1,2,'SHADOW',8,12,3,12,1800,8000,2400,'{}',null)",[owner]),/EXPIRY_REQUIRED/);
  });
  await t.test('zero qualified candidates can claim actual snapshots; missing or execution snapshots cannot',async()=>{
   await assert.rejects(begin('a',{mode:'EXECUTION'}),/SCOPE_INVALID/);await assert.rejects(begin('a',{input:{snapshots:[]}}),/INPUT_INVALID/);
   await assert.rejects(reserve({batch_key:'f'.repeat(64)}),/ACTIVE_CLAIM_REQUIRED/);
   first=(await begin('a')).review;assert.equal(first.qualified_candidate_count,0);assert.equal(first.snapshot_count,1);
   await assert.rejects(reserve(first,'gemini'),/AI_MARKET_PROVIDER_REQUIRED/);firstG=await reserve(first);await settle(firstG);
   await assert.rejects(reserve(first),/AI_REQUEST_ALREADY_RESERVED/);
  });
  await t.test('SHADOW records genuine usage and hypotheses but discards subscriber publications',async()=>{
   const row=await finish(first,firstG);assert.equal(row.status,'SHADOW');assert.equal(row.provenance.provider,'openai');assert.equal(row.provenance.responseId,'resp_scout');assert.deepEqual(row.publications,[]);assert.equal('claim_token'in row,false);assert.equal('input_snapshot'in row,false);
   const cached=await begin('a');assert.equal(cached.state,'CACHED');assert.equal(cached.review.id,first.id);assert.equal('claim_token'in cached.review,false);assert.equal(cached.review.input_snapshot.qualifiedCandidateCount,0);
   const deny=(await db.query('select opportunity_scout_publication_allowed($1::jsonb,$2) value',[JSON.stringify(publication(first)),'vip_crypto'])).rows[0].value;assert.equal(deny.allowed,false);
  });
  await t.test('new requests share atomic interval/day limits, including unsuccessful attempts',async()=>{
   assert.equal((await begin('b')).reason,'OPPORTUNITY_SCOUT_MIN_INTERVAL');await save('SHADOW',{limit:1});assert.equal((await begin('b')).reason,'OPPORTUNITY_SCOUT_DAILY_LIMIT');
   await save('WATCHLIST');await next();
   const attempts=await Promise.all([begin('b'),begin('c')]);assert.equal(attempts.filter(a=>a.state==='CLAIMED').length,1);assert.equal(attempts.filter(a=>a.reason==='OPPORTUNITY_SCOUT_MIN_INTERVAL').length,1);
   const claim=attempts.find(a=>a.state==='CLAIMED').review;await finish(claim,null,{reason:'AI_COST_CAP_EXHAUSTED',publications:[]});
  });
  await t.test('explicit WATCHLIST has exact successful provenance, market, body and current policy proof',async()=>{
   await next();const r=(await begin('d')).review,g=await reserve(r);await settle(g);
   await assert.rejects(finish(r,g,{output:{...out,opportunities:[{...out.opportunities[0],symbol:'INVENTED'}]}}),/OBSERVATION_REQUIRED/);
   await assert.rejects(finish(r,g,{publications:[{...publication(r),source_ids:[crypto.randomUUID()]}]}),/PUBLICATION_BINDING_INVALID/);
   const row=await finish(r,g);assert.equal(row.status,'WATCHLIST');assert.equal(row.publications.length,1);
   const allowed=async(p=publication(r),destination='vip_crypto')=>(await db.query('select opportunity_scout_publication_allowed($1::jsonb,$2) value',[JSON.stringify(p),destination])).rows[0].value;
   assert.equal((await allowed()).allowed,true);assert.equal((await allowed({...publication(r),title:'Altered body'})).allowed,false);assert.equal((await allowed(publication(r),'vip_forex_gold')).allowed,false);
   await save('OFF');assert.equal((await allowed()).allowed,false);await save('WATCHLIST');assert.equal((await allowed()).allowed,false);
   assert.deepEqual((await finish(r,g,{reason:'AI_LATE_ERROR'})).publications,row.publications);
  });
  await t.test('NO_OPPORTUNITY is a completed paid result; expired and uncertain work never regenerates or gains signal authority',async()=>{
   await next();const r=(await begin('e')).review,g=await reserve(r);await settle(g);
   const none=await finish(r,g,{output:{...out,classification:'NO_OPPORTUNITY',opportunities:[]},publications:[]});assert.equal(none.status,'NO_OPPORTUNITY');assert.deepEqual(none.publications,[]);
   await next();const x=(await begin('f')).review,xg=await reserve(x);const failed=await finish(x,xg,{reason:'AI_PROVIDER_UNAVAILABLE',publications:[]});assert.equal(failed.status,'HELD');
   const charge=(await db.query('select charged_units,reserved_units from ai_generation_requests where id=$1',[xg.generation_id])).rows[0];assert.equal(charge.charged_units,charge.reserved_units);
   await next();const expired=(await begin('0')).review;await db.query("update opportunity_scout_reviews set expires_at=clock_timestamp()-interval '1 second' where id=$1",[expired.id]);
   assert.equal((await begin('0')).review.safe_reason,'OPPORTUNITY_SCOUT_CLAIM_EXPIRED');await assert.rejects(reserve(expired),/ACTIVE_CLAIM_REQUIRED/);
  });
  await t.test('policy changes during generation hold output and shared allowance still admits existing intelligence',async()=>{
   await next();const r=(await begin('1')).review,g=await reserve(r);await settle(g);await save('OFF');assert.equal((await finish(r,g)).safe_reason,'OPPORTUNITY_SCOUT_POLICY_CHANGED');
   const existing=(await db.query("select reserve_ai_generation('legacy-intelligence','market_intelligence','CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6.2-sol','deep',1000,512,null,null) value")).rows[0].value;assert.ok(existing.generation_id);
  });
  await t.test('customers cannot read or control hypotheses; Admin views omit claim tokens and raw snapshots',async()=>{
   const view=(await db.query('select opportunity_scout_overview() value')).rows[0].value;assert.equal(view.creates_signals,false);assert.equal(view.execution_authority,false);assert.ok(view.recent.length>0);assert.ok(view.recent.every(r=>!('claim_token'in r)&&!('input_snapshot'in r)));
   await db.query("select set_config('request.jwt.claim.role','authenticated',false),set_config('request.jwt.claim.sub',$1,false)",[customer]);await assert.rejects(db.query('select opportunity_scout_overview()'),/ADMIN_AUTHORIZATION_REQUIRED/);
   await db.exec('set role authenticated');assert.equal((await db.query('select id,output from opportunity_scout_reviews')).rows.length,0);await assert.rejects(db.query('select claim_token from opportunity_scout_reviews'),/permission denied/);await assert.rejects(db.query("update opportunity_scout_policy set mode='WATCHLIST'"),/permission denied/);await db.exec('reset role');
  });
 }finally{await db.close();}
});
