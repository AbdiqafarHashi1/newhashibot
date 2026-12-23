import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aiNativeLedgerRetentionFloor, nextAiNativeLedgerWindow, normalizeAiNativeLedgerEvents, parseAiNativeLedgerArchive,
  readAiNativeLedgerWindow, syncAiCryptoNativeLedgerArchive, maintainAiCryptoNativeLedgerArchive, AI_NATIVE_LEDGER_MAINTENANCE_MS, type AiNativeLedgerArchive, type AiNativeLedgerDatabase,
  type AiNativeLedgerScope, createAiCryptoNativeGet,
} from '../../supabase/functions/_shared/ai-native-ledger-archive.ts';
import { deriveCryptoAiNativeLedger, type AiCryptoNativeInputs } from '../../supabase/functions/_shared/crypto-ai-objective-evidence.ts';

const DAY = 86_400_000;
async function incomeRead(raw:string,owner=true,environment='testnet',mode='PERSONAL',path='/fapi/v1/income'){
  let grantReads=0;
  const db:AiNativeLedgerDatabase={rpc:async(name,args)=>{
    if(name==='resolve_execution_account_credentials')return {data:{api_key:'fixture',api_secret:'fixture'}};
    assert.equal(name,'admin_ai_demo_signal_mirror_status');
    assert.deepEqual(args,{p_actor:'owner',p_account:'demo'});
    grantReads++;
    return {data:{eligible:owner,enabled:owner,configured:owner,mode:'SAMPLE_ALL_PUBLISHED'}};
  }};
  const fake=async(url:any,init?:RequestInit)=>{
    assert.equal(init?.method,'GET');
    assert.equal(new URL(url).pathname,path);
    return new Response(raw);
  };
  const get=await createAiCryptoNativeGet(db,{id:'demo',customer_id:'owner',provider:'binance',environment,account_mode:mode},fake);
  const rows=await get(path) as any[];
  return {rows,grantReads};
}
test('owned testnet income preserves exact oversized transaction numbers and safe archive representations',async()=>{
  const {rows,grantReads}=await incomeRead('[{"tranId":9007199254740992,"info":"\\"tranId\\":400","nested":{"tranId":4}},{"tranId":9007199254740993},{"tranId":14},{"tranId":"015"},{"tranId":-9223372036854775808}]');
  assert.equal(grantReads,1);
  assert.deepEqual(rows.map(x=>x.tranId),['9007199254740992','9007199254740993',14,'015','-9223372036854775808']);
  assert.equal(rows[0].nested.tranId,4);
  const cash=rows.map(r=>({...r,asset:'USDT',income:'-0.05',incomeType:'FUNDING_FEE',time:1000}));
  const events=(input:any[])=>normalizeAiNativeLedgerEvents('BINANCE',input,[],new Date(0).toISOString(),new Date(2000).toISOString());
  assert.equal(events([...cash,cash[0]]).length,5);
  assert.throws(()=>events([...cash,{...cash[0],income:'1'}]),/CONFLICTING/);
  assert.throws(()=>events([{...cash[0],tranId:9007199254740992}]),/NATIVE_ID_REQUIRED/);
});
test('ID recovery requires the specific account, grant, endpoint and raw integer token',async()=>{
  const raw='[{"tranId":9007199254740993}]';
  await assert.rejects(incomeRead(raw,false),/NATIVE_ID_REQUIRED/);
  await assert.rejects(incomeRead(raw,true,'testnet','FUNDED'),/NATIVE_ID_REQUIRED/);
  for(const data of ['[{"tranId":1.23}]','[{"tranId":1e25}]','[{"tranId":2,"tranId":9007199254740993}]'])
    await assert.rejects(incomeRead(data),/EXACT_ID_REQUIRED|CONFLICTING/);
  for(const x of [await incomeRead('[{"tranId":123}]'),await incomeRead(raw,true,'live'),await incomeRead(raw,true,'testnet','PERSONAL','/fapi/v1/userTrades')]){
    assert.equal(x.grantReads,0);assert.equal(typeof x.rows[0].tranId,'number');
  }
});
const iso = (v: number) => new Date(v).toISOString();
function fixture(provider: 'BINANCE' | 'BYBIT' = 'BYBIT', ageDays = 1) {
  const now = Date.now(), through = iso(now - 1000), baselineAt = iso(now - ageDays * DAY);
  const scope: AiNativeLedgerScope = { executionAccountId: 'account-a', customerId: 'customer-a', provider, environment: provider === 'BINANCE' ? 'TESTNET' : 'DEMO',
    providerAccountId: 'native-a', providerAccountIdentity: 'actual-provider-a', executionInstanceId: 'instance-a', credentialRef: 'vault-a',
    accountPolicyVersion: 'opaque-policy-v3', baselineId: 'personal:original-reviewed-snapshot', baselineAt, baselineBalance: 1000, currency: 'USDT' };
  const account = { id: scope.executionAccountId, customer_id: scope.customerId, account_id: scope.providerAccountId, provider_account_identity: scope.providerAccountIdentity,
    provider: provider.toLowerCase(), environment: scope.environment.toLowerCase(), execution_instance_id: scope.executionInstanceId, credential_ref: scope.credentialRef, policy_version: scope.accountPolicyVersion };
  const proof = { ...account, monitor_status: 'healthy', observed_at: through };
  const missing = { state: 'MISSING', version: 0, baselineAt, baselineBalance: 1000, through: baselineAt };
  function projection(at = through, version = 1, state: 'READY' | 'PENDING' = 'READY'): AiNativeLedgerArchive {
    return { state, archiveId: 'archive-1', version, baselineAt, baselineBalance: 1000, through: at,
      reconciledThrough: state === 'READY' ? at : baselineAt, highWaterThrough: at, eventCount: 0, receiptId: `receipt-${version}`,
      entryDayIds: [], qualifyingDayIds: [], tradingDayBasis: 'ENTRY_DAY', totals: { netRealizedTradingProfitAmount: 0, creditedTradingProfitAmount: 0,
        depositsAmount: 0, withdrawalsAmount: 0, nonTradingAdjustmentsAmount: 0, positiveNonTradingAdjustmentsAmount: 0 } };
  }
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  let stored: unknown = missing;
  const db: AiNativeLedgerDatabase = { rpc: async (name, args) => {
    calls.push({ name, args });
    if (name === 'ai_native_ledger_scope') return { data: scope };
    if (name === 'ai_native_ledger_read') return { data: stored };
    if (name === 'resolve_execution_account_credentials') return { data: { api_key: 'fixture-key', api_secret: 'fixture-secret' } };
    if (name === 'ai_native_ledger_append') {
      const batch = args.p_batch as { through: string }, end = batch.through, version = Number(args.p_expected_version) + 1;
      stored = projection(end, version, end === through ? 'READY' : 'PENDING');
      return { data: { ...stored as object, state: 'APPENDED', coverageState: end === through ? 'READY' : 'PENDING' } };
    }
    throw Error(`unexpected fixture RPC ${name}`);
  } };
  return { now, scope, account, proof, through, missing, projection, db, calls, store: (v: unknown) => { stored = v; } };
}
const noNetwork: typeof fetch = async () => { throw Error('REAL_NETWORK_FORBIDDEN'); };

