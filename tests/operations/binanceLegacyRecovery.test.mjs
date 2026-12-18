import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {runInNewContext} from 'node:vm';
import {webcrypto} from 'node:crypto';
import {build} from 'esbuild';

// Bundle the actual endpoint and its real ownership/trade-truth adapters. Only
// platform/network boundaries are replaced; private exports exist in this test.
let bundlePromise;
function bundle() {
  return bundlePromise ??= (async () => {
    const source = await readFile('supabase/functions/binance-testnet-execution/index.ts', 'utf8');
    const result = await build({
      stdin: {contents: `${source}\nexport {executeSignal,executeBybitSignal,bybitRequest,syncTradeManagementTruthFromExposure,fetchProviderExposure,fetchNativeOpenProtection,activeExposurePositions,withEdgeProviderCredential,cleanStaleRowsForSymbols,manualTestFlow,markSymbolRowsStale};`,
        resolveDir: resolve('supabase/functions/binance-testnet-execution'), sourcefile: 'index.test.ts', loader: 'ts'},
      bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent',
      plugins: [{name: 'platform-fixture', setup(builder) {
        builder.onResolve({filter: /^(npm:|jsr:)/}, args => ({path: args.path, namespace: 'platform-fixture'}));
        builder.onLoad({filter: /.*/, namespace: 'platform-fixture'}, args => ({
          contents: args.path.includes('supabase-js') ? 'export const createClient=()=>globalThis.__fixtureClient;' : 'export {};', loader: 'js',
        }));
      }}],
    });
    return result.outputFiles[0].text;
  })();
}

function credential(provider = 'binance', account = 'account-a') {
  const ownership = {customer_id: 'owner', provider, account_id: account, execution_instance_id: `instance-${account}`,
    credential_ref: `credential-${account}`, environment: provider === 'binance' ? 'testnet' : 'demo'};
  return {apiKey: `key-${account}`, apiSecret: `secret-${account}`, ownership: {...ownership,
    execution_scope_key: `${ownership.customer_id}:${provider}:${account}:${ownership.execution_instance_id}`}};
}

function execution(account = 'account-a', status = 'entry_submitted') {
  const owner = credential('binance', account).ownership;
  return {...owner, id: `execution-${account}`, execution_provider: 'binance', symbol: 'BTCUSDT', side: 'long', status,
    protection_status: 'pending', current_position_size: 0, native_protection_verified: false};
}

function truth(account = 'account-a') {
  return {...credential('binance', account).ownership, id: `truth-${account}`, symbol: 'BTCUSDT', side: 'long', protection_status: 'protected'};
}

function fixtureStore() {
  const state = {operations: [], executions: [], truths: [], tableErrors: {}, admin: true};
  const client = {
    auth: {async getUser(token) { return {data: {user: ['admin.jwt', 'customer.jwt'].includes(token) ? {id: token, user_metadata: {role: 'admin'}} : null}, error: null}; }},
    async rpc() { throw Error('UNEXPECTED_RPC'); },
    from(table) {
      assert.ok(['hashibot_profiles', 'execution_orders', 'trade_management_truth'].includes(table), `Unexpected table ${table}`);
      let kind = 'select', patch, options;
      const filters = [];
      const matches = row => filters.every(([op, key, value]) => op === 'eq' ? row[key] === value : op === 'neq' ? row[key] !== value : value.includes(row[key]));
      const perform = () => {
        state.operations.push({table, kind, patch, filters: structuredClone(filters)});
        if (state.tableErrors[table]) return {data: null, error: {message: 'fixture database unavailable'}};
        const rows = table === 'hashibot_profiles' ? [{id: 'admin.jwt', role: state.admin ? 'admin' : 'user'}, {id: 'customer.jwt', role: 'user'}]
          : table === 'execution_orders' ? state.executions : state.truths;
        if (kind === 'upsert') {
          const conflict = options.onConflict.split(',');
          const current = rows.find(row => conflict.every(key => row[key] === patch[key]));
          if (current) Object.assign(current, patch);
          else rows.push({...patch, id: `truth-new-${rows.length}`});
          return {data: [current ?? rows.at(-1)], error: null};
        }
        const selected = rows.filter(matches);
        if (kind === 'update') selected.forEach(row => Object.assign(row, patch));
        return {data: structuredClone(selected), error: null};
      };
      const query = {
        select() { return query; },
        eq(key, value) { filters.push(['eq', key, value]); return query; },
        neq(key, value) { filters.push(['neq', key, value]); return query; },
        in(key, value) { filters.push(['in', key, value]); return query; },
        update(value) { kind = 'update'; patch = value; return query; },
        upsert(value, opts) { kind = 'upsert'; patch = value; options = opts; return query; },
        async maybeSingle() { const result = perform(); return {...result, data: result.data?.[0] ?? null}; },
        async single() { const result = perform(); return {...result, data: result.data?.[0] ?? null}; },
        then(fulfilled, rejected) { return Promise.resolve().then(perform).then(fulfilled, rejected); },
      };
      return query;
    },
  };
  return {client, state};
}

