import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import type {PGlite} from '@electric-sql/pglite';
import {createStrategyDatabase,strategyPacket,completeContext,recordCandidate,planPacket,admit,row,now,owner,frozen} from './strategyGpt.database.fixtures.ts';
import {configuredProfileAccount} from '../aiProvider/standardProfiles.database.fixtures.ts';
import {aiOpportunityHash} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';

const migration='supabase/migrations/20261219021815_unlimited_vip_signals.sql';
async function database(){
 const db=await createStrategyDatabase();
 try{
  for(const file of ['20261218103000_ai_personal_demo_compound.sql','20261219004806_forex_weekend_entry_policy.sql','20261219004824_admin_demo_signal_mirror.sql'])
   await db.exec(frozen(await readFile('supabase/migrations/'+file,'utf8')));
  await db.exec("update telegram_audience_configuration set enabled=true,chat_id='forex-fixture-room',bot_permission_verified_at=fixture_ai_now() where audience='VIP_FOREX_GOLD'");
  return db;
 }catch(error){await db.close();throw error;}
}
const apply=async(db:PGlite)=>db.exec(frozen(await readFile(migration,'utf8')));
const count=async(db:PGlite,consumer:string)=>(await row(db,'select hashibot_private.ai_slots($1,hashibot_private.ai_day()) n',[consumer])).n;
async function existingFive(db:PGlite){
 // Historical confirmed admissions establish the previously full channels.
 // The new sixth admission below uses the real paid-context/source SQL chain.
 await db.exec(`insert into hashibot_private.ai_daily_admissions(consumer,opportunity,day,slot,state)
  select room,gen_random_uuid(),hashibot_private.ai_day(),n,'CONFIRMED'
  from unnest(array['vip_crypto','vip_forex_gold'])room cross join generate_series(1,5)n`);
}

test('a sixth fresh paid-context signal is admitted and published, both full rooms retain discovery demand, and controls stay unchanged',async()=>{
 const db=await database();try{
  await existingFive(db);
  const before=(await row(db,'select ai_consumer_profile_demand(false) r')).r;
  assert.equal(before.scopes.some((s:any)=>s.profileId.startsWith('SIGNAL_')),false);
  const program=await row(db,'select to_jsonb(p) value from ai_opportunity_program p');
  const budget=await row(db,'select to_jsonb(b) value from ai_generation_budget_policy b');
  const policies=(await db.query('select * from telegram_channel_content_policy order by audience')).rows;
  const profiles=await row(db,'select to_jsonb(c) value from ai_standard_consumer_catalog c');
  await apply(db);
  const demand=(await row(db,'select ai_consumer_profile_demand(false) r')).r;
  assert.ok(demand.scopes.some((s:any)=>s.profileId==='SIGNAL_CRYPTO'&&s.audienceCount===1));
  assert.ok(demand.scopes.some((s:any)=>s.profileId==='SIGNAL_FOREX'&&s.audienceCount===1));
  assert.deepEqual(await row(db,'select to_jsonb(p) value from ai_opportunity_program p'),program);
  assert.deepEqual(await row(db,'select to_jsonb(b) value from ai_generation_budget_policy b'),budget);
  assert.deepEqual((await db.query('select * from telegram_channel_content_policy order by audience')).rows,policies);
  assert.deepEqual(await row(db,'select to_jsonb(c) value from ai_standard_consumer_catalog c'),profiles);
  const p=await strategyPacket(db),c=await completeContext(db,p);
  await recordCandidate(db,p,c);const plan=await planPacket(p,c);
  assert.equal((await admit(db,p.candidate.id,plan)).created,true);
  assert.equal(await count(db,'vip_crypto'),6);
  for(let i=0;i<3;i++)assert.equal((await admit(db,p.candidate.id,plan)).created,false);
  await db.query('select publish_ai_opportunity_events($1)',[plan.plan.id]);
  assert.equal((await row(db,"select ai_opportunity_publication_truth($1,'vip_crypto') r",[plan.event.id])).r.allowed,true);
  assert.equal(await count(db,'vip_crypto'),6,'delivery retries do not increment the count');
  assert.equal((await row(db,"select ai_opportunity_publication_truth($1,'vip_forex_gold') r",[plan.event.id])).r.allowed,false);
  await db.query("select set_config('fixture.ai.now',$1,false)",[new Date(now+95000).toISOString()]);
  assert.equal((await row(db,"select ai_opportunity_publication_truth($1,'vip_crypto') r",[plan.event.id])).r.reason,'STRATEGY_GPT_PUBLICATION_QUOTE_EXPIRED');
 }finally{await db.close();}
});

