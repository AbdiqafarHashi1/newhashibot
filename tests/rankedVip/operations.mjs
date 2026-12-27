import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
const dir='supabase/migrations/';
const sql=p=>readFileSync(dir+readdirSync(dir).find(x=>x.startsWith(p)),'utf8');
const db=new PGlite();
const one=async(s,...a)=>(await db.query(s,a)).rows[0];
const load=async(prefix,name)=>{
 const s=sql(prefix),i=s.search(new RegExp('create (?:or replace )?function (?:public|hashibot_private)\\.'+name+'\\(','i'));
 assert.ok(i>=0,name);
 const body=s.slice(i),tag=body.match(/\$\w*\$/)[0];
 await db.exec(body.slice(0,body.indexOf(tag,body.indexOf(tag)+tag.length)+tag.length)+';');
};
const actor='00000000-0000-4000-8000-000000000001';
const user='00000000-0000-4000-8000-000000000002';
const a='00000000-0000-4000-8000-000000000003';
const call=()=>one("select public.admin_bybit_policy($1,false,'XAUUSDT','receipt123')",a);
try{
 await db.exec(`
 create schema auth; create schema hashibot_private;
 create role anon;create role authenticated; create role service_role;
 create function auth.uid() returns uuid language sql as $$select '${actor}'::uuid$$;
 create function auth.role() returns text language sql as $$select 'service_role'$$;
 create function public.is_hashibot_admin() returns boolean language sql as $$select current_setting('test.admin')='yes'$$;
 set test.admin='yes';
 create table public.connected_execution_accounts(id uuid primary key,customer_id uuid,provider text,account_mode text,environment text,
 runtime_control text,execution_instance_id uuid,credentials_verified_at timestamptz,provider_health text,last_synchronized_at timestamptz,policy_overrides jsonb);
 create table hashibot_private.ai_demo_signal_mirrors(execution_account_id uuid,enabled boolean,customer_id uuid,provider_account_identity text,execution_instance_id uuid);
 create function hashibot_private.ai_demo_signal_mirror_scope(a public.connected_execution_accounts) returns jsonb language sql as $$
 select '{}'::jsonb from hashibot_private.ai_demo_signal_mirrors where execution_account_id=a.id and enabled and a.customer_id=customer_id$$;
 create table public.telegram_channel_content_policy(audience text,content jsonb,enabled boolean,version int);
 create function hashibot_private.telegram_content_keys() returns text[] language sql as $$select array['new_signals','news','briefs','promotions','education','tp1','admin_alerts']$$;
 create table hashibot_private.telegram_content_discard_before(audience text,category text,discarded_at timestamptz);
 create table public.telegram_audience_configuration(audience text,chat_id text,enabled boolean);
 create table public.signal_publication_work(id uuid,entity_id uuid,status text,destination text,event_type text,lease_token uuid,lease_expires_at timestamptz,customer_id uuid);
 create table public.signal_editorial_program(id int);
 create table public.telegram_editorial_slots(destination text,work_id uuid,granted_at timestamptz,content_type text);
 create table public.canonical_lifecycle_events(id uuid,payload jsonb,event_key text);
 create table public.canonical_telegram_delivery_parts(publication_work_id uuid,first_delivered_chat_id text,first_delivered_at timestamptz,first_delivered_message_id text);
 create table hashibot_private.four_hour_invitation_slots(destination text);
 create function hashibot_private.reserve_editorial_channel_slot_before_four_hour(uuid,uuid) returns jsonb language sql as $$select '{"allowed":true}'::jsonb$$;
 set check_function_bodies=off;
 `);
 const p=sql('20261218020200');
 await db.exec(p.slice(p.indexOf('create table hashibot_private.ai_bybit_preferences'),p.indexOf('alter table hashibot_private.ai_daily_admissions')));
 for(const x of [['20261218020200','ai_market_allowed'],['20261218020300','admin_bybit_policy'],['20261213031939','check_telegram_content_policy'],['20261219021751','reserve_editorial_channel_slot'],['20261223092646','strategy_gpt_candidate_valid']])await load(...x);
 await db.exec('set check_function_bodies=on;');
 const threads=sql('20261216132944');
 const wrapperStart=threads.indexOf('alter function hashibot_private.check_telegram_content_policy(text,text) rename');
 const wrapperEnd=threads.indexOf('commit;',wrapperStart);
 assert.ok(wrapperStart>=0&&wrapperEnd>wrapperStart);
 await db.exec(threads.slice(wrapperStart,wrapperEnd));
 await db.exec(sql('20261227020515'));await db.exec(sql('20261227020516'));
 await db.exec(`
 insert into public.connected_execution_accounts values('${a}','${actor}','bybit','PERSONAL','demo','PAUSE','${user}',now(),'healthy',now(),'{}');
 insert into hashibot_private.ai_demo_signal_mirrors values('${a}',true,'${actor}','abc','${user}');
 insert into hashibot_private.ai_bybit_preferences(account_id,customer_id,watchlist) values('${a}','${actor}','ALL');
 `);
 const allowed=async()=> (await one("select hashibot_private.ai_market_allowed(a,'forex','XAUUSDT') ok from public.connected_execution_accounts a")).ok;
 assert.equal(await allowed(),false);await call();assert.equal(await allowed(),true);
 const duration=async()=> (await one('select isfinite(valid_until) f from hashibot_private.ai_bybit_permissions'))?.f;
 assert.equal(await duration(),false);
 await db.exec("update hashibot_private.ai_demo_signal_mirrors set enabled=false");assert.equal(await allowed(),false);
 assert.equal(await duration(),undefined);await call();assert.equal(await duration(),true);
 await db.exec("update hashibot_private.ai_bybit_permissions set valid_until=now()-interval '1 second';update hashibot_private.ai_demo_signal_mirrors set enabled=true");
 assert.equal(await allowed(),false);
 await db.exec("update public.connected_execution_accounts set runtime_control='START'");
 await assert.rejects(call(),/PAUSE_BEFORE_POLICY_CHANGE/);
 await db.exec("update public.connected_execution_accounts set runtime_control='PAUSE',environment='live'");await call();assert.equal(await duration(),true);
 await db.exec(`
 insert into public.telegram_channel_content_policy select x,'{"new_signals":true,"news":true,"briefs":true,"promotions":true,"education":true,"tp1":true,"admin_alerts":true}',true,1 from unnest(array['FREE','VIP_CRYPTO','VIP_FOREX_GOLD','ADMIN'])x;
 insert into public.telegram_audience_configuration values('FREE','f',true);
 insert into public.signal_publication_work values('${a}','${a}','processing','free','EDITORIAL','${user}',now()+interval '1 hour',null);
 insert into public.canonical_lifecycle_events values('${a}','{"editorial":{"content_type":"NEWS_DIGEST","title":"one"}}','news');
 `);
 const policy=async(room,kind)=>(await one("select hashibot_private.check_telegram_content_policy($1,$2) v",room,kind)).v.allowed;
 const slot=async()=>(await one("select public.reserve_editorial_channel_slot($1,$2) v",a,user)).v;
 for(const room of ['FREE','VIP_CRYPTO','VIP_FOREX_GOLD']){
  for(const k of ['new_signals','tp1'])assert.equal(await policy(room,k),true);
  for(const k of ['news','education','promotions','admin_alerts'])assert.equal(await policy(room,k),false);
 }
 assert.equal(await policy('ADMIN','admin_alerts'),true);
 assert.equal(await policy('ADMIN','news'),true);
 assert.equal((await slot()).terminal,true);
 await db.exec(`insert into public.signal_publication_work values('${actor}','${actor}','done','free','AI_OPPORTUNITY',null,null,null);
 insert into public.canonical_lifecycle_events values('${actor}','{"event_type":"ACTIVE"}','open');`);
 assert.equal((await slot()).allowed,false);
 await db.exec(`insert into public.canonical_telegram_delivery_parts values('${actor}','f',now(),'ok')`);
 assert.equal(await policy('FREE','news'),true);assert.equal((await slot()).allowed,true);
 assert.equal(await policy('VIP_CRYPTO','news'),false);
 await db.exec(`insert into public.telegram_editorial_slots values('free','${actor}',now(),'NEWS_DIGEST');`);
 assert.equal((await slot()).allowed,false);
 await db.exec(`update public.signal_publication_work set destination='vip_forex_gold' where id='${a}';
 update public.canonical_lifecycle_events set payload='{"editorial":{"content_type":"SESSION_BRIEF","content_id":"channel-program:v1:weekend:forex-weekend:example:FRIDAY_CLOSE"}}' where id='${a}';`);
 assert.equal((await slot()).allowed,true);
 console.log('Owner verification, revocation, expiry, active account, live exclusion, quiet channels, delivery, pacing, Friday and horizon migration checks passed.');
 await db.exec(`
 create table hashibot_private.strategy_gpt_candidates(candidate jsonb,admission jsonb,context_decision text,created_at timestamptz);
 create table public.account_closed_provider_outcomes(customer_id uuid,execution_account_id uuid,execution_truth_id uuid,provider text,closed_at timestamptz,currency text,net_pnl numeric,source text);
 create table public.crypto_account_execution_truth(id uuid,customer_id uuid,execution_account_id uuid,provider text,environment text,signal_id uuid,symbol text);
 create table public.ai_opportunity_program(id integer,valid_until timestamptz);
 create table public.ai_execution_reservations(execution_account_id uuid,customer_id uuid,decision_id text,signal_id uuid,state text);
 create table public.account_signal_authorization_jobs(execution_account_id uuid,customer_id uuid,decision_id text,signal_id uuid,dispatch_state text,updated_at timestamptz);
 create table public.ai_opportunity_plans(id uuid,plan jsonb,plan_hash text,state jsonb,mode text,created_at timestamptz);
 create table public.ai_opportunity_events(id text,opportunity_id uuid,plan_hash text,event_type text,event jsonb,created_at timestamptz,version int);
 create table public.ai_opportunity_roster(symbol text,source_symbol text,enabled boolean,market text);
 create table public.provider_symbol_cache(symbol text,provider text,environment text,status text,last_synced_at timestamptz);
 alter table public.connected_execution_accounts add column execution_enabled boolean,add column monitor_enabled boolean,add column enabled boolean;
 `);
 await db.exec('alter table public.canonical_telegram_delivery_parts add column message_part int default 0');
 await db.exec("alter table hashibot_private.strategy_gpt_candidates add column opportunity_id uuid,add column candidate_key text");
 await db.exec(sql('20261227020517'));
 await db.exec("set test.admin='no'");
 await assert.rejects(one('select public.admin_signal_operations()'),/HASHIBOT_ADMIN_REQUIRED/);
 await db.exec("set test.admin='yes'");
 const ops=async()=>(await one('select public.admin_signal_operations() v')).v;
 assert.equal((await ops()).events.length,0);
 await db.exec(`
 insert into public.ai_opportunity_plans values('${user}','{"market":"forex","origin":"STRATEGY_GPT","sourceSymbol":"XAUUSDT","collaboration":{"contextRunId":"ctx","contextDecision":"APPROVE"}}','h','{}','PUBLISH',now()-interval '2 days');
 insert into public.ai_opportunity_events values('fresh','${user}','h','ACTIVE','{}',now(),1);
 update public.signal_publication_work set destination='vip_forex_gold' where id='${actor}';
 update public.canonical_lifecycle_events set event_key='ai-opportunity:fresh' where id='${actor}';
 update public.canonical_telegram_delivery_parts set first_delivered_at=now();
 `);
 assert.equal((await ops()).events.length,0);
 await db.exec("update public.ai_opportunity_plans set created_at=clock_timestamp();update public.canonical_telegram_delivery_parts set first_delivered_at=clock_timestamp()");
 assert.equal((await ops()).events[0].symbol,'XAUUSDT');
 await db.exec(`
 insert into hashibot_private.strategy_gpt_candidates values
 ('{"sourceSymbol":"XAUUSDT","market":"forex"}','{"eligible":true,"entryPrice":12}','HOLD',now()),
 ('{"sourceSymbol":"XAUUSDT","market":"forex"}','{"eligible":false,"entryPrice":11}','APPROVE',now()),
 ('{"sourceSymbol":"XAUUSDT","market":"forex"}','{"eligible":true,"entryPrice":14}','APPROVE',now()-interval '4 days');
 update public.connected_execution_accounts set provider='bybit',environment='demo',customer_id='${actor}' where id='${a}';
 update hashibot_private.ai_demo_signal_mirrors set enabled=true,customer_id='${actor}' where execution_account_id='${a}';
 insert into public.crypto_account_execution_truth values ('${user}','${actor}','${a}','BYBIT','DEMO','${user}','XAUUSDT');
 insert into public.account_closed_provider_outcomes values
 ('${actor}','${a}','${user}','BYBIT',now(),'USDT',-7.23,'BYBIT_CLOSED_PNL'),
 ('${user}','${a}','${user}','BYBIT',now(),'USDT',900,'BYBIT_CLOSED_PNL'),
 ('${actor}','${a}','${user}','BYBIT',now(),'USDT',900,'ESTIMATE');
 `);
 assert.deepEqual((await ops()).pricing,[{symbol:'XAUUSDT',total:2,quoted:2,priced:1,approved:0}]);
 assert.equal((await ops()).results[0].net,-7.23);
 assert.equal((await ops()).results[0].losses,1);
 assert.deepEqual((await ops()).today,{crypto:0,forex:1});
 assert.equal((await ops()).results[0].expectancy,-7.23);
 assert.equal((await ops()).results[0].variant,'BASE');
 await db.exec(`update public.ai_opportunity_plans set plan=jsonb_set(plan,'{collaboration,candidateKey}','"new1"');
 update hashibot_private.strategy_gpt_candidates set candidate_key='new1',opportunity_id='${user}',candidate=candidate||'{"evidence":{"trigger":"NATIVE_MEAN_RECOVERY"}}' where context_decision='HOLD';`);
 assert.equal((await ops()).results[0].variant,'NATIVE_MEAN_RECOVERY');
 await db.exec('update public.canonical_telegram_delivery_parts set message_part=1');
 assert.equal((await ops()).today.forex,0);
 console.log('Pricing funnel and venue outcome isolation passed.');
 console.log('Admin-only data, post-install boundary and confirmed FX opening checks passed.');
}finally{await db.close()}