test('background maintenance defers reconciled history for five minutes while entry accounting still advances to the fresh proof', async () => {
  const x = fixture(), cursor = iso(Date.parse(x.through) - 60_000); x.store(x.projection(cursor, 8));
  const deferred = await maintainAiCryptoNativeLedgerArchive(x.db, x.account, x.proof, noNetwork);
  assert.equal(deferred.state, 'DEFERRED'); if (deferred.state !== 'DEFERRED') throw Error('fixture');
  assert.equal(deferred.reason, 'AI_NATIVE_LEDGER_MAINTENANCE_NOT_DUE');
  assert.equal(deferred.archive.through, cursor); assert.equal(deferred.targetThrough, x.through);
  assert.equal(deferred.nextDueAt, iso(Date.parse(cursor) + AI_NATIVE_LEDGER_MAINTENANCE_MS));
  assert.deepEqual(x.calls.map(c => c.name), ['ai_native_ledger_scope', 'ai_native_ledger_read']);
  let reads = 0;
  const current = await syncAiCryptoNativeLedgerArchive(x.db, x.account, x.proof, noNetwork, async () => { reads++; return { list: [], nextPageCursor: '' }; });
  assert.equal(reads, 2); assert.equal(current.state, 'READY');
  if (current.state !== 'READY') throw Error('fixture');
  assert.equal(current.archive.through, x.through); assert.equal(current.archive.version, 9);
});

