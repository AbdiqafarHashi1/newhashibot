import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  businessEntitlementCurrent, customerBusinessAccess, customerWorkspaceUrl,
  confirmedPaymentTotals, businessMoney, type BusinessEntitlement, type BusinessPayment,
} from '../../src/lib/phase4Business.ts';

const now = Date.parse('2026-12-12T12:00:00Z');
const entitlement = (patch: Partial<BusinessEntitlement> = {}): BusinessEntitlement => ({
  customer_id: 'owner-a', product_code: 'VIP_SIGNALS', state: 'ACTIVE', source: 'MANUAL',
  valid_from: '2026-12-01T00:00:00Z', valid_until: '2027-01-01T00:00:00Z', revoked_at: null, ...patch,
});

test('customer business view distinguishes execution, VIP plus execution and free without borrowing another customer access', () => {
  for (const product_code of ['AUTO_EXECUTION', 'FOUNDING_AUTO_EXECUTION', 'FOUNDING_PROP_EXECUTION']) {
    const execution = entitlement({product_code});
    assert.equal(customerBusinessAccess('owner-a', [execution], now).kind, 'EXECUTION');
    assert.equal(customerBusinessAccess('owner-a', [execution, entitlement()], now).kind, 'BOTH');
    assert.equal(customerBusinessAccess('owner-b', [execution, entitlement()], now).kind, 'NONE');
  }
  assert.equal(customerBusinessAccess('owner-a', [entitlement({product_code: 'FREE_SIGNALS', valid_until: null})], now).kind, 'FREE');
});

test('current access excludes revoked, future, expired, missing paid expiry and malformed dates', () => {
  for (const patch of [
    {revoked_at: '2026-12-11T00:00:00Z'}, {state: 'SUSPENDED'}, {state: 'PENDING'},
    {valid_from: '2026-12-13T00:00:00Z'}, {valid_until: new Date(now).toISOString()},
    {valid_until: null}, {valid_until: 'invalid'}, {valid_from: 'invalid'}, {valid_from: null},
  ]) assert.equal(businessEntitlementCurrent(entitlement(patch), now), false, JSON.stringify(patch));
  for (const state of ['ACTIVE', 'GRACE']) assert.equal(businessEntitlementCurrent(entitlement({state}), now), true);
});

test('VIP trial cannot appear as a current signal grant while supported execution trials retain their recorded type', () => {
  const vipTrial = entitlement({state: 'TRIAL'});
  const executionTrial = entitlement({product_code: 'AUTO_EXECUTION', state: 'TRIAL'});
  assert.equal(businessEntitlementCurrent(vipTrial, now), false);
  assert.equal(customerBusinessAccess('owner-a', [vipTrial], now).kind, 'NONE');
  assert.equal(customerBusinessAccess('owner-a', [vipTrial, executionTrial], now).kind, 'EXECUTION');
});

test('expired execution does not turn a current VIP customer into both, nor an account into an entitlement', () => {
  const rows = [entitlement(), entitlement({product_code: 'AUTO_EXECUTION', valid_until: '2026-12-10T00:00:00Z'})];
  assert.deepEqual(customerBusinessAccess('owner-a', rows, now), {signals: true, execution: false, free: false, kind: 'SIGNALS'});
  assert.equal(customerBusinessAccess('owner-a', [], now).kind, 'NONE');
});

test('workspace links preserve exact customer and optional account scope without query injection', () => {
  const url = new URL(customerWorkspaceUrl('/admin/customer-fleet', 'customer&a=b', 'account?foo=1'), 'https://test.invalid');
  assert.equal(url.searchParams.get('customer'), 'customer&a=b');
  assert.equal(url.searchParams.get('account'), 'account?foo=1');
  assert.equal(url.searchParams.has('a'), false);
  assert.equal(new URL(customerWorkspaceUrl('/admin/commerce', 'owner-a'), 'https://test.invalid').searchParams.has('account'), false);
});

const payment = (patch: Partial<BusinessPayment> = {}): BusinessPayment => ({
  id: 'payment-a', customer_id: 'owner-a', provider: 'WHOP', amount_minor: 2900, currency: 'USD',
  state: 'SUCCEEDED', requested_at: '2026-12-11T12:00:00Z', confirmed_at: '2026-12-11T12:00:05Z', ...patch,
});
test('displayed confirmed totals keep currencies separate and exclude pending, refunded and unconfirmed evidence', () => {
  const rows = [payment(), payment({amount_minor: '10000'}), payment({currency: 'KES', amount_minor: 350000}),
    payment({state: 'PENDING'}), payment({state: 'REFUNDED'}), payment({state: 'PARTIALLY_REFUNDED'}),
    payment({confirmed_at: null}), payment({confirmed_at: 'invalid'}), payment({amount_minor: -1}), payment({amount_minor: 'bad'})];
  assert.deepEqual(confirmedPaymentTotals(rows), [{currency: 'KES', amountMinor: 350000}, {currency: 'USD', amountMinor: 12900}]);
  assert.deepEqual(confirmedPaymentTotals([payment({state: 'PENDING'})]), []);
});

test('amount rendering honors minor units and rejects unrepresentable amounts', () => {
  assert.match(businessMoney(2900, 'USD'), /29\.00/);
  assert.match(businessMoney(350000, 'KES'), /3,500\.00/);
  assert.match(businessMoney(3500, 'JPY'), /3,500/);
  assert.equal(businessMoney('broken', 'USD'), 'Amount unavailable');
  assert.equal(businessMoney(Number.MAX_SAFE_INTEGER + 2, 'USD'), 'Amount unavailable');
});