async function endpoint() {
  const {client, state} = fixtureStore();
  const module = {exports: {}};
  let handler;
  const requests = [];
  const network = {respond: null};
  runInNewContext(await bundle(), {
    module, exports: module.exports, require: createRequire(import.meta.url), __fixtureClient: client,
    Request, Response, Headers, URL, URLSearchParams, TextEncoder, TextDecoder, AbortSignal, structuredClone, crypto: webcrypto,
    setTimeout, clearTimeout, console: {log() {}, error() {}, warn() {}},
    fetch: async (url, init) => {
      const parsed = new URL(url);
      assert.ok(['https://demo-fapi.binance.com', 'https://api-demo.bybit.com'].includes(parsed.origin), 'fixture must never use a live provider');
      assert.equal(init.method, 'GET');
      requests.push({url: parsed, init});
      if (!network.respond) throw Error('UNEXPECTED_PROVIDER_OR_NETWORK_CALL');
      return network.respond(parsed, init);
    },
    Deno: {env: {get(key) { return {SUPABASE_URL: 'https://local.invalid', SUPABASE_SERVICE_ROLE_KEY: 'service-key',
      EXECUTION_MODE: 'testnet', TESTNET_ENABLED: 'true', LIVE_TRADING_ENABLED: 'false', BYBIT_ENVIRONMENT: 'demo'}[key]; }}, serve(fn) { handler = fn; }},
  });
  const api = module.exports;
  const owned = (work, provider = 'binance', account = 'account-a') => api.withEdgeProviderCredential(credential(provider, account), work);
  return {client, state, api, owned, requests, network,
    async call(token, action) {
      const response = await handler(new Request('https://local.invalid/functions/v1/binance-testnet-execution', {
        method: 'POST', headers: {'Content-Type': 'application/json', ...(token ? {Authorization: `Bearer ${token}`} : {})},
        body: JSON.stringify({action, symbol: 'BTCUSDT', signal_id: 'arbitrary', customer_id: 'owner', account_id: 'account-a'}),
      }));
      return {status: response.status, body: await response.json(), headers: response.headers};
    },
  };
}

function exposure(patch = {}) {
  return {wallet_reachable: true, positions: [], open_orders: [], fetch_duration_ms: 1, error: null, exchange_call_count: 3, ...patch};
}

test('retired Binance cleanup/test actions stop before application database or provider operations', async () => {
  const f = await endpoint();
  for (const [action, code] of [['clean_stale_execution_rows', 'LEGACY_UNSCOPED_CLEANUP_DISABLED'], ['manual_test_flow', 'CERTIFIED_EXECUTION_PLAN_REQUIRED']]) {
    const response = await f.call('service-key', action);
    assert.equal(response.status, 409);
    assert.equal(response.body.success, false);
    assert.equal(response.body.blocked, true);
    assert.equal(response.body.error, code);
    assert.equal(response.body.mutations_attempted, 0);
    assert.match(response.headers.get('Cache-Control'), /no-store/);
  }
  assert.equal(f.state.operations.length, 0);
  assert.equal(f.requests.length, 0);
  assert.equal((await f.api.cleanStaleRowsForSymbols(f.client, ['BTCUSDT'])).error, 'LEGACY_UNSCOPED_CLEANUP_DISABLED');
  assert.equal((await f.api.manualTestFlow(f.client, 'signal')).error, 'CERTIFIED_EXECUTION_PLAN_REQUIRED');
  await assert.rejects(f.api.markSymbolRowsStale(f.client, 'BTCUSDT', 'cleanup'), /LEGACY_UNSCOPED_CLEANUP_DISABLED/);
  assert.equal(f.state.operations.length, 0);
  assert.equal(f.requests.length, 0);
});

