import {isSignalTradFi} from './demo-tradfi.ts';
import {assertAiDemoSamplingScope,type AiDemoSignalMirrorScope} from './ai-demo-signal-mirror.ts';
/**
 * Pure asset/capability intersection for NEW AI entries.
 *
 * Inputs must come from current server-owned policy and verified provider loaders.
 * This function does not authenticate receipts, fetch quotes, authorize risk or
 * dispatch orders. Do not use it to cancel a watch or stop existing management.
 * It shares the source's pure new-entry horizon contract.
 */
import {aiNewOpportunityHorizonAllowed} from './ai-consumer-profiles.ts';
export type AiAssetMarket = 'crypto' | 'forex';
export type AiAssetTrack = 'SCALP' | 'INTRADAY' | 'SWING';
export type AiAssetTimeframe = '5m' | '15m' | '1h';
export type AiAssetProvider = 'BINANCE' | 'BYBIT' | 'MT5_PERSONAL' | 'MT5_PROP';
export type AiAssetEnvironment = 'DEMO' | 'TESTNET' | 'LIVE';
export type AiAssetManagementKind = 'FULL_TARGET' | 'TP1_THEN_RUNNER';
export interface AiCanonicalAsset {market: AiAssetMarket; symbol: string}
export interface AiAssetSource {
  source: string; provider: string; identity: string; priceBasis: string;
  // Preserve the source contract's exact literal, particularly for Forex.
  instrumentType: string;
}
export interface AiAssetCandidate extends AiCanonicalAsset {
  origin: 'AI_ORIGIN'|'STRATEGY_GPT'; sourceSymbol: string; source: AiAssetSource;
  track: AiAssetTrack; timeframe: AiAssetTimeframe; maxHoldBars: number;
  management: {kind: AiAssetManagementKind; tp1Fraction: number; breakEvenAfterTp1: boolean};
}
export interface AiConfiguredAsset {
  market: 'CRYPTO' | 'FOREX'; symbol: string; source_symbol: string; source: string;
  feed_state: 'CONFIGURED' | 'UNAVAILABLE';
}
export interface AiAssetProgram {
  mode: 'OFF' | 'SHADOW' | 'ACTIVE'; valid_until: string | null;
  crypto_symbols: readonly string[]; forex_symbols: readonly string[];
  scalp_enabled: boolean; intraday_enabled: boolean; swing_enabled?: boolean; timeframes: readonly AiAssetTimeframe[];
  assets: readonly AiConfiguredAsset[] | null;
}
export type AiAccountAssetSelection =
  | {mode: 'INHERIT_SHARED'}
  | {mode: 'ALLOWLIST'; symbols: readonly AiCanonicalAsset[]};
