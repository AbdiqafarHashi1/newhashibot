import {PERSONAL_CRYPTO_DEFAULT_STRATEGIES,PERSONAL_FOREX_STRATEGIES} from './strategy-deployment-policy.ts';
import {executionStrategyChoices} from './execution-strategy-selection.ts';
import {PROP_CURATED_STRATEGIES} from './strategy-placement-policy.ts';
import {approvedRetainedDefault} from './execution-research-references.ts';
export const PROP_DEFAULT_EXCLUSIONS = new Set([
 'gold.rsi-trailing-15-48-1.5-5-h96',
 'gold.frontier-compression-15-24-1.5-5-h96',
]);
export function accountTierPreset(provider:string,mode:string){
 const family=provider.toUpperCase();
 if(mode==='PERSONAL'){
  if(family==='MT5_PROP')return 'PROP_UNSUPPORTED';
  return family.startsWith('MT5')?'FOREX_PERSONAL':'CRYPTO_PERSONAL';
 }
 if(family==='MT5_PROP'||family==='MT5'){
  if(mode==='PROP_EVALUATION')return 'PROP_CHALLENGE_PASS';
  if(mode==='PROP_FUNDED')return 'PROP_FUNDED_INCOME';
  if(mode==='PROP_INSTANT')return 'PROP_INSTANT_INCOME';
 }
 // Unknown stages cannot inherit Challenge or Personal defaults.
 return 'PROP_UNSUPPORTED';
}
/** Default selection only; exact Admin selections, scanner and risk limits are unchanged. */
export function defaultTierStrategies(provider:string,environment:string,mode:string,ownerApprovedIds:readonly string[]=[]){
 const preset=accountTierPreset(provider,mode);
 if(preset==='PROP_UNSUPPORTED')return [];
 const available=new Set(executionStrategyChoices(provider,environment,[],ownerApprovedIds).map(c=>c.id));
 const retained=approvedRetainedDefault(provider,mode,available,ownerApprovedIds);
 if(retained.length)return retained;
 if(preset==='PROP_INSTANT_INCOME')return ['forex.custom-replacement-gold-rsi-h1-v1'].filter(id=>available.has(id));
 const prop=preset.startsWith('PROP');
 return (prop?PROP_CURATED_STRATEGIES:provider.toUpperCase().startsWith('MT5')?PERSONAL_FOREX_STRATEGIES:PERSONAL_CRYPTO_DEFAULT_STRATEGIES).filter(id=>available.has(id)&&(!prop||!PROP_DEFAULT_EXCLUSIONS.has(id)));
}
export function requireTradingAdmin(role:unknown){if(role!=='admin')throw Error('ADMIN_REQUIRED');}
