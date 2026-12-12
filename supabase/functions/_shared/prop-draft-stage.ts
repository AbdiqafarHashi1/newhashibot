import {PHASE3_PROP_PROGRAMS,type Phase3Program} from './phase3-prop-programs.ts';
export type PropSetupPhase='CHALLENGE'|'VERIFICATION'|'FUNDED'|'INSTANT';
export function validatePropSetupPhase(value:unknown):PropSetupPhase{if(!['CHALLENGE','VERIFICATION','FUNDED','INSTANT'].includes(String(value)))throw Error('PROP_SETUP_PHASE_REQUIRED');return value as PropSetupPhase;}
export function validatePropSetupProgram(value:unknown,phase:PropSetupPhase):Phase3Program|undefined{
 if(value===undefined)return undefined;
 if(typeof value!=='string'||!Object.prototype.hasOwnProperty.call(PHASE3_PROP_PROGRAMS,value))throw Error('NAMED_PROP_PROGRAM_REQUIRED');
 const program=value as Phase3Program;
 if((PHASE3_PROP_PROGRAMS[program].targets.length===0)!==(phase==='INSTANT'))throw Error('PROP_PROGRAM_PHASE_MISMATCH');
 return program;
}
/** Stage selection configures only a fresh unconnected account. It never promotes
 * an active evaluation, resets observed capital, changes credentials or starts trading. */
export async function configurePropDraftStage(db:any,customer:string,account:string,value:unknown,requestedProgram?:unknown){
 const phase=validatePropSetupPhase(value),program=validatePropSetupProgram(requestedProgram,phase),mode=phase==='INSTANT'?'PROP_INSTANT':phase==='FUNDED'?'PROP_FUNDED':'PROP_EVALUATION';
 const {data:a,error}=await db.from('connected_execution_accounts').select('id,customer_id,provider,account_mode,provider_account_identity,policy_profile_id,policy_overrides,execution_enabled,updated_at').eq('id',account).eq('customer_id',customer).maybeSingle();
 if(error||!a||a.provider!=='MT5_PROP')throw Error('OWNED_PROP_ACCOUNT_REQUIRED');
 const previous=a.policy_overrides?.prop_setup?.phase,previousProgram=a.policy_overrides?.prop_setup?.program_id;
 if(previousProgram!==undefined&&previousProgram!==program)throw Error('PROP_SETUP_PROGRAM_IDEMPOTENCY_CONFLICT');
 if(previous===phase&&a.account_mode===mode&&previousProgram===program)return {phase,account_mode:mode};
 if(a.provider_account_identity!==`draft:${account}`||a.policy_profile_id||a.execution_enabled)throw Error('NEW_PROP_ACCOUNT_SETUP_REQUIRED');
 if(previous&&previous!==phase)throw Error('PROP_SETUP_PHASE_IDEMPOTENCY_CONFLICT');
 let write=db.from('connected_execution_accounts').update({account_mode:mode,policy_overrides:{...a.policy_overrides,prop_setup:{phase,...(program?{program_id:program}:{}),selected_by:customer}},updated_at:new Date().toISOString()}).eq('id',account).eq('customer_id',customer).eq('provider_account_identity',`draft:${account}`).is('policy_profile_id',null).eq('execution_enabled',false);
 write=a.updated_at==null?write.is('updated_at',null):write.eq('updated_at',a.updated_at);
 const result=await write.select('id').maybeSingle();
 if(result.error||!result.data)throw Error('PROP_SETUP_CHANGED_RELOAD_REQUIRED');
 return {phase,account_mode:mode};
}
