import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const migration=(name:string)=>readFileSync('supabase/migrations/'+name,'utf8');
const delivery=migration('20261212204657_subscriber_delivery_contract.sql');
const routing=delivery.slice(0,delivery.indexOf('-- Retain the existing release'));
const memberSchema=`
 create table telegram_onboarding_tokens(id uuid primary key default gen_random_uuid(),user_id uuid,token_hash text,used_at timestamptz,replaced_at timestamptz,expires_at timestamptz);
 create table telegram_links(id uuid primary key default gen_random_uuid(),user_id uuid,telegram_user_id bigint,telegram_username text,telegram_display_name text,status text,product_slug text,access_state text,updated_at timestamptz);
 create table phase_h_entitlements(id uuid primary key default gen_random_uuid(),customer_id uuid,product_code text,state text,valid_from timestamptz,valid_until timestamptz,updated_at timestamptz default now());
 create table telegram_memberships(customer_id uuid,telegram_link_id uuid,audience text,state text);
 create table telegram_audience_configuration(audience text primary key,product_code text,enabled boolean);
 create table telegram_fulfillment_requests(id uuid primary key default gen_random_uuid(),customer_id uuid,entitlement_id uuid,access_type text,audience text,action text,idempotency_key text unique,entitlement_version timestamptz,status text default 'PENDING');
 create table commerce_audit_events(customer_id uuid,event_type text,safe_metadata jsonb);
`;
const auth=`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;
 create function auth.role() returns text language sql stable as $$select coalesce(nullif(current_setting('fixture.role',true),''),'service_role')$$;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('fixture.viewer',true),'')::uuid$$;`;

test('real token binding queues exactly both VIP rooms, rejects replay/cross-identity and excludes invalid terms',async()=>{
 const db=new PGlite();const user='11111111-1111-1111-1111-111111111111',other='22222222-2222-2222-2222-222222222222';
 try{
  await db.exec(auth+memberSchema+`create function has_product_entitlement(uuid,text,timestamptz) returns boolean language sql as $$select true$$;`+routing);
  await db.query("insert into phase_h_entitlements(customer_id,product_code,state,valid_from,valid_until) values($1,'VIP_SIGNALS','ACTIVE',now()-interval '1 day',now()+interval '29 days'),($1,'FREE_SIGNALS','ACTIVE',now()-interval '1 day',null),($1,'FOUNDING_AUTO_EXECUTION','ACTIVE',now()+interval '1 day',now()+interval '30 days'),($1,'VIP_SIGNALS','ACTIVE',now()-interval '2 days',now()-interval '1 day')",[user]);
  await db.query("insert into telegram_onboarding_tokens(user_id,token_hash,expires_at) values($1,'hash',now()+interval '10 minutes')",[user]);
  await db.query("select consume_telegram_link_token('hash',7001,'subscriber','Subscriber')");
  const jobs=(await db.query<any>('select audience from telegram_fulfillment_requests order by audience')).rows;
  assert.deepEqual(jobs.map(x=>x.audience),['FREE','VIP_CRYPTO','VIP_FOREX_GOLD']);
  await assert.rejects(db.query("select consume_telegram_link_token('hash',7001,'subscriber','Subscriber')"),/TOKEN_INVALID_OR_REPLAYED/);
  await db.query("insert into telegram_onboarding_tokens(user_id,token_hash,expires_at) values($1,'other',now()+interval '10 minutes')",[other]);
  await assert.rejects(db.query("select consume_telegram_link_token('other',7001,'subscriber','Subscriber')"),/TELEGRAM_IDENTITY_ALREADY_BOUND/);
  await db.exec("insert into telegram_audience_configuration values('VIP','VIP_SIGNALS',true),('VIP_CRYPTO','VIP_SIGNALS',true),('VIP_FOREX_GOLD','VIP_SIGNALS',true);update telegram_fulfillment_requests set status='COMPLETED';");
  await db.query('select reconcile_release1_vip_memberships()');
  assert.equal((await db.query("select * from telegram_fulfillment_requests where audience='VIP'")).rows.length,0);
  await db.exec("set fixture.role='authenticated'");
  await assert.rejects(db.query("select consume_telegram_link_token('other',7002,'other','Other')"),/SERVICE_ROLE_REQUIRED/);
 }finally{await db.close();}
});

