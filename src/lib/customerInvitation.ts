import type {Session} from '@supabase/supabase-js';
import {isSupabaseClientEnabled, supabase} from './supabase';

const initial = typeof window !== 'undefined' && window.location.pathname === '/accept-invitation'
  ? new URLSearchParams(window.location.hash.slice(1)) : new URLSearchParams();
const candidate = initial.get('type') === 'invite' ? initial.get('access_token') : null;
type Proof = {userId: string; token: string; expiresAt: number};
let proof: Proof|null = null;
let timer: ReturnType<typeof setTimeout>|undefined;
const listeners = new Set<()=>void>();
function remember(session:Session|null) {
  if(timer)clearTimeout(timer);
  const expiresAt=Number(session?.expires_at)*1000;
  proof=session?.user.id&&session.access_token&&expiresAt>Date.now()?{userId:session.user.id,token:session.access_token,expiresAt}:null;
  if(proof)timer=setTimeout(()=>remember(null),proof.expiresAt-Date.now());
  for(const listener of listeners)listener();
}
// Register before lazy routes can miss Auth's URL initialization. No awaited
// SDK calls occur inside its callback. A URL flag or ordinary login is not enough.
if(isSupabaseClientEnabled)supabase.auth.onAuthStateChange((event,session)=>{
  if((event==='SIGNED_IN'||event==='INITIAL_SESSION')&&candidate&&session?.access_token===candidate)remember(session);
  else if(!session||event==='SIGNED_IN'||proof&&session.user.id!==proof.userId)remember(null);
  else if(event==='TOKEN_REFRESHED'&&proof)remember(session);
});
export const hasCustomerInvitation=()=>proof!==null;
export const subscribeCustomerInvitation=(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};};

export async function acceptCustomerInvitation(password:string):Promise<'updated'|'invalid'|'unavailable'> {
  const currentProof=proof;
  if(!isSupabaseClientEnabled||!currentProof||currentProof.expiresAt<=Date.now()){remember(null);return'invalid';}
  try {
    const verified=await supabase.auth.getUser(currentProof.token);
    if(verified.error) {
      if([401,403].includes(verified.error.status??0)){remember(null);return'invalid';}
      return'unavailable';
    }
    const session=await supabase.auth.getSession();
    if(proof!==currentProof||verified.data.user?.id!==currentProof.userId||!verified.data.user.invited_at||!verified.data.user.email_confirmed_at||session.error||session.data.session?.access_token!==currentProof.token){remember(null);return'invalid';}
    const result=await supabase.auth.updateUser({password});
    if(result.error)return'unavailable';
    if(result.data.user?.id!==currentProof.userId){remember(null);return'invalid';}
    remember(null);
    await supabase.auth.signOut({scope:'local'}).catch(()=>undefined);
    return'updated';
  }catch{return'unavailable';}
}
