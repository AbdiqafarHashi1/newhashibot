/** Owner intent for NEW entries only. This is never a provider payout promise. */
export interface AccountHarvestObjective {
  mode: 'PERCENT_TARGET' | 'PROVIDER_MINIMUM';
  targetPct: 2 | 3 | 4 | 5;
}

export function validAccountHarvestObjective(value: unknown): value is AccountHarvestObjective {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return (v.mode === 'PERCENT_TARGET' || v.mode === 'PROVIDER_MINIMUM') &&
    typeof v.targetPct === 'number' && [2, 3, 4, 5].includes(v.targetPct);
}