export interface AiAssetSourceBridge {
  sourceProvider: string; sourceIdentity: string; sourcePriceBasis: string; sourceInstrumentType: string;
  executionProvider: AiAssetProvider; executionIdentity: string; executionPriceBasis: string; executionInstrumentType: string;
  sourceCurrency: string; executionCurrency: string;
  sourceSymbol: string; providerSymbol: string; maximumBasisBps: number;
}
export interface AiAssetAccount {
  demoSignalSampling?:AiDemoSignalMirrorScope;
  executionAccountId: string; customerId: string; provider: AiAssetProvider;
  environment: AiAssetEnvironment; accountPolicyVersion: string;
  source: 'AI_ONLY'; enabled: boolean; assetSelection: AiAccountAssetSelection | null;
  executionSourceMapping: AiAssetSourceBridge | null;
}
export interface AiProviderAssetReceipt extends AiCanonicalAsset {
  schema: 'ai-provider-asset-support/v1'; receiptId: string;
  executionAccountId: string; customerId: string; provider: AiAssetProvider;
  environment: AiAssetEnvironment; accountPolicyVersion: string;
  observedAt: string; expiresAt: string; verified: boolean; supported: boolean;
  source: AiAssetSource; sourceSymbol: string;
  providerSymbol: string; executionInstrumentType: string;
  rulesAllowed: boolean | null;
  quoteComparison: {sourceCurrency: string; executionCurrency: string; executionIdentity: string; executionPriceBasis: string} | null;
  management: {
    kinds: readonly AiAssetManagementKind[]; breakEven: boolean;
    maximumHoldingSeconds: number;
  } | null;
}
export interface AiAssetQuote {
  provider: string; identity: string; symbol: string; instrumentType: string;
  priceBasis: string; quoteCurrency: string; price: number;
  observedAt: string; expiresAt: string;
}
export interface AiAssetQuoteEvidence {
  source: AiAssetQuote;
  execution: AiAssetQuote & {
    executionAccountId: string; customerId: string; environment: AiAssetEnvironment;
  };
  /** Only a verified current conversion may compare different quote currencies. */
  conversion: {
    verified: boolean; sourceReference: string; fromCurrency: string; toCurrency: string;
    rate: number; observedAt: string; expiresAt: string;
  } | null;
}
export interface AiAccountAssetEligibilityInput {
  purpose: 'NEW_ENTRY';
  candidate: AiAssetCandidate;
  ownerWatched: readonly AiCanonicalAsset[] | null;
  program: AiAssetProgram | null;
  account: AiAssetAccount | null;
  providerReceipt: AiProviderAssetReceipt | null;
  quotes: AiAssetQuoteEvidence | null;
  now: number;
  /** Supply the current server/provider freshness policy, never browser defaults. */
  freshness: {providerMaxAgeMs: number; quoteMaxAgeMs: number; quoteMaxSkewMs: number};
}
export type AiAssetEligibilityReason =
  | 'INPUT_INVALID' | 'CANDIDATE_INVALID'
  | 'OWNER_WATCHLIST_UNAVAILABLE' | 'OWNER_ASSET_NOT_WATCHED'
  | 'AI_PROGRAM_UNAVAILABLE' | 'AI_PROGRAM_NOT_ACTIVE' | 'AI_APPROVAL_EXPIRED'
  | 'AI_ASSET_NOT_ENABLED' | 'AI_HORIZON_DISABLED' | 'AI_TIMEFRAME_DISABLED'
  | 'AI_ROSTER_UNAVAILABLE' | 'AI_SOURCE_NOT_CONFIGURED'
  | 'ACCOUNT_SCOPE_INVALID' | 'ACCOUNT_AI_SOURCE_REQUIRED' | 'ACCOUNT_AI_ENTRIES_PAUSED'
  | 'ACCOUNT_ASSET_SELECTION_REQUIRED' | 'ACCOUNT_ASSET_NOT_ALLOWED'
  | 'PROVIDER_RECEIPT_UNAVAILABLE' | 'PROVIDER_RECEIPT_SCOPE_MISMATCH'
  | 'PROVIDER_RECEIPT_STALE' | 'PROVIDER_INSTRUMENT_UNVERIFIED' | 'PROVIDER_PRICE_DOMAIN_UNVERIFIED'
  | 'PROVIDER_SOURCE_MAPPING_MISMATCH' | 'PROVIDER_RULES_UNVERIFIED' | 'PROVIDER_RULES_DENY_ASSET'
  | 'PROVIDER_MANAGEMENT_UNVERIFIED' | 'PROVIDER_MANAGEMENT_UNSUPPORTED'
  | 'PROVIDER_BREAK_EVEN_UNSUPPORTED' | 'PROVIDER_HOLDING_HORIZON_UNSUPPORTED'
  | 'SOURCE_BRIDGE_APPROVAL_REQUIRED' | 'SOURCE_BRIDGE_INVALID'
  | 'QUOTE_EVIDENCE_REQUIRED' | 'QUOTE_BINDING_MISMATCH' | 'QUOTE_EVIDENCE_STALE'
  | 'QUOTE_CONVERSION_REQUIRED' | 'BASIS_LIMIT_EXCEEDED';
export interface AiAccountAssetEligibility {
  scope: 'NEW_AI_ENTRY_ASSET_FILTER'; eligible: boolean; reasons: AiAssetEligibilityReason[];
  executionAuthorized: false; existingLifecycleAffected: false;
  providerSymbol: string | null; executionInstrumentType: string | null;
  providerReceiptId: string | null; basisBps: number | null;
}

