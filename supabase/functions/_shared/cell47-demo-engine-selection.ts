/** Account-scoped Bybit demo trial selection. No commercial provider approval.
 * Old Cell47 profiles without explicit selection retain their original portfolio.
 */
import {CELL47_ENGINES,CELL47_SYMBOLS} from './cell47-profile.ts';
import {CUSTOM_CRYPTO_RULES,customCryptoRule,type CustomCryptoMode} from './crypto-custom-strategies.ts';
import {CUSTOM_CRYPTO_PROFILES,customCryptoProfile} from './crypto-custom-mode-v2.ts';
export const CELL47_DEMO_BASE='CELL47_ORIGINAL';
export const demoCustomRule=(id:string)=>customCryptoRule(id)??customCryptoProfile(id);
export function demoPropMode(r:any):CustomCryptoMode{return r?.demo_product==='INSTANT'?'PROP_INSTANT':r?.account_stage==='FUNDED'?'PROP_FUNDED':'PROP_EVALUATION';}
export function demoPropChoices(mode:CustomCryptoMode){
 if(mode==='PERSONAL')return [];
 return [{id:CELL47_DEMO_BASE,label:'Original Cell47 · C1/C2/C6'},...CUSTOM_CRYPTO_RULES.filter(r=>r.mode===mode).map(r=>({id:r.id,label:r.label+' · fixed target'})),...CUSTOM_CRYPTO_PROFILES.filter(r=>r.mode===mode).map(r=>({id:r.id,label:r.label+' · partial target'}))];
}
export function validateDemoPropSelection(account:any,rules:any,ids:unknown,instant=false){
 if(String(account.provider).toUpperCase()!=='BYBIT'||account.environment!=='demo'||rules.firm_profile!=='HYRO_BYBIT_2STEP')throw Error('BYBIT_DEMO_TRIAL_ONLY');
 if(instant&&rules.account_stage!=='FUNDED')throw Error('INSTANT_DEMO_STAGE_REQUIRED');
 const mode=instant?'PROP_INSTANT':demoPropMode(rules);
 const allowed=new Set(demoPropChoices(mode).map(x=>x.id));
 if(!Array.isArray(ids)||!ids.length||ids.length>5||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||!allowed.has(id)))throw Error('DEMO_STRATEGY_SELECTION_REQUIRED');
 return {...rules,demo_strategy_ids:[...ids],demo_product:instant?'INSTANT':'TWO_STEP',
  ...(instant?{daily_loss_guard:-.025,static_floor_guard:-.045,risk_per_trade:.0035,sprint_risk:null,payout_harvest:{mid_month:.03,month_end_min:.03},max_concurrent:2}:{}),
 };
}
export function allowsDemoPropSignal(a:any,signal:any){
 const r=a.policy_overrides?.approved_prop_rules,ids=r?.demo_strategy_ids,engine=String(signal?.engine??'');
 const old=(CELL47_ENGINES as readonly string[]).includes(engine);
 if(!Array.isArray(ids))return old;
 if(a.provider!=='bybit'||a.environment!=='demo'||r.firm_profile!=='HYRO_BYBIT_2STEP')return false;
 if(old)return ids.includes(CELL47_DEMO_BASE);
 const rule=demoCustomRule(engine);
 return !!rule&&ids.includes(engine)&&rule.mode===demoPropMode(r)&&rule.symbols.includes(signal.symbol)&&(CELL47_SYMBOLS as readonly string[]).includes(signal.symbol);
}
export function trialRiskCeiling(a:any,signal:any,requested:number){
 const r=a.policy_overrides?.approved_prop_rules;
 if(!allowsDemoPropSignal(a,signal))return 0;
 const custom=demoCustomRule(String(signal.engine));
 const mode=demoPropMode(r);
 const cap=mode==='PROP_INSTANT'?.0035:mode==='PROP_FUNDED'?.005:.0125;
 return r.demo_product==='INSTANT'||custom?Math.min(requested,cap):requested;
}