test('background maintenance fetches at the five-minute boundary and never delays missing or PENDING reconciliation', async () => {
  for (const prior of ['READY', 'PENDING', 'MISSING'] as const) {
    const x = fixture('BINANCE');
    if (prior !== 'MISSING') x.store(x.projection(iso(Date.parse(x.through) - (prior === 'READY' ? AI_NATIVE_LEDGER_MAINTENANCE_MS : 1000)), 4, prior));
    let reads = 0;
    const result = await maintainAiCryptoNativeLedgerArchive(x.db, x.account, x.proof, noNetwork, async () => { reads++; return []; });
    assert.equal(reads, 1, prior); assert.equal(result.state, 'READY', prior);
    assert.equal(x.calls.filter(c => c.name === 'ai_native_ledger_append').length, 1, prior);
  }
});

test('background cadence cannot defer foreign, stale or future proof and cannot apply a newer archive backwards', async () => {
  const x = fixture(); x.store(x.projection(iso(Date.parse(x.through) - 1000), 2));
  for (const change of [{ customer_id: 'foreign' }, { execution_scope_key: 'foreign' }, { observed_at: iso(x.now - 100_000) }, { observed_at: iso(x.now + 100_000) }]) {
    await assert.rejects(maintainAiCryptoNativeLedgerArchive(x.db, x.account, { ...x.proof, ...change }, noNetwork), /EXACT.*PROOF|PROOF.*KEY/);
  }
  x.store(x.projection(iso(Date.parse(x.through) + 1), 3));
  await assert.rejects(maintainAiCryptoNativeLedgerArchive(x.db, x.account, x.proof, noNetwork), /NEWER_THAN_WALLET_PROOF/);
  assert.equal(x.calls.some(c => ['ai_native_ledger_append', 'resolve_execution_account_credentials'].includes(c.name)), false);
});

test('a 120-day original baseline reads only its archived recent tail and preserves the original native scope', async () => {
  const x = fixture('BYBIT', 120), cursor = iso(x.now - 3000); x.store(x.projection(cursor, 25));
  const paths: string[] = [];
  const result = await syncAiCryptoNativeLedgerArchive(x.db, x.account, x.proof, noNetwork, async (path, params) => {
    paths.push(path); assert.equal(params?.startTime, x.now - 4000); assert.equal(params?.endTime, x.now - 1000);
    assert.notEqual(params?.startTime, Date.parse(x.scope.baselineAt));
    return { list: [], nextPageCursor: '' };
  });
  assert.equal(result.state, 'READY'); if (result.state !== 'READY') throw Error('fixture');
  assert.equal(result.archive.version, 26); assert.equal(result.archive.baselineAt, x.scope.baselineAt);
  assert.deepEqual(paths, ['/v5/account/transaction-log', '/v5/execution/list']);
  const append = x.calls.find(c => c.name === 'ai_native_ledger_append')!;
  assert.equal(append.args.p_expected_version, 25); assert.deepEqual(append.args.p_scope, x.scope);
});

test('a missing old Demo prefix is held before credentials or any provider traffic; existing old archive remains usable', async () => {
  const x = fixture('BYBIT', 8);
  await assert.rejects(syncAiCryptoNativeLedgerArchive(x.db, x.account, x.proof, noNetwork), /PROVIDER_PREFIX_UNAVAILABLE/);
  assert.deepEqual(x.calls.map(c => c.name), ['ai_native_ledger_scope', 'ai_native_ledger_read']);
  x.store(x.projection(x.through, 99));
  const result = await syncAiCryptoNativeLedgerArchive(x.db, x.account, x.proof, noNetwork);
  assert.equal(result.state, 'READY');
});

test('old retained Binance gaps catch up by one bounded completed window and remain PENDING', async () => {
  const x = fixture('BINANCE', 50); let requests = 0;
  const result = await syncAiCryptoNativeLedgerArchive(x.db, x.account, x.proof, noNetwork, async (path, params) => {
    requests++; assert.equal(path, '/fapi/v1/income');
    assert.equal(params?.endTime as number - (params?.startTime as number), 7 * DAY); return [];
  });
  assert.equal(requests, 1); assert.equal(result.state, 'CATCH_UP_REQUIRED');
  if (result.state !== 'CATCH_UP_REQUIRED') throw Error('fixture');
  assert.equal(result.archive.state, 'PENDING'); assert.equal(result.archive.reconciledThrough, x.scope.baselineAt);
  assert.equal(result.remainingFrom, iso(Date.parse(x.scope.baselineAt) + 7 * DAY));
});

