import type { executionStrategyChoices } from '../../supabase/functions/_shared/execution-strategy-selection';

type StrategyChoices = ReturnType<typeof executionStrategyChoices>;
export type AccountStrategyAuthority = {
  choices: StrategyChoices;
  releasedIds: string[];
  ownerApprovedIds: string[];
  trialChoices: StrategyChoices;
  trialAvailable: boolean;
};
export type AccountStrategyObservation = { authority: AccountStrategyAuthority; checkedAt: number };
export const ACCOUNT_STRATEGY_AUTHORITY_MAX_AGE_MS = 5 * 60_000;

const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');
const choices = (value: unknown): value is StrategyChoices => Array.isArray(value) && value.every(item => record(item) &&
  typeof item.id === 'string' && item.id.length > 0 && typeof item.label === 'string' &&
  ['CRYPTO', 'FOREX'].includes(String(item.market)) && typeof item.demoOnly === 'boolean') &&
  new Set(value.map(item => item.id)).size === value.length;

export function accountStrategyAuthorityKey(account: { id: string; customer_id: string; provider: string; environment: string; account_mode?: string }, actorId: string | null): string {
  return JSON.stringify([actorId, account.customer_id, account.id, account.provider.toUpperCase(), account.environment, account.account_mode ?? null]);
}

/** Only an authenticated server response establishes current account availability. */
export function parseAccountStrategyAuthority(value: unknown): AccountStrategyAuthority {
  if (!record(value) || value.state !== 'LOADED' || !choices(value.data) || !strings(value.released_ids) ||
    !strings(value.owner_approved_ids) || value.owner_trial_choices !== undefined && !choices(value.owner_trial_choices) ||
    value.owner_trial_available !== undefined && typeof value.owner_trial_available !== 'boolean' ||
    value.owner_trial_available === true && !choices(value.owner_trial_choices)) {
    throw new Error('Strategy availability is unavailable or does not match this release. Check backend deployment and retry.');
  }
  return { choices: value.data, releasedIds: value.released_ids, ownerApprovedIds: value.owner_approved_ids,
    trialChoices: (value.owner_trial_choices as StrategyChoices | undefined) ?? [], trialAvailable: value.owner_trial_available === true };
}

export function accountStrategyAuthorityState(observation: AccountStrategyObservation | null, loading: boolean, error: string | null, now = Date.now()): 'LOADING' | 'UNAVAILABLE' | 'STALE' | 'CURRENT' {
  if (loading) return 'LOADING';
  if (!observation) return 'UNAVAILABLE';
  const age = now - observation.checkedAt;
  return error || !Number.isFinite(age) || age > ACCOUNT_STRATEGY_AUTHORITY_MAX_AGE_MS || age < 0 ? 'STALE' : 'CURRENT';
}

/** Bound unavailable requests even if a transport fails to settle after abort. */
export async function requestAccountStrategyAuthority(request: (signal: AbortSignal) => Promise<unknown>, timeoutMs = 12_000): Promise<AccountStrategyObservation> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(new Error('Strategy availability timed out. Check the backend connection and retry.')); }, timeoutMs);
  });
  try {
    const value = await Promise.race([request(controller.signal), timeout]);
    return { authority: parseAccountStrategyAuthority(value), checkedAt: Date.now() };
  } finally { clearTimeout(timer); }
}