const frames: Record<AiAssetTimeframe, number> = {'5m': 300, '15m': 900, '1h': 3600};
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max = 500): v is string => typeof v === 'string' && v.length > 0 && v.length <= max && v === v.trim() && !/[\u0000-\u001f]/.test(v);
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const uuid = (v: unknown) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const stamp = (v: unknown) => typeof v === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(v) ? Date.parse(v) : NaN;
const asset = (v: unknown): v is AiCanonicalAsset => object(v) && ['crypto', 'forex'].includes(String(v.market))
  && typeof v.symbol === 'string' && /^[A-Z0-9]{3,24}$/.test(v.symbol);
const sameAsset = (a: AiCanonicalAsset, b: AiCanonicalAsset) => a.market === b.market && a.symbol === b.symbol;
const source = (v: unknown): v is AiAssetSource => object(v) && ['source', 'provider', 'identity', 'priceBasis', 'instrumentType'].every(k => text(v[k]));
const sameSource = (a: AiAssetSource, b: AiAssetSource) => a.source === b.source && a.provider === b.provider
  && a.identity === b.identity && a.priceBasis === b.priceBasis && a.instrumentType === b.instrumentType;
const assetList = (v: unknown): v is readonly AiCanonicalAsset[] => Array.isArray(v) && v.length <= 2000 && v.every(asset);
const stringList = (v: unknown): v is readonly string[] => Array.isArray(v) && v.length <= 2000 && v.every(s => text(s, 100));
const fresh = (observed: unknown, expires: unknown, now: number, maxAge: number) => {
  const start = stamp(observed), end = stamp(expires);
  return Number.isFinite(start) && Number.isFinite(end) && start <= now && now - start <= maxAge && end > now && end > start;
};

