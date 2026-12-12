/** Navigation and observation scopes. These do not grant trading authority. */
export const tradingWorkspaces = [
  { id: 'crypto-vip', title: 'Crypto VIP', family: 'Signals', to: '/admin/operator/signals?market=crypto', description: 'Strategies, scanner decisions and Crypto VIP delivery.' },
  { id: 'forex-vip', title: 'Forex & Gold VIP', family: 'Signals', to: '/admin/operator/signals?market=forex', description: 'Forex and metals strategies, feed and VIP delivery.' },
  { id: 'personal-crypto', title: 'Personal Crypto', family: 'Execution', to: '/admin/customer-fleet?mode=personal-crypto', description: 'Binance, Bybit and supported personal Crypto accounts.' },
  { id: 'personal-forex-gold', title: 'Personal Forex & Gold', family: 'Execution', to: '/admin/customer-fleet?mode=personal-forex-gold', description: 'MT5 personal accounts, portfolios and Gold Turbo controls.' },
  { id: 'crypto-prop', title: 'Crypto Prop', family: 'Execution', to: '/admin/customer-fleet?mode=crypto-prop', description: 'Evaluation, Funded and Instant with the purchased firm rules.' },
  { id: 'forex-gold-prop', title: 'Forex & Gold Prop', family: 'Execution', to: '/admin/customer-fleet?mode=forex-gold-prop', description: 'MT5 Evaluation, Funded and Instant account controls.' },
] as const;

export type TradingWorkspaceId = typeof tradingWorkspaces[number]['id'];
export type ExecutionWorkspace = Exclude<TradingWorkspaceId, 'crypto-vip' | 'forex-vip'>;
export interface ModeAccount {
  provider: string;
  account_mode?: string;
  phase_h_asset_class?: string | null;
  policy_overrides?: unknown;
  runtime_control?: string;
  execution_enabled?: boolean;
  last_synchronized_at?: string | null;
}
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
export const accountFirmRules = (account: ModeAccount) => record(record(account.policy_overrides).approved_prop_rules);
export function executionWorkspace(account: ModeAccount): ExecutionWorkspace | null {
  const rules = accountFirmRules(account), provider = account.provider.toUpperCase();
  const crypto = rules.bundle === 'CELL47_CRYPTO_PROP' || account.phase_h_asset_class === 'CRYPTO' || ['BINANCE', 'BYBIT'].includes(provider);
  const forex = account.phase_h_asset_class === 'FOREX' || provider.startsWith('MT5');
  const prop = account.account_mode?.startsWith('PROP') || rules.bundle === 'CELL47_CRYPTO_PROP';
  if (!crypto && !forex) return null;
  if (prop) return crypto ? 'crypto-prop' : 'forex-gold-prop';
  return account.account_mode === 'PERSONAL' ? (crypto ? 'personal-crypto' : 'personal-forex-gold') : null;
}
export function accountStage(account: ModeAccount): string {
  const rules = accountFirmRules(account), setup = record(record(account.policy_overrides).prop_setup);
  if (account.account_mode === 'PROP_INSTANT' || rules.program_mode === 'PROP_INSTANT' || rules.demo_product === 'INSTANT') return 'Instant';
  if (account.account_mode === 'PROP_FUNDED' || rules.account_stage === 'FUNDED') return 'Funded';
  const phase = String(rules.account_stage ?? rules.program_phase ?? setup.phase ?? '').toUpperCase();
  if (['PHASE_2', 'P2', 'VERIFICATION'].includes(phase)) return 'Verification';
  if (account.account_mode?.startsWith('PROP') || ['PHASE_1', 'P1', 'CHALLENGE'].includes(phase)) return 'Evaluation';
  return account.account_mode === 'PERSONAL' ? 'Personal' : 'Not configured';
}
export function accountEntryState(account: ModeAccount): string {
  if (account.runtime_control === 'PAUSE_NEW_ENTRIES') return 'New entries paused';
  if (account.runtime_control === 'EMERGENCY_STOP' || account.runtime_control === 'STOP') return 'Stop requested';
  if (account.execution_enabled && ['START', 'RESUME'].includes(account.runtime_control ?? '')) return 'Entries requested';
  return 'Entries disabled';
}

