import { ownershipFromRow, type EdgeExecutionOwnership } from './execution-ownership.ts';
import { invokeInternalFunction, type InternalInvokeResult, type Json } from './operator-invocation.ts';

export const BYBIT_BASELINE_REFRESH_ACTION = 'refresh_baseline_snapshot';
export const BYBIT_BASELINE_REFRESH_CAPABILITY = 'bybit-baseline-read-only/v1';
export const BYBIT_BASELINE_REFRESH_HEADER = 'x-hashibot-baseline-refresh';

export type BaselineAccount = Json & {
  id: string;
  customer_id: string;
  provider: string;
  account_id: string;
  environment: string;
};

/** Both the admin route and monitor use stored identity; no caller-selected
 * credential, environment, active account or fallback system key is allowed. */
export function bybitBaselineOwnership(account: BaselineAccount, request?: Json): EdgeExecutionOwnership {
  if (String(account.provider).toLowerCase() !== 'bybit' || !['demo', 'testnet', 'live'].includes(account.environment) ||
      !account.id || !account.customer_id || !account.account_id || !account.credential_ref || !account.execution_instance_id || account.launch_archived_at)
    throw Error('ACCOUNT_BASELINE_SCOPE_REQUIRED');
  if (account.execution_enabled !== false || account.runtime_control !== 'PAUSE_NEW_ENTRIES')
    throw Error('ACCOUNT_PAUSED_BASELINE_REQUIRED');
  if (account.enabled !== true || account.monitor_enabled !== true || !account.credentials_verified_at)
    throw Error('PROVIDER_BASELINE_MONITORING_REQUIRED');
  if (request && (request.execution_account_id !== account.id || request.customer_id !== account.customer_id ||
      request.account_id !== account.account_id || request.environment !== account.environment ||
      request.execution_instance_id !== account.execution_instance_id || request.credential_ref !== account.credential_ref))
    throw Error('ACCOUNT_BASELINE_SCOPE_REQUIRED');
  try { return ownershipFromRow(account, 'bybit'); }
  catch { throw Error('ACCOUNT_BASELINE_SCOPE_REQUIRED'); }
}

type Transport = {
  fetch?: typeof fetch;
  invoke?: typeof invokeInternalFunction;
  environment?: (key: string) => string | undefined;
};

/** An older monitor ignores unknown actions and performs a management cycle.
 * Its OPTIONS response is harmless and has no capability header. Verify the
 * read-only implementation before POSTing, including during mixed releases. */
export async function invokeBybitBaselineRefresh(payload: Json, transport: Transport = {}): Promise<InternalInvokeResult> {
  const environment = transport.environment ?? ((key: string) => Deno.env.get(key));
  const base = (environment('SUPABASE_URL') ?? '').replace(/\/$/, '');
  const endpoint = `${base}/functions/v1/bybit-testnet-monitor`;
  try {
    if (!base || new URL(base).protocol !== 'https:') throw Error('UNAVAILABLE');
    const capability = await (transport.fetch ?? fetch)(endpoint, {
      method: 'OPTIONS', redirect: 'error', signal: AbortSignal.timeout(3000),
    });
    if (!capability.ok || capability.headers.get(BYBIT_BASELINE_REFRESH_HEADER) !== BYBIT_BASELINE_REFRESH_CAPABILITY)
      throw Error('UNAVAILABLE');
  } catch { throw Error('CURRENT_PROVIDER_BASELINE_REFRESH_UNAVAILABLE'); }
  const actionId = crypto.randomUUID();
  try {
    return await (transport.invoke ?? invokeInternalFunction)({
      target: 'bybit-testnet-monitor', payload, actionId, correlationId: actionId, timeoutMs: 20000,
    });
  } catch { throw Error('CURRENT_PROVIDER_BASELINE_REFRESH_FAILED'); }
}

type BaselineDependencies = {
  invoke?: typeof invokeBybitBaselineRefresh;
  wait?: (milliseconds: number) => Promise<void>;
};

async function currentSnapshot(db: any, account: BaselineAccount): Promise<Json> {
  const result = await db.rpc('ai_setup_current_snapshot', { p_customer: account.customer_id, p_account: account.id });
  if (result.error || !result.data) {
    const code = String(result.error?.message ?? '');
    throw Error(/^(?:AI_|ACCOUNT_|CURRENT_|KNOWN_|OWNED_|PERSONAL_|PROVIDER_|REVIEWED_|ADMIN_)[A-Z_]+$/.test(code)
      ? code : 'AI_BASELINE_PREVIEW_UNAVAILABLE');
  }
  return result.data;
}

/** Refresh a paused Bybit account immediately before either preview or the
 * existing baseline-confirmation RPC. The database still owns the <=30s
 * freshness, flatness, currency and account/credential matching checks. */
export async function readCurrentAiBaseline(db: any, account: BaselineAccount, dependencies: BaselineDependencies = {}): Promise<Json> {
  if (String(account.provider).toUpperCase() !== 'BYBIT') return currentSnapshot(db, account);
  const ownership = bybitBaselineOwnership(account);
  const payload = {
    action: BYBIT_BASELINE_REFRESH_ACTION, source: 'ai-account-baseline', execution_account_id: account.id,
    customer_id: ownership.customer_id, account_id: ownership.account_id, environment: ownership.environment,
    execution_instance_id: ownership.execution_instance_id, credential_ref: ownership.credential_ref,
  };
  const result = await (dependencies.invoke ?? invokeBybitBaselineRefresh)(payload);
  const receipt = result.responseBody as Json | null;
  if (result.ok && receipt && receipt.success === true && receipt.baseline_refresh_capability === BYBIT_BASELINE_REFRESH_CAPABILITY &&
      receipt.execution_account_id === account.id && receipt.customer_id === ownership.customer_id && receipt.account_id === ownership.account_id &&
      receipt.execution_instance_id === ownership.execution_instance_id && receipt.environment === ownership.environment && receipt.monitor_health === 'healthy')
    return currentSnapshot(db, account);
  if (!result.ok && receipt?.error_code === 'CURRENT_PROVIDER_BASELINE_REFRESH_BUSY') {
    // The scheduled monitor owns the same lease. Reuse only a snapshot which
    // passes the unchanged database checks; never turn a busy/error into fresh.
    const wait = dependencies.wait ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
    for (let attempt = 0; attempt < 10; attempt++) {
      try { return await currentSnapshot(db, account); }
      catch (error) {
        if (!(error instanceof Error) || error.message !== 'CURRENT_FLAT_NATIVE_BASELINE_REQUIRED') throw error;
      }
      if (attempt < 9) await wait(500);
    }
    throw Error('CURRENT_PROVIDER_BASELINE_REFRESH_BUSY');
  }
  const known = ['ACCOUNT_PAUSED_BASELINE_REQUIRED', 'ACCOUNT_BASELINE_SCOPE_REQUIRED',
    'PROVIDER_BASELINE_MONITORING_REQUIRED', 'CURRENT_FLAT_NATIVE_BASELINE_REQUIRED'];
  if (!result.ok && typeof receipt?.error_code === 'string' && known.includes(receipt.error_code)) throw Error(receipt.error_code);
  throw Error('CURRENT_PROVIDER_BASELINE_REFRESH_FAILED');
}
