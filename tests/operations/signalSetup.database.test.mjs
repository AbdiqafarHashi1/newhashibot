import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const connectionPauseMigration='20261217174027_signal_connection_scoped_pause.sql';

async function fixture(){
 const db=new PGlite();
 await db.exec(`
 create role anon;create role authenticated;create role service_role;
 create schema auth;create schema hashibot_private;create schema vault;create schema cron;
 create function auth.role() returns text language sql as $$select coalesce(nullif(current_setting('request.jwt.claim.role',true),''),'service_role')$$;
 create table auth.users(id uuid primary key,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz);
 create table public.hashibot_profiles(id uuid primary key,role text);
 create table public.profiles(id uuid primary key,role text,customer_data text);
 create table vault.secrets(id uuid primary key default gen_random_uuid(),name text,secret text);
 create view vault.decrypted_secrets as select id,name,secret as decrypted_secret from vault.secrets;
 create function vault.create_secret(p_secret text,p_name text,p_description text) returns uuid language plpgsql as $$declare ref uuid;begin insert into vault.secrets(secret,name) values(p_secret,p_name) returning id into ref;return ref;end$$;
 create function vault.update_secret(p_id uuid,p_secret text) returns void language sql as $$update vault.secrets set secret=p_secret where id=p_id$$;
 create table public.ai_generation_budget_policy(id integer primary key,enabled boolean,updated_by uuid,updated_at timestamptz);
 create table public.telegram_audience_configuration(audience text primary key,chat_id text,enabled boolean,bot_permission_verified_at timestamptz,updated_at timestamptz);
 create table public.phase_o_destinations(id uuid primary key default gen_random_uuid(),platform text,enabled boolean,permission_verified_at timestamptz,configuration_state text);
 create table public.telegram_hub_audit(id uuid default gen_random_uuid(),actor_id uuid,action text,audience text,details jsonb);
 create table public.signal_publication_work(id uuid primary key default gen_random_uuid(),entity_type text,entity_id uuid,event_type text,event_version integer,destination text,event_key text,status text,lease_expires_at timestamptz);
 create table public.canonical_lifecycle_events(id uuid primary key default gen_random_uuid(),event_key text,event_type text,event_version integer,signal_id uuid,occurred_at timestamptz,payload jsonb);
 create table public.canonical_telegram_delivery_parts(id uuid primary key default gen_random_uuid(),publication_work_id uuid,message_identity text,state text,message_part integer,operation text,edited_from_message_id text,telegram_message_id text,telegram_chat_id text,first_delivered_message_id text,first_delivered_chat_id text,first_delivered_at timestamptz,created_at timestamptz default now());
 create function hashibot_private.check_telegram_content_policy(text,text) returns jsonb language sql as $$select '{"allowed":true}'::jsonb$$;
 create function public.verify_release1_telegram_channel(p_actor uuid,p_audience text,p_expected text,p_verified text,p_at timestamptz) returns boolean language plpgsql as $$begin update public.telegram_audience_configuration set enabled=true,chat_id=p_verified,bot_permission_verified_at=p_at where audience=p_audience and chat_id=p_expected;return found;end$$;
 create table cron.job(jobid bigint primary key,jobname text,schedule text,active boolean,command text);
 create function cron.alter_job(p_jobid bigint,schedule text default null,active boolean default null) returns void language sql as $$update cron.job set schedule=coalesce($2,cron.job.schedule),active=coalesce($3,cron.job.active) where jobid=$1$$;
 `);
 for(const name of ['20261216132936_signal_secure_connections.sql','20261216132944_signal_channel_threads.sql','20261216132951_signal_paused_setup.sql',connectionPauseMigration])await db.exec(await readFile('supabase/migrations/'+name,'utf8'));
 return db;
}

