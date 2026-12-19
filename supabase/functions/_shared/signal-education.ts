import {editorialDestinations,validateEditorialPublication,type EditorialPublication} from './telegram-product.ts';

import {EDUCATION_VERSION,SIGNAL_LESSONS} from './signal-education-content.ts';
export {EDUCATION_VERSION,SIGNAL_LESSONS,CHANNEL_WELCOME} from './signal-education-content.ts';

export function nairobiDay(at = new Date()): string {
 if (!Number.isFinite(at.getTime())) throw Error('INVALID_SCHEDULE_TIME');
 return new Date(at.getTime() + 3 * 3600000).toISOString().slice(0,10);
}
export function educationDue(at = new Date()): boolean {
 nairobiDay(at);
 const eat = new Date(at.getTime()+3*3600000);
 return eat.getUTCHours() === 16 && eat.getUTCMinutes() < 30;
}
export function lessonForDay(at = new Date()) {
 const day = nairobiDay(at);
 const index = ((Math.floor(Date.parse(day+'T00:00:00Z')/86400000) % SIGNAL_LESSONS.length) + SIGNAL_LESSONS.length) % SIGNAL_LESSONS.length;
 return SIGNAL_LESSONS[index];
}
export function educationPublication(audience:'free'|'vip', at=new Date(), programVersion=1, includeInvitation=audience==='free'):EditorialPublication {
 const [id,title,body] = lessonForDay(at);
 const day=nairobiDay(at),contentId=`education:${EDUCATION_VERSION}:${day}:${audience}`;
 const editionAt=new Date(`${day}T13:00:00.000Z`); // Fixed Nairobi 16:00 edition; worker retries keep identical payloads.
 return {
  content_id:contentId, content_type:'EDUCATION', audience, title:`HASHIBOT ACADEMY · ${title}`,
  sections:[{body}, {body:'Educational guidance. Apply your own loss budget and the original signal’s management instructions.'},
   ...(includeInvitation?[{heading:'Explore VIP',body:'Crypto and Forex & Gold analysis, published plans and linked updates. View the current plan at https://hashibot.app/vip'}]:[])],
  source_type:'HUMAN_APPROVED', source_ids:[`${EDUCATION_VERSION}:${id}`,`signal-program:${programVersion}`],
  generated_at:editionAt.toISOString(), expires_at:new Date(editionAt.getTime()+90*60000).toISOString(),
  market_scope:['all'], evidence_class:'RESEARCH', author_type:'ADMIN', requires_approval:true,
  approval_state:'APPROVED',compliance_state:'APPROVED',dedupe_key:contentId,
  includes_invitation:includeInvitation,
 };
}

export type EducationEditionResult={state:'QUEUED'|'EXISTING_EDITION'|'SUPERSEDED_EDITION';eventId:string};
/** A program revision does not buy a second daily edition. Existing immutable events keep
 * their original approval; the publication gate suppresses an unsent superseded approval. */
export async function queueEducationEdition(db:any,editorial:EditorialPublication,at=new Date()):Promise<EducationEditionResult> {
 const validation=validateEditorialPublication(editorial,at);
 if(!validation.valid)throw Error(validation.reason);
 const readExisting=async():Promise<EducationEditionResult|null>=>{
  const r=await db.from('canonical_lifecycle_events').select('id,event_type,payload').eq('event_key',editorial.content_id).eq('event_version',1).maybeSingle();
  if(r.error)throw Error('EDUCATION_EDITION_LOOKUP_UNAVAILABLE');
  if(!r.data)return null;
  const existing=r.data.payload?.editorial;
  if(typeof r.data.id!=='string'||!r.data.id||r.data.event_type!=='EDITORIAL'||!existing||existing.content_id!==editorial.content_id||existing.dedupe_key!==editorial.dedupe_key||existing.audience!==editorial.audience||existing.content_type!=='EDUCATION'||existing.source_type!=='HUMAN_APPROVED'||existing.requires_approval!==true||existing.approval_state!=='APPROVED'||!Array.isArray(existing.source_ids)||!existing.source_ids.includes(editorial.source_ids[0]))throw Error('EDUCATION_EDITION_BINDING_INVALID');
  const approval=existing.source_ids.filter((id:unknown)=>typeof id==='string'&&/^signal-program:\d+$/.test(id));
  if(approval.length!==1)throw Error('EDUCATION_EDITION_BINDING_INVALID');
  return {state:editorial.source_ids.includes(approval[0])?'EXISTING_EDITION':'SUPERSEDED_EDITION',eventId:r.data.id};
 };
 const existing=await readExisting();if(existing)return existing;
 const r=await db.rpc('enqueue_canonical_lifecycle_event',{
  p_event_key:editorial.content_id,p_event_type:'EDITORIAL',p_event_version:1,
  p_signal_id:null,p_execution_id:null,p_customer_id:null,p_account_id:null,p_occurred_at:editorial.generated_at,
  p_payload:{editorial},p_destinations:editorialDestinations(editorial),
 });
 if(r.error||typeof r.data!=='string'){
  // A concurrent first insert may win after our read. Never rewrite its payload or approval.
  const concurrent=await readExisting();if(concurrent)return concurrent;
  throw Error('EDUCATION_QUEUE_UNAVAILABLE');
 }
 return {state:'QUEUED',eventId:r.data};
}