test('a newer archive or unverified high-water cannot be applied to an older wallet snapshot', async () => {
  const x = fixture(), newer = x.projection(iso(x.now), 3); x.store(newer);
  await assert.rejects(syncAiCryptoNativeLedgerArchive(x.db, x.account, x.proof, noNetwork), /NEWER_THAN_WALLET_PROOF/);
  x.store({ ...x.projection(x.scope.baselineAt, 4, 'PENDING'), highWaterThrough: iso(x.now) });
  await assert.rejects(syncAiCryptoNativeLedgerArchive(x.db, x.account, x.proof, noNetwork), /NEWER_THAN_WALLET_PROOF/);
});

test('archive read or exact scope failure never turns into zero history or a provider fallback', async () => {
  const x = fixture(); let requests = 0;
  const broken: AiNativeLedgerDatabase = { rpc: async (name, args) => name === 'ai_native_ledger_read' ? { data: null, error: { message: 'archive unavailable' } } : x.db.rpc(name, args) };
  const request: typeof fetch = async () => { requests++; throw Error('forbidden'); };
  await assert.rejects(syncAiCryptoNativeLedgerArchive(broken, x.account, x.proof, request), /archive unavailable/);
  await assert.rejects(syncAiCryptoNativeLedgerArchive(x.db, { ...x.account, credential_ref: 'another-key' }, x.proof, request), /EXACT_PROOF/);
  assert.equal(requests, 0); assert.equal(x.calls.some(c => c.name === 'ai_native_ledger_append'), false);
  assert.throws(() => parseAiNativeLedgerArchive({ ...x.missing, totals: x.projection().totals }, x.scope), /MISSING_IS_NOT_ZERO/);
});

test('history-only sync skips an unreviewed baseline without activating a service or requesting fees', async () => {
  const x = fixture();
  const db: AiNativeLedgerDatabase = { rpc: async name => {
    assert.equal(name, 'ai_native_ledger_scope'); return { data: null, error: { message: 'AI_NATIVE_LEDGER_BASELINE_REQUIRED' } };
  } };
  assert.deepEqual(await syncAiCryptoNativeLedgerArchive(db, x.account, x.proof, noNetwork), { state: 'SKIPPED', reason: 'AI_NATIVE_LEDGER_BASELINE_REQUIRED' });
});

test('both Bybit streams finish all cursor pages, with correct50/100 limits and all wallet cash changes included', async () => {
  const x = fixture(); let cash = 0, execution = 0;
  const events = await readAiNativeLedgerWindow(x.scope, { from: x.scope.baselineAt, through: x.through }, async (path, params) => {
    assert.equal(params?.startTime, Date.parse(x.scope.baselineAt)); assert.equal(params?.endTime, Date.parse(x.through));
    if (path.includes('transaction')) {
      cash++; assert.equal(params?.limit, 50); assert.equal(params?.currency, 'USDT'); assert.equal(params?.category, undefined);
      assert.equal(params?.cursor, cash === 1 ? undefined : 'cash-next');
      return { list: [], nextPageCursor: cash === 1 ? 'cash-next' : '' };
    }
    execution++; assert.equal(params?.limit, 100); assert.equal(params?.settleCoin, 'USDT'); assert.equal(params?.category, 'linear');
    return { list: [], nextPageCursor: '' };
  });
  assert.equal(cash, 2); assert.equal(execution, 1); assert.deepEqual(events, []);
});

test('a complete cash stream and incomplete execution stream never append coverage', async () => {
  for (const cashCursor of ['', null]) {
    const x = fixture();
    await assert.rejects(syncAiCryptoNativeLedgerArchive(x.db, x.account, x.proof, noNetwork, async path =>
      path.includes('transaction') ? { list: [], nextPageCursor: cashCursor } : { list: [] }), /COMPLETE_CURSOR_PAGE/);
    assert.equal(x.calls.some(c => c.name === 'ai_native_ledger_append'), false);
  }
});

