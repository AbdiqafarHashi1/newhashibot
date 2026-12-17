/** HashiBot's own rehearsal rules. These never represent a firm's account or terms. */
export const INTERNAL_DEMO_PROP_SCHEMA='internal-demo-prop/v1';
export const INTERNAL_DEMO_PROP_SOURCE='internal:hashibot-demo-prop/v1';
export const INTERNAL_DEMO_PROP_PRESETS={HASHIBOT_DEMO_BYBIT_PROP:'Internal Prop rehearsal · Bybit demo',HASHIBOT_DEMO_MT5_PROP:'Internal Prop rehearsal · MT5 demo'} as const;
export type InternalDemoPhase='PHASE_1'|'PHASE_2'|'FUNDED'|'INSTANT';
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const positive=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>0;
const text=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>0;
export const internalDemoPreset=(provider:string)=>provider.toUpperCase()==='BYBIT'?'HASHIBOT_DEMO_BYBIT_PROP':'HASHIBOT_DEMO_MT5_PROP';
export const internalDemoMode=(phase:InternalDemoPhase)=>phase==='INSTANT'?'PROP_INSTANT':phase==='FUNDED'?'PROP_FUNDED':'PROP_EVALUATION';
export const internalDemoPolicyId=(provider:string,mode:string)=>`pol_internal_demo_${provider.toLowerCase()}_${mode.toLowerCase()}_v1`;
export function internalDemoLimits(phase:InternalDemoPhase){
 return {dailyLossPct:phase==='INSTANT'?1.5:2,totalLossPct:phase==='INSTANT'?4.5:5,riskPct:.25,portfolioRiskPct:.5,maximumPositions:2,targetPct:phase==='PHASE_1'?8:phase==='PHASE_2'?5:null,minimumTradingDays:phase==='PHASE_1'||phase==='PHASE_2'?2:0,harvestTargetPct:3};
}
export function isInternalDemoPropRules(r:unknown):boolean{
 if(!object(r)||r.schema_version!==INTERNAL_DEMO_PROP_SCHEMA||r.source_kind!=='INTERNAL_REHEARSAL'||r.firm_issued!==false||r.source_reference!==INTERNAL_DEMO_PROP_SOURCE||r.environment!=='DEMO'||!['BYBIT','MT5_PROP'].includes(r.provider)||r.program_id!==internalDemoPreset(r.provider)||r.firm_profile!==r.program_id||!['PHASE_1','PHASE_2','FUNDED','INSTANT'].includes(r.account_stage)||!text(r.profile_revision)||r.profile_version!=='1.0.0')return false;
 const l=internalDemoLimits(r.account_stage);
 return positive(r.initial_balance)&&r.initial_balance<=25000&&r.daily_loss_cap_pct===l.dailyLossPct&&r.total_loss_cap_pct===l.totalLossPct&&r.profit_target_pct===l.targetPct&&r.min_trading_days===l.minimumTradingDays&&r.current_trading_days===0&&r.reset_timezone==='UTC'&&r.drawdown_model==='CONSERVATIVE_OBSERVED_HIGH_WATER'&&r.breach_status==='HEALTHY'&&r.news_trading_allowed===(r.provider==='BYBIT')&&r.weekend_holding_allowed===(r.provider==='BYBIT')&&text(r.execution_account_id)&&text(r.customer_id)&&r.approved_by===r.customer_id&&Number.isFinite(Date.parse(r.approved_at))&&text(r.provider_account_identity)&&r.policy_version==='1.0.0';
}
export function internalDemoPropForAccount(a:any):Record<string,any>|null{
 const r=a?.policy_overrides?.approved_prop_rules;
 if(r?.schema_version!==INTERNAL_DEMO_PROP_SCHEMA)return null;
 if(!isInternalDemoPropRules(r)||String(a.environment).toUpperCase()!=='DEMO'||String(a.provider).toUpperCase()!==r.provider||a.id!==r.execution_account_id||a.customer_id!==r.customer_id||a.provider_account_identity!==r.provider_account_identity||a.account_mode!==internalDemoMode(r.account_stage)||a.policy_version!==r.policy_version||a.policy_profile_id!==internalDemoPolicyId(r.provider,a.account_mode)||a.policy_overrides?.ai_execution?.source!=='AI_ONLY'||a.policy_overrides.ai_execution.market!==(r.provider==='BYBIT'?'crypto':'forex'))throw Error('INTERNAL_DEMO_PROP_SCOPE_REQUIRED');
 return r;
}
export function internalDemoPhaseConfirmed(a:any,now:number):boolean{
 const r=internalDemoPropForAccount(a),p=a?.policy_overrides?.internal_demo_phase;
 return !!r&&object(p)&&p.schema==='internal-demo-phase/v1'&&p.firm_issued===false&&p.provider_confirmed===false&&p.execution_account_id===a.id&&p.customer_id===a.customer_id&&p.provider_account_identity===a.provider_account_identity&&p.environment==='DEMO'&&p.program_id===r.program_id&&p.profile_revision===r.profile_revision&&p.phase===r.account_stage&&p.policy_version===a.policy_version&&p.approved_by===a.customer_id&&text(p.receipt_id)&&Number.isFinite(Date.parse(p.observed_at))&&Date.parse(p.observed_at)<=now;
}
export function internalDemoTerms(r:Record<string,any>){
 return{sourceReference:INTERNAL_DEMO_PROP_SOURCE,profileRevision:r.profile_revision,dailyLossPct:r.daily_loss_cap_pct,totalLossPct:r.total_loss_cap_pct,targetPct:r.profit_target_pct,minimumTradingDays:r.min_trading_days,tradingDayBasis:'ENTRY_DAY' as const,profitableDayMinimumPct:null,newsTradingAllowed:r.news_trading_allowed,weekendHoldingAllowed:r.weekend_holding_allowed};
}
