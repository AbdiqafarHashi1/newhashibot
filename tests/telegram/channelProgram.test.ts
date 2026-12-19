import test from 'node:test';
import assert from 'node:assert/strict';
import {forexWeekendPublication,invitationDay,invitationPublication,queueChannelProgramEdition,runScheduledChannelProgram} from '../../supabase/functions/_shared/signal-channel-program.ts';
import {renderEditorialPublication,validateEditorialPublication,editorialDestinations} from '../../supabase/functions/_shared/telegram-product.ts';
import {editorialContentCategory} from '../../supabase/functions/_shared/telegram-content-policy.ts';
import {SupabasePublicationStore} from '../../supabase/functions/_shared/canonical-publication-runtime.ts';
import {opportunity,SOURCE_AT,bar,feed} from '../aiPolicy/aiOpportunity.fixtures.ts';
import {advanceAiOpportunity,initialAiOpportunityState} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {resolveSignalRuntimeSettings} from '../../supabase/functions/_shared/signal-runtime-settings.ts';

function fixture(){
 const editions=new Map<string,any>(),calls:any[]=[];
 const config={enabled:true,education_enabled:true,free_enabled:true,approved_at:'2026-12-13T00:00:00Z',valid_until:'2027-01-01T00:00:00Z',version:2};
 let muted=false;
 const db={from(table:string){let key='';const q:any={select:()=>q,eq:(column:string,value:string)=>{if(column==='event_key')key=value;return q;},maybeSingle:async()=>({data:table==='signal_editorial_program'?config:editions.get(key)??null,error:null})};return q;},rpc:async(name:string,args:any)=>{
  if(name==='check_telegram_content_policy')return {data:{allowed:!muted,version:1},error:null};
  calls.push({name,args});const id='edition-'+(editions.size+1);editions.set(args.p_event_key,{id,event_type:'EDITORIAL',payload:structuredClone(args.p_payload)});return {data:id,error:null};
 }};
 return {db,config,calls,editions,mute:()=>{muted=true}};
}

test('invitations use three weekly slots with short distinct VIP and execution links',()=>{
 const days=[];
 for(let day=14;day<=20;day++){const at=new Date(`2026-12-${day}T13:04:00Z`);if(invitationDay(at))days.push(day);}
 assert.deepEqual(days,[15,17,19]);
 const at=new Date('2026-12-19T13:04:00Z');
 for(const audience of ['free','vip'] as const){
  const p=invitationPublication(audience,at,2),copy=renderEditorialPublication(p,at);
  assert.equal(validateEditorialPublication(p,at).valid,true);assert.equal(editorialContentCategory(p.content_type),'promotions');
  assert.match(copy,audience==='free'?/href="https:\/\/hashibot.app\/vip"/:/href="https:\/\/hashibot.app\/execution"/);
  assert.doesNotMatch(copy,/netlify|zero delay|guaranteed|maximum profit|risk-free|Source<\/a>/i);assert.ok(copy.length<700);
  assert.deepEqual(p,invitationPublication(audience,new Date('2026-12-19T13:24:00Z'),2));
 }
 const bad=invitationPublication('vip',at,2);bad.source_ids=[];assert.equal(validateEditorialPublication(bad,at).valid,false);
});

test('weekend notices use actual DST policy clocks, no entry call, and only the Forex/Gold channel',()=>{
 const at=new Date('2026-12-18T22:01:00Z'),close=forexWeekendPublication(at,2)!;
 assert.equal(validateEditorialPublication(close,at).valid,true);assert.match(close.content_id,/:FRIDAY_CLOSE$/);
 assert.deepEqual(editorialDestinations(close),['vip_forex_gold']);
 const text=renderEditorialPublication(close,at);assert.match(text,/WEEKEND CLOSE|Weekend close/i);assert.match(text,/paused for the weekend/);assert.match(text,/protective management/);
 assert.equal(close.generated_at,'2026-12-18T21:59:00.000Z');assert.equal(close.expires_at,'2026-12-19T07:00:00.000Z');
 const review=forexWeekendPublication(new Date('2026-12-20T09:00:00Z'),2)!;
 assert.match(review.content_id,/:WEEKEND_REVIEW$/);assert.equal(review.generated_at,'2026-12-19T07:00:00.000Z');
 assert.match(renderEditorialPublication(review,new Date('2026-12-20T09:00:00Z')),/Patience is part/);assert.equal(forexWeekendPublication(new Date('2026-12-21T09:00:00Z'),2),null);
});

