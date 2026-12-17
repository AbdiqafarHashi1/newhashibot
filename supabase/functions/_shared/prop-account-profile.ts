import {internalDemoPropForAccount} from './internal-demo-prop.ts';
import {validateDemoPropSelection,type Cell47SelectionAuthority} from './cell47-demo-engine-selection.ts';
import {CELL47_BUNDLE,cell47Selection} from "./cell47-profile.ts";
import {PROP_SERVICE_MAX_INITIAL_USD} from './prop-service-limits.ts';
import {HYRO_INSTANT_PRESET,HYRO_INSTANT_PROGRAM,HYRO_INSTANT_VERSION} from './hyro-instant-program.ts';
import {FTMO_SWING_PROGRAM,isFtmoSwingRules,FTMO_SWING_SOURCE,PHASE3_PROP_ACCOUNT_SCHEMA,isSourceBoundPhase3PropRules} from './prop-program.ts';
/** Owner-approved firm constraints. No inferred firm rules, reset clock or breach status. */
export function validatePropAccountProfile(value:any){
 if(value?.schema_version===PHASE3_PROP_ACCOUNT_SCHEMA){
  if(!isSourceBoundPhase3PropRules(value))throw Error('MATCHING_PHASE3_PROP_PROGRAM_TERMS_REQUIRED');
  if(!Number.isFinite(value.initial_balance)||value.initial_balance<=0||!Number.isFinite(value.account_size_usd)||value.account_size_usd<=0)throw Error('PROP_RULE_LIMIT_REQUIRED');
  if(!Number.isInteger(value.current_trading_days)||value.current_trading_days<0||!['HEALTHY','WARNING','BREACHED'].includes(value.breach_status))throw Error('PROP_RULE_STATUS_REQUIRED');
  if(!['MT4','MT5'].includes(value.automation_platform)||typeof value.ea_entitlement_verified!=='boolean'||typeof value.automation_permitted!=='boolean')throw Error('PROP_RULE_AUTOMATION_FACTS_REQUIRED');
  // BROKER_SERVER is resolved against authenticated offset observations; it is
  // not an IANA timezone and must never be passed to Intl.DateTimeFormat.
  if(value.reset_timezone!=='BROKER_SERVER'){
   try{new Intl.DateTimeFormat('en',{timeZone:value.reset_timezone}).format()}catch{throw Error('PROP_RESET_TIMEZONE_REQUIRED')}
  }
  if(typeof value.reset_timezone!=='string'||!value.reset_timezone)throw Error('PROP_RESET_TIMEZONE_REQUIRED');
  return value;
 }
 if(!value||value.schema_version!=='prop-account-rules/v1'||!String(value.firm_name??'').trim()||!String(value.source_reference??'').trim()||!['CONSERVATIVE_OBSERVED_HIGH_WATER','FTMO_2STEP_STATIC_INITIAL'].includes(value.drawdown_model))throw Error('APPROVED_PROP_RULE_SOURCE_REQUIRED');
 if(value.drawdown_model==='FTMO_2STEP_STATIC_INITIAL'&&(value.program_id!==FTMO_SWING_PROGRAM||!isFtmoSwingRules(value)||value.reset_timezone!=='Europe/Prague'||value.source_reference!==FTMO_SWING_SOURCE))throw Error('STATIC_PROP_PROGRAM_TERMS_REQUIRED');
 for(const key of ['initial_balance','daily_loss_cap_pct','total_loss_cap_pct'])if(typeof value[key]!=='number'||!Number.isFinite(value[key])||value[key]<=0||(key!=='initial_balance'&&value[key]>100))throw Error('PROP_RULE_LIMIT_REQUIRED');
 if(value.initial_balance>PROP_SERVICE_MAX_INITIAL_USD)throw Error('PROP_SERVICE_MAX_INITIAL_USD_25000');
 for(const key of ['news_trading_allowed','weekend_holding_allowed'])if(typeof value[key]!=='boolean')throw Error('PROP_RULE_PERMISSION_REQUIRED');
 if(!Number.isInteger(value.min_trading_days)||value.min_trading_days<0||!Number.isInteger(value.current_trading_days)||value.current_trading_days<0||!['HEALTHY','WARNING','BREACHED'].includes(value.breach_status))throw Error('PROP_RULE_STATUS_REQUIRED');
 try{new Intl.DateTimeFormat('en',{timeZone:value.reset_timezone}).format()}catch{throw Error('PROP_RESET_TIMEZONE_REQUIRED')}
 if(typeof value.reset_timezone!=='string'||!value.reset_timezone)throw Error('PROP_RESET_TIMEZONE_REQUIRED');
 if(value.program_id!==undefined&&(value.program_id!==FTMO_SWING_PROGRAM||!isFtmoSwingRules(value)||value.reset_timezone!=='Europe/Prague'||value.source_reference!==FTMO_SWING_SOURCE))throw Error('MATCHING_PROP_PROGRAM_TERMS_REQUIRED');
 if(value.funded_profit_behavior!==undefined&&!['CONTINUE_TRADING','STOP_AT_TARGET'].includes(value.funded_profit_behavior))throw Error('PROP_FUNDED_BEHAVIOR_REQUIRED');
 if(value.funded_profit_target_pct!==undefined&&![2,3,5].includes(value.funded_profit_target_pct))throw Error('PROP_FUNDED_TARGET_REQUIRED');
 for(const key of ['payout_wait_days_initial','payout_wait_days_repeat'])if(value[key]!==undefined&&(!Number.isInteger(value[key])||value[key]<1||value[key]>60))throw Error('PROP_PAYOUT_WAIT_REQUIRED');
 if(value.program_id===FTMO_SWING_PROGRAM&&((value.payout_wait_days_initial??14)!==14||(value.payout_wait_days_repeat??14)!==14))throw Error('MATCHING_PROP_PROGRAM_PAYOUT_TERMS_REQUIRED');
 return value;
}
export function approvedPropAccountProfile(account:any){
 const internal=internalDemoPropForAccount(account);if(internal)return internal;
 const p=validatePropAccountProfile(account.policy_overrides?.approved_prop_rules);
 if(p.program_id===FTMO_SWING_PROGRAM&&p.min_trading_days!==(account.account_mode==='PROP_FUNDED'?0:4))throw Error('PROP_PROGRAM_PHASE_MISMATCH');
 if(p.schema_version===PHASE3_PROP_ACCOUNT_SCHEMA){
  const mode=p.program_phase==='INSTANT'?'PROP_INSTANT':p.program_phase==='FUNDED'?'PROP_FUNDED':'PROP_EVALUATION';
  if(account.provider!=='MT5_PROP'||account.account_mode!==mode||
   (mode==='PROP_EVALUATION'&&p.program_phase!==(account.policy_overrides?.prop_setup?.phase??'CHALLENGE')))throw Error('PROP_PROGRAM_PHASE_MISMATCH');
 }

 if(p.customer_id!==account.customer_id||p.execution_account_id!==account.id||p.policy_version!==account.policy_version||!p.approved_by||!Number.isFinite(Date.parse(p.approved_at)))throw Error('PROP_RULE_APPROVAL_SCOPE_REQUIRED');
 return p;
}