async function ledgerEntry(db:PGlite,seedId:string,market:string,at:string){
 const id=crypto.randomUUID(),eventId='unlimited-fixture:'+id,hash=await aiOpportunityHash(id);
 await db.query(`insert into ai_opportunity_plans(id,plan_hash,plan,state,status,version,policy_version,mode,run_id,free_sampled)
  select $2::uuid,$4::text,jsonb_set(jsonb_set(jsonb_set(jsonb_set(plan,'{id}',to_jsonb(($2::uuid)::text)),
   '{provenance,planHash}',to_jsonb($4::text)),'{symbol}',to_jsonb('FIXTURE'||replace(($2::uuid)::text,'-',''))),
   '{market}',to_jsonb($3::text)),state,status,version,policy_version,mode,run_id,false
  from ai_opportunity_plans where id=$1`,[seedId,id,market,hash]);
 await db.query(`insert into ai_opportunity_events(id,opportunity_id,plan_hash,event_type,occurred_at,version,event,state)
  select $2::text,id,plan_hash,'ACTIVE',$3::timestamptz,1,jsonb_build_object('type','ACTIVE'),state
  from ai_opportunity_plans where id=$1`,[id,eventId,at]);
 return {id,eventId};
}
const take=async(db:PGlite,room:string,e:{id:string;eventId:string})=>
 (await row(db,'select hashibot_private.ai_take_signal_slot($1,$2,$3) ok',[room,e.id,e.eventId])).ok;

test('both signal ledgers accept more than five entries without a smallint ceiling, and retain source/day/idempotency boundaries',async()=>{
 const db=await database();try{
  await apply(db);
  const p=await strategyPacket(db),c=await completeContext(db,p);await recordCandidate(db,p,c);
  const plan=await planPacket(p,c);await admit(db,p.candidate.id,plan);
  const before='2030-01-01T20:59:50Z',after='2030-01-01T21:00:10Z';
  await db.query("select set_config('fixture.ai.now',$1,false)",[before]);
  for(const [room,market]of [['vip_crypto','crypto'],['vip_forex_gold','forex']]){
   for(let i=0;i<8;i++)assert.equal(await take(db,room,await ledgerEntry(db,plan.plan.id,market,before)),true);
   await db.query(`update hashibot_private.ai_daily_admissions set slot=32767
    where consumer=$1 and opportunity=(select opportunity from hashibot_private.ai_daily_admissions where consumer=$1 order by slot desc limit 1)`,[room]);
   const e=await ledgerEntry(db,plan.plan.id,market,before);
   assert.equal(await take(db,room,e),true);
   assert.equal((await row(db,'select slot::text n from hashibot_private.ai_daily_admissions where consumer=$1 and opportunity=$2',[room,e.id])).n,'32768');
   const used=await count(db,room);
   assert.equal(await take(db,room,e),true);assert.equal(await count(db,room),used);
   assert.equal((await row(db,'select hashibot_private.ai_take_slot($1,$2,null,false) ok',[room,e.id])).ok,true,'legacy helper delegates to the same ACTIVE receipt');
   assert.equal(await take(db,room,{...e,eventId:'unmatched'}),false);
   assert.equal(await take(db,room==='vip_crypto'?'vip_forex_gold':'vip_crypto',e),false);
   await db.query("select set_config('fixture.ai.now',$1,false)",[after]);
   assert.equal(await take(db,room,e),true);assert.equal(await count(db,room),0);
   const next=await ledgerEntry(db,plan.plan.id,market,after);
   assert.equal(await take(db,room,next),true);assert.equal(await count(db,room),1);
   await db.query("select set_config('fixture.ai.now',$1,false)",[before]);
  }
  assert.equal((await row(db,"select hashibot_private.ai_take_slot('vip_crypto',gen_random_uuid(),null,false) ok")).ok,false,'unconfirmed WATCH/reservation cannot bypass ACTIVE evidence');
  for(const role of ['anon','authenticated','service_role']){
   assert.equal((await row(db,"select has_function_privilege($1,'hashibot_private.ai_take_signal_slot(text,uuid,text)','EXECUTE') ok",[role])).ok,false);
   assert.equal((await row(db,"select has_table_privilege($1,'hashibot_private.ai_daily_admissions','INSERT,UPDATE') ok",[role])).ok,false);
  }
 }finally{await db.close();}
});

