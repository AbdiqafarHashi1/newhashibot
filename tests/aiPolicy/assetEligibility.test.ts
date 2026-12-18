import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveAiAccountAssetEligibility,
  type AiAccountAssetEligibilityInput,
  type AiAssetEligibilityReason,
} from '../../supabase/functions/_shared/ai-account-asset-eligibility.ts';

const now = Date.parse('2026-12-13T12:00:00.000Z');
const at = (offset: number) => new Date(now + offset).toISOString();
const accountId = '11111111-1111-4111-8111-111111111111';
const customerId = '22222222-2222-4222-8222-222222222222';
const otherId = '33333333-3333-4333-8333-333333333333';

/** All data and URLs are fixtures; these tests make no provider/API calls. */
function fixture(): AiAccountAssetEligibilityInput {
  const source = {source: 'BINANCE_SPOT_KLINES', provider: 'BINANCE', identity: 'fixture:binance:spot',
    priceBasis: 'Fixture Spot midpoint', instrumentType: 'SPOT'};
  return {
    purpose: 'NEW_ENTRY', now,
    freshness: {providerMaxAgeMs: 45000, quoteMaxAgeMs: 10000, quoteMaxSkewMs: 5000},
    candidate: {origin: 'AI_ORIGIN', market: 'crypto', symbol: 'BTCUSDT', sourceSymbol: 'BTCUSDT',
      source: {...source}, track: 'INTRADAY', timeframe: '15m', maxHoldBars: 4,
      management: {kind: 'TP1_THEN_RUNNER', tp1Fraction: 0.5, breakEvenAfterTp1: true}},
    ownerWatched: [{market: 'crypto', symbol: 'BTCUSDT'}],
    program: {mode: 'ACTIVE', valid_until: at(60000), crypto_symbols: ['BTCUSDT', 'ETHUSDT'], forex_symbols: ['EURUSD'],
      scalp_enabled: true, intraday_enabled: true, timeframes: ['5m', '15m', '1h'],
      assets: [{market: 'CRYPTO', symbol: 'BTCUSDT', source_symbol: 'BTCUSDT', source: 'BINANCE_SPOT_KLINES', feed_state: 'CONFIGURED'}]},
    account: {executionAccountId: accountId, customerId, provider: 'BINANCE', environment: 'TESTNET',
      accountPolicyVersion: 'provider-policy/2026.12.13', source: 'AI_ONLY', enabled: true,
      assetSelection: {mode: 'INHERIT_SHARED'}, executionSourceMapping: null},
    providerReceipt: {schema: 'ai-provider-asset-support/v1', receiptId: 'fixture:support:btc',
      executionAccountId: accountId, customerId, provider: 'BINANCE', environment: 'TESTNET',
      accountPolicyVersion: 'provider-policy/2026.12.13', observedAt: at(-1000), expiresAt: at(30000),
      market: 'crypto', symbol: 'BTCUSDT', sourceSymbol: 'BTCUSDT', source: {...source},
      providerSymbol: 'BTCUSDT', executionInstrumentType: 'SPOT', verified: true, supported: true,
      rulesAllowed: true, quoteComparison: {sourceCurrency: 'USDT', executionCurrency: 'USDT', executionIdentity: source.identity, executionPriceBasis: source.priceBasis},
      management: {kinds: ['FULL_TARGET', 'TP1_THEN_RUNNER'], breakEven: true, maximumHoldingSeconds: 3600}},
    quotes: null,
  };
}
function approveMappedQuotes(x: AiAccountAssetEligibilityInput, maximumBasisBps = 15) {
  const r = x.providerReceipt!, a = x.account!, c = x.candidate, d = r.quoteComparison!;
  a.executionSourceMapping = {
    sourceProvider: c.source.provider, sourceIdentity: c.source.identity, sourcePriceBasis: c.source.priceBasis,
    sourceInstrumentType: c.source.instrumentType, sourceSymbol: c.sourceSymbol,
    executionProvider: a.provider, executionIdentity: d.executionIdentity, executionPriceBasis: d.executionPriceBasis,
    executionInstrumentType: r.executionInstrumentType, providerSymbol: r.providerSymbol,
    sourceCurrency: d.sourceCurrency, executionCurrency: d.executionCurrency, maximumBasisBps,
  };
  x.quotes = {
    source: {provider: c.source.provider, identity: c.source.identity, symbol: c.sourceSymbol,
      instrumentType: c.source.instrumentType, priceBasis: c.source.priceBasis, quoteCurrency: d.sourceCurrency,
      price: 100, observedAt: at(-1000), expiresAt: at(5000)},
    execution: {provider: a.provider, identity: d.executionIdentity, symbol: r.providerSymbol,
      instrumentType: r.executionInstrumentType, priceBasis: d.executionPriceBasis,
      quoteCurrency: d.executionCurrency, price: 100.1, observedAt: at(-800), expiresAt: at(5000),
      executionAccountId: a.executionAccountId, customerId: a.customerId, environment: a.environment},
    conversion: null,
  };
}
function bridgeFixture(): AiAccountAssetEligibilityInput {
  const x = fixture(), r = x.providerReceipt!;
  r.executionInstrumentType = 'USDT_PERPETUAL';
  r.quoteComparison = {sourceCurrency: 'USDT', executionCurrency: 'USDT',
    executionIdentity: 'fixture:binance:perpetual', executionPriceBasis: 'Fixture perpetual midpoint'};
  approveMappedQuotes(x);
  return x;
}
function denied(input: AiAccountAssetEligibilityInput, reason: AiAssetEligibilityReason) {
  const result = resolveAiAccountAssetEligibility(input);
  assert.equal(result.eligible, false);
  assert.ok(result.reasons.includes(reason), JSON.stringify(result));
  assert.equal(result.providerSymbol, null);
  assert.equal(result.executionAuthorized, false);
  assert.equal(result.existingLifecycleAffected, false);
}
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const item of Object.values(value)) deepFreeze(item);
  }
  return value;
}

