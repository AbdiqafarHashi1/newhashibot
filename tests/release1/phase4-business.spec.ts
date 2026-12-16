import {authenticateAdministrator,fulfillAdministratorIdentity} from './support/authFixture';
import {test, expect} from '@playwright/test';

const executionCustomer = '22222222-2222-4222-8222-222222222222';
const bothCustomer = '33333333-3333-4333-8333-333333333333';
const accountId = '44444444-4444-4444-8444-444444444444';
// PostgREST exposes count/retry headers to browser fetch; these cross-origin fixtures must too.
const countHeaders = (range: string) => ({'content-range': range, 'access-control-expose-headers': 'content-range'});
const retryHeaders = {'retry-after': '0', 'access-control-expose-headers': 'retry-after'};

test('customer workspace shows execution and both access, exact account links and preserves support inputs on refresh failure', async ({page}) => {
  await authenticateAdministrator(page);
  let unavailable = false;
  let completeEvidence = true;
  let executionProductsRequested = false;
  await page.route('**/*.supabase.co/**', async route=>{if(await fulfillAdministratorIdentity(route))return;
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/hashibot_profiles')) {
      if (unavailable) return route.fulfill({status: 503, headers: retryHeaders, json: {message: 'Unavailable'}});
      return route.fulfill({json: [
        {id: executionCustomer, email: 'execution@example.test', full_name: 'Execution customer'},
        {id: bothCustomer, email: 'both@example.test', full_name: 'Combined customer'},
      ]});
    }
    if (url.pathname.endsWith('/phase_h_entitlements')) {
      executionProductsRequested = ['AUTO_EXECUTION', 'FOUNDING_AUTO_EXECUTION', 'FOUNDING_PROP_EXECUTION'].every(code => url.searchParams.get('product_code')?.includes(code));
      return route.fulfill({headers: completeEvidence ? countHeaders('0-2/3') : {}, json: [
        {customer_id: executionCustomer, product_code: 'FOUNDING_AUTO_EXECUTION', state: 'ACTIVE', source: 'COMMERCE', valid_from: '2026-01-01T00:00:00Z', valid_until: '2099-01-01T00:00:00Z', revoked_at: null},
        {customer_id: bothCustomer, product_code: 'AUTO_EXECUTION', state: 'ACTIVE', source: 'COMMERCE', valid_from: '2026-01-01T00:00:00Z', valid_until: '2099-01-01T00:00:00Z', revoked_at: null},
        {customer_id: bothCustomer, product_code: 'VIP_SIGNALS', state: 'ACTIVE', source: 'MANUAL', valid_from: '2026-01-01T00:00:00Z', valid_until: '2099-01-01T00:00:00Z', revoked_at: null},
      ]});
    }
    if (url.pathname.endsWith('/execution_accounts_safe')) return route.fulfill({headers: countHeaders('0-0/1'), json: [
      {id: accountId, customer_id: executionCustomer, display_label: 'Personal Bybit', provider: 'bybit', environment: 'demo', account_mode: 'PERSONAL', execution_enabled: false, runtime_control: 'PAUSE_NEW_ENTRIES'},
    ]});
    if (url.pathname.endsWith('/telegram_memberships')) return route.fulfill({headers: countHeaders('*/0'), json: []});
    return route.fulfill({json: []});
});
  await page.goto('/admin/customers');
  const executionCard = page.locator('article').filter({hasText: 'Execution customer'});
  const bothCard = page.locator('article').filter({hasText: 'Combined customer'});
  await expect(executionCard.getByText('Execution grant', {exact: true})).toBeVisible();
  await expect(bothCard.getByText('VIP + execution grants', {exact: true})).toBeVisible();
  await expect(page.getByText('Actual VIP admission requires verified payment or owner-grant evidence.', {exact: false})).toBeVisible();
  expect(executionProductsRequested).toBe(true);
  await expect(executionCard.getByRole('link', {name: 'Personal Bybit →'})).toHaveAttribute('href', `/admin/customer-fleet?customer=${executionCustomer}&account=${accountId}`);
  await expect(executionCard.getByRole('link', {name: 'Billing & history'})).toHaveAttribute('href', `/admin/commerce?customer=${executionCustomer}`);
  await page.getByLabel('Customer access filter').selectOption('EXECUTION');
  await expect(executionCard).toHaveCount(1);
  await expect(bothCard).toHaveCount(0);
  await executionCard.getByRole('button', {name: 'Manage this customer'}).click();
  await page.getByLabel('Manual VIP reason').fill('Owner confirmed support request');
  unavailable = true;
  await page.getByRole('button', {name: 'Refresh directory'}).click();
  await expect(page.getByRole('alert')).toContainText('Customer directory unavailable');
  await expect(page.getByLabel('Manual VIP customer email')).toHaveValue('execution@example.test');
  await expect(page.getByLabel('Manual VIP reason')).toHaveValue('Owner confirmed support request');
  await expect(page.locator('article')).toHaveCount(0);
  unavailable = false;
  completeEvidence = false;
  await page.getByRole('button', {name: 'Refresh directory'}).click();
  await expect(page.getByRole('alert')).toContainText('records could not be verified');
  await expect(page.locator('article')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test('commerce scopes every evidence query to selected customer and keeps shared provider settings explicit', async ({page}) => {
  await authenticateAdministrator(page);
  const seen = new Set<string>();
  await page.route('**/*.supabase.co/**', async route=>{if(await fulfillAdministratorIdentity(route))return;
    const url = new URL(route.request().url());
    const table = url.pathname.split('/').at(-1)!;
    if (['commerce_payment_attempts', 'commerce_subscriptions', 'phase_h_entitlements', 'commerce_audit_events'].includes(table)) {
      expect(url.searchParams.get('customer_id')).toBe(`eq.${executionCustomer}`);
      seen.add(`${table}:${route.request().method()}`);
      if (route.request().method() === 'HEAD') return route.fulfill({headers: countHeaders('0-0/1')});
      if (table === 'commerce_payment_attempts') return route.fulfill({headers: countHeaders('0-1/2'), json: [
        {id: 'payment-usd', customer_id: executionCustomer, provider: 'WHOP', amount_minor: 2900, currency: 'USD', state: 'SUCCEEDED', requested_at: new Date().toISOString(), confirmed_at: new Date().toISOString()},
        {id: 'payment-kes', customer_id: executionCustomer, provider: 'MPESA', amount_minor: 350000, currency: 'KES', state: 'PENDING', requested_at: new Date().toISOString(), confirmed_at: null},
      ]});
      if (table === 'commerce_subscriptions') return route.fulfill({headers: countHeaders('0-0/1'), json: [
        {id: 'subscription-a', customer_id: executionCustomer, product_code: 'AUTO_EXECUTION', provider: 'WHOP', status: 'ACTIVE', current_period_end: '2099-01-01T00:00:00Z', amount_minor: 10000, currency: 'USD', entitlement_state: 'ACTIVE'},
      ]});
      return route.fulfill({json: []});
    }
    if (table === 'commerce-configuration') return route.fulfill({json: {state: 'OK', settings: {}, callbackUrl: 'https://example.test/callback'}});
    return route.fulfill({json: []});
});
  await page.goto(`/admin/commerce?customer=${executionCustomer}`);
  await expect(page.getByRole('heading', {name: 'Selected customer billing'})).toBeVisible();
  await expect(page.getByRole('region', {name: 'Commerce evidence'}).locator('dl dd')).toHaveText(['2', '1', '1', '1']);
  await expect(page.getByText('Confirmed gross in these displayed records:', {exact: false})).toContainText('29.00');
  await expect(page.getByText('Confirmed gross in these displayed records:', {exact: false})).not.toContainText('3,500');
  await expect(page.getByText('Provider connections and prices below apply to checkout for all customers', {exact: false})).toBeVisible();
  await page.getByRole('button', {name: 'Subscriptions', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'AUTO EXECUTION'})).toBeVisible();
  expect(seen.size).toBe(5);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test('unavailable commerce never reports zero payments or a fabricated revenue total', async ({page}) => {
  await authenticateAdministrator(page);
  let missingPayload = false;
  await page.route('**/*.supabase.co/**', async route=>{if(await fulfillAdministratorIdentity(route))return;return missingPayload ? route.fulfill({json: null}) : route.fulfill({status: 503, headers: retryHeaders, json: {message: 'Backend unavailable'}});
});
  await page.goto('/admin/commerce');
  await expect(page.getByRole('region', {name: 'Commerce evidence'}).getByRole('alert')).toContainText('Commerce records are unavailable');
  await expect(page.locator('dl dd')).toHaveText(['Unavailable', 'Unavailable', 'Unavailable', 'Unavailable']);
  await expect(page.getByText('Confirmed gross in these displayed records:', {exact: false})).toHaveCount(0);
  missingPayload = true;
  await page.getByRole('button', {name: 'Refresh billing'}).click();
  await expect(page.getByRole('region', {name: 'Commerce evidence'}).getByRole('alert')).toContainText('Commerce records are unavailable');
  await expect(page.locator('dl dd')).toHaveText(['Unavailable', 'Unavailable', 'Unavailable', 'Unavailable']);
});
