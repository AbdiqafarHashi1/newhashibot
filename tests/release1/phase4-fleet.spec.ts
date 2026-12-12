import {test, expect, type Page, type Route} from '@playwright/test';
import {EXPECTED_SUPABASE_PROJECT_REF} from '../../src/lib/supabaseEnv';

const customerId = '22222222-2222-4222-8222-222222222222';
const accountId = '33333333-3333-4333-8333-333333333333';
const secondAccountId = '44444444-4444-4444-8444-444444444444';
const account = (id = accountId, label = 'Family demo account') => ({
  id, customer_id: customerId, display_label: label, provider: 'BYBIT', environment: 'demo', account_mode: 'PERSONAL',
  provider_health: 'CONNECTED', execution_enabled: false, runtime_control: 'PAUSE_NEW_ENTRIES',
  policy_overrides: {policy_configuration: {personalRiskProfile: 'STANDARD', allowedSymbols: ['BTCUSDT'], allowedStrategies: []}},
  phase_h_asset_class: 'CRYPTO', phase_h_readiness: 'NEEDS_REVIEW', last_synchronized_at: new Date().toISOString(),
});

async function adminFixture(page: Page, handler: (route: Route, url: URL) => Promise<void>) {
  const user = {id: '11111111-1111-4111-8111-111111111111', aud: 'authenticated', role: 'authenticated', email: 'admin@example.test', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z'};
  await page.addInitScript(({ref, user}) => {
    const expires_at = Math.floor(Date.now() / 1000) + 3600;
    const payload = btoa(JSON.stringify({sub: user.id, role: 'authenticated', exp: expires_at}));
    localStorage.setItem(`sb-${ref}-auth-token`, JSON.stringify({access_token: `e30.${payload}.fixture`, refresh_token: 'browser-fixture', token_type: 'bearer', expires_in: 3600, expires_at, user}));
  }, {ref: EXPECTED_SUPABASE_PROJECT_REF, user});
  await page.route('**/*.supabase.co/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/auth/v1/user')) return route.fulfill({json: user});
    if (url.pathname.endsWith('/profiles')) return route.fulfill({json: {...user, full_name: 'Owner test fixture', role: 'admin'}});
    await handler(route, url);
  });
}

async function ordinaryReply(route: Route, url: URL) {
  if (url.pathname.endsWith('/phase-h-authority')) {
    const body = route.request().postDataJSON();
    if (body.action === 'admin_strategy_choices') return route.fulfill({json: {state: 'LOADED', data: [], released_ids: [], owner_approved_ids: []}});
    if (body.action === 'admin_account_detail') return route.fulfill({json: {state: 'LOADED', data: {
      observedAt: new Date().toISOString(), source: 'Browser fixture only', finance: {balance: 1000, equity: 1000},
      positions: [], orders: [], outcomes: [], entitlements: [], decisions: [],
    }}});
    return route.fulfill({json: {state: 'LOADED', data: {}}});
  }
  return route.fulfill({json: []});
}

