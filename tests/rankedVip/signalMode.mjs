// Exact archived SQL functions in isolated PostgreSQL. The mocked external
// dependencies supply no provider or trading transport.
import {PGlite} from '@electric-sql/pglite';
import {readFileSync,readdirSync} from 'node:fs';
import assert from 'node:assert/strict';
const base='supabase/migrations/';
const sql=prefix=>readFileSync(base+readdirSync(base).find(file=>file.startsWith(prefix)),'utf8');
const db=new PGlite();
const plan={market:'forex',origin:'STRATEGY_GPT',symbol:'XAUUSDT',sourceSymbol:'XAUUSDT',timeframe:'15m',track:'INTRADAY',
 source:{source:'BYBIT_LINEAR_KLINES',provider:'BYBIT',instrumentType:'USDT_PERPETUAL'},
 decision:{schema:'bybit-decision/v1',rankExpiresAt:'2099-01-01T00:00:00Z'},
 provenance:{provider:'openai',generationId:'gen',planHash:'test'},
 collaboration:{schema:'strategy-gpt-collaboration/v1',strategyId:'GOLD_SESSION_RETEST',contextRunId:'run',contextDecision:'APPROVE'}};
const coins=['XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT'];
const one=async (s,params=[])=>(await db.query(s,params)).rows[0];
const check=async p=>one('select hashibot_private.vip_named_signal($1::jsonb) as named,hashibot_private.vip_exact_tradfi($1::jsonb) as fx',[JSON.stringify(p)]);
try{
 await db.exec(`
 create role anon;create role authenticated;create role service_role;
 create schema hashibot_private;create schema auth;
 create table public.ai_opportunity_program(id int,mode text,bybit_first boolean,strategy_gpt_enabled boolean,
 approved_by uuid,approved_at timestamptz,valid_until timestamptz,source_use jsonb,enabled_markets text[],version int,
 frames text[],scalp_enabled boolean,intraday_enabled boolean,swing_enabled boolean);
 create table public.telegram_audience_configuration(audience text,enabled boolean,audience_kind text,bot_permission_verified_at timestamptz,chat_id text);
 create table public.ai_opportunity_roster(symbol text,source_symbol text,market text,enabled boolean);
 create table hashibot_private.ai_market_rights(venue text,valid_until timestamptz);
 create table public.connected_execution_accounts(id uuid,provider text,environment text,customer_id uuid,account_mode text,
  policy_overrides jsonb,enabled boolean,execution_enabled boolean,monitor_enabled boolean,runtime_control text,
  launch_archived_at timestamptz,granted boolean);
 create table public.ai_opportunity_plans(id uuid,plan jsonb,mode text,created_at timestamptz,status text,state jsonb,
 plan_hash text,free_sampled boolean,policy_version int);
 create table public.ai_execution_signals(id uuid,opportunity_id uuid,plan_hash text,expires_at timestamptz,signal jsonb,strategy_plan jsonb);
 create table public.ai_opportunity_events(id text,opportunity_id uuid,plan_hash text,event_type text);
 create table public.canonical_lifecycle_events(event_key text);
 create table hashibot_private.strategy_gpt_candidates(candidate_key text);
 create table public.ai_opportunity_runs(id uuid);
 create table public.ai_standard_consumer_catalog(id int);
 create function hashibot_private.ai_demo_signal_mirror_scope(a public.connected_execution_accounts) returns jsonb language sql as $$
 select case when a.granted and a.account_mode='PERSONAL' and (a.provider,a.environment) in (('binance','testnet'),('bybit','demo'))
 then '{"approvedAt":"2020-01-01"}'::jsonb else null end $$;
 create function hashibot_private.ai_plan_source_use(uuid) returns jsonb language sql as $$select '{"kind":"COMMERCIAL"}'::jsonb$$;
 create function hashibot_private.ai_market_allowed(public.connected_execution_accounts,text,text) returns boolean language sql as $$select current_setting('test.bybit')='yes' and $1.provider='bybit'$$;
 create function hashibot_private.ai_standard_profile_plan_matches(jsonb,text) returns boolean language sql as $$select true$$;
 create function hashibot_private.ai_opportunity_source_entry_allowed(public.connected_execution_accounts, public.ai_opportunity_plans) returns boolean language sql as $$select true$$;
 create function hashibot_private.forex_weekend_entry_allowed(text,timestamptz,text) returns boolean language sql as $$select true$$;
 create function hashibot_private.owner_vip_trial_ready(text,text) returns boolean language sql as $$select false$$;
 create function hashibot_private.owner_vip_methods() returns text[] language sql as $$select array['GOLD_SESSION_RETEST','FX_SESSION_RETEST']$$;
 create function public.ai_account_entry_current_before_demo_mirror(uuid,uuid) returns boolean language sql as $$select true$$;
 set test.bybit='no';
 set check_function_bodies=off;`);
 for(const [prefix,name] of [
 ['20261223104602','admit_strategy_gpt_opportunity'],['20261223104602','ai_market_context'],
 ['20261223092646','ai_account_entry_current'],['20261223092646','ai_opportunity_publication_truth'],
 ['20261219050645','ai_demo_signal_plan_allowed'],['20261219050645','ai_account_entry_current_before_profiles'],
 ['20261221053000','ai_binance_testnet_reserve'],['20261219201221','demo_native_tick_projection'],
 ['20261221053100','owner_demo_preflight_rule']]){
  const s=sql(prefix),pos=s.search(new RegExp('create (?:or replace )?function (?:public|hashibot_private)\\.'+name+'\\(','i'));
  assert.ok(pos>=0,name);
  const tail=s.slice(pos),tag=tail.match(/\$\w*\$/)[0];
  await db.exec(tail.slice(0,tail.indexOf(tag,tail.indexOf(tag)+tag.length)+tag.length)+';');
 }
 await db.exec(`revoke all on function public.admit_strategy_gpt_opportunity(text,jsonb,text,jsonb,jsonb) from public;
 grant execute on function public.admit_strategy_gpt_opportunity(text,jsonb,text,jsonb,jsonb) to service_role;
 set check_function_bodies=on;`);
 await db.exec(sql('20261227020513'));await db.exec(sql('20261227020514'));
 const buyer='00000000-0000-4000-8000-000000000001',user='00000000-0000-4000-8000-000000000002',id='00000000-0000-4000-8000-000000000003';
 await db.exec(`
 insert into ai_opportunity_program values(1,'PUBLISH',true,true,'${user}',now()-interval '5 minutes',now()+interval '1 day','{"kind":"COMMERCIAL"}',array['crypto','forex'],4,array['15m'],true,true,true);
 insert into telegram_audience_configuration values('VIP_FOREX_GOLD',true,'PRIVATE_CHANNEL',now(),'private');
 insert into hashibot_private.ai_market_rights values('BYBIT',now()+interval '1 day');
 insert into ai_opportunity_roster select x,x,'forex',true from unnest(array['XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT']) x;`);
 // No account rows at all. The eligible VIP room can still review signals.
 assert.deepEqual(await check(plan),{named:true,fx:true});
 for(const q of [{...plan,sourceSymbol:'XAUUSD.s'},{...plan,origin:'AI_ORIGIN'},
    {...plan,symbol:'EURUSDT',sourceSymbol:'EURUSDT'}, {...plan,collaboration:{...plan.collaboration,contextDecision:'HOLD'}},
    {...plan,collaboration:{...plan.collaboration,schema:'owner-rule/v1'}}])
  assert.deepEqual(await check(q),{named:false,fx:false});
 await db.exec("update telegram_audience_configuration set enabled=false");
 assert.equal((await check(plan)).named,false);
 await db.exec(`update telegram_audience_configuration set enabled=true;
 insert into connected_execution_accounts values('${buyer}','binance','testnet','${user}','PERSONAL',
 '{"ai_execution":{"source":"AI_ONLY","schema":"ai-execution-account/v1","enabled":true,"asset_selection":{"mode":"INHERIT_SHARED"}}}',
 true,true,true,'START',null,true);
 insert into ai_opportunity_plans values('${id}','{}','PUBLISH',now(),'ACTIVE',
 jsonb_build_object('status','ACTIVE','planHash','test','confirmedAt',now(),'entryObservedAt',now()),'test',false,4);
 insert into ai_execution_signals values('${id}','${id}','test',now()+interval '1 minute','{"status":"active","source":"ai_origin"}','{"provenance":{"ai_origin":{"planHash":"test"}}}');
 insert into ai_opportunity_events values('event','${id}','test','ACTIVE');
 insert into canonical_lifecycle_events values('ai-opportunity:event');`);
 const current=async()=> (await one('select public.ai_account_entry_current($1,$2) as ok',[buyer,id])).ok;
 const account=async patch=>db.exec('update connected_execution_accounts set '+patch);
 for(const symbol of coins){
  const q={...plan,symbol,sourceSymbol:symbol,collaboration:{...plan.collaboration,strategyId:symbol==='XAUUSDT'?'GOLD_SESSION_RETEST':'FX_SESSION_RETEST'}};
  await db.query('update ai_opportunity_plans set plan=$1::jsonb',[JSON.stringify(q)]);
  await account("provider='binance',environment='testnet',granted=true");assert.equal(await current(),true,symbol);
  await account('granted=false');assert.equal(await current(),false,'buyer');
  await account("granted=true,environment='live'");assert.equal(await current(),false,'live');
  await account("provider='bybit',environment='demo'");assert.equal(await current(),false,'no instrument permission');
  await db.exec("set test.bybit='yes'");assert.equal(await current(),true,'Bybit demo');
  await db.exec("set test.bybit='no'");
 }
 await db.exec("update ai_opportunity_plans set plan=jsonb_set(plan,'{collaboration,strategyId}',to_jsonb('BREAKOUT_RETEST'::text))");
 await account('granted=false');assert.equal(await current(),false,'ordinary signal cannot enter buyer account');
 assert.equal((await one("select has_function_privilege('anon','hashibot_private.vip_named_signal(jsonb)','execute') as ok")).ok,false);
 console.log('Signal Mode SQL passed. Independent room, four contracts, two sandbox routes, fresh permissions and buyer isolation.');
 const gate=(await one("select prosrc from pg_proc where oid='public.admit_strategy_gpt_opportunity(text,jsonb,text,jsonb,jsonb)'::regprocedure")).prosrc;
 const body=gate.slice(gate.indexOf("perform pg_advisory_xact_lock(hashtextextended('signal-mode:free-rotation'"),gate.indexOf("sampled:=n>=g.free_sample_every;")+"sampled:=n>=g.free_sample_every;".length);
 assert.ok(body.includes('limit g.free_sample_every'));
 await db.exec(`
 create function test_rotation() returns bool language plpgsql as $t$
 declare n int;g record;sampled bool;
 begin select 5 as free_sample_every into g;
 ${body}
 return sampled;end $t$;
 delete from public.ai_opportunity_plans;
 insert into public.ai_opportunity_plans(plan,mode,created_at,free_sampled)
 select '{"collaboration":{"strategyId":"BREAKOUT_RETEST"}}','PUBLISH',now()-d*interval '1 day',false from generate_series(1,3)d;
 insert into public.ai_opportunity_plans(plan,mode,created_at,free_sampled) values
 ('{"collaboration":{"strategyId":"GOLD_SESSION_RETEST"}}','PUBLISH',now()-interval '1 hour',false);
 `);
 const nextFree=async()=>(await one('select test_rotation() ok')).ok;
 assert.equal(await nextFree(),false);
 await db.exec("insert into ai_opportunity_plans(plan,mode,created_at,free_sampled) values ('{}','PUBLISH',now()-interval '10 minutes',false)");
 assert.equal(await nextFree(),true);
 await db.exec("insert into ai_opportunity_plans(plan,mode,created_at,free_sampled) values ('{}','PUBLISH',now(),true)");
 assert.equal(await nextFree(),false);
 console.log('Free sampling retained across three midnights. Restricted trials excluded. Counter reset only after selection.');
}finally{await db.close();}