export function resolveAiAccountAssetEligibility(input: AiAccountAssetEligibilityInput): AiAccountAssetEligibility {
  const reasons: AiAssetEligibilityReason[] = [];
  let proof: AiProviderAssetReceipt | null = null, basisBps: number | null = null;
  const deny = (reason: AiAssetEligibilityReason) => {if (!reasons.includes(reason)) reasons.push(reason);};
  const result = (): AiAccountAssetEligibility => ({
    scope: 'NEW_AI_ENTRY_ASSET_FILTER', eligible: reasons.length === 0, reasons,
    executionAuthorized: false, existingLifecycleAffected: false,
    providerSymbol: reasons.length ? null : proof?.providerSymbol ?? null,
    executionInstrumentType: reasons.length ? null : proof?.executionInstrumentType ?? null,
    providerReceiptId: proof?.receiptId ?? null, basisBps,
  });
  if (!object(input) || input.purpose !== 'NEW_ENTRY' || !positive(input.now) || !object(input.freshness)
    || ![input.freshness.providerMaxAgeMs, input.freshness.quoteMaxAgeMs, input.freshness.quoteMaxSkewMs].every(value => Number.isSafeInteger(value) && value > 0 && value <= 300000)) {
    deny('INPUT_INVALID'); return result();
  }
  const {candidate: c, program: p, account: a, providerReceipt: r, now, freshness} = input;
  if(a?.demoSignalSampling)try{assertAiDemoSamplingScope(a.demoSignalSampling,{accountId:a.executionAccountId,customerId:a.customerId,provider:a.provider,environment:a.environment,accountPolicyVersion:a.accountPolicyVersion,accountType:'PERSONAL'});}catch{deny('ACCOUNT_SCOPE_INVALID');}
  const native=c?.source?.source==='BYBIT_LINEAR_KLINES'&&c.source.provider==='BYBIT'&&c.source.instrumentType==='USDT_PERPETUAL';
  const binanceMirror=a?.demoSignalSampling?.provider==='BINANCE'&&a.provider==='BINANCE'&&a.environment==='TESTNET'&&native&&(c?.market==='crypto'||isSignalTradFi(c))&&c.symbol===c.sourceSymbol;
  if (!asset(c) || (c.origin !== 'AI_ORIGIN' && !(c.origin==='STRATEGY_GPT'&&a?.demoSignalSampling&&((a.provider==='BYBIT'&&a.environment==='DEMO'&&native)||binanceMirror))) || !text(c.sourceSymbol, 100) || !source(c.source)
    || !['SCALP', 'INTRADAY','SWING'].includes(c.track) || !Object.hasOwn(frames, c.timeframe)
    || !aiNewOpportunityHorizonAllowed(c.track,c.timeframe,c.maxHoldBars)
    || !object(c.management) || !['FULL_TARGET', 'TP1_THEN_RUNNER'].includes(c.management.kind)
    || typeof c.management.breakEvenAfterTp1 !== 'boolean' || !positive(c.management.tp1Fraction)
    || (c.management.kind === 'FULL_TARGET' ? c.management.tp1Fraction !== 1 || c.management.breakEvenAfterTp1 : c.management.tp1Fraction >= 1)
    || (!native && c.market === 'crypto' && !((c.source.source === 'BINANCE_SPOT_KLINES' && c.source.instrumentType === 'SPOT')
      || (c.source.source === 'BINANCE_USDM_KLINES' && c.source.instrumentType === 'USDT_PERPETUAL')))
    || (!native && c.market === 'forex' && (c.source.source !== 'SIGNAL_FOREX_READER' || ['SPOT', 'USDT_PERPETUAL', 'CRYPTO_CFD'].includes(c.source.instrumentType)))) {
    deny('CANDIDATE_INVALID'); return result();
  }
  if (!assetList(input.ownerWatched)) deny('OWNER_WATCHLIST_UNAVAILABLE');
  else if (!input.ownerWatched.some(row => sameAsset(row, c))) deny('OWNER_ASSET_NOT_WATCHED');
  if (!p || !['OFF', 'SHADOW', 'ACTIVE'].includes(p.mode) || !stringList(p.crypto_symbols) || !stringList(p.forex_symbols)
    || typeof p.scalp_enabled !== 'boolean' || typeof p.intraday_enabled !== 'boolean'
    || !Array.isArray(p.timeframes) || !p.timeframes.every(t => Object.hasOwn(frames, t))) deny('AI_PROGRAM_UNAVAILABLE');
  else {
    if (p.mode !== 'ACTIVE') deny('AI_PROGRAM_NOT_ACTIVE');
    if (!Number.isFinite(stamp(p.valid_until)) || stamp(p.valid_until) <= now) deny('AI_APPROVAL_EXPIRED');
    if (!(c.market === 'crypto' ? p.crypto_symbols : p.forex_symbols).includes(c.symbol)) deny('AI_ASSET_NOT_ENABLED');
    if (c.track === 'SCALP' ? !p.scalp_enabled : c.track === 'SWING' ? !native || p.swing_enabled !== true : !p.intraday_enabled) deny('AI_HORIZON_DISABLED');
    if (!p.timeframes.includes(c.timeframe)) deny('AI_TIMEFRAME_DISABLED');
    if (!Array.isArray(p.assets) || p.assets.length > 2000) deny('AI_ROSTER_UNAVAILABLE');
    else {
      const rows = p.assets.filter(row => object(row) && row.symbol === c.symbol && row.market === (c.market === 'crypto' ? 'CRYPTO' : 'FOREX'));
      if (rows.length !== 1 || rows[0].feed_state !== 'CONFIGURED' || rows[0].source !== c.source.source || rows[0].source_symbol !== c.sourceSymbol) deny('AI_SOURCE_NOT_CONFIGURED');
    }
  }
  if (!a || !uuid(a.executionAccountId) || !uuid(a.customerId) || !text(a.accountPolicyVersion, 200)
    || !['BINANCE', 'BYBIT', 'MT5_PERSONAL', 'MT5_PROP'].includes(a.provider)
    || !['DEMO', 'TESTNET', 'LIVE'].includes(a.environment)) {
    deny('ACCOUNT_SCOPE_INVALID'); return result();
  }
  if (a.source !== 'AI_ONLY') deny('ACCOUNT_AI_SOURCE_REQUIRED');
  if (a.enabled !== true) deny('ACCOUNT_AI_ENTRIES_PAUSED');
  const selection = a.assetSelection;
  if (!selection || (selection.mode !== 'INHERIT_SHARED' && (selection.mode !== 'ALLOWLIST' || !assetList(selection.symbols)))) deny('ACCOUNT_ASSET_SELECTION_REQUIRED');
  else if (selection.mode === 'ALLOWLIST' && !selection.symbols.some(row => sameAsset(row, c))) deny('ACCOUNT_ASSET_NOT_ALLOWED');
  if (!r || !object(r) || r.schema !== 'ai-provider-asset-support/v1' || !text(r.receiptId) || !asset(r)) {
    deny('PROVIDER_RECEIPT_UNAVAILABLE'); return result();
  }
  if (r.executionAccountId !== a.executionAccountId || r.customerId !== a.customerId || r.provider !== a.provider
    || r.environment !== a.environment || r.accountPolicyVersion !== a.accountPolicyVersion || !sameAsset(r, c)) {
    deny('PROVIDER_RECEIPT_SCOPE_MISMATCH'); return result();
  }
  if (!fresh(r.observedAt, r.expiresAt, now, freshness.providerMaxAgeMs)) deny('PROVIDER_RECEIPT_STALE');
  if (r.verified !== true || r.supported !== true || !text(r.providerSymbol, 100) || !text(r.executionInstrumentType, 100)
    || (native && ((a.provider!=='BYBIT'&&!binanceMirror)||r.executionInstrumentType!=='USDT_PERPETUAL'||r.providerSymbol!==c.sourceSymbol))
    || (!native && c.market === 'forex' && (['BINANCE', 'BYBIT'].includes(a.provider) || ['SPOT', 'USDT_PERPETUAL', 'CRYPTO_CFD'].includes(r.executionInstrumentType)))
    || (c.market === 'crypto' && ['BINANCE', 'BYBIT'].includes(a.provider) && !['SPOT', 'USDT_PERPETUAL'].includes(r.executionInstrumentType))
    || (c.market === 'crypto' && a.provider.startsWith('MT5') && r.executionInstrumentType !== 'CRYPTO_CFD')) deny('PROVIDER_INSTRUMENT_UNVERIFIED');
  if (!source(r.source) || !sameSource(r.source, c.source) || r.sourceSymbol !== c.sourceSymbol) deny('PROVIDER_SOURCE_MAPPING_MISMATCH');
  if (r.rulesAllowed === false) deny('PROVIDER_RULES_DENY_ASSET');
  else if (r.rulesAllowed !== true) deny('PROVIDER_RULES_UNVERIFIED');
  const m = r.management;
  if (!m || !object(m) || !Array.isArray(m.kinds) || !m.kinds.every(k => ['FULL_TARGET', 'TP1_THEN_RUNNER'].includes(k))
    || typeof m.breakEven !== 'boolean' || !Number.isSafeInteger(m.maximumHoldingSeconds) || m.maximumHoldingSeconds <= 0) deny('PROVIDER_MANAGEMENT_UNVERIFIED');
  else {
    if (!m.kinds.includes(c.management.kind)) deny('PROVIDER_MANAGEMENT_UNSUPPORTED');
    if (c.management.breakEvenAfterTp1 && !m.breakEven) deny('PROVIDER_BREAK_EVEN_UNSUPPORTED');
    if (m.maximumHoldingSeconds < c.maxHoldBars * frames[c.timeframe]) deny('PROVIDER_HOLDING_HORIZON_UNSUPPORTED');
  }
  // Only an explicitly identical price domain can skip a basis comparison.
  // A matching instrument label does not make different venues' prices interchangeable.
  const domain = r.quoteComparison;
  if (!domain || !object(domain) || !['sourceCurrency', 'executionCurrency', 'executionIdentity', 'executionPriceBasis'].every(k => text(domain[k as keyof typeof domain]))) deny('PROVIDER_PRICE_DOMAIN_UNVERIFIED');
  else if (r.provider !== c.source.provider || r.executionInstrumentType !== c.source.instrumentType || r.providerSymbol !== c.sourceSymbol
    || domain.executionIdentity !== c.source.identity || domain.executionPriceBasis !== c.source.priceBasis || domain.sourceCurrency !== domain.executionCurrency) {
    const bridge = a.executionSourceMapping;
    if (!bridge) deny('SOURCE_BRIDGE_APPROVAL_REQUIRED');
    else if (!object(bridge) || bridge.sourceInstrumentType !== c.source.instrumentType || bridge.executionInstrumentType !== r.executionInstrumentType
      || !(bridge.sourceInstrumentType === bridge.executionInstrumentType || c.market === 'crypto' && bridge.sourceInstrumentType === 'SPOT' && ['USDT_PERPETUAL', 'CRYPTO_CFD'].includes(bridge.executionInstrumentType))
      || bridge.sourceProvider !== c.source.provider || bridge.sourceIdentity !== c.source.identity || bridge.sourcePriceBasis !== c.source.priceBasis
      || bridge.executionProvider !== a.provider || bridge.executionIdentity !== domain.executionIdentity || bridge.executionPriceBasis !== domain.executionPriceBasis
      || bridge.sourceCurrency !== domain.sourceCurrency || bridge.executionCurrency !== domain.executionCurrency
      || bridge.sourceSymbol !== c.sourceSymbol || bridge.providerSymbol !== r.providerSymbol
      || !positive(bridge.maximumBasisBps) || bridge.maximumBasisBps > 50) deny('SOURCE_BRIDGE_INVALID');
    else {
      const q = input.quotes;
      if (!q || !object(q.source) || !object(q.execution)) deny('QUOTE_EVIDENCE_REQUIRED');
      else {
        const s = q.source, e = q.execution;
        const comparison = r.quoteComparison;
        if (!comparison || !object(comparison) || !text(comparison.sourceCurrency, 20) || !text(comparison.executionCurrency, 20)
          || s.quoteCurrency !== comparison.sourceCurrency || e.quoteCurrency !== comparison.executionCurrency
          || e.identity !== comparison.executionIdentity || e.priceBasis !== comparison.executionPriceBasis
          || s.provider !== c.source.provider || s.identity !== c.source.identity || s.symbol !== c.sourceSymbol
          || s.instrumentType !== c.source.instrumentType || s.priceBasis !== c.source.priceBasis
          || e.provider !== a.provider || e.symbol !== r.providerSymbol || e.instrumentType !== r.executionInstrumentType
          || e.executionAccountId !== a.executionAccountId || e.customerId !== a.customerId || e.environment !== a.environment
          || !text(e.identity) || !text(e.priceBasis) || !text(s.quoteCurrency, 20) || !text(e.quoteCurrency, 20)
          || !positive(s.price) || !positive(e.price)) deny('QUOTE_BINDING_MISMATCH');
        else if (!fresh(s.observedAt, s.expiresAt, now, freshness.quoteMaxAgeMs) || !fresh(e.observedAt, e.expiresAt, now, freshness.quoteMaxAgeMs)
          || Math.abs(stamp(s.observedAt) - stamp(e.observedAt)) > freshness.quoteMaxSkewMs) deny('QUOTE_EVIDENCE_STALE');
        else {
          let comparisonPrice = s.price;
          if (s.quoteCurrency !== e.quoteCurrency) {
            const fx = q.conversion;
            if (!fx || fx.verified !== true || !text(fx.sourceReference) || fx.fromCurrency !== s.quoteCurrency || fx.toCurrency !== e.quoteCurrency
              || !positive(fx.rate) || !fresh(fx.observedAt, fx.expiresAt, now, freshness.quoteMaxAgeMs)
              || Math.max(Math.abs(stamp(fx.observedAt) - stamp(s.observedAt)), Math.abs(stamp(fx.observedAt) - stamp(e.observedAt))) > freshness.quoteMaxSkewMs) deny('QUOTE_CONVERSION_REQUIRED');
            else comparisonPrice *= fx.rate;
          }
          if (!reasons.includes('QUOTE_CONVERSION_REQUIRED')) {
            if (!positive(comparisonPrice)) deny('QUOTE_BINDING_MISMATCH');
            else {
              basisBps = Math.abs(e.price - comparisonPrice) / comparisonPrice * 10000;
              // Only absorb floating-point subtraction noise at the exact bps boundary.
              if (!Number.isFinite(basisBps) || basisBps > bridge.maximumBasisBps + 1e-9) deny('BASIS_LIMIT_EXCEEDED');
            }
          }
        }
      }
    }
  }
  if (!reasons.some(reason => reason.startsWith('PROVIDER_'))) proof = r;
  return result();
}
