import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {bootstrapMissionDatabase,missionStore} from '../conditionalSignals/mission1-database-fixture.ts';
import {conditionalMessage,type ConditionalSetup} from '../../supabase/functions/_shared/conditional-signal-service.ts';
import {runConditionalWatch} from '../../supabase/functions/_shared/conditional-watch.ts';

const actor='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const draft={lane:'OFF',source_mode:'AI_ONLY',markets:['crypto'],crypto_symbol_budget:5};
const functionBody=(text:string,name:string)=>{const start=text.indexOf('create function '+name+'('),replaceStart=text.indexOf('create or replace function '+name+'(');const at=start>=0?start:replaceStart;assert(at>=0,name);return text.slice(at,text.indexOf('end$$;',at)+7);};
async function fixture(){
 const db=new PGlite();await bootstrapMissionDatabase(db);
 await db.exec(`create schema hashibot_private;create schema cron;
 create or replace function auth.role() returns text language sql as $$select coalesce(nullif(current_setting('request.jwt.claim.role',true),''),'service_role')$$;
 alter table auth.users add email_confirmed_at timestamptz,add deleted_at timestamptz,add banned_until timestamptz;
 create table hashibot_profiles(id uuid primary key,role text);
 create table profiles(id uuid primary key,beirut_value text);
 insert into auth.users(id,email_confirmed_at) values('${actor}',now()),('${other}',now());
 insert into hashibot_profiles values('${actor}','admin');insert into profiles values('${other}','retained Beirut account');
 create table scanner_config(id integer primary key,is_enabled boolean,scan_crypto_enabled boolean,scan_forex_enabled boolean,signal_enable_forex boolean,cron_pg_token text);
 insert into scanner_config values(1,true,true,true,true,'synthetic-private-cron-token');
 create table cron.job(jobname text,command text,active boolean,schedule text);
 insert into cron.job values('hashibot_scheduled_market_scanner_5m','x-hashibot-cron-token cron_pg_token',false,'0 * * * *'),('hashibot_conditional_watch_1m','x-hashibot-cron-token cron_pg_token',false,'* * * * *'),('hashibot_reporting_1m','x-hashibot-cron-token cron_pg_token',false,'* * * * *');
 create table telegram_hub_audit(actor_id uuid,action text,audience text,details jsonb);
 create table vip_engine_state(id integer,state jsonb);insert into vip_engine_state values(1,'{}');
 create table vip_native_signal_state(mode text,state jsonb);insert into vip_native_signal_state values('PUBLISH','{}');
 create table ai_generation_requests(id uuid primary key);
 create table ai_generation_budget_policy(id integer,enabled boolean);insert into ai_generation_budget_policy values(1,false);
 create table phase_o_agent_configurations(id integer);create table phase_o_campaigns(id integer);create table phase_o_agent_jobs(id integer);create table ai_generation_model_prices(id integer);
 create table scanner_ai_review_policy(id integer,mode text,approved_at timestamptz,valid_until timestamptz);
 create function hashibot_private.telegram_work_content_policy(public.signal_publication_work,boolean default false) returns jsonb language sql as $$select '{"allowed":true}'::jsonb$$;
 `);
 const connection=await readFile('supabase/migrations/20261216132936_signal_secure_connections.sql','utf8');
 await db.exec(functionBody(connection,'hashibot_private.assert_signal_admin'));
 const ai=await readFile('supabase/migrations/20261213120000_ai_opportunity_runtime.sql','utf8');
 await db.exec(ai.slice(ai.indexOf('create table public.ai_opportunity_program'),ai.indexOf('create function public.save_ai_opportunity_program')));
 await db.exec(functionBody(ai,'public.advance_ai_opportunity'));
 await db.exec(functionBody(ai,'public.reserve_ai_generation'));
 await db.exec(functionBody(await readFile('supabase/migrations/20261214082450_owner_weekly_exports_and_guidance.sql','utf8'),'public.begin_ai_opportunity_generation'));
 await db.exec(functionBody(await readFile('supabase/migrations/20261214052337_ai_standard_profiles.sql','utf8'),'public.project_ai_opportunity_for_execution'));
 await db.exec(await readFile('supabase/migrations/20261216140245_signal_runtime_settings.sql','utf8'));
 return db;
}
const save=(db:PGlite,settings:any=draft,revision=0,who=actor,override=true)=>db.query<any>('select save_hashibot_signal_runtime_settings($1,$2,$3,$4) result',[who,revision,settings,override]);
function setup(symbol='BTCUSDT'):ConditionalSetup{const now=Date.now();return {id:crypto.randomUUID(),symbol,timeframe:'15m',track:'INTRADAY',side:'buy',strategy:'crypto.launch-trend-pullback-48-1.5-5',variant:'TREND_PULLBACK',policy:'conditional-signals/v1',source:'TEST',sourceClose:new Date(now-900000).toISOString(),lastBar:new Date(now-1800000).toISOString(),trigger:100,stop:90,tp1:110,tp2:120,expiresAt:new Date(now+3600000).toISOString(),holdBars:48,score:75,reason:'Offline SQL fixture',status:'WAITING',version:1};}
const commit=(db:PGlite,state:ConditionalSetup,version=0)=>db.query<any>('select commit_conditional_signal_setup($1,$2,$3) ok',[state,version,conditionalMessage(state)]).then(r=>r.rows[0].ok);

