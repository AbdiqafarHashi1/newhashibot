import {supabase} from './supabase';
import {phaseOAction} from './phaseOAgents';
import type {SignalSetupApi,SignalSetupScanner} from './signalSetupFlow';

export function signalSetupClient(actor:string|undefined):SignalSetupApi {
 return {
  phase:phaseOAction,
  async invoke(name,body){
   const {data,error}=await supabase.functions.invoke(name,{body,signal:AbortSignal.timeout(55_000)});
   if(error){
    let detail='The request was not confirmed. Refresh the recorded state before trying again.';
    if(error.context instanceof Response){try{const result=await error.context.clone().json();if(typeof result?.error==='string'&&/^[A-Z0-9_: -]{1,180}$/.test(result.error))detail=result.error;}catch{/* Keep the safe transport message. */}}
    throw Error(detail);
   }
   if(!data||typeof data!=='object')throw Error('The service returned no usable result. Refresh its state before trying again.');
   return data;
  },
  async saveScanner(expected,next){
   if(!actor||!expected.updated_at)throw Error('Sign in as administrator and refresh the scanner settings.');
   const result=await supabase.from('scanner_config').update({...next,last_updated_by:actor,updated_at:new Date().toISOString()})
    .eq('id',1).eq('updated_at',expected.updated_at).eq('is_enabled',expected.is_enabled)
    .select('is_enabled,schedule_enabled,scan_crypto_enabled,scan_forex_enabled,signal_enable_forex,scan_interval_minutes,updated_at').maybeSingle();
   if(result.error||!result.data)throw Error('The scanner changed in another session or could not be saved. Refresh before continuing.');
   return result.data as SignalSetupScanner;
  },
 };
}