test('only the already approved admin demo remains unlimited; normal account entries and conditional fourth retain their existing rules',async()=>{
 const db=await database();try{
  const demo=await configuredProfileAccount(db),ordinary=await configuredProfileAccount(db);
  await db.query('select configure_ai_demo_signal_mirror($1,$2,true,1,$3)',[owner,demo,'Owner approved all-published demo signal quality sampling']);
  const accounts=(await db.query('select * from connected_execution_accounts order by id')).rows;
  const mirror=(await db.query('select * from hashibot_private.ai_demo_signal_mirrors')).rows;
  await apply(db);
  assert.deepEqual((await db.query('select * from connected_execution_accounts order by id')).rows,accounts);
  assert.deepEqual((await db.query('select * from hashibot_private.ai_demo_signal_mirrors')).rows,mirror);
  await db.exec(`create temporary table fixture_sample_entries(customer_id uuid,execution_account_id uuid,signal_id uuid,decision_id text,state text);
   create trigger actual_slot after insert on fixture_sample_entries for each row execute function hashibot_private.ai_entry_slot();`);
  for(let i=0;i<10;i++)await db.query("insert into fixture_sample_entries values($1,$2,$3,$4,'RESERVED')",[owner,demo,crypto.randomUUID(),'sample-'+i]);
  for(let i=0;i<3;i++)await db.query("insert into fixture_sample_entries values($1,$2,$3,$4,'RESERVED')",[owner,ordinary,crypto.randomUUID(),'ordinary-'+i]);
  await assert.rejects(db.query("insert into fixture_sample_entries values($1,$2,$3,'ordinary-4','RESERVED')",[owner,ordinary,crypto.randomUUID()]),/DAILY_LIMIT_OR_REPLAY/);
  assert.equal(await count(db,demo),0);assert.equal(await count(db,ordinary),3);
  const extra=crypto.randomUUID();
  assert.equal((await row(db,'select hashibot_private.ai_take_slot($1,$2,$3,true) ok',[ordinary,extra,'ordinary-bonus'])).ok,false,'unconfirmed first entries cannot earn the fourth');
  await db.query("update hashibot_private.ai_daily_admissions set state='CONFIRMED' where consumer=$1",[ordinary]);
  assert.equal((await row(db,'select hashibot_private.ai_take_slot($1,$2,$3,true) ok',[ordinary,extra,'ordinary-bonus'])).ok,true);
  assert.equal((await row(db,'select hashibot_private.ai_take_slot($1,gen_random_uuid(),$2,true) ok',[ordinary,'ordinary-fifth'])).ok,false);
  await assert.rejects(db.query("insert into hashibot_private.ai_daily_admissions values($1,gen_random_uuid(),hashibot_private.ai_day(),5,'CONFIRMED','forged-fifth')",[ordinary]),/ai_daily_admissions_check/);
  await db.exec("set request.jwt.claim.sub='"+owner+"'");
  const status=(await row(db,'select admin_original_status() r')).r;
  assert.equal(status.signalLimitMode,'UNLIMITED');assert.equal(status.signalDailyLimit,null);
  assert.equal(status.accounts.find((a:any)=>a.id===demo).demoSignalMirror,true);
  assert.equal(status.accounts.find((a:any)=>a.id===ordinary).demoSignalMirror,false);
 }finally{await db.close();}
});