export interface FleetScope {
  mode: ExecutionWorkspace | 'ALL';
  provider: 'ALL' | 'BINANCE' | 'BYBIT' | 'MT5';
  environment: 'ALL' | 'demo' | 'testnet' | 'live';
  stage: 'ALL' | 'PROP_EVALUATION' | 'PROP_FUNDED' | 'PROP_INSTANT' | 'PERSONAL';
  customer: string;
  account: string;
  error: string;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function fleetScope(params: URLSearchParams): FleetScope {
  const mode = params.get('mode') ?? 'ALL', provider = (params.get('provider') ?? 'ALL').toUpperCase();
  const environment = params.get('environment') ?? 'ALL', stage = params.get('stage') ?? 'ALL';
  const customer = params.get('customer') ?? '', account = params.get('account') ?? '';
  const invalidFilter = !['ALL', ...tradingWorkspaces.filter(w => w.family === 'Execution').map(w => w.id)].includes(mode)
    || !['ALL', 'BINANCE', 'BYBIT', 'MT5'].includes(provider)
    || !['ALL', 'demo', 'testnet', 'live'].includes(environment)
    || !['ALL', 'PROP_EVALUATION', 'PROP_FUNDED', 'PROP_INSTANT', 'PERSONAL'].includes(stage);
  return {
    mode: tradingWorkspaces.some(w => w.id === mode && w.family === 'Execution') ? mode as ExecutionWorkspace : 'ALL',
    provider: ['BINANCE', 'BYBIT', 'MT5'].includes(provider) ? provider as FleetScope['provider'] : 'ALL',
    environment: ['demo', 'testnet', 'live'].includes(environment) ? environment as FleetScope['environment'] : 'ALL',
    stage: ['PROP_EVALUATION', 'PROP_FUNDED', 'PROP_INSTANT', 'PERSONAL'].includes(stage) ? stage as FleetScope['stage'] : 'ALL',
    customer, account,
    error: (customer && !uuid.test(customer)) || (account && !uuid.test(account)) ? 'The customer or account link is invalid. Clear the scope and select it again.' : invalidFilter ? 'The filter link is unsupported. Clear the filters and choose the scope again.' : '',
  };
}
/** Server filters apply before pagination, including native Crypto Prop on MT5. */
export function fleetQueryFilters(scope: FleetScope) {
  const eq: [string, string][] = [], inside: [string, string[]][] = [];
  let market = '';
  if (scope.customer) eq.push(['customer_id', scope.customer]);
  if (scope.account) eq.push(['id', scope.account]);
  if (scope.provider === 'MT5') inside.push(['provider', ['MT5_PERSONAL', 'MT5_PROP']]);
  else if (scope.provider !== 'ALL') eq.push(['provider', scope.provider]);
  if (scope.environment !== 'ALL') eq.push(['environment', scope.environment]);
  if (scope.stage !== 'ALL') eq.push(['account_mode', scope.stage]);
  const propModes = ['PROP_EVALUATION', 'PROP_FUNDED', 'PROP_INSTANT'];
  const native = 'policy_overrides->approved_prop_rules->>bundle';
  if (scope.mode.startsWith('personal-')) eq.push(['account_mode', 'PERSONAL']);
  if (scope.mode.endsWith('-prop')) inside.push(['account_mode', propModes]);
  if (scope.mode === 'personal-crypto' || scope.mode === 'crypto-prop') {
    market = `phase_h_asset_class.eq.CRYPTO,provider.in.(BINANCE,BYBIT),${native}.eq.CELL47_CRYPTO_PROP`;
  } else if (scope.mode === 'personal-forex-gold' || scope.mode === 'forex-gold-prop') {
    market = `and(or(phase_h_asset_class.eq.FOREX,and(phase_h_asset_class.is.null,provider.in.(MT5_PERSONAL,MT5_PROP))),or(${native}.is.null,${native}.neq.CELL47_CRYPTO_PROP))`;
  }
  return { eq, inside, market };
}