test('Bybit Demo cash history follows a nonempty string cursor to its explicit empty-null terminal before reading executions', async () => {
  const x = fixture(), paths: string[] = [];
  const cash = Array.from({ length: 3 }, (_, i) => ({ id: `native-cash-${i}`, type: 'TRADE', category: 'linear', currency: 'USDT',
    transactionTime: String(x.now - 3000 + i), change: '1', cashFlow: '1.1', funding: '', fee: '0.1' }));
  const events = await readAiNativeLedgerWindow(x.scope, { from: x.scope.baselineAt, through: x.through }, async (path, params) => {
    paths.push(path);
    if (path === '/v5/account/transaction-log') {
      assert.equal(params?.limit, 50);
      if (!params?.cursor) return { list: cash, nextPageCursor: 'demo-cash-next' };
      assert.equal(params.cursor, 'demo-cash-next');
      return { list: [], nextPageCursor: null };
    }
    assert.equal(params?.limit, 100); assert.equal(params?.cursor, undefined);
    return { list: [], nextPageCursor: '' };
  });
  assert.deepEqual(paths, ['/v5/account/transaction-log', '/v5/account/transaction-log', '/v5/execution/list']);
  assert.deepEqual(events.map(e => e.nativeId), cash.map(e => e.id));
  assert.ok(events.every(e => e.kind === 'CASH' && e.classification === 'TRADING' && e.amount === 1));
});

test('explicit null is terminal only for an empty Bybit Demo cash page, with authenticated transport and full scope preserved', async () => {
  const x = fixture();
  const results: unknown[] = [{ list: [] }, { list: [], nextPageCursor: undefined }, { list: [], nextPageCursor: 0 },
    { list: [{}], nextPageCursor: null }, { list: Array(50).fill({}), nextPageCursor: null },
    Object.assign(Object.create({ nextPageCursor: null }), { list: [] })];
  for (const result of results) await assert.rejects(readAiNativeLedgerWindow(x.scope, { from: x.scope.baselineAt, through: x.through }, async () => result), /COMPLETE_CURSOR_PAGE/);
  await assert.rejects(readAiNativeLedgerWindow({ ...x.scope, environment: 'LIVE' }, { from: x.scope.baselineAt, through: x.through }, async () => ({ list: [], nextPageCursor: null })), /COMPLETE_CURSOR_PAGE/);
  await assert.rejects(readAiNativeLedgerWindow(x.scope, { from: x.scope.baselineAt, through: x.through }, async path =>
    ({ list: [], nextPageCursor: path.includes('transaction') ? '' : null })), /COMPLETE_CURSOR_PAGE/);

  const requests: string[] = [];
  const request: typeof fetch = async (url, options) => {
    const u = new URL(String(url)); requests.push(u.pathname);
    assert.equal(u.origin, 'https://api-demo.bybit.com'); assert.equal(options?.method, 'GET');
    assert.equal((options?.headers as Record<string,string>)['X-BAPI-API-KEY'], 'fixture-key');
    return Response.json({ retCode: 0, retMsg: 'OK', result: { list: [], nextPageCursor: u.pathname.includes('transaction') ? null : '' }, time: x.now });
  };
  const synced = await syncAiCryptoNativeLedgerArchive(x.db, x.account, x.proof, request);
  assert.equal(synced.state, 'READY');
  assert.deepEqual(requests, ['/v5/account/transaction-log', '/v5/execution/list']);
  assert.deepEqual(x.calls.find(c => c.name === 'ai_native_ledger_append')?.args.p_scope, x.scope);

  const rejected = fixture();
  await assert.rejects(syncAiCryptoNativeLedgerArchive(rejected.db, rejected.account, rejected.proof,
    async () => Response.json({ retCode: 10001, result: { list: [], nextPageCursor: null } })), /AI_BYBIT_NATIVE_READ_REJECTED/);
  await assert.rejects(syncAiCryptoNativeLedgerArchive(rejected.db, rejected.account, rejected.proof,
    async () => Response.json({ retCode: 0, result: { list: [], nextPageCursor: null } }, { status: 403 })), /AI_CRYPTO_NATIVE_READ_UNAVAILABLE/);
  assert.equal(rejected.calls.some(c => c.name === 'ai_native_ledger_append'), false);
});

