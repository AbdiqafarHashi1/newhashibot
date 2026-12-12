import {PROP_PROFILES,type PropProgramProfile} from '../../../src/lib/prop/professionalPropEngine.ts';
/** Versioned account terms; research and buyer setup consume the same explicit program. */
export const FTMO_SWING_PROGRAM='FTMO_TWO_STEP_SWING' as const;
export const FTMO_SWING_SOURCE='https://ftmo.com/en/trading-objectives/';
export function ftmoSwingProfile():PropProgramProfile {
 const p=structuredClone(PROP_PROFILES.FTMO_TWO_STEP);
 p.programName='FTMO 2-Step Swing';p.profileVersion='2026-11-13-ftmo-2step-swing';p.effectiveDate='2026-11-13';
 p.rules={...p.rules,dailyLossBasis:'START_OF_DAY_BALANCE',dailyLossAmountBasis:'INITIAL_BALANCE',maxLossBasis:'INITIAL_BALANCE',resetTimezone:'Europe/Prague',resetTime:'00:00',dstBehavior:'ZONE_DATABASE'};
 p.verificationNotes=[FTMO_SWING_SOURCE,'https://ftmo.com/en/faq/ftmo-swing-account-type/','Core targets, loss limits, minimum days and Swing news/holding terms checked 2026-11-13. Contract-specific instruments, payouts and account eligibility remain separate.'];
 return p;
}
export function ftmoSwingAccountRules(initialBalance:number,phase:'CHALLENGE'|'VERIFICATION'|'FUNDED'='CHALLENGE'){return {funded_profit_behavior:'CONTINUE_TRADING',funded_profit_target_pct:3,payout_wait_days_initial:14,payout_wait_days_repeat:14,schema_version:'prop-account-rules/v1',program_id:FTMO_SWING_PROGRAM,drawdown_model:'FTMO_2STEP_STATIC_INITIAL',firm_name:'FTMO 2-Step Swing',source_reference:FTMO_SWING_SOURCE,reset_timezone:'Europe/Prague',initial_balance:initialBalance,daily_loss_cap_pct:5,total_loss_cap_pct:10,min_trading_days:phase==='FUNDED'?0:4,current_trading_days:0,news_trading_allowed:true,weekend_holding_allowed:true,breach_status:'HEALTHY'};}
/** Only the explicit approved program can relax the generic news/weekend defaults.
 * This never relaxes account loss, exposure, capital, entitlement or provider checks. */
export function isFtmoSwingRules(p:any){return p?.program_id===FTMO_SWING_PROGRAM&&p.daily_loss_cap_pct===5&&(p.total_loss_cap_pct??p.total_trailing_drawdown_cap_pct)===10&&[0,4].includes(p.min_trading_days)&&p.news_trading_allowed===true&&p.weekend_holding_allowed===true;}

/** Static loss basis is available only with the complete approved program source and clock. */
export function isSourceBoundFtmoStaticRules(p:any){return p?.drawdown_model==='FTMO_2STEP_STATIC_INITIAL'&&p.program_id===FTMO_SWING_PROGRAM&&p.source_reference===FTMO_SWING_SOURCE&&p.reset_timezone==='Europe/Prague'&&isFtmoSwingRules(p)}


import { PHASE3_PROP_PROGRAMS, type Phase3Program, type Phase3RewardOption } from './phase3-prop-programs.ts';

export const PHASE3_PROP_ACCOUNT_SCHEMA = 'prop-account-rules/v2' as const;
export const PHASE3_PROP_ACCOUNT_VERSION = '2026-12-12' as const;
export type Phase3ProgramPhase = 'CHALLENGE' | 'VERIFICATION' | 'FUNDED' | 'INSTANT';
export type Phase3ProgramOptions = {
 accountType?: 'STANDARD' | 'SWING';
 rewardOption?: Phase3RewardOption;
 automationPlatform?: 'MT4' | 'MT5';
 accountSizeUsd?: number;
 eaEntitlementVerified?: boolean;
 automationPermitted?: boolean;
 brokerResetTimezone?: string;
};
const phase3DrawdownModels = {
 FTMO_TWO_STEP: 'FTMO_2STEP_STATIC_INITIAL',
 FUNDEDNEXT_STELLAR_TWO_STEP: 'FUNDEDNEXT_2STEP_STATIC_INITIAL',
 FTMO_INSTANT: 'FTMO_INSTANT_BOOKED_TRAILING',
 FUNDEDNEXT_STELLAR_INSTANT: 'FUNDEDNEXT_INSTANT_CAPPED_BOOKED_TRAILING',
} as const;

/** Build reviewed program terms without pretending an account has EA permission.
 * Approval binding and observed provider evidence remain separate requirements.
 * The v1/custom constructors above intentionally retain their existing behavior.
 */
