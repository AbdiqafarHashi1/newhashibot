/** HashiBot-only credentials. Browser responses must use signalConnectionStatus, never values. */
export const SIGNAL_SERVICE_FIELDS = {
  OPENAI: ['OPENAI_API_KEY'],
  TELEGRAM: ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_WEBHOOK_SECRET', 'TELEGRAM_WORKER_SECRET'],
} as const;
export type SignalService = keyof typeof SIGNAL_SERVICE_FIELDS;
export type SignalEnv = (key: string) => string | undefined;
export type SignalConnection = {
  revision: number; verified_revision: number | null; verified_at: string | null;
  last_error: string | null; identity: Record<string, string>; values: Record<string, string>;
};
export type SignalConnections = Partial<Record<SignalService, SignalConnection>>;
export const signalDefaultEnv: SignalEnv = key => (globalThis as {Deno?: {env: {get(key: string): string | undefined}}}).Deno?.env.get(key);
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export async function loadSignalConnections(db: any): Promise<SignalConnections> {
  const {data, error} = await db.rpc('load_hashibot_signal_connections');
  if (error || !record(data)) throw Error('SIGNAL_CONNECTIONS_UNAVAILABLE');
  const result: SignalConnections = {};
  for (const service of Object.keys(SIGNAL_SERVICE_FIELDS) as SignalService[]) {
    const row = data[service];
    if (row == null) continue;
    if (!record(row) || !Number.isSafeInteger(row.revision) || Number(row.revision) < 1 || !record(row.values)
      || Object.entries(row.values).some(([key, value]) => !(SIGNAL_SERVICE_FIELDS[service] as readonly string[]).includes(key) || typeof value !== 'string'))
      throw Error('SIGNAL_CONNECTIONS_UNAVAILABLE');
    result[service] = row as unknown as SignalConnection;
  }
  return result;
}

/** Explicit saved credentials take precedence. A new/replaced key cannot run until verified.
 * With no saved override, existing Edge environment connections continue unchanged. */
export function resolveSignalEnvironment(connections: SignalConnections, fallback: SignalEnv, allowUnverified = false): SignalEnv {
  return key => {
    const service = (Object.keys(SIGNAL_SERVICE_FIELDS) as SignalService[]).find(s => (SIGNAL_SERVICE_FIELDS[s] as readonly string[]).includes(key));
    const saved = service && connections[service];
    if (!saved) return fallback(key);
    if (!allowUnverified && saved.verified_revision !== saved.revision) return undefined;
    return saved.values[key] || undefined;
  };
}

// A Supabase client is request-scoped in the Edge handlers. Reuse one secret read
// within that request, without process-global environment mutation or a stale TTL.
const reads = new WeakMap<object, Promise<SignalConnections>>();
export function clearSignalConnectionCache(db: object) { reads.delete(db); }
export async function signalServiceEnvironment(db: any, fallback: SignalEnv = signalDefaultEnv): Promise<SignalEnv> {
  let pending = reads.get(db);
  if (!pending) { pending = loadSignalConnections(db); reads.set(db, pending); }
  return resolveSignalEnvironment(await pending, fallback);
}
/** Optional notification failure must never abort native position management.
 * Delivery sees an absent token and holds; admin inspection separately reports unavailable. */
export async function signalBotToken(db: any, requireStore = false): Promise<string> {
  try { return (await signalServiceEnvironment(db))('TELEGRAM_BOT_TOKEN') ?? ''; }
  catch { if (requireStore) throw Error('SIGNAL_CONNECTIONS_UNAVAILABLE'); return ''; }
}

export function signalConnectionStatus(service: SignalService, saved: SignalConnection | undefined, fallback: SignalEnv, analysisModel?: string) {
  const env = saved ? (key: string) => saved.values[key] : fallback;
  const key = SIGNAL_SERVICE_FIELDS[service][0];
  const modelChanged = service === 'OPENAI' && analysisModel !== undefined && saved?.identity?.model !== analysisModel;
  return {
    service, source: saved ? 'VAULT' : env(key) ? 'EDGE_ENVIRONMENT' : 'UNCONFIGURED',
    revision: saved?.revision ?? 0, configured: !!env(key),
    state: !env(key) ? 'UNCONFIGURED' : saved?.verified_revision === saved?.revision && saved?.verified_at && !modelChanged ? 'AUTH_VERIFIED' : 'PRESENT_UNVERIFIED',
    verified_at: saved?.verified_at ?? null, identity: saved?.identity ?? {}, last_error: modelChanged && saved?.verified_at ? 'MODEL_CHECK_REQUIRED' : saved?.last_error ?? null,
    fields: Object.fromEntries(SIGNAL_SERVICE_FIELDS[service].map(name => [name, {present: !!env(name)}])),
  };
}

export function signalValuesForSave(service: SignalService, input: unknown): Record<string, string> {
  if (!record(input) || Object.keys(input).some(key => !(SIGNAL_SERVICE_FIELDS[service] as readonly string[]).includes(key)))
    throw Error('SIGNAL_CONNECTION_FIELDS_INVALID');
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(input)) {
    if (typeof value !== 'string' || value.length > 1024) throw Error('SIGNAL_CONNECTION_FIELDS_INVALID');
    if (!value.trim()) continue; // An empty password input never deletes an existing connection.
    const clean = value.trim();
    if (key === 'TELEGRAM_BOT_TOKEN' ? !/^[0-9]{5,20}:[A-Za-z0-9_-]{20,200}$/.test(clean)
      : key === 'OPENAI_API_KEY' ? !/^[A-Za-z0-9_.-]{20,1024}$/.test(clean) : !/^[A-Za-z0-9_-]{32,256}$/.test(clean))
      throw Error('SIGNAL_CONNECTION_FIELDS_INVALID');
    out[key] = clean;
  }
  return out;
}
