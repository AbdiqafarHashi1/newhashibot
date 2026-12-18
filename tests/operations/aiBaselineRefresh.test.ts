import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { transform } from 'esbuild';
import {
  BYBIT_BASELINE_REFRESH_ACTION, BYBIT_BASELINE_REFRESH_CAPABILITY, BYBIT_BASELINE_REFRESH_HEADER,
  bybitBaselineOwnership, invokeBybitBaselineRefresh, readCurrentAiBaseline, type BaselineAccount,
} from '../../supabase/functions/_shared/ai-baseline-refresh.ts';
import type { InternalInvokeResult } from '../../supabase/functions/_shared/operator-invocation.ts';
import {AI_PERSONAL_DEMO_RISK_PROFILE,buildAiPersonalDemoCapitalLimits} from '../../supabase/functions/_shared/ai-personal-demo-risk.ts';

const account: BaselineAccount = {
  id: '11111111-1111-4111-8111-111111111111', customer_id: '22222222-2222-4222-8222-222222222222',
  provider: 'bybit', account_id: 'native-demo', environment: 'demo', execution_instance_id: 'instance', credential_ref: 'vault-ref',
  execution_enabled: false, runtime_control: 'PAUSE_NEW_ENTRIES', enabled: true, monitor_enabled: true,
  credentials_verified_at: '2026-12-18T05:00:00Z', launch_archived_at: null,
};
const snapshot = { balance: 1000, equity: 1000, currency: 'USDT', credit: 0, observed_at: '2026-12-18T06:00:00Z' };
function receipt(overrides: Record<string, unknown> = {}) {
  return { success: true, baseline_refresh_capability: BYBIT_BASELINE_REFRESH_CAPABILITY,
    execution_account_id: account.id, customer_id: account.customer_id, account_id: account.account_id,
    execution_instance_id: account.execution_instance_id, environment: account.environment, monitor_health: 'healthy', ...overrides };
}
function invocation(responseBody: Record<string, unknown> = receipt(), ok = true): InternalInvokeResult {
  return { ok, target: 'bybit-testnet-monitor', httpStatus: 200, durationMs: 1, timedOut: false,
    authFailed: false, responseBody, errorCode: ok ? null : 'DOWNSTREAM_FAILED', errorMessage: null };
}

test('baseline refresh pins the stored account, native identity, credential and environment without enabling it', async () => {
  const requests: any[] = [], calls: any[] = [];
  const db = { rpc: async (name: string, params: unknown) => { calls.push([name, params]); return { data: snapshot, error: null }; } };
  const before = structuredClone(account);
  const result = await readCurrentAiBaseline(db, account, { invoke: async payload => { requests.push(payload); return invocation(); } });
  assert.deepEqual(result, snapshot);
  assert.deepEqual(requests, [{ action: BYBIT_BASELINE_REFRESH_ACTION, source: 'ai-account-baseline', execution_account_id: account.id,
    customer_id: account.customer_id, account_id: account.account_id, environment: account.environment,
    execution_instance_id: account.execution_instance_id, credential_ref: account.credential_ref }]);
  assert.deepEqual(calls, [['ai_setup_current_snapshot', { p_customer: account.customer_id, p_account: account.id }]]);
  assert.deepEqual(account, before);
  assert.equal(bybitBaselineOwnership(account, requests[0]).execution_scope_key, `${account.customer_id}:bybit:native-demo:instance`);
});

test('active, unverified, archived and mismatched account scopes are rejected before native refresh', async () => {
  const invalid = [
    { execution_enabled: true }, { runtime_control: 'RUNNING' }, { enabled: false }, { monitor_enabled: false },
    { credentials_verified_at: null }, { credential_ref: '' }, { execution_instance_id: '' }, { launch_archived_at: '2026-12-18' },
    { environment: 'invalid' }, { account_id: 'ambiguous:identity' },
  ];
  for (const patch of invalid) {
    await assert.rejects(readCurrentAiBaseline({}, { ...account, ...patch }, {
      invoke: async () => { throw Error('NATIVE_REFRESH_MUST_NOT_RUN'); },
    }), /^(?:Error: )?(?:ACCOUNT_|PROVIDER_BASELINE_)/);
  }
  const request = { execution_account_id: account.id, customer_id: account.customer_id, account_id: account.account_id,
    environment: account.environment, execution_instance_id: account.execution_instance_id, credential_ref: account.credential_ref };
  for (const key of Object.keys(request)) assert.throws(() => bybitBaselineOwnership(account, { ...request, [key]: 'different' }), /ACCOUNT_BASELINE_SCOPE_REQUIRED/);
});

