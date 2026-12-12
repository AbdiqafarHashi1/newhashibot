import {DEFAULT_BINANCE_PERSONAL_POLICY,DEFAULT_BYBIT_PERSONAL_POLICY,DEFAULT_MT5_PERSONAL_POLICY,DEFAULT_MT5_PROP_EVALUATION_POLICY,DEFAULT_MT5_PROP_FUNDED_POLICY,DEFAULT_MT5_PROP_INSTANT_POLICY} from './account-execution-brain/contracts.ts';
/** Onboarding pins the existing production Brain policy; it never invents a risk engine. */
export function onboardingAccountPolicy(provider:string,mode:string){
 const p=provider.toUpperCase();
 if(p.startsWith('MT5')){
  if(mode==='PROP_INSTANT')return DEFAULT_MT5_PROP_INSTANT_POLICY;
  if(mode==='PROP_FUNDED')return DEFAULT_MT5_PROP_FUNDED_POLICY;
  if(mode==='PROP_EVALUATION')return DEFAULT_MT5_PROP_EVALUATION_POLICY;
  if(mode==='PERSONAL')return DEFAULT_MT5_PERSONAL_POLICY;
  throw new Error('UNSUPPORTED_PROVIDER_MODE');
 }
 if(mode!=='PERSONAL')throw new Error('UNSUPPORTED_PROVIDER_MODE');
 if(p==='BINANCE')return DEFAULT_BINANCE_PERSONAL_POLICY;
 if(p==='BYBIT')return DEFAULT_BYBIT_PERSONAL_POLICY;
 throw new Error('UNSUPPORTED_PROVIDER_MODE');
}
