import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refreshConfirmedEntryProvider } from '../../supabase/functions/_shared/confirmed-entry-provider-refresh.ts';
import {before,after} from 'node:test';

const priorDeno=(globalThis as any).Deno;
before(()=>{(globalThis as any).Deno={env:{get:(key:string)=>key==='HASHIBOT_INTERNAL_SECRET'?'fixture-internal-secret':undefined}};});
after(()=>{if(priorDeno===undefined)delete (globalThis as any).Deno;else (globalThis as any).Deno=priorDeno;});

const now = Date.parse('2026-12-05T06:00:00Z');

function fixture(provider: 'binance' | 'bybit', health = 'healthy', offset = -21_000) {
  const account = { id: 'execution-account', customer_id: 'owner', provider, environment: provider === 'binance' ? 'testnet' : 'demo' };
  const row = { ...account, account_id: 'provider-account', provider_health: health, last_synchronized_at: new Date(now + offset).toISOString() };
  const requests: unknown[] = [];
  const filters: unknown[][] = [];
  let monitor = () => ({ data: { success: true }, error: null });
  const db = {
    from(table: string) {
      assert.equal(table, 'connected_execution_accounts');
      const where: unknown[] = [];
      const query = {
        select() { return query; },
        eq(key: string, value: string) { where.push([key, value]); return query; },
        async single() { filters.push(where); return { data: { ...row }, error: null }; },
      };
      return query;
    },
    functions: { async invoke(name: string, input: unknown) { requests.push([name, input]); return monitor(); } },
  };
  return { account, db, row, requests, filters, respond: (callback: typeof monitor) => { monitor = callback; } };
}

for (const provider of ['binance', 'bybit'] as const) {
  test(`${provider} refresh requires a fresh durable observation for the same account`, async () => {
    const f = fixture(provider);
    await assert.rejects(refreshConfirmedEntryProvider(f.db, f.account, () => now), /SCOPED_PROVIDER_OBSERVATION_UNAVAILABLE/);
    f.respond(() => {
      f.row.last_synchronized_at = new Date(now).toISOString();
      return { data: { success: true }, error: null };
    });
    await refreshConfirmedEntryProvider(f.db, f.account, () => now);
    await refreshConfirmedEntryProvider(f.db, f.account, () => now);
    assert.equal(f.requests.length, 2);
    assert.deepEqual(f.requests[0], [`${provider}-testnet-monitor`, { headers:{'x-hashibot-internal-secret':'fixture-internal-secret'},body: {
      source: 'confirmed_entry_refresh', customer_id: 'owner', account_id: 'provider-account',
    }}]);
    assert.ok(f.filters.every(where => JSON.stringify(where) === JSON.stringify([['id', 'execution-account'], ['customer_id', 'owner']])));
  });
}

test('recent degraded and future observations cannot skip refresh', async () => {
  for (const f of [fixture('binance', 'degraded', -1_000), fixture('bybit', 'healthy', 6_000)]) {
    await assert.rejects(refreshConfirmedEntryProvider(f.db, f.account, () => now), /SCOPED_PROVIDER_OBSERVATION_UNAVAILABLE/);
    assert.equal(f.requests.length, 1);
  }
});

test('provider/environment reassignment blocks the refresh', async () => {
  const f = fixture('binance');
  f.row.environment = 'live';
  await assert.rejects(refreshConfirmedEntryProvider(f.db, f.account, () => now), /SCOPED_PROVIDER_REFRESH_REQUIRED/);
  assert.deepEqual(f.requests, []);
});
