import type { PurchaseIntent } from './purchaseIntent';

const localOrigin = 'https://hashibot.invalid';
const unsafeCharacters = (value: string) => [...value].some(char => char === '\\' || char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);

/** A destination is navigation context only. It never establishes membership or access. */
export function safeReturnTo(value: string | null | undefined, fallback = '/dashboard'): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || unsafeCharacters(value)) return fallback;
  try {
    const path = decodeURIComponent(value.split(/[?#]/, 1)[0]);
    if (path.startsWith('//') || unsafeCharacters(path)) return fallback;
    const parsed = new URL(value, localOrigin);
    // URL normalization can expose another leading slash after removing dot
    // segments. Router matching also decodes paths and ignores case/trailing /.
    const normalizedPath = decodeURIComponent(parsed.pathname);
    if (normalizedPath.startsWith('//') || unsafeCharacters(normalizedPath)) return fallback;
    const route = normalizedPath.toLowerCase().replace(/\/+$/, '');
    if (['/login', '/register', '/signup', '/forgot-password', '/reset-password'].includes(route)) return fallback;
    return parsed.origin === localOrigin ? `${parsed.pathname}${parsed.search}${parsed.hash}` : fallback;
  } catch { return fallback; }
}

export function authPath(page: 'login' | 'register' | 'forgot-password', returnTo?: string | null): string {
  return returnTo ? `/${page}?returnTo=${encodeURIComponent(safeReturnTo(returnTo))}` : `/${page}`;
}

export function purchaseDestination(intent: PurchaseIntent): string {
  if (intent.product === 'FREE_SIGNALS') return '/app/onboarding?product=free';
  if (intent.product === 'FOUNDING_AUTO_EXECUTION' && !intent.executionAccountId) {
    const params = new URLSearchParams();
    if (intent.mode) params.set('mode', intent.mode);
    return '/app/execution-onboarding' + (params.size ? `?${params}` : '');
  }
  const params = new URLSearchParams({ product: intent.product === 'VIP_SIGNALS' ? 'vip' : 'execution' });
  if (intent.mode) params.set('mode', intent.mode);
  if (intent.executionAccountId) params.set('account', intent.executionAccountId);
  if (intent.termDays) params.set('term', String(intent.termDays));
  if (intent.provider) params.set('provider', intent.provider.toLowerCase());
  for (const [key, value] of Object.entries(intent.attribution ?? {})) {
    if (value && ['ref', 'campaign', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].includes(key)) params.set(key, value);
  }
  return `/pricing?${params}#checkout`;
}

export function purchaseIntentFromPath(value: string): PurchaseIntent | null {
  const safe = safeReturnTo(value, '');
  if (!safe) return null;
  const { pathname, searchParams: params } = new URL(safe, localOrigin);
  const product = params.get('product');
  if (pathname === '/free' || pathname === '/app/onboarding' && product === 'free') return { product: 'FREE_SIGNALS' };
  const execution = pathname === '/app/execution-onboarding' || pathname.startsWith('/execution') || product === 'execution';
  if (!execution && pathname !== '/vip' && product !== 'vip') return null;
  const intent: PurchaseIntent = { product: execution ? 'FOUNDING_AUTO_EXECUTION' : 'VIP_SIGNALS' };
  const mode = (params.get('mode') ?? pathname.split('/')[2] ?? '').toLowerCase();
  if (execution && (mode === 'crypto' || mode === 'mt5' || mode === 'prop')) intent.mode = mode;
  const account = params.get('account');
  if (execution && account && /^[a-z0-9_-]{1,160}$/i.test(account)) intent.executionAccountId = account;
  const term = Number(params.get('term'));
  if (term === 30 || !execution && term === 7) intent.termDays = term;
  const provider = params.get('provider')?.toUpperCase();
  if (provider === 'MPESA' || provider === 'PAYPAL' || provider === 'WHOP') intent.provider = provider;
  return intent;
}

export function purchaseSelectionLabel(intent: PurchaseIntent): string {
  const product = intent.product === 'FREE_SIGNALS' ? 'Free Signals' : intent.product === 'VIP_SIGNALS' ? 'VIP Signals'
    : intent.mode === 'mt5' ? 'MT5 Personal Execution' : intent.mode === 'prop' ? 'Prop Execution' : intent.mode === 'crypto' ? 'Crypto Execution' : 'Auto Execution';
  const provider = intent.provider === 'MPESA' ? 'M-Pesa' : intent.provider === 'PAYPAL' ? 'PayPal' : intent.provider === 'WHOP' ? 'Card / international' : null;
  return [product, intent.termDays ? `${intent.termDays} days` : null, provider].filter(Boolean).join(' · ');
}

/** Use the verified checkout's product, never a return URL, to select the next setup screen. */
export function onboardingAfterPayment(product: string): string {
  if (product === 'FOUNDING_AUTO_EXECUTION') return '/app/readiness';
  return product === 'VIP_SIGNALS' ? '/app/onboarding?product=vip' : '/app/billing';
}
