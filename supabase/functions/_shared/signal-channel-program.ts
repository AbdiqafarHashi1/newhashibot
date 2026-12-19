import {forexMarketSession} from './forex-market-session.ts';
import {nairobiDay} from './signal-education.ts';
import {subscriberDisplayTime} from './subscriber-copy.ts';
import {editorialDestinations,validateEditorialPublication,type EditorialPublication} from './telegram-product.ts';

export const CHANNEL_PROGRAM_VERSION='channel-program/v1';
export const CHANNEL_VIP_URL='https://hashibot.app/vip';
export const CHANNEL_EXECUTION_URL='https://hashibot.app/execution';
export type ChannelProgramKind='FREE_INVITATION'|'EXECUTION_INVITATION'|'FOREX_CLOSE'|'FOREX_WEEKEND';
export interface ChannelProgramProof {
 schema:typeof CHANNEL_PROGRAM_VERSION;kind:ChannelProgramKind;edition:'LAUNCH'|'SCHEDULED';program_version:number;
}
export interface ChannelProgramSettings {
 enabled:boolean;approved_at:string|null;valid_until:string|null;version:number;free_enabled:boolean;
 channel_program_enabled?:boolean;execution_invitations_enabled?:boolean;weekend_notes_enabled?:boolean;channel_program_launch_at?:string|null;
}

/** The invitation replaces the usual 16:00 lesson on three days; it never adds a fifth VIP edition. */
export function channelInvitationDay(at=new Date()):boolean {
 const date=new Date(nairobiDay(at)+'T00:00:00Z');return [2,4,6].includes(date.getUTCDay());
}
function publication(program:ChannelProgramSettings,kind:ChannelProgramKind,edition:'LAUNCH'|'SCHEDULED',id:string,at:number,expires:number):EditorialPublication {
 const free=kind==='FREE_INVITATION',invite=free||kind==='EXECUTION_INVITATION';
 const session=forexMarketSession(at),reopens=subscriberDisplayTime(session.nextOpenAt,true);
 const title=free?'GET THE COMPLETE VIP STREAM':kind==='EXECUTION_INVITATION'?'LET YOUR BOT HANDLE THE ORDERS':kind==='FOREX_CLOSE'?'FOREX & GOLD · WEEKEND PAUSE':'FOREX & GOLD · WEEKEND RESET';
 const sections=free?[
  {body:'💎 Free shares selected signals. VIP brings the full eligible Crypto and Forex & Gold streams.'},
  {body:'📍 Clear entries, protective stops, targets and reply-linked updates. Scalp, Intraday and Swing when qualified.'},
  {body:'🔗 View VIP plans: '+CHANNEL_VIP_URL},
 ]:kind==='EXECUTION_INVITATION'?[
  {body:'🤖 Prefer automatic orders? Connect a supported account and configure your bot’s risk settings.'},
  {body:'🛡 The bot checks position size and submits protective orders for eligible trades. Check your connection and protection status.'},
  {body:'Trading can lose money; fills and availability vary. Forex & Gold entries pause on weekends.'},
  {body:'🔗 Explore execution and setup: '+CHANNEL_EXECUTION_URL},
 ]:kind==='FOREX_CLOSE'?[
  {body:'🔔 The regular Forex week has ended. HashiBot pauses new Forex & Gold signals and bot entries for the weekend.'},
  {body:'🛡 Existing positions remain monitored and managed under their original plans.'},
  {body:'🗓 Next entry session: '+reopens+'. Fresh checks still apply at reopening.'},
  {body:'Rest, review your trades, and return with a clear plan. No weekend entry calls here.'},
 ]:[
  {body:'☕ New Forex & Gold entries remain paused. Existing positions stay managed.'},
  {body:'📓 Review entries, exits and costs from the week. Keep what followed your plan; note one improvement.'},
  {body:'🧭 Prepare a watchlist without predicting a trade. Wait for fresh confirmation after reopening.'},
  {body:'🗓 Next entry session: '+reopens+'. A quiet weekend is part of the plan.'},
 ];
 return {content_id:id,content_type:free?'VIP_INVITATION':kind==='EXECUTION_INVITATION'?'EXECUTION_INVITATION':kind==='FOREX_CLOSE'?'SESSION_BRIEF':'EDUCATION',
  audience:free?'free':'vip',title,sections,source_type:'HUMAN_APPROVED',source_ids:[CHANNEL_PROGRAM_VERSION,'signal-program:'+program.version],
  generated_at:new Date(at).toISOString(),expires_at:new Date(expires).toISOString(),market_scope:invite?['all']:['forex','gold'],
  evidence_class:'FORWARD',author_type:'ADMIN',requires_approval:true,approval_state:'APPROVED',compliance_state:'APPROVED',dedupe_key:id,
  includes_invitation:invite,channel_program:{schema:CHANNEL_PROGRAM_VERSION,kind,edition,program_version:program.version}};
}

