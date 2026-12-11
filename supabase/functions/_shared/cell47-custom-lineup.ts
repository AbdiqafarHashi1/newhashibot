/** Explicit owner-demo lineup for the existing Cell47 Bybit transport.
 * The profile revision is the durable selection; no qualified release is fabricated.
 * No custom strategy is admitted to a live account or MT5/Telegram adapter here.
 */
import {CUSTOM_CRYPTO_RULES,customCryptoRule} from './crypto-custom-strategies.ts';
import {CUSTOM_CRYPTO_PROFILES,customCryptoProfile} from './crypto-custom-mode-v2.ts';
import {CELL47_ENGINES,CELL47_SYMBOLS} from './cell47-profile.ts';
export const LEGACY_CELL47_LINEUP=[...CELL47_ENGINES];
export function nativeCustomSpec(id:string){
 const v1=customCryptoRule(id),v2=customCryptoProfile(id);
 if(v1)return {...v1,reward:v1.rr,firstReward:null as number|null,risk:v1.riskCeilingPct/100};
 if(v2)return {...v2,firstReward:v2.firstReward as number|null,risk:v2.mode==='PROP_EVALUATION'?.0125:v2.mode==='PROP_FUNDED'?.005:v2.mode==='PROP_INSTANT'?.0035:.02};
 return undefined;
}
export function nativeDemoLineupOptions(stage:string){
 const mode=stage==='FUNDED'?'PROP_FUNDED':'PROP_EVALUATION';
 return [...CUSTOM_CRYPTO_RULES,...CUSTOM_CRYPTO_PROFILES].filter(r=>r.mode===mode).map(r=>({id:r.id,label:r.label+' · '+(r.id.endsWith('-v2')?'V2':'V1')}));
}
export function validateNativeDemoLineup(a:any,preset:string,stage:string,ids:unknown){
 if(ids===undefined||ids===null)return [...LEGACY_CELL47_LINEUP];
 if(!Array.isArray(ids)||!ids.length||ids.length>7||new Set(ids).size!==ids.length||ids.some(x=>typeof x!=='string'))throw Error('CRYPTO_LINEUP_REQUIRED');
 const isDemo=String(a.provider).toUpperCase()==='BYBIT'&&a.environment==='demo'&&preset==='HYRO_BYBIT_2STEP';
 const options=new Set<string>([...LEGACY_CELL47_LINEUP,...(isDemo?nativeDemoLineupOptions(stage).map(r=>r.id):[])]);
 if(ids.some(id=>!options.has(id)))throw Error('CRYPTO_LINEUP_MODE_OR_PROVIDER_MISMATCH');
 if(!isDemo&&(ids.length!==LEGACY_CELL47_LINEUP.length||LEGACY_CELL47_LINEUP.some(id=>!ids.includes(id))))throw Error('CRYPTO_CUSTOM_BYBIT_DEMO_REQUIRED');
 return ids as string[];
}
export function cell47EngineAllowed(a:any,signal:any){
 const r=a.policy_overrides?.approved_prop_rules;
 const id=String(signal?.engine??''),spec=nativeCustomSpec(id);
 const selected=Array.isArray(r?.strategy_lineup)?r.strategy_lineup:LEGACY_CELL47_LINEUP;
 if(!selected.includes(id))return false;
 if(!spec)return (CELL47_ENGINES as readonly string[]).includes(id);
 const expected=r?.account_stage==='FUNDED'?'PROP_FUNDED':'PROP_EVALUATION';
 return String(a.provider).toUpperCase()==='BYBIT'&&a.environment==='demo'&&r?.firm_profile==='HYRO_BYBIT_2STEP'&&r?.custom_demo_owner===a.customer_id&&spec.mode===expected&&spec.symbols.includes(signal.symbol)&&(CELL47_SYMBOLS as readonly string[]).includes(signal.symbol)&&signal.custom_version===id&&signal.fillRelative===false;
}
