import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import type {PGlite} from '@electric-sql/pglite';
import {createStandardProfileDatabase,setupProfileSource,profileRow as row} from '../aiProvider/standardProfiles.database.fixtures.ts';
import {installAdminStopPresentation} from '../telegram/adminStopPolicy.database.fixtures.ts';
import {aiOpportunityHash,canonicalAiValue} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {aiOpportunityEvidenceScope,opportunityPlansFromResponse} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {advanceAiOpportunity,initialAiOpportunityState} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {bar,feed,SOURCE_AT} from './aiOpportunity.fixtures.ts';
import {packet,now} from './gptFirst.fixtures.ts';

const frozen=(sql:string)=>sql.replace(/\b(?:clock_timestamp|now)\(\)/g,'public.fixture_ai_now()');
async function apply(db:PGlite){
 const names=(await readdir('supabase/migrations')).filter(name=>name.endsWith('_actionable_signal_accounting.sql'));
 assert.equal(names.length,1);
 await db.exec(frozen(await readFile('supabase/migrations/'+names[0],'utf8')));
}
async function fixture(){
 const db=await createStandardProfileDatabase();
 try{
  await db.exec(`create table hashibot_profiles as select * from profiles;
   alter table connected_execution_accounts add launch_archived_at timestamptz;
   create function public.is_hashibot_admin() returns boolean language sql security definer as $$select exists(select 1 from hashibot_profiles where id=auth.uid() and role='admin')$$;
   create function public.is_hashibot_member() returns boolean language sql security definer as $$select exists(select 1 from hashibot_profiles where id=auth.uid())$$;`);
  for(const name of ['20261214082340_hourly_multi_timeframe_ai_discovery.sql','20261218020100_bybit_originals.sql',
   '20261218020200_consumer_limits.sql','20261218020300_bybit_controls.sql','20261218020400_market_evidence.sql','20261218113000_ai_private_owner_demo.sql'])
   await db.exec(frozen(await readFile('supabase/migrations/'+name,'utf8')));
  await installAdminStopPresentation(db,{frozenClock:true});
  await setupProfileSource(db,'PUBLISH');
  await db.exec("update telegram_audience_configuration set enabled=true,chat_id='12345',bot_permission_verified_at=fixture_ai_now() where audience='VIP_CRYPTO';");
  const p=await row(db,'select * from ai_opportunity_program');
  const {input,response}=await packet({...p,approved_at:p.approved_at.toISOString(),valid_until:p.valid_until.toISOString()},true);
  const scope=aiOpportunityEvidenceScope(input),hash=await aiOpportunityHash(input);
  const claim=(await row(db,'select begin_ai_opportunity_generation($1,$2,$3,$4,$5,$6) result',
   [hash,await aiOpportunityHash(scope),JSON.stringify(input),canonicalAiValue(input),input.policyVersion,canonicalAiValue(scope)])).result;
  assert.equal(claim.state,'CLAIMED');
  await db.exec("insert into hashibot_private.ai_market_rights values('BYBIT','fixture-only','2030-01-02',gen_random_uuid())");
  const paid=(await row(db,"select reserve_ai_generation($1,'ai_opportunity_generation','CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6-luna','routine',20000,512) result",['ai-opportunity:'+hash])).result;
  await db.query("select settle_ai_generation($1,$2,'SUCCEEDED','gpt-6-luna','resp-fixture','req-fixture',100,250,350,0,0,0,500,null)",[paid.generation_id,paid.reservation_token]);
  response.generationId=paid.generation_id;response.model='gpt-6-luna';
  const plans=await opportunityPlansFromResponse(input,response,now);
  const items=plans.map((plan,i)=>{
   const unsigned=structuredClone(plan);unsigned.provenance.planHash='';const book=input.bybit![i].book;
   return {plan,canonical:canonicalAiValue(unsigned),source_canonical:canonicalAiValue(input.observations.find(o=>o.id===plan.source.observationId)),book,initial:initialAiOpportunityState(plan,book,now)};
  });
  const result=(await row(db,'select finish_ai_opportunity_generation($1,$2,$3,$4,$5,null) result',
   [claim.run.id,claim.run.claim_token,paid.generation_id,JSON.stringify(items),JSON.stringify(response)])).result;
  assert.equal(result.state,'COMPLETE');
  return {db,plans,books:input.bybit!.map(context=>context.book),runId:claim.run.id,generationId:paid.generation_id};
 }catch(error){await db.close();throw error;}
}
async function truth(db:PGlite,type:string,destination='vip_crypto'){
 return (await row(db,'select ai_opportunity_publication_truth(id,$2) result from ai_opportunity_events where event_type=$1 order by occurred_at limit 1',[type,destination])).result;
}
const used=async(db:PGlite,consumer='vip_crypto')=>(await row(db,'select hashibot_private.ai_slots($1,hashibot_private.ai_day()) n',[consumer])).n;