test('explicit shared inheritance is the full intersection and grants no order authority', () => {
  const result = resolveAiAccountAssetEligibility(fixture());
  assert.equal(result.eligible, true); assert.deepEqual(result.reasons, []);
  assert.equal(result.providerSymbol, 'BTCUSDT'); assert.equal(result.executionInstrumentType, 'SPOT');
  assert.equal(result.scope, 'NEW_AI_ENTRY_ASSET_FILTER'); assert.equal(result.executionAuthorized, false);
  assert.equal(result.existingLifecycleAffected, false); assert.equal(result.basisBps, null);
});

test('explicit account allowlist restricts the shared universe; empty/null never means all', () => {
  const x = fixture();
  x.account!.assetSelection = {mode: 'ALLOWLIST', symbols: [{market: 'crypto', symbol: 'BTCUSDT'}]};
  assert.equal(resolveAiAccountAssetEligibility(x).eligible, true);
  x.account!.assetSelection = {mode: 'ALLOWLIST', symbols: []}; denied(x, 'ACCOUNT_ASSET_NOT_ALLOWED');
  x.account!.assetSelection = null; denied(x, 'ACCOUNT_ASSET_SELECTION_REQUIRED');
});

test('neither inherited nor explicit account permission expands the owner watched list', () => {
  for (const selection of [{mode: 'INHERIT_SHARED' as const}, {mode: 'ALLOWLIST' as const, symbols: [{market: 'crypto' as const, symbol: 'BTCUSDT'}]}]) {
    const x = fixture(); x.account!.assetSelection = selection; x.ownerWatched = [];
    denied(x, 'OWNER_ASSET_NOT_WATCHED');
  }
  const unavailable = fixture(); unavailable.ownerWatched = null; denied(unavailable, 'OWNER_WATCHLIST_UNAVAILABLE');
});