test('repeated cursor, total page budget and oversized pages fail before a verified interval is returned', async () => {
  const x = fixture();
  await assert.rejects(readAiNativeLedgerWindow(x.scope, { from: x.scope.baselineAt, through: x.through }, async () => ({ list: [], nextPageCursor: 'repeated' })), /REPEATED_CURSOR/);
  let pages = 0;
  await assert.rejects(readAiNativeLedgerWindow(x.scope, { from: x.scope.baselineAt, through: x.through }, async () => ({ list: [], nextPageCursor: `page-${++pages}` })), /PAGE_BOUND_EXCEEDED/);
  assert.equal(pages, 16);
  await assert.rejects(readAiNativeLedgerWindow(x.scope, { from: x.scope.baselineAt, through: x.through }, async () => ({ list: Array(51).fill({}), nextPageCursor: '' })), /COMPLETE_CURSOR_PAGE/);
});

test('history reads share an18-second deadline and each request receives only its remaining timeout', async t => {
  const x = fixture(); let now = x.now, calls = 0; const timeouts: number[] = [];
  t.mock.method(Date, 'now', () => now);
  await assert.rejects(readAiNativeLedgerWindow(x.scope, { from: x.scope.baselineAt, through: x.through }, async (_path, _params, timeout) => {
    calls++; timeouts.push(timeout!); now += calls === 1 ? 7000 : calls === 2 ? 7000 : 5000;
    return { list: [], nextPageCursor: String(calls) };
  }), /HISTORY_DEADLINE/);
  assert.equal(calls, 3); assert.deepEqual(timeouts, [8000, 8000, 4000]);
});

test('exact native duplicates dedupe, changed IDs or unknown cash never become a completed batch', () => {
  const x = fixture('BINANCE'), time = x.now - 2000;
  const row = { tranId: 'native-1', incomeType: 'REALIZED_PNL', asset: 'USDT', income: '5', time };
  const first = normalizeAiNativeLedgerEvents('BINANCE', [row, { ...row }], [], x.scope.baselineAt, x.through);
  assert.equal(first.length, 1); assert.equal(first[0].amount, 5); assert.equal(first[0].nativeId, 'REALIZED_PNL:native-1');
  assert.throws(() => normalizeAiNativeLedgerEvents('BINANCE', [row, { ...row, income: '6' }], [], x.scope.baselineAt, x.through), /CONFLICTING_NATIVE_EVENT/);
  assert.throws(() => normalizeAiNativeLedgerEvents('BINANCE', [{ ...row, incomeType: 'UNKNOWN_BONUS' }], [], x.scope.baselineAt, x.through), /UNCLASSIFIED_CASH/);
  assert.throws(() => normalizeAiNativeLedgerEvents('BINANCE', [{ ...row, time: x.now }], [], x.scope.baselineAt, x.through), /OUTSIDE_COVERAGE/);
});

test('Bybit actual fee/funding arithmetic and execution entry facts are retained', () => {
  const x = fixture(), time = x.now - 2000;
  const cash = { id: 'cash-1', type: 'TRADE', category: 'linear', currency: 'USDT', change: '-1', cashFlow: '0', fee: '1', funding: '', transactionTime: String(time) };
  const fill = { execId: 'fill-1', symbol: 'BTCUSDT', execTime: String(time), execType: 'Trade', execQty: '0.1', closedSize: '0' };
  const events = normalizeAiNativeLedgerEvents('BYBIT', [cash], [fill], x.scope.baselineAt, x.through);
  assert.equal(events.find(e => e.kind === 'CASH')?.amount, -1); assert.equal(events.find(e => e.kind === 'EXECUTION')?.entry, true);
  assert.throws(() => normalizeAiNativeLedgerEvents('BYBIT', [{ ...cash, fee: undefined }], [], x.scope.baselineAt, x.through));
  assert.throws(() => normalizeAiNativeLedgerEvents('BYBIT', [{ ...cash, category: 'spot' }], [], x.scope.baselineAt, x.through), /UNCLASSIFIED_MARKET_CASH/);
});

