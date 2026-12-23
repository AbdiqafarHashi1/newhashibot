import { providerEnvironmentContract } from './provider-environment.ts';
import { normalizedQuery, signBybitV5Get } from './bybit-v5-auth.ts';
import { observedFinancialNumber } from './provider-snapshot-admission.ts';

type JsonObject = Record<string, unknown>;
export interface AiNativeLedgerScope {
  executionAccountId: string; customerId: string; provider: 'BINANCE' | 'BYBIT'; environment: 'TESTNET' | 'DEMO' | 'LIVE';
  providerAccountId: string; providerAccountIdentity: string; executionInstanceId: string; credentialRef: string;
  accountPolicyVersion: string; baselineId: string; baselineAt: string; baselineBalance: number; currency: 'USDT';
}
export interface AiNativeLedgerEvent {
  kind: 'CASH' | 'EXECUTION'; nativeId: string; occurredAt: string;
  classification: 'TRADING' | 'DEPOSIT' | 'WITHDRAWAL' | 'ADJUSTMENT' | 'EXECUTION';
  amount: number; entry: boolean; payload: JsonObject;
}
export interface AiNativeLedgerArchive {
  state: 'READY' | 'PENDING'; archiveId: string; version: number; baselineAt: string; baselineBalance: number; through: string;
  reconciledThrough: string; highWaterThrough: string;
  eventCount: number; receiptId: string; entryDayIds: string[]; qualifyingDayIds: string[]; tradingDayBasis: 'ENTRY_DAY' | 'PROFITABLE_DAY';
  totals: { netRealizedTradingProfitAmount: number; creditedTradingProfitAmount: number; depositsAmount: number;
    withdrawalsAmount: number; nonTradingAdjustmentsAmount: number; positiveNonTradingAdjustmentsAmount: number };
}
interface MissingArchive { state: 'MISSING'; version: 0; baselineAt: string; baselineBalance: number; through: string }
export interface AiNativeLedgerBatch {
  from: string; through: string; observedAt: string; proofId: string; transactionsComplete: true; executionsComplete: true;
  events: AiNativeLedgerEvent[];
}
export interface AiNativeLedgerDatabase {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error?: { message?: string } | null }>;
}
export type AiCryptoNativeGet = (path: string, params?: Record<string, string | number>, timeoutMs?: number) => Promise<unknown>;
export type AiNativeLedgerSyncResult =
  | { state: 'SKIPPED'; reason: 'AI_NATIVE_LEDGER_BASELINE_REQUIRED' }
  | { state: 'READY'; scope: AiNativeLedgerScope; archive: AiNativeLedgerArchive }
  | { state: 'DEFERRED'; reason: 'AI_NATIVE_LEDGER_MAINTENANCE_NOT_DUE'; scope: AiNativeLedgerScope; archive: AiNativeLedgerArchive; targetThrough: string; nextDueAt: string }
  | { state: 'CATCH_UP_REQUIRED'; scope: AiNativeLedgerScope; archive: AiNativeLedgerArchive; remainingFrom: string; targetThrough: string; reason?: string };

