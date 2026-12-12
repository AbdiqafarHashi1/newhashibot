import { test, expect, type Page, type Route } from '@playwright/test';
import { EXPECTED_SUPABASE_PROJECT_REF } from '../../src/lib/supabaseEnv';
import { assessSignalModeReadiness } from '../../supabase/functions/_shared/signal-mode-readiness';

const customerId = '22222222-2222-4222-8222-222222222222';
const accountId = '33333333-3333-4333-8333-333333333333';
const secondAccountId = '44444444-4444-4444-8444-444444444444';
const reviewedId = 'crypto.launch-trend-pullback-48-1.5-5';
const readiness = (now = Date.now()) => assessSignalModeReadiness({ scanner: null, controls: null, channels: null, schedules: null, roles: null, destinations: null, guides: null, campaigns: null, feeds: null }, () => undefined, now);
const choiceResponse = () => ({ state: 'LOADED', data: [{ id: reviewedId, label: 'Historical configuration', market: 'CRYPTO', demoOnly: true }], released_ids: [], owner_approved_ids: [reviewedId], owner_trial_choices: [], owner_trial_available: false });
const account = (id = accountId, label = 'Family demo account', selected: string[] = []) => ({
  id, customer_id: customerId, display_label: label, provider: 'BYBIT', environment: 'demo', account_mode: 'PERSONAL',
  provider_health: 'CONNECTED', execution_enabled: false, runtime_control: 'PAUSE_NEW_ENTRIES',
  policy_overrides: { policy_configuration: { personalRiskProfile: 'STANDARD', allowedSymbols: ['BTCUSDT'], allowedStrategies: selected } },
  phase_h_asset_class: 'CRYPTO', phase_h_readiness: 'NEEDS_REVIEW', last_synchronized_at: new Date().toISOString(),
});

async function adminFixture(page: Page, handler: (route: Route, url: URL) => Promise<void>) {
  const user = { id: '11111111-1111-4111-8111-111111111111', aud: 'authenticated', role: 'authenticated', email: 'admin@example.test', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' };
  await page.addInitScript(({ ref, user }) => {
    const expires_at = Math.floor(Date.now() / 1000) + 3600;
    localStorage.setItem(`sb-${ref}-auth-token`, JSON.stringify({ access_token: `e30.${btoa(JSON.stringify({ sub: user.id, role: 'authenticated', exp: expires_at }))}.fixture`, refresh_token: 'browser-fixture', token_type: 'bearer', expires_in: 3600, expires_at, user }));
  }, { ref: EXPECTED_SUPABASE_PROJECT_REF, user });
  await page.route('**/*.supabase.co/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/auth/v1/user')) return route.fulfill({ json: user });
    if (url.pathname.endsWith('/profiles')) return route.fulfill({ json: { ...user, full_name: 'Owner browser fixture', role: 'admin' } });
    await handler(route, url);
  });
}

async function ordinaryReply(route: Route, url: URL) {
  if (url.pathname.endsWith('/phase-o-agents')) return route.fulfill({ json: { state: 'OK', data: readiness() } });
  if (url.pathname.endsWith('/saas-launch-status')) return route.fulfill({ json: { observedAt: new Date().toISOString(), configuration: {}, checks: [] } });
  if (url.pathname.endsWith('/phase-h-authority')) {
    const body = route.request().postDataJSON();
    if (body.action === 'admin_strategy_choices') return route.fulfill({ json: choiceResponse() });
    if (body.action === 'admin_account_detail') return route.fulfill({ json: { state: 'LOADED', data: { observedAt: new Date().toISOString(), source: 'Browser fixture only', finance: { balance: 1000, equity: 1000 }, positions: [], orders: [], outcomes: [], entitlements: [], decisions: [] } } });
    return route.fulfill({ json: { state: 'LOADED', data: {} } });
  }
  return route.fulfill({ json: [] });
}

