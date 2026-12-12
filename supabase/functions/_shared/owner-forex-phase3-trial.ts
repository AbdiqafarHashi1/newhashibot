/** Private owner testing authority. No measured release or profitability claim. */
import {executionEntryDefinitions,phase3ForexRules,isRetiredPhase3Forex,executionCandidateModeAllowed} from './execution-entry-strategies.ts';
import {stableFingerprint,type StrategyPlan} from './strategy-plan.ts';

export const OWNER_FOREX_PHASE3_TRIAL='OWNER_FOREX_PHASE3_TRIAL' as const;
export const OWNER_FOREX_TRIAL_SCHEMA='owner-forex-phase3-trial/v1' as const;
export const OWNER_FOREX_TRIAL_MAX_DAYS=30;
export const OWNER_FOREX_TRIAL_ENTRY_WINDOW_MS=90_000;
export const OWNER_FOREX_TRIAL_QUOTE_AGE_MS=30_000;
const DAY=86_400_000;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const modes=['PERSONAL','PROP_EVALUATION','PROP_FUNDED','PROP_INSTANT'];
const stamp=(value:unknown)=>typeof value==='number'?value:Date.parse(String(value??''));
const finite=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value);
const encoded=(v:any):string=>v&&typeof v==='object'?Array.isArray(v)?`[${v.map(encoded).join(',')}]`:`{${Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+encoded(v[k])).join(',')}}`:JSON.stringify(v)??'undefined';
const same=(a:unknown,b:unknown)=>encoded(a)===encoded(b);
const width=(tf:string)=>{const m=/^(\d+)(m|h|d)$/.exec(tf);return m?Number(m[1])*({m:60_000,h:3_600_000,d:DAY}[m[2]]??0):0;};

export type OwnerForexFrozenStrategy={id:string;version:string;symbols:string[];timeframes:string[];minScore:number;minRiskReward:number;maxBarsInTrade:number;parameters:{entry_engine_version:1}};
export type OwnerForexTrialProfile={
 schema:typeof OWNER_FOREX_TRIAL_SCHEMA;bundle:typeof OWNER_FOREX_PHASE3_TRIAL;
 customer_id:string;execution_account_id:string;provider_account_identity:string;provider:string;environment:string;account_mode:string;
 policy_version:string;profile_revision:string;authorized_by:string;authorized_at:string;expires_at:string;risk_pct:number;strategies:OwnerForexFrozenStrategy[];
};
export type OwnerForexTrialConfirmation={
 schema:'owner-forex-trial-confirmation/v1';reason:'broker_closed_bar_and_quote';confirmed_at:string;
 price:number;bid:number;ask:number;quote_observed_at:string;source:string;feed_identity:string;data_account_id:string;bridge_id:string;broker_symbol:string;
 symbol:string;timeframe:string;bar_open_time:string;bar_close_time:string;bar_close_price:number;signal_id?:string;
};
export type OwnerForexTrialEligibility={
 version:'owner-forex-trial-admission/v1';decision:'ELIGIBLE';reasonCodes:readonly ['OWNER_AUTHORIZED_FORWARD_TRIAL'];
 product:'FOREX_PERSONAL'|'FOREX_PROP';market:'FOREX';qualifiedSetId:null;qualifiedSetVersion:null;
 configId:string;configVersion:string;pinnedStrategyParameters:Readonly<Record<string,number>>;signalPolicyVersion:null;
};

export function ownerForexTrialAccountEligible(account:any){
 const provider=String(account?.provider).toUpperCase();
 return ['MT5_PERSONAL','MT5_PROP'].includes(provider)&&['demo','live'].includes(account?.environment)&&
  modes.includes(account?.account_mode)&&(provider==='MT5_PERSONAL'?account.account_mode==='PERSONAL':account.account_mode!=='PERSONAL');
}
export function ownerForexTrialRiskCeiling(account:any){
 if(!ownerForexTrialAccountEligible(account))return 0;
 return (account.environment==='live'||account.account_mode==='PROP_INSTANT') ? .25 : account.account_mode==='PERSONAL'?2:.5;
}
export function ownerForexTrialChoices(account:any){
 if(!ownerForexTrialAccountEligible(account))return [];
 const rules=phase3ForexRules();
 return executionEntryDefinitions().flatMap(d=>{
  const r=rules.find(r=>r.id===d.id);
  if(!r||isRetiredPhase3Forex(d.id)||!executionCandidateModeAllowed(d.id,account.account_mode))return [];
  const frozen_strategy:OwnerForexFrozenStrategy={id:d.id,version:d.version,symbols:[...d.config.allowed_symbols],timeframes:[...d.config.allowed_timeframes],minScore:d.config.min_score,minRiskReward:d.config.min_rr,maxBarsInTrade:d.config.max_bars_in_trade,parameters:{entry_engine_version:1}};
  return [{id:d.id,label:r.label,market:'FOREX' as const,frozen_strategy}];
 });
}