test('actual publication wrappers count ACTIVE once, refund only unused VIP WATCH slots and leave controls/account receipts unchanged',async()=>{
 const {db,plans,books}=await fixture();try{
  // Reproduce the bug through the actual paid-source/publication chain.
  assert.equal((await truth(db,'WATCH')).allowed,true);
  assert.equal((await truth(db,'ACTIVE')).allowed,true);
  assert.equal(await used(db),2);
  const account=crypto.randomUUID(),accountOpportunity=crypto.randomUUID(),accountDecision=crypto.randomUUID();
  await db.query('select hashibot_private.ai_take_slot($1,$2,$3,false)',[account,accountOpportunity,accountDecision]);
  const priorAccount=await row(db,'select * from hashibot_private.ai_daily_admissions where consumer=$1',[account]);
  const controls=(await db.query('select audience,enabled,content,version from telegram_channel_content_policy order by audience')).rows;
  await apply(db);
  assert.equal(await used(db),1);
  assert.equal((await row(db,'select state from hashibot_private.ai_daily_admissions where consumer=$1 and opportunity=$2',['vip_crypto',plans[1].id])).state,'VOID');
  assert.deepEqual(await row(db,'select * from hashibot_private.ai_daily_admissions where consumer=$1',[account]),priorAccount);
  assert.deepEqual((await db.query('select audience,enabled,content,version from telegram_channel_content_policy order by audience')).rows,controls);
  assert.equal((await truth(db,'WATCH')).allowed,true);
  assert.equal(await used(db),1,'a source-qualified WATCH cannot reserve another actionable slot');
  for(let i=0;i<3;i++)assert.equal((await truth(db,'ACTIVE')).allowed,true);
  assert.equal(await used(db),1);
  assert.equal((await row(db,'select state from hashibot_private.ai_daily_admissions where consumer=$1 and opportunity=$2',['vip_crypto',plans[0].id])).state,'CONFIRMED');
  assert.equal(await used(db,account),1);
  // A previously delivered WATCH does not exempt its later actual entry from
  // the five-entry budget. Exercise the real conditional state transition.
  await db.query('select publish_ai_opportunity_events($1)',[plans[1].id]);
  await db.query(`insert into canonical_telegram_delivery_parts(publication_work_id,message_part,state,telegram_message_id,telegram_chat_id)
   select w.id,0,'DELIVERED','fixture-watch-message','12345' from signal_publication_work w
   join canonical_lifecycle_events e on e.id=w.entity_id where w.destination='vip_crypto' and e.payload->>'opportunity_id'=$1 and e.payload->>'event_type'='WATCH'`,[plans[1].id]);
  const at=SOURCE_AT+300000,observedAt=at+10000,prior=(await row(db,'select state from ai_opportunity_plans where id=$1',[plans[1].id])).state;
  const observed={...feed(plans[1],observedAt,[bar(at,100.2,101.3,99.5,101.1)],101.11),
   book:{...books[1],at:observedAt,bid:101.1,ask:101.11,mark:101.105}};
  const advanced=advanceAiOpportunity(plans[1],prior,observed,observedAt);
  assert.equal(advanced.state.status,'ACTIVE');
  await db.query("select set_config('fixture.ai.now',$1,false)",[new Date(observedAt).toISOString()]);
  await db.query('select advance_ai_opportunity($1,$2,$3,$4,$5)',[plans[1].id,plans[1].provenance.planHash,prior.version,JSON.stringify(advanced.state),JSON.stringify(advanced.events)]);
  const confirmation=advanced.events.find(event=>event.type==='ACTIVE')!;
  assert.equal((await row(db,"select ai_opportunity_publication_truth($1,'vip_crypto') proof",[confirmation.id])).proof.allowed,true);
  assert.equal(await used(db),2);
 }finally{await db.close();}
});

test('quota repair preserves paid-source, commercial permission, private-source, audience and privilege boundaries',async()=>{
 const {db,generationId}=await fixture();try{
  await apply(db);
  assert.equal((await truth(db,'ACTIVE','vip_forex_gold')).allowed,false);
  assert.equal(await used(db),0);
  await db.exec("update hashibot_private.ai_market_rights set valid_until=fixture_ai_now()");
  assert.equal((await truth(db,'ACTIVE')).reason,'MARKET_COMMERCIAL_PERMISSION_REQUIRED');
  assert.equal(await used(db),0);
  await db.exec("update hashibot_private.ai_market_rights set valid_until='2030-01-02'");
  // Read the actual outer boundary, which continues to reject private histories.
  const privateWrapper=await row(db,"select pg_get_functiondef('public.ai_opportunity_publication_truth_before_admin_stops(text,text)'::regprocedure) definition");
  assert.match(privateWrapper.definition,/ai_opportunity_publication_truth_before_private_source/);
  assert.match(privateWrapper.definition,/PRIVATE_OWNER_DEMO|ai_private_source_is_private/);
  assert.equal((await row(db,'select status from ai_generation_requests where id=$1',[generationId])).status,'SUCCEEDED');
  for(const role of ['anon','authenticated','service_role']){
   assert.equal((await row(db,"select has_function_privilege($1,'hashibot_private.ai_take_signal_slot(text,uuid,text)','EXECUTE') allowed",[role])).allowed,false);
   assert.equal((await row(db,"select has_table_privilege($1,'hashibot_private.ai_daily_admissions','UPDATE') allowed",[role])).allowed,false);
  }
  assert.equal((await row(db,"select has_function_privilege('service_role','public.ai_opportunity_publication_truth(text,text)','EXECUTE') allowed")).allowed,true);
  assert.equal((await truth(db,'ACTIVE')).allowed,true);
 }finally{await db.close();}
});

