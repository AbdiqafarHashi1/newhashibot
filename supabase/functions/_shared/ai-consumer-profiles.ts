/**
 * One standard trading brief per product mode, shared by every customer.
 * These are engineering compatibility limits, not measured return forecasts.
 * Account money, sizing, permissions and provider rules remain account-owned.
 */
/** Initial catalog seed only. Production consumers must load the saved catalog. */
export const AI_CONSUMER_PROFILE_REVISION = 1 as const;
export const AI_CONSUMER_PROFILE_BINDING_SCHEMA = 'ai-consumer-profile-binding/v1' as const;
export const AI_CONSUMER_PROFILE_IDS = [
  'EVALUATION_CRYPTO', 'EVALUATION_FOREX', 'FUNDED_CRYPTO', 'FUNDED_FOREX',
  'INSTANT_CRYPTO', 'INSTANT_FOREX', 'PERSONAL_CRYPTO', 'PERSONAL_FOREX',
  'SIGNAL_CRYPTO', 'SIGNAL_FOREX',
] as const;
export type AiConsumerProfileId = typeof AI_CONSUMER_PROFILE_IDS[number];
export type AiConsumerProfileMode = 'SIGNAL' | 'PERSONAL' | 'EVALUATION' | 'FUNDED' | 'INSTANT';
export type AiConsumerProfileMarket = 'crypto' | 'forex';
export type AiConsumerProfileTrack = 'SCALP' | 'INTRADAY';
export type AiConsumerManagement = 'FULL_TARGET' | 'TP1_THEN_RUNNER';
export const AI_PROFILE_FRAME_MS = Object.freeze({'5m': 300_000, '15m': 900_000, '1h': 3_600_000});
export type AiProfileFrame = keyof typeof AI_PROFILE_FRAME_MS;

export interface AiConsumerProfile {
  readonly id: AiConsumerProfileId;
  readonly revision: number;
  readonly market: AiConsumerProfileMarket;
  readonly mode: AiConsumerProfileMode;
  readonly label: string;
  readonly purpose: string;
  readonly allowedTracks: readonly AiConsumerProfileTrack[];
  readonly maximumHoldingSeconds: Readonly<{SCALP: number | null; INTRADAY: number | null}>;
  readonly preferredManagement: AiConsumerManagement;
}

/** The single saved revision applies to every mode and market together. */
export interface AiConsumerCatalog {
  readonly revision: number;
  readonly profiles: readonly AiConsumerProfile[];
}

export const AI_CONSUMER_HOLDING_BOUNDS = Object.freeze({
  SCALP: Object.freeze({minimum: 300, maximum: 14_400, step: 300}),
  INTRADAY: Object.freeze({minimum: 900, maximum: 86_400, step: 300}),
});

/** Shared, explicit quality policy. Ratios describe geometry, never win probability. */
export const AI_PROFILE_ENTRY_QUALITY = Object.freeze({
  minimumWeightedRewardR: 1.5,
  minimumTp1RewardR: 1,
  minimumRunnerTp2RewardR: 2,
  maximumChaseR: 0.25,
  minimumStopAtr: 0.5,
  maximumStopAtr: 4,
  maximumTargetAtr: 12,
  minimumNetRewardR: 1,
});

function profile(
  id: AiConsumerProfileId, market: AiConsumerProfileMarket, mode: AiConsumerProfileMode,
  label: string, purpose: string, scalpSeconds: number | null, intradaySeconds: number,
): AiConsumerProfile {
  return Object.freeze({id, revision: AI_CONSUMER_PROFILE_REVISION, market, mode, label, purpose,
    allowedTracks: Object.freeze(scalpSeconds === null ? ['INTRADAY'] as const : ['SCALP', 'INTRADAY'] as const),
    maximumHoldingSeconds: Object.freeze({SCALP: scalpSeconds, INTRADAY: intradaySeconds}),
    preferredManagement: 'TP1_THEN_RUNNER' as const});
}

