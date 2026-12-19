import {authenticateAdministrator,fulfillAdministratorIdentity} from './support/authFixture';
import { test, expect, type Page } from '@playwright/test';
import { EXPECTED_SUPABASE_PROJECT_REF } from '../../src/lib/supabaseEnv';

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
  await authenticateAdministrator(page);
}
async function authenticatedAdmin(page: Page) {
  const user = { id: '11111111-1111-4111-8111-111111111111', aud: 'authenticated', role: 'authenticated', email: 'admin@example.test', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' };
  await page.addInitScript(({ ref, user }) => {
    const expires_at = Math.floor(Date.now() / 1000) + 3600;
    localStorage.setItem(`sb-${ref}-auth-token`, JSON.stringify({ access_token: `e30.${btoa(JSON.stringify({ sub: user.id, role: 'authenticated', exp: expires_at }))}.fixture`, refresh_token: 'browser-fixture', token_type: 'bearer', expires_in: 3600, expires_at, user }));
  }, { ref: EXPECTED_SUPABASE_PROJECT_REF, user });
  return user;
}
const snapshot = {
  observedAt: null, source: null, finance: null, positions: null, orders: null,
  outcomes: [], entitlements: [], decisions: [],
};

test('provider links apply customer, account, mode and environment before pagination and refresh the selected record', async ({ page }) => {
  await shell(page);
  const requests: URL[] = [];
  let label = account.display_label;
  await page.route('**/*.supabase.co/**', async route=>{if(await fulfillAdministratorIdentity(route))return;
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
  await page.route('**/*.supabase.co/**', async route=>{if(await fulfillAdministratorIdentity(route))return;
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
  await page.route('**/*.supabase.co/**', async route=>{if(await fulfillAdministratorIdentity(route))return;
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
  const user = await authenticatedAdmin(page);
  let readbackFails = false;
  await page.route('**/*.supabase.co/**', async route=>{if(await fulfillAdministratorIdentity(route))return;
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/auth/v1/user')) return route.fulfill({ json: user });
    if (url.pathname.endsWith('/hashibot_profiles')) return route.fulfill({ json: { ...user, role: 'admin', full_name: 'Owner browser fixture' } });
    if (url.pathname.endsWith('/execution_accounts_safe')) return readbackFails
      ? route.fulfill({ status: 503, headers: { 'retry-after': '0', 'access-control-expose-headers': 'retry-after' }, json: { message: 'Account readback unavailable' } })
      : route.fulfill({ json: [account] });
    if (url.pathname.endsWith('/phase-h-authority')) {
      const body = route.request().postDataJSON();
      if (body.action === 'admin_apply_tier_preset') {
        expect(body.customer_id).toBe(customer); expect(body.execution_account_id).toBe(accountId);
        expect(route.request().headers().authorization).toMatch(/^Bearer e30\./);
        readbackFails = true; return route.fulfill({ json: { state: 'SAVED' } });
      }
      return route.fulfill({ json: { state: 'LOADED', data: body.action === 'admin_account_detail' ? snapshot : [], owner_approved_ids: [], released_ids: [] } });
    }
    return route.fulfill({ json: [] });
});
  await page.goto(scopedUrl);
  await page.getByText('God Mode · Account configuration', {exact: true}).click();
  const preset = page.getByRole('region', { name: 'Account strategy selection', exact: true }).getByRole('button', { name: 'Apply default account tier preset', exact: true });
  await expect(preset).toBeEnabled();
  await preset.click();
  await expect.poll(() => readbackFails).toBe(true);
  await expect(page.getByRole('alert')).toContainText('The server accepted the change, but the refreshed account could not be loaded');
  await expect(page.getByRole('region', { name: 'Selected provider account' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Provider connections' }).getByText('Account count unavailable', { exact: true })).toHaveCount(3);
  await expect(page.getByText(/0 accounts on this filtered page/)).toHaveCount(0);
});