test('canonical symbols, market identity and broker aliases are never guessed', () => {
  const wrongMarket = fixture(); wrongMarket.account!.assetSelection = {mode: 'ALLOWLIST', symbols: [{market: 'forex', symbol: 'BTCUSDT'}]};
  denied(wrongMarket, 'ACCOUNT_ASSET_NOT_ALLOWED');
  const alias = fixture(); alias.ownerWatched = [{market: 'crypto', symbol: 'BTCUSD'}]; denied(alias, 'OWNER_ASSET_NOT_WATCHED');
  const missingSourceAlias = fixture(); missingSourceAlias.program!.assets![0].source_symbol = 'BTC/USDT'; denied(missingSourceAlias, 'AI_SOURCE_NOT_CONFIGURED');
  const receiptAlias = fixture(); receiptAlias.providerReceipt!.sourceSymbol = 'BTCUSD'; denied(receiptAlias, 'PROVIDER_SOURCE_MAPPING_MISMATCH');
});

test('AI mode, approval, asset selection, horizon and timeframe are separate restrictions', () => {
  const cases: Array<[AiAssetEligibilityReason, (x: AiAccountAssetEligibilityInput) => void]> = [
    ['AI_PROGRAM_UNAVAILABLE', x => {x.program = null;}],
    ['AI_PROGRAM_NOT_ACTIVE', x => {x.program!.mode = 'SHADOW';}],
    ['AI_PROGRAM_NOT_ACTIVE', x => {x.program!.mode = 'OFF';}],
    ['AI_APPROVAL_EXPIRED', x => {x.program!.valid_until = at(0);}],
    ['AI_ASSET_NOT_ENABLED', x => {x.program!.crypto_symbols = ['ETHUSDT'];}],
    ['AI_HORIZON_DISABLED', x => {x.program!.intraday_enabled = false;}],
    ['AI_TIMEFRAME_DISABLED', x => {x.program!.timeframes = ['1h'];}],
    ['AI_ROSTER_UNAVAILABLE', x => {x.program!.assets = null;}],
    ['AI_SOURCE_NOT_CONFIGURED', x => {x.program!.assets![0].feed_state = 'UNAVAILABLE';}],
    ['AI_SOURCE_NOT_CONFIGURED', x => {x.program!.assets = [x.program!.assets![0], {...x.program!.assets![0]}];}],
  ];
  for (const [reason, change] of cases) {const x = fixture(); change(x); denied(x, reason);}
  const scalp = fixture(); scalp.candidate.track = 'SCALP'; scalp.program!.scalp_enabled = false; denied(scalp, 'AI_HORIZON_DISABLED');
});

test('account/customer/provider/environment/string policy revision must match the support receipt', () => {
  for (const change of [
    {executionAccountId: otherId}, {customerId: otherId}, {provider: 'BYBIT' as const},
    {environment: 'LIVE' as const}, {accountPolicyVersion: 'provider-policy/previous'},
  ]) {
    const x = fixture(); Object.assign(x.providerReceipt!, change); denied(x, 'PROVIDER_RECEIPT_SCOPE_MISMATCH');
    assert.equal(resolveAiAccountAssetEligibility(x).providerReceiptId, null);
  }
  const numericVersion = fixture(); (numericVersion.account as unknown as {accountPolicyVersion: unknown}).accountPolicyVersion = 1;
  denied(numericVersion, 'ACCOUNT_SCOPE_INVALID');
});

test('provider support and account rules require current explicit evidence', () => {
  const cases: Array<[AiAssetEligibilityReason, (x: AiAccountAssetEligibilityInput) => void]> = [
    ['PROVIDER_RECEIPT_UNAVAILABLE', x => {x.providerReceipt = null;}],
    ['PROVIDER_RECEIPT_STALE', x => {x.providerReceipt!.observedAt = at(-45001);}],
    ['PROVIDER_RECEIPT_STALE', x => {x.providerReceipt!.observedAt = at(1);}],
    ['PROVIDER_RECEIPT_STALE', x => {x.providerReceipt!.expiresAt = at(0);}],
    ['PROVIDER_INSTRUMENT_UNVERIFIED', x => {x.providerReceipt!.verified = false;}],
    ['PROVIDER_INSTRUMENT_UNVERIFIED', x => {x.providerReceipt!.supported = false;}],
    ['PROVIDER_RULES_UNVERIFIED', x => {x.providerReceipt!.rulesAllowed = null;}],
    ['PROVIDER_RULES_DENY_ASSET', x => {x.providerReceipt!.rulesAllowed = false;}],
    ['PROVIDER_SOURCE_MAPPING_MISMATCH', x => {x.providerReceipt!.source.identity = 'fixture:other-venue';}],
  ];
  for (const [reason, change] of cases) {const x = fixture(); change(x); denied(x, reason);}
});

