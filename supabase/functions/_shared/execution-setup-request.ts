import {INTERNAL_DEMO_PROP_PRESETS} from './internal-demo-prop.ts';
import {PHASE3_PROP_PROGRAMS} from './phase3-prop-programs.ts';
import {CRYPTO_PROP_PLATFORM_LABELS} from './crypto-prop-program-binding.ts';
import {HYRO_INSTANT_PRESET} from './hyro-instant-program.ts';
import {onboardingAccountPolicy} from './onboarding-policy.ts';

export type ExecutionSetupRequestInput={
 provider:'MT5'|'BINANCE'|'BYBIT';mode:'PERSONAL'|'PROP';environment:'demo'|'testnet'|'live';
 stage:'CHALLENGE'|'VERIFICATION'|'FUNDED'|'INSTANT'|null;firm_preset:string|null;
};
export type RequestedExecutionPreferences=ExecutionSetupRequestInput&{version:'setup-request/v1';status:'REQUESTED'};

const twoStepMt5=new Set(['FTMO_TWO_STEP','FUNDEDNEXT_STELLAR_TWO_STEP','CFT_2STEP','BRIGHT_2STEP']);
const instantMt5=new Set(['FTMO_INSTANT','FUNDEDNEXT_STELLAR_INSTANT']);
const bybitPresets=new Set(['CFT_BYBIT_2STEP','HYRO_BYBIT_2STEP']);
const stages=new Set(['CHALLENGE','VERIFICATION','FUNDED']);
const inputKeys=new Set(['provider','mode','environment','stage','firm_preset']);

/** Describes a customer's request only. It cannot supply credentials, policy, access or approvals. */
export function validateExecutionSetupRequest(value:unknown):RequestedExecutionPreferences{
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('INVALID_SETUP_PREFERENCES');
 const input=value as Record<string,unknown>;
 if(Object.keys(input).length!==inputKeys.size||Object.keys(input).some(key=>!inputKeys.has(key)))throw Error('INVALID_SETUP_PREFERENCES');
 const {provider,mode,environment,stage,firm_preset}=input;
 if(typeof provider!=='string'||typeof mode!=='string'||!['MT5','BINANCE','BYBIT'].includes(provider)||!['PERSONAL','PROP'].includes(mode)||
   !(environment==='live'||provider==='BINANCE'&&environment==='testnet'||provider!=='BINANCE'&&environment==='demo'))throw Error('INVALID_SETUP_PREFERENCES');
 if(mode==='PERSONAL'){
  if(stage!==null||firm_preset!==null)throw Error('INVALID_SETUP_PREFERENCES');
 }else if(typeof firm_preset!=='string'||typeof stage!=='string'||!(
  provider==='MT5'&&(twoStepMt5.has(firm_preset)&&stages.has(stage)||instantMt5.has(firm_preset)&&stage==='INSTANT')||
  provider==='MT5'&&firm_preset==='HASHIBOT_DEMO_MT5_PROP'&&environment==='demo'&&(stages.has(stage)||stage==='INSTANT')||
  provider==='BYBIT'&&firm_preset==='HASHIBOT_DEMO_BYBIT_PROP'&&environment==='demo'&&(stages.has(stage)||stage==='INSTANT')||
  provider==='BYBIT'&&(bybitPresets.has(firm_preset)&&stages.has(stage)||firm_preset===HYRO_INSTANT_PRESET&&stage==='INSTANT'&&environment==='demo')
 ))throw Error('INVALID_SETUP_PREFERENCES');
 return{version:'setup-request/v1',status:'REQUESTED',provider:provider as ExecutionSetupRequestInput['provider'],mode:mode as ExecutionSetupRequestInput['mode'],environment:environment as ExecutionSetupRequestInput['environment'],stage:stage as ExecutionSetupRequestInput['stage'],firm_preset:firm_preset as string|null};
}

/** A setup choice creates a paused account, never proof of a purchased program.
 * The same validated selection is used by the owner wizard and operator handoff.
 */
export function executionSetupDraft(value:unknown){
 const preferences=validateExecutionSetupRequest(value);
 const accountMode=preferences.mode==='PERSONAL'?'PERSONAL':preferences.stage==='INSTANT'?'PROP_INSTANT':preferences.stage==='FUNDED'?'PROP_FUNDED':'PROP_EVALUATION';
 const cryptoProp=preferences.mode==='PROP'&&(preferences.provider==='BYBIT'||['CFT_2STEP','BRIGHT_2STEP'].includes(preferences.firm_preset??''));
 const canonicalProvider=preferences.provider==='MT5'?(preferences.mode==='PROP'?'MT5_PROP':'MT5_PERSONAL'):preferences.provider;
 return {preferences,accountMode,market:preferences.provider==='MT5'&&!cryptoProp?'forex' as const:'crypto' as const,
  // Crypto Prop binds its actual policy only when its programme is reviewed.
  initialPolicy:cryptoProp?null:onboardingAccountPolicy(canonicalProvider,accountMode),
 };
}

export function executionSetupPreferences(value:unknown):RequestedExecutionPreferences|null{
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const row=value as Record<string,unknown>;
 if(row.version!=='setup-request/v1'||row.status!=='REQUESTED')return null;
 try{return validateExecutionSetupRequest({provider:row.provider,mode:row.mode,environment:row.environment,stage:row.stage,firm_preset:row.firm_preset});}catch{return null;}
}

export function executionSetupRequestLabel(value:unknown):string{
 if(!value||typeof value!=='object'||Array.isArray(value))return 'Selection not recorded';
 const row=value as Record<string,unknown>;
 try{
  if(row.version!=='setup-request/v1'||row.status!=='REQUESTED')return 'Selection not recorded';
  const input={provider:row.provider,mode:row.mode,environment:row.environment,stage:row.stage,firm_preset:row.firm_preset};
  const request=validateExecutionSetupRequest(input);
  const firm=request.firm_preset?INTERNAL_DEMO_PROP_PRESETS[request.firm_preset as keyof typeof INTERNAL_DEMO_PROP_PRESETS]??PHASE3_PROP_PROGRAMS[request.firm_preset as keyof typeof PHASE3_PROP_PROGRAMS]?.label??CRYPTO_PROP_PLATFORM_LABELS[request.firm_preset]:null;
  const stage=request.stage?{CHALLENGE:'Phase 1',VERIFICATION:'Phase 2',FUNDED:'Funded',INSTANT:'Instant'}[request.stage]:null;
  return[request.provider,request.mode==='PERSONAL'?'Personal':firm,stage,request.environment==='live'?'Live':request.environment==='testnet'?'Testnet':'Demo'].filter(Boolean).join(' · ');
 }catch{return 'Selection not recorded';}
}