test('monitor capability is checked with harmless OPTIONS before any POST to avoid old management handlers', async () => {
  let invoked = 0;
  for (const version of [null, 'old-version']) {
    await assert.rejects(invokeBybitBaselineRefresh({}, {
      environment: () => 'https://project.supabase.co',
      fetch: async (_url, options) => { assert.equal(options?.method, 'OPTIONS'); return new Response(null, { headers: version ? { [BYBIT_BASELINE_REFRESH_HEADER]: version } : {} }); },
      invoke: async () => { invoked++; return invocation(); },
    }), /CURRENT_PROVIDER_BASELINE_REFRESH_UNAVAILABLE/);
  }
  assert.equal(invoked, 0);
  await invokeBybitBaselineRefresh({ action: BYBIT_BASELINE_REFRESH_ACTION }, {
    environment: () => 'https://project.supabase.co',
    fetch: async (url, options) => {
      assert.equal(url, 'https://project.supabase.co/functions/v1/bybit-testnet-monitor');
      assert.equal(options?.method, 'OPTIONS'); assert.equal(options?.redirect, 'error');
      return new Response(null, { headers: { [BYBIT_BASELINE_REFRESH_HEADER]: BYBIT_BASELINE_REFRESH_CAPABILITY } });
    },
    invoke: async args => { invoked++; assert.equal(args.target, 'bybit-testnet-monitor'); assert.equal(args.timeoutMs, 20000); return invocation(); },
  });
  assert.equal(invoked, 1);
});

test('failed refreshes and wrong receipts cannot fall back to an earlier healthy snapshot', async () => {
  const db = { rpc: async () => { throw Error('OLD_SNAPSHOT_MUST_NOT_BE_USED'); } };
  const results = [
    invocation({ success: false, error_code: 'EXCHANGE_FAILURE', message: 'sensitive native text' }, false),
    invocation(receipt({ account_id: 'other' })), invocation(receipt({ environment: 'live' })),
    invocation(receipt({ execution_account_id: 'other' })), invocation(receipt({ execution_instance_id: 'other' })),
    invocation(receipt({ customer_id: 'other' })), invocation(receipt({ baseline_refresh_capability: undefined })),
  ];
  for (const result of results) await assert.rejects(readCurrentAiBaseline(db, account, { invoke: async () => result }), /CURRENT_PROVIDER_BASELINE_REFRESH_FAILED/);
  await assert.rejects(readCurrentAiBaseline(db, account, { invoke: async () => invocation({ success: false, error_code: 'CURRENT_FLAT_NATIVE_BASELINE_REQUIRED' }, false) }), /CURRENT_FLAT_NATIVE_BASELINE_REQUIRED/);
});

test('cron lease contention waits only for evidence passing the unchanged snapshot RPC', async () => {
  let reads = 0; const waits: number[] = [];
  const busy = invocation({ success: false, error_code: 'CURRENT_PROVIDER_BASELINE_REFRESH_BUSY' }, false);
  const result = await readCurrentAiBaseline({ rpc: async () => ++reads < 3
    ? { data: null, error: { message: 'CURRENT_FLAT_NATIVE_BASELINE_REQUIRED' } }
    : { data: snapshot, error: null } }, account, { invoke: async () => busy, wait: async ms => { waits.push(ms); } });
  assert.deepEqual(result, snapshot); assert.equal(reads, 3); assert.deepEqual(waits, [500, 500]);
  reads = 0; waits.length = 0;
  await assert.rejects(readCurrentAiBaseline({ rpc: async () => { reads++; return { data: null, error: { message: 'CURRENT_FLAT_NATIVE_BASELINE_REQUIRED' } }; } },
    account, { invoke: async () => busy, wait: async ms => { waits.push(ms); } }), /CURRENT_PROVIDER_BASELINE_REFRESH_BUSY/);
  assert.equal(reads, 10); assert.equal(waits.reduce((sum, ms) => sum + ms, 0), 4500);
});