test('old bridges cannot substitute a healthy heartbeat for management capability receipts', () => {
  const x = fixture(); x.providerReceipt!.management = null;
  Object.assign(x.providerReceipt!, {heartbeatHealthy: true}); denied(x, 'PROVIDER_MANAGEMENT_UNVERIFIED');
});

test('partial TP management, break-even and exact bars-times-timeframe holding support are mandatory', () => {
  const kind = fixture(); kind.providerReceipt!.management!.kinds = ['FULL_TARGET']; denied(kind, 'PROVIDER_MANAGEMENT_UNSUPPORTED');
  const be = fixture(); be.providerReceipt!.management!.breakEven = false; denied(be, 'PROVIDER_BREAK_EVEN_UNSUPPORTED');
  const hold = fixture(); hold.providerReceipt!.management!.maximumHoldingSeconds = 3599; denied(hold, 'PROVIDER_HOLDING_HORIZON_UNSUPPORTED');
  hold.providerReceipt!.management!.maximumHoldingSeconds = 3600; assert.equal(resolveAiAccountAssetEligibility(hold).eligible, true);
  hold.candidate.timeframe = '1h'; denied(hold, 'PROVIDER_HOLDING_HORIZON_UNSUPPORTED');
});

test('genuine single full target does not require partial TP or break-even capability', () => {
  const x = fixture(); x.candidate.management = {kind: 'FULL_TARGET', tp1Fraction: 1, breakEvenAfterTp1: false};
  x.providerReceipt!.management = {kinds: ['FULL_TARGET'], breakEven: false, maximumHoldingSeconds: 3600};
  assert.equal(resolveAiAccountAssetEligibility(x).eligible, true);
});

test('Spot-to-perpetual requires exact saved mapping and fresh source/provider quotes', () => {
  const x = bridgeFixture(), result = resolveAiAccountAssetEligibility(x);
  assert.equal(result.eligible, true); assert.ok(Math.abs(result.basisBps! - 10) < 1e-9);
  const noApproval = bridgeFixture(); noApproval.account!.executionSourceMapping = null; denied(noApproval, 'SOURCE_BRIDGE_APPROVAL_REQUIRED');
  const noQuotes = bridgeFixture(); noQuotes.quotes = null; denied(noQuotes, 'QUOTE_EVIDENCE_REQUIRED');
  const wrongAlias = bridgeFixture(); wrongAlias.account!.executionSourceMapping!.providerSymbol = 'BTCUSD'; denied(wrongAlias, 'SOURCE_BRIDGE_INVALID');
  for (const maximumBasisBps of [0, -1, 50.01, NaN, Infinity]) {
    const invalid = bridgeFixture(); invalid.account!.executionSourceMapping!.maximumBasisBps = maximumBasisBps; denied(invalid, 'SOURCE_BRIDGE_INVALID');
  }
});

test('basis uses the current quotes, with an exact limit and no assumed price parity', () => {
  const x = bridgeFixture(); x.quotes!.execution.price = 100.15;
  assert.equal(resolveAiAccountAssetEligibility(x).eligible, true);
  x.quotes!.execution.price = 100.151; denied(x, 'BASIS_LIMIT_EXCEEDED');
  x.quotes!.execution.price = 99.849; denied(x, 'BASIS_LIMIT_EXCEEDED');
});

