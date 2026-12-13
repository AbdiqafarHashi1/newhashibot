import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';

const schema=`
create role anon;create role authenticated;create role service_role;
create schema auth;create table auth.users(id uuid primary key);
create function auth.role()returns text language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claim.role',true),''),'service_role')$$;
create function auth.uid()returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table profiles(id uuid primary key references auth.users(id),role text);
create function public.is_admin()returns boolean language sql security definer stable as $$select exists(select 1 from profiles where id=auth.uid()and role='admin')$$;
create table scanner_runs(id uuid primary key);
create table phase_o_agent_configurations(role text primary key,enabled boolean not null default false,model text not null default 'gemini-3.7-flash',paused_at timestamptz,monthly_budget_units integer not null default 0,permitted_tasks text[] default array['MARKET_CONTEXT','EDUCATION'],updated_by uuid references auth.users(id),updated_at timestamptz default now());
insert into phase_o_agent_configurations(role)values('CONTENT_PROOF'),('GROWTH_ENGAGEMENT'),('CUSTOMER_GUIDE');
create table phase_o_campaigns(id uuid primary key default gen_random_uuid(),status text default 'DRAFT',budget_units integer default 0,spent_units integer default 0,updated_at timestamptz default now());
create table phase_o_agent_jobs(id uuid primary key default gen_random_uuid(),role text references phase_o_agent_configurations,task text,campaign_id uuid references phase_o_campaigns,status text default 'CLAIMED',lease_expires_at timestamptz default now()+interval '5 minutes');
create table phase_o_drafts(id uuid primary key default gen_random_uuid(),job_id uuid references phase_o_agent_jobs,version integer,content text,content_hash text,artifact_id uuid,destination_id uuid,offer_code text,usage_units integer default 0);
create table phase_o_usage(id uuid primary key default gen_random_uuid(),job_id uuid not null references phase_o_agent_jobs,campaign_id uuid references phase_o_campaigns,role text,model text,usage_units integer,created_at timestamptz default now());
create table phase_o_audit(id bigint generated always as identity,actor_id uuid,event_type text,entity_type text,entity_id text,safe_metadata jsonb,created_at timestamptz default now());
`;

