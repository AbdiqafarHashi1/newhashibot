/** Account-scoped Cell47 selection. Availability does not certify performance.
 * Old Cell47 profiles without explicit selection retain their original portfolio.
 */
import {CELL47_ENGINES,CELL47_SYMBOLS} from './cell47-profile.ts';
import {CUSTOM_CRYPTO_RULES,customCryptoRule,type CustomCryptoMode} from './crypto-custom-strategies.ts';
import {CUSTOM_CRYPTO_PROFILES,customCryptoProfile} from './crypto-custom-mode-v2.ts';
import {isHyroInstantRules} from './hyro-instant-program.ts';
export const CELL47_DEMO_BASE='CELL47_ORIGINAL';
/** Constructed by the authenticated service endpoint, never from request JSON. */
export type Cell47SelectionAuthority={actorAuthorized:boolean};
export const demoCustomRule=(id:string)=>customCryptoRule(id)??customCryptoProfile(id);
export function demoPropMode(r:any):CustomCryptoMode{return isHyroInstantRules(r)||r?.demo_product==='INSTANT'?'PROP_INSTANT':r?.account_stage==='FUNDED'?'PROP_FUNDED':'PROP_EVALUATION';}
export function demoPropChoices(mode:CustomCryptoMode){
 if(mode==='PERSONAL')return [];
 return [...CELL47_ENGINES.map(id=>({id,label:id.replaceAll('_',' ')})),...CUSTOM_CRYPTO_RULES.filter(r=>r.mode===mode).map(r=>({id:r.id,label:r.label+' · fixed target'})),...CUSTOM_CRYPTO_PROFILES.filter(r=>r.mode===mode).map(r=>({id:r.id,label:r.label+' · partial target'}))];
}
export function validateDemoPropSelection(account:any,rules:any,ids:unknown,instant=false,actor?:string,authority?:Cell47SelectionAuthority){
 const provider=String(account.provider).toUpperCase(),actual=isHyroInstantRules(rules),bybit=provider==='BYBIT'&&account.environment==='demo'&&(rules.firm_profile==='HYRO_BYBIT_2STEP'||actual);
 const mt5=provider==='MT5_PROP'&&['demo','live'].includes(account.environment)&&['CFT_2STEP','BRIGHT_2STEP'].includes(rules.firm_profile);
 if(!account.id||!account.customer_id||!actor||(actor!==account.customer_id&&authority?.actorAuthorized!==true))throw Error('CELL47_AUTHORIZED_ACCOUNT_SELECTION_REQUIRED');
 if(!bybit&&!mt5||instant&&(!bybit||actual))throw Error('CELL47_PROVIDER_STRATEGY_SCOPE_REQUIRED');
 if(instant&&rules.account_stage!=='FUNDED')throw Error('INSTANT_DEMO_STAGE_REQUIRED');
 const mode=instant?'PROP_INSTANT':demoPropMode(rules);
 const allowed=new Set(mt5?[...CELL47_ENGINES]:demoPropChoices(mode).map(x=>x.id));
 if(!Array.isArray(ids)||!ids.length||ids.length>7||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||!allowed.has(id)))throw Error('DEMO_STRATEGY_SELECTION_REQUIRED');
 return {...rules,strategy_lineup:[...ids],strategy_selection:{schema:'cell47-account-selection/v1',customer_id:account.customer_id,execution_account_id:account.id,
  provider,environment:account.environment,mode,selected_by:actor,availability_authority:'OWNER_APPROVED_EXTERNAL_TEST'},...(!actual?{demo_product:instant?'INSTANT':'TWO_STEP'}:{}),
  ...(instant?{daily_loss_guard:-.025,static_floor_guard:-.045,risk_per_trade:.0035,sprint_risk:null,payout_harvest:{mid_month:.03,month_end_min:.03},max_concurrent:2}:{}),
 };
}
export function currentCell47SelectionScope(a:any,r:any){
 const s=r?.strategy_selection;
 return !!s&&s.schema==='cell47-account-selection/v1'&&s.customer_id===a.customer_id&&s.execution_account_id===a.id&&s.provider===String(a.provider).toUpperCase()
  &&s.environment===a.environment&&s.mode===demoPropMode(r)&&typeof s.selected_by==='string'&&!!s.selected_by&&s.availability_authority==='OWNER_APPROVED_EXTERNAL_TEST';
}
export function allowsDemoPropSignal(a:any,signal:any){
 const r=a.policy_overrides?.approved_prop_rules,engine=String(signal?.engine??'');
 const ids=Array.isArray(r?.strategy_lineup)?r.strategy_lineup:CELL47_ENGINES;
 if(!ids.includes(engine))return false;
 if(r?.strategy_selection&&!currentCell47SelectionScope(a,r))return false;
 if((r?.custom_demo_owner||r?.demo_product==='INSTANT')&&!currentCell47SelectionScope(a,r)&&(a.provider!=='bybit'||a.environment!=='demo'||r?.firm_profile!=='HYRO_BYBIT_2STEP'||r?.custom_demo_owner!==a.customer_id))return false;
 if((CELL47_ENGINES as readonly string[]).includes(engine))return true;
 if(String(a.provider).toUpperCase()!=='BYBIT'||a.environment!=='demo'||(r?.firm_profile!=='HYRO_BYBIT_2STEP'&&!isHyroInstantRules(r))||(!currentCell47SelectionScope(a,r)&&r?.custom_demo_owner!==a.customer_id))return false;
 const rule=demoCustomRule(engine);
 return !!rule&&rule.mode===demoPropMode(r)&&rule.symbols.includes(signal.symbol)&&(CELL47_SYMBOLS as readonly string[]).includes(signal.symbol)&&signal.custom_version===engine&&signal.fillRelative===false;
}
export function trialRiskCeiling(a:any,signal:any,requested:number){
 const r=a.policy_overrides?.approved_prop_rules;
 if(!allowsDemoPropSignal(a,signal))return 0;
 const custom=demoCustomRule(String(signal.engine));
 const mode=demoPropMode(r);
 const cap=mode==='PROP_INSTANT'?.0035:mode==='PROP_FUNDED'?.005:.0125;
 return r.demo_product==='INSTANT'||custom?Math.min(requested,cap):requested;
}
/** Bybit sandbox emulation only. It is NOT a purchased Hyro Instant contract.
 * The daily balance anchor is the existing observed-account tracker; retain
 * stricter internal guards and do not claim official payout eligibility.
 */
