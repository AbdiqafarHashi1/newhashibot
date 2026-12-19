import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {forexWeekendPublication,invitationPublication} from '../../supabase/functions/_shared/signal-channel-program.ts';
import {INVITATION_SOURCE} from '../../supabase/functions/_shared/invitation-schedule.ts';

async function setup(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create schema hashibot_private;
  create function auth.role() returns text language sql as $$select coalesce(nullif(current_setting('fixture.role',true),''),'service_role')$$;
  create function fixture_now() returns timestamptz language sql as $$select current_setting('fixture.at')::timestamptz$$;
  set fixture.at='2026-12-19T13:04:00Z';
  create table signal_editorial_program(id int primary key,enabled boolean,approved_at timestamptz,valid_until timestamptz,education_enabled boolean,free_enabled boolean,version int,daily_vip_limit int,daily_free_limit int,approved_by uuid);
  insert into signal_editorial_program values(1,true,'2026-01-01','2028-01-01',true,true,2,4,3,'11111111-1111-4111-8111-111111111111');
  create table signal_publication_work(id uuid primary key default gen_random_uuid(),entity_id uuid,event_type text,destination text,customer_id uuid,status text default 'processing',attempt_count int default 0,next_attempt_at timestamptz default '2028-01-01',lease_token uuid default gen_random_uuid(),lease_expires_at timestamptz default '2028-01-01',updated_at timestamptz default '2026-01-01');
  create table canonical_lifecycle_events(id uuid primary key,event_key text,payload jsonb);
  create table telegram_editorial_slots(work_id uuid primary key,destination text,eligible_at timestamptz,granted_at timestamptz,content_type text,includes_invitation boolean default false);
  create function public.opportunity_scout_publication_allowed(jsonb,text) returns jsonb language sql as $$select '{"allowed":false}'::jsonb$$;
  create function hashibot_private.telegram_event_content_categories_before_ai_opportunities(text,jsonb) returns text[] language sql as $$select array['preserved']$$;
  create function hashibot_private.check_telegram_content_policy(p_audience text,p_category text) returns jsonb language plpgsql as $$begin
   if p_audience not in('FREE','VIP_CRYPTO','VIP_FOREX_GOLD') or p_category not in('promotions','opportunity_watchlist') then raise exception 'WRONG_POLICY_LOOKUP';end if;
   return jsonb_build_object('allowed',coalesce(current_setting('fixture.promotions',true),'true')='true','reason','TELEGRAM_CONTENT_MUTED');end$$;
  create table subscriber_lifecycle_media(id int primary key,template_version text default 'lifecycle-png/v2' constraint subscriber_lifecycle_media_template_version_check check(template_version in('lifecycle-png/v1','lifecycle-png/v2')),state text,last_error text,lease_token uuid,lease_expires_at timestamptz,updated_at timestamptz);
  create table telegram_audience_configuration(audience text,enabled boolean,chat_id text,bot_permission_verified_at timestamptz);
  insert into telegram_audience_configuration values('VIP_CRYPTO',true,'-10001','2026-01-01'),('VIP_FOREX_GOLD',true,'-10002','2026-01-01');`);
 const scoutMigration=readFileSync('supabase/migrations/20261213040807_scout_editorial_capacity_preflight.sql','utf8');
 await db.exec(scoutMigration.slice(scoutMigration.indexOf('create function hashibot_private.check_opportunity_scout_publication_window'),scoutMigration.indexOf('create function public.check_opportunity_scout_publication_window')).replaceAll('clock_timestamp()','fixture_now()'));
 for(const path of ['20261219004817_telegram_program_invitations.sql','20261219021751_four_hour_channel_invitations.sql'])
  await db.exec(readFileSync('supabase/migrations/'+path,'utf8').replaceAll('clock_timestamp()','fixture_now()').replaceAll('random()','0.0'));
 const rows=async(sql:string,args:any[]=[]) => (await db.query<any>(sql,args)).rows;
 const at=async(value:string)=>{await rows("select set_config('fixture.at',$1,false)",[value]);return new Date(value);};
 const make=async(editorial:any,destination='vip_crypto')=>{
  const [w]=await rows("insert into signal_publication_work(entity_id,event_type,destination) values(gen_random_uuid(),'EDITORIAL',$1) returning *",[destination]);
  await rows('insert into canonical_lifecycle_events values($1,$2,$3::jsonb)',[w.entity_id,editorial.content_id,JSON.stringify({editorial})]);return w;
 };
 const reserve=async(w:any)=>(await rows('select reserve_editorial_channel_slot($1,$2) r',[w.id,w.lease_token]))[0].r;
 const sent=async(w:any)=>{await rows("update signal_publication_work set status='sent',updated_at=fixture_now() where id=$1",[w.id]);};
 const ordinary=(time:Date,id='ordinary:brief',audience='vip')=>({...invitationPublication(audience==='vip'?'vip':'free',time,2),content_id:id,dedupe_key:id,
  content_type:'MORNING_BRIEF',includes_invitation:false,source_ids:['ordinary-source'],source_type:'CANONICAL_RUNTIME',requires_approval:false,
  generated_at:time.toISOString(),expires_at:new Date(+time+12*3600000).toISOString()});
 return {db,rows,at,make,reserve,sent,ordinary};
}

test('all three rooms receive six grants per Nairobi day, including overnight and weekends, without legacy daily or weekly caps',async()=>{
 const {db,rows,at,make,reserve,sent}=await setup();try{
  for(const destination of ['free','vip_crypto','vip_forex_gold'])for(let i=0;i<4;i++)
   await rows("insert into telegram_editorial_slots values(gen_random_uuid(),$1,'2026-12-19T00:00Z','2026-12-19T00:00Z','VIP_INVITATION',true)",[destination]);
  for(let day=19;day<=20;day++)for(const hour of [0,4,8,12,16,20]){
   const now=await at(new Date(Date.UTC(2026,11,day,hour-3,0,2)).toISOString());
   for(const destination of ['free','vip_crypto','vip_forex_gold']){
    const w=await make(invitationPublication(destination==='free'?'free':'vip',now,2),destination);
    assert.equal((await reserve(w)).allowed,true,`${day} ${hour} ${destination}`);await sent(w);
   }
  }
  const counts=await rows("select destination,(granted_at at time zone 'Africa/Nairobi')::date::text as nairobi_day,count(*)::int n from hashibot_private.four_hour_invitation_slots group by 1,2 order by 1,2");
  assert.equal(counts.length,6);assert(counts.every(row=>row.n===6));
  assert.equal((await rows('select count(*)::int n from telegram_editorial_slots'))[0].n,12,'campaign uses no normal editorial allowance');
  assert.equal((await rows("select count(*)::int n from (select granted_at-lag(granted_at) over(partition by destination order by granted_at) gap from hashibot_private.four_hour_invitation_slots) gaps where gap<interval '4 hours'"))[0].n,0);
 }finally{await db.close();}
});

test('source proof, audience, exact slot, dedupe and current approval are required before any campaign reservation',async()=>{
 const {db,rows,at,make,reserve}=await setup();try{
  const now=new Date('2026-12-19T13:04:00Z'),p=invitationPublication('vip',now,2);
  for(const patch of [
   {source_ids:[INVITATION_SOURCE,'signal-program:1']},{source_ids:[INVITATION_SOURCE,'signal-program:2','extra']},
   {source_type:'CANONICAL_RUNTIME'},{author_type:'SYSTEM'},{requires_approval:false},{approval_state:'PENDING'},
   {compliance_state:'REJECTED'},{includes_invitation:false},{audience:'free'},{content_type:'VIP_INVITATION'},
   {market_scope:['crypto']},{generated_at:'2026-12-19T13:01:00.000Z'},{expires_at:'2026-12-19T21:00:00.000Z'},
   {dedupe_key:p.content_id+':duplicate'},
  ])assert.equal((await reserve(await make({...p,...patch}))).reason,'FOUR_HOUR_INVITATION_INVALID_OR_EXPIRED',JSON.stringify(patch));
  for(const other of ['2026-12-19T09:04:00Z','2026-12-19T17:04:00Z'])
   assert.equal((await reserve(await make(invitationPublication('vip',new Date(other),2)))).reason,'FOUR_HOUR_INVITATION_INVALID_OR_EXPIRED');
  assert.equal((await reserve(await make(p,'free'))).reason,'FOUR_HOUR_INVITATION_INVALID_OR_EXPIRED');
  assert.equal((await reserve(await make(p,'vip'))).reason,'FOUR_HOUR_INVITATION_SCOPE_INVALID');
  const customer=await make(p);await rows('update signal_publication_work set customer_id=gen_random_uuid() where id=$1',[customer.id]);
  assert.equal((await reserve(customer)).reason,'FOUR_HOUR_INVITATION_SCOPE_INVALID');
  const detached=await make(p);await rows("update canonical_lifecycle_events set event_key='not-the-edition' where id=$1",[detached.entity_id]);
  assert.equal((await reserve(detached)).reason,'FOUR_HOUR_INVITATION_INVALID_OR_EXPIRED');
  const w=await make(p);assert.equal((await reserve(w)).allowed,true);assert.equal((await reserve(w)).allowed,true);
  assert.equal((await reserve(await make(p))).reason,'FOUR_HOUR_INVITATION_ALREADY_RESERVED');
  assert.equal((await rows('select count(*)::int n from hashibot_private.four_hour_invitation_slots'))[0].n,1);
  await at('2026-12-19T17:00:00Z');assert.equal((await reserve(w)).reason,'FOUR_HOUR_INVITATION_INVALID_OR_EXPIRED','even granted old editions cannot catch up');
 }finally{await db.close();}
});

test('a seconds-late previous grant defers to exactly four hours instead of dropping the next edition',async()=>{
 const {db,rows,at,make,reserve,sent}=await setup();try{
  let now=await at('2026-12-18T21:04:02.019521Z');
  const first=await make(invitationPublication('vip',now,2));assert.equal((await reserve(first)).allowed,true);await sent(first);
  now=await at('2026-12-19T01:04:02.019520Z');
  const second=await make(invitationPublication('vip',now,2)),held=await reserve(second);
  assert.equal(held.allowed,false);assert.equal(held.terminal,undefined);assert.equal(held.reason,'FOUR_HOUR_INVITATION_DEFERRED');
  assert.equal((await rows("select $1::timestamptz='2026-12-19T01:04:02.019521Z'::timestamptz exact",[held.next_attempt_at]))[0].exact,true);
  assert.deepEqual(await reserve(second),held);
  assert.equal((await reserve(await make(invitationPublication('vip',now,2)))).reason,'FOUR_HOUR_INVITATION_ALREADY_RESERVED');
  await at('2026-12-19T01:04:02.019521Z');assert.equal((await reserve(second)).allowed,true);assert.equal((await reserve(second)).allowed,true);
  assert.equal((await rows('select count(*)::int n from hashibot_private.four_hour_invitation_slots where granted_at is not null'))[0].n,2);
  await at('2026-12-19T05:00:00Z');assert.equal((await reserve(second)).reason,'FOUR_HOUR_INVITATION_INVALID_OR_EXPIRED');
 }finally{await db.close();}
});

test('five-minute signal updates still permit invitations between updates while imminent trades have two-minute priority',async()=>{
 const {db,rows,at,make,reserve,sent}=await setup();try{
  let now=await at('2026-12-19T13:00:00Z');
  const invitation=await make(invitationPublication('vip',now,2));
  const [trade]=await rows("insert into signal_publication_work(entity_id,event_type,destination,status,next_attempt_at) values(gen_random_uuid(),'AI_OPPORTUNITY','vip_crypto','pending',fixture_now()) returning *");
  const pending=await reserve(invitation);assert.equal(pending.allowed,false);assert.equal(Date.parse(pending.next_attempt_at),+now+2*60000);
  await sent(trade);
  await rows("insert into signal_publication_work(entity_id,event_type,destination,status,next_attempt_at) values(gen_random_uuid(),'AI_OPPORTUNITY','vip_crypto','pending',fixture_now()+interval '5 minutes')");
  await at('2026-12-19T13:01:59Z');assert.equal((await reserve(invitation)).allowed,false);
  await at('2026-12-19T13:02:00Z');assert.equal((await reserve(invitation)).allowed,true,'next five-minute trade is not imminent and the prior trade buffer has ended');await sent(invitation);
  for(const minute of [5,10,15]){
   await at(`2026-12-19T13:${String(minute).padStart(2,'0')}:00Z`);
   await rows("update signal_publication_work set status='sent',updated_at=fixture_now() where event_type='AI_OPPORTUNITY' and status='pending'");
   await rows("insert into signal_publication_work(entity_id,event_type,destination,status,next_attempt_at) values(gen_random_uuid(),'AI_OPPORTUNITY','vip_crypto','pending',fixture_now()+interval '5 minutes')");
  }
  assert.equal((await rows('select count(*)::int n from hashibot_private.four_hour_invitation_slots where granted_at is not null'))[0].n,1);
  now=await at('2026-12-19T17:00:00Z');
  await rows("update signal_publication_work set status='suppressed' where event_type='AI_OPPORTUNITY' and status='pending'");
  const next=await make(invitationPublication('vip',now,2));
  const wait=await reserve(next);assert.equal(wait.reason,'FOUR_HOUR_INVITATION_DEFERRED');assert.equal(Date.parse(wait.next_attempt_at),Date.parse('2026-12-19T17:02:00Z'));
  await at('2026-12-19T17:02:00Z');assert.equal((await reserve(next)).allowed,true);
 }finally{await db.close();}
});

test('late trade priority expires an invitation without catching up or bursting in the next slot',async()=>{
 const {db,rows,at,make,reserve}=await setup();try{
  let now=await at('2026-12-19T16:59:00Z');
  const old=await make(invitationPublication('vip',now,2));
  await rows("insert into signal_publication_work(entity_id,event_type,destination,status,updated_at) values(gen_random_uuid(),'AI_OPPORTUNITY','vip_crypto','sent',fixture_now())");
  assert.deepEqual(await reserve(old),{allowed:false,terminal:true,reason:'FOUR_HOUR_INVITATION_EXPIRES_BEFORE_SLOT'});
  assert.equal((await rows('select count(*)::int n from hashibot_private.four_hour_invitation_slots'))[0].n,0);
  now=await at('2026-12-19T17:00:00Z');assert.equal((await reserve(old)).reason,'FOUR_HOUR_INVITATION_INVALID_OR_EXPIRED');
  const current=await make(invitationPublication('vip',now,2)),hold=await reserve(current);
  assert.equal(hold.allowed,false);assert.equal(Date.parse(hold.next_attempt_at),Date.parse('2026-12-19T17:01:00Z'));
  await at('2026-12-19T17:01:00Z');assert.equal((await reserve(current)).allowed,true);
  assert.equal((await rows('select count(*)::int n from hashibot_private.four_hour_invitation_slots where granted_at is not null'))[0].n,1);
 }finally{await db.close();}
});

test('the new campaign retains current approvals, room controls, service authority and active leases',async()=>{
 const {db,rows,make,reserve}=await setup();try{
  const now=new Date('2026-12-19T13:04:00Z'),vip=await make(invitationPublication('vip',now,2)),free=await make(invitationPublication('free',now,2),'free');
  for(const set of ["enabled=false","approved_by=null","approved_at=null","approved_at='2027-01-01'","valid_until=null","valid_until='2026-12-19T13:04:00Z'"]){
   await rows('update signal_editorial_program set '+set);assert.equal((await reserve(vip)).reason,'SIGNAL_PROGRAM_PAUSED_OR_EXPIRED');
   await rows("update signal_editorial_program set enabled=true,approved_by='11111111-1111-4111-8111-111111111111',approved_at='2026-01-01',valid_until='2028-01-01'");
  }
  await rows('update signal_editorial_program set free_enabled=false');assert.equal((await reserve(free)).reason,'FREE_EDITORIAL_PAUSED');
  await rows('update signal_editorial_program set version=3');assert.equal((await reserve(vip)).reason,'FOUR_HOUR_INVITATION_INVALID_OR_EXPIRED');
  await rows('update signal_editorial_program set version=2');
  await db.exec("set fixture.promotions='false'");assert.equal((await reserve(vip)).reason,'TELEGRAM_CONTENT_MUTED');
  await db.exec("set fixture.promotions='true';set fixture.role='authenticated'");await assert.rejects(reserve(vip),/SERVICE_ROLE_REQUIRED/);
  await db.exec("set fixture.role='service_role'");await assert.rejects(reserve({...vip,lease_token:crypto.randomUUID()}),/ACTIVE_EDITORIAL_LEASE_REQUIRED/);
  await rows('update signal_publication_work set lease_expires_at=fixture_now() where id=$1',[vip.id]);await assert.rejects(reserve(vip),/ACTIVE_EDITORIAL_LEASE_REQUIRED/);
  for(const role of ['anon','authenticated','service_role']){
   const [rights]=await rows("select has_table_privilege($1,'hashibot_private.four_hour_invitation_slots','INSERT') direct_write,has_function_privilege($1,'hashibot_private.reserve_editorial_channel_slot_before_four_hour(uuid,uuid)','EXECUTE') old_gate",[role]);
   assert.equal(rights.direct_write,false);assert.equal(rights.old_gate,false);
  }
  assert.equal((await rows('select count(*)::int n from hashibot_private.four_hour_invitation_slots'))[0].n,0);
 }finally{await db.close();}
});

test('ordinary editorial keeps its quiet hours, daily and weekly limits and thirty-minute trade priority',async()=>{
 const {db,rows,at,make,reserve,ordinary}=await setup();try{
  let now=await at('2026-12-19T21:04:00Z');
  assert.equal((await reserve(await make(ordinary(now)))).reason,'EDITORIAL_QUIET_HOURS');
  now=await at('2026-12-19T13:04:00Z');
  await rows("insert into signal_publication_work(entity_id,event_type,destination,status,updated_at) values(gen_random_uuid(),'AI_OPPORTUNITY','vip_crypto','sent',fixture_now())");
  const normal=await reserve(await make(ordinary(now)));assert.equal(Date.parse(normal.next_attempt_at),+now+30*60000);
  await rows('delete from telegram_editorial_slots');
  const promo={...ordinary(now,'ordinary:promotion','free'),content_type:'VIP_INVITATION',includes_invitation:true};
  await rows("insert into telegram_editorial_slots values(gen_random_uuid(),'free',fixture_now()-interval '1 hour',fixture_now()-interval '1 hour','VIP_INVITATION',true)");
  assert.equal((await reserve(await make(promo,'free'))).reason,'INVITATION_DAILY_ALLOWANCE_REACHED');
  await rows('delete from telegram_editorial_slots');
  for(const days of [2,4,6])await rows("insert into telegram_editorial_slots values(gen_random_uuid(),'free',fixture_now()-$1::int*interval '1 day',fixture_now()-$1::int*interval '1 day','VIP_INVITATION',true)",[days]);
  assert.equal((await reserve(await make(promo,'free'))).reason,'INVITATION_WEEKLY_ALLOWANCE_REACHED');
  await rows('delete from telegram_editorial_slots');
  for(let i=0;i<3;i++)await rows("insert into telegram_editorial_slots values(gen_random_uuid(),'free',fixture_now(),fixture_now(),'MORNING_BRIEF',false)");
  assert.equal((await reserve(await make(ordinary(now,'ordinary:limit','free'),'free'))).reason,'EDITORIAL_DAILY_ALLOWANCE_REACHED');
 }finally{await db.close();}
});

test('campaign posts do not consume morning or weekend editorial slots and do not alter Friday closure messages',async()=>{
 const {db,rows,at,make,reserve,sent,ordinary}=await setup();try{
  let now=await at('2026-12-18T21:00:02Z');
  const invitation=await make(invitationPublication('vip',now,2),'vip_forex_gold');assert.equal((await reserve(invitation)).allowed,true);await sent(invitation);
  now=await at('2026-12-18T21:59:00Z');
  const close=forexWeekendPublication(now,2)!;
  const closing=await make(close,'vip_forex_gold');assert.equal((await reserve(closing)).allowed,true,'separate campaign does not push Friday close two hours later');
  await rows('delete from telegram_editorial_slots');
  now=await at('2026-12-19T05:00:02Z');
  const morningInvite=await make(invitationPublication('vip',now,2));assert.equal((await reserve(morningInvite)).allowed,true);await sent(morningInvite);
  now=await at('2026-12-19T05:04:00Z');
  const [preflight]=await rows("select hashibot_private.check_opportunity_scout_publication_window(array['vip_crypto'],fixture_now()+interval '15 minutes',1000) r");
  assert.equal(preflight.r.channels[0].allowed,true,'Scout preflight matches the separate campaign allowance');
  const brief=await make(ordinary(now)),held=await reserve(brief);
  assert.equal(Date.parse(held.next_attempt_at),+now+2*60000,'only existing normal jitter applies, not campaign spacing');
  await at(held.next_attempt_at);assert.equal((await reserve(brief)).allowed,true);
  assert.equal((await rows('select count(*)::int n from telegram_editorial_slots'))[0].n,1);
 }finally{await db.close();}
});

test('rollout retires old pending editions and respects already granted legacy campaign spacing',async()=>{
 const {db,rows,at,make,reserve}=await setup();try{
  const now=await at('2026-12-19T17:04:00Z'),p=invitationPublication('vip',now,2);
  const old=await make({...p,content_id:'channel-program:v1:invitation:2026-12-19:vip'});
  assert.equal((await reserve(old)).reason,'INVITATION_PROGRAM_RETIRED');
  await rows("insert into telegram_editorial_slots values($1,'vip_crypto','2026-12-19T13:05:00Z','2026-12-19T13:05:00Z','EXECUTION_INVITATION',true)",[old.id]);
  const current=await make(p),held=await reserve(current);
  assert.equal(held.reason,'FOUR_HOUR_INVITATION_DEFERRED');assert.equal(Date.parse(held.next_attempt_at),Date.parse('2026-12-19T17:05:00Z'));
  await at('2026-12-19T17:05:00Z');assert.equal((await reserve(current)).allowed,true);
  // Pre-existing campaign grants also count in the six/day bound during rollout.
  await at('2026-12-19T21:00:00Z');
  for(let i=0;i<6;i++){
   const prior=await make({...p,content_id:`channel-program:v1:invitation:2026-12-20:vip:${i}`});
   await rows("insert into telegram_editorial_slots values($1,'vip_crypto',fixture_now(),fixture_now(),'EXECUTION_INVITATION',true)",[prior.id]);
  }
  assert.equal((await reserve(await make(invitationPublication('vip',new Date('2026-12-19T21:00:00Z'),2)))).reason,'FOUR_HOUR_INVITATION_DAILY_ALLOWANCE_REACHED');
 }finally{await db.close();}
});