test('runtime save is confirmed-admin/service-only CAS, explicit and inert outside its private settings row',async()=>{
 const db=await fixture();try{
 const before=(await db.query('select row_to_json(p) r from profiles p')).rows;
 assert.equal((await db.query<any>('select load_hashibot_signal_runtime_settings() r')).rows[0].r,null);
 await assert.rejects(save(db,draft,0,other),/CONFIRMED_HASHIBOT_ADMIN/);
 await assert.rejects(save(db,draft,0,actor,false),/EXPLICIT_OVERRIDE/);
 for(const bad of [{...draft,markets:[]},{...draft,markets:[null]},{...draft,lane:null},{...draft,crypto_symbol_budget:0},{...draft,crypto_symbol_budget:5.5},{...draft,extra:true}])await assert.rejects(save(db,bad),/SETTINGS_INVALID/);
 const result=(await save(db)).rows[0].result;assert.equal(result.runtime.lane,'OFF');assert.equal(result.runtime.revision,1);
 await assert.rejects(save(db),/CHANGED_RELOAD/);
 await assert.rejects(save(db,{...draft,lane:'PUBLISH'},1),/CURRENT_MATCHING_AI_PROGRAM/);
 await db.query("update ai_opportunity_program set mode='PUBLISH',approved_by=$1,approved_at=now(),valid_until=now()+interval '1 day'",[actor]);
 await db.exec("update vip_native_signal_state set state='{\"active\":{\"BTCUSDT\":{\"symbol\":\"BTCUSDT\"}}}'");
 for(const lane of ['OFF','PUBLISH'])await assert.rejects(save(db,{...draft,lane,source_mode:'AI_PLUS_APPROVED'},1),/LEGACY_SIGNAL_LIFECYCLES/);
 assert.deepEqual((await db.query('select row_to_json(p) r from profiles p')).rows,before);
 assert.deepEqual((await db.query('select enabled from ai_generation_budget_policy')).rows,[{enabled:false}]);
 assert((await db.query<any>('select active from cron.job')).rows.every(r=>r.active===false));
 for(const role of ['anon','authenticated']){
  const acl=(await db.query<any>("select has_function_privilege($1,'public.load_hashibot_signal_runtime_settings()','execute') read,has_function_privilege($1,'public.save_hashibot_signal_runtime_settings(uuid,integer,jsonb,boolean)','execute') write,has_table_privilege($1,'hashibot_private.signal_runtime_settings','select') direct",[role])).rows[0];
  assert.deepEqual(acl,{read:false,write:false,direct:false});
 }
 const auth=(await db.query<any>('select hashibot_signal_schedule_auth_status() r')).rows[0].r;assert.equal(auth.token_present,true);assert.equal(auth.jobs.length,3);assert(!JSON.stringify(auth).includes('synthetic-private'));
 await db.exec("set request.jwt.claim.role='authenticated'");await assert.rejects(db.query('select load_hashibot_signal_runtime_settings()'),/SERVICE_ROLE_REQUIRED/);
 }finally{await db.close();}
});

test('actual conditional SQL invalidates pending watches at policy time without inventing a candle and preserves ACTIVE continuation',async()=>{
 const db=await fixture();try{
 const pending=setup(),active={...setup('ETHUSDT'),id:crypto.randomUUID()};assert.equal(await commit(db,pending),true);assert.equal(await commit(db,active),true);
 // Seed an already-existing ACTIVE lifecycle; the test is not a trade admission proof.
 const activeState={...active,status:'ACTIVE' as const,version:2,fill:100,fillAt:new Date(Date.now()-1000).toISOString(),armedAt:new Date(Date.now()-1000).toISOString(),bars:0};
 await db.query("update conditional_signal_setups set state=$2,status='ACTIVE',version=2 where id=$1",[active.id,activeState]);
 await save(db);
 const paused={...pending,version:2,status:'INVALIDATED' as const,observedAt:new Date().toISOString(),result:'SIGNAL_RUNTIME_ENTRY_PAUSED; no paper entry.'};
 assert.equal(await commit(db,paused,1),true);assert.equal(await commit(db,paused,1),true);
 assert.equal((await db.query<any>('select state from conditional_signal_setups where id=$1',[pending.id])).rows[0].state.lastBar,pending.lastBar);
 await assert.rejects(commit(db,{...pending,version:2,status:'ARMED',armedAt:new Date().toISOString(),lastBar:new Date(Date.now()-900000).toISOString()},1),/CONDITIONAL_CONTENT_CONFLICT/);
 assert.equal(await commit(db,setup('SOLUSDT')),false);
 const nextActive={...activeState,version:3,lastBar:new Date(Date.now()-900000).toISOString(),observedAt:new Date().toISOString(),bars:1};
 assert.equal(await commit(db,nextActive,2),true);
 // A stale CAS stays rejected; paused next-open logic cannot consume the newer row.
 const late=setup('XRPUSDT');await db.query("insert into conditional_signal_setups(id,symbol,timeframe,status,version,state) values($1,$2,$3,'ARMED',2,$4)",[late.id,late.symbol,late.timeframe,{...late,status:'ARMED',version:2,armedAt:new Date().toISOString()}]);
 await assert.rejects(commit(db,{...late,status:'INVALIDATED',version:2,observedAt:new Date().toISOString(),result:paused.result},1),/CONDITIONAL_CONTENT_CONFLICT/);
 assert.equal(await commit(db,{...late,status:'INVALIDATED',version:3,observedAt:new Date().toISOString(),result:paused.result},1),false);
 let fetched=0;const store=missionStore(db),realSave=store.save.bind(store);store.save=async(s,v)=>s.id===late.id?false:realSave(s,v);
 await runConditionalWatch({store,streams:[],additionalTasks:[{symbol:late.symbol,tf:'15m',manageOnly:true}],discovery:{crypto:false,forex:false},allowEntries:{crypto:false,forex:false},feed:async()=>{fetched++;throw Error('UNEXPECTED_FEED');},health:async()=>{}});
 assert.equal(fetched,0);assert.equal((await db.query<any>('select status from conditional_signal_setups where id=$1',[late.id])).rows[0].status,'ARMED');
 }finally{await db.close();}
});

