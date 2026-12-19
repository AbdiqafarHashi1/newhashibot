import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {dueChannelProgramEditions,type ChannelProgramSettings} from '../../supabase/functions/_shared/signal-channel-program.ts';
const actor='11111111-1111-4111-8111-111111111111';
async function fixture(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create schema hashibot_private;
 create function auth.role() returns text language sql as $$select coalesce(nullif(current_setting('fixture.role',true),''),'service_role')$$;
 create function fixture_now() returns timestamptz language sql as $$select current_setting('fixture.now')::timestamptz$$;
 set fixture.now='2026-12-19T01:00:00.123Z';
 create table profiles(id uuid primary key,role text);insert into profiles values('${actor}','admin');
 create table telegram_audience_configuration(audience text,chat_id text,enabled boolean,bot_permission_verified_at timestamptz);
 insert into telegram_audience_configuration select a,'-100'||row_number() over(),true,fixture_now() from unnest(array['FREE','VIP_CRYPTO','VIP_FOREX_GOLD'])a;
 create table telegram_hub_audit(actor_id uuid,action text,audience text,details jsonb);
 create table signal_editorial_program(id integer primary key,enabled boolean,education_enabled boolean,free_enabled boolean,daily_vip_limit integer,daily_free_limit integer,version bigint,approved_by uuid,approved_at timestamptz,valid_until timestamptz,updated_at timestamptz);
 insert into signal_editorial_program values(1,true,true,true,4,3,2,'${actor}','2026-12-18T00:00Z','2027-01-09T00:00Z',fixture_now());
 create table signal_publication_work(id uuid primary key default gen_random_uuid(),entity_id uuid,event_type text,destination text,status text default 'processing',attempt_count integer default 0,next_attempt_at timestamptz default fixture_now(),lease_token uuid default gen_random_uuid(),lease_expires_at timestamptz default '2031-01-01',created_at timestamptz default fixture_now(),updated_at timestamptz default fixture_now(),last_error text);
 create table canonical_lifecycle_events(id uuid primary key,payload jsonb);
 create table telegram_editorial_slots(work_id uuid primary key,destination text,eligible_at timestamptz,granted_at timestamptz,content_type text,includes_invitation boolean default false);
 create function hashibot_private.telegram_event_content_categories_before_ai_opportunities(text,jsonb) returns text[] language sql as $$select array['briefs']$$;
 create function hashibot_private.telegram_event_content_categories(text,jsonb) returns text[] language sql as $$select array['briefs']$$;
 create function hashibot_private.telegram_work_content_policy(public.signal_publication_work,boolean default false) returns jsonb language sql as $$select '{"allowed":true}'::jsonb$$;
 create function public.opportunity_scout_publication_allowed(jsonb,text) returns jsonb language sql as $$select '{"allowed":false}'::jsonb$$;`);
 await db.exec(readFileSync('supabase/migrations/20261219013000_channel_program.sql','utf8').replaceAll('clock_timestamp()','fixture_now()').replace(/\bnow\(\)/g,'fixture_now()'));
 const rows=async(sql:string,args:any[]=[]) => (await db.query<any>(sql,args)).rows;
 const clock=async(at:string)=>{await db.query("select set_config('fixture.now',$1,false)",[at]);};
 const config=async(expected=2,launch=true)=>JSON.parse(JSON.stringify((await rows('select * from configure_signal_channel_program($1,$2,true,true,true,$3)',[actor,expected,launch]))[0])) as ChannelProgramSettings;
 const seed=async(editorial:any,destination='vip_crypto')=>{
  const [w]=await rows("insert into signal_publication_work(entity_id,event_type,destination) values(gen_random_uuid(),'EDITORIAL',$1) returning *",[destination]);
  await rows('insert into canonical_lifecycle_events values($1,$2)',[w.entity_id,{editorial}]);return w;
 };
 const reserve=async(w:any)=>(await rows('select reserve_editorial_channel_slot($1,$2) r',[w.id,w.lease_token]))[0].r;
 return {db,rows,clock,config,seed,reserve};
}
test('new invitations require explicit admin program activation and current approval at final send',async()=>{
 const f=await fixture();try{
  await assert.rejects(f.rows('select configure_signal_channel_program($1,2,true,true,true,true)',['22222222-2222-4222-8222-222222222222']),/ADMIN_REQUIRED/);
  await f.db.exec("set fixture.role='authenticated'");await assert.rejects(f.config(),/ADMIN_REQUIRED/);await f.db.exec("set fixture.role='service_role'");
  const p=await f.config();assert.equal(p.version,3);assert.equal(p.channel_program_launch_at,'2026-12-19T01:00:00.123Z');
  await assert.rejects(f.config(),/SIGNAL_PROGRAM_CHANGED_RELOAD_REQUIRED/);
  const [free,vip]=dueChannelProgramEditions(p,new Date('2026-12-19T01:00:01Z'),true);
  await f.clock('2026-12-19T01:00:01Z');
  for(const [e,dest] of [[free,'free'],[vip,'vip_crypto'],[vip,'vip_forex_gold']] as const){const w=await f.seed(e,dest);assert.equal((await f.reserve(w)).allowed,true);assert.equal((await f.reserve(w)).allowed,true);}
  assert.equal((await f.rows('select count(*)::int n from telegram_editorial_slots where granted_at is not null'))[0].n,3);
  const w=await f.seed({...vip,channel_program:undefined,content_id:'arbitrary',dedupe_key:'arbitrary',content_type:'VIP_INVITATION'});
  assert.equal((await f.reserve(w)).reason,'VIP_SALES_CONTENT_BLOCKED');
  const bound=await f.seed(vip);await f.rows('update signal_editorial_program set execution_invitations_enabled=false');
  assert.equal((await f.reserve(bound)).reason,'CHANNEL_PROGRAM_SCOPE_INVALID');
  assert.equal((await f.rows('select hashibot_private.telegram_work_content_policy(w,true) r from signal_publication_work w where id=$1',[bound.id]))[0].r.reason,'CHANNEL_PROGRAM_SCOPE_INVALID');
 }finally{await f.db.close();}
});
test('one invitation daily and three per rolling week apply atomically without blocking normal lessons',async()=>{
 const f=await fixture();try{
  const p=await f.config();await f.clock('2026-12-19T01:00:01Z');
  const launch=await f.seed(dueChannelProgramEditions(p,new Date('2026-12-19T01:00:01Z'),true)[1]);assert.equal((await f.reserve(launch)).allowed,true);
  await f.clock('2026-12-19T13:04:00Z');const later=await f.seed(dueChannelProgramEditions(p,new Date('2026-12-19T13:04:00Z'))[1]);
  assert.equal((await f.reserve(later)).reason,'FREE_INVITATION_ALLOWANCE_REACHED');
  await f.rows("insert into telegram_editorial_slots(work_id,destination,eligible_at,granted_at,includes_invitation) values(gen_random_uuid(),'vip_crypto','2026-12-18T13:00Z','2026-12-18T13:00Z',true),(gen_random_uuid(),'vip_crypto','2026-12-17T13:00Z','2026-12-17T13:00Z',true)");
  await f.clock('2026-12-22T13:04:00Z');const next=await f.seed(dueChannelProgramEditions(p,new Date('2026-12-22T13:04:00Z'))[1]);assert.equal((await f.reserve(next)).reason,'INVITATION_WEEKLY_ALLOWANCE_REACHED');
  const education=await f.seed({content_id:'plain',content_type:'EDUCATION',generated_at:'2026-12-22T13:00Z',expires_at:'2026-12-22T14:30Z',includes_invitation:false});
  const receipt=await f.reserve(education);assert.ok(receipt.next_attempt_at);assert.equal(receipt.terminal,undefined);
  await f.rows("insert into telegram_editorial_slots(work_id,destination,eligible_at,granted_at,includes_invitation) select gen_random_uuid(),'free',t,t,true from unnest(array['2026-12-17T13:00Z','2026-12-18T13:00Z','2026-12-19T13:00Z']::timestamptz[])t");
  const legacyFree=await f.seed({content_id:'legacy-free-education',content_type:'EDUCATION',generated_at:'2026-12-22T13:00Z',expires_at:'2026-12-22T14:30Z',includes_invitation:true},'free');
  assert.equal((await f.reserve(legacyFree)).reason,'INVITATION_WEEKLY_ALLOWANCE_REACHED');
 }finally{await f.db.close();}
});
test('only exact closing editions can cross quiet hours or bypass optional spacing',async()=>{
 const f=await fixture();try{
  const p=await f.config();await f.clock('2026-12-25T22:04:00Z');
  const close=dueChannelProgramEditions(p,new Date('2026-12-25T22:04:00Z'))[0];assert.equal(close.channel_program?.kind,'FOREX_CLOSE');
  await f.rows("insert into telegram_editorial_slots(work_id,destination,eligible_at,granted_at,includes_invitation) values(gen_random_uuid(),'vip_forex_gold','2026-12-25T22:03Z','2026-12-25T22:03Z',false)");
  assert.equal((await f.reserve(await f.seed(close,'vip_forex_gold'))).allowed,true);
  assert.equal((await f.reserve(await f.seed(close,'vip_crypto'))).reason,'CHANNEL_PROGRAM_SCOPE_INVALID');
  const altered=structuredClone(close);altered.generated_at='2026-12-25T22:00:00Z';altered.expires_at='2026-12-25T22:30:00Z';
  assert.equal((await f.reserve(await f.seed(altered,'vip_forex_gold'))).reason,'CHANNEL_PROGRAM_SCHEDULE_INVALID');
  await f.clock('2026-12-25T22:30:00Z');assert.equal((await f.reserve(await f.seed(close,'vip_forex_gold'))).reason,'CHANNEL_PROGRAM_EDITION_EXPIRED');
 }finally{await f.db.close();}
});