export function phase3PropAccountRules(programId: Phase3Program, initialBalance: number,
 phase: Phase3ProgramPhase, options: Phase3ProgramOptions = {}) {
 const p = PHASE3_PROP_PROGRAMS[programId];
 if (!p || !Number.isFinite(initialBalance) || initialBalance <= 0 ||
  !['CHALLENGE', 'VERIFICATION', 'FUNDED', 'INSTANT'].includes(phase) ||
  (phase === 'INSTANT') !== (p.targets.length === 0)) throw Error('PHASE3_PROP_PROGRAM_PHASE_REQUIRED');
 const accountType = options.accountType ?? 'STANDARD';
 const rewardOption = options.rewardOption ?? 'TIMED';
 if (!['STANDARD', 'SWING'].includes(accountType) ||
  !['TIMED', 'THREE_PROFIT_DAYS', 'ON_DEMAND'].includes(rewardOption) ||
  // https://ftmo.com/faq/what-is-the-swing-account-type-and-how-does-it-work/
  // Instant has Standard terms only; Swing belongs to the 2-Step product.
  (programId !== 'FTMO_TWO_STEP' && accountType === 'SWING') ||
  (programId !== 'FUNDEDNEXT_STELLAR_TWO_STEP' && rewardOption !== 'TIMED')) throw Error('PHASE3_PROP_PROGRAM_OPTION_REQUIRED');
 const evaluation = phase === 'CHALLENGE' || phase === 'VERIFICATION';
 const swing = p.firm === 'FTMO' && accountType === 'SWING';
 const initialWait = programId === 'FUNDEDNEXT_STELLAR_TWO_STEP' ? rewardOption === 'TIMED' ? 21 : 0 : 14;
 const repeatWait = programId === 'FUNDEDNEXT_STELLAR_TWO_STEP' && rewardOption !== 'TIMED' ? 0 : 14;
 return {
  schema_version: PHASE3_PROP_ACCOUNT_SCHEMA,
  profile_version: PHASE3_PROP_ACCOUNT_VERSION,
  program_id: programId,
  program_phase: phase,
  account_type: accountType,
  firm_name: p.label,
  source_reference: p.source,
  drawdown_model: phase3DrawdownModels[programId],
  reset_timezone: p.firm === 'FTMO' ? 'Europe/Prague' : options.brokerResetTimezone ?? 'BROKER_SERVER',
  reset_time: '00:00',
  initial_balance: initialBalance,
  daily_loss_cap_pct: p.daily,
  total_loss_cap_pct: p.total,
  profit_target_pct: evaluation ? p.targets[phase === 'CHALLENGE' ? 0 : 1] : null,
  min_trading_days: evaluation ? p.days : 0,
  current_trading_days: 0,
  funded_profit_behavior: 'STOP_AT_TARGET' as const,
  funded_profit_target_pct: phase === 'INSTANT' ? 3 : 5,
  payout_wait_days_initial: initialWait,
  payout_wait_days_repeat: repeatWait,
  reward_option: rewardOption,
  consistency_pct: programId === 'FTMO_INSTANT' ? 30 :
   programId === 'FUNDEDNEXT_STELLAR_TWO_STEP' && rewardOption === 'ON_DEMAND' ? 40 : null,
  quick_strike_profit_cap_pct: p.quickStrike ? 30 : null,
  quick_strike_window_seconds: p.quickStrike ? 30 : null,
  provider_max_open_risk_pct: p.firm === 'FundedNext' && !evaluation ? 3 : null,
  news_trading_allowed: p.firm === 'FundedNext' || evaluation || swing,
  avoid_discounted_news: p.firm === 'FundedNext' && !evaluation,
  news_window_minutes: p.firm === 'FundedNext' ? 5 : 2,
  news_profit_credit_pct: p.firm === 'FundedNext' && !evaluation ? 40 : 100,
  weekend_holding_allowed: p.firm === 'FundedNext' || evaluation || swing,
  automation_platform: options.automationPlatform ?? 'MT5',
  account_size_usd: options.accountSizeUsd ?? initialBalance,
  ea_entitlement_verified: options.eaEntitlementVerified === true,
  automation_permitted: options.automationPermitted === true,
  breach_status: 'HEALTHY' as const,
 };
}

/** Exact fixed source terms are compared independently from account approval. */
export function isSourceBoundPhase3PropRules(value: any): boolean {
 if (value?.schema_version !== PHASE3_PROP_ACCOUNT_SCHEMA ||
  value.profile_version !== PHASE3_PROP_ACCOUNT_VERSION ||
  !Object.hasOwn(PHASE3_PROP_PROGRAMS, value.program_id ?? '')) return false;
 let expected: ReturnType<typeof phase3PropAccountRules>;
 try {
  expected = phase3PropAccountRules(value.program_id, value.initial_balance, value.program_phase, {
   accountType: value.account_type, rewardOption: value.reward_option,
   automationPlatform: value.automation_platform, accountSizeUsd: value.account_size_usd,
   eaEntitlementVerified: value.ea_entitlement_verified,
   automationPermitted: value.automation_permitted,
   brokerResetTimezone: value.reset_timezone,
  });
 } catch { return false; }
 const fixedKeys = ['profile_version', 'program_id', 'program_phase', 'account_type',
  'firm_name', 'source_reference', 'drawdown_model', 'reset_time', 'daily_loss_cap_pct',
  'total_loss_cap_pct', 'profit_target_pct', 'min_trading_days', 'funded_profit_behavior',
  'funded_profit_target_pct', 'payout_wait_days_initial', 'payout_wait_days_repeat',
  'reward_option', 'consistency_pct', 'quick_strike_profit_cap_pct', 'quick_strike_window_seconds',
  'provider_max_open_risk_pct', 'news_trading_allowed', 'avoid_discounted_news',
  'news_window_minutes', 'news_profit_credit_pct', 'weekend_holding_allowed'] as const;
 if (fixedKeys.some(key => value[key] !== expected[key])) return false;
 if (PHASE3_PROP_PROGRAMS[value.program_id as Phase3Program].firm === 'FTMO' && value.reset_timezone !== 'Europe/Prague') return false;
 return true;
}
