import {editorialDestinations,validateEditorialPublication,type EditorialPublication} from './telegram-product.ts';
import {checkTelegramContentPolicy,editorialContentCategory,type TelegramPolicyAudience} from './telegram-content-policy.ts';
import {educationDue} from './signal-education.ts';
import {loadProfessionalSignalProgram,runScheduledEducation} from './professional-signal-program.ts';
import {forexWeekendPublicationSlot} from './forex-weekend-policy.ts';
import {subscriberDisplayTime} from './subscriber-copy.ts';
import {fourHourInvitationSlot,INVITATION_SOURCE} from './invitation-schedule.ts';

export const CHANNEL_PROGRAM_VERSION='channel-program:v1';
/** One immutable invitation every four hours, every day, in each enabled room. */
export function invitationPublication(audience:'free'|'vip',at:Date,programVersion:number):EditorialPublication {
 const slot=fourHourInvitationSlot(at),contentId=`${INVITATION_SOURCE}:${slot.key}:${audience}`,execution=audience==='vip';
 const copy=execution?[
  ['LESS MANUAL ORDER ENTRY','Prefer not to enter each trade yourself? Connect your account and choose your risk settings.','HashiBot sizes eligible orders and manages supported stop and target protection.'],
  ['MAKE POSITION SIZING MORE CONSISTENT','Manual quantity calculations take time. Set your risk preferences before enabling automated execution.','HashiBot checks eligible orders against your account and provider rules.'],
  ['SET UP YOUR EXECUTION ROUTINE','Prefer automation alongside your VIP signals? Review execution access and connect your supported account.','Choose your sizing settings and check the connection before enabling your bot.'],
 ][slot.rotation]:[
  ['GET THE COMPLETE SIGNAL STREAMS','Free gives you selected signals. VIP includes the Crypto and Forex & Gold streams with clear plans and linked updates.','Review the plans, choose your access and follow the onboarding steps.'],
  ['KEEP YOUR SIGNAL PLAN TOGETHER','VIP brings the Crypto and Forex & Gold streams together with entry windows, targets and linked lifecycle updates.','Choose the access that fits your routine. Check every signal before acting.'],
  ['BUILD A CLEARER SIGNAL ROUTINE','Ready for more than the Free selection? Explore the VIP Crypto and Forex & Gold streams.','See the plans and onboarding details before upgrading. Trading can result in losses.'],
 ][slot.rotation];
 return {content_id:contentId,content_type:execution?'EXECUTION_INVITATION':'VIP_INVITATION',audience,
  title:copy[0],sections:[{body:copy[1]},{body:copy[2]},...(execution?[{body:'Trading risk remains. Market and account checks apply.'}]:[])],
  source_type:'HUMAN_APPROVED',source_ids:[INVITATION_SOURCE,`signal-program:${programVersion}`],
  generated_at:slot.generatedAt,expires_at:slot.expiresAt,market_scope:['all'],evidence_class:'RESEARCH',author_type:'ADMIN',
  requires_approval:true,approval_state:'APPROVED',compliance_state:'APPROVED',dedupe_key:contentId,includes_invitation:true};
}

/** Fixed session policy, not invented weekend market analysis or an entry instruction. */
export function forexWeekendPublication(at:Date,programVersion:number):EditorialPublication|null {
 const slot=forexWeekendPublicationSlot(at.getTime());if(!slot)return null;
 const close=slot.kind==='FRIDAY_CLOSE',contentId=`${CHANNEL_PROGRAM_VERSION}:weekend:${slot.key}`;
 const generatedAt=close?slot.closesAt:slot.reviewAt;
 return {content_id:contentId,content_type:'SESSION_BRIEF',audience:'vip',
  title:close?'FOREX & GOLD · WEEKEND CLOSE':'FOREX & GOLD · WEEKEND REVIEW',
  sections:close?[
   {body:'New Forex and Gold signals and entries are paused for the weekend. Existing positions retain protective management.'},
   {body:`Forex eligibility resumes ${subscriberDisplayTime(slot.reopensAt,true)}. Gold: ${subscriberDisplayTime(slot.goldReopensAt,true)}.`},
   {body:'Fresh prices and account checks must pass before a new entry. Enjoy the break.'},
  ]:[
   {body:'Use the break to review your entries, exits and position sizes. Avoid chasing missed trades.'},
   {body:'No new Forex or Gold trades this weekend. Patience is part of the plan.'},
   {body:`Next checks: Forex ${subscriberDisplayTime(slot.reopensAt,true)}; Gold ${subscriberDisplayTime(slot.goldReopensAt,true)}.`},
  ],source_type:'HUMAN_APPROVED',source_ids:[`${CHANNEL_PROGRAM_VERSION}:weekend`,`signal-program:${programVersion}`],
  generated_at:generatedAt,expires_at:close?slot.reviewAt:slot.reopensAt,
  market_scope:['forex','gold'],evidence_class:'LIVE',author_type:'ADMIN',requires_approval:true,
  approval_state:'APPROVED',compliance_state:'APPROVED',dedupe_key:contentId,includes_invitation:false};
}

