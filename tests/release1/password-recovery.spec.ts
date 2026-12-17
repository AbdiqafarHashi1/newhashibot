import { test, expect, type Page } from '@playwright/test';
import { EXPECTED_SUPABASE_PROJECT_REF } from '../../src/lib/supabaseEnv';

const user = { id: '99999999-9999-4999-8999-999999999999', aud: 'authenticated', role: 'authenticated',
  email: 'recovery@example.test', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z', email_confirmed_at: '2026-01-01T00:00:00Z' };
// Auth may leave a bare trailing # after consuming the token. No actual query
// or fragment content is permitted, and the destination must remain exact.
const isCleanRecoveryUrl = (url: URL) => url.origin === 'http://127.0.0.1:4173' &&
  url.pathname === '/reset-password' && url.search === '' && url.hash === '';
function session() {
  const expires_at = Math.floor(Date.now() / 1000) + 3600;
  const payload = Buffer.from(JSON.stringify({ sub: user.id, role: 'authenticated', exp: expires_at })).toString('base64url');
  return { access_token: `e30.${payload}.fixture`, refresh_token: 'recovery-fixture', token_type: 'bearer', expires_in: 3600, expires_at, user };
}
function recoveryLink() {
  const value = session();
  return '/reset-password#' + new URLSearchParams({ access_token: value.access_token, refresh_token: value.refresh_token,
    token_type: value.token_type, expires_in: String(value.expires_in), expires_at: String(value.expires_at), type: 'recovery' });
}
async function mockAuth(page: Page, options: { requestError?: boolean; updateError?: boolean; rejectVerification?: boolean } = {}) {
  const state = { recoveries: [] as { email: string; redirect: string | null }[], updates: [] as Record<string, unknown>[],
    userReads: 0, logouts: 0, updateError: options.updateError ?? false };
  await page.route('**/*.supabase.co/**', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.pathname.endsWith('/auth/v1/recover')) {
      state.recoveries.push({ email: request.postDataJSON().email, redirect: url.searchParams.get('redirect_to') });
      return route.fulfill(options.requestError ? { status: 429, json: { code: 'over_request_rate_limit', msg: 'private provider detail' } } : { json: {} });
    }
    if (url.pathname.endsWith('/auth/v1/user') && request.method() === 'PUT') {
      state.updates.push(request.postDataJSON());
      return route.fulfill(state.updateError ? { status: 422, json: { code: 'weak_password', msg: 'private provider detail' } } : { json: user });
    }
    if (url.pathname.endsWith('/auth/v1/user')) {
      state.userReads++;
      return route.fulfill(options.rejectVerification && state.userReads > 1
        ? { status: 401, json: { code: 'bad_jwt', msg: 'private provider detail' } } : { json: user });
    }
    if (url.pathname.endsWith('/auth/v1/logout')) { state.logouts++; return route.fulfill({ status: 204 }); }
    if (url.pathname.endsWith('/hashibot_profiles')) return route.fulfill({ json: { id: user.id, email: user.email, role: 'user', full_name: 'Recovery customer' } });
    return route.fulfill({ json: [] });
  });
  return state;
}

