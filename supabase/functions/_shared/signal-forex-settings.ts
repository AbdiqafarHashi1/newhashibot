import {createSignalForexReader, signalForexConfiguration, signalForexEnv, type SignalForexReader} from './signal-forex-feed.ts';

/** Dedicated Signal Mode feed settings. Decrypted values never enter a browser response. */
export const SIGNAL_FOREX_FIELDS = ['SIGNAL_FOREX_PROVIDER', 'OANDA_SIGNAL_ENVIRONMENT', 'OANDA_SIGNAL_FEED_ID',
  'OANDA_SIGNAL_TOKEN', 'OANDA_SIGNAL_ACCOUNT_ID', 'MT5_MARKET_DATA_FEED_ID'] as const;
export type ForexEnv = (key: string) => string | undefined;
export type SignalForexConnection = {
  revision: number; verified_revision: number | null; verified_at: string | null; last_error: string | null;
  identity: Record<string, unknown>; values: Record<string, string>;
};
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isForexField = (key: string) => (SIGNAL_FOREX_FIELDS as readonly string[]).includes(key);

export async function loadSignalForexConnection(db: any): Promise<SignalForexConnection | null> {
  let result;
  try {result = await db.rpc('load_hashibot_signal_forex_connection');}
  catch {throw Error('SIGNAL_FOREX_SETTINGS_UNAVAILABLE');}
  const {data, error} = result ?? {};
  if (error) throw Error('SIGNAL_FOREX_SETTINGS_UNAVAILABLE');
  if (data === null) return null;
  if (!object(data) || !Number.isSafeInteger(data.revision) || Number(data.revision) < 1 || !object(data.values)
    || !object(data.identity) || !(data.verified_revision === null || Number.isSafeInteger(data.verified_revision))
    || !(data.verified_at === null || typeof data.verified_at === 'string')
    || !(data.last_error === null || typeof data.last_error === 'string')
    || Object.entries(data.values).some(([key, value]) => !isForexField(key) || typeof value !== 'string'))
    throw Error('SIGNAL_FOREX_SETTINGS_UNAVAILABLE');
  return data as unknown as SignalForexConnection;
}

/** A saved connection is an explicit complete override. Missing saved values must
 * never fall back to a different account/token in the Edge environment. */
export function resolveSignalForexEnvironment(saved: SignalForexConnection | null, fallback: ForexEnv = signalForexEnv): ForexEnv {
  return key => saved && isForexField(key) ? saved.values[key] || undefined : fallback(key);
}

const reads = new WeakMap<object, Promise<SignalForexConnection | null>>();
export function clearSignalForexCache(db: object) { reads.delete(db); }
export function signalForexConnection(db: any) {
  let pending = reads.get(db);
  if (!pending) { pending = loadSignalForexConnection(db); reads.set(db, pending); }
  return pending;
}
export function signalForexVerificationError(saved: SignalForexConnection | null) {
  return saved && (saved.verified_revision !== saved.revision || !saved.verified_at)
    ? 'SIGNAL_FOREX_CONNECTION_UNVERIFIED' : null;
}

/** Fail closed when Vault settings are unavailable or the latest revision has not
 * passed verification. Only an absent saved row retains the original env feed. */
export async function createConfiguredSignalForexReader(db: any, options: Parameters<typeof createSignalForexReader>[1] = {}): Promise<SignalForexReader> {
  let saved: SignalForexConnection | null;
  try { saved = await signalForexConnection(db); }
  catch {
    return {provider: 'unavailable', identity: 'unavailable', configurationError: 'SIGNAL_FOREX_SETTINGS_UNAVAILABLE',
      load: async () => ({candles: [], error: 'SIGNAL_FOREX_SETTINGS_UNAVAILABLE', source: 'signal_forex_unavailable'})};
  }
  const env = resolveSignalForexEnvironment(saved, options.env ?? signalForexEnv);
  const reader = createSignalForexReader(db, {...options, env,
    ...(saved ? {feedIdentity: saved.values.MT5_MARKET_DATA_FEED_ID ?? ''} : {})});
  const error = signalForexVerificationError(saved);
  if (!error) return reader;
  return {...reader, configurationError: error, load: async () => ({candles: [], error, source: 'signal_forex_unverified'}),
    freshQuote: async () => {throw Error(error);}};
}

export function signalForexStatus(saved: SignalForexConnection | null, fallback: ForexEnv = signalForexEnv) {
  const env = resolveSignalForexEnvironment(saved, fallback), config = signalForexConfiguration(env);
  const present = !!(config.provider === 'oanda' ? env('OANDA_SIGNAL_TOKEN') || env('OANDA_SIGNAL_ACCOUNT_ID') : config.feedId);
  return {source: saved ? 'VAULT' : present ? 'EDGE_ENVIRONMENT' : 'UNCONFIGURED', revision: saved?.revision ?? 0,
    provider: config.provider, environment: config.provider === 'oanda' ? config.environment : null,
    feed_id: config.feedId, feed_identity: config.identity, configured: config.error === null,
    state: !present ? 'UNCONFIGURED' : saved && !signalForexVerificationError(saved) ? 'VERIFIED' : 'PRESENT_UNVERIFIED',
    verified_at: saved?.verified_at ?? null, last_error: saved?.last_error ?? config.error,
    available_symbols: Array.isArray(saved?.identity.available_symbols) ? saved.identity.available_symbols : [],
    missing_symbols: Array.isArray(saved?.identity.missing_symbols) ? saved.identity.missing_symbols : [],
    token_present: !!env('OANDA_SIGNAL_TOKEN'), account_present: !!env('OANDA_SIGNAL_ACCOUNT_ID'),
    live_data_verified: false, scanning_activated: false};
}

export function signalForexValuesForSave(value: unknown): Record<string, string> {
  if (!object(value) || Object.keys(value).some(key => !isForexField(key))) throw Error('SIGNAL_FOREX_FIELDS_INVALID');
  const result: Record<string, string> = {};
  for (const [key, input] of Object.entries(value)) {
    if (typeof input !== 'string' || input.length > 1024) throw Error('SIGNAL_FOREX_FIELDS_INVALID');
    if (input.trim()) result[key] = input.trim(); // Blank means retain, never erase a saved token.
  }
  return result;
}