/** Immutable editions: every worker tick produces the same payload and identity. */
export function dueChannelProgramEditions(program:ChannelProgramSettings,at=new Date(),launchOnly=false):EditorialPublication[] {
 const now=at.getTime(),day=nairobiDay(at),eat=new Date(now+3*3600000),result:EditorialPublication[]=[];
 if(!program.enabled||!program.approved_at||!program.valid_until||Date.parse(program.valid_until)<=now||!program.channel_program_enabled)return result;
 const launch=Date.parse(program.channel_program_launch_at??'');
 if(Number.isFinite(launch)&&launch<=now&&now<launch+6*3600000){
  if(program.free_enabled)result.push(publication(program,'FREE_INVITATION','LAUNCH','channel-program:v1:launch:free',launch,launch+6*3600000));
  if(program.execution_invitations_enabled)result.push(publication(program,'EXECUTION_INVITATION','LAUNCH','channel-program:v1:launch:vip',launch,launch+6*3600000));
 }
 if(launchOnly)return result;
 if(channelInvitationDay(at)&&eat.getUTCHours()===16&&eat.getUTCMinutes()<30){
  const edition=Date.parse(day+'T13:00:00Z');
  if(program.free_enabled)result.push(publication(program,'FREE_INVITATION','SCHEDULED',`channel-program:v1:invitation:${day}:free`,edition,edition+90*60000));
  if(program.execution_invitations_enabled)result.push(publication(program,'EXECUTION_INVITATION','SCHEDULED',`channel-program:v1:invitation:${day}:vip`,edition,edition+90*60000));
 }
 if(program.weekend_notes_enabled){
  const session=forexMarketSession(now);
  if(!session.isOpen&&now-session.previousCloseAt<30*60000)result.push(publication(program,'FOREX_CLOSE','SCHEDULED',`channel-program:v1:forex-close:${session.weekendKey}`,session.previousCloseAt,session.previousCloseAt+30*60000));
  if(!session.isOpen&&eat.getUTCHours()===8&&eat.getUTCMinutes()<30){
   const edition=Date.parse(day+'T05:00:00Z');
   result.push(publication(program,'FOREX_WEEKEND','SCHEDULED',`channel-program:v1:forex-weekend:${day}`,edition,edition+90*60000));
  }
 }
 return result;
}

export async function queueChannelProgramEdition(db:any,editorial:EditorialPublication,at=new Date()) {
 const valid=validateEditorialPublication(editorial,at);if(!valid.valid)throw Error(valid.reason);
 const read=async()=>{
  const r=await db.from('canonical_lifecycle_events').select('id,event_type,payload').eq('event_key',editorial.content_id).eq('event_version',1).maybeSingle();
  if(r.error)throw Error('CHANNEL_PROGRAM_EDITION_LOOKUP_UNAVAILABLE');
  if(!r.data)return null;
  const e=r.data.payload?.editorial;
  if(!r.data.id||r.data.event_type!=='EDITORIAL'||e?.content_id!==editorial.content_id||e?.dedupe_key!==editorial.dedupe_key||e?.channel_program?.schema!==CHANNEL_PROGRAM_VERSION||e?.channel_program?.kind!==editorial.channel_program?.kind||e?.audience!==editorial.audience)throw Error('CHANNEL_PROGRAM_EDITION_BINDING_INVALID');
  return {state:e.channel_program.program_version===editorial.channel_program?.program_version?'EXISTING_EDITION':'SUPERSEDED_EDITION',eventId:r.data.id};
 };
 const existing=await read();if(existing)return existing;
 const r=await db.rpc('enqueue_canonical_lifecycle_event',{p_event_key:editorial.content_id,p_event_type:'EDITORIAL',p_event_version:1,
  p_signal_id:null,p_execution_id:null,p_customer_id:null,p_account_id:null,p_occurred_at:editorial.generated_at,p_payload:{editorial},p_destinations:editorialDestinations(editorial)});
 if(r.error||typeof r.data!=='string'){const concurrent=await read();if(concurrent)return concurrent;throw Error('CHANNEL_PROGRAM_QUEUE_UNAVAILABLE');}
 return {state:'QUEUED',eventId:r.data};
}
export async function runScheduledChannelProgram(db:any,at=new Date(),launchOnly=false) {
 const r=await db.from('signal_editorial_program').select('*').eq('id',1).maybeSingle();
 if(r.error)throw Error('SIGNAL_PROGRAM_UNAVAILABLE');
 const editions=r.data?dueChannelProgramEditions(r.data,at,launchOnly):[],events=[];
 for(const editorial of editions)events.push({kind:editorial.channel_program!.kind,...await queueChannelProgramEdition(db,editorial,at)});
 return {state:events.some(e=>e.state==='QUEUED')?'QUEUED':events.length?'EDITION_ALREADY_EXISTS':'NO_EDITION_DUE',events};
}
