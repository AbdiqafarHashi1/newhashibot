import {signalForexConfiguration, signalForexEnv} from './signal-forex-feed.ts';
import {FOREX_UNIVERSE} from './vip-engine/forex-universe.ts';
import {clearSignalForexCache, loadSignalForexConnection, resolveSignalForexEnvironment, SIGNAL_FOREX_FIELDS,
  signalForexStatus, signalForexValuesForSave, type ForexEnv} from './signal-forex-settings.ts';

export const SIGNAL_FOREX_ACTIONS = ['SIGNAL_FOREX_OVERVIEW', 'SAVE_SIGNAL_FOREX_CONNECTION', 'VERIFY_SIGNAL_FOREX_CONNECTION'] as const;
export const SIGNAL_FOREX_REQUIRED_SYMBOLS = ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD'];
const errors = ['SIGNAL_FOREX_CHANGED_RELOAD_REQUIRED', 'CONFIRMED_HASHIBOT_ADMIN_REQUIRED', 'SIGNAL_FOREX_FIELDS_INVALID',
  'SIGNAL_FOREX_SETTINGS_UNAVAILABLE', 'SIGNAL_FOREX_PAUSE_SCANNING_FIRST', 'SIGNAL_FOREX_SCANNER_RUN_IN_PROGRESS',
  'SIGNAL_FOREX_SOURCE_RUN_IN_PROGRESS', 'SIGNAL_FOREX_OPEN_SIGNALS_MUST_FINISH', 'SIGNAL_FOREX_STATE_INSPECTION_REQUIRED'];
const safeError = (error: any) => Error(errors.find(code => String(error?.message ?? '').includes(code)) ?? 'SIGNAL_FOREX_SETTINGS_UNAVAILABLE');

/** Bounded read-only checks against fixed provider hosts. Neither account details,
 * token-bearing headers, provider errors nor arbitrary response fields are returned. */
export async function inspectSignalForexConnection(db: any, env: ForexEnv, fetcher: typeof fetch = fetch) {
  const config = signalForexConfiguration(env);
  const identity = {provider: config.provider, ...(config.provider === 'oanda' ? {environment: config.environment} : {}),
    feed_identity: config.identity, available_symbols: [] as string[], missing_symbols: [] as string[]};
  const failure = (error: string) => ({verified: false, identity, error});
  if (config.error) return failure('SIGNAL_FOREX_CREDENTIALS_REQUIRED');
  if (config.provider === 'mt5') {
    try {
      const result = await db.from('mt5_scanner_feeds').select('feed_identity,enabled,owner_controlled,execution_account_id')
        .eq('feed_identity', config.feedId).eq('enabled', true).eq('owner_controlled', true).is('execution_account_id', null).maybeSingle();
      if (result.error || !result.data || result.data.feed_identity !== config.feedId || result.data.enabled !== true
        || result.data.owner_controlled !== true || result.data.execution_account_id != null) return failure('SIGNAL_FOREX_MT5_FEED_UNAVAILABLE');
      return {verified: true, identity, error: null};
    } catch { return failure('SIGNAL_FOREX_MT5_FEED_UNAVAILABLE'); }
  }
  const account = env('OANDA_SIGNAL_ACCOUNT_ID') ?? '', token = env('OANDA_SIGNAL_TOKEN') ?? '';
  if (!/^[0-9][0-9-]{5,63}$/.test(account) || !/^[A-Za-z0-9_-]{20,1024}$/.test(token)) return failure('SIGNAL_FOREX_FIELDS_INVALID');
  const host = config.environment === 'practice' ? 'https://api-fxpractice.oanda.com' : 'https://api-fxtrade.oanda.com';
  async function get(path: string) {
    const response = await fetcher(host + path, {method: 'GET', headers: {Authorization: `Bearer ${token}`},
      signal: AbortSignal.timeout(8000), redirect: 'error'});
    if (response.status === 401 || response.status === 403) throw Error('SIGNAL_FOREX_KEY_REJECTED');
    if (!response.ok) throw Error('SIGNAL_FOREX_CHECK_FAILED');
    return response.json();
  }
  try {
    const accounts = await get('/v3/accounts');
    if (!Array.isArray(accounts?.accounts)) return failure('SIGNAL_FOREX_CHECK_FAILED');
    if (!accounts.accounts.some((row: any) => row?.id === account)) return failure('SIGNAL_FOREX_ACCOUNT_NOT_AUTHORIZED');
    const instruments = await get(`/v3/accounts/${encodeURIComponent(account)}/instruments`);
    if (!Array.isArray(instruments?.instruments)) return failure('SIGNAL_FOREX_CHECK_FAILED');
    const available = new Set<string>(instruments.instruments.map((row: any) => typeof row?.name === 'string' ? row.name.replace('_', '') : ''));
    identity.available_symbols = FOREX_UNIVERSE.filter(symbol => available.has(symbol)).sort();
    identity.missing_symbols = SIGNAL_FOREX_REQUIRED_SYMBOLS.filter(symbol => !available.has(symbol));
    if (identity.missing_symbols.length) return failure('SIGNAL_FOREX_INSTRUMENTS_UNAVAILABLE');
    return {verified: true, identity, error: null};
  } catch (error) { return failure(error instanceof Error && error.message === 'SIGNAL_FOREX_KEY_REJECTED' ? error.message : 'SIGNAL_FOREX_CHECK_FAILED'); }
}