test('retired action boundary still requires server-verified operator authority', async () => {
  const f = await endpoint();
  const missing = await f.call(null, 'clean_stale_execution_rows');
  assert.equal(missing.status, 401);
  const customer = await f.call('customer.jwt', 'clean_stale_execution_rows');
  assert.equal(customer.body.success, false);
  assert.notEqual(customer.status, 409);
  assert.match(customer.body.error, /ADMIN_REQUIRED/);
  assert.ok(f.state.operations.every(op => op.table === 'hashibot_profiles' && op.kind === 'select'));
  assert.equal(f.requests.length, 0);
});

test('an empty position snapshot never closes pending or filled rows, even when an entry order is still open', async () => {
  for (const status of ['pending_submit', 'entry_submitted', 'entry_filled', 'protected_native']) {
    for (const openOrders of [[], [{symbol: 'BTCUSDT', orderId: 'entry-order', status: 'NEW', side: 'BUY', type: 'LIMIT'}]]) {
      const f = await endpoint();
      f.state.executions.push(execution('account-a', status), execution('account-b', status));
      f.state.truths.push(truth('account-a'), truth('account-b'));
      const before = JSON.stringify({executions: f.state.executions, truths: f.state.truths});
      const result = await f.owned(() => f.api.syncTradeManagementTruthFromExposure(f.client, 'binance', exposure({open_orders: openOrders})));
      assert.equal(result.success, false);
      assert.equal(result.blocker, 'NATIVE_TERMINAL_EVIDENCE_REQUIRED');
      assert.equal(result.closed_marked, 0);
      assert.equal(result.pending_reconciliation_count, 2);
      assert.equal(result.execution_rows_awaiting_terminal_evidence.join(','), 'execution-account-a');
      assert.equal(JSON.stringify({executions: f.state.executions, truths: f.state.truths}), before);
      assert.ok(f.state.operations.every(op => op.kind === 'select'));
    }
  }
});

test('positive provider observations update only the selected account and environment', async () => {
  const f = await endpoint();
  const a = execution('account-a', 'entry_filled'), b = execution('account-b', 'entry_filled');
  const otherEnvironment = {...a, id: 'same-account-live', environment: 'live'};
  f.state.executions.push(a, b, otherEnvironment);
  const beforeB = JSON.stringify(b), beforeLive = JSON.stringify(otherEnvironment);
  const result = await f.owned(() => f.api.syncTradeManagementTruthFromExposure(f.client, 'binance', exposure({positions: [
    {symbol: 'BTCUSDT', positionAmt: '0.02', entryPrice: '90000', markPrice: '91000', unRealizedProfit: '20'},
  ]})));
  assert.equal(result.success, true);
  assert.equal(result.closed_marked, 0);
  assert.equal(a.current_position_size, 0.02);
  assert.equal(a.status, 'entry_filled');
  assert.equal(a.native_protection_verified, false);
  assert.equal(JSON.stringify(b), beforeB);
  assert.equal(JSON.stringify(otherEnvironment), beforeLive);
  const writes = f.state.operations.filter(op => op.kind !== 'select');
  assert.equal(writes.length, 2);
  const update = writes.find(op => op.table === 'execution_orders');
  for (const [key, value] of Object.entries({id: a.id, execution_scope_key: a.execution_scope_key, execution_provider: 'binance', environment: 'testnet'})) {
    assert.ok(update.filters.some(([op, k, v]) => op === 'eq' && k === key && v === value), `missing update constraint ${key}`);
  }
  assert.equal(f.state.truths.length, 1);
  assert.equal(f.state.truths[0].account_id, 'account-a');
});

test('unavailable native/database observations do not report successful reconciliation', async () => {
  const f = await endpoint();
  const result = await f.owned(() => f.api.syncTradeManagementTruthFromExposure(f.client, 'binance', exposure({wallet_reachable: false, error: 'NATIVE_SOURCE_UNAVAILABLE'})));
  assert.equal(result.success, false);
  assert.equal(result.positions_fetch_success, false);
  assert.equal(result.orders_fetch_success, false);
  assert.equal(result.closed_marked, 0);
  assert.equal(f.state.operations.length, 0);
  f.state.tableErrors.trade_management_truth = true;
  await assert.rejects(f.owned(() => f.api.syncTradeManagementTruthFromExposure(f.client, 'binance', exposure())), /ACCOUNT_TRADE_TRUTH_UNAVAILABLE/);
  delete f.state.tableErrors.trade_management_truth;
  f.state.tableErrors.execution_orders = true;
  await assert.rejects(f.owned(() => f.api.syncTradeManagementTruthFromExposure(f.client, 'binance', exposure())), /ACCOUNT_EXECUTIONS_UNAVAILABLE/);
  assert.ok(f.state.operations.every(op => op.kind === 'select'));
});

