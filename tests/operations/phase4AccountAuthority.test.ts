import assert from 'node:assert/strict';
import test from 'node:test';
import { accountStrategyAuthorityKey, accountStrategyAuthorityState, parseAccountStrategyAuthority, requestAccountStrategyAuthority, ACCOUNT_STRATEGY_AUTHORITY_MAX_AGE_MS } from '../../src/lib/accountStrategyAuthority.ts';

const response = () => ({ state: 'LOADED', data: [{ id: 'crypto.launch-trend-pullback-48-1.5-5', label: 'Historical configuration', market: 'CRYPTO', demoOnly: true }], released_ids: [], owner_approved_ids: [], owner_trial_choices: [], owner_trial_available: false });

test('only a valid account strategy response establishes availability', () => {
  assert.equal(parseAccountStrategyAuthority(response()).choices.length, 1);
  assert.equal(parseAccountStrategyAuthority({ ...response(), data: [] }).choices.length, 0);
  for (const value of [null, {}, { ...response(), state: 'BLOCKED' }, { ...response(), released_ids: undefined },
    { ...response(), data: [{ id: 'invented' }] }, { ...response(), data: [...response().data, ...response().data] },
    { ...response(), owner_trial_available: true, owner_trial_choices: undefined }]) {
    assert.throws(() => parseAccountStrategyAuthority(value), /availability is unavailable/);
  }
});

test('refreshing, failed and expired authority cannot authorize saving a retained draft', () => {
  const checkedAt = Date.now(), observed = { authority: parseAccountStrategyAuthority(response()), checkedAt };
  assert.equal(accountStrategyAuthorityState(null, true, null, checkedAt), 'LOADING');
  assert.equal(accountStrategyAuthorityState(null, false, 'offline', checkedAt), 'UNAVAILABLE');
  assert.equal(accountStrategyAuthorityState(observed, false, null, checkedAt), 'CURRENT');
  assert.equal(accountStrategyAuthorityState(observed, true, null, checkedAt), 'LOADING');
  assert.equal(accountStrategyAuthorityState(observed, false, 'offline', checkedAt), 'STALE');
  assert.equal(accountStrategyAuthorityState(observed, false, null, checkedAt + ACCOUNT_STRATEGY_AUTHORITY_MAX_AGE_MS + 1), 'STALE');
  assert.equal(accountStrategyAuthorityState(observed, false, null, checkedAt - 1), 'STALE');
});

test('authority identity includes the account, customer, provider, environment, mode and administrator', () => {
  const account = { id: 'account-a', customer_id: 'customer-a', provider: 'BYBIT', environment: 'demo', account_mode: 'PERSONAL' };
  const key = accountStrategyAuthorityKey(account, 'admin-a');
  for (const [field, value] of Object.entries({ id: 'account-b', customer_id: 'customer-b', provider: 'BINANCE', environment: 'live', account_mode: 'PROP_EVALUATION' })) {
    assert.notEqual(accountStrategyAuthorityKey({ ...account, [field]: value }, 'admin-a'), key);
  }
  assert.notEqual(accountStrategyAuthorityKey(account, 'admin-b'), key);
  assert.notEqual(accountStrategyAuthorityKey(account, null), key);
});

test('a hung authority load is bounded and can be explicitly retried', async () => {
  let aborted = false;
  await assert.rejects(requestAccountStrategyAuthority(signal => {
    signal.addEventListener('abort', () => { aborted = true; });
    return new Promise(() => {});
  }, 10), /timed out/);
  assert.equal(aborted, true);
  const retried = await requestAccountStrategyAuthority(async () => response());
  assert.equal(retried.authority.choices.length, 1);
  assert.ok(Number.isFinite(retried.checkedAt));
});