test('secure settings require service + confirmed HashiBot admin, enforce revision, pause replacements and preserve Beirut',async()=>{
 const db=await fixture();try{
 const actor=crypto.randomUUID(),beirut=crypto.randomUUID();
 await db.query('insert into auth.users values($1,now(),null,null),($2,now(),null,null)',[actor,beirut]);
 await db.query("insert into hashibot_profiles values($1,'admin')",[actor]);
 await db.query("insert into profiles values($1,'admin','Beirut untouched'),($2,'customer','shared login unchanged')",[actor,beirut]);
 await db.exec("insert into ai_generation_budget_policy values(1,true,null,now());insert into telegram_audience_configuration values('VIP_CRYPTO','-100123',true,now(),now());insert into phase_o_destinations(platform,enabled,permission_verified_at,configuration_state) values('TELEGRAM',true,now(),'READY')");
 const before=(await db.query('select jsonb_agg(p order by id) as records from profiles p')).rows[0].records;
 const save=(service,revision,values,who=actor)=>db.query('select save_hashibot_signal_connection($1,$2,$3,$4) as result',[who,service,revision,JSON.stringify(values)]);
 await assert.rejects(save('OPENAI',0,{OPENAI_API_KEY:'sk-synthetic_test_key_at_least_twenty'},beirut),/CONFIRMED_HASHIBOT_ADMIN/);
 await db.query("update auth.users set email_confirmed_at=null where id=$1",[actor]);
 await assert.rejects(save('OPENAI',0,{OPENAI_API_KEY:'sk-synthetic_test_key_at_least_twenty'}),/CONFIRMED_HASHIBOT_ADMIN/);
 await db.query('update auth.users set email_confirmed_at=now() where id=$1',[actor]);
 assert.equal((await save('OPENAI',0,{OPENAI_API_KEY:'sk-synthetic_test_key_at_least_twenty'})).rows[0].result.revision,1);
 assert.equal((await db.query('select enabled from ai_generation_budget_policy')).rows[0].enabled,false);
 await assert.rejects(save('OPENAI',0,{OPENAI_API_KEY:'sk-synthetic_new_key_at_least_twenty'}),/CHANGED_RELOAD/);
 await assert.rejects(save('OPENAI',1,{SUPABASE_SERVICE_ROLE_KEY:'not permitted'}),/FIELDS_INVALID/);
 assert.equal((await save('OPENAI',1,{OPENAI_API_KEY:''})).rows[0].result.state,'UNCHANGED');
 await save('TELEGRAM',0,{TELEGRAM_BOT_TOKEN:'123456789:synthetic_bot_token_at_least_twenty'});
 const raw=(await db.query('select load_hashibot_signal_connections() as result')).rows[0].result;
 assert.equal(raw.TELEGRAM.values.TELEGRAM_WEBHOOK_SECRET.length,64);assert.equal(raw.TELEGRAM.values.TELEGRAM_WORKER_SECRET.length,64);
 assert.match(raw.TELEGRAM.values.TELEGRAM_WEBHOOK_SECRET,/^[A-Za-z0-9_-]{64}$/);
 assert.match(raw.TELEGRAM.values.TELEGRAM_WORKER_SECRET,/^[A-Za-z0-9_-]{64}$/);
 assert.equal(raw.TELEGRAM.verified_revision,null);assert.equal(raw.TELEGRAM.verified_at,null);
 assert.equal((await db.query('select enabled from telegram_audience_configuration')).rows[0].enabled,false);
 assert.deepEqual((await db.query('select enabled,permission_verified_at,configuration_state from phase_o_destinations')).rows[0],{enabled:false,permission_verified_at:null,configuration_state:'UNCONFIGURED'});
 const verify=(revision)=>db.query("select record_hashibot_signal_verification($1,'TELEGRAM',$2,true,'{\"bot_id\":\"123456789\",\"bot_username\":\"test_bot\"}',null) as result",[actor,revision]);
 await verify(1);
 await assert.rejects(verify(0),/CHANGED_RELOAD/);
 await db.query("select verify_hashibot_signal_room($1,'VIP_CRYPTO','-100123','-100123',now(),1)",[actor]);
 const room=(await db.query('select enabled,bot_permission_verified_at from telegram_audience_configuration')).rows[0];
 assert.equal(room.enabled,false);assert(room.bot_permission_verified_at);
 await save('TELEGRAM',1,{TELEGRAM_BOT_TOKEN:'987654321:replacement_bot_token_at_least_twenty'});
 await assert.rejects(db.query("select verify_hashibot_signal_room($1,'VIP_CRYPTO','-100123','-100123',now(),1)",[actor]),/CHANGED_RELOAD/);
 assert.deepEqual((await db.query('select jsonb_agg(p order by id) as records from profiles p')).rows[0].records,before);
 for(const role of ['anon','authenticated']){
  const grants=(await db.query("select has_function_privilege($1,'public.load_hashibot_signal_connections()','execute') as read,has_function_privilege($1,'public.save_hashibot_signal_connection(uuid,text,integer,jsonb)','execute') as write,has_table_privilege($1,'hashibot_private.signal_service_connections','select') as direct",[role])).rows[0];
  assert.deepEqual(grants,{read:false,write:false,direct:false});
 }
 await db.exec("set request.jwt.claim.role='authenticated'");
 await assert.rejects(db.query('select load_hashibot_signal_connections()'),/SERVICE_ROLE_REQUIRED/);
 }finally{await db.close()}
});

