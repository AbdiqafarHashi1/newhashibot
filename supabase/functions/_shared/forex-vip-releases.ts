/** Only a reviewed Signal Mode subscriber qualification can add a strategy/instrument release here. */
export const FOREX_VIP_RELEASES: readonly { strategy: string; symbols: readonly string[] }[] = Object.freeze([]);

export function forexVipReleaseEligible(strategy: string, symbol: string) {
  return FOREX_VIP_RELEASES.some(r => r.strategy === strategy && r.symbols.includes(symbol));
}
