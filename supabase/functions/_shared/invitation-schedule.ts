export const INVITATION_SOURCE='channel-program:v2:invitation';
export const INVITATION_INTERVAL_MS=4*60*60*1000;

/** Nairobi is UTC+3. Only the current four-hour edition is ever generated. */
export function fourHourInvitationSlot(at:Date){
 const now=at.getTime();if(!Number.isFinite(now))throw Error('INVALID_INVITATION_TIME');
 const local=new Date(now+3*60*60*1000),hour=Math.floor(local.getUTCHours()/4)*4;
 const start=Date.UTC(local.getUTCFullYear(),local.getUTCMonth(),local.getUTCDate(),hour)-3*60*60*1000;
 return {key:`${local.toISOString().slice(0,10)}:${String(hour).padStart(2,'0')}`,
  generatedAt:new Date(start).toISOString(),expiresAt:new Date(start+INVITATION_INTERVAL_MS).toISOString(),
  rotation:(Math.floor((start+3*60*60*1000)/86400000)+hour/4)%3};
}
