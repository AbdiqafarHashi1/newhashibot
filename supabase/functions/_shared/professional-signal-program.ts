import {educationDue, educationPublication, queueEducationEdition} from './signal-education.ts';
import {channelInvitationDay} from './signal-channel-program.ts';

export async function loadProfessionalSignalProgram(db:any, at=new Date()) {
 const r=await db.from('signal_editorial_program').select('*').eq('id',1).maybeSingle();
 if(r.error)throw Error('SIGNAL_PROGRAM_UNAVAILABLE');
 const p=r.data;
 return p?.enabled && p.approved_at && Date.parse(p.valid_until)>at.getTime() ? p : null;
}
export async function professionalSignalProgramEnabled(db:any,at=new Date()):Promise<boolean> {
 return !!await loadProfessionalSignalProgram(db,at);
}
/** One persisted lesson per Nairobi day and audience. It needs no model call.
 * The canonical queue rechecks the program and daily allowance before transport. */
export async function runScheduledEducation(db:any,at=new Date()) {
 if(!educationDue(at))return {state:'OUTSIDE_EDUCATION_WINDOW'};
 const program=await loadProfessionalSignalProgram(db,at);
 if(!program?.education_enabled)return {state:'EDUCATION_PAUSED'};
 const events=[];
 for(const audience of ['vip',...(program.free_enabled?['free']:[])] as ('vip'|'free')[]) {
  if(program.channel_program_enabled&&channelInvitationDay(at)&&(audience==='free'||program.execution_invitations_enabled))continue;
  // Invitations have their own approved, capped editions. Pausing that program
  // must not resurrect the old daily Free sales footer through ordinary lessons.
  const editorial=educationPublication(audience,at,program.version,false);
  events.push({audience,...await queueEducationEdition(db,editorial,at)});
 }
 return {state:!events.length?'INVITATION_SLOT':events.some(e=>e.state==='QUEUED')?'QUEUED':events.some(e=>e.state==='SUPERSEDED_EDITION')?'EDITION_APPROVAL_SUPERSEDED':'EDITION_ALREADY_EXISTS',events};
}

/** Split a shared Free destination deliberately instead of racing two markets.
 * Alternate morning/wrap markets each Nairobi day; education occupies its own slot. */
export function freeIntelligenceSlot(market:string,kind:string,at=new Date()) {
 const eat=new Date(at.getTime()+3*3600000);
 if(!Number.isFinite(eat.getTime()))return false;
 const morningMarket=Math.floor(eat.getTime()/86400000)%2===0?'crypto':'forex';
 return kind==='morning_brief'?market===morningMarket:kind==='market_wrap'?market!==morningMarket:false;
}