test('wrong account, venue, source identity, price basis or units cannot supply a bridge quote', () => {
  const changes: Array<(x: AiAccountAssetEligibilityInput) => void> = [
    x => {x.quotes!.execution.executionAccountId = otherId;},
    x => {x.quotes!.execution.customerId = otherId;},
    x => {x.quotes!.execution.environment = 'LIVE';},
    x => {x.quotes!.execution.provider = 'BYBIT';},
    x => {x.quotes!.execution.identity = 'fixture:wrong-endpoint';},
    x => {x.quotes!.execution.priceBasis = 'unbound last trade';},
    x => {x.quotes!.source.identity = 'fixture:other-source';},
    x => {x.quotes!.source.quoteCurrency = 'USD';},
    x => {x.quotes!.execution.symbol = 'BTCUSD';},
    x => {x.quotes!.execution.price = NaN;},
  ];
  for (const change of changes) {const x = bridgeFixture(); change(x); denied(x, 'QUOTE_BINDING_MISMATCH');}
});

test('stale, future, expired or noncontemporaneous quotes cannot justify basis', () => {
  const changes: Array<(x: AiAccountAssetEligibilityInput) => void> = [
    x => {x.quotes!.source.observedAt = at(-10001);},
    x => {x.quotes!.execution.observedAt = at(1);},
    x => {x.quotes!.execution.expiresAt = at(0);},
    x => {x.quotes!.execution.observedAt = at(-7000);},
  ];
  for (const change of changes) {const x = bridgeFixture(); change(x); denied(x, 'QUOTE_EVIDENCE_STALE');}
});

test('Spot-to-CFD uses its verified broker alias and an explicit current currency conversion', () => {
  const x = bridgeFixture(), r = x.providerReceipt!;
  x.account!.provider = 'MT5_PROP'; x.account!.environment = 'DEMO';
  r.provider = 'MT5_PROP'; r.environment = 'DEMO'; r.executionInstrumentType = 'CRYPTO_CFD'; r.providerSymbol = 'BTCUSD.pro';
  r.quoteComparison = {sourceCurrency: 'USDT', executionCurrency: 'USD',
    executionIdentity: 'fixture:paired-mt5:quote', executionPriceBasis: 'Fixture broker midpoint'};
  approveMappedQuotes(x, 20);
  const q = x.quotes!; q.execution.price = 100;
  denied(x, 'QUOTE_CONVERSION_REQUIRED');
  q.conversion = {verified: true, sourceReference: 'fixture:verified-usdt-usd', fromCurrency: 'USDT', toCurrency: 'USD',
    rate: 0.999, observedAt: at(-900), expiresAt: at(5000)};
  assert.equal(resolveAiAccountAssetEligibility(x).eligible, true);
  q.conversion.rate = 0; denied(x, 'QUOTE_CONVERSION_REQUIRED');
  q.conversion.rate = 0.999; q.conversion.observedAt = at(-20000); denied(x, 'QUOTE_CONVERSION_REQUIRED');
});

