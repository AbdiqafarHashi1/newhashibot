import { getAiConsumerProfile, type AiConsumerProfile, type AiConsumerCatalog } from './ai-consumer-profiles.ts';
import { signalCatalog, type SignalTrack } from './vip-engine/release-catalog.ts';
import { WIDTH, type Channel, type Timeframe } from './vip-engine/types.ts';

export const SIGNAL_CONSUMER_PROFILE_SCHEMA = 'signal-consumer-profile/v1' as const;
export interface SignalConsumerProfileReceipt {
  schema: typeof SIGNAL_CONSUMER_PROFILE_SCHEMA;
  revision: number;
  profileId: 'SIGNAL_CRYPTO' | 'SIGNAL_FOREX';
  track: SignalTrack | null;
  timeframe: Timeframe;
  maximumHoldingSeconds: number | null;
  management: string;
}
export interface SignalProfileTerms {
  strategyId: string;
  frame: Timeframe;
  management: string;
  maximumHoldingSeconds: number | null;
}
const profileId = (channel: Channel) => channel === 'vip_crypto' ? 'SIGNAL_CRYPTO' : 'SIGNAL_FOREX';
export function signalConsumerProfile(channel: Channel, catalog: AiConsumerCatalog): AiConsumerProfile {
  return getAiConsumerProfile(profileId(channel),catalog)!;
}

/** Only the strategy's frozen numeric deadline supplies the holding bound. A
 * display label, candle interval or probable early exit never creates a bound. */
export function signalProfileReceipt(channel: Channel, terms: SignalProfileTerms, catalog: AiConsumerCatalog | null | undefined): SignalConsumerProfileReceipt | null {
  if(!catalog)return null;
  return {schema: SIGNAL_CONSUMER_PROFILE_SCHEMA, revision: catalog.revision,
    profileId: profileId(channel), track: signalCatalog[terms.strategyId]?.track ?? null,
    timeframe: terms.frame, maximumHoldingSeconds: terms.maximumHoldingSeconds, management: terms.management};
}

export function signalProfileReasons(candidate: {
  channel: Channel;
  context?: {strategyId: string; frame: Timeframe; management: string; consumerProfile?: SignalConsumerProfileReceipt | null};
}, catalog: AiConsumerCatalog | null | undefined): string[] {
  if(!catalog)return ['SIGNAL_STANDARD_PROFILE_CATALOG_UNAVAILABLE'];
  const context = candidate.context, receipt = context?.consumerProfile;
  if (!context || !receipt) return ['SIGNAL_STANDARD_PROFILE_REQUIRED'];
  const keys = ['schema','revision','profileId','track','timeframe','maximumHoldingSeconds','management'];
  if (Object.keys(receipt).length !== keys.length || keys.some(key => !Object.hasOwn(receipt,key)) ||
      receipt.schema !== SIGNAL_CONSUMER_PROFILE_SCHEMA || receipt.revision !== catalog.revision ||
      !['vip_crypto','vip_forex_gold'].includes(candidate.channel) || receipt.profileId !== profileId(candidate.channel)) {
    return ['SIGNAL_STANDARD_PROFILE_BINDING_INVALID'];
  }
  const profile = signalConsumerProfile(candidate.channel,catalog), spec = signalCatalog[context.strategyId], reasons: string[] = [];
  if (!spec || receipt.track !== spec.track || !profile.allowedTracks.includes(receipt.track as 'SCALP'|'INTRADAY'))
    reasons.push('SIGNAL_STANDARD_PROFILE_TRACK_UNSUPPORTED');
  // Legacy/native frame and management contracts are retained, including bounded
  // M30 setups and native M5 intraday. Original-AI frames use their own validator.
  if (!Object.hasOwn(WIDTH,context.frame) || receipt.timeframe !== context.frame || spec?.frame !== context.frame)
    reasons.push('SIGNAL_STANDARD_PROFILE_FRAME_MISMATCH');
  if (!context.management || receipt.management !== context.management)
    reasons.push('SIGNAL_STANDARD_PROFILE_MANAGEMENT_MISMATCH');
  const hold = receipt.maximumHoldingSeconds;
  if (typeof hold !== 'number' || !Number.isSafeInteger(hold) || hold <= 0)
    reasons.push('SIGNAL_STANDARD_PROFILE_HOLD_UNBOUNDED');
  else if ((receipt.track === 'SCALP' || receipt.track === 'INTRADAY') &&
      (profile.maximumHoldingSeconds[receipt.track] === null || hold > profile.maximumHoldingSeconds[receipt.track]!))
    reasons.push('SIGNAL_STANDARD_PROFILE_HOLD_TOO_LONG');
  return reasons;
}

/** Used only for new conditional publications; existing lifecycle management
 * continues under the original stored contract. */
export function signalProfileTermsFit(channel: Channel, terms: SignalProfileTerms, catalog: AiConsumerCatalog | null | undefined): boolean {
  return signalProfileReasons({channel,context:{...terms,consumerProfile:signalProfileReceipt(channel,terms,catalog)}},catalog).length === 0;
}
