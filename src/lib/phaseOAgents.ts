import {supabase} from './supabase';
export async function phaseOAction(action:string,payload:Record<string,unknown>={}) {
 const {data,error}=await supabase.functions.invoke('phase-o-agents',{body:{action,...payload}});
 if(error){
  // Supabase keeps a non-2xx JSON response on the error. Preserve the safe
  // server reason so connection/setup screens can point to the actual fix.
  let reason:string|undefined;
  if(error.context instanceof Response){try{const body=await error.context.clone().json();if(typeof body?.error==='string')reason=body.error;}catch{/* Preserve the original transport error if no JSON reason is available. */}}
  if(reason)throw Error(reason);
  throw error;
 }
 if(!data||data.state==='BLOCKED'||data.error)throw Error(data?.error??'SETTINGS_UNAVAILABLE');
 return data;
}