test('web news SQL shares allowance, accounts for search fees, keeps uncertain spend and protects policy',async(t)=>{
 const db=new PGlite(),owner=crypto.randomUUID(),customer=crypto.randomUUID();
 try{
  await db.exec(schema);
  for(const name of ['20261213014408_professional_ai_generation_budget.sql','20261213023842_bounded_scanner_ai_review.sql','20261213031434_bounded_opportunity_scout.sql','20261213031923_bounded_web_news_research.sql'])await db.exec(await readFile('supabase/migrations/'+name,'utf8'));
  await db.query('insert into auth.users values($1),($2)',[owner,customer]);await db.query("insert into profiles values($1,'admin'),($2,'user')",[owner,customer]);
  await db.exec('update phase_o_agent_configurations set enabled=true,monthly_budget_units=10000000');
  const credit=(await db.query("select now()-interval '1 hour' as start,now()+interval '20 days' as finish")).rows[0];
  const budget=(cap=5000000)=>db.query('select save_ai_generation_budget($1,true,$2,75000000,5000000,10000000,$3,$4)',[owner,cap,credit.start,credit.finish]);
  const policy=async()=>(await db.query('select * from web_news_research_policy')).rows[0];
  const save=async(enabled=true,actor=owner,version=null,limit=4)=>{const p=await policy();return(await db.query("select to_jsonb(save_web_news_research_policy($1,$2,$3,$4,1800,2200,30000,now()+interval '7 days'))value",[actor,version??p.version,enabled,limit])).rows[0].value;};
  const reserve=async(suffix,market='crypto')=>{const p=await policy();return(await db.query('select reserve_ai_web_research($1,$2,2200,$3,$4)value',[`web-news:${market}:2026-12-13T${suffix}:v${p.version}`,'gpt-6.2-sol',market,p.version])).rows[0].value;};
  const settle=async(r,known=true,calls=1,status='SUCCEEDED')=>(await db.query('select settle_ai_web_research($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,250,$13,$14)value',[r.generation_id,r.reservation_token,status,'gpt-6.2-sol',known?'resp_web':null,'req_web',known?2100:null,known?800:null,known?2900:null,known?400:null,known?0:null,known?0:null,known?null:'AI_NETWORK_UNCERTAIN',known?calls:null])).rows[0].value;
  const next=()=>db.exec("update ai_generation_requests set created_at=created_at-interval '1801 seconds'where operation='web_news_research'");
  let first;
  await t.test('OFF, wrong actor, stale version and missing expiry cannot enable paid search',async()=>{
   await budget();assert.equal((await policy()).enabled,false);await assert.rejects(reserve('09'),/WEB_NEWS_POLICY_INACTIVE/);
   await assert.rejects(save(true,customer),/ADMIN_AUTHORIZATION_REQUIRED/);await save();await assert.rejects(save(true,owner,1),/POLICY_CHANGED_RELOAD_REQUIRED/);
   const p=await policy();await assert.rejects(db.query('select save_web_news_research_policy($1,$2,true,4,1800,2200,30000,null)',[owner,p.version]),/EXPIRY_REQUIRED/);
  });
  await t.test('concurrent markets reserve a shared worst-case allowance including the tool fee',async()=>{
   await budget(700000);const attempts=await Promise.allSettled([reserve('09'),reserve('09','forex')]);assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);assert.match(String(attempts.find(x=>x.status==='rejected').reason),/AI_COST_CAP_EXHAUSTED/);
   first=attempts.find(x=>x.status==='fulfilled').value;assert.equal(Number(first.reserved_cost_microusd),687360);assert.equal(Number(first.reserved_units),264344);
   assert.equal((await db.query("select count(*)::int n from ai_generation_requests where operation='web_news_research'")).rows[0].n,1);
   const old=()=>db.query("select settle_ai_generation($1,$2,'SUCCEEDED','gpt-6.2-sol','resp','req',2100,800,2900,400,0,0,250,null)",[first.generation_id,first.reservation_token]);await assert.rejects(old(),/WEB_NEWS_TOOL_SETTLEMENT_REQUIRED/);
   const done=await settle(first);assert.equal(Number(done.charged_cost_microusd),22200);assert.equal(done.state,'SUCCEEDED');
   const row=(await db.query('select * from ai_generation_requests where id=$1',[first.generation_id])).rows[0];assert.equal(Number(row.web_tool_cost_microusd),10000);assert.equal(row.input_token_bound,262144);
   await budget();
  });
  await t.test('duplicates, minimum intervals and daily limits cannot purchase another search',async()=>{
   const r=(await db.query('select * from ai_generation_requests where id=$1',[first.generation_id])).rows[0];
   await assert.rejects(db.query('select reserve_ai_web_research($1,$2,2200,$3,$4)',[r.request_key,'gpt-6.2-sol',r.web_market,r.web_policy_version]),/AI_REQUEST_ALREADY_RESERVED/);
   await assert.rejects(reserve('10',r.web_market),/WEB_NEWS_MIN_INTERVAL/);
   await save(true,owner,null,1);await assert.rejects(reserve('11'),/WEB_NEWS_DAILY_LIMIT/);await save();
  });
  await t.test('only a successful paid and still-approved receipt can persist cited research',async()=>{
   await next();const r=await reserve('12');await settle(r);const p=await policy();
   const report='A primary-source publication provides context; the impact remains conditional.';
   await assert.rejects(db.query('select persist_web_news_research($1,$2,$3,$4::jsonb)',[r.generation_id,p.version,report,JSON.stringify([{url:'https://federalreserve.gov.evil.example/news'}])]),/WEB_NEWS_SOURCES_REQUIRED/);
   const sources=[{url:'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261212a.htm',title:'Federal Reserve'}];
   const saved=(await db.query('select to_jsonb(persist_web_news_research($1,$2,$3,$4::jsonb))value',[r.generation_id,p.version,report,JSON.stringify(sources)])).rows[0].value;assert.equal(saved.generation_id,r.generation_id);assert.equal(saved.market,'crypto');
   await save(false);await assert.rejects(db.query('select persist_web_news_research($1,$2,$3,$4::jsonb)',[r.generation_id,p.version,report,JSON.stringify(sources)]),/WEB_NEWS_POLICY_CHANGED/);await save();
  });
  await t.test('unknown submission retains the full reservation and cannot be refunded by a replay',async()=>{
   await next();const r=await reserve('13','forex');const a=await settle(r,false,null,'UNKNOWN'),b=await settle(r,true,1);assert.equal(a.state,'UNKNOWN');assert.equal(b.state,'UNKNOWN');assert.equal(Number(a.charged_cost_microusd),687360);assert.equal(Number(b.charged_cost_microusd),687360);
  });
  await t.test('excess provider search usage is charged and pauses future generation',async()=>{
   await next();await save(true,owner,null,12);const r=await reserve('14');const done=await settle(r,true,2);assert.equal(done.state,'UNKNOWN');assert.equal(Number(done.charged_cost_microusd),32200);assert.equal((await db.query('select enabled from ai_generation_budget_policy')).rows[0].enabled,false);await budget();
  });
  await t.test('the forward web wrappers preserve normal text allowance settlement',async()=>{
   const r=(await db.query("select reserve_ai_generation('normal-after-web','market_intelligence','CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6.2-sol','deep',1000,512,null,null)value")).rows[0].value;
   const done=(await db.query("select settle_ai_generation($1,$2,'SUCCEEDED','gpt-6.2-sol','resp_plain','req_plain',100,20,120,5,0,0,100,null)value",[r.generation_id,r.reservation_token])).rows[0].value;assert.equal(done.state,'SUCCEEDED');assert.equal(Number(done.charged_cost_microusd),400);
  });
  await t.test('customer reads/mutations are denied and overview omits reservation tokens',async()=>{
   const o=(await db.query('select web_news_research_overview()value')).rows[0].value;assert.ok(o.recent.length>=4);assert.ok(o.recent.every(r=>!('reservation_token'in r)));
   await db.query("select set_config('request.jwt.claim.role','authenticated',false),set_config('request.jwt.claim.sub',$1,false)",[customer]);await assert.rejects(db.query('select web_news_research_overview()'),/ADMIN_AUTHORIZATION_REQUIRED/);
   await db.exec('set role authenticated');assert.equal((await db.query('select * from web_news_research_policy')).rows.length,0);assert.equal((await db.query('select * from web_news_research_results')).rows.length,0);await assert.rejects(db.query('update web_news_research_policy set enabled=true'),/permission denied/);
   await db.exec('reset role');
  });
 }finally{await db.close();}
});
