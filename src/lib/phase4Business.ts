/** Read-only business projections. Account permissions remain server-authoritative. */
export const businessProductCodes = [
  'FREE_SIGNALS', 'VIP_SIGNALS', 'AUTO_EXECUTION', 'FOUNDING_AUTO_EXECUTION', 'FOUNDING_PROP_EXECUTION',
] as const;

const executionProducts = new Set<string>(['AUTO_EXECUTION', 'FOUNDING_AUTO_EXECUTION', 'FOUNDING_PROP_EXECUTION']);
export type BusinessEntitlement = {
  customer_id: string;
  product_code: string;
  state: string;
  source: string;
  valid_from: string | null;
  valid_until: string | null;
  revoked_at: string | null;
};
export type BusinessAccessKind = 'BOTH' | 'SIGNALS' | 'EXECUTION' | 'FREE' | 'NONE';
export const businessAccessLabels: Record<BusinessAccessKind, string> = {
  BOTH: 'VIP + execution grants', SIGNALS: 'VIP signal grant', EXECUTION: 'Execution grant', FREE: 'Free signal grant', NONE: 'No current grant',
};

/** Recorded validity only; payment/manual evidence and account permission are checked by the server. */
export function businessEntitlementCurrent(row: BusinessEntitlement, now = Date.now()): boolean {
  if (row.revoked_at || !['ACTIVE', 'TRIAL', 'GRACE'].includes(row.state)) return false;
  if (row.product_code === 'VIP_SIGNALS' && row.state === 'TRIAL') return false;
  if (!row.valid_from && row.product_code !== 'FREE_SIGNALS') return false;
  if (row.valid_from && (!Number.isFinite(Date.parse(row.valid_from)) || Date.parse(row.valid_from) > now)) return false;
  if (row.valid_until === null) return row.product_code === 'FREE_SIGNALS';
  return Number.isFinite(Date.parse(row.valid_until)) && Date.parse(row.valid_until) > now;
}

export function customerBusinessAccess(customerId: string, entitlements: BusinessEntitlement[], now = Date.now()) {
  const current = entitlements.filter(row => row.customer_id === customerId && businessEntitlementCurrent(row, now));
  const signals = current.some(row => row.product_code === 'VIP_SIGNALS');
  const execution = current.some(row => executionProducts.has(row.product_code));
  const free = current.some(row => row.product_code === 'FREE_SIGNALS');
  const kind: BusinessAccessKind = signals && execution ? 'BOTH' : signals ? 'SIGNALS' : execution ? 'EXECUTION' : free ? 'FREE' : 'NONE';
  return {signals, execution, free, kind};
}

export function customerWorkspaceUrl(path: string, customerId: string, accountId?: string): string {
  const query = new URLSearchParams({customer: customerId});
  if (accountId) query.set('account', accountId);
  return `${path}?${query.toString()}`;
}

export type BusinessPayment = {
  id: string;
  customer_id: string;
  provider: string;
  amount_minor: number | string;
  currency: string;
  state: string;
  requested_at: string;
  confirmed_at: string | null;
};

/** Never combine currencies or treat pending/returned payments as collected cash. */
export function confirmedPaymentTotals(payments: BusinessPayment[]): {currency: string; amountMinor: number}[] {
  const totals = new Map<string, number>();
  for (const row of payments) {
    const amount = Number(row.amount_minor);
    if (row.state !== 'SUCCEEDED' || !row.confirmed_at || !Number.isFinite(Date.parse(row.confirmed_at)) || !/^[A-Z]{3}$/.test(row.currency) || !Number.isSafeInteger(amount) || amount < 0) continue;
    const total = (totals.get(row.currency) ?? 0) + amount;
    if (!Number.isSafeInteger(total)) continue;
    totals.set(row.currency, total);
  }
  return [...totals].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amountMinor]) => ({currency, amountMinor}));
}

export function businessMoney(amountMinor: number | string, currency: string): string {
  const amount = Number(amountMinor);
  if (!Number.isSafeInteger(amount) || !/^[A-Z]{3}$/.test(currency)) return 'Amount unavailable';
  try {
    const formatter = new Intl.NumberFormat('en-KE', {style: 'currency', currency});
    const decimals = formatter.resolvedOptions().maximumFractionDigits ?? 2;
    return formatter.format(amount / 10 ** decimals);
  } catch {
    return 'Amount unavailable';
  }
}

export function businessDate(value: string | null): string {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Not recorded';
  return new Date(value).toLocaleString('en-KE', {timeZone: 'Africa/Nairobi', dateStyle: 'medium', timeStyle: 'short'});
}