export async function signalForexOverview(db: any, fallback: ForexEnv = signalForexEnv) {
  const saved = await loadSignalForexConnection(db);
  // Only public feed identifiers from independent owner feeds; no execution account data.
  let feeds: string[] = [], feedsUnavailable = false;
  try {
    const result = await db.from('mt5_scanner_feeds').select('feed_identity').eq('enabled', true).eq('owner_controlled', true).is('execution_account_id', null).limit(20);
    if (result.error) feedsUnavailable = true;
    else feeds = (result.data ?? []).map((row: any) => row.feed_identity).filter((id: unknown) => typeof id === 'string' && /^[A-Za-z0-9_.-]{1,100}$/.test(id));
  } catch { feedsUnavailable = true; }
  return {state: 'OK', connection: signalForexStatus(saved, fallback), owner_feeds: feeds, owner_feeds_unavailable: feedsUnavailable,
    required_symbols: SIGNAL_FOREX_REQUIRED_SYMBOLS};
}

/** The endpoint authenticates a confirmed HashiBot admin; every mutating RPC
 * repeats that check in the database and serializes by the expected revision. */
export async function handleSignalForexAction(db: any, actor: string, body: Record<string, unknown>, fallback: ForexEnv = signalForexEnv, fetcher: typeof fetch = fetch) {
  if (body.action === 'SIGNAL_FOREX_OVERVIEW') return signalForexOverview(db, fallback);
  if (body.action !== 'SAVE_SIGNAL_FOREX_CONNECTION' && body.action !== 'VERIFY_SIGNAL_FOREX_CONNECTION') throw Error('SIGNAL_FOREX_ACTION_INVALID');
  const saved = await loadSignalForexConnection(db);
  if (!Number.isSafeInteger(body.expected_revision) || Number(body.expected_revision) < 0 || body.expected_revision !== (saved?.revision ?? 0))
    throw Error('SIGNAL_FOREX_CHANGED_RELOAD_REQUIRED');
  if (body.action === 'SAVE_SIGNAL_FOREX_CONNECTION') {
    const values = signalForexValuesForSave(body.values);
    // Existing server values can be adopted without displaying credentials. A
    // saved revision still needs a separate successful check before runtime use.
    if (!saved) for (const key of SIGNAL_FOREX_FIELDS) if (!values[key] && fallback(key)) values[key] = fallback(key)!;
    const result = await db.rpc('save_hashibot_signal_forex_connection', {p_actor: actor, p_expected_revision: body.expected_revision, p_values: values});
    if (result.error) throw safeError(result.error);
    if (!['SAVED', 'UNCHANGED'].includes(result.data?.state)) throw Error('SIGNAL_FOREX_SETTINGS_UNAVAILABLE');
    clearSignalForexCache(db);
    return {state: result.data.state, connection: signalForexStatus(await loadSignalForexConnection(db), fallback)};
  }
  const check = await inspectSignalForexConnection(db, resolveSignalForexEnvironment(saved, fallback), fetcher);
  if (!saved) return {state: check.verified ? 'VERIFIED' : 'CHECK_FAILED', persistent: false,
    connection: {...signalForexStatus(null, fallback), state: check.verified ? 'VERIFIED' : 'PRESENT_UNVERIFIED',
      verified_at: check.verified ? new Date().toISOString() : null, available_symbols: check.identity.available_symbols,
      missing_symbols: check.identity.missing_symbols, last_error: check.error}};
  const result = await db.rpc('record_hashibot_signal_forex_verification', {p_actor: actor, p_revision: saved.revision,
    p_verified: check.verified, p_identity: check.identity, p_error: check.error});
  if (result.error) throw safeError(result.error);
  if (result.data?.state !== (check.verified ? 'VERIFIED' : 'CHECK_FAILED')) throw Error('SIGNAL_FOREX_SETTINGS_UNAVAILABLE');
  clearSignalForexCache(db);
  return {state: result.data.state, persistent: true, connection: signalForexStatus(await loadSignalForexConnection(db), fallback)};
}
