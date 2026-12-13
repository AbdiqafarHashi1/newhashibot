import { propEntryMarketPermissions } from './account-execution-brain/mt5-prop-brain.ts';
import { approvedPropAccountProfile } from './prop-account-profile.ts';
import { isSourceBoundFtmoStaticRules, isSourceBoundPhase3PropRules } from './prop-program.ts';
import { phase3ContextFloors } from './phase3-prop-context.ts';
import type { AccountExecutionContext, AccountPolicy } from './account-execution-brain/types.ts';
import {isAiExecutionSelected,parseAiExecutionAccountPolicy} from './ai-execution-account-policy.ts';
import {approvedMt5AiCryptoPropProfile} from './mt5-ai-objective-evidence.ts';

/** Bind every approved term and approval revision to the account being admitted.
 * The observed context may append ledger fields, but cannot retain an older EA,
 * Standard/Swing, clock, payout-option, or breach-status approval. */
export function assertCurrentPhase3PropTerms(account:any,context:AccountExecutionContext){
  const approved=approvedPropAccountProfile(account);
  if(context.account_id!==account.id||context.user_id!==account.customer_id||context.provider!==account.provider||context.account_type!==account.account_mode||
    String(context.environment).toUpperCase()!==String(account.environment).toUpperCase()||
    !isSourceBoundPhase3PropRules(approved)||!isSourceBoundPhase3PropRules(context.prop_rules)||
    Object.entries(approved).some(([key,value])=>key!=='current_trading_days'&&JSON.stringify(context.prop_rules?.[key])!==JSON.stringify(value)))throw Error('CURRENT_PROP_LOSS_BASIS_REQUIRED');
  if(!Number.isInteger(context.prop_rules?.current_trading_days)||Number(context.prop_rules?.current_trading_days)<0)throw Error('CURRENT_PROP_OBSERVED_TRADING_DAYS_REQUIRED');
  if(approved.automation_permitted!==true||approved.program_id.startsWith('FUNDEDNEXT')&&
    (approved.ea_entitlement_verified!==true||!['MT4','MT5'].includes(approved.automation_platform)||approved.account_size_usd>=50000))throw Error('CURRENT_PHASE3_AUTOMATION_PERMISSION_REQUIRED');
  return approved;
}

/** Re-check current floating equity, independent of previously computed breach flags. */
export function revalidateCurrentPropDispatch(account: any, context: AccountExecutionContext, policy: AccountPolicy) {
  if (!['PROP_EVALUATION', 'PROP_FUNDED', 'PROP_INSTANT'].includes(account.account_mode) ||
      context.account_type !== account.account_mode ||
      policy?.provider !== 'MT5_PROP' || policy.policy_id !== account.policy_profile_id ||
      policy.policy_version !== account.policy_version) {
    throw Error('CURRENT_PROP_STAGE_POLICY_REQUIRED');
  }
  const approved = isAiExecutionSelected(account)&&parseAiExecutionAccountPolicy(account.policy_overrides.ai_execution).market==='crypto' ? approvedMt5AiCryptoPropProfile(account) : approvedPropAccountProfile(account);
  if(isSourceBoundPhase3PropRules(approved)){
    assertCurrentPhase3PropTerms(account,context);
    const floors=phase3ContextFloors(context,policy);
    if(!floors||approved.breach_status==='BREACHED'||context.prop_rules?.breach_status==='BREACHED'||context.equity<=Math.max(floors.dailyFloor,floors.maximumFloor))throw Error('CURRENT_PROP_ACCOUNT_LOSS_LOCK');
    if(context.prop_rules?.provider_review_state!=='RESEARCH_ENTRY_CANDIDATE'||Number(context.prop_rules.provider_risk_headroom)<=0)throw Error('CURRENT_PHASE3_PROVIDER_REVIEW_REQUIRED');
    return propEntryMarketPermissions(context,policy);
  }
  const staticBasis = isSourceBoundFtmoStaticRules(approved);
  if (staticBasis !== isSourceBoundFtmoStaticRules(context.prop_rules) ||
      context.prop_rules?.drawdown_model !== approved.drawdown_model ||
      context.prop_rules?.reset_timezone !== approved.reset_timezone ||
      context.prop_rules?.source_reference !== approved.source_reference ||
      context.prop_rules?.program_id !== approved.program_id ||
      context.prop_rules?.news_trading_allowed !== approved.news_trading_allowed ||
      context.prop_rules?.weekend_holding_allowed !== approved.weekend_holding_allowed ||
      context.total_drawdown.initial_balance !== approved.initial_balance) {
    throw Error('CURRENT_PROP_LOSS_BASIS_REQUIRED');
  }
  const daily = context.daily_drawdown;
  const total = context.total_drawdown;
  const dailyLimit = Math.min(daily.max_allowed_pct, approved.daily_loss_cap_pct, policy.max_daily_drawdown_pct);
  const totalLimit = Math.min(total.max_allowed_pct, approved.total_loss_cap_pct, policy.max_total_drawdown_pct);
  const dailyBase = staticBasis ? daily.starting_balance : Math.max(daily.starting_balance, daily.peak_equity);
  const totalBase = staticBasis ? approved.initial_balance : Math.max(approved.initial_balance, total.high_water_mark);
  if (![dailyLimit, totalLimit].every(n => Number.isFinite(n) && n > 0) ||
      approved.breach_status === 'BREACHED' || context.prop_rules?.breach_status === 'BREACHED' ||
      Math.max(daily.current_drawdown_amount, dailyBase - context.equity) * 100 >= dailyLimit * approved.initial_balance ||
      Math.max(total.current_drawdown_amount, totalBase - context.equity) * 100 >= totalLimit * approved.initial_balance) {
    throw Error('CURRENT_PROP_ACCOUNT_LOSS_LOCK');
  }
  return propEntryMarketPermissions(context, policy);
}

