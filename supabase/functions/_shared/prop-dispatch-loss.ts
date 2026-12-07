import { propEntryMarketPermissions } from './account-execution-brain/mt5-prop-brain.ts';
import { approvedPropAccountProfile } from './prop-account-profile.ts';
import { isSourceBoundFtmoStaticRules } from './prop-program.ts';
import type { AccountExecutionContext, AccountPolicy } from './account-execution-brain/types.ts';

/** Re-check current floating equity, independent of previously computed breach flags. */
export function revalidateCurrentPropDispatch(account: any, context: AccountExecutionContext, policy: AccountPolicy) {
  if (!['PROP_EVALUATION', 'PROP_FUNDED'].includes(account.account_mode) ||
      context.account_type !== account.account_mode ||
      policy?.provider !== 'MT5_PROP' || policy.policy_id !== account.policy_profile_id ||
      policy.policy_version !== account.policy_version) {
    throw Error('CURRENT_PROP_STAGE_POLICY_REQUIRED');
  }
  const approved = approvedPropAccountProfile(account);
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