test('real full migration chain validates runner observations, CAS and exact parent-message receipts',async()=>{
 const db=new PGlite();const at=Date.UTC(2026,11,10,9),step=900000;
 try{
  await db.exec(auth+memberSchema+`
   create function has_product_entitlement(uuid,text,timestamptz) returns boolean language sql as $$select true$$;
   create function is_admin() returns boolean language sql as $$select true$$;
   create table canonical_telegram_delivery_parts(publication_work_id uuid,message_part int,state text,telegram_message_id text);
   create table conditional_free_samples(setup_id text,market text);
   create table conditional_signal_setups(id text,market text,state jsonb,version int);
   create table mt5_market_candles(account_id uuid,open_time timestamptz,timeframe text);
   create table canonical_lifecycle_events(id uuid primary key default gen_random_uuid(),event_key text,event_type text,event_version int,signal_id uuid,execution_id uuid,customer_id uuid,account_id uuid,occurred_at timestamptz,payload jsonb,content_hash text,unique(event_key,event_version));
   create table signal_publication_work(id uuid primary key default gen_random_uuid(),signal_id uuid,entity_type text,entity_id uuid,event_type text,event_version int,destination text,customer_id uuid,event_key text unique,status text);
  `);
  const enqueue=migration('20261104224012_mission1_entry_lifecycle.sql');
  await db.exec(enqueue.slice(enqueue.indexOf('CREATE OR REPLACE FUNCTION public.enqueue_canonical_lifecycle_event'),enqueue.indexOf('-- A worker crash after send')));
  for(const file of ['20261205090000_vip_signal_arbitration.sql','20261210010000_crypto_vip_shadow_and_results.sql','20261210020000_crypto_vip_signal_mode.sql','20261210090000_vip_fx_calendar_snapshots.sql','20261210091000_forex_vip_channel_activity.sql','20261210100000_forex_vip_entry_window.sql','20261211050528_integrated_signal_mode.sql','20261211061000_final_signal_release.sql','20261211072824_external_signal_native.sql'])await db.exec(migration(file));
  await db.exec(delivery);
  await db.exec("set fixture.viewer='11111111-1111-1111-1111-111111111111';insert into vip_signal_strategy_controls(strategy_id,version,release_status,reviewed_symbols,enabled_symbols,evidence_ref) values('CR-1','legacy','PRIVATE','{}','{}','isolated fixture'),('FX-1','legacy','PRIVATE','{}','{}','isolated fixture');");
  const commit=(v:number,state:unknown,results:unknown[])=>db.query<any>('select commit_vip_engine_batch($1,$2,\'[]\',$3) ok',[v,JSON.stringify(state),JSON.stringify(results)]);
  for(const [index,channel,symbol,strategy,outcome,primaryDone] of [[0,'vip_crypto','BTCUSDT','CR-1','TP2',true],[1,'vip_forex_gold','EURUSD','FX-1','TP2',true],[2,'vip_crypto','BTCUSDT','CR-1','RUNNER_STOP',true],[3,'vip_forex_gold','EURUSD','FX-1','TP2',false],[4,'vip_crypto','BTCUSDT','CR-1','RUNNER_STOP',false]] as const){
   const start=at+index*4*step,id=`vip-v1:${strategy}:${symbol}:LONG:${start}`;
   const plan={signal_status:'CONFIRMED',parent_conditional_id:id,channel,symbol,strategy_id:strategy,strategy_version:'legacy',direction:'LONG',entry_price:100,sl:90,tp1:110,tp2:120,price_basis:channel==='vip_crypto'?'Binance reference':'OANDA practice bid reference',timestamp_utc:new Date(start).toISOString()};
   await db.query('select enqueue_canonical_lifecycle_event($1,\'VIP_CONDITIONAL\',1,null,null,null,null,$2,$3,$4)',[id+':CONFIRMED',new Date(start).toISOString(),JSON.stringify({channel,setup_id:id,lifecycle:plan}),[channel]]);
   const position={published:true,primaryDone,symbol,strategy,channel,direction:'LONG',entry:100,targets:{sl:90,tp1:110,tp2:120},openedAt:start,lastAt:start};
   await db.query('update vip_engine_state set version=$1,state=$2 where id=1',[index*10,JSON.stringify({at:start,active:{[id]:position}})]);
   const catchUp=!primaryDone && outcome==='RUNNER_STOP',finished=start+(catchUp?2:1)*step;
   const result={setupId:id,outcome,closedAt:finished,exitPrice:outcome==='RUNNER_STOP'?100:120,observedBar:{at:finished,open:111,high:121,low:outcome==='RUNNER_STOP'?99:109,close:outcome==='RUNNER_STOP'?100:120}};
   const batch=(r:unknown)=>primaryDone?[r]:[{setupId:id,outcome:'TP1',closedAt:start+step},r];
   if(catchUp){
    // An earlier TP1 activates the runner stop for later catch-up bars, not the same bar.
    await assert.rejects(commit(index*10,{at:finished,active:{}},batch({...result,closedAt:start+step,observedBar:{...result.observedBar,at:start+step}})),/VIP_RUNNER_OBSERVATION_INVALID/);
    // A later bar crossing both entry-stop and TP2 must still resolve stop-first.
    await assert.rejects(commit(index*10,{at:finished,active:{}},batch({...result,outcome:'TP2',exitPrice:120})),/VIP_RUNNER_OBSERVATION_INVALID/);
   }
   await assert.rejects(commit(index*10,{at:finished,active:{}},batch({...result,exitPrice:125})),/VIP_RUNNER_OBSERVATION_INVALID/);
   assert.equal((await db.query<any>('select version from vip_engine_state')).rows[0].version,index*10,'bad evidence rolls back underlying CAS');
   await assert.rejects(commit(index*10,{at:finished,active:{}},batch({...result,observedBar:{...result.observedBar,low:outcome==='RUNNER_STOP'?101:primaryDone?99:89,close:110}})),/VIP_RUNNER_OBSERVATION_INVALID/);
   assert.equal((await commit(index*10,{at:finished,active:{}},batch(result))).rows[0].ok,true);
   assert.equal((await commit(index*10,{at:finished,active:{}},batch(result))).rows[0].ok,false);
   assert.equal((await db.query('select * from signal_publication_work where event_key=$1',[id+':RUNNER_RESULT:'+channel])).rows.length,0);
   await db.query("update signal_publication_work set status='sent' where event_key=$1",[id+':CONFIRMED:'+channel]);
   assert.equal((await db.query('select * from signal_publication_work where event_key=$1',[id+':RUNNER_RESULT:'+channel])).rows.length,0,'status alone is not a Telegram receipt');
   await db.query("update signal_publication_work set status='pending' where event_key=$1",[id+':CONFIRMED:'+channel]);
   await db.query("insert into canonical_telegram_delivery_parts select id,0,'DELIVERED','verified-message-71' from signal_publication_work where event_key=$1",[id+':CONFIRMED:'+channel]);
   await db.query("update signal_publication_work set status='sent' where event_key=$1",[id+':CONFIRMED:'+channel]);
   const works=(await db.query<any>('select * from signal_publication_work where event_key=$1',[id+':RUNNER_RESULT:'+channel])).rows;
   assert.equal(works.length,1);assert.equal(works[0].destination,channel);
   const event=(await db.query<any>('select payload from canonical_lifecycle_events where event_key=$1',[id+':RUNNER_RESULT'])).rows[0].payload;
   assert.equal(event.outcome,outcome);assert.equal(event.level,result.exitPrice);assert.equal(event.net_r,undefined);assert.equal(event.price_basis,plan.price_basis);
   // Acknowledged runner observations reach the site, with deterministic same-bar ordering.
   for(const suffix of primaryDone?['RUNNER_RESULT']:['PRIMARY_RESULT','RUNNER_RESULT']){
    await db.query("insert into canonical_telegram_delivery_parts select id,0,'DELIVERED','result-message-72' from signal_publication_work where event_key=$1",[id+':'+suffix+':'+channel]);
    await db.query("update signal_publication_work set status='sent' where event_key=$1",[id+':'+suffix+':'+channel]);
   }
   const activity=(await db.query<any>('select * from '+(channel==='vip_crypto'?'my_crypto_vip_channel()':'my_forex_vip_activity()'))).rows.find(row=>row.setup_id===id);
   if(channel==='vip_crypto'){assert.equal(activity.status,outcome);assert.equal(Number(activity.outcome_price),result.exitPrice);}
   else {assert.equal(activity.detail.signal_status,outcome);assert.equal(activity.detail.exit_price,result.exitPrice);assert.equal(activity.detail.price_basis,plan.price_basis);}
   const performance=(await db.query<any>('select * from vip_signal_forward_performance()')).rows.find(row=>row.strategy_id===strategy);
   assert.equal(Number(performance.customer_outcomes),primaryDone?0:1,'optional runner milestones must not add primary outcomes');
   await db.query('select release_vip_crypto_followups($1)',[(await db.query<any>('select id from signal_publication_work where event_key=$1',[id+':CONFIRMED:'+channel])).rows[0].id]);
   assert.equal((await db.query('select * from signal_publication_work where event_key=$1',[id+':RUNNER_RESULT:'+channel])).rows.length,1);
  }
  await db.exec("set fixture.role='authenticated'");
  await assert.rejects(commit(11,{at:at+8*step,active:{}},[]),/SERVICE_ROLE_REQUIRED/);
 }finally{await db.close();}
});
