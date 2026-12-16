import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {build} from 'esbuild';

async function endpoint(name) {
  const state = {calls: [], report: {scope: 'runtime', overall_status: 'SAFE_MODE'}, reportError: null, admin: true};
  const client = {
    auth: {async getUser(token) { return {data: {user: token === 'admin' ? {id: 'admin'} : token === 'customer' ? {id: 'customer', user_metadata: {role: 'admin'}} : null}, error: null}; }},
    from(table) {
      assert.equal(table, 'hashibot_profiles', 'only authentication may query a table for these requests');
      let id;
      return {select() { return this; }, eq(key, value) { assert.equal(key, 'id'); id = value; return this; }, async maybeSingle() { return {data: {role: id === 'admin' && state.admin ? 'admin' : 'user'}, error: null}; }};
    },
    async rpc(name, args) {
      state.calls.push({name, args});
      if (name === 'runtime_truth_function') return {data: state.report ? [state.report] : [], error: state.reportError};
      assert.equal(name, 'control_hashibot_release_schedule');
      return {data: [{name: 'hashibot_reporting_1m', active: false}], error: null};
    },
  };
  let handler;
  const bundled = await build({entryPoints: [`supabase/functions/${name}/index.ts`], bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent', plugins: [{name: 'injected-platform', setup(b) {
    b.onResolve({filter: /^(npm:|jsr:)/}, args => ({path: args.path, namespace: 'injected'}));
    b.onLoad({filter: /.*/, namespace: 'injected'}, args => ({contents: args.path.includes('supabase-js') ? 'export const createClient=()=>globalThis.__legacyClient;' : 'export {};', loader: 'js'}));
  }}]});
  runInNewContext(bundled.outputFiles[0].text, {
    __legacyClient: client, Request, Response, Headers, URL, console,
    fetch() { throw Error('UNEXPECTED_PROVIDER_OR_NETWORK_CALL'); },
    Deno: {env: {get(key) { return {SUPABASE_URL: 'https://local.invalid', SUPABASE_SERVICE_ROLE_KEY: 'service-key', SCANNER_CRON_SECRET: 'scanner-secret', HASHIBOT_CRON_TOKEN: 'cron-secret'}[key]; }}, serve(value) { handler = value; }},
  });
  assert.equal(typeof handler, 'function');
  return {state, async call(token, body = {}, options = {}) {
    const method = options.method ?? 'POST';
    const response = await handler(new Request(`https://local.invalid/functions/v1/${name}`, {method, headers: {'Content-Type': 'application/json', ...(token ? {Authorization: `Bearer ${token}`} : {}), ...options.headers}, ...(method === 'POST' ? {body: JSON.stringify(body)} : {})}));
    return {status: response.status, body: response.status === 204 ? null : await response.json(), headers: response.headers};
  }};
}

test('both scheduler spellings authenticate, reject unscoped cleanup before any provider/RPC action, and retain admin schedule controls', async () => {
  for (const name of ['admin-scheduler-action', 'admin-schedular-action']) {
    const {call, state} = await endpoint(name);
    assert.equal((await call(null, {action: 'clean_stale_testnet_executions'})).status, 401);
    assert.equal((await call('customer', {action: 'clean_stale_testnet_executions'})).status, 403);
    const disabled = await call('admin', {action: 'clean_stale_testnet_executions', customer_id: 'customer', provider: 'bybit'});
    assert.equal(disabled.status, 409);
    assert.equal(disabled.body.error, 'LEGACY_UNSCOPED_CLEANUP_DISABLED');
    assert.equal(state.calls.length, 0);
    assert.equal((await call('customer', {action: 'release_schedules'})).status, 403);
    assert.equal((await call('admin', {action: 'release_schedules'})).status, 200);
    assert.equal(state.calls[0].name, 'control_hashibot_release_schedule');
    assert.equal(state.calls[0].args.p_actor, 'admin');
    assert.equal(state.calls[0].args.p_enabled, null);
    state.admin = false;
    assert.equal((await call('admin', {action: 'release_schedules'})).status, 403);
    assert.equal(state.calls.length, 1);
  }
});

test('legacy runtime report accepts current admins/services, denies customers and worker secrets, and never labels absent data successful', async () => {
  const {call, state} = await endpoint('runtime-truth');
  for (const [token, status] of [[null, 401], ['unknown', 401], ['customer', 403]]) {
    assert.equal((await call(token)).status, status);
  }
  assert.equal((await call(null, {}, {headers: {'x-scanner-cron-secret': 'scanner-secret', 'x-hashibot-cron-token': 'cron-secret'}})).status, 401);
  assert.equal(state.calls.length, 0);
  const admin = await call('admin', {}, {method: 'GET'});
  assert.equal(admin.status, 200);
  assert.equal(admin.body.truth.overall_status, 'SAFE_MODE');
  assert.equal(admin.body.cache, 'bypassed');
  assert.match(admin.headers.get('Cache-Control'), /no-store/);
  assert.equal((await call('service-key')).status, 200);
  state.admin = false;
  assert.equal((await call('admin')).status, 403);
  assert.equal(state.calls.length, 2);
  state.report = null;
  assert.equal((await call('service-key')).status, 503);
  state.reportError = new Error('private database details');
  const unavailable = await call('service-key');
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.body.error, 'RUNTIME_REPORT_UNAVAILABLE');
  assert.equal(JSON.stringify(unavailable.body).includes('private database'), false);
  assert.equal((await call('service-key', {}, {method: 'DELETE'})).status, 405);
});

test('canonical and legacy operator endpoints explicitly retain gateway JWT verification', async () => {
  const config = await readFile('supabase/config.toml', 'utf8');
  for (const name of ['admin-scheduler-action', 'admin-schedular-action', 'runtime-truth']) {
    assert.match(config, new RegExp(`\\[functions\\.${name}\\]\\s*verify_jwt\\s*=\\s*true`));
  }
});