test('summer and DST-transition notices keep the close catch-up open until Saturday 10:00 Nairobi',()=>{
 for(const [start,reviewAt,reopensAt] of [
  ['2026-03-06T21:59:00.000Z','2026-03-07T07:00:00.000Z','2026-03-08T21:05:00.000Z'],
  ['2026-07-03T20:59:00.000Z','2026-07-04T07:00:00.000Z','2026-07-05T21:05:00.000Z'],
  ['2026-10-30T20:59:00.000Z','2026-10-31T07:00:00.000Z','2026-11-01T22:05:00.000Z'],
 ]){
  const closeTime=new Date(start),close=forexWeekendPublication(closeTime,2)!;
  assert.equal(close.generated_at,start);assert.equal(close.expires_at,reviewAt);
  assert.equal(validateEditorialPublication(close,closeTime).valid,true,start);
  assert.deepEqual(forexWeekendPublication(new Date(Date.parse(reviewAt)-1),2),close);
  const review=forexWeekendPublication(new Date(reviewAt),2)!;
  assert.match(review.content_id,/:WEEKEND_REVIEW$/);assert.equal(review.generated_at,reviewAt);assert.equal(review.expires_at,reopensAt);
  assert.equal(validateEditorialPublication(review,new Date(reviewAt)).valid,true,reviewAt);
  assert.equal(forexWeekendPublication(new Date(reopensAt),2),null);
 }
});

test('edition retries preserve evidence and a new approval cannot resend the same weekly notice',async()=>{
 const f=fixture(),at=new Date('2026-12-19T07:10:00Z'),p=forexWeekendPublication(at,2)!;
 assert.equal((await queueChannelProgramEdition(f.db,p,at)).state,'QUEUED');
 assert.equal((await queueChannelProgramEdition(f.db,p,new Date(+at+300000))).state,'EXISTING_EDITION');
 assert.equal((await queueChannelProgramEdition(f.db,forexWeekendPublication(at,3)!,at)).state,'SUPERSEDED_EDITION');
 assert.equal(f.calls.length,1);assert.deepEqual(f.calls[0].args.p_destinations,['vip_forex_gold']);
 f.mute();assert.equal((await queueChannelProgramEdition(f.db,invitationPublication('free',new Date('2026-12-19T13:10:00Z'),2),new Date('2026-12-19T13:10:00Z'))).state,'MUTED');assert.equal(f.calls.length,1);
});

test('Saturday invitation replaces the education slot and all work respects a paused program',async()=>{
 const f=fixture(),at=new Date('2026-12-19T13:04:00Z');
 await runScheduledChannelProgram(f.db,at);await runScheduledChannelProgram(f.db,new Date(+at+300000));
 assert.equal(f.calls.length,3,'one weekend notice plus one Free and one VIP invitation, reused on retry');
 assert.equal(f.calls.some(call=>call.args.p_payload.editorial.content_type==='EDUCATION'),false);
 f.config.enabled=false;assert.equal((await runScheduledChannelProgram(f.db,at)).state,'PROGRAM_PAUSED');assert.equal(f.calls.length,3);
});

test('optional signal links need a current room permission; mute and lookup failure keep the signal but remove its link',async()=>{
 const plan=await opportunity(),at=SOURCE_AT+310000;
 const active=advanceAiOpportunity(plan,initialAiOpportunityState(plan),feed(plan,at,[bar(SOURCE_AT+300000)],101),at);
 const event=active.events.find(e=>e.type==='ACTIVE')!;
 const proof={allowed:true,opportunity_id:plan.id,plan_hash:plan.provenance.planHash,event_id:event.id,plan,state:active.state,event,free_sampled:true,current_status:'ACTIVE'};
 for(const permission of [true,false,'unavailable'] as const){
  const db={from(){const q:any={select:()=>q,eq:()=>q,or:()=>q,maybeSingle:async()=>({data:{id:'event',event_type:'AI_OPPORTUNITY',event_version:1,occurred_at:event.at,payload:{event_id:event.id,event_type:'ACTIVE',_signal_upgrade_allowed:true}},error:null})};return q;},
   rpc:async(name:string,args:any)=>name==='ai_opportunity_publication_truth'?{data:proof,error:null}:name==='check_telegram_content_policy'?(assert.deepEqual(args,{p_audience:'VIP_CRYPTO',p_category:'promotions'}),permission==='unavailable'?{data:null,error:{message:'offline'}}:{data:{allowed:permission},error:null}):{data:true,error:null}};
  const runtime=resolveSignalRuntimeSettings({revision:1,lane:'PUBLISH',source_mode:'AI_ONLY',markets:['crypto','forex'],crypto_symbol_budget:5},()=>undefined);
  const truth=await new SupabasePublicationStore(db,runtime).loadTruth({id:'work',entityType:'lifecycle_event',entityId:'event',eventType:'AI_OPPORTUNITY',eventVersion:1,destination:'vip_crypto',customerId:null,attemptCount:1,leaseToken:'lease'});
  assert.equal(truth?.payload._signal_upgrade_allowed,permission===true);assert.equal(truth?.payload._publication_hold,undefined);
 }
});