export function isInstantDemo(a:any){
 const r=a.policy_overrides?.approved_prop_rules;
 return String(a.provider).toUpperCase()==='BYBIT'&&a.environment==='demo'&&r?.firm_profile==='HYRO_BYBIT_2STEP'&&r.account_stage==='FUNDED'&&r.demo_product==='INSTANT'&&(currentCell47SelectionScope(a,r)||r.custom_demo_owner===a.customer_id)&&Array.isArray(r.strategy_lineup);
}
export function instantDemoDecision(s:{equity:number;balance:number;startingBalance:number;dayOpenBalance:number;pendingEntries:number;grossNotional:number;recentClosed:{net:number;closedAt:number}[];now:number}){
 if(![s.equity,s.balance,s.startingBalance,s.dayOpenBalance,s.grossNotional].every(Number.isFinite)||Math.min(s.equity,s.balance,s.startingBalance,s.dayOpenBalance)<=0||s.grossNotional<0)throw Error('INSTANT_DEMO_EVIDENCE_REQUIRED');
 const d=(action:'ENTER'|'HOLD'|'FLATTEN',reason:string)=>({action,reason,risk:.0035,reduced:false});
 if(s.equity<=s.startingBalance*.955)return d('FLATTEN','STATIC_GUARD');
 if(s.equity<=s.dayOpenBalance-.025*s.startingBalance)return d('FLATTEN','DAILY_LOSS_GUARD');
 if(Math.min(s.balance,s.equity)>=s.startingBalance*1.03)return d('FLATTEN','INSTANT_DEMO_TARGET');
 if(s.pendingEntries>0)return d('HOLD','RECONCILIATION_PENDING');
 const recent=[...s.recentClosed].sort((a,b)=>b.closedAt-a.closedAt).slice(0,3);
 if(recent.length===3&&recent.every(x=>x.net<0)&&s.now-recent[0].closedAt<48*3600000)return d('HOLD','INSTANT_DEMO_COOLDOWN');
 // Conservative full-notional-as-margin bound for an isolated demo. No
 // assumptions about leverage or provider-specific margin discounts.
 if(s.grossNotional>.25*s.startingBalance)return d('FLATTEN','INSTANT_DEMO_EXPOSURE_LIMIT');
 if(s.grossNotional>=.25*s.startingBalance)return d('HOLD','INSTANT_DEMO_EXPOSURE_LIMIT');
 return d('ENTER','INSTANT_DEMO_ENTRY');
}
export function instantDemoRisk(s:{equity:number;startingBalance:number;dayOpenBalance:number;openStopRiskCash:number},requested:number){
 if(![s.equity,s.startingBalance,s.dayOpenBalance,s.openStopRiskCash,requested].every(Number.isFinite)||s.equity<=0||s.startingBalance<=0||s.dayOpenBalance<=0||s.openStopRiskCash<0)return 0;
 return Math.max(0,Math.min(.0035,requested,(.9*Math.min(s.equity-.955*s.startingBalance,s.equity-s.dayOpenBalance+.025*s.startingBalance)-s.openStopRiskCash)/s.equity));
}