function forexFixture(): AiAccountAssetEligibilityInput {
  const x = fixture();
  x.candidate.market = 'forex'; x.candidate.symbol = 'EURUSD'; x.candidate.sourceSymbol = 'EUR_USD';
  x.candidate.source = {source: 'SIGNAL_FOREX_READER', provider: 'FIXTURE_FOREX_READER', identity: 'fixture:forex-reader',
    priceBasis: 'Fixture completed source price', instrumentType: 'FIXTURE_FOREX_INSTRUMENT'};
  x.ownerWatched = [{market: 'forex', symbol: 'EURUSD'}]; x.account!.provider = 'MT5_PROP';
  x.program!.assets = [{market: 'FOREX', symbol: 'EURUSD', source_symbol: 'EUR_USD', source: 'SIGNAL_FOREX_READER', feed_state: 'CONFIGURED'}];
  Object.assign(x.providerReceipt!, {market: 'forex', symbol: 'EURUSD', sourceSymbol: 'EUR_USD', source: {...x.candidate.source},
    provider: 'MT5_PROP', providerSymbol: 'EURUSD.pro', executionInstrumentType: 'FIXTURE_FOREX_INSTRUMENT',
    quoteComparison: {sourceCurrency: 'USD', executionCurrency: 'USD', executionIdentity: 'fixture:mt5:eurusd', executionPriceBasis: 'Fixture broker midpoint'}});
  return x;
}
test('same-kind Forex still requires an approved price-domain mapping and fresh broker comparison', () => {
  const x = forexFixture(); denied(x, 'SOURCE_BRIDGE_APPROVAL_REQUIRED');
  approveMappedQuotes(x);
  x.quotes!.source.price = 1.1; x.quotes!.execution.price = 1.1001;
  assert.equal(resolveAiAccountAssetEligibility(x).eligible, true);
  const noQuotes = structuredClone(x); noQuotes.quotes = null; denied(noQuotes, 'QUOTE_EVIDENCE_REQUIRED');
  x.quotes!.execution.price = 1.12; denied(x, 'BASIS_LIMIT_EXCEEDED');
  x.quotes!.execution.price = 1.1001; x.account!.executionSourceMapping!.executionIdentity = 'fixture:wrong-terminal';
  denied(x, 'SOURCE_BRIDGE_INVALID');
  x.account!.executionSourceMapping!.executionIdentity = 'fixture:mt5:eurusd';
  x.providerReceipt!.executionInstrumentType = 'DIFFERENT_FOREX_INSTRUMENT'; denied(x, 'SOURCE_BRIDGE_INVALID');
});

test('Binance USDM-to-Bybit same-kind perpetual mapping cannot bypass fresh basis checks', () => {
  const x = bridgeFixture();
  x.candidate.source.source = 'BINANCE_USDM_KLINES'; x.candidate.source.instrumentType = 'USDT_PERPETUAL';
  x.candidate.source.identity = 'fixture:binance:usdm'; x.candidate.source.priceBasis = 'Fixture Binance perpetual midpoint';
  x.program!.assets![0].source = 'BINANCE_USDM_KLINES';
  x.account!.provider = 'BYBIT'; x.providerReceipt!.provider = 'BYBIT'; x.providerReceipt!.source = {...x.candidate.source};
  x.providerReceipt!.quoteComparison!.executionIdentity = 'fixture:bybit:linear'; x.providerReceipt!.quoteComparison!.executionPriceBasis = 'Fixture Bybit perpetual midpoint';
  x.account!.executionSourceMapping = null; x.quotes = null; denied(x, 'SOURCE_BRIDGE_APPROVAL_REQUIRED');
  approveMappedQuotes(x); assert.equal(resolveAiAccountAssetEligibility(x).eligible, true);
  x.quotes = null; denied(x, 'QUOTE_EVIDENCE_REQUIRED');
  approveMappedQuotes(x); x.quotes!.execution.price = 101; denied(x, 'BASIS_LIMIT_EXCEEDED');
  approveMappedQuotes(x); x.quotes!.execution.observedAt = at(-10001); denied(x, 'QUOTE_EVIDENCE_STALE');
  // The general mapping does not permit an unapproved derivative-to-CFD conversion.
  x.account!.provider = 'MT5_PROP'; x.providerReceipt!.provider = 'MT5_PROP'; x.providerReceipt!.executionInstrumentType = 'CRYPTO_CFD';
  approveMappedQuotes(x); denied(x, 'SOURCE_BRIDGE_INVALID');
});

test('same price domain requires explicit nonempty comparison metadata', () => {
  const missing = fixture(); missing.providerReceipt!.quoteComparison = null; denied(missing, 'PROVIDER_PRICE_DOMAIN_UNVERIFIED');
  const empty = fixture(); empty.providerReceipt!.quoteComparison!.executionIdentity = ''; denied(empty, 'PROVIDER_PRICE_DOMAIN_UNVERIFIED');
  const different = fixture(); different.providerReceipt!.quoteComparison!.executionIdentity = 'fixture:different-price-domain'; denied(different, 'SOURCE_BRIDGE_APPROVAL_REQUIRED');
});