/** Sorted by id so TypeScript, persisted JSON and SQL have one stable representation. */
export const AI_CONSUMER_PROFILES: readonly AiConsumerProfile[] = Object.freeze([
  profile('EVALUATION_CRYPTO', 'crypto', 'EVALUATION', 'Crypto evaluation standard',
    'Conditional opportunities compatible with evaluation execution. The account brain independently controls official phase terms, remaining target, trading days and loss limits.', null, 43_200),
  profile('EVALUATION_FOREX', 'forex', 'EVALUATION', 'Forex and Gold evaluation standard',
    'Conditional opportunities compatible with evaluation execution. Respect observed market conditions; the account brain independently enforces purchased rules, phase progress and loss limits.', null, 21_600),
  profile('FUNDED_CRYPTO', 'crypto', 'FUNDED', 'Crypto funded standard',
    'Conditional opportunities with explicit profit-taking and protection. The account brain owns cycle preservation, available risk and its harvest stop; no trade is required to complete a cycle.', null, 28_800),
  profile('FUNDED_FOREX', 'forex', 'FUNDED', 'Forex and Gold funded standard',
    'Conditional opportunities with explicit profit-taking and protection. The account brain owns purchased restrictions, cycle preservation and its harvest stop.', null, 14_400),
  profile('INSTANT_CRYPTO', 'crypto', 'INSTANT', 'Crypto instant standard',
    'Conditional opportunities compatible with the actual instant account. Preserve optionality when evidence is weak; the account brain independently enforces the current loss cushion and harvest objective.', null, 14_400),
  profile('INSTANT_FOREX', 'forex', 'INSTANT', 'Forex and Gold instant standard',
    'Conditional opportunities compatible with the actual instant account. The account brain enforces purchased restrictions, the current loss cushion and harvest objective.', null, 14_400),
  profile('PERSONAL_CRYPTO', 'crypto', 'PERSONAL', 'Crypto personal standard',
    'Conditional opportunities with explicit invalidation and a bounded holding period. Preserve useful continuation when structure supports it; the account brain determines affordable size and total exposure.', 7_200, 43_200),
  profile('PERSONAL_FOREX', 'forex', 'PERSONAL', 'Forex and Gold personal standard',
    'Conditional opportunities with explicit invalidation and a bounded holding period. Use observed market structure; the account brain independently enforces account capital, provider support and exposure.', 3_600, 21_600),
  profile('SIGNAL_CRYPTO', 'crypto', 'SIGNAL', 'Crypto VIP standard',
    'Subscriber-ready conditional opportunities with clear confirmation, invalidation, holding limit and original lifecycle updates. Eligible evidence-grounded plans and empty results are both valid.', 3_600, 28_800),
  profile('SIGNAL_FOREX', 'forex', 'SIGNAL', 'Forex and Gold VIP standard',
    'Subscriber-ready conditional opportunities with clear confirmation, invalidation, holding limit and relevant observed session/news context. Posting schedules never require a setup.', 3_600, 21_600),
]);

/** Fixtures and initial display only; unavailable production catalogs never use this as fallback. */
export const AI_DEFAULT_CONSUMER_CATALOG: AiConsumerCatalog = Object.freeze({
  revision: AI_CONSUMER_PROFILE_REVISION, profiles: AI_CONSUMER_PROFILES,
});

export interface AiConsumerProfileBinding {
  schema: typeof AI_CONSUMER_PROFILE_BINDING_SCHEMA;
  /** Historical revisions remain readable for existing immutable management. */
  revision: number;
  profileIds: AiConsumerProfileId[];
}

export interface AiConsumerScope {profileId: AiConsumerProfileId; symbols: string[]}

const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const positive = (v: unknown): v is number => finite(v) && v > 0;
const sameKeys = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).sort().join(',') === [...keys].sort().join(',');