const DAY = 86_400_000, MAX_WINDOW = 7 * DAY, MAX_PAGES = 16, MAX_EVENTS = 2000, HISTORY_DEADLINE_MS = 18_000;
export const AI_NATIVE_LEDGER_MAINTENANCE_MS = 300_000;
const object = (v: unknown): JsonObject => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw Error('AI_NATIVE_LEDGER_OBJECT_REQUIRED');
  return v as JsonObject;
};
const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.trim() === v;
const number = (v: unknown, label: string, min = -Infinity) => observedFinancialNumber(v, label, min);
const at = (v: unknown): number => {
  if (typeof v !== 'string' || !Number.isFinite(Date.parse(v))) throw Error('AI_NATIVE_LEDGER_TIME_REQUIRED');
  return Date.parse(v);
};
const iso = (v: unknown) => new Date(at(v)).toISOString();
const integer = (v: unknown, min: number) => typeof v === 'number' && Number.isSafeInteger(v) && v >= min;
const canonical = (v: unknown): string => {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(',')}}`;
  return JSON.stringify(v);
};
function errorMessage(v: unknown) { return v instanceof Error ? v.message : String(v); }

export function parseAiNativeLedgerScope(value: unknown): AiNativeLedgerScope {
  const v = object(value);
  for (const k of ['executionAccountId', 'customerId', 'providerAccountId', 'providerAccountIdentity', 'executionInstanceId', 'credentialRef', 'accountPolicyVersion', 'baselineId']) {
    if (!text(v[k])) throw Error('AI_NATIVE_LEDGER_EXACT_SCOPE_REQUIRED');
  }
  const provider = v.provider, environment = v.environment;
  if ((provider !== 'BINANCE' && provider !== 'BYBIT') || typeof environment !== 'string' || v.currency !== 'USDT') throw Error('AI_NATIVE_LEDGER_EXACT_SCOPE_REQUIRED');
  providerEnvironmentContract(provider, environment.toLowerCase());
  return { ...v, provider, environment, baselineAt: iso(v.baselineAt), baselineBalance: number(v.baselineBalance, 'LEDGER_BASELINE', Number.MIN_VALUE) } as unknown as AiNativeLedgerScope;
}

function assertScope(scope: AiNativeLedgerScope, account: JsonObject, proof: JsonObject, now: number) {
  if (scope.executionAccountId !== account.id || scope.customerId !== account.customer_id || scope.provider !== String(account.provider).toUpperCase() ||
    scope.environment !== String(account.environment).toUpperCase() || scope.providerAccountId !== account.account_id || scope.providerAccountIdentity !== account.provider_account_identity ||
    scope.executionInstanceId !== account.execution_instance_id || scope.credentialRef !== account.credential_ref || scope.accountPolicyVersion !== account.policy_version ||
    proof.customer_id !== account.customer_id || proof.account_id !== account.account_id || proof.provider !== account.provider || proof.environment !== account.environment ||
    proof.execution_instance_id !== account.execution_instance_id || proof.credential_ref !== account.credential_ref || proof.monitor_status !== 'healthy' ||
    at(proof.observed_at) > now || now - at(proof.observed_at) > 90_000 || at(scope.baselineAt) > at(proof.observed_at)) throw Error('AI_NATIVE_LEDGER_CURRENT_EXACT_PROOF_REQUIRED');
}

export function parseAiNativeLedgerArchive(value: unknown, scope: AiNativeLedgerScope): AiNativeLedgerArchive | MissingArchive {
  const v = object(value);
  if (at(v.baselineAt) !== at(scope.baselineAt) || number(v.baselineBalance, 'LEDGER_BASELINE') !== scope.baselineBalance || at(v.through) < at(scope.baselineAt)) throw Error('AI_NATIVE_LEDGER_BASELINE_CHANGED');
  if (v.state === 'MISSING') {
    if (v.version !== 0 || at(v.through) !== at(scope.baselineAt) || v.totals !== undefined) throw Error('AI_NATIVE_LEDGER_MISSING_IS_NOT_ZERO');
    return { state: 'MISSING', version: 0, baselineAt: scope.baselineAt, baselineBalance: scope.baselineBalance, through: scope.baselineAt };
  }
  if (!['READY', 'PENDING', 'APPENDED', 'RECONCILIATION_REQUIRED'].includes(String(v.state)) || !text(v.archiveId) || !text(v.receiptId) || !integer(v.version, 1) || !integer(v.eventCount, 0) ||
    !['ENTRY_DAY', 'PROFITABLE_DAY'].includes(String(v.tradingDayBasis))) throw Error('AI_NATIVE_LEDGER_VERIFIED_ARCHIVE_REQUIRED');
  const state = v.coverageState ?? v.state;
  if (!['READY', 'PENDING'].includes(String(state)) || at(v.reconciledThrough) < at(scope.baselineAt) || at(v.reconciledThrough) > at(v.through) || at(v.highWaterThrough) < at(v.through) ||
    state === 'READY' && (at(v.reconciledThrough) !== at(v.through) || at(v.highWaterThrough) !== at(v.through))) throw Error('AI_NATIVE_LEDGER_RECONCILED_FRONTIER_REQUIRED');
  const totals = object(v.totals), numbers = {} as AiNativeLedgerArchive['totals'];
  for (const k of ['netRealizedTradingProfitAmount', 'creditedTradingProfitAmount', 'depositsAmount', 'withdrawalsAmount', 'nonTradingAdjustmentsAmount', 'positiveNonTradingAdjustmentsAmount'] as const) {
    numbers[k] = number(totals[k], `LEDGER_${k}`, ['depositsAmount', 'withdrawalsAmount', 'positiveNonTradingAdjustmentsAmount'].includes(k) ? 0 : -Infinity);
  }
  if (numbers.creditedTradingProfitAmount !== numbers.netRealizedTradingProfitAmount || numbers.positiveNonTradingAdjustmentsAmount < Math.max(0, numbers.nonTradingAdjustmentsAmount)) throw Error('AI_NATIVE_LEDGER_INVALID_TOTALS');
  for (const k of ['entryDayIds', 'qualifyingDayIds']) {
    const days = v[k];
    if (!Array.isArray(days) || days.length > 10000 || new Set(days).size !== days.length || days.some(d => typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d) || d < scope.baselineAt.slice(0, 10) || d > iso(v.highWaterThrough).slice(0, 10))) throw Error('AI_NATIVE_LEDGER_VERIFIED_DAYS_REQUIRED');
  }
  return { ...v, state, baselineAt: scope.baselineAt, baselineBalance: scope.baselineBalance, through: iso(v.through),
    reconciledThrough: iso(v.reconciledThrough), highWaterThrough: iso(v.highWaterThrough), totals: numbers } as unknown as AiNativeLedgerArchive;
}

/** Official native retention, with five minutes reserved for a bounded request.
 * Binance income: three calendar months (89 days is inside every such span).
 * Bybit unified cash/executions: two years; Demo orders: seven days.
 * https://developers.binance.com/docs/derivatives/usds-margined-futures/account/rest-api/Get-Income-History
 * https://bybit-exchange.github.io/docs/v5/account/transaction-log
 * https://bybit-exchange.github.io/docs/v5/order/execution
 * https://bybit-exchange.github.io/docs/v5/demo
 */
export function aiNativeLedgerRetentionFloor(scope: Pick<AiNativeLedgerScope, 'provider' | 'environment'>, now: number) {
  return now - (scope.provider === 'BINANCE' ? 89 : scope.environment === 'DEMO' ? 7 : 730) * DAY + 300_000;
}

/** A successful short/terminal page is evidence only within an actually
 * retrievable interval. No empty historical response can create a new baseline. */
export function nextAiNativeLedgerWindow(scope: AiNativeLedgerScope, archive: AiNativeLedgerArchive | MissingArchive, through: string, now: number) {
  const cursor = at(archive.through), target = at(through), baseline = at(scope.baselineAt);
  if (cursor > target || archive.state !== 'MISSING' && at(archive.highWaterThrough) > target) throw Error('AI_NATIVE_LEDGER_NEWER_THAN_WALLET_PROOF');
  if (archive.state === 'READY' && cursor === target) return null;
  const from = Math.max(baseline, cursor - (archive.state !== 'MISSING' ? 1000 : 0));
  if (from < aiNativeLedgerRetentionFloor(scope, now)) throw Error('AI_NATIVE_LEDGER_PROVIDER_PREFIX_UNAVAILABLE');
  return { from: new Date(from).toISOString(), through: new Date(Math.min(target, from + MAX_WINDOW)).toISOString() };
}

export function normalizeAiNativeLedgerEvents(provider: 'BINANCE' | 'BYBIT', transactions: unknown[], executions: unknown[], from: string, through: string): AiNativeLedgerEvent[] {
  if (transactions.length + executions.length > MAX_EVENTS) throw Error('AI_NATIVE_LEDGER_EVENT_BOUND_EXCEEDED');
  const start = at(from), end = at(through), events = new Map<string, AiNativeLedgerEvent>();
  function add(e: AiNativeLedgerEvent) {
    if (e.nativeId.length > 240 || at(e.occurredAt) < start || at(e.occurredAt) > end || JSON.stringify(e.payload).length > 32768) throw Error('AI_NATIVE_LEDGER_EVENT_OUTSIDE_COVERAGE');
    const key = `${e.kind}:${e.nativeId}`, old = events.get(key);
    if (old && canonical(old) !== canonical(e)) throw Error('AI_NATIVE_LEDGER_CONFLICTING_NATIVE_EVENT');
    events.set(key, e);
  }
  for (const value of transactions) {
    const r = object(value), type = provider === 'BINANCE' ? r.incomeType : r.type;
    if (!text(type) || (r.asset ?? r.currency) !== 'USDT') throw Error('AI_NATIVE_LEDGER_NATIVE_CASH_MISMATCH');
    const rawId = provider === 'BINANCE' ? r.tranId : r.id;
    if ((typeof rawId !== 'string' && typeof rawId !== 'number') || String(rawId) === '' || typeof rawId === 'number' && !Number.isSafeInteger(rawId)) throw Error('AI_NATIVE_LEDGER_NATIVE_ID_REQUIRED');
    const nativeId = provider === 'BINANCE' ? `${type}:${rawId}` : String(rawId);
    const ms = number(provider === 'BINANCE' ? r.time : r.transactionTime, 'LEDGER_TIME', 0);
    if (!Number.isSafeInteger(ms)) throw Error('AI_NATIVE_LEDGER_TIME_REQUIRED');
    const amount = number(provider === 'BINANCE' ? r.income : r.change, 'LEDGER_CASH');
    if (provider === 'BYBIT') {
      const transfer = ['TRANSFER_IN', 'TRANSFER_OUT'].includes(type);
      const funding = r.funding === '' && (type === 'TRADE' || transfer) ? 0 : number(r.funding, 'LEDGER_FUNDING');
      const fee = r.fee === '' && transfer ? 0 : number(r.fee, 'LEDGER_FEE');
      if (Math.abs(number(r.cashFlow, 'LEDGER_CASHFLOW') + funding - fee - amount) > 1e-7) throw Error('AI_NATIVE_LEDGER_NATIVE_CASH_MISMATCH');
      if (!transfer && r.category !== undefined && r.category !== 'linear') throw Error('AI_NATIVE_LEDGER_UNCLASSIFIED_MARKET_CASH');
    }
    let classification: AiNativeLedgerEvent['classification'];
    if (provider === 'BINANCE' ? ['REALIZED_PNL', 'COMMISSION', 'FUNDING_FEE', 'INSURANCE_CLEAR'].includes(type) : ['TRADE', 'SETTLEMENT', 'DELIVERY'].includes(type)) classification = 'TRADING';
    else if (provider === 'BINANCE' ? type === 'TRANSFER' : ['TRANSFER_IN', 'TRANSFER_OUT'].includes(type)) classification = amount >= 0 ? 'DEPOSIT' : 'WITHDRAWAL';
    else if (provider === 'BINANCE' && ['WELCOME_BONUS', 'COMMISSION_REBATE', 'REFERRAL_KICKBACK', 'API_REBATE'].includes(type)) classification = 'ADJUSTMENT';
    else throw Error('AI_NATIVE_LEDGER_UNCLASSIFIED_CASH');
    add({ kind: 'CASH', nativeId, occurredAt: new Date(ms).toISOString(), classification, amount, entry: false, payload: r });
  }
  for (const value of executions) {
    const r = object(value);
    if (provider !== 'BYBIT' || !text(r.execId) || !text(r.symbol) || !text(r.execType)) throw Error('AI_NATIVE_LEDGER_NATIVE_EXECUTION_MISMATCH');
    const ms = number(r.execTime, 'LEDGER_EXECUTION_TIME', 0);
    if (!Number.isSafeInteger(ms)) throw Error('AI_NATIVE_LEDGER_TIME_REQUIRED');
    const entry = r.execType === 'Trade' && number(r.execQty, 'LEDGER_EXECUTION_QUANTITY', Number.MIN_VALUE) > 0 && number(r.closedSize, 'LEDGER_CLOSED_SIZE', 0) === 0;
    add({ kind: 'EXECUTION', nativeId: r.execId, occurredAt: new Date(ms).toISOString(), classification: 'EXECUTION', amount: 0, entry, payload: r });
  }
  return [...events.values()].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.kind.localeCompare(b.kind) || a.nativeId.localeCompare(b.nativeId));
}

// The income endpoint returns integer IDs as JSON numbers. An unsafe Number
// cannot be turned back into an ID. Read the original integer token instead.
// Do not change the representation of safe IDs already stored in the archive.
async function testnetIncome(raw: string, db: AiNativeLedgerDatabase, account: JsonObject) {
  const rows = JSON.parse(raw);
  if (!Array.isArray(rows) || !rows.some(row => typeof row?.tranId === 'number' && !Number.isSafeInteger(row.tranId))) return rows;
  if (account.account_mode !== 'PERSONAL' || !account.id || !account.customer_id)
    throw Error('AI_NATIVE_LEDGER_NATIVE_ID_REQUIRED');
  const grant = await db.rpc('admin_ai_demo_signal_mirror_status', { p_actor: account.customer_id, p_account: account.id });
  const status = grant.data as JsonObject | null;
  if (grant.error || status?.eligible !== true || status.configured !== true || status.enabled !== true ||
      status.mode !== 'SAMPLE_ALL_PUBLISHED') throw Error('AI_NATIVE_LEDGER_NATIVE_ID_REQUIRED');

  // Tokenize already valid JSON so quoted text cannot masquerade as a key.
  // This works on runtimes without JSON.parse reviver source context too.
  const tokens = /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[^\s]/g;
  let depth = 0, rowIndex = -1, seen = false;
  for (let part; (part = tokens.exec(raw));) {
    const token = part[0];
    if (token === '[' || token === '{') {
      if (++depth === 2) { rowIndex++; seen = false; }
    } else if (token === ']' || token === '}') {
      depth--;
    } else if (depth === 2 && token[0] === '"' && JSON.parse(token) === 'tranId' && /^\s*:/.test(raw.slice(tokens.lastIndex))) {
      if (seen) throw Error('AI_NATIVE_LEDGER_CONFLICTING_NATIVE_EVENT');
      seen = true;
      tokens.exec(raw); // colon
      const id = tokens.exec(raw)?.[0];
      const row = rows[rowIndex];
      if (typeof row?.tranId !== 'number') {
        if (typeof row?.tranId !== 'string' || !row.tranId.trim()) throw Error('AI_NATIVE_LEDGER_NATIVE_ID_REQUIRED');
        continue;
      }
      if (!id || id.length > 240 || !/^-?(0|[1-9]\d*)$/.test(id) || Number(id) !== row.tranId)
        throw Error('AI_NATIVE_LEDGER_EXACT_ID_REQUIRED');
      if (!Number.isSafeInteger(row.tranId)) row.tranId = id;
    }
  }
  return rows;
}

export async function createAiCryptoNativeGet(db: AiNativeLedgerDatabase, account: JsonObject, request: typeof fetch = fetch): Promise<AiCryptoNativeGet> {
  const provider = String(account.provider).toLowerCase();
  if (!['binance', 'bybit'].includes(provider)) throw Error('AI_NATIVE_LEDGER_PROVIDER_REQUIRED');
  const resolved = await db.rpc('resolve_execution_account_credentials', { p_customer_id: account.customer_id, p_provider: provider,
    p_account_id: account.account_id, p_execution_instance_id: account.execution_instance_id, p_credential_ref: account.credential_ref });
  const secret = object(Array.isArray(resolved.data) ? resolved.data[0] : resolved.data);
  if (resolved.error || !text(secret.api_key) || !text(secret.api_secret)) throw Error('AI_OWNED_NATIVE_CREDENTIAL_REQUIRED');
  const apiKey = secret.api_key, apiSecret = secret.api_secret, base = providerEnvironmentContract(provider, String(account.environment)).baseUrl;
  return async (path, params = {}, timeoutMs = 8000) => {
    const timestamp = String(Date.now()); let query: string, headers: Record<string, string>;
    if (provider === 'bybit') {
      query = normalizedQuery(Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])));
      const signature = await signBybitV5Get({ timestamp, apiKey, apiSecret, recvWindow: '5000', query });
      headers = { 'X-BAPI-API-KEY': apiKey, 'X-BAPI-TIMESTAMP': timestamp, 'X-BAPI-RECV-WINDOW': '5000', 'X-BAPI-SIGN': signature.signature };
    } else {
      const q = new URLSearchParams(Object.fromEntries(Object.entries({ ...params, timestamp, recvWindow: '5000' }).map(([k, v]) => [k, String(v)])));
      const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(apiSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(q.toString()));
      q.set('signature', [...new Uint8Array(signature)].map(v => v.toString(16).padStart(2, '0')).join('')); query = q.toString(); headers = { 'X-MBX-APIKEY': apiKey };
    }
    const response = await request(`${base}${path}?${query}`, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(Math.max(1, Math.min(8000, timeoutMs))), headers });
    if (!response.ok) throw Error('AI_CRYPTO_NATIVE_READ_UNAVAILABLE');
    const body = provider === 'binance' && String(account.environment).toLowerCase() === 'testnet' && path === '/fapi/v1/income'
      ? await testnetIncome(await response.text(), db, account) : await response.json();
    if (provider === 'bybit') {
      if (!body || body.retCode !== 0 || !body.result) throw Error('AI_BYBIT_NATIVE_READ_REJECTED');
      return { ...body.result, __observedTime: body.time };
    }
    if (body?.code !== undefined && body.code < 0) throw Error('AI_BINANCE_NATIVE_READ_REJECTED');
    return body;
  };
}

/** Every required page completes before a single append is attempted. Limits
 * apply to the whole request, never independently multiplied by historical age. */
export async function readAiNativeLedgerWindow(scope: AiNativeLedgerScope, range: { from: string; through: string }, get: AiCryptoNativeGet) {
  const startTime = at(range.from), endTime = at(range.through), transactions: unknown[] = [], executions: unknown[] = [];
  if (endTime < startTime || endTime - startTime > MAX_WINDOW) throw Error('AI_NATIVE_LEDGER_BOUNDED_WINDOW_REQUIRED');
  let pages = 0; const deadline = Date.now() + HISTORY_DEADLINE_MS;
  const call = async (path: string, params: Record<string, string | number>) => {
    if (++pages > MAX_PAGES) throw Error('AI_NATIVE_LEDGER_PAGE_BOUND_EXCEEDED');
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw Error('AI_NATIVE_LEDGER_HISTORY_DEADLINE');
    const result = await get(path, params, Math.min(8000, remaining));
    if (Date.now() > deadline) throw Error('AI_NATIVE_LEDGER_HISTORY_DEADLINE');
    return result;
  };
  if (scope.provider === 'BINANCE') {
    for (let page = 1; ; page++) {
      const rows = await call('/fapi/v1/income', { startTime, endTime, limit: 1000, page });
      if (!Array.isArray(rows) || rows.length > 1000) throw Error('AI_NATIVE_LEDGER_COMPLETE_CASH_PAGE_REQUIRED');
      transactions.push(...rows);
      if (transactions.length > MAX_EVENTS) throw Error('AI_NATIVE_LEDGER_EVENT_BOUND_EXCEEDED');
      if (rows.length < 1000) break;
    }
  } else {
    for (const [path, collection, limit] of [['/v5/account/transaction-log', transactions, 50], ['/v5/execution/list', executions, 100]] as const) {
      let cursor = ''; const seen = new Set<string>();
      for (;;) {
        // Cash history includes all USDT wallet changes. A category filter can
        // omit transfers; unsupported non-linear trading is explicitly held.
        const result = object(await call(path, { ...(path.includes('transaction') ? { accountType: 'UNIFIED', currency: 'USDT' } : { category: 'linear', settleCoin: 'USDT' }),
          startTime, endTime, limit, ...(cursor ? { cursor } : {}) }));
        if (!Array.isArray(result.list) || result.list.length > limit) throw Error('AI_NATIVE_LEDGER_COMPLETE_CURSOR_PAGE_REQUIRED');
        // The authenticated Demo cash endpoint returns an explicit null cursor
        // on an empty terminal page. Normalize only that exact empty shape.
        // Missing cursors, nonempty pages, other environments and the execution
        // stream retain the normal string-cursor completeness requirement.
        const emptyDemoCashTerminal = scope.provider === 'BYBIT' && scope.environment === 'DEMO' && path === '/v5/account/transaction-log' &&
          result.list.length === 0 && Object.hasOwn(result, 'nextPageCursor') && result.nextPageCursor === null;
        const next = emptyDemoCashTerminal ? '' : result.nextPageCursor;
        if (typeof next !== 'string') throw Error('AI_NATIVE_LEDGER_COMPLETE_CURSOR_PAGE_REQUIRED');
        collection.push(...result.list);
        if (transactions.length + executions.length > MAX_EVENTS) throw Error('AI_NATIVE_LEDGER_EVENT_BOUND_EXCEEDED');
        if (!next) break;
        if (seen.has(next)) throw Error('AI_NATIVE_LEDGER_REPEATED_CURSOR');
        seen.add(next); cursor = next;
      }
    }
  }
  return normalizeAiNativeLedgerEvents(scope.provider, transactions, executions, range.from, range.through);
}

/** Entry-time accounting always advances to the exact fresh wallet proof.
 * A reviewed baseline must already exist; this cannot create one. */
export async function syncAiCryptoNativeLedgerArchive(db: AiNativeLedgerDatabase, accountValue: unknown, proofValue: unknown, request: typeof fetch = fetch,
  suppliedGet?: AiCryptoNativeGet): Promise<AiNativeLedgerSyncResult> {
  return syncNativeLedgerArchive(db, accountValue, proofValue, request, suppliedGet, false);
}

/** Background maintenance stays independent of signal/GPT/entry switches.
 * Previously reconciled history needs a new interval at most every five
 * minutes; missing or incomplete history catches up on every monitor pass.
 * DEFERRED is explicitly older coverage, never current financial authority. */
export async function maintainAiCryptoNativeLedgerArchive(db: AiNativeLedgerDatabase, accountValue: unknown, proofValue: unknown, request: typeof fetch = fetch,
  suppliedGet?: AiCryptoNativeGet): Promise<AiNativeLedgerSyncResult> {
  return syncNativeLedgerArchive(db, accountValue, proofValue, request, suppliedGet, true);
}

async function syncNativeLedgerArchive(db: AiNativeLedgerDatabase, accountValue: unknown, proofValue: unknown, request: typeof fetch,
  suppliedGet: AiCryptoNativeGet | undefined, background: boolean): Promise<AiNativeLedgerSyncResult> {
  const account = object(accountValue), proof = object(proofValue);
  const resolved = await db.rpc('ai_native_ledger_scope', { p_execution_account_id: account.id, p_customer_id: account.customer_id });
  if (resolved.error) {
    if (resolved.error.message === 'AI_NATIVE_LEDGER_BASELINE_REQUIRED') return { state: 'SKIPPED', reason: 'AI_NATIVE_LEDGER_BASELINE_REQUIRED' };
    throw Error(resolved.error.message || 'AI_NATIVE_LEDGER_SCOPE_UNAVAILABLE');
  }
  const scope = parseAiNativeLedgerScope(resolved.data);
  assertScope(scope, account, proof, Date.now());
  const proofId = [scope.customerId, scope.provider.toLowerCase(), scope.providerAccountId, scope.executionInstanceId].join(':');
  if (proof.execution_scope_key !== undefined && proof.execution_scope_key !== proofId) throw Error('AI_NATIVE_LEDGER_EXACT_PROOF_KEY_REQUIRED');
  const read = await db.rpc('ai_native_ledger_read', { p_scope: scope });
  if (read.error) throw Error(read.error.message || 'AI_NATIVE_LEDGER_ARCHIVE_UNAVAILABLE');
  const stored = parseAiNativeLedgerArchive(read.data, scope), target = iso(proof.observed_at);
  const range = nextAiNativeLedgerWindow(scope, stored, target, Date.now());
  if (!range) {
    if (stored.state !== 'READY') throw Error('AI_NATIVE_LEDGER_VERIFIED_ARCHIVE_REQUIRED');
    return { state: 'READY', scope, archive: stored };
  }
  if (background && stored.state === 'READY' && at(target) - at(stored.through) < AI_NATIVE_LEDGER_MAINTENANCE_MS) {
    return { state: 'DEFERRED', reason: 'AI_NATIVE_LEDGER_MAINTENANCE_NOT_DUE', scope, archive: stored, targetThrough: target,
      nextDueAt: new Date(at(stored.through) + AI_NATIVE_LEDGER_MAINTENANCE_MS).toISOString() };
  }
  const get = suppliedGet ?? await createAiCryptoNativeGet(db, account, request);
  const events = await readAiNativeLedgerWindow(scope, range, get);
  // A slow fetch may cross a retention or fresh-wallet boundary. Recheck before
  // claiming completeness; the database also validates the current exact proof.
  assertScope(scope, account, proof, Date.now());
  if (at(range.from) < aiNativeLedgerRetentionFloor(scope, Date.now())) throw Error('AI_NATIVE_LEDGER_PROVIDER_PREFIX_UNAVAILABLE');
  const batch: AiNativeLedgerBatch = { ...range, observedAt: target, proofId, transactionsComplete: true, executionsComplete: true, events };
  const saved = await db.rpc('ai_native_ledger_append', { p_scope: scope, p_expected_version: stored.version, p_batch: batch });
  if (saved.error) throw Error(saved.error.message || 'AI_NATIVE_LEDGER_APPEND_UNAVAILABLE');
  const archive = parseAiNativeLedgerArchive(saved.data, scope);
  const acknowledgment = object(saved.data);
  if (archive.state === 'MISSING' || archive.version !== stored.version + 1) throw Error('AI_NATIVE_LEDGER_APPEND_READBACK_REQUIRED');
  if (acknowledgment.state === 'RECONCILIATION_REQUIRED') {
    if (archive.state !== 'PENDING' || at(archive.through) !== at(archive.reconciledThrough)) throw Error('AI_NATIVE_LEDGER_APPEND_READBACK_REQUIRED');
    return { state: 'CATCH_UP_REQUIRED', scope, archive, remainingFrom: archive.through, targetThrough: target, reason: 'AI_NATIVE_LEDGER_WALLET_RECONCILIATION_REQUIRED' };
  }
  if (acknowledgment.state !== 'APPENDED' || at(archive.through) !== at(range.through)) throw Error('AI_NATIVE_LEDGER_APPEND_READBACK_REQUIRED');
  return archive.state === 'READY' && at(archive.through) === at(target) ? { state: 'READY', scope, archive } : { state: 'CATCH_UP_REQUIRED', scope, archive, remainingFrom: archive.through, targetThrough: target };
}

export function aiNativeLedgerSyncReason(error: unknown) {
  const reason = errorMessage(error);
  return /^[A-Z0-9_]{4,120}$/.test(reason) ? reason : 'AI_NATIVE_LEDGER_UNAVAILABLE';
}