/** Immutable edition key prevents retries and a new program approval from resending it. */
export async function queueChannelProgramEdition(db:any,editorial:EditorialPublication,at:Date){
 const valid=validateEditorialPublication(editorial,at);if(!valid.valid)throw Error(valid.reason);
 const source=editorial.source_ids[0],version=editorial.source_ids.find(id=>/^signal-program:\d+$/.test(id));
 const existing=async()=>{
  const r=await db.from('canonical_lifecycle_events').select('id,event_type,payload').eq('event_key',editorial.content_id).eq('event_version',1).maybeSingle();
  if(r.error)throw Error('CHANNEL_PROGRAM_LOOKUP_UNAVAILABLE');if(!r.data)return null;
  const e=r.data.payload?.editorial;
  if(typeof r.data.id!=='string'||r.data.event_type!=='EDITORIAL'||e?.content_id!==editorial.content_id||e?.dedupe_key!==editorial.dedupe_key
   ||e?.content_type!==editorial.content_type||e?.audience!==editorial.audience||!Array.isArray(e?.source_ids)||!e.source_ids.includes(source))throw Error('CHANNEL_PROGRAM_EDITION_MISMATCH');
  return {state:e.source_ids.includes(version)?'EXISTING_EDITION':'SUPERSEDED_EDITION',eventId:r.data.id};
 };
 const prior=await existing();if(prior)return prior;
 const category=editorialContentCategory(editorial.content_type);if(!category)throw Error('CHANNEL_PROGRAM_CATEGORY_REQUIRED');
 const destinations=[];
 for(const destination of editorialDestinations(editorial)){
  const audience=({free:'FREE',vip_crypto:'VIP_CRYPTO',vip_forex_gold:'VIP_FOREX_GOLD'} as const)[destination as 'free'|'vip_crypto'|'vip_forex_gold'] as TelegramPolicyAudience;
  if((await checkTelegramContentPolicy(db,{audience,category})).allowed)destinations.push(destination);
 }
 if(!destinations.length)return {state:'MUTED'};
 const r=await db.rpc('enqueue_canonical_lifecycle_event',{p_event_key:editorial.content_id,p_event_type:'EDITORIAL',p_event_version:1,
  p_signal_id:null,p_execution_id:null,p_customer_id:null,p_account_id:null,p_occurred_at:editorial.generated_at,p_payload:{editorial},p_destinations:destinations});
 if(r.error||typeof r.data!=='string'){
  const concurrent=await existing();if(concurrent)return concurrent;throw Error('CHANNEL_PROGRAM_QUEUE_UNAVAILABLE');
 }
 return {state:'QUEUED',eventId:r.data};
}

export async function runScheduledChannelProgram(db:any,at=new Date()){
 const program=await loadProfessionalSignalProgram(db,at);if(!program)return {state:'PROGRAM_PAUSED',events:[]};
 const events=[];
 const weekend=forexWeekendPublication(at,program.version);
 if(weekend)events.push({kind:'WEEKEND',...await queueChannelProgramEdition(db,weekend,at)});
 for(const audience of ['vip',...(program.free_enabled?['free']:[])] as ('vip'|'free')[])
  events.push({kind:'INVITATION',audience,...await queueChannelProgramEdition(db,invitationPublication(audience,at,program.version),at)});
 if(educationDue(at))events.push({kind:'EDUCATION',...await runScheduledEducation(db,at)});
 return {state:events.length?'OBSERVED':'OUTSIDE_PROGRAM_WINDOW',events};
}
