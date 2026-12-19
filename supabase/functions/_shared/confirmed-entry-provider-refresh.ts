import {internalFunctionHeaders} from './internal-function-headers.ts';

const MAX_REFRESH_AGE_MS = 20_000;
const MAX_CLOCK_SKEW_MS = 5_000;

interface AccountIdentity {
  id: string;
  customer_id: string;
  provider: string;
  environment: string;
}

/** Keep a failed provider refresh retryable before the durable account decision. */
export async function refreshConfirmedEntryProvider(db: any, account: AccountIdentity, clock = Date.now, force = false) {
  const provider = String(account.provider).toUpperCase();
  if (provider.startsWith('MT5')) return; // The bridge publishes MT5 account evidence independently.
  const endpoint = provider === 'BINANCE' ? 'binance-testnet-monitor'
    : provider === 'BYBIT' ? 'bybit-testnet-monitor' : undefined;
  if (!endpoint) throw Error('SCOPED_PROVIDER_REFRESH_REQUIRED');

  async function load() {
    const { data, error } = await db.from('connected_execution_accounts')
      .select('account_id,provider,environment,provider_health,last_synchronized_at')
      .eq('id', account.id).eq('customer_id', account.customer_id).single();
    if (error || !data?.account_id || String(data.provider).toUpperCase() !== provider ||
        String(data.environment).toUpperCase() !== String(account.environment).toUpperCase())
      throw Error('SCOPED_PROVIDER_REFRESH_REQUIRED');
    return data;
  }

  function fresh(row: { provider_health: string; last_synchronized_at?: string }) {
    const age = clock() - Date.parse(row.last_synchronized_at ?? '');
    return String(row.provider_health).toUpperCase() === 'HEALTHY' &&
      age >= -MAX_CLOCK_SKEW_MS && age < MAX_REFRESH_AGE_MS;
  }

  const before = await load();
  if (!force && fresh(before)) return;
  const refreshed = await db.functions.invoke(endpoint, {
    headers: internalFunctionHeaders(),
    body: { source: 'confirmed_entry_refresh', customer_id: account.customer_id, account_id: before.account_id },
  });
  if (refreshed.error || refreshed.data?.success !== true) throw Error('SCOPED_PROVIDER_REFRESH_FAILED');
  // Some monitor responses acknowledge the invocation even if no matching account was observed.
  const after = await load();
  if (after.account_id !== before.account_id || !fresh(after)) throw Error('SCOPED_PROVIDER_OBSERVATION_UNAVAILABLE');
}