test('password recovery requests use one same-origin redirect and do not reveal account existence', async ({ page }) => {
  const requests = await mockAuth(page);
  await page.goto('/login');
  await page.getByRole('link', { name: 'Forgot your password?' }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  for (const email of ['recovery@example.test', 'unknown@example.test']) {
    await page.goto('/forgot-password?redirectTo=https://untrusted.example/reset');
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByRole('button', { name: 'Send recovery link' }).click();
    await expect(page.getByRole('status')).toContainText('If an account exists for this email address, you will receive a password recovery link.');
    await expect(page.getByRole('status')).not.toContainText(email);
  }
  expect(requests.recoveries).toEqual(['recovery@example.test', 'unknown@example.test'].map(email => ({ email, redirect: 'http://127.0.0.1:4173/reset-password' })));
  expect(requests.updates).toEqual([]);
});

test('an unavailable recovery request does not claim an email was sent', async ({ page }) => {
  const requests = await mockAuth(page, { requestError: true });
  await page.goto('/forgot-password');
  await page.getByLabel('Email', { exact: true }).fill(user.email);
  await page.getByRole('button', { name: 'Send recovery link' }).click();
  await expect(page.getByRole('alert')).toHaveText('Password recovery is unavailable right now. Please try again shortly.');
  await expect(page.getByRole('heading', { name: 'Check your email' })).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('private provider detail');
  expect(requests.updates).toEqual([]);
});

test('missing or expired recovery links cannot update a password', async ({ page }) => {
  const requests = await mockAuth(page);
  for (const path of ['/reset-password', '/reset-password#error=access_denied&error_code=otp_expired&error_description=Expired']) {
    await page.goto(path);
    await expect(page.getByRole('alert')).toContainText('This recovery link is missing, invalid or expired.');
    await expect(page.getByRole('button', { name: 'Update password' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Request a new recovery link' })).toBeVisible();
    await expect(page).toHaveURL(isCleanRecoveryUrl);
  }
  expect(requests.updates).toEqual([]);
});

test('an ordinary cached login and a recovery URL flag do not grant recovery access', async ({ page }) => {
  const requests = await mockAuth(page);
  await page.addInitScript(({ ref, value }) => localStorage.setItem(`sb-${ref}-auth-token`, JSON.stringify(value)), { ref: EXPECTED_SUPABASE_PROJECT_REF, value: session() });
  await page.goto('/reset-password#type=recovery');
  await expect(page.getByRole('alert')).toContainText('This recovery link is missing, invalid or expired.');
  await expect(page.getByRole('button', { name: 'Update password' })).toHaveCount(0);
  expect(requests.updates).toEqual([]);
});

test('a verified recovery session handles password errors and confirms only a successful update', async ({ page }) => {
  const requests = await mockAuth(page, { updateError: true });
  await page.goto(recoveryLink());
  await expect(page.getByRole('button', { name: 'Update password' })).toBeVisible();
  await expect(page).toHaveURL(isCleanRecoveryUrl);
  await page.getByLabel('New password', { exact: true }).fill('Recovery-example-2');
  await page.getByLabel('Confirm new password', { exact: true }).fill('Different-example-2');
  await page.getByRole('button', { name: 'Update password' }).click();
  await expect(page.getByRole('alert')).toHaveText('Your passwords do not match.');
  expect(requests.updates).toEqual([]);
  await page.getByLabel('Confirm new password', { exact: true }).fill('Recovery-example-2');
  await page.getByRole('button', { name: 'Update password' }).click();
  await expect(page.getByRole('alert')).toContainText('Your password could not be updated.');
  await expect(page.getByRole('heading', { name: 'Password updated', exact: true })).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('private provider detail');
  requests.updateError = false;
  await page.getByRole('button', { name: 'Update password' }).click();
  await expect(page.getByRole('heading', { name: 'Password updated', exact: true })).toBeVisible();
  // The SDK adds null PKCE fields. Keep exact attributes so role, email and
  // user/app metadata mutations cannot be hidden by a partial-match assertion.
  expect(requests.updates).toHaveLength(2);
  for (const body of requests.updates) {
    const { code_challenge, code_challenge_method, ...attributes } = body;
    expect([code_challenge, code_challenge_method]).toEqual([null, null]);
    expect(attributes).toEqual({ password: 'Recovery-example-2' });
  }
  expect(requests.userReads).toBeGreaterThanOrEqual(3);
  expect(requests.logouts).toBe(1);
  await expect(page.getByRole('button', { name: 'Update password' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Back to sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
});

test('server rejection of a recovered identity prevents the password update', async ({ page }) => {
  const requests = await mockAuth(page, { rejectVerification: true });
  await page.goto(recoveryLink());
  await expect(page.getByRole('button', { name: 'Update password' })).toBeVisible();
  await page.getByLabel('New password', { exact: true }).fill('Recovery-example-2');
  await page.getByLabel('Confirm new password', { exact: true }).fill('Recovery-example-2');
  await page.getByRole('button', { name: 'Update password' }).click();
  await expect(page.getByRole('alert')).toContainText('This recovery link is missing, invalid or expired.');
  expect(requests.updates).toEqual([]);
});

test('a selected purchase survives recovery-token cleanup and the return to sign in', async ({ page }) => {
  const requests = await mockAuth(page);
  const destination = '/pricing?product=vip&term=7&provider=mpesa#checkout';
  await page.goto(recoveryLink().replace('/reset-password#', '/reset-password?returnTo=' + encodeURIComponent(destination) + '#'));
  await expect(page.getByRole('button', { name: 'Update password' })).toBeVisible();
  await expect(page).toHaveURL(isCleanRecoveryUrl);
  await page.getByLabel('New password', { exact: true }).fill('Recovery-selection-example-3');
  await page.getByLabel('Confirm new password', { exact: true }).fill('Recovery-selection-example-3');
  await page.getByRole('button', { name: 'Update password' }).click();
  await expect(page.getByRole('heading', { name: 'Password updated' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to sign in' }).click();
  expect(new URL(page.url()).searchParams.get('returnTo')).toBe(destination);
  await expect(page.getByRole('complementary', { name: 'Your selected plan' })).toContainText('VIP Signals · 7 days · M-Pesa');
  expect(requests.updates).toHaveLength(1);
});
