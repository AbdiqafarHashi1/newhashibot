import { customerSignalSymbols, SIGNAL_VERSION } from './vip-engine/release-catalog.ts';

/** The version is mandatory for customer publication. Legacy signals have no versioned release. */
export const FOREX_VIP_RELEASES = Object.entries(customerSignalSymbols)
  .filter(([id]) => id.startsWith('FX-')).map(([strategy,symbols]) => ({strategy,symbols,version:SIGNAL_VERSION}));

export function forexVipReleaseEligible(strategy: string, symbol: string, version?: string) {
  return FOREX_VIP_RELEASES.some(r => r.strategy === strategy && r.version === version && r.symbols.includes(symbol));
}