test('current saved pause fences AI claim, paid reservation, new entry and projection while allowing actual SQL ACTIVE observation',async()=>{
 const db=await fixture();try{
 await save(db);
 const mode=(await db.query<any>("select hashibot_private.signal_ai_runtime_allows('PUBLISH',array['crypto']) ok")).rows[0].ok;assert.equal(mode,false);
 const held=(await db.query<any>("select begin_ai_opportunity_generation('h','s','{\"observations\":[{\"channel\":\"vip_crypto\"}]}','{}',1,'{}') r")).rows[0].r;assert.equal(held.reason,'SIGNAL_RUNTIME_NEW_ENTRY_PAUSED');
 await assert.rejects(db.query("select reserve_ai_generation('fixture','ai_opportunity_generation','CONTENT_PROOF','MARKET_CONTEXT','openai','fixture','deep',1000,512)"),/SIGNAL_RUNTIME_NEW_GENERATION_PAUSED/);
 const now=Date.now(),id=crypto.randomUUID(),hash='a'.repeat(64),run=crypto.randomUUID(),at=new Date(now).toISOString(),earlier=new Date(now-900000).toISOString();
 await db.query("insert into ai_opportunity_runs(id,input_hash,source_key,policy_version,mode,input,input_canonical,expires_at) values($1,$2,$2,1,'PUBLISH','{}','{}',now()+interval '1 hour')",[run,'b'.repeat(64)]);
 const plan={id,provenance:{planHash:hash},market:'crypto',symbol:'BTCUSDT',source:{closedAt:earlier}},state={schema:'ai-opportunity-state/v1',opportunityId:id,planHash:hash,status:'WATCH',version:1,evaluatedAt:earlier,lastClosedAt:earlier};
 await db.query("insert into ai_opportunity_plans(id,plan_hash,plan,state,status,version,policy_version,mode,run_id,free_sampled) values($1,$2,$3,$4,'WATCH',1,1,'PUBLISH',$5,false)",[id,hash,plan,state,run]);
 const advance=(p:any,version=1)=>db.query<any>('select advance_ai_opportunity($1,$2,$3,$4,\'[]\') r',[id,hash,version,p]).then(r=>r.rows[0].r);
 assert.equal((await advance({...state,status:'ACTIVE',version:2,evaluatedAt:at})).reason,'SIGNAL_RUNTIME_NEW_ENTRY_PAUSED');
 assert.equal((await db.query<any>('select project_ai_opportunity_for_execution($1,$2) n',[id,hash])).rows[0].n,0);
 const active={...state,status:'ACTIVE',entryPrice:100,confirmedAt:earlier,entryObservedAt:earlier};await db.query("update ai_opportunity_plans set state=$2,status='ACTIVE' where id=$1",[id,active]);
 assert.equal((await advance({...active,version:2,evaluatedAt:at})).state,'SAVED');
 assert.equal((await advance({...active,version:2,evaluatedAt:at})).state,'CONFLICT');
 await db.query("update hashibot_private.signal_runtime_settings set lane='PUBLISH'");
 assert.equal((await db.query<any>("select hashibot_private.signal_ai_runtime_allows('PUBLISH',array['crypto']) ok")).rows[0].ok,true);
 await db.exec('update scanner_config set scan_crypto_enabled=false');assert.equal((await db.query<any>("select hashibot_private.signal_ai_runtime_allows('PUBLISH',array['crypto']) ok")).rows[0].ok,false);
 }finally{await db.close();}
});