/** Used by the authenticated UI action; SQL independently pins and stamps it. */
export function validateOwnerForexTrial(account:any,actor:{id:string;role:string},ids:unknown,risk:unknown,expiresAt:unknown,now=Date.now()){
 if(actor.role!=='admin'||actor.id!==account?.customer_id||!ownerForexTrialAccountEligible(account))throw Error('OWNER_FOREX_ADMIN_ACCOUNT_REQUIRED');
 if(!account.id||!account.provider_account_identity||!account.policy_version)throw Error('OWNER_FOREX_BOUND_POLICY_REQUIRED');
 const choices=ownerForexTrialChoices(account);
 if(!Array.isArray(ids)||!ids.length||ids.length>choices.length||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||!choices.some(c=>c.id===id)))throw Error('OWNER_FOREX_STRATEGY_SELECTION_REQUIRED');
 if(!finite(risk)||risk<.01||risk>ownerForexTrialRiskCeiling(account))throw Error('OWNER_FOREX_TRIAL_RISK_LIMIT');
 const until=stamp(expiresAt);
 if(!Number.isFinite(until)||until<=now||until>now+OWNER_FOREX_TRIAL_MAX_DAYS*DAY)throw Error('OWNER_FOREX_TRIAL_FINITE_EXPIRY_REQUIRED');
 return {schema:OWNER_FOREX_TRIAL_SCHEMA,bundle:OWNER_FOREX_PHASE3_TRIAL,risk_pct:risk,expires_at:new Date(until).toISOString(),strategies:[...ids].sort().map(id=>choices.find(c=>c.id===id)!.frozen_strategy)};
}

/** Current server-persisted profile only; this does not itself start an account. */
export function ownerForexTrialProfile(account:any,now=Date.now()):OwnerForexTrialProfile|null{
 const p=account?.policy_overrides?.owner_forex_phase3_trial;
 if(!p||p.schema!==OWNER_FOREX_TRIAL_SCHEMA||p.bundle!==OWNER_FOREX_PHASE3_TRIAL||!ownerForexTrialAccountEligible(account))return null;
 if(p.customer_id!==account.customer_id||p.execution_account_id!==account.id||p.provider_account_identity!==account.provider_account_identity||p.provider!==String(account.provider).toUpperCase()||p.environment!==account.environment||p.account_mode!==account.account_mode||!account.policy_version||p.policy_version!==account.policy_version||p.authorized_by!==account.customer_id||!uuid.test(p.profile_revision??''))return null;
 const authorized=stamp(p.authorized_at),until=stamp(p.expires_at);
 if(!Number.isFinite(authorized)||authorized>now||!Number.isFinite(until)||until<=now||until<=authorized||until>authorized+OWNER_FOREX_TRIAL_MAX_DAYS*DAY||!finite(p.risk_pct)||p.risk_pct<.01||p.risk_pct>ownerForexTrialRiskCeiling(account))return null;
 const choices=ownerForexTrialChoices(account);
 if(!Array.isArray(p.strategies)||!p.strategies.length||new Set(p.strategies.map((s:any)=>s?.id)).size!==p.strategies.length||p.strategies.some((s:any)=>!same(s,choices.find(c=>c.id===s?.id)?.frozen_strategy)))return null;
 return p;
}

export function ownerForexTrialProvenance(p:OwnerForexTrialProfile){
 return {bundle:OWNER_FOREX_PHASE3_TRIAL,customer_id:p.customer_id,execution_account_id:p.execution_account_id,profile_revision:p.profile_revision,provider_account_identity:p.provider_account_identity,environment:p.environment,account_mode:p.account_mode};
}