test('saved SQL scopes the bot-wide pause to changed rooms, including legacy audiences',async t=>{
 const db=await fixture();try{
 const definition=(await db.query("select pg_get_functiondef('public.save_hashibot_signal_connection(uuid,text,integer,jsonb)'::regprocedure) as definition")).rows[0].definition;
 const roomUpdates=definition.match(/update public\.telegram_audience_configuration\b[^;]+;/gi)??[];
 assert.equal(roomUpdates.length,1);
 assert.match(roomUpdates[0],/set enabled=false,bot_permission_verified_at=null,updated_at=now\(\)\s+where enabled is true or bot_permission_verified_at is not null;/i);
 assert.doesNotMatch(roomUpdates[0],/audience\s+in\s*\(|where\s+true/i);
 const extensions=(await db.query("select name from pg_available_extensions where name in ('safeupdate','pg_safeupdate')")).rows;
 t.diagnostic(extensions.length?'Safe-update extension not loaded in this fixture; guard checked with pg_get_functiondef and real SQL effects.':'pg_safeupdate unavailable in PGlite; guard checked with pg_get_functiondef and real SQL effects.');
 const actor=crypto.randomUUID();
 await db.query('insert into auth.users values($1,now(),null,null)',[actor]);
 await db.query("insert into hashibot_profiles values($1,'admin')",[actor]);
 const audiences=['FREE','VIP_CRYPTO','VIP_FOREX_GOLD','ADMIN','VIP','EXECUTION','OWNER'];
 for(const [index,audience] of audiences.entries())await db.query("insert into telegram_audience_configuration values($1,$2,$3,$4,'2026-12-01T00:00:00Z')",[audience,`-100${100+index}`,!['VIP','OWNER'].includes(audience),audience==='FREE'||audience==='VIP'?null:'2026-12-01T00:00:00Z']);
 await db.exec("insert into ai_generation_budget_policy values(1,true,null,now());insert into phase_o_destinations(platform,enabled,permission_verified_at,configuration_state) values('TELEGRAM',true,now(),'READY'),('MANUAL_EXPORT',true,now(),'READY');insert into cron.job values(1,'hashibot_reporting_1m','* * * * *',false,'fixture_reporting')");
 const before=(await db.query('select * from telegram_audience_configuration order by audience')).rows;
 const otherDestination=(await db.query("select * from phase_o_destinations where platform='MANUAL_EXPORT'")).rows;
 const save=(revision,token)=>db.query("select save_hashibot_signal_connection($1,'TELEGRAM',$2,$3) as result",[actor,revision,JSON.stringify({TELEGRAM_BOT_TOKEN:token})]);
 assert.deepEqual((await save(0,'123456789:synthetic_bot_token_at_least_twenty')).rows[0].result,{state:'SAVED',service:'TELEGRAM',revision:1});
 const after=(await db.query('select * from telegram_audience_configuration order by audience')).rows;
 assert.equal(after.length,7);
 for(const room of after){
  const previous=before.find(item=>item.audience===room.audience);
  assert.equal(room.enabled,false,room.audience);assert.equal(room.bot_permission_verified_at,null,room.audience);
  assert.equal(room.chat_id,previous.chat_id);
  if(room.audience==='VIP')assert.deepEqual(room,previous,'already-paused/unverified room must not be rewritten');
  else assert(Date.parse(room.updated_at)>Date.parse(previous.updated_at),room.audience);
 }
 assert.deepEqual((await db.query("select enabled,permission_verified_at,configuration_state from phase_o_destinations where platform='TELEGRAM'")).rows,[{enabled:false,permission_verified_at:null,configuration_state:'UNCONFIGURED'}]);
 assert.deepEqual((await db.query("select * from phase_o_destinations where platform='MANUAL_EXPORT'")).rows,otherDestination);
 await db.query("select record_hashibot_signal_verification($1,'TELEGRAM',1,true,'{\"bot_id\":\"123456789\"}',null)",[actor]);
 await db.exec("update telegram_audience_configuration set enabled=true,bot_permission_verified_at=now() where audience='EXECUTION';update telegram_audience_configuration set bot_permission_verified_at=now() where audience='OWNER'");
 assert.equal((await save(1,'987654321:replacement_bot_token_at_least_twenty')).rows[0].result.revision,2);
 assert.deepEqual((await db.query("select audience,enabled,bot_permission_verified_at from telegram_audience_configuration where audience in('EXECUTION','OWNER') order by audience")).rows,[{audience:'EXECUTION',enabled:false,bot_permission_verified_at:null},{audience:'OWNER',enabled:false,bot_permission_verified_at:null}]);
 assert.deepEqual((await db.query("select revision,verified_revision,verified_at,identity,last_error from hashibot_private.signal_service_connections where service='TELEGRAM'")).rows[0],{revision:2,verified_revision:null,verified_at:null,identity:{},last_error:null});
 assert.equal((await db.query('select enabled from ai_generation_budget_policy where id=1')).rows[0].enabled,true);
 assert.equal((await db.query('select active from cron.job where jobid=1')).rows[0].active,false);
 }finally{await db.close()}
});

test('failed room pause rolls back first-save and replacement Vault writes, revision, proof and audit',async()=>{
 const db=await fixture();try{
 const actor=crypto.randomUUID();
 await db.query('insert into auth.users values($1,now(),null,null)',[actor]);
 await db.query("insert into hashibot_profiles values($1,'admin')",[actor]);
 await db.exec("insert into telegram_audience_configuration values('VIP_CRYPTO','-100123',true,now(),now()),('OWNER','-100456',true,now(),now());insert into phase_o_destinations(platform,enabled,permission_verified_at,configuration_state) values('TELEGRAM',true,now(),'READY')");
 await db.exec(`create function public.reject_fixture_room_reset() returns trigger language plpgsql as $$begin if old.audience='OWNER' then raise exception 'FIXTURE_ROOM_RESET_FAILED';end if;return new;end$$;
  create trigger reject_fixture_room_reset before update on public.telegram_audience_configuration for each row execute function public.reject_fixture_room_reset();`);
 // Compare fixture Vault digests, never return a stored credential in failure diagnostics.
 const snapshot=async()=>(await db.query(`select jsonb_build_object(
  'connections',(select jsonb_agg(c order by service) from hashibot_private.signal_service_connections c),
  'vault',(select jsonb_agg(jsonb_build_object('id',id,'name',name,'digest',md5(secret)) order by id) from vault.secrets),
  'rooms',(select jsonb_agg(r order by audience) from telegram_audience_configuration r),
  'destinations',(select jsonb_agg(d order by id) from phase_o_destinations d),
  'audit',(select jsonb_agg(a order by id) from telegram_hub_audit a)) as snapshot`)).rows[0].snapshot;
 const save=(revision,token)=>db.query("select save_hashibot_signal_connection($1,'TELEGRAM',$2,$3)",[actor,revision,JSON.stringify({TELEGRAM_BOT_TOKEN:token})]);
 const beforeFirstSave=await snapshot();
 await assert.rejects(save(0,'123456789:synthetic_bot_token_at_least_twenty'),/FIXTURE_ROOM_RESET_FAILED/);
 assert.deepEqual(await snapshot(),beforeFirstSave);
 await db.exec('drop trigger reject_fixture_room_reset on public.telegram_audience_configuration');
 await save(0,'123456789:synthetic_bot_token_at_least_twenty');
 await db.query("select record_hashibot_signal_verification($1,'TELEGRAM',1,true,'{\"bot_id\":\"123456789\"}',null)",[actor]);
 await db.exec("update telegram_audience_configuration set enabled=true,bot_permission_verified_at=now() where audience in('VIP_CRYPTO','OWNER');update phase_o_destinations set enabled=true,permission_verified_at=now(),configuration_state='READY' where platform='TELEGRAM';create trigger reject_fixture_room_reset before update on public.telegram_audience_configuration for each row execute function public.reject_fixture_room_reset()");
 const beforeReplacement=await snapshot();
 await assert.rejects(save(1,'987654321:replacement_bot_token_at_least_twenty'),/FIXTURE_ROOM_RESET_FAILED/);
 assert.deepEqual(await snapshot(),beforeReplacement);
 }finally{await db.close()}
});

async function event(db,type,payload,key=crypto.randomUUID(),version=1){
 return (await db.query('insert into canonical_lifecycle_events(event_key,event_type,event_version,occurred_at,payload) values($1,$2,$3,now(),$4) returning id',[key,type,version,JSON.stringify(payload)])).rows[0].id;
}
async function work(db,id,{type='AI_OPPORTUNITY',version=1,status='sent',chat='-100123',message='42',identity=crypto.randomUUID(),operation='SEND',edited=null}={}){
 const wid=(await db.query("insert into signal_publication_work(entity_type,entity_id,event_type,event_version,destination,status,lease_expires_at) values('lifecycle_event',$1,$2,$3,'vip_crypto',$4,now()+interval '1 hour') returning id",[id,type,version,status])).rows[0].id;
 await db.query('insert into canonical_telegram_delivery_parts(publication_work_id,message_identity,state,message_part,operation,edited_from_message_id,telegram_message_id,telegram_chat_id,first_delivered_chat_id,first_delivered_message_id) values($1,$2,$3,0,$4,$5,$6,$7,$7,$6)',[wid,identity,status==='sent'?'DELIVERED':'RESERVED',operation,edited,status==='sent'?message:null,status==='sent'?chat:null]);
 return identity;
}

test('actual reply SQL binds plan lineage and room, rejects remapped roots and cross-room edits',async()=>{
 const db=await fixture();try{
 const base={opportunity_id:crypto.randomUUID(),plan_hash:'same_hash'};
 const watch=await event(db,'AI_OPPORTUNITY',{...base,event_type:'WATCH'});await work(db,watch);
 const active=await event(db,'AI_OPPORTUNITY',{...base,event_type:'ACTIVE'});const activeIdentity=await work(db,active,{status:'processing'});
 const reply=async(identity,chat)=>(await db.query("select canonical_telegram_reply_target($1,'vip_crypto',$2) as result",[identity,chat])).rows[0].result;
 assert.deepEqual(await reply(activeIdentity,'-100123'),{required:true,reply_message_id:'42',reply_chat_id:'-100123'});
 assert.deepEqual(await reply(activeIdentity,'-100999'),{required:true,reply_message_id:null,reply_chat_id:null});
 const first=await event(db,'AI_OPPORTUNITY',{opportunity_id:crypto.randomUUID(),plan_hash:'other',event_type:'ACTIVE'});
 assert.equal((await reply(await work(db,first,{status:'processing'}),'-100123')).required,false);
 const orphan=await event(db,'AI_OPPORTUNITY',{opportunity_id:crypto.randomUUID(),plan_hash:'orphan',event_type:'SL'});
 const held=await reply(await work(db,orphan,{status:'processing'}),'-100123');assert.equal(held.required,true);assert.equal(held.reply_message_id,null);
 const editIdentity=await work(db,watch,{status:'processing',version:2,operation:'EDIT',edited:'42'});
 const allowed=async(chat)=>(await db.query("select canonical_telegram_edit_allowed($1,'vip_crypto',$2,'42') as allowed",[editIdentity,chat])).rows[0].allowed;
 assert.equal(await allowed('-100123'),true);assert.equal(await allowed('-100999'),false);
 assert.equal((await db.query("select hashibot_private.check_telegram_content_policy('VIP_CRYPTO','admin_alerts') as result")).rows[0].result.allowed,false);
 assert.equal((await db.query("select hashibot_private.check_telegram_content_policy('ADMIN','admin_alerts') as result")).rows[0].result.allowed,true);
 await db.exec("set request.jwt.claim.role='authenticated'");
 await assert.rejects(reply(activeIdentity,'-100123'),/SERVICE_ROLE_REQUIRED/);
 }finally{await db.close()}
});

test('pilot reuses exactly three paused jobs with hourly discovery and leaves other modes and cron commands untouched',async()=>{
 const db=await fixture();try{
 const actor=crypto.randomUUID();await db.query('insert into auth.users values($1,now(),null,null)',[actor]);await db.query("insert into hashibot_profiles values($1,'admin')",[actor]);
 await db.exec("insert into cron.job values(1,'hashibot_scheduled_market_scanner_5m','*/5 * * * *',false,'existing_scanner_auth'),(2,'hashibot_conditional_watch_1m','* * * * *',false,'existing_watcher_auth'),(3,'hashibot_reporting_1m','* * * * *',false,'existing_reporting_auth'),(4,'hashibot_bybit_monitor_1m','* * * * *',true,'protected_native_monitor'),(5,'beirut_job','* * * * *',true,'preserve_beirut')");
 const before=(await db.query('select jobid,command from cron.job order by jobid')).rows;
 const result=(await db.query('select prepare_hashibot_signal_pilot($1) as result',[actor])).rows[0].result;
 assert.equal(result.state,'PREPARED_PAUSED');assert.equal(result.jobs.length,3);assert(result.jobs.every(job=>job.active===false));
 assert.equal((await db.query('select schedule from cron.job where jobid=1')).rows[0].schedule,'0 * * * *');
 assert.deepEqual((await db.query('select jobid,command from cron.job order by jobid')).rows,before);
 assert.deepEqual((await db.query('select active from cron.job where jobid in(4,5) order by jobid')).rows,[{active:true},{active:true}]);
 await db.exec('update cron.job set active=true where jobid=2');
 await assert.rejects(db.query('select prepare_hashibot_signal_pilot($1)',[actor]),/PAUSE_SELECTED_SIGNAL_JOBS_FIRST/);
 }finally{await db.close()}
});


test('launch schedule preparation separates worker wakes from paid cadence and preserves monitor commands atomically',async()=>{
 const db=await fixture();try{
  const actor=crypto.randomUUID();await db.query('insert into auth.users values($1,now(),null,null)',[actor]);await db.query("insert into hashibot_profiles values($1,'admin')",[actor]);
  await db.exec("create table public.ai_opportunity_program(id integer primary key,version bigint,min_interval_seconds integer,daily_generation_limit integer);insert into ai_opportunity_program values(1,9,1800,48);insert into cron.job values(1,'hashibot_scheduled_market_scanner_5m','0 * * * *',false,'existing_scanner_auth'),(2,'hashibot_conditional_watch_1m','* * * * *',false,'existing_watcher_auth'),(3,'hashibot_reporting_1m','* * * * *',false,'existing_reporting_auth'),(4,'hashibot_bybit_monitor_1m','* * * * *',true,'protected_native_monitor')");
  await db.exec(await readFile('supabase/migrations/20261218124000_signal_launch_schedules.sql','utf8'));
  const before=(await db.query('select jobid,command from cron.job order by jobid')).rows;
  for(const [seconds,limit] of [[1800,48],[900,96],[3600,24]]){
   await db.query('update ai_opportunity_program set min_interval_seconds=$1,daily_generation_limit=$2 where id=1',[seconds,limit]);
   const result=(await db.query('select prepare_hashibot_signal_pilot($1) result',[actor])).rows[0].result;
   assert.equal(result.state,'PREPARED_PAUSED');assert.equal(result.review_interval_seconds,seconds);assert.equal(result.worker_wake_seconds,300);assert.equal(result.jobs.length,3);assert(result.jobs.every(job=>job.active===false));
   assert.equal((await db.query('select schedule from cron.job where jobid=1')).rows[0].schedule,'*/5 * * * *');
  }
  assert.deepEqual((await db.query('select jobid,command from cron.job order by jobid')).rows,before);
  assert.equal((await db.query('select active from cron.job where jobid=4')).rows[0].active,true);
  const snapshot=async()=>(await db.query('select jobid,schedule,active from cron.job order by jobid')).rows;
  const prepare=()=>db.query('select prepare_hashibot_signal_pilot($1)',[actor]);
  for(const [seconds,limit] of [[1200,72],[1800,49],[1800,0]]){
   await db.query('update ai_opportunity_program set min_interval_seconds=$1,daily_generation_limit=$2 where id=1',[seconds,limit]);const saved=await snapshot();
   await assert.rejects(prepare(),/SIGNAL_DISCOVERY_CADENCE_REQUIRED/);assert.deepEqual(await snapshot(),saved);
  }
  await db.exec('update ai_opportunity_program set min_interval_seconds=1800,daily_generation_limit=48 where id=1;update cron.job set active=true where jobid=2');
  const active=await snapshot();await assert.rejects(prepare(),/PAUSE_SELECTED_SIGNAL_JOBS_FIRST/);assert.deepEqual(await snapshot(),active);
  await db.exec("update cron.job set active=false where jobid=2;insert into cron.job values(5,'hashibot_reporting_1m','* * * * *',false,'duplicate_must_not_enable')");
  const duplicate=await snapshot();await assert.rejects(prepare(),/ONE_EXISTING_JOB_PER_SIGNAL_TASK_REQUIRED/);assert.deepEqual(await snapshot(),duplicate);
  await db.exec("set request.jwt.claim.role='authenticated'");await assert.rejects(prepare(),/CONFIRMED_HASHIBOT_ADMIN_REQUIRED/);
 }finally{await db.close()}
});
