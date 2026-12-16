import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
import {createRequire} from 'node:module';
import {runInNewContext} from 'node:vm';
import {build} from 'esbuild';

const bridgeToken = 'fixture-restricted-bridge-token-0123456789';
const bundled = build({
  entryPoints: ['supabase/functions/mt5-bridge/index.ts'],
  bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent',
  plugins: [{name: 'injected-platform', setup(builder) {
    builder.onResolve({filter: /^(npm:|jsr:)/}, args => ({path: args.path, namespace: 'injected'}));
    builder.onLoad({filter: /.*/, namespace: 'injected'}, args => ({
      contents: args.path.includes('supabase-js')
        ? 'export const createClient=()=>globalThis.__bridgeAuthClient;'
        : 'export {};',
      loader: 'js',
    }));
  }}],
});

async function endpoint(configuredToken = bridgeToken) {
  const calls = [];
  const client = {
    from() { throw Error('UNEXPECTED_DATABASE_READ'); },
    async rpc(name, args) {
      calls.push({name, args});
      assert.equal(name, 'register_mt5_bridge');
      return {data: [{bridge_id: args.p_bridge_id, worker_id: args.p_worker_id, status: 'starting'}], error: null};
    },
  };
  let handler;
  runInNewContext((await bundled).outputFiles[0].text, {
    __bridgeAuthClient: client, Request, Response, Headers, URL, console,
    TextEncoder, TextDecoder, crypto: webcrypto, require: createRequire(import.meta.url),
    fetch() { throw Error('UNEXPECTED_PROVIDER_OR_NETWORK_CALL'); },
    Deno: {
      env: {get(key) {
        return {
          SUPABASE_URL: 'https://local.invalid',
          SUPABASE_SERVICE_ROLE_KEY: 'server-only-service-key',
          MT5_BRIDGE_TOKEN: configuredToken,
        }[key];
      }},
      serve(value) { handler = value; },
    },
  });
  assert.equal(typeof handler, 'function');
  return {calls, async call(headers = {}) {
    const response = await handler(new Request('https://local.invalid/functions/v1/mt5-bridge?action=register_bridge', {
      method: 'POST', headers: {'Content-Type': 'application/json', ...headers},
      body: JSON.stringify({bridge_id: 'bridge-fixture', worker_id: 'worker-fixture'}),
    }));
    return {status: response.status, body: await response.json()};
  }};
}

test('restricted-token worker can register without exposing a user JWT or service key to the gateway', async () => {
  const config = await readFile('supabase/config.toml', 'utf8');
  assert.match(config, /\[functions\.mt5-bridge\]\s*verify_jwt\s*=\s*false/,
    'gateway must deliver token-only requests to the bridge authentication handler');
  const {call, calls} = await endpoint();
  const result = await call({'X-MT5-Bridge-Token': bridgeToken});
  assert.equal(result.status, 200);
  assert.equal(result.body.success, true);
  assert.equal(result.body.registry.bridge_id, 'bridge-fixture');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].args.p_worker_id, 'worker-fixture');
});

test('missing, wrong or weak bridge credentials fail before any worker RPC even with a bearer token', async () => {
  const {call, calls} = await endpoint();
  for (const headers of [
    {},
    {'X-MT5-Bridge-Token': 'x'.repeat(bridgeToken.length)},
    {'X-MT5-Bridge-Token': 'short'},
    {Authorization: 'Bearer user.jwt.token'},
    {Authorization: 'Bearer server-only-service-key'},
    {'X-MT5-Bridge-Token': 'x'.repeat(bridgeToken.length), Authorization: 'Bearer server-only-service-key'},
  ]) {
    const result = await call(headers);
    assert.equal(result.status, 401);
    assert.equal(result.body.error_code, 'BRIDGE_TOKEN_INVALID');
  }
  assert.equal(calls.length, 0);
  for (const configured of ['', 'short']) {
    const denied = await endpoint(configured);
    assert.equal((await denied.call({'X-MT5-Bridge-Token': configured})).status, 401);
    assert.equal(denied.calls.length, 0);
  }
});