test('structural Forex identity never accepts known crypto instrument kinds', () => {
  for (const kind of ['SPOT', 'USDT_PERPETUAL', 'CRYPTO_CFD']) {
    const source = forexFixture(); source.candidate.source.instrumentType = kind; denied(source, 'CANDIDATE_INVALID');
    const target = forexFixture(); target.providerReceipt!.executionInstrumentType = kind; denied(target, 'PROVIDER_INSTRUMENT_UNVERIFIED');
  }
});

test('paused AI source blocks another entry from an ACTIVE plan without changing its existing lifecycle', () => {
  const x = fixture(); Object.assign(x.candidate, {state: 'ACTIVE', recordedManagement: {stop: 100, tp1: 120}});
  x.account!.enabled = false;
  const before = structuredClone(x); deepFreeze(x); denied(x, 'ACCOUNT_AI_ENTRIES_PAUSED'); assert.deepEqual(x, before);
});

test('only explicit NEW_ENTRY requests are evaluated and malformed inputs fail closed', () => {
  const wrongPurpose = {...fixture(), purpose: 'MANAGE_POSITION'} as unknown as AiAccountAssetEligibilityInput;
  denied(wrongPurpose, 'INPUT_INVALID');
  const badClock = fixture(); badClock.now = NaN; denied(badClock, 'INPUT_INVALID');
  const noFreshness = fixture(); noFreshness.freshness.quoteMaxAgeMs = 0; denied(noFreshness, 'INPUT_INVALID');
  const missingSource = fixture(); (missingSource.candidate as unknown as {source: unknown}).source = null; denied(missingSource, 'CANDIDATE_INVALID');
  const scalpFrame = fixture(); scalpFrame.candidate.track = 'SCALP'; scalpFrame.candidate.timeframe = '1h'; denied(scalpFrame, 'CANDIDATE_INVALID');
  const intradayFrame = fixture(); intradayFrame.candidate.timeframe = '5m'; denied(intradayFrame, 'CANDIDATE_INVALID');
  const malformedKind = fixture(); malformedKind.candidate.management.tp1Fraction = 1; denied(malformedKind, 'CANDIDATE_INVALID');
});

test('multiple restrictions remain visible without mutating policy, receipts or prices', () => {
  const x = bridgeFixture(); x.ownerWatched = []; x.program!.intraday_enabled = false;
  x.account!.assetSelection = {mode: 'ALLOWLIST', symbols: []}; x.providerReceipt!.rulesAllowed = false;
  const before = structuredClone(x); deepFreeze(x);
  const result = resolveAiAccountAssetEligibility(x);
  for (const reason of ['OWNER_ASSET_NOT_WATCHED', 'AI_HORIZON_DISABLED', 'ACCOUNT_ASSET_NOT_ALLOWED', 'PROVIDER_RULES_DENY_ASSET']) assert.ok(result.reasons.includes(reason as AiAssetEligibilityReason));
  assert.deepEqual(x, before); assert.equal(result.executionAuthorized, false);
});

test('swing requires its own switch and a native Bybit holding contract',()=>{
 const x=fixture();
 Object.assign(x.candidate,{track:'SWING',timeframe:'1h',maxHoldBars:48});
 Object.assign(x.candidate.source,{provider:'BYBIT',source:'BYBIT_LINEAR_KLINES',instrumentType:'USDT_PERPETUAL'});
 Object.assign(x.providerReceipt!,{provider:'BYBIT',source:x.candidate.source,executionInstrumentType:'USDT_PERPETUAL'});
 x.program!.assets![0].source='BYBIT_LINEAR_KLINES';
 x.account!.provider='BYBIT';
 denied(x,'AI_HORIZON_DISABLED');
 x.program!.swing_enabled=true;
 x.program!.intraday_enabled=false;
 denied(x,'PROVIDER_HOLDING_HORIZON_UNSUPPORTED');
 x.providerReceipt!.management!.maximumHoldingSeconds=259200;
 assert.deepEqual(resolveAiAccountAssetEligibility(x).reasons,[]);
});