export function getAiConsumerProfile(id: unknown, catalog: AiConsumerCatalog): AiConsumerProfile | null {
  return typeof id === 'string' ? catalog.profiles.find(p => p.id === id) ?? null : null;
}

export function aiConsumerProfileForAccount(accountMode: string, market: AiConsumerProfileMarket, catalog: AiConsumerCatalog): AiConsumerProfile | null {
  const modes: Readonly<Record<string, AiConsumerProfileMode>> = {PERSONAL: 'PERSONAL', PROP_EVALUATION: 'EVALUATION', PROP_FUNDED: 'FUNDED', PROP_INSTANT: 'INSTANT'};
  const mode = Object.hasOwn(modes, accountMode) ? modes[accountMode] : null;
  return mode && (market === 'crypto' || market === 'forex') ? getAiConsumerProfile(`${mode}_${market.toUpperCase()}`, catalog) : null;
}

export function aiConsumerProfileForAudience(audience: unknown, catalog: AiConsumerCatalog): AiConsumerProfile | null {
  return audience === 'vip_crypto' ? getAiConsumerProfile('SIGNAL_CRYPTO', catalog) : audience === 'vip_forex_gold' ? getAiConsumerProfile('SIGNAL_FOREX', catalog) : null;
}

/** Structural only: old catalog revisions must not break an already-open position. */
export function isAiConsumerProfileBinding(value: unknown): value is AiConsumerProfileBinding {
  return object(value) && sameKeys(value, ['schema', 'revision', 'profileIds'])
    && value.schema === AI_CONSUMER_PROFILE_BINDING_SCHEMA && Number.isSafeInteger(value.revision) && value.revision > 0
    && Array.isArray(value.profileIds) && value.profileIds.length > 0 && value.profileIds.length <= 10
    && value.profileIds.every((id: unknown) => typeof id === 'string' && /^[A-Z][A-Z0-9_]{2,63}$/.test(id))
    && new Set(value.profileIds).size === value.profileIds.length
    && value.profileIds.join(',') === [...value.profileIds].sort().join(',');
}

/** All new generation and admission use this same track/timeframe contract. */
export function aiTrackAllowsFrame(track: unknown, timeframe: unknown): timeframe is AiProfileFrame {
  if (track === 'SWING') return timeframe === '1h';
  return track === 'SCALP' ? timeframe === '5m' || timeframe === '15m'
    : track === 'INTRADAY' && (timeframe === '15m' || timeframe === '1h');
}

export function aiNewOpportunityHorizonAllowed(track: unknown, timeframe: unknown, maxHoldBars: unknown): boolean {
  return aiTrackAllowsFrame(track, timeframe) && typeof maxHoldBars === 'number' && Number.isSafeInteger(maxHoldBars) && maxHoldBars > 0
    && (track === 'SWING' ? maxHoldBars >= 48 && maxHoldBars <= 72 : maxHoldBars * AI_PROFILE_FRAME_MS[timeframe] <= (track === 'SCALP' ? 14_400_000 : 86_400_000));
}

/**
 * Returns suitability reasons only. This never authorizes an order, allocates money,
 * claims an expected return or changes the source plan to fit a consumer.
 */