test('readiness without an authenticated session has no inspection call or fabricated prepared count', async ({ page }) => {
  // Existing local shell access provides presentation only; it creates no session.
  await page.addInitScript(() => sessionStorage.setItem('hashibot.owner-preview.v1', 'admin-shell'));
  let inspections = 0;
  await page.route('**/*.supabase.co/**', route => {
    if (new URL(route.request().url()).pathname.endsWith('/phase-o-agents')) inspections++;
    return route.fulfill({ json: [] });
  });
  await page.goto('/admin/operator/signals?tab=readiness&market=crypto');
  const panel = page.getByRole('region', { name: 'Signal Mode readiness', exact: true });
  await expect(panel).toContainText('Configuration unavailable');
  await expect(panel).toContainText('Sign in as an administrator');
  await expect(panel.getByRole('button', { name: 'Refresh readiness', exact: true })).toBeDisabled();
  await expect(panel).not.toContainText('strategies prepared');
  expect(inspections).toBe(0);
});

for (const failure of ['unsupported', 'unavailable'] as const) {
  test(`readiness ${failure} response can be explicitly retried without an automatic poll loop`, async ({ page }) => {
    await page.clock.install();
    let recovered = false, inspections = 0;
    await adminFixture(page, async (route, url) => {
      if (url.pathname.endsWith('/phase-o-agents')) {
        expect(route.request().postDataJSON()).toEqual({ action: 'SIGNAL_MODE_READINESS' });
        inspections++;
        if (!recovered) return route.fulfill({ status: failure === 'unavailable' ? 503 : 200, json: { state: 'UNSUPPORTED', reason: 'Fixture endpoint unavailable' } });
        return route.fulfill({ json: { state: 'OK', data: readiness() } });
      }
      return ordinaryReply(route, url);
    });
    await page.goto('/admin/operator/signals?tab=readiness');
    const panel = page.getByRole('region', { name: 'Signal Mode readiness', exact: true });
    await expect(panel).toContainText('Configuration unavailable');
    await expect(panel).not.toContainText('strategies prepared');
    await page.clock.fastForward(65_000);
    expect(inspections).toBe(1);
    recovered = true;
    await panel.getByRole('button', { name: 'Refresh readiness', exact: true }).click();
    await expect(panel).toContainText('Preparation required');
    await expect(panel).toContainText('0 / 21 source-approved strategies prepared');
    expect(inspections).toBe(2);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  });
}

test('old readiness and failed refresh retain previous evidence with a stale label', async ({ page }) => {
  let observation = readiness(Date.now() - 10 * 60_000), failed = false;
  await adminFixture(page, async (route, url) => {
    if (url.pathname.endsWith('/phase-o-agents')) return failed ? route.fulfill({ status: 503, json: { error: 'Fixture unavailable' } }) : route.fulfill({ json: { state: 'OK', data: observation } });
    return ordinaryReply(route, url);
  });
  await page.goto('/admin/operator/signals?tab=readiness');
  const panel = page.getByRole('region', { name: 'Signal Mode readiness', exact: true });
  await expect(panel).toContainText('Last observation · refresh required');
  await expect(panel).toContainText('previous evidence, not current readiness');
  await expect(panel).toContainText('Previous observation:');
  observation = readiness();
  await panel.getByRole('button', { name: 'Refresh readiness', exact: true }).click();
  await expect(panel).toContainText('Preparation required');
  await expect(panel).not.toContainText('Last observation · refresh required');
  failed = true;
  await panel.getByRole('button', { name: 'Refresh readiness', exact: true }).click();
  await expect(panel).toContainText('Last observation · refresh required');
  await expect(panel.getByRole('alert')).toContainText('Previous evidence is retained below');
  await expect(panel).toContainText('0 / 21 source-approved strategies prepared');
  await page.screenshot({ path: `test-results/phase4-readiness-${test.info().project.name}.png`, fullPage: true });
});