/** Rechecks private admission and observed entry evidence before ordinary AccountBrain. */
export function assertOwnerForexTrialLineage(evidence:any,at:number|string=Date.now()):{profileRevision:string;riskPct:number;eligibility:OwnerForexTrialEligibility}{
 const now=stamp(at),account=evidence?.account,p=ownerForexTrialProfile(account,now),s=evidence?.signal,plan=evidence?.strategy_plan as StrategyPlan|undefined;
 if(!Number.isFinite(now)||!p||evidence.owner_trial_permitted!==true||evidence.owner_trial_profile&&!same(evidence.owner_trial_profile,p))throw Error('CURRENT_OWNER_FOREX_TRIAL_REQUIRED');
 const frozen=p.strategies.find(x=>x.id===s?.strategy_id);
 if(!frozen||s?.source!=='owner_trial'||s.customer_id!==p.customer_id||s.execution_account_id!==p.execution_account_id||s.profile_revision!==p.profile_revision||s.strategy_version!==frozen.version||s.market_type!=='forex'||!frozen.symbols.includes(s.symbol)||!frozen.timeframes.includes(s.timeframe))throw Error('OWNER_FOREX_SIGNAL_SCOPE_MISMATCH');
 if(!plan||plan.identity.strategy_id!==s.strategy_id||plan.identity.strategy_version!==s.strategy_version||plan.identity.certification_status!=='RESEARCH'||plan.identity.publication_mode!=='SHADOW'||plan.provenance.measured_release_id!=null||!same(plan.provenance.owner_trial,ownerForexTrialProvenance(p))||!same(plan.provenance.evaluated_parameters,frozen.parameters)||plan.market_context.symbol!==s.symbol||plan.market_context.timeframe!==s.timeframe||!plan.decision.qualified||plan.decision.action!==String(s.direction).toUpperCase())throw Error('OWNER_FOREX_PLAN_LINEAGE_MISMATCH');
 const definition=executionEntryDefinitions().find(d=>d.id===frozen.id)!;
 const expectedConfiguration={...definition.config,params:frozen.parameters,config_source:`owner_trial:${p.profile_revision}`};
 if(plan.provenance.config_hash!==stableFingerprint(expectedConfiguration)||plan.risk_proposal.maximum_holding?.bars!==frozen.maxBarsInTrade||plan.risk_proposal.maximum_holding?.timeframe!==s.timeframe||plan.entry_plan.zone?.low!==s.entry_low||plan.entry_plan.zone?.high!==s.entry_high||plan.risk_proposal.initial_stop!==s.stop_loss||plan.risk_proposal.tp1!==s.tp1||plan.risk_proposal.tp2!==s.tp2||s.grade!=='A'||!finite(s.confidence_score)||s.confidence_score<frozen.minScore)throw Error('OWNER_FOREX_FROZEN_CONFIGURATION_MISMATCH');
 const c=evidence.owner_trial_confirmation as OwnerForexTrialConfirmation|undefined,created=stamp(s.created_at),expires=stamp(s.expires_at),w=width(s.timeframe);
 if(!c||c.schema!=='owner-forex-trial-confirmation/v1'||c.reason!=='broker_closed_bar_and_quote'||c.signal_id&&c.signal_id!==s.id||c.symbol!==s.symbol||c.timeframe!==s.timeframe||!c.feed_identity||!c.data_account_id||!c.bridge_id||!c.broker_symbol||c.source!==`mt5_hashibridge:${c.feed_identity}`||plan.provenance.market_data_source!==c.source||plan.provenance.candle_boundary.closed_only!==true||plan.provenance.candle_boundary.last_open_time!==c.bar_open_time)throw Error('OWNER_FOREX_NATIVE_CONFIRMATION_REQUIRED');
 const closed=stamp(c.bar_close_time),opened=stamp(c.bar_open_time),quoted=stamp(c.quote_observed_at),confirmed=stamp(c.confirmed_at);
 if(!w||![created,expires,opened,closed,quoted,confirmed].every(Number.isFinite)||s.status!=='active'||closed!==opened+w||closed>created||created>now||now>=expires||expires>closed+OWNER_FOREX_TRIAL_ENTRY_WINDOW_MS||expires>stamp(p.expires_at)||stamp(plan.entry_plan.expires_at)!==expires||stamp(plan.provenance.evaluated_at)!==created||confirmed<created||confirmed>now||quoted<closed||quoted>confirmed||confirmed-quoted>OWNER_FOREX_TRIAL_QUOTE_AGE_MS||now-quoted>OWNER_FOREX_TRIAL_QUOTE_AGE_MS||!finite(c.bar_close_price)||c.bar_close_price!==s.entry_low)throw Error('OWNER_FOREX_ENTRY_EVIDENCE_STALE');
 assertOwnerForexQuoteGeometry(s,c,frozen.minRiskReward);
 return {profileRevision:p.profile_revision,riskPct:p.risk_pct,eligibility:{version:'owner-forex-trial-admission/v1',decision:'ELIGIBLE',reasonCodes:['OWNER_AUTHORIZED_FORWARD_TRIAL'],product:p.account_mode==='PERSONAL'?'FOREX_PERSONAL':'FOREX_PROP',market:'FOREX',qualifiedSetId:null,qualifiedSetVersion:null,configId:`owner_trial:${p.execution_account_id}:${frozen.id}`,configVersion:p.profile_revision,pinnedStrategyParameters:Object.freeze({...frozen.parameters}),signalPolicyVersion:null}};
}

/** A close-confirmed setup may not chase a displaced quote or absorb a large spread. */
export function assertOwnerForexQuoteGeometry(s:any,c:Pick<OwnerForexTrialConfirmation,'bid'|'ask'|'price'>,minimumReward:number){
 const side=s.direction==='buy'?1:s.direction==='sell'?-1:0;
 if(!side||![s.entry_low,s.entry_high,s.stop_loss,s.tp1,s.tp2,c.bid,c.ask,c.price].every(v=>finite(v)&&v>0)||c.ask<c.bid||c.price!==(side===1?c.ask:c.bid))throw Error('OWNER_FOREX_QUOTE_GEOMETRY_REQUIRED');
 const distance=side*(s.entry_low-s.stop_loss),actualRisk=side*(c.price-s.stop_loss),actualReward=side*(s.tp2-c.price);
 if(!(distance>0&&actualRisk>0&&actualReward/actualRisk>=minimumReward)||Math.abs(c.price-s.entry_low)>.15*distance||c.ask-c.bid>.1*distance)throw Error('OWNER_FOREX_QUOTE_MOVED_OR_SPREAD_WIDE');
}