export function buildCell47AccountSelection(account:any, preset:unknown, stage:unknown, initial:unknown, lineup?:unknown, actor?:string, instant=false,authority?:Cell47SelectionAuthority){
 if(preset==='PERSONAL'){
  if(account.account_mode!=='PERSONAL')throw Error('CELL47_PERSONAL_ACCOUNT_REQUIRED');
  return {firm_profile:'PERSONAL'};
 }
 const {firm,accountStage,profile}=cell47Selection(preset,stage);
 const provider=String(account.provider).toUpperCase();
 if((profile.adapter==='MT5_BRIDGE'&&provider!=='MT5_PROP')||(profile.adapter==='BYBIT_API'&&(provider!=='BYBIT'||!['demo','live'].includes(account.environment))))throw Error('CELL47_PROVIDER_MISMATCH');
 if(typeof initial!=='number'||!Number.isFinite(initial)||initial<=0||initial>PROP_SERVICE_MAX_INITIAL_USD)throw Error('CELL47_STAGE_STARTING_BALANCE_REQUIRED');
 if(firm===HYRO_INSTANT_PRESET&&(account.environment!=='demo'||accountStage!=='FUNDED'||instant))throw Error('HYRO_INSTANT_PROGRAM_SCOPE_REQUIRED');
 const base={schema_version:'crypto-prop-account-rules/v1',bundle:CELL47_BUNDLE,firm_profile:firm,account_stage:accountStage,
  initial_balance:initial,reset_timezone:'UTC',preset_version:'cell47/v1',adapter:profile.adapter,evaluation_target:profile.target[accountStage]??null,
  risk_per_trade:profile.risk[accountStage],sprint_risk:profile.sprint[accountStage]??null,sprint_trigger:.02,
  daily_loss_guard:profile.dailyLoss,static_floor_guard:profile.staticLoss,max_concurrent:profile.slots,
  daily_profit_cap:profile.profitCap[accountStage]??null, funded_throttle:profile.throttle,
  loss_cooldown:accountStage==='FUNDED'?{consecutive_losses:3,hours:48}:null,payout_harvest:profile.harvest,
  provider_rules:profile.providerRules??null,
  ...(firm===HYRO_INSTANT_PRESET?{schema_version:'crypto-prop-account-rules/v2',provider_program_id:HYRO_INSTANT_PROGRAM,provider_program_version:HYRO_INSTANT_VERSION,program_mode:'PROP_INSTANT'}:{})};
 if(lineup!==undefined||instant)return validateDemoPropSelection(account,base,lineup,instant,actor,authority);
 return base;
}