/** These rows exercise the internal slot ledger only. They do not assert paid
 * source admission; the previous tests exercise that complete real SQL chain. */
async function ledgerActive(db:PGlite,seedId:string,market='crypto',at?:string){
 const id=crypto.randomUUID(),eventId='accounting-fixture:'+id,hash=(await aiOpportunityHash(id));
 await db.query(`insert into ai_opportunity_plans(id,plan_hash,plan,state,status,version,policy_version,mode,run_id,free_sampled)
  select $2::uuid,$3::text,jsonb_set(jsonb_set(jsonb_set(jsonb_set(plan,'{id}',to_jsonb(($2::uuid)::text)),'{provenance,planHash}',to_jsonb($3::text)),
   '{symbol}',to_jsonb('FIXTURE'||replace(($2::uuid)::text,'-',''))),'{market}',to_jsonb($4::text)),state,status,version,policy_version,mode,run_id,false
  from ai_opportunity_plans where id=$1`,[seedId,id,hash,market]);
 await db.query(`insert into ai_opportunity_events(id,opportunity_id,plan_hash,event_type,occurred_at,version,event,state)
  select $2::text,$3::uuid,$4::text,'ACTIVE',coalesce($5::timestamptz,fixture_ai_now()),1,
   jsonb_build_object('id',$2::text,'opportunityId',($3::uuid)::text,'planHash',$4::text,'type','ACTIVE'),state
  from ai_opportunity_plans where id=$1`,[seedId,eventId,id,hash,at??null]);
 return {id,eventId};
}
const take=async(db:PGlite,consumer:string,entry:{id:string;eventId:string})=>
 (await row(db,'select hashibot_private.ai_take_signal_slot($1,$2,$3) ok',[consumer,entry.id,entry.eventId])).ok;

test('five actual entries per room remain idempotent; a refunded WATCH may activate and an unmatched event cannot take a slot',async()=>{
 const {db,plans}=await fixture();try{
  await apply(db);
  const entries=await Promise.all(Array.from({length:6},()=>ledgerActive(db,plans[0].id)));
  for(const e of entries.slice(0,5))assert.equal(await take(db,'vip_crypto',e),true);
  assert.equal(await take(db,'vip_crypto',entries[0]),true);
  assert.equal(await take(db,'vip_crypto',entries[5]),false);
  assert.equal(await used(db),5);
  assert.equal(await take(db,'vip_forex_gold',entries[5]),false);
  const fx=await ledgerActive(db,plans[0].id,'forex');
  await db.query("insert into hashibot_private.ai_daily_admissions values('vip_forex_gold',$1,hashibot_private.ai_day(),1,'VOID',null)",[fx.id]);
  assert.equal(await take(db,'vip_forex_gold',fx),true);
  assert.equal(await used(db,'vip_forex_gold'),1);
  assert.equal(await take(db,'vip_forex_gold',{...fx,eventId:entries[0].eventId}),false);
  assert.equal(await take(db,crypto.randomUUID(),fx),false);
 }finally{await db.close();}
});

test('Nairobi midnight retry stays on the original entry day and a later entry gets the new day',async()=>{
 const {db,plans}=await fixture();try{
  await apply(db);
  const before='2030-01-01T20:59:50Z',after='2030-01-01T21:00:10Z';
  await db.query("select set_config('fixture.ai.now',$1,false)",[before]);
  const first=await ledgerActive(db,plans[0].id,'crypto',before);
  assert.equal(await take(db,'vip_crypto',first),true);
  await db.query("select set_config('fixture.ai.now',$1,false)",[after]);
  assert.equal(await take(db,'vip_crypto',first),true);
  assert.equal(await used(db),0);
  const second=await ledgerActive(db,plans[0].id,'crypto',after);
  assert.equal(await take(db,'vip_crypto',second),true);
  assert.equal(await used(db),1);
  const days=(await db.query("select day::text,count(*)::int n from hashibot_private.ai_daily_admissions where consumer='vip_crypto' group by day order by day")).rows;
  assert.deepEqual(days,[{day:'2030-01-01',n:1},{day:'2030-01-02',n:1}]);
 }finally{await db.close();}
});