test('Binance order API failures and malformed positions are incomplete observations, not empty successful accounts', async () => {
  for (const failedPath of ['/fapi/v1/openOrders', '/fapi/v1/openAlgoOrders']) {
    const f = await endpoint();
    f.network.respond = (url, init) => {
      assert.equal(init.headers['X-MBX-APIKEY'], 'key-account-a');
      return url.pathname === failedPath ? Response.json({code: -1000, msg: 'fixture failure'}, {status: 502})
        : Response.json(url.pathname === '/fapi/v1/openAlgoOrders' ? {orders: []} : []);
    };
    const result = await f.owned(() => f.api.fetchProviderExposure('binance'));
    assert.equal(result.wallet_reachable, false);
    assert.match(result.error, /fixture failure/);
    assert.equal(result.positions.length, 0);
    assert.equal(f.state.operations.length, 0);
  }
  const f = await endpoint();
  for (const quantity of [undefined, null, '', 'not-a-number']) {
    assert.throws(() => f.api.activeExposurePositions('binance', [{symbol: 'BTCUSDT', positionAmt: quantity}]), /NATIVE_POSITION_SOURCE_INCOMPLETE/);
  }
  f.network.respond = url => Response.json(url.pathname === '/fapi/v1/openAlgoOrders' ? {} : []);
  const malformed = await f.owned(() => f.api.fetchProviderExposure('binance'));
  assert.equal(malformed.wallet_reachable, false);
  assert.equal(malformed.error, 'BINANCE_OPEN_ORDER_SOURCE_INCOMPLETE');
});

test('Bybit missing lists or unconsumed pagination cannot establish complete account exposure', async () => {
  for (const incomplete of [{}, {list: [], nextPageCursor: 'more-orders'}]) {
    const f = await endpoint();
    f.network.respond = (url, init) => {
      assert.equal(init.headers['X-BAPI-API-KEY'], 'key-account-a');
      return Response.json({retCode: 0, time: Date.now(), result: url.pathname === '/v5/order/realtime' ? incomplete : {list: []}});
    };
    const result = await f.owned(() => f.api.fetchProviderExposure('bybit'), 'bybit');
    assert.equal(result.wallet_reachable, false);
    assert.equal(result.error, 'BYBIT_ACCOUNT_SOURCE_INCOMPLETE');
    assert.equal(f.state.operations.length, 0);
  }
});

test('admin UI offers selected-account observation sync and no retired bulk cleanup action', async () => {
  const source = await readFile('src/pages/admin/ProviderOperationsWorkspace.tsx', 'utf8');
  assert.doesNotMatch(source, /clean_stale_execution_rows|Clean Stale Executions/);
  assert.match(source, /Sync Selected Account/);
  assert.match(source, /disabled=\{acting \|\| !canonicalAccount\}/);
});

test('legacy signal rows cannot submit on either provider and the certified Bybit reader retains exchange time',async()=>{
 const f=await endpoint();
 for(const result of [await f.api.executeSignal(f.client,'signal',true),await f.api.executeBybitSignal(f.client,{symbol:'BTCUSDT'},'group',true,'fixture')]){
  assert.equal(result.blocked,true);
  assert.equal(result.reason,'certified_execution_plan_required');
 }
 assert.equal(f.requests.length,0);
 assert.equal(f.state.operations.length,0);
 let time=Date.now();
 f.network.respond=()=>Response.json({retCode:0,time,result:{list:[{symbol:'BTCUSDT',size:'0',positionIdx:0}]}});
 const read=()=>f.owned(()=>f.api.bybitRequest('GET','/v5/position/list',{symbol:'BTCUSDT',category:'linear'}),'bybit');
 assert.equal((await read())._bybit_response_time,time);
 time-=60000;
 await assert.rejects(read(),/BYBIT_RESPONSE_STALE/);
});