export function aiConsumerProfilePlanReasons(plan: unknown, profileId: AiConsumerProfileId, catalog: AiConsumerCatalog, options: {requireBinding?: boolean} = {}): string[] {
  const reasons: string[] = [], p = getAiConsumerProfile(profileId, catalog);
  const deny = (reason: string) => {if (!reasons.includes(reason)) reasons.push(reason);};
  if (!p) return ['AI_CONSUMER_PROFILE_UNSUPPORTED'];
  if (!object(plan)) return ['AI_CONSUMER_PROFILE_PLAN_INVALID'];
  if (options.requireBinding !== false) {
    if (!isAiConsumerProfileBinding(plan.consumerProfile)) deny('AI_CONSUMER_PROFILE_REQUIRED');
    else {
      if (plan.consumerProfile.revision !== catalog.revision) deny('AI_CONSUMER_PROFILE_REVISION_MISMATCH');
      if (!plan.consumerProfile.profileIds.includes(profileId)) deny('AI_CONSUMER_PROFILE_NOT_TARGETED');
      if (plan.consumerProfile.profileIds.some(id => !getAiConsumerProfile(id, catalog))) deny('AI_CONSUMER_PROFILE_UNSUPPORTED');
    }
  }
  if (plan.market !== p.market) deny('AI_CONSUMER_PROFILE_MARKET_MISMATCH');
  // A separate, opt-in 48–72 hour product. No inherited Prop or CFD horizon.
  if (plan.track === 'SWING') {
    if (!['PERSONAL','SIGNAL'].includes(p.mode) || plan.source?.source !== 'BYBIT_LINEAR_KLINES' ||
        !plan.decision || !aiNewOpportunityHorizonAllowed(plan.track,plan.timeframe,plan.maxHoldBars)) deny('AI_SWING_UNSUPPORTED');
  } else if (!p.allowedTracks.includes(plan.track) || !aiNewOpportunityHorizonAllowed(plan.track, plan.timeframe, plan.maxHoldBars)) deny('AI_CONSUMER_PROFILE_HORIZON_UNSUPPORTED');
  else {
    const maximum = p.maximumHoldingSeconds[plan.track as AiConsumerProfileTrack];
    if (maximum === null || plan.maxHoldBars * AI_PROFILE_FRAME_MS[plan.timeframe as AiProfileFrame] / 1000 > maximum) deny('AI_CONSUMER_PROFILE_HOLDING_LIMIT');
  }
  const m = plan.management;
  if (!object(m) || (m.kind === 'FULL_TARGET' ? m.tp1Fraction !== 1 || m.breakEvenAfterTp1 !== false || plan.tp1 !== plan.tp2
    : m.kind !== 'TP1_THEN_RUNNER' || m.tp1Fraction !== 0.5 || m.breakEvenAfterTp1 !== true || plan.tp1 === plan.tp2)) deny('AI_CONSUMER_PROFILE_MANAGEMENT_UNSUPPORTED');
  if (!object(plan.entry) || !positive(plan.entry.maxChaseR) || plan.entry.maxChaseR > AI_PROFILE_ENTRY_QUALITY.maximumChaseR) deny('AI_CONSUMER_PROFILE_CHASE_LIMIT');
  if (!object(plan.confirmation) || ![plan.confirmation.price, plan.stop, plan.tp1, plan.tp2].every(positive) || !['buy', 'sell'].includes(plan.side)) {
    deny('AI_CONSUMER_PROFILE_GEOMETRY_INVALID'); return reasons;
  }
  const sign = plan.side === 'buy' ? 1 : -1, risk = sign * (plan.confirmation.price - plan.stop);
  const reward1 = sign * (plan.tp1 - plan.confirmation.price), reward2 = sign * (plan.tp2 - plan.confirmation.price);
  if (!(risk > 0 && reward1 > 0 && reward2 >= reward1)) {deny('AI_CONSUMER_PROFILE_GEOMETRY_INVALID'); return reasons;}
  if (!object(m) || !positive(m.tp1Fraction) || m.tp1Fraction > 1) return reasons;
  const weighted = (m.tp1Fraction * reward1 + (1 - m.tp1Fraction) * reward2) / risk;
  const tolerance = 1e-10;
  if (weighted + tolerance < AI_PROFILE_ENTRY_QUALITY.minimumWeightedRewardR
    || (m.kind === 'TP1_THEN_RUNNER' && (reward1 / risk + tolerance < AI_PROFILE_ENTRY_QUALITY.minimumTp1RewardR
      || reward2 / risk + tolerance < AI_PROFILE_ENTRY_QUALITY.minimumRunnerTp2RewardR))) deny('AI_CONSUMER_PROFILE_REWARD_INSUFFICIENT');
  return reasons;
}