test('market changes scope publication queries, receipt IDs, strategy controls and legacy market queries', async ({ page }) => {
  const destinations: string[] = [], markets: string[] = [];
  const mutations: string[] = [];
  await adminFixture(page, async (route, url) => {
    const table = url.pathname.split('/').at(-1);
    if (table === 'canonical_reporting_operations') {
      const scope = url.searchParams.get('destination')!;
      destinations.push(scope);
      expect(url.searchParams.get('event_type')).toBe('neq.EDITORIAL');
      expect(url.searchParams.get('limit')).toBe('150');
      const crypto = scope === 'in.(vip_crypto)';
      expect(['in.(vip_crypto)', 'in.(vip_forex_gold)']).toContain(scope);
      const ids = crypto ? ['crypto-ack', 'crypto-no-id'] : ['forex-ack'];
      return route.fulfill({ json: ids.map(id => ({ id, entity_type: 'lifecycle_event', entity_id: `${id}-event`, event_type: 'CONFIRMED', event_version: 1, destination: crypto ? 'vip_crypto' : 'vip_forex_gold', status: 'DELIVERED', last_error: null, created_at: new Date().toISOString(), uncertain_parts: 0 })) });
    }
    if (table === 'canonical_telegram_delivery_parts') {
      const query = url.searchParams.get('publication_work_id')!;
      if (query.includes('forex-ack')) {
        expect(query).not.toContain('crypto');
        return route.fulfill({ json: [{ publication_work_id: 'forex-ack', message_part: 0, state: 'DELIVERED', telegram_message_id: '8802' }] });
      }
      expect(query).not.toContain('forex');
      return route.fulfill({ json: [{ publication_work_id: 'crypto-ack', message_part: 0, state: 'DELIVERED', telegram_message_id: '7711' }, { publication_work_id: 'crypto-no-id', message_part: 0, state: 'DELIVERED', telegram_message_id: null }] });
    }
    if (table === 'canonical_lifecycle_events') {
      const crypto = url.searchParams.get('id')!.includes('crypto');
      return route.fulfill({ json: (crypto ? [['crypto-ack', 'BTCUSDT'], ['crypto-no-id', 'ETHUSDT']] : [['forex-ack', 'XAUUSD']]).map(([id, symbol]) => ({ id: `${id}-event`, event_type: 'CONFIRMED', event_version: 1, payload: { setup_id: `${id}-setup`, lifecycle: { symbol, direction: 'LONG', strategy_id: crypto ? 'CR-1' : 'FX-1', signal_status: 'CONFIRMED', entry_price: crypto ? 100 : 2700, sl: crypto ? 95 : 2690, management: 'STRATEGY_NATIVE', entry_expires_at: new Date(Date.now() + 600_000).toISOString() } } })) });
    }
    if (table === 'vip_signal_strategy_controls') return route.fulfill({ json: ['CR-1', 'FX-1'].map(strategy_id => ({ strategy_id, version: '1.0.0', release_status: 'ELIGIBLE', reviewed_symbols: [strategy_id.startsWith('FX-') ? 'XAUUSD' : 'BTCUSDT'], enabled_symbols: [strategy_id.startsWith('FX-') ? 'XAUUSD' : 'BTCUSDT'], publication_symbols: [strategy_id.startsWith('FX-') ? 'XAUUSD' : 'BTCUSDT'], shadow_enabled: false, publication_enabled: false, updated_at: new Date().toISOString() })) });
    if (table === 'signals') { markets.push(url.searchParams.get('market_type')!); return route.fulfill({ json: [] }); }
    if (table === 'scanner_config') return route.fulfill({ json: { allow_demo_telegram_sending: false, auto_send_telegram: false, min_auto_send_grade: 'A' } });
    if (table === 'market-scanner') { expect(route.request().postDataJSON()).toEqual({ debug_provider_config: true }); return route.fulfill({ json: {} }); }
    if (table === 'configure_vip_signal_strategy' || table === 'review_native_vip_strategy' || table === 'admin-operator-action') mutations.push(table);
    return ordinaryReply(route, url);
  });
  await page.goto('/admin/operator/signals?market=crypto');
  const journal = page.getByRole('region', { name: 'Canonical signal publication', exact: true });
  const cryptoCard = journal.locator('article').filter({ hasText: 'BTCUSDT' });
  const missingId = journal.locator('article').filter({ hasText: 'ETHUSDT' });
  await expect(cryptoCard).toContainText('1 acknowledged message part');
  await cryptoCard.locator('summary').filter({ hasText: 'Message receipt IDs' }).click();
  await expect(cryptoCard).toContainText('Part 1 · 7711');
  await expect(missingId).toContainText('No acknowledged message parts returned');
  await expect(cryptoCard).toContainText('Reference entry 100');
  await expect(cryptoCard).not.toContainText('Target');
  await page.getByRole('navigation', { name: 'Signal markets' }).getByRole('button', { name: 'Forex & Gold VIP', exact: true }).click();
  await expect(journal).toContainText('XAUUSD');
  await expect(journal).not.toContainText('BTCUSDT');
  await journal.locator('summary').filter({ hasText: 'Message receipt IDs' }).click();
  await expect(journal).toContainText('Part 1 · 8802');
  await page.getByRole('button', { name: 'Strategies & watchlists', exact: true }).click();
  const controls = page.getByRole('region', { name: 'Signal Mode strategies', exact: true });
  await expect(controls.getByRole('heading', { name: 'Forex & Gold VIP strategies', exact: true })).toBeVisible();
  await expect(controls.locator('details').filter({ hasText: 'FX-1' })).toHaveCount(1);
  await expect(controls.locator('details').filter({ hasText: 'CR-1' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Legacy signal records', exact: true }).click();
  await expect.poll(() => markets.at(-1)).toBe('in.(forex,metal,metals,gold)');
  await page.getByRole('navigation', { name: 'Signal markets' }).getByRole('button', { name: 'Crypto VIP', exact: true }).click();
  await expect.poll(() => markets.at(-1)).toBe('in.(crypto)');
  expect(destinations).toEqual(['in.(vip_crypto)', 'in.(vip_forex_gold)']);
  expect(mutations).toEqual([]);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test('account strategy availability retries preserve a draft and saving stays scoped to the selected account', async ({ page }) => {
  let unavailable = true, choices = 0, saved: string[] = [];
  const writes: Record<string, unknown>[] = [];
  await adminFixture(page, async (route, url) => {
    if (url.pathname.endsWith('/execution_accounts_safe')) return route.fulfill({ json: [account(accountId, 'Family demo account', saved)] });
    if (url.pathname.endsWith('/phase-h-authority')) {
      const body = route.request().postDataJSON();
      if (body.action === 'admin_strategy_choices') {
        choices++;
        expect(body.execution_account_id).toBe(accountId);
        expect(body.customer_id).toBe(customerId);
        if (unavailable) return route.fulfill({ status: 503, json: { state: 'BLOCKED', reason: 'Fixture unavailable' } });
        return route.fulfill({ json: choiceResponse() });
      }
      if (body.action === 'admin_account_strategies') { writes.push(body); saved = body.strategies; return route.fulfill({ json: { state: 'SAVED' } }); }
      if (body.action === 'activate_growth_product_engines') throw new Error('Global source mutation must not be in the account form');
    }
    return ordinaryReply(route, url);
  });
  await page.goto(`/admin/customer-fleet?customer=${customerId}&account=${accountId}`);
  const panel = page.getByRole('region', { name: 'Account strategy selection', exact: true });
  await expect(panel).toContainText('Strategy availability unavailable');
  await expect(panel.getByRole('button', { name: 'Save selected strategies', exact: true })).toBeDisabled();
  await expect(panel.getByRole('button', { name: /Activate product strategy lineup/ })).toHaveCount(0);
  expect(choices).toBe(1);
  unavailable = false;
  await panel.getByRole('button', { name: 'Retry strategy availability', exact: true }).click();
  await expect(panel).toContainText('1 owner-approved configurations');
  await panel.getByRole('checkbox').first().check();
  await expect(panel.getByRole('button', { name: 'Save selected strategies', exact: true })).toBeEnabled();
  unavailable = true;
  await panel.getByRole('button', { name: 'Refresh strategy availability', exact: true }).click();
  await expect(panel).toContainText('Previous strategy availability · refresh required');
  await expect(panel.getByRole('checkbox').first()).toBeChecked();
  await expect(panel.getByRole('button', { name: 'Save selected strategies', exact: true })).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Apply default account tier preset', exact: true })).toBeDisabled();
  expect(writes).toEqual([]);
  unavailable = false;
  await panel.getByRole('button', { name: 'Retry strategy availability', exact: true }).click();
  await expect(panel.getByRole('checkbox').first()).toBeChecked();
  await panel.getByRole('button', { name: 'Save selected strategies', exact: true }).click();
  await expect.poll(() => writes).toEqual([{ action: 'admin_account_strategies', customer_id: customerId, execution_account_id: accountId, expected_strategies: [], strategies: [reviewedId], replace_private_trial: false }]);
});

test('a delayed choice response cannot replace the newly selected account authority', async ({ page }) => {
  let releaseFirst!: () => void;
  const firstDelayed = new Promise<void>(resolve => { releaseFirst = resolve; });
  await adminFixture(page, async (route, url) => {
    if (url.pathname.endsWith('/execution_accounts_safe')) return route.fulfill({ json: [account(), account(secondAccountId, 'Second account')] });
    if (url.pathname.endsWith('/phase-h-authority')) {
      const body = route.request().postDataJSON();
      if (body.action === 'admin_strategy_choices' && body.execution_account_id === accountId) {
        await firstDelayed;
        return route.fulfill({ json: { ...choiceResponse(), owner_approved_ids: ['late-first', reviewedId] } });
      }
    }
    return ordinaryReply(route, url);
  });
  await page.goto('/admin/customer-fleet');
  await page.getByRole('button', { name: 'Family demo account', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Account strategy selection', exact: true });
  await expect(panel).toContainText('Checking current strategy availability');
  await page.getByRole('button', { name: 'Second account', exact: true }).click();
  await expect(panel).toContainText('1 owner-approved configurations');
  const firstResponse = page.waitForResponse(response => response.url().endsWith('/phase-h-authority') && response.request().postDataJSON().action === 'admin_strategy_choices' && response.request().postDataJSON().execution_account_id === accountId);
  releaseFirst();
  await firstResponse;
  await expect(panel).toContainText(`Selection changes apply to account ${secondAccountId} only`);
  await expect(panel).toContainText('1 owner-approved configurations');
  await expect(panel).not.toContainText('2 owner-approved configurations');
});

test('global product source activation is explicit in Command Center and preserves its authenticated action', async ({ page }) => {
  const calls: Record<string, unknown>[] = [];
  await adminFixture(page, async (route, url) => {
    if (url.pathname.endsWith('/phase-h-authority')) {
      const body = route.request().postDataJSON();
      if (body.action === 'activate_growth_product_engines') { calls.push(body); return route.fulfill({ json: { state: 'INSTALLED', scanner_configurations: 13, vip_configurations: 8 } }); }
    }
    return ordinaryReply(route, url);
  });
  await page.goto('/admin/launch');
  await page.locator('summary').filter({ hasText: 'Setup and strategy activation' }).click();
  const panel = page.getByRole('region', { name: 'Shared strategy activation', exact: true });
  await expect(panel).toContainText('disables shared sources outside that lineup');
  const activate = panel.getByRole('button', { name: 'Activate product strategy lineup · global', exact: true });
  await expect(activate).toBeDisabled();
  await panel.getByLabel('I understand this changes shared sources across all accounts and signal products.').check();
  await activate.click();
  await expect(panel.getByRole('status')).toContainText('Account execution has not been started');
  expect(calls).toEqual([{ action: 'activate_growth_product_engines' }]);
});
