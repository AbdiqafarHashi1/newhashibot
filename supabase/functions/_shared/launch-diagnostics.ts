import { verifyAdminIdentity, type AdminIdentityStore } from './verified-admin.ts';

/** Read-only launch inspection accepts a verified administrator or the exact server service credential. */
export async function authorizeLaunchInspection(token: string, serviceKey: string, store: AdminIdentityStore) {
  if (serviceKey && token === serviceKey) return { ok: true, method: 'service_role' } as const;
  if (!token) return { ok: false, status: 401, error: 'AUTHENTICATION_REQUIRED' } as const;
  return verifyAdminIdentity(token, store);
}

/** Presence is configuration evidence, never a claim that credentials or external services work. */
export function launchRuntimePresence(get: (key: string) => string | undefined) {
  const has = (key: string) => Boolean(get(key)?.trim());
  const provider = (get('SIGNAL_FOREX_PROVIDER') ?? 'mt5').trim().toLowerCase();
  return {
    ai: { apiKeyPresent: has('OPENAI_API_KEY'), creditsVerified: false },
    telegram: { botTokenPresent: has('TELEGRAM_BOT_TOKEN'), webhookSecretPresent: has('TELEGRAM_WEBHOOK_SECRET'), workerSecretPresent: has('TELEGRAM_WORKER_SECRET') },
    forexFeed: {
      provider: ['mt5', 'oanda'].includes(provider) ? provider : 'unsupported',
      feedIdentityPresent: has(provider === 'oanda' ? 'OANDA_SIGNAL_FEED_ID' : 'MT5_MARKET_DATA_FEED_ID'),
      oandaTokenPresent: has('OANDA_SIGNAL_TOKEN'), oandaAccountPresent: has('OANDA_SIGNAL_ACCOUNT_ID'),
      freshnessVerified: false,
    },
    workers: {
      scannerSecretPresent: has('SCANNER_CRON_SECRET'), cronTokenPresent: has('HASHIBOT_CRON_TOKEN'),
      internalSecretPresent: has('HASHIBOT_INTERNAL_SECRET'), agentSecretPresent: has('PHASE_O_WORKER_SECRET'),
    },
  };
}
