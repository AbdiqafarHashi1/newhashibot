import test from 'node:test';
import assert from 'node:assert/strict';
import {dueChannelProgramEditions,channelInvitationDay,queueChannelProgramEdition,CHANNEL_EXECUTION_URL,CHANNEL_VIP_URL,type ChannelProgramSettings} from '../../supabase/functions/_shared/signal-channel-program.ts';
import {validateEditorialPublication,renderEditorialPublication,editorialDestinations} from '../../supabase/functions/_shared/telegram-product.ts';
import {runScheduledEducation} from '../../supabase/functions/_shared/professional-signal-program.ts';
const program:ChannelProgramSettings={enabled:true,approved_at:'2026-12-18T00:00:00Z',valid_until:'2027-01-09T00:00:00Z',version:3,free_enabled:true,channel_program_enabled:true,execution_invitations_enabled:true,weekend_notes_enabled:true};

test('three weekly invitations replace the lesson slot and use the actual product routes',()=>{
 for(let day=14;day<=20;day++){
  const at=new Date(`2026-12-${day}T13:04:00Z`),due=dueChannelProgramEditions(program,at);
  assert.equal(channelInvitationDay(at),[15,17,19].includes(day));
  assert.equal(due.length,channelInvitationDay(at)?2:0);
  for(const e of due){assert.equal(validateEditorialPublication(e,at).valid,true);assert.equal(e.generated_at,`2026-12-${day}T13:00:00.000Z`);assert.equal(e.expires_at,`2026-12-${day}T14:30:00.000Z`);}
  if(due.length){assert.ok(JSON.stringify(due[0]).includes(CHANNEL_VIP_URL));assert.ok(JSON.stringify(due[1]).includes(CHANNEL_EXECUTION_URL));assert.deepEqual(editorialDestinations(due[1]),['vip_crypto','vip_forex_gold']);}
 }
 assert.deepEqual(dueChannelProgramEditions({...program,channel_program_enabled:false},new Date('2026-12-19T13:04:00Z')),[]);
});
test('launch is one fixed edition per audience, only within the approved six hours',()=>{
 const p={...program,channel_program_launch_at:'2026-12-19T01:00:00.123Z'},first=dueChannelProgramEditions(p,new Date('2026-12-19T01:00:01Z'),true);
 assert.equal(first.length,2);assert.deepEqual(first,dueChannelProgramEditions(p,new Date('2026-12-19T03:55:00Z'),true));
 assert.equal(first[0].content_id,'channel-program:v1:launch:free');assert.equal(first[1].content_id,'channel-program:v1:launch:vip');
 assert.deepEqual(dueChannelProgramEditions(p,new Date('2026-12-19T00:59:00Z'),true),[]);
 assert.deepEqual(dueChannelProgramEditions(p,new Date('2026-12-19T07:00:00.123Z'),true),[]);
});
test('closing editions follow New York DST; weekend notes never imply a weekend trade',()=>{
 for(const [at,key,generated,reopens] of [
  ['2026-12-18T22:04:00Z','2026-12-18','2026-12-18T21:59:00.000Z','21 Dec, 01:05 EAT'],
  ['2026-07-03T21:04:00Z','2026-07-03','2026-07-03T20:59:00.000Z','6 Jul, 00:05 EAT'],
 ]){
  const p={...program,approved_at:'2026-01-01T00:00:00Z'},due=dueChannelProgramEditions(p,new Date(at));
  assert.equal(due.length,1);assert.equal(due[0].content_id,'channel-program:v1:forex-close:'+key);assert.equal(due[0].generated_at,generated);
  assert.ok(JSON.stringify(due[0]).includes(reopens));assert.deepEqual(editorialDestinations(due[0]),['vip_forex_gold']);
 }
 const weekend=dueChannelProgramEditions(program,new Date('2026-12-19T05:04:00Z'));
 assert.equal(weekend.length,1);assert.equal(weekend[0].channel_program?.kind,'FOREX_WEEKEND');assert.equal(weekend[0].includes_invitation,false);
 assert.deepEqual(dueChannelProgramEditions(program,new Date('2026-12-21T05:04:00Z')),[]);
});
test('VIP promotion exception requires the exact approved program envelope',()=>{
 const at=new Date('2026-12-19T13:04:00Z'),e=dueChannelProgramEditions(program,at)[1];
 assert.equal(validateEditorialPublication(e,at).valid,true);
 for(const change of [(x:any)=>delete x.channel_program,(x:any)=>x.source_ids=[],(x:any)=>x.source_type='CANONICAL_RUNTIME',(x:any)=>x.channel_program.program_version=4,(x:any)=>x.author_type='GROWTH_AGENT']){
  const p=structuredClone(e);change(p);assert.equal(validateEditorialPublication(p,at).valid,false);
 }
 const arbitrary={...e,content_id:'arbitrary',dedupe_key:'arbitrary',content_type:'VIP_INVITATION' as const,channel_program:undefined};
 assert.equal(validateEditorialPublication(arbitrary,at).reason,'VIP_SALES_CONTENT_BLOCKED');
 const live={...e,generated_at:new Date(Date.now()-1000).toISOString(),expires_at:new Date(Date.now()+60000).toISOString()};
 const rendered=renderEditorialPublication(live);assert.match(rendered,/<a href="https:\/\/hashibot.app\/execution">Explore execution &amp; setup<\/a>/);
 assert.doesNotMatch(rendered,/Historical research|guaranteed|risk-free|netlify|Source<\/a>/i);
});
test('repeated ticks and an insert race reuse one immutable edition',async()=>{
 const at=new Date('2026-12-19T13:04:00Z'),e=dueChannelProgramEditions(program,at)[1],rows=new Map<string,any>();let writes=0,race=true;
 const db={from:()=>{let key='';const q:any={select:()=>q,eq:(col:string,value:string)=>{if(col==='event_key')key=value;return q;},maybeSingle:async()=>({data:rows.get(key)??null,error:null})};return q;},rpc:async(_name:string,args:any)=>{writes++;rows.set(args.p_event_key,{id:'canonical-one',event_type:'EDITORIAL',payload:args.p_payload});if(race){race=false;return{error:{message:'race'}};}return{data:'canonical-one'};}};
 assert.equal((await queueChannelProgramEdition(db,e,at)).state,'EXISTING_EDITION');assert.equal(writes,1);
 assert.equal((await queueChannelProgramEdition(db,e,at)).state,'EXISTING_EDITION');assert.equal(writes,1);
 assert.equal((await queueChannelProgramEdition(db,dueChannelProgramEditions({...program,version:4},at)[1],at)).state,'SUPERSEDED_EDITION');assert.equal(writes,1);
});
test('enabled invitation slots do not also queue the ordinary lesson',async()=>{
 const db={from:()=>{const q:any={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:{...program,education_enabled:true},error:null})};return q;},rpc:async()=>{throw Error('should not queue lesson');}};
 const result=await runScheduledEducation(db,new Date('2026-12-19T13:04:00Z'));assert.deepEqual(result.events,[]);
});
test('ordinary Free lessons cannot bypass invitation caps or resurrect a paused sales footer',async()=>{
 for(const channel_program_enabled of [true,false]){
  const calls:any[]=[],config={...program,education_enabled:true,channel_program_enabled};
  const db={from:(table:string)=>{const q:any={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:table==='signal_editorial_program'?config:null,error:null})};return q;},rpc:async(_name:string,args:any)=>{calls.push(args);return{data:'edition-'+calls.length,error:null};}};
  await runScheduledEducation(db,new Date('2026-12-18T13:04:00Z'));
  assert.equal(calls.length,2);for(const call of calls){assert.equal(call.p_payload.editorial.includes_invitation,false);assert.doesNotMatch(JSON.stringify(call.p_payload),/hashibot.app\/vip/);}
 }
});
