/** Subscriber copy describes a published plan and observed prices, never an account fill. */
export const SUBSCRIBER_RISK = 'Choose your own position size and maximum loss before entering. A signal update does not confirm a fill in your account.';
export const PRICE_OBSERVATION = 'Observed market prices; your entry, fills and costs may differ.';

export function subscriberTime(value: string | number): string {
  const at = new Date(value);
  if (!Number.isFinite(at.getTime())) throw Error('SUBSCRIBER_TIMESTAMP_INVALID');
  return new Intl.DateTimeFormat('en-KE', { timeZone: 'Africa/Nairobi', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(at) + ' EAT';
}

export function subscriberPriceBasis(value: unknown, fallback: string): string {
  const source = typeof value === 'string' && value.trim() ? value : fallback;
  return source.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 160);
}

/** A product price is allowed; account balances and claimed trading returns are not. */
export function containsAccountResult(text: string): boolean {
  return /\b(?:realized\s+(?:pnl|profit|return)|unrealized\s+(?:pnl|profit)|net\s+(?:pnl|profit|closed\s+r)|(?:paper|account|portfolio)\s+(?:balance|equity|profit|pnl)|(?:result|profit|pnl|p&l|balance|equity|win\s*rate))\s*[:=]?\s*(?:[+$£€-]|KES\s*)?\d/i.test(text)
    || /\bnet\s+[+-]?\d+(?:\.\d+)?\s*R\b/i.test(text);
}
