import type {ScoutInput,ScoutPolicy} from './opportunity-scout.ts';

export interface ScoutPublicationWindow {
 destination:'vip_crypto'|'vip_forex_gold';allowed:boolean;reason:string|null;
 available_at:string;remaining:number;program_version:number|null;
}

/** Advisory cost check only. Final receipt proof, reservation and send gates remain authoritative. */
export async function checkScoutPublicationWindow(db:any,input:ScoutInput,policy:ScoutPolicy):Promise<ScoutPublicationWindow[]>{
 const destinations=[...new Set(input.snapshots.map(s=>s.channel))];
 const {data,error}=await db.rpc('check_opportunity_scout_publication_window',{
  p_destinations:destinations,p_expires_at:input.expiresAt,p_generation_timeout_ms:policy.timeout_ms,
 });
 if(error||!data||data.advisory!==true||data.reserved!==false||Date.parse(data.expires_at)!==Date.parse(input.expiresAt)||
  !Number.isFinite(Date.parse(data.observed_at))||!Array.isArray(data.channels)||data.channels.length!==destinations.length||
  new Set(data.channels.map((c:any)=>c?.destination)).size!==destinations.length||data.channels.some((c:any)=>
   !c||!destinations.includes(c.destination)||typeof c.allowed!=='boolean'||!Number.isSafeInteger(c.remaining)||c.remaining<0||c.remaining>8||
   !Number.isFinite(Date.parse(c.available_at))||(c.allowed?(c.remaining===0||c.reason!==null||!Number.isSafeInteger(c.program_version)||c.program_version<1||Date.parse(c.available_at)>=Date.parse(input.expiresAt)):
    typeof c.reason!=='string'||!c.reason.length)))throw Error('OPPORTUNITY_SCOUT_PUBLICATION_WINDOW_UNAVAILABLE');
 return data.channels;
}