test('fleet sends mode, customer, provider, environment and stage filters on every paginated read', async ({page}) => {
  const requests: URL[] = [];
  await adminFixture(page, async (route, url) => {
    if (url.pathname.endsWith('/execution_accounts_safe')) {
      requests.push(url);
      const offset = Number(url.searchParams.get('offset') ?? '0');
      const rows = offset ? [] : Array.from({length: 50}, (_, index) => ({
        ...account(`55555555-5555-4555-8555-${String(index).padStart(12, '0')}`, `Instant account ${index + 1}`),
        provider: 'MT5_PROP', account_mode: 'PROP_INSTANT', phase_h_asset_class: 'CRYPTO',
        policy_overrides: {approved_prop_rules: {bundle: 'CELL47_CRYPTO_PROP', account_stage: 'FUNDED'}},
      }));
      return route.fulfill({json: rows});
    }
    return ordinaryReply(route, url);
  });
  await page.goto(`/admin/customer-fleet?customer=${customerId}&provider=MT5&environment=demo&stage=PROP_INSTANT&mode=crypto-prop`);
  await expect(page.getByRole('button', {name: 'Instant account 1', exact: true})).toBeVisible();
  await expect(page.locator('tbody tr').first()).toContainText('Crypto Prop');
  await expect(page.locator('tbody tr').first()).toContainText('Instant');
  await page.getByRole('navigation', {name: 'Fleet pages'}).getByRole('button', {name: 'Next'}).click();
  await expect(page.getByText('No matching accounts in this scope.', {exact: true})).toBeVisible();
  expect(requests).toHaveLength(2);
  for (const url of requests) {
    expect(url.searchParams.get('customer_id')).toBe(`eq.${customerId}`);
    expect(url.searchParams.get('provider')).toBe('in.(MT5_PERSONAL,MT5_PROP)');
    expect(url.searchParams.get('environment')).toBe('eq.demo');
    expect(url.searchParams.getAll('account_mode')).toEqual(expect.arrayContaining(['eq.PROP_INSTANT', 'in.(PROP_EVALUATION,PROP_FUNDED,PROP_INSTANT)']));
    expect(url.searchParams.get('or')).toContain('CELL47_CRYPTO_PROP');
    expect(url.searchParams.get('limit')).toBe('50');
  }
  expect(requests[1].searchParams.get('offset')).toBe('50');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test('invalid identity and unsupported mode cannot fall back to an unfiltered fleet query', async ({page}) => {
  let reads = 0;
  await adminFixture(page, async (route, url) => {
    if (url.pathname.endsWith('/execution_accounts_safe')) {reads++; return route.fulfill({json: [account()]});}
    return ordinaryReply(route, url);
  });
  for (const query of ['customer=invalid-customer', 'account=invalid-account', 'mode=unsupported-mode']) {
    await page.goto(`/admin/customer-fleet?${query}`);
    await expect(page.getByRole('alert')).toContainText(/invalid|unsupported/);
    await expect(page.getByRole('region', {name: 'Selected execution account'})).toHaveCount(0);
  }
  expect(reads).toBe(0);
});

test('changing account and delayed scope clears the preceding account draft and controls', async ({page}) => {
  let releaseScope!: () => void;
  const delayed = new Promise<void>(resolve => {releaseScope = resolve;});
  await adminFixture(page, async (route, url) => {
    if (url.pathname.endsWith('/execution_accounts_safe')) {
      if (url.searchParams.has('provider')) {await delayed; return route.fulfill({json: [account(secondAccountId, 'Second demo account')]});}
      return route.fulfill({json: [account(), account(secondAccountId, 'Second demo account')]});
    }
    return ordinaryReply(route, url);
  });
  await page.goto('/admin/customer-fleet');
  await page.getByRole('button', {name: 'Family demo account', exact: true}).click();
  const selected = page.getByRole('region', {name: 'Selected execution account'});
  await expect(selected).toContainText(accountId);
  await selected.getByLabel('Allowed assets, separated by commas', {exact: false}).fill('ETHUSDT');
  await page.getByRole('button', {name: 'Second demo account', exact: true}).click();
  await expect(selected).toContainText(secondAccountId);
  await expect(selected.getByLabel('Allowed assets, separated by commas', {exact: false})).toHaveValue('BTCUSDT');
  await page.getByLabel('Fleet provider').selectOption('BYBIT');
  await expect(selected).toHaveCount(0);
  releaseScope();
  await expect(page.getByRole('button', {name: 'Second demo account', exact: true})).toBeVisible();
  await expect(selected).toHaveCount(0);
});

test('denied Start targets the selected account and never claims entries were started', async ({page}) => {
  const controls: Record<string, unknown>[] = [];
  await adminFixture(page, async (route, url) => {
    if (url.pathname.endsWith('/execution_accounts_safe')) {
      expect(url.searchParams.get('customer_id')).toBe(`eq.${customerId}`);
      expect(url.searchParams.get('id')).toBe(`eq.${accountId}`);
      return route.fulfill({json: [account()]});
    }
    if (url.pathname.endsWith('/phase-h-authority')) {
      const body = route.request().postDataJSON();
      if (body.action === 'set_account_control') {controls.push(body); return route.fulfill({json: {state: 'DENIED', reason: 'ACCOUNT_PROTECTION_REQUIRED'}});}
    }
    return ordinaryReply(route, url);
  });
  await page.goto(`/admin/customer-fleet?customer=${customerId}&account=${accountId}`);
  const selected = page.getByRole('region', {name: 'Selected execution account'});
  await expect(selected).toBeVisible();
  await selected.getByRole('button', {name: 'Start new entries', exact: true}).click();
  await expect(selected.getByRole('status').filter({hasText: /^ACCOUNT PROTECTION REQUIRED$/})).toBeVisible();
  expect(controls).toEqual([{action: 'set_account_control', execution_account_id: accountId, control: 'START'}]);
  await expect(page.getByText('Start request recorded for this account.', {exact: false})).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({path: `test-results/phase4-fleet-${test.info().project.name}.png`, fullPage: true});
});

test('accepted limits with failed readback are not displayed as a successful saved configuration', async ({page}) => {
  let saved = false;
  await adminFixture(page, async (route, url) => {
    // Exercise exhausted readback failure without waiting through the SDK's 1s/2s/4s retry backoff.
    if (url.pathname.endsWith('/execution_accounts_safe')) return saved ? route.fulfill({status: 503, headers: {'retry-after': '0', 'access-control-expose-headers': 'retry-after'}, json: {message: 'Readback unavailable'}}) : route.fulfill({json: [account()]});
    if (url.pathname.endsWith('/phase-h-authority')) {
      const body = route.request().postDataJSON();
      if (body.action === 'admin_account_controls') {
        expect(body.execution_account_id).toBe(accountId);
        expect(body.customer_id).toBe(customerId);
        saved = true;
        return route.fulfill({json: {state: 'SAVED'}});
      }
    }
    return ordinaryReply(route, url);
  });
  await page.goto(`/admin/customer-fleet?customer=${customerId}&account=${accountId}`);
  await page.getByRole('button', {name: 'Save account execution limits', exact: true}).click();
  await expect(page.getByRole('alert')).toContainText('Trading accounts could not be loaded');
  expect(saved).toBe(true);
  await expect(page.getByText('Saved. New entries are paused until', {exact: false})).toHaveCount(0);
  await expect(page.getByRole('region', {name: 'Selected execution account'})).toHaveCount(0);
});