test('a failed wallet match is PENDING with the rewind reason, never a successful admission projection', async () => {
  const x = fixture(), pending = { ...x.projection(x.scope.baselineAt, 1, 'PENDING'), highWaterThrough: x.through };
  const db: AiNativeLedgerDatabase = { rpc: async (name, args) => name === 'ai_native_ledger_append' ? {
    data: { ...pending, state: 'RECONCILIATION_REQUIRED', coverageState: 'PENDING', reason: 'AI_NATIVE_LEDGER_WALLET_RECONCILIATION_REQUIRED' },
  } : x.db.rpc(name, args) };
  const result = await syncAiCryptoNativeLedgerArchive(db, x.account, x.proof, noNetwork, async () => ({ list: [], nextPageCursor: '' }));
  assert.equal(result.state, 'CATCH_UP_REQUIRED'); if (result.state !== 'CATCH_UP_REQUIRED') throw Error('fixture');
  assert.equal(result.reason, 'AI_NATIVE_LEDGER_WALLET_RECONCILIATION_REQUIRED'); assert.equal(result.remainingFrom, x.scope.baselineAt);
});

test('append version or acknowledged coverage mismatch remains unavailable', async () => {
  const x = fixture();
  const db: AiNativeLedgerDatabase = { rpc: async (name, args) => name === 'ai_native_ledger_append' ? {
    data: { ...x.projection(x.through, 3), state: 'APPENDED', coverageState: 'READY' },
  } : x.db.rpc(name, args) };
  await assert.rejects(syncAiCryptoNativeLedgerArchive(db, x.account, x.proof, noNetwork, async () => ({ list: [], nextPageCursor: '' })), /APPEND_READBACK_REQUIRED/);
});

test('source-bound retained totals reach the original native ledger without double-counting a tail', () => {
  const x = fixture('BYBIT', 120), archive = x.projection();
  archive.totals = { netRealizedTradingProfitAmount: 30, creditedTradingProfitAmount: 30, depositsAmount: 100, withdrawalsAmount: 10, nonTradingAdjustmentsAmount: 0, positiveNonTradingAdjustmentsAmount: 20 };
  const policy = { schema: 'ai-execution-account/v1', source: 'AI_ONLY', version: 1, enabled: true, market: 'crypto', objective: 'PERSONAL_GROWTH', harvest_mode: 'PERCENT_TARGET', harvest_target_pct: 5,
    asset_selection: { mode: 'INHERIT_SHARED' }, source_mappings: [], personal_capital: null };
  const account = { ...x.account, policy_overrides: { ai_execution: policy } };
  const native = { historyFrom: x.scope.baselineAt, historyThrough: x.through, transactions: [], executions: [], archivedLedger: { scope: x.scope, projection: archive } } as unknown as AiCryptoNativeInputs;
  const ledger = deriveCryptoAiNativeLedger({ account, native, balance: 1120, baselineBalance: 1000, snapshotId: 'real-proof' });
  assert.equal(ledger.from, x.scope.baselineAt); assert.equal(ledger.netRealizedTradingProfitAmount, 30); assert.equal(ledger.positiveNonTradingAdjustmentsAmount, 20);
  assert.ok(ledger.sourceIds.some(id => id.includes('native-interval:receipt-1')));
  assert.throws(() => deriveCryptoAiNativeLedger({ account, native: { ...native, transactions: [{}] }, balance: 1120, baselineBalance: 1000, snapshotId: 'proof' }), /RECONCILED_SCOPE/);
  assert.throws(() => deriveCryptoAiNativeLedger({ account, native, balance: 1100, baselineBalance: 1000, snapshotId: 'proof' }), /BALANCE_RECONCILIATION/);
});

test('retention and state parsers preserve environment-specific boundaries and never advance on missing facts', () => {
  const x = fixture();
  assert.equal(aiNativeLedgerRetentionFloor(x.scope, x.now), x.now - 7 * DAY + 300_000);
  assert.equal(aiNativeLedgerRetentionFloor({ provider: 'BYBIT', environment: 'LIVE' }, x.now), x.now - 730 * DAY + 300_000);
  assert.equal(aiNativeLedgerRetentionFloor({ provider: 'BINANCE', environment: 'LIVE' }, x.now), x.now - 89 * DAY + 300_000);
  assert.throws(() => parseAiNativeLedgerArchive({ ...x.projection(), totals: { ...x.projection().totals, depositsAmount: null } }, x.scope));
  assert.throws(() => parseAiNativeLedgerArchive({ ...x.projection(), reconciledThrough: x.scope.baselineAt }, x.scope), /RECONCILED_FRONTIER/);
  assert.equal(nextAiNativeLedgerWindow(x.scope, x.projection(), x.through, x.now), null);
});
