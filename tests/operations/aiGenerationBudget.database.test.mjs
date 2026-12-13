import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';

const schema=`
create role anon;create role authenticated;create role service_role;
create schema auth;create table auth.users(id uuid primary key);
create function auth.role() returns text language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claim.role',true),''),'service_role')$$;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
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

test('AI SQL allowance reserves before dispatch and charges success, failure and uncertainty across both paths',async(t)=>{
 const db=new PGlite(),owner=crypto.randomUUID(),customer=crypto.randomUUID();
 try{
  await db.exec(schema);
  await db.exec(await readFile('supabase/migrations/20261213014408_professional_ai_generation_budget.sql','utf8'));
  await db.query('insert into auth.users values($1),($2)',[owner,customer]);
  await db.query("insert into profiles values($1,'admin'),($2,'user')",[owner,customer]);
  await db.exec("update phase_o_agent_configurations set enabled=true,monthly_budget_units=1000000");
  const periods=(await db.query("select date_trunc('day',now()) start, date_trunc('day',now())+interval '20 days' finish")).rows[0];
  const save=(actor=owner,day=5000,period=50000,start=periods.start,end=periods.finish)=>db.query('select save_ai_generation_budget($1,true,$2,$3,1000000,2000000,$4,$5) value',[actor,day,period,start,end]);
  const reserve=(key,options={})=>db.query("select reserve_ai_generation($1,$2,$3,$4,'openai','gpt-6.2-sol','deep',1000,128,$5,$6) value",[key,options.job?'editorial':'market_intelligence',options.role??'CONTENT_PROOF',options.job?'EDUCATION':'MARKET_CONTEXT',options.job??null,options.campaign??null]);
  const settle=(r,status='UNKNOWN',known=false)=>db.query('select settle_ai_generation($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,100,$13) value',[r.generation_id,r.reservation_token,status,'gpt-6.2-sol',known?'resp_fixture':null,'req_fixture',known?100:null,known?20:null,known?120:null,known?5:null,known?10:null,known?10:null,status==='SUCCEEDED'?null:'AI_FIXTURE_FAILURE']);
  let first;
  await t.test('starts disabled, requires administrator and confirmed active period',async()=>{
   assert.equal((await db.query('select enabled from ai_generation_budget_policy')).rows[0].enabled,false);
   await assert.rejects(reserve('disabled'),/AI_BUDGET_DISABLED/);
   const paused=(await db.query('select to_jsonb(save_ai_generation_budget($1,false,5000,50000,1000000,2000000,null,null)) value',[owner])).rows[0].value;assert.equal(paused.enabled,false);assert.equal(paused.credit_period_start,null);
   await assert.rejects(save(customer),/ADMIN_AUTHORIZATION_REQUIRED/);
   await assert.rejects(save(owner,5000,50000,null,null),/CONFIRMED_ACTIVE_CREDIT_PERIOD/);
   await save();
   const configs=(await db.query('select provider,model,analysis_model from phase_o_agent_configurations')).rows;
   assert.ok(configs.every(c=>c.provider==='openai'&&c.model==='gpt-6-luna'&&c.analysis_model==='gpt-6.2-sol'));
  });
  await t.test('competing requests share the same hard cap and duplicate keys never reserve twice',async()=>{
   const attempts=await Promise.allSettled([reserve('slot-a'),reserve('slot-b')]);
   assert.equal(attempts.filter(a=>a.status==='fulfilled').length,1);assert.match(String(attempts.find(a=>a.status==='rejected').reason),/AI_COST_CAP_EXHAUSTED/);
   first=attempts.find(a=>a.status==='fulfilled').value.rows[0].value;
   assert.equal(Number(first.reserved_cost_microusd),3780);
   await assert.rejects(reserve('slot-a'),/AI_REQUEST_ALREADY_RESERVED/);
  });
  await t.test('unknown outcomes retain reservations, cannot refund through replay or reset the credit period',async()=>{
   await settle(first);
   await settle(first,'SUCCEEDED',true);
   const r=(await db.query('select * from ai_generation_requests where id=$1',[first.generation_id])).rows[0];
   assert.equal(r.status,'UNKNOWN');assert.equal(Number(r.charged_cost_microusd),3780);assert.equal(r.total_tokens,null);
   await assert.rejects(reserve('next-slot'),/AI_COST_CAP_EXHAUSTED/);
   await assert.rejects(save(owner,5000,50000,new Date(periods.start.getTime()-86400000),periods.finish),/ACTIVE_CREDIT_PERIOD_CANNOT_BE_RESET/);
  });
  await t.test('known failed generation records actual tokens including cache writes and remains counted',async()=>{
   await save(owner,12000);
   const r=(await reserve('known-failure')).rows[0].value;
   const result=(await settle(r,'FAILED',true)).rows[0].value;
   assert.equal(Number(result.charged_cost_microusd),386);assert.equal(Number(result.charged_units),120);
   const overview=(await db.query('select ai_generation_usage_overview() value')).rows[0].value;
   assert.equal(Number(overview.usage.period_cost_microusd),4166);assert.ok(overview.requests.every(r=>!('reservation_token'in r)));
   await assert.rejects(reserve('known-failure'),/AI_REQUEST_ALREADY_RESERVED/);
  });
  await t.test('editorial and intelligence share cost, role and campaign reservations without double charging drafts',async()=>{
   const campaign=(await db.query("insert into phase_o_campaigns(budget_units)values(2000)returning id")).rows[0].id;
   const job=(await db.query("insert into phase_o_agent_jobs(role,task,campaign_id)values('CONTENT_PROOF','EDUCATION',$1)returning id",[campaign])).rows[0].id;
   const r=(await reserve('editorial-1',{job,campaign})).rows[0].value;
   assert.equal((await db.query('select spent_units from phase_o_campaigns where id=$1',[campaign])).rows[0].spent_units,1128);
   await settle(r,'SUCCEEDED',true);
   assert.equal((await db.query('select spent_units from phase_o_campaigns where id=$1',[campaign])).rows[0].spent_units,120);
   const draft=()=>db.query("select to_jsonb(persist_phase_o_ai_draft($1,$2,'Evidence backed text','hash',null,null,null)) value",[job,r.generation_id]);
   const a=(await draft()).rows[0].value,b=(await draft()).rows[0].value;assert.ok(a.id);assert.equal(a.id,b.id);
   assert.equal((await db.query('select sum(usage_units)::int total from phase_o_usage where generation_id=$1',[r.generation_id])).rows[0].total,120);
   assert.equal((await db.query('select count(*)::int n from phase_o_drafts where generation_id=$1',[r.generation_id])).rows[0].n,1);
   await db.exec('update phase_o_agent_configurations set monthly_budget_units=1250');
   await assert.rejects(reserve('role-cap'),/AGENT_BUDGET_EXHAUSTED/);
   await db.exec('update phase_o_agent_configurations set monthly_budget_units=1000000');
  });
  await t.test('period cap, expired price and service authority each fail closed',async()=>{
   await save(owner,12000,5000);await assert.rejects(reserve('period-cap'),/AI_COST_CAP_EXHAUSTED/);
   await save(owner,12000,50000);
   await db.exec("update ai_generation_model_prices set valid_until=now()-interval '1 second' where model='gpt-6.2-sol'");
   await assert.rejects(reserve('expired-pricing'),/AI_MODEL_PRICE_UNCONFIGURED/);
   await db.exec("select set_config('request.jwt.claim.role','authenticated',false)");
   await assert.rejects(reserve('browser-dispatch'),/SERVICE_ROLE_REQUIRED/);
  });
 } finally {await db.close()}
});