test('a fresh monitor receipt still cannot bypass the canonical flat/current snapshot guard', async () => {
  await assert.rejects(readCurrentAiBaseline({ rpc: async () => ({ data: null, error: { message: 'CURRENT_FLAT_NATIVE_BASELINE_REQUIRED' } }) },
    account, { invoke: async () => invocation() }), /CURRENT_FLAT_NATIVE_BASELINE_REQUIRED/);
  const sql = await readFile('supabase/migrations/20261213130000_ai_execution_authority.sql', 'utf8');
  assert.match(sql, /observed<clock_timestamp\(\)-interval '30 seconds'/);
  assert.match(sql, /s:=public\.ai_setup_current_snapshot\(a\.customer_id,a\.id\)/);
});

test('non-Bybit baseline paths retain their existing provider snapshot reader', async () => {
  const result = await readCurrentAiBaseline({ rpc: async () => ({ data: snapshot, error: null }) }, { ...account, provider: 'MT5_PERSONAL' }, {
    invoke: async () => { throw Error('BYBIT_REFRESH_MUST_NOT_RUN'); },
  });
  assert.deepEqual(result, snapshot);
});

test('actual admin handler refreshes independently for preview and confirmation after validating the reviewed draft', async () => {
  const source = await readFile('supabase/functions/_shared/ai-execution-admin.ts', 'utf8');
  const compiled = await transform(source.split('\n').filter(line => !line.startsWith('import ')).join('\n').replace(/^export /gm, ''), { loader: 'ts', target: 'es2022' });
  const events: string[] = [], selected: string[] = [];
  const stored = { ...account, account_mode: 'PERSONAL', policy_version: '1.0.0', policy_overrides: { ai_execution: { version: 1 } } };
  const db = {
    from: () => { const query = { select: (fields: string) => { selected.push(fields); return query; }, eq: () => query, maybeSingle: async () => ({ data: stored, error: null }) }; return query; },
    rpc: async (name: string) => { events.push(name); return { data: { state: 'SAVED_PAUSED', policy: { version: 2 } }, error: null }; },
  };
  const handler = runInNewContext(compiled.code + '\nhandleAiExecutionAdminAction', {
    AI_PERSONAL_DEMO_RISK_PROFILE,buildAiPersonalDemoCapitalLimits,
    parseAiExecutionAccountPolicy: (policy: unknown) => policy,
    readCurrentAiBaseline: async (_db: unknown, row: BaselineAccount) => { assert.equal(row.id, account.id); events.push('native_refresh'); return snapshot; },
  });
  const scope = { customer_id: account.customer_id, execution_account_id: account.id };
  const preview = await handler(db, account.customer_id, { ...scope, action: 'AI_EXECUTION_BASELINE_PREVIEW' });
  assert.equal(preview.state, 'LOADED'); assert.deepEqual(events, ['native_refresh']);
  const setup = { reviewed: true, reference: 'Verified demo statement', baseline_credit_amount: 0, personal_capital: {
    approvedPrincipalAmount: 1000, riskPerTradePct: 1, profitReinvestmentFraction: .5, maximumTradingCapitalAmount: 2000,
    hardPerTradeRiskAmount: 10, hardPortfolioRiskAmount: 20, hardDailyLossAmount: 30, maximumMarginUtilizationPct: 20,
    minimumFreeMarginReservePct: 50, maximumCryptoLeverage: 10, maximumGrossExposureMultiple: 2, maximumConcurrentPositions: 1,
  } };
  events.length = 0;
  const saved = await handler(db, account.customer_id, { ...scope, action: 'CONFIRM_AI_EXECUTION_BASELINE', expected_version: 1, setup });
  assert.equal(saved.state, 'SAVED_PAUSED'); assert.deepEqual(events, ['native_refresh', 'admin_confirm_ai_execution_baseline']);
  assert.ok(selected.every(fields => fields.includes('credential_ref') && fields.includes('execution_instance_id')));
  for (const patch of [{ expected_version: 0 }, { setup: { ...setup, reviewed: false } }, { setup: { ...setup, personal_capital: {} } }]) {
    events.length = 0;
    await assert.rejects(handler(db, account.customer_id, { ...scope, action: 'CONFIRM_AI_EXECUTION_BASELINE', expected_version: 1, setup, ...patch }));
    assert.deepEqual(events, []);
  }
});
