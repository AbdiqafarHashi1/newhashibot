import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authorizeLaunchInspection, launchRuntimePresence } from '../../supabase/functions/_shared/launch-diagnostics.ts';

test('read-only launch inspection accepts the exact server key without impersonating an administrator', async () => {
  const store = { userForToken: async () => { throw Error('must not mint or resolve a user'); }, roleForUser: async () => null };
  assert.deepEqual(await authorizeLaunchInspection('server-secret', 'server-secret', store), { ok: true, method: 'service_role' });
  assert.equal((await authorizeLaunchInspection('', '', store)).ok, false);
});

test('forged service-role claims and an authenticated customer cannot inspect launch configuration', async () => {
  const store = { userForToken: async (t: string) => t === 'customer-token' ? { id: 'customer' } : null, roleForUser: async () => 'user' };
  assert.equal((await authorizeLaunchInspection('eyJ.fake.service_role', 'server-secret', store)).ok, false);
  const denied = await authorizeLaunchInspection('customer-token', 'server-secret', store);
  assert.equal(denied.ok, false); if (!denied.ok) assert.equal(denied.status, 403);
});

test('administrator identity and database role must both be verified', async () => {
  const seen: string[] = [];
  const store = { userForToken: async (token: string) => { seen.push(token); return { id: 'owner' }; }, roleForUser: async (id: string) => { seen.push(id); return 'admin'; } };
  assert.equal((await authorizeLaunchInspection('admin-token', 'server-secret', store)).ok, true);
  assert.deepEqual(seen, ['admin-token', 'owner']);
});

test('runtime presence never returns a secret or mistakes presence for service verification', () => {
  const env: Record<string, string> = { OPENAI_API_KEY: 'sensitive-ai-value', TELEGRAM_BOT_TOKEN: 'sensitive-bot-value', SIGNAL_FOREX_PROVIDER: 'oanda', OANDA_SIGNAL_TOKEN: 'sensitive-feed-value', OANDA_SIGNAL_ACCOUNT_ID: 'sensitive-account-value', OANDA_SIGNAL_FEED_ID: 'owner-reference' };
  const result = launchRuntimePresence(key => env[key]);
  assert.equal(result.ai.apiKeyPresent, true); assert.equal(result.ai.creditsVerified, false);
  assert.equal(result.forexFeed.provider, 'oanda'); assert.equal(result.forexFeed.feedIdentityPresent, true);
  assert.equal(result.forexFeed.freshnessVerified, false); assert.equal(result.workers.cronTokenPresent, false);
  assert(!JSON.stringify(result).includes('sensitive-'));
  const missing = launchRuntimePresence(() => undefined);
  assert.equal(missing.ai.apiKeyPresent, false); assert.equal(missing.telegram.botTokenPresent, false);
});
