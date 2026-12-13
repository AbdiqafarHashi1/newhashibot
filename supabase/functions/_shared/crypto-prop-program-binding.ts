import {PROP_SERVICE_MAX_INITIAL_USD} from './prop-service-limits.ts';

/** A platform identity, not a trading strategy or a purchased-risk template. */
export const CFT_BYBIT_PROGRAM = 'CFT_BYBIT_2STEP' as const;
export const AI_EXCHANGE_PROP_BUNDLE = 'AI_EXCHANGE_CRYPTO_PROP' as const;
export const CFT_BYBIT_SOURCE = 'https://cryptofundtrader.com/last-updates-faq/' as const;

export const CRYPTO_PROP_PLATFORM_LABELS: Readonly<Record<string,string>> = Object.freeze({
  CFT_2STEP: 'CFT · MT5 crypto CFDs · Two-Step',
  BRIGHT_2STEP: 'BrightFunded · MT5 crypto CFDs · Two-Step',
  CFT_BYBIT_2STEP: 'CFT · Bybit USDT futures · Two-Step',
  HYRO_BYBIT_2STEP: 'HyroTrader · Bybit USDT futures · Two-Step',
  HYRO_BYBIT_INSTANT_20261212: 'HyroTrader · Bybit USDT futures · Instant',
  BREAKOUT_1STEP_MANUAL: 'Breakout · manual legacy',
});

/** Existing CFD profiles keep their original platform. A similarly named firm
 * never permits routing its programme to another provider. */
export function cryptoPropProgramMatchesProvider(rules:unknown, provider:unknown):boolean {
  if(!rules||typeof rules!=='object'||Array.isArray(rules)||typeof provider!=='string')return false;
  const r=rules as Record<string,unknown>,p=provider.toUpperCase();
  if(r.firm_profile===CFT_BYBIT_PROGRAM)return p==='BYBIT'&&r.schema_version==='ai-crypto-prop-account-rules/v1'
    &&r.bundle===AI_EXCHANGE_PROP_BUNDLE&&r.adapter==='BYBIT_API'&&r.source_policy==='AI_ONLY';
  return r.bundle==='CELL47_CRYPTO_PROP'&&(r.firm_profile==='HYRO_BYBIT_2STEP'?p==='BYBIT':
    ['CFT_2STEP','BRIGHT_2STEP'].includes(String(r.firm_profile))&&p==='MT5_PROP');
}

export interface CftBybitProgramSetup {
  program_id:typeof CFT_BYBIT_PROGRAM;
  account_stage:'PHASE_1'|'PHASE_2'|'FUNDED';
  initial_balance:number;
}

/** The administrator chooses only the purchased platform, phase and original
 * account size here. Actual loss limits, phase targets, reset basis and trading
 * permissions must be reviewed separately; this function supplies none. */
export function buildCftBybitProgramSetup(account:Record<string,any>, stage:unknown, initial:unknown):CftBybitProgramSetup {
  if(String(account.provider).toUpperCase()!=='BYBIT'||!['demo','live'].includes(String(account.environment).toLowerCase()))throw Error('AI_CFT_BYBIT_PROVIDER_REQUIRED');
  if(account.policy_overrides?.ai_execution?.source!=='AI_ONLY')throw Error('AI_ONLY_EXECUTION_SOURCE_REQUIRED');
  if(!['PHASE_1','PHASE_2','FUNDED'].includes(String(stage)))throw Error('AI_CFT_BYBIT_PHASE_REQUIRED');
  if(typeof initial!=='number'||!Number.isFinite(initial)||initial<=0||initial>PROP_SERVICE_MAX_INITIAL_USD)throw Error('AI_CFT_BYBIT_INITIAL_BALANCE_REQUIRED');
  return {program_id:CFT_BYBIT_PROGRAM,account_stage:stage as CftBybitProgramSetup['account_stage'],initial_balance:initial};
}
