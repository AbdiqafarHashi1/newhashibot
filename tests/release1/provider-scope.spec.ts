import { test, expect, type Page } from '@playwright/test';

const customer = '22222222-2222-4222-8222-222222222222';
const accountId = '33333333-3333-4333-8333-333333333333';
const account = {
  id: accountId, customer_id: customer, provider: 'MT5_PERSONAL', environment: 'demo',
  account_mode: 'PERSONAL', display_label: 'Scoped Gold account', provider_health: 'HEALTHY',
  phase_h_readiness: 'PENDING', runtime_control: 'PAUSE_NEW_ENTRIES', last_synchronized_at: null,
  execution_enabled: false, phase_h_asset_class: 'FOREX', policy_overrides: {},
};
const scopedUrl = `/admin/providers?customer=${customer}&account=${accountId}`;
async function shell(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem('hashibot.owner-preview.v1', 'admin-shell'));
}
const snapshot = {
  observedAt: null, source: null, finance: null, positions: null, orders: null,
  outcomes: [], entitlements: [], decisions: [],
};

test('provider links apply customer, account, mode and environment before pagination and refresh the selected record', async ({ page }) => {
  await shell(page);
  const requests: URL[] = [];
  let label = account.display_label;
  await page.route('**/*.supabase.co/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/execution_accounts_safe')) {
      requests.push(url); return route.fulfill({ json: [{ ...account, display_label: label }] });
    }
    if (url.pathname.endsWith('/phase-h-authority')) {
      const body = route.request().postDataJSON();
      return route.fulfill({ json: body.action === 'admin_account_detail'
        ? { state: 'LOADED', data: snapshot }
        : { state: 'LOADED', data: [], owner_approved_ids: [], released_ids: [] } });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto(`${scopedUrl}&mode=personal-forex-gold&provider=MT5&environment=demo`);
  const selected = page.getByRole('region', { name: 'Selected provider account' });
  await expect(selected).toContainText('Scoped Gold account · demo');
  expect(requests[0].searchParams.get('customer_id')).toBe(`eq.${customer}`);
  expect(requests[0].searchParams.get('id')).toBe(`eq.${accountId}`);
  expect(requests[0].searchParams.get('provider')).toBe('in.(MT5_PERSONAL,MT5_PROP)');
  expect(requests[0].searchParams.get('environment')).toBe('eq.demo');
  expect(requests[0].searchParams.get('account_mode')).toBe('eq.PERSONAL');
  expect(requests[0].searchParams.get('or')).toContain('phase_h_asset_class.eq.FOREX');
  expect(requests[0].searchParams.get('limit')).toBe('51');
  expect(requests[0].searchParams.get('offset')).toBe('0');
  label = 'Refreshed Gold account';
  await page.getByRole('button', { name: 'Refresh accounts', exact: true }).click();
  await expect(selected).toContainText('Refreshed Gold account · demo');
  await expect(selected).not.toContainText('Scoped Gold account');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test('changing provider scope removes the prior account while the new filtered request is pending', async ({ page }) => {
  await shell(page);
  let releaseLive: () => void = () => {};
  const liveGate = new Promise<void>(resolve => { releaseLive = resolve; });
  let liveQuery: URL | null = null;
  await page.route('**/*.supabase.co/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/execution_accounts_safe')) {
      if (url.searchParams.get('environment') === 'eq.live') {
        liveQuery = url; await liveGate;
        return route.fulfill({ json: [{ ...account, id: '44444444-4444-4444-8444-444444444444', environment: 'live', display_label: 'Live Gold account' }] });
      }
      return route.fulfill({ json: [account] });
    }
    if (url.pathname.endsWith('/phase-h-authority')) {
      const body = route.request().postDataJSON();
      return route.fulfill({ json: { state: 'LOADED', data: body.action === 'admin_account_detail' ? snapshot : [], owner_approved_ids: [] } });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto(scopedUrl);
  await expect(page.getByRole('region', { name: 'Selected provider account' })).toBeVisible();
  await page.getByLabel('Environment filter').selectOption('live');
  await expect(page.getByRole('region', { name: 'Selected provider account' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Provider account results' })).toContainText('Loading accounts…');
  await expect.poll(() => liveQuery?.searchParams.get('customer_id')).toBe(`eq.${customer}`);
  expect(liveQuery?.searchParams.has('id')).toBe(false);
  releaseLive();
  await page.getByRole('button', { name: /Live Gold account/ }).click();
  await expect(page.getByRole('region', { name: 'Selected provider account' })).toContainText('Live Gold account · live');
  await expect(page.getByRole('region', { name: 'Selected provider account' })).not.toContainText('Scoped Gold account');
});

test('invalid provider scopes never broaden into an unfiltered account request', async ({ page }) => {
  await shell(page);
  let accountRequests = 0;
  await page.route('**/*.supabase.co/**', route => {
    if (new URL(route.request().url()).pathname.endsWith('/execution_accounts_safe')) accountRequests++;
    return route.fulfill({ json: [] });
  });
  for (const query of ['customer=invalid', 'account=invalid', 'environment=paper', 'mode=unknown', 'page=0']) {
    await page.goto(`/admin/providers?${query}`);
    await expect(page.getByRole('alert').filter({ hasText: /invalid|unsupported/i })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Selected provider account' })).toHaveCount(0);
    await expect(page.getByText('Connect another Personal API account', { exact: true })).toHaveCount(0);
  }
  expect(accountRequests).toBe(0);
});

test('accepted strategy changes with failed readback show unavailable data and cannot retain stale controls', async ({ page }) => {
  await shell(page);
  let readbackFails = false;
  await page.route('**/*.supabase.co/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/execution_accounts_safe')) return readbackFails
      ? route.fulfill({ status: 503, json: { message: 'Account readback unavailable' } })
      : route.fulfill({ json: [account] });
    if (url.pathname.endsWith('/phase-h-authority')) {
      const body = route.request().postDataJSON();
      if (body.action === 'admin_apply_tier_preset') {
        expect(body.customer_id).toBe(customer); expect(body.execution_account_id).toBe(accountId);
        readbackFails = true; return route.fulfill({ json: { state: 'SAVED' } });
      }
      return route.fulfill({ json: { state: 'LOADED', data: body.action === 'admin_account_detail' ? snapshot : [], owner_approved_ids: [], released_ids: [] } });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto(scopedUrl);
  await page.getByRole('button', { name: 'Apply default account tier preset', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('The server accepted the change, but the refreshed account could not be loaded');
  await expect(page.getByRole('region', { name: 'Selected provider account' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Provider connections' }).getByText('Account count unavailable', { exact: true })).toHaveCount(3);
  await expect(page.getByText(/0 accounts on this filtered page/)).toHaveCount(0);
});
