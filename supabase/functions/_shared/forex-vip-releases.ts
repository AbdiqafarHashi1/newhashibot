import { nativeSpec,NATIVE_VERSION } from './vip-engine/native-catalog.ts';
import { customerSignalSymbols, SIGNAL_VERSION } from './vip-engine/release-catalog.ts';

/** The version is mandatory for customer publication. Legacy signals have no versioned release. */
export const FOREX_VIP_RELEASES = Object.entries(customerSignalSymbols)
  .filter(([id]) => id.startsWith('FX-')).map(([strategy,symbols]) => ({strategy,symbols,version:SIGNAL_VERSION}));

export function forexVipReleaseEligible(strategy: string, symbol: string, version?: string) {
  const spec=nativeSpec(strategy);
  // Native version/symbol allowlist is only a capability check. The canonical outbox also requires persisted owner release authorization.
  return Boolean(version===NATIVE_VERSION && spec?.venue==='FX_BID' && spec.symbols.includes(symbol)) ||
    FOREX_VIP_RELEASES.some(r => r.strategy === strategy && r.version === version && r.symbols.includes(symbol));
}
