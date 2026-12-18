import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dueIntelligenceKinds} from '../../supabase/functions/_shared/intelligence-schedule.ts';
import {educationDue,educationPublication,queueEducationEdition,lessonForDay,nairobiDay,SIGNAL_LESSONS} from '../../supabase/functions/_shared/signal-education.ts';
import {freeIntelligenceSlot,runScheduledEducation} from '../../supabase/functions/_shared/professional-signal-program.ts';
import {validateEditorialPublication,editorialDestinations} from '../../supabase/functions/_shared/telegram-product.ts';

test('Nairobi schedule has three analysis windows and one education window; no 22:00 collision',()=>{
 for(let hour=0;hour<24;hour++){
  const at=new Date(`2026-12-14T${String(hour).padStart(2,'0')}:04:00Z`);
  const eat=(hour+3)%24;
  assert.deepEqual(dueIntelligenceKinds(at),eat===8?['morning_brief']:eat===12?['news_digest']:eat===20?['market_wrap']:[]);
  assert.equal(educationDue(at),eat===16);
 }
 assert.deepEqual(dueIntelligenceKinds(new Date('2026-12-14T05:30:00Z')),[]);
 assert.equal(educationDue(new Date('2026-12-14T13:30:00Z')),false);
 assert.equal(nairobiDay(new Date('2026-12-13T21:01:00Z')),'2026-12-14');
});
test('Free selections cover opposite markets without simultaneous duplicate briefs or extra news posts',()=>{
 for(let day=1;day<=14;day++){
  const at=new Date(`2026-12-${String(day).padStart(2,'0')}T05:00:00Z`);
  const morning=['crypto','forex'].filter(m=>freeIntelligenceSlot(m,'morning_brief',at));
  const wrap=['crypto','forex'].filter(m=>freeIntelligenceSlot(m,'market_wrap',at));
  assert.equal(morning.length,1);assert.equal(wrap.length,1);assert.notEqual(morning[0],wrap[0]);
  assert.equal(freeIntelligenceSlot('crypto','news_digest',at),false);
 }
});
test('all fourteen lessons are validated educational copy; Free invitation never appears in VIP',()=>{
 const seen=new Set<string>();
 for(let day=1;day<=14;day++){
  const at=new Date(`2026-12-${String(day).padStart(2,'0')}T13:00:00Z`);seen.add(lessonForDay(at)[0]);
  for(const audience of ['free','vip'] as const){const p=educationPublication(audience,at,4);
   assert.equal(validateEditorialPublication(p,at).valid,true);
   assert.deepEqual(editorialDestinations(p),audience==='free'?['free']:['vip_crypto','vip_forex_gold']);
   assert.equal(p.includes_invitation,audience==='free');assert(p.source_ids.includes('signal-program:4'));
   assert.equal(JSON.stringify(p).includes('https://hashibot.netlify.app/vip'),audience==='free');
   assert.equal(JSON.stringify(p).includes('https://hashibot.app/vip'),false);
   assert.equal(validateEditorialPublication(p,new Date(+at+91*60000)).valid,false);
  }
 }
 assert.equal(seen.size,SIGNAL_LESSONS.length);assert.equal(SIGNAL_LESSONS.length,14);
 assert.equal(Number((100*(1-.1)**10).toFixed(1)),34.9);
 assert.equal(Number((100*(1-.01)**10).toFixed(1)),90.4);
});
function editionFixture(){
 const calls:any[]=[],editions=new Map<string,any>();
 const config:any={enabled:true,education_enabled:true,free_enabled:true,approved_at:'2026-12-13T00:00:00Z',valid_until:'2027-01-01T00:00:00Z',version:2};
 let unavailable=false,concurrent=false;
 const db={from:(table:string)=>{let key='';const q:any={select:()=>q,eq:(column:string,value:string)=>{if(column==='event_key')key=value;return q;},maybeSingle:async()=>table==='signal_editorial_program'?{data:config,error:null}:unavailable?{data:null,error:{message:'unavailable'}}:{data:editions.get(key)??null,error:null}};return q;},rpc:async(name:string,args:any)=>{
  calls.push({name,args});const prior=editions.get(args.p_event_key);
  if(prior&&JSON.stringify(prior.payload)!==JSON.stringify(args.p_payload))return{data:null,error:{message:'LIFECYCLE_EVENT_CONTENT_CONFLICT'}};
  const id=prior?.id??`edition-${editions.size+1}`;
  editions.set(args.p_event_key,{id,event_type:'EDITORIAL',payload:structuredClone(args.p_payload)});
  if(concurrent){concurrent=false;return{data:null,error:{message:'concurrent insert already won'}}}
  return{data:id,error:null};
 }};
 return{db,calls,editions,config,failLookup:()=>{unavailable=true},concurrentInsert:()=>{concurrent=true}};
}
test('education edition is byte-identical throughout the window and repeated ticks reuse its durable event',async()=>{
 const f=editionFixture(),at=new Date('2026-12-14T13:00:00Z'),later=new Date('2026-12-14T13:25:00Z');
 assert.deepEqual(educationPublication('vip',at,2),educationPublication('vip',later,2));
 const edition=educationPublication('vip',later,2);assert.equal(edition.generated_at,'2026-12-14T13:00:00.000Z');assert.equal(edition.expires_at,'2026-12-14T14:30:00.000Z');
 assert.equal((await runScheduledEducation(f.db,at)).state,'QUEUED');
 for(let minute=5;minute<30;minute+=5)assert.equal((await runScheduledEducation(f.db,new Date(+at+minute*60000))).state,'EDITION_ALREADY_EXISTS');
 assert.equal(f.calls.length,2);assert.equal(f.editions.size,2);assert.deepEqual(f.calls[0].args.p_destinations,['vip_crypto','vip_forex_gold']);assert.equal(f.calls[0].args.p_occurred_at,edition.generated_at);
 f.config.enabled=false;assert.equal((await runScheduledEducation(f.db,later)).state,'EDUCATION_PAUSED');assert.equal(f.calls.length,2);
});
test('a new program approval cannot replace or produce a second lesson for the same audience/day',async()=>{
 const f=editionFixture(),at=new Date('2026-12-14T13:00:00Z');
 const first=await runScheduledEducation(f.db,at),original=JSON.stringify([...f.editions]);
 f.config.version=3;
 const next=await runScheduledEducation(f.db,new Date(+at+5*60000));
 assert.equal(next.state,'EDITION_APPROVAL_SUPERSEDED');assert.ok(next.events?.every(e=>e.state==='SUPERSEDED_EDITION'));
 assert.deepEqual(next.events?.map(e=>e.eventId),first.events?.map(e=>e.eventId));assert.equal(f.calls.length,2);assert.equal(JSON.stringify([...f.editions]),original);
 assert.equal((await runScheduledEducation(f.db,new Date(+at+86400000))).state,'QUEUED');assert.equal(f.editions.size,4);
});
test('a first-insert race reuses the winning edition; failed lookup cannot mint a replacement',async()=>{
 const f=editionFixture(),at=new Date('2026-12-14T13:07:00Z'),edition=educationPublication('vip',at,2);
 f.concurrentInsert();const result=await queueEducationEdition(f.db,edition,at);assert.equal(result.state,'EXISTING_EDITION');assert.equal(f.editions.size,1);assert.equal(f.calls.length,1);
 f.failLookup();await assert.rejects(()=>queueEducationEdition(f.db,educationPublication('free',at,2),at),/EDUCATION_EDITION_LOOKUP_UNAVAILABLE/);assert.equal(f.calls.length,1);
});
