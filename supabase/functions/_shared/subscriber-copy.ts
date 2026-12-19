import { containsAccountResult } from './subscriber-delivery.ts';
/** Technical diagnostics belong in operations records, never subscriber content. */
export const subscriberDiagnosticsSafe=(text:string)=>Boolean(text.trim())&&!/(?:site not found|deployment not found|404\s*:\s*NOT_FOUND|FUNCTION_INVOCATION_FAILED|Traceback \(most recent call last\)|SyntaxError:|\b(?:ECONNREFUSED|ENOTFOUND|SUPABASE_SERVICE_ROLE_KEY)\b|HTTP[_ ](?:4\d\d|5\d\d)|<!doctype html|<html[\s>])/i.test(text);
export const subscriberCopySafe=(text:string)=>subscriberDiagnosticsSafe(text)&&!containsAccountResult(text);

/** Rendered subscriber messages use Telegram HTML; payloads and audit records stay unchanged. */
export function escapeSubscriberHtml(value: unknown): string {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function subscriberDisplayTime(value: string | number | Date, includeDate = false, includeSeconds = false): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw Error('SUBSCRIBER_TIMESTAMP_INVALID');
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi', hour: '2-digit', minute: '2-digit', hour12: false,
    ...(includeSeconds ? {second:'2-digit'} as const : {}),
    ...(includeDate ? { day: 'numeric', month: 'short' } as const : {}),
  }).format(date) + ' EAT';
}

/** Telegram display only. Keep thinly priced instruments readable and retain
 * enough precision to distinguish neighbouring levels on the same plan. */
export function subscriberPrice(value: number, symbol = '', distinctFrom: readonly number[] = []): string {
  if (!Number.isFinite(value)) throw Error('SUBSCRIBER_PRICE_INVALID');
  const abs = Math.abs(value);
  const fiat = /^[A-Z]{6}$/.test(symbol) && !symbol.startsWith('XAU') && !symbol.endsWith('USDT');
  const digits = fiat ? (symbol.endsWith('JPY') ? 3 : 5)
    : abs >= 100 ? 2 : abs >= 10 ? 3 : abs >= 0.1 ? 4 : abs > 0 ? 3 - Math.floor(Math.log10(abs)) : 0;
  if (digits > 12) return Number(value.toPrecision(4)).toString();
  for (let n = digits; n <= 12; n++) {
    const fmt = new Intl.NumberFormat('en-US', {maximumFractionDigits: n});
    const display = fmt.format(value);
    if (!distinctFrom.some(other => other !== value && fmt.format(other) === display)) return display;
  }
  return value.toString();
}

export function subscriberSymbol(value: string): string {
  const symbol = value.toUpperCase().trim();
  if (symbol.includes('/')) return symbol;
  const crypto = symbol.match(/^([A-Z0-9]+)(USDT|USDC)$/);
  if (crypto) return `${crypto[1]}/${crypto[2]}`;
  return /^[A-Z]{3}(?:USD|EUR|JPY|GBP|CHF|CAD|AUD|NZD|SGD|HKD|NOK|SEK|ZAR|TRY|MXN|PLN|CNH|CNY|DKK|HUF|BTC|ETH)$/.test(symbol) ? `${symbol.slice(0, 3)}/${symbol.slice(3)}` : symbol;
}

/** Concise display copy only. Never shorten or rewrite numeric plan terms with this helper. */
export function compactSubscriberText(value: unknown, maxWords = 28, maxChars = 240): string {
  const clean = String(value ?? '')
    .replace(/(?:sk_live|service_role|apikey|api_key|token|secret|password|bearer)[=:]\S+/gi, '[redacted]')
    .replace(/\[([^\]]+)\]\(https?:\/\/[^\s)]+\)/gi, '$1')
    .replace(/<[^>]*>/g, ' ')
    .replace(/https?:\/\/[^\s<>]+/gi, '')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '')
    .replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\b/g, (stamp) => {
      try { return subscriberDisplayTime(stamp, true); } catch { return ''; }
    })
    .replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const words = clean.split(' ');
  let short = words.slice(0, maxWords).join(' ');
  if (short.length > maxChars) {
    const cut = short.slice(0, Math.max(0, maxChars - 1));
    short = cut.includes(' ') ? cut.slice(0, cut.lastIndexOf(' ')) : cut;
  }
  return short.length < clean.length ? short.replace(/[,:;.!?]+$/, '') + '…' : short;
}

/** Keep the actual venue/product/bid/practice wording; never infer a different source. */
export function subscriberSourceLabel(value: unknown, fallback = ''): string {
  return compactSubscriberText(value, 20, 150) || compactSubscriberText(fallback, 20, 150);
}

/** Link only an existing public HTTPS source. Internal/API endpoints and credential URLs stay in evidence. */
export function subscriberSourceLink(values: readonly unknown[], label = 'Source'): string {
  for (const value of values) {
    for (const match of String(value ?? '').matchAll(/https:\/\/[^\s<>"'\])]+/gi)) {
      const candidate = match[0].replace(/[.,;!?]+$/, '');
      try {
        const url = new URL(candidate);
        if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.') ||
          /^(?:localhost|(?:\d{1,3}\.){3}\d{1,3}$)/i.test(url.hostname) ||
          /(?:^|[.-])[a-z]*api\d*(?:[.-]|$)/i.test(url.hostname) ||
          /(?:\.internal|\.local)$/i.test(url.hostname) ||
          /^\/(?:[a-z]*api|rest|rpc|functions|v\d+)(?:\/|$)/i.test(url.pathname) ||
          [...url.searchParams.keys()].some((key) => /token|secret|password|key|signature|credential|auth/i.test(key))) continue;
        return `<a href="${escapeSubscriberHtml(url.href)}">${escapeSubscriberHtml(label)}</a>`;
      } catch { /* Malformed evidence is never turned into a subscriber link. */ }
    }
  }
  return '';
}
