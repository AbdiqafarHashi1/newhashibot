import {attachInternalDemoFixture} from '../operations/support/internalDemoFixture';
import test from 'node:test';
import assert from 'node:assert/strict';
import { observedAiBybitWallet, observedAiCryptoPositions, classifyAiCryptoOrders, deriveCryptoAiNativeLedger, verifiedAiBaselineCredit, verifiedAiBinanceCurrentCredit, readAiCryptoNativeInputs, type AiCryptoNativeInputs } from '../../supabase/functions/_shared/crypto-ai-objective-evidence.ts';
import { assembleFlatBybitEvidence } from '../../supabase/functions/_shared/automatic-bybit-policy-evidence.ts';
import { assembleFlatBinanceEvidence } from '../../supabase/functions/_shared/automatic-crypto-policy-evidence.ts';
import { DEFAULT_BYBIT_PERSONAL_POLICY, DEFAULT_BINANCE_PERSONAL_POLICY, DEFAULT_BYBIT_PROP_EVALUATION_POLICY, DEFAULT_BYBIT_PROP_FUNDED_POLICY, DEFAULT_BYBIT_PROP_INSTANT_POLICY } from '../../supabase/functions/_shared/account-execution-brain/contracts.ts';
import { evaluatePersonalCapitalEnvelope } from '../../supabase/functions/_shared/personal-capital-envelope.ts';
import { deriveAccountObjectiveEvidence } from '../../supabase/functions/_shared/account-objective-evidence.ts';
import { deriveMt5AiNativeLedger, observedMt5AiCosts, observedMt5AiManagement } from '../../supabase/functions/_shared/mt5-ai-objective-evidence.ts';
import { parseUsdtUsdTrade, createUsdtUsdConversionReader, observedUsdUsdtRate } from '../../supabase/functions/_shared/usdt-usd-conversion.ts';
import {buildCell47AccountSelection} from '../../supabase/functions/_shared/prop-account-profile.ts';
import {HYRO_INSTANT_PRESET,HYRO_INSTANT_PROGRAM,HYRO_INSTANT_VERSION,reviewHyroInstant} from '../../supabase/functions/_shared/hyro-instant-program.ts';
import {CFT_BYBIT_PROGRAM,AI_EXCHANGE_PROP_BUNDLE} from '../../supabase/functions/_shared/crypto-prop-program-binding.ts';

const AT = '2026-12-14T12:00:15.000Z', NOW = Date.parse('2026-12-14T12:00:20.000Z'), BASE = '2026-12-01T00:00:00.000Z';
function fixture(provider: 'BYBIT' | 'BINANCE' = 'BYBIT'): any {
  const policy = provider === 'BYBIT' ? DEFAULT_BYBIT_PERSONAL_POLICY : DEFAULT_BINANCE_PERSONAL_POLICY, environment = provider === 'BYBIT' ? 'demo' : 'testnet';
  const scope = { accountId: 'account-a', customerId: 'customer-a', accountType: 'PERSONAL', provider, environment: environment.toUpperCase(), accountCurrency: 'USDT', accountPolicyVersion: policy.policy_version, capitalPolicyVersion: 3 };
  const approval = { scope, approvalId: 'capital-approval-3', approvedBy: 'actual-owner', approvedAt: BASE, baselineId: 'actual-flat-snapshot-1', baselineAt: BASE, baselineCashBalanceAmount: 1000, approvedPrincipalAmount: 1000, riskPerTradePct: 0.5, profitReinvestmentFraction: 0.5, maximumTradingCapitalAmount: 10000, hardPerTradeRiskAmount: 100, hardPortfolioRiskAmount: 100, hardDailyLossAmount: 100, maximumMarginUtilizationPct: 50, minimumFreeMarginReservePct: 20, maximumCryptoLeverage: 10, maximumGrossExposureMultiple: 10, maximumConcurrentPositions: 4 };
  const account = { id: scope.accountId, customer_id: scope.customerId, account_id: 'native-a', provider_account_identity: 'native-a', execution_instance_id: 'instance-a', credential_ref: 'secret-reference', provider: provider.toLowerCase(), environment, account_mode: 'PERSONAL', policy_profile_id: policy.policy_id, policy_version: policy.policy_version,
    policy_overrides: { ai_execution: { schema: 'ai-execution-account/v1', source: 'AI_ONLY', version: 2, enabled: true, market: 'crypto', objective: 'PERSONAL_GROWTH', harvest_mode: 'PERCENT_TARGET', harvest_target_pct: 5, asset_selection: { mode: 'INHERIT_SHARED' }, source_mappings: [], personal_capital: approval },
      provider_credit_confirmation: { verified: true, execution_account_id: scope.accountId, customer_id: scope.customerId, provider_account_identity: 'native-a', policy_version: policy.policy_version, baseline_id: approval.baselineId, baseline_at: BASE, baseline_credit_amount: 0, source_reference: 'fixture-provider-statement', verified_by: 'actual-owner', verified_at: BASE } } };
  const position = provider === 'BYBIT' ? { symbol: 'BTCUSDT', size: '1', side: 'Buy', positionIdx: 0, entryPrice: '100', markPrice: '100', unrealisedPnl: '0', updatedTime: String(Date.parse(AT) - 1000), leverage: '10', riskLimitValue: '1000000' } : { symbol: 'BTCUSDT', positionAmt: '1', positionSide: 'BOTH', entryPrice: '100', markPrice: '100', unRealizedProfit: '0', updateTime: Date.parse(AT) - 1000, leverage: '10', marginType: 'isolated', maxNotionalValue: '1000000' };
  const stop = provider === 'BYBIT' ? { orderId: 'stop-1', symbol: 'BTCUSDT', orderType: 'Market', stopOrderType: 'StopLoss', side: 'Sell', qty: '1', triggerPrice: '90', reduceOnly: true, closeOnTrigger: true, orderStatus: 'Untriggered' } : { algoId: 'stop-1', symbol: 'BTCUSDT', type: 'STOP_MARKET', side: 'SELL', quantity: '1', stopPrice: '90', reduceOnly: true, status: 'NEW' };
  const raw = provider === 'BYBIT' ? { flat_verified: false, positions: [position], open_orders: [stop], account_currency: 'USD', account_wallet_balance: 990, account_equity: 990, trading_available_balance: 970.2, account_initial_margin: 19.8, account_unrealized_pnl: 0, wallet: { list: [{ accountType: 'UNIFIED', coin: [{ coin: 'USDT', equity: '1000', walletBalance: '1000', usdValue: '990', unrealisedPnl: '0', borrowAmount: '0', spotBorrow: '0', bonus: '0' }] }] } } : { flat_verified: false, open_binance_positions: [position], open_binance_orders: [stop], provider_position_risk: [position], multi_assets_margin: false, provider_account_currency: 'USDT', account_total_wallet_balance: 1000, account_total_margin_balance: 1000, account_available_balance: 980, account_initial_margin: 20 };
  const proof = { id: 'native-snapshot-42', customer_id: account.customer_id, account_id: account.account_id, execution_instance_id: account.execution_instance_id, credential_ref: account.credential_ref, provider: account.provider, environment, monitor_status: 'healthy', observed_at: AT, account_state: raw };
  const tracking = { execution_account_id: account.id, customer_id: account.customer_id, currency: 'USDT', continuity_state: 'OBSERVED', inception_at: BASE, initial_balance: 1000, total_peak_equity: 1000, daily_starting_balance: 1000, daily_peak_equity: 1000, last_observed_at: AT };
  const nativeAi: AiCryptoNativeInputs = { quote: { price: 100, bid: 99.9, ask: 100.1, observedAt: AT, identity: `${provider}:${environment}:BTCUSDT:USDT_PERPETUAL`, priceBasis: 'BID_ASK', instrumentType: 'USDT_PERPETUAL', quoteCurrency: 'USDT' }, cost: { receiptId: 'signed-fee-42', observedAt: AT, costPerQuantity: 0.2, minimumClosingQuantity: 0.01, minimumClosingNotionalAmount: 5, minimumLeverage: 1, leverageStep: 1, bracketMaximumLeverage: 20, bracketMaximumNotionalAmount: 1000000, marginEvidenceId: 'native-bracket-42', source: 'FIXTURE_NATIVE_FEE_AND_QUOTE', sourceIds: ['native-fee-response-1'] }, costsBySymbol: { BTCUSDT: 0.2 }, transactions: [], executions: [], historyFrom: BASE, historyThrough: AT, conversion: parseUsdtUsdTrade({ error: [], result: { USDTZUSD: [['0.99', '1', Date.parse(AT) / 1000, 'b', 'l', '', 42]], last: '42' } }, NOW), feeRows: [] };
  return { account, policy, proof, tracking, nativeAi, trackedOrders: [{ symbol: 'BTCUSDT', sl_order_id: 'stop-1' }], symbol: 'BTCUSDT', recentRuntimeFailures: 0,
    instrument: { symbol: 'BTCUSDT', status: 'Trading', contractType: 'LinearPerpetual', quoteCoin: 'USDT', settleCoin: 'USDT', fundingInterval:480, lotSizeFilter: { qtyStep: '.01', minOrderQty: '.01', maxMktOrderQty: '100', minNotionalValue: '5' }, priceFilter: { tickSize: '.1' }, leverageFilter: { minLeverage: '1', maxLeverage: '100', leverageStep: '1' } }, position, accountInfo: { marginMode: 'REGULAR_MARGIN' },
    symbolRule: { provider: 'binance', environment, symbol: 'BTCUSDT', status: 'TRADING', last_synced_at: AT, raw_exchange_info: { quoteAsset: 'USDT', contractType: 'PERPETUAL', filters: [{ filterType: 'MARKET_LOT_SIZE', stepSize: '.01', minQty: '.01', maxQty: '100' }, { filterType: 'PRICE_FILTER', tickSize: '.1' }, { filterType: 'MIN_NOTIONAL', notional: '5' }] } } };
}

test('native Bybit equity and risk retain USDT units through an actual non-parity wallet valuation', () => {
  const x = fixture(), v = observedAiBybitWallet(x.proof.account_state); assert.equal(v.balance, 1000); assert.equal(v.equity, 1000); assert.equal(v.accountToUsdRate, 0.99); assert.equal(v.usedMargin, 20); assert.equal(v.freeMargin, 980);
  x.proof.account_state.wallet.list[0].coin[0].borrowAmount = '1'; assert.throws(() => observedAiBybitWallet(x.proof.account_state), /UNBORROWED/);
});
test('borrow, mixed collateral and absent native financial fields never become a flat or healthy wallet', () => {
  for (const mutate of [(r: any) => delete r.wallet.list[0].coin[0].spotBorrow, (r: any) => r.wallet.list[0].coin[0].equity = '', (r: any) => r.wallet.list[0].coin.push({ coin: 'BTC', equity: '1', walletBalance: '1', usdValue: '100', borrowAmount: '0' }), (r: any) => r.account_equity = 1000]) { const x = fixture(); mutate(x.proof.account_state); assert.throws(() => observedAiBybitWallet(x.proof.account_state)); }
});
test('complete native inventory distinguishes tracked protection from queued and unknown orders', () => {
  const x = fixture(), orders = x.proof.account_state.open_orders;
  const known = classifyAiCryptoOrders(orders, x.trackedOrders, 'BYBIT'); assert.deepEqual(known, { total: 1, pendingEntries: 0, protection: 1, pendingEntryOrders: 0, unrecognizedOrders: 0 });
  orders.push({ orderId: 'entry-2', symbol: 'ETHUSDT', side: 'Buy', orderType: 'Market', reduceOnly: false, orderStatus: 'New' });
  const queued = classifyAiCryptoOrders(orders, x.trackedOrders, 'BYBIT'); assert.equal(queued.pendingEntryOrders, 1); assert.equal(queued.total, 2);
  orders[0].orderId = 'foreign-stop'; const unknown = classifyAiCryptoOrders(orders, x.trackedOrders, 'BYBIT'); assert.equal(unknown.unrecognizedOrders, 1);
});
test('open position risk uses actual native stop coverage and evidenced exit costs', () => {
  for (const provider of ['BYBIT', 'BINANCE'] as const) { const x = fixture(provider), raw = x.proof.account_state;
    const positions = observedAiCryptoPositions({ provider, positions: raw.positions ?? raw.open_binance_positions, orders: raw.open_orders ?? raw.open_binance_orders, tracked: x.trackedOrders, observedAt: AT, equity: 1000, quoteConversion: 1, costsBySymbol: x.nativeAi.costsBySymbol });
    assert.equal(positions.length, 1); assert.equal(positions[0].open_risk_amount, 10.2); assert.equal(positions[0].stop_loss, 90);
    assert.throws(() => observedAiCryptoPositions({ provider, positions: raw.positions ?? raw.open_binance_positions, orders: [], tracked: x.trackedOrders, observedAt: AT, equity: 1000, quoteConversion: 1, costsBySymbol: x.nativeAi.costsBySymbol }), /NATIVE_STOP/);
  }
});
test('actual Bybit producer supports an already-protected Personal position without reporting flat or USD profit', () => {
  const x = fixture(), r = assembleFlatBybitEvidence(x, NOW); assert.ok('ai_evidence' in r);
  assert.equal(r.account_context.open_positions.length, 1); assert.equal(r.account_context.balance, 1000); assert.equal(r.contract_specification.account_currency, 'USDT'); assert.equal(r.pending_orders, 1);
  assert.equal(r.ai_evidence?.pendingEntryOrders, 0); assert.equal(r.ai_evidence?.unrecognizedOrders, 0); assert.equal(deriveAccountObjectiveEvidence(r.ai_evidence!.objective, new Date(NOW).toISOString()).state, 'VERIFIED');
  const capital = evaluatePersonalCapitalEnvelope(r.ai_evidence!.personalCapital, NOW); assert.equal(capital.status, 'PROPOSED'); assert.equal(capital.budget?.eligibleCapitalUsd, 990);
});
test('actual Bybit producer retains verified P1, P2 and Funded programmes with their canonical policy and native baseline', () => {
  for(const phase of ['PHASE_1','PHASE_2','FUNDED'] as const){
    const x=fixture(),funded=phase==='FUNDED',revision='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    x.policy=funded?DEFAULT_BYBIT_PROP_FUNDED_POLICY:DEFAULT_BYBIT_PROP_EVALUATION_POLICY;
    Object.assign(x.account,{account_mode:funded?'PROP_FUNDED':'PROP_EVALUATION',policy_profile_id:x.policy.policy_id,policy_version:x.policy.policy_version});
    const owner=x.account.policy_overrides.ai_execution;Object.assign(owner,{objective:'PROP_TWO_STEP',personal_capital:null});
    const rules={...buildCell47AccountSelection(x.account,'HYRO_BYBIT_2STEP',phase,1000),execution_account_id:x.account.id,customer_id:x.account.customer_id,policy_version:x.account.policy_version,profile_revision:revision,approved_by:'authenticated-admin',approved_at:BASE};
    x.account.policy_overrides.approved_prop_rules=rules;
    owner.program_terms={schema:'ai-execution-program-terms/v1',sourceReference:'https://provider.example/fixture-purchased-contract',profileRevision:revision,phase,dailyLossPct:5,totalLossPct:10,targetPct:funded?null:phase==='PHASE_1'?8:5,minimumTradingDays:funded?0:3,tradingDayBasis:'ENTRY_DAY',profitableDayMinimumPct:null,newsTradingAllowed:true,weekendHoldingAllowed:true,accountId:x.account.id,customerId:x.account.customer_id,policyVersion:x.account.policy_version,accountCurrency:'USDT',verifiedBy:'authenticated-admin',verifiedAt:BASE};
    x.account.policy_overrides.provider_phase_confirmation={verified:true,execution_account_id:x.account.id,customer_id:x.account.customer_id,provider_account_identity:x.account.provider_account_identity,policy_version:x.account.policy_version,program_id:'HYRO_BYBIT_2STEP',program_version:revision,phase,reference:'actual-provider-phase',verified_by:'authenticated-admin',confirmed_at:BASE};
    if(funded)x.profitCycle={id:'actual-cycle',execution_account_id:x.account.id,customer_id:x.account.customer_id,cycle_number:1,baseline_balance:1000,baseline_observed_at:BASE};
    const r=assembleFlatBybitEvidence(x,NOW);assert.ok('ai_evidence' in r);const evidence=deriveAccountObjectiveEvidence(r.ai_evidence!.objective,new Date(NOW).toISOString());
    assert.equal(evidence.state,'VERIFIED',JSON.stringify(evidence.reasonCodes));assert.equal(r.ai_evidence!.personalCapital,null);assert.equal(r.ai_evidence!.objective.phase.phase,phase);assert.equal(r.ai_evidence!.objective.phase.startedAt,BASE);assert.equal(r.account_context.account_type,x.account.account_mode);
    owner.program_terms.profileRevision='stale-revision';const stale=assembleFlatBybitEvidence(x,NOW);assert.ok('ai_evidence' in stale);assert.equal(deriveAccountObjectiveEvidence(stale.ai_evidence!.objective,new Date(NOW).toISOString()).state,'WAIT');
  }
});
test('actual HYRO Instant producer uses the native Instant cycle and real provider review instead of a Personal policy', () => {
  const x=fixture(),revision='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';x.policy=DEFAULT_BYBIT_PROP_INSTANT_POLICY;
  Object.assign(x.account,{account_mode:'PROP_INSTANT',policy_profile_id:x.policy.policy_id,policy_version:x.policy.policy_version});Object.assign(x.account.policy_overrides.ai_execution,{objective:'PROP_INSTANT',personal_capital:null});
  x.account.policy_overrides.approved_prop_rules={...buildCell47AccountSelection(x.account,HYRO_INSTANT_PRESET,'FUNDED',1000),execution_account_id:x.account.id,customer_id:x.account.customer_id,policy_version:x.account.policy_version,profile_revision:revision,approved_by:'authenticated-admin',approved_at:BASE};
  x.account.policy_overrides.provider_phase_confirmation={verified:true,execution_account_id:x.account.id,customer_id:x.account.customer_id,provider_account_identity:x.account.provider_account_identity,policy_version:x.account.policy_version,program_id:HYRO_INSTANT_PROGRAM,program_version:HYRO_INSTANT_VERSION,phase:'INSTANT',reference:'actual-provider-contract',verified_by:'authenticated-admin',confirmed_at:BASE};
  x.profitCycle={id:'actual-hyro-cycle',cycle_number:1,baseline_balance:1000,baseline_observed_at:BASE};
  const evidence={binding:{execution_account_id:x.account.id,customer_id:x.account.customer_id,provider_account_identity:x.account.provider_account_identity,program_id:HYRO_INSTANT_PROGRAM,program_version:HYRO_INSTANT_VERSION,initial_balance:1000,currency:'USDT',issued_at:BASE,contract_reference:'actual-contract',contract_verified:true,automation_permission_reference:'actual-permission',automation_permission_verified:true,verified_at:BASE},execution_account_id:x.account.id,customer_id:x.account.customer_id,provider_account_identity:x.account.provider_account_identity,cycle_id:'actual-hyro-cycle',cycle_number:1,cycle_baseline_balance:1000,prior_payout_confirmed:false,withdrawal_reconciled:false,snapshot_id:'native-snapshot-42',observed_at:AT,now:new Date(NOW).toISOString(),currency:'USDT',balance:1000,equity:1000,provider_day:AT.slice(0,10),day_start_equity:1000,day_start_equity_verified:true,day_start_equity_reference:'real-day-equity',gross_notional:100,initial_margin:20,open_positions:1,open_orders:1,open_stop_risk_cash:10.2,history_complete:true,history_from:BASE,closed_positions:[],lifetime_position_loss_warning_count:0,lifetime_margin_warning_count:0,lifetime_notional_warning_count:0,margin_breach_latched:false,notional_breach_latched:false,provider_breach:false,objective_locked:false,profit_split:.8,reward_usd_per_usdt:.99,reward_conversion_verified:true,reward_conversion_observed_at:AT} as const;
  x.hyro={evidence,review:reviewHyroInstant(structuredClone(evidence) as any,{mode:'PERCENT_TARGET',targetPct:5})};assert.equal(x.hyro.review.entryAllowed,false);
  const r=assembleFlatBybitEvidence(x,NOW);assert.ok('ai_evidence' in r);const result=deriveAccountObjectiveEvidence(r.ai_evidence!.objective,new Date(NOW).toISOString());assert.equal(result.state,'VERIFIED',JSON.stringify(result.reasonCodes));assert.equal(r.ai_evidence!.objective.risk.providerEntryAllowed,true);assert.equal(r.ai_evidence!.objective.phase.cycleId,'actual-hyro-cycle');assert.equal(r.ai_evidence!.objective.phase.profileRevision,HYRO_INSTANT_VERSION);assert.equal(r.ai_evidence!.personalCapital,null);
  assert.equal(reviewHyroInstant(structuredClone(evidence) as any,{mode:'PERCENT_TARGET',targetPct:5},{nativeOrderCount:1,pendingEntryOrders:1,verifiedProtectionOrders:0}).entryAllowed,false);
  assert.equal(reviewHyroInstant(structuredClone(evidence) as any,{mode:'PERCENT_TARGET',targetPct:5},{nativeOrderCount:1,pendingEntryOrders:0,verifiedProtectionOrders:0}).state,'EVIDENCE_REQUIRED');
});

function cftBybit(phase:'PHASE_1'|'PHASE_2'|'FUNDED'='PHASE_1'){
 const x=fixture(),funded=phase==='FUNDED',revision='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 x.policy=funded?DEFAULT_BYBIT_PROP_FUNDED_POLICY:DEFAULT_BYBIT_PROP_EVALUATION_POLICY;
 Object.assign(x.account,{account_mode:funded?'PROP_FUNDED':'PROP_EVALUATION',policy_profile_id:x.policy.policy_id,policy_version:x.policy.policy_version});
 const a=x.account,owner=a.policy_overrides.ai_execution;Object.assign(owner,{objective:'PROP_TWO_STEP',personal_capital:null});
 a.policy_overrides.approved_prop_rules={schema_version:'ai-crypto-prop-account-rules/v1',bundle:AI_EXCHANGE_PROP_BUNDLE,firm_profile:CFT_BYBIT_PROGRAM,adapter:'BYBIT_API',source_policy:'AI_ONLY',account_stage:phase,initial_balance:1000,execution_account_id:a.id,customer_id:a.customer_id,policy_version:a.policy_version,profile_revision:revision,approved_by:'authenticated-admin',approved_at:BASE};
 owner.program_terms={schema:'ai-execution-program-terms/v1',sourceReference:'https://provider.example/fixture-cft-purchased-contract',profileRevision:revision,phase,dailyLossPct:5,totalLossPct:10,targetPct:funded?null:phase==='PHASE_1'?8:5,minimumTradingDays:3,tradingDayBasis:'ENTRY_DAY',profitableDayMinimumPct:null,newsTradingAllowed:true,weekendHoldingAllowed:true,accountId:a.id,customerId:a.customer_id,policyVersion:a.policy_version,accountCurrency:'USDT',verifiedBy:'authenticated-admin',verifiedAt:BASE,dailyResetUtcMinutes:5,tradingDayResetUtcMinutes:5,dailyLossBasis:'RESET_BALANCE'};
 a.policy_overrides.provider_phase_confirmation={verified:true,execution_account_id:a.id,customer_id:a.customer_id,provider_account_identity:a.provider_account_identity,policy_version:a.policy_version,program_id:CFT_BYBIT_PROGRAM,program_version:revision,phase,reference:'actual-provider-phase',verified_by:'authenticated-admin',confirmed_at:BASE};
 if(funded)x.profitCycle={id:'actual-cycle',execution_account_id:a.id,customer_id:a.customer_id,cycle_number:1,baseline_balance:1000,baseline_observed_at:BASE};
 const scope={executionAccountId:a.id,customerId:a.customer_id,provider:'BYBIT',environment:'DEMO',providerAccountId:a.account_id,providerAccountIdentity:a.provider_account_identity,executionInstanceId:a.execution_instance_id,credentialRef:a.credential_ref,accountPolicyVersion:a.policy_version,baselineId:'original-phase-or-cycle',baselineAt:BASE,baselineBalance:1000,currency:'USDT'};
 const archive={state:'READY',archiveId:'cft-native-archive',version:6,receiptId:'cft-native-interval',baselineAt:BASE,baselineBalance:1000,through:AT,reconciledThrough:AT,highWaterThrough:AT,eventCount:4,entryDayIds:['2026-12-14'],qualifyingDayIds:['2026-12-14'],tradingDayBasis:'ENTRY_DAY',totals:{netRealizedTradingProfitAmount:0,creditedTradingProfitAmount:0,depositsAmount:0,withdrawalsAmount:0,nonTradingAdjustmentsAmount:0,positiveNonTradingAdjustmentsAmount:0}};
 x.nativeAi.archivedLedger={scope,projection:archive};
 x.nativeAi.exchangePropDay={schema:'ai-exchange-prop-day-evidence/v1',programId:CFT_BYBIT_PROGRAM,scope,archiveId:archive.archiveId,archiveVersion:archive.version,receiptId:archive.receiptId,observedAt:AT,sourceReference:owner.program_terms.sourceReference,profileRevision:revision,programInitialBalance:1000,dailyResetUtcMinutes:5,tradingDayResetUtcMinutes:5,dailyLossBasis:'RESET_BALANCE',dailyLossPct:5,resetAt:'2026-12-14T00:05:00.000Z',resetBalance:1020,balance:1000,cashChangeSinceReset:-20,dailyFloorAmount:969,providerDayAtStart:'2026-11-30',providerDayAtObservation:'2026-12-14',entryDayIds:['2026-12-13'],qualifyingDayIds:['2026-12-13'],tradingDayBasis:'ENTRY_DAY'};
 // The old UTC tracker can have another daily peak. It must not redefine
 // CFT's fixed 00:05 reset or its independently verified day accounting.
 Object.assign(x.tracking,{daily_starting_balance:2000,daily_peak_equity:2000,total_peak_equity:2000});
 return x;
}
test('native CFT Bybit P1/P2/Funded uses exact reset balance and shifted trading days, preserving protected open positions',()=>{
 for(const phase of ['PHASE_1','PHASE_2','FUNDED'] as const){
  const x=cftBybit(phase),r=assembleFlatBybitEvidence(x,NOW);assert.ok('ai_evidence' in r);
  const result=deriveAccountObjectiveEvidence(r.ai_evidence!.objective,new Date(NOW).toISOString());
  assert.equal(result.state,'VERIFIED',JSON.stringify(result.reasonCodes));if(result.state!=='VERIFIED')throw Error('TEST_EXPECTED_VERIFIED');
  assert.equal(result.evidence.programId,CFT_BYBIT_PROGRAM);assert.equal(result.evidence.phase,phase);assert.equal(result.evidence.providerBreach,false);
  assert.equal(r.account_context.daily_drawdown.starting_balance,1020);assert.equal(r.account_context.daily_drawdown.peak_equity,1020);assert.equal(r.account_context.total_drawdown.high_water_mark,1000);
  assert.equal(result.evidence.dailyFloorAmount,980);assert.deepEqual(result.evidence.qualifyingDayIds,['2026-12-13']);assert.equal(result.evidence.currentProviderDay,'2026-12-14');
  assert.equal(r.ai_evidence!.pendingEntryOrders,0);assert.equal(r.account_context.open_positions.length,1);assert.equal(r.account_context.open_positions[0].stop_loss,90);
 }
});
test('CFT daily evidence cannot be omitted, borrowed from a stale frontier or silently use a raw UTC ledger',()=>{
 for(const mutate of [(x:any)=>delete x.nativeAi.exchangePropDay,(x:any)=>delete x.nativeAi.archivedLedger,(x:any)=>x.nativeAi.exchangePropDay.archiveVersion++,
  (x:any)=>x.nativeAi.exchangePropDay.scope.customerId='foreign',(x:any)=>x.nativeAi.exchangePropDay.dailyLossBasis='INITIAL_BALANCE',
  (x:any)=>x.nativeAi.exchangePropDay.dailyFloorAmount=900,(x:any)=>delete x.account.policy_overrides.ai_execution.program_terms.dailyResetUtcMinutes]){
  const x=cftBybit();mutate(x);assert.throws(()=>assembleFlatBybitEvidence(x,NOW));
 }
 const x=cftBybit(),r=assembleFlatBybitEvidence(x,NOW);assert.ok('ai_evidence' in r);const objective=r.ai_evidence!.objective;
 delete objective.risk.exchangePropDay;assert.deepEqual(deriveAccountObjectiveEvidence(objective,new Date(NOW).toISOString()).reasonCodes,['ACCOUNT_OBJECTIVE_EXCHANGE_RESET_EVIDENCE_REQUIRED']);
});
test('an actual provider reset floor remains a hard floor even if an internal policy is looser',()=>{
 const x=cftBybit();x.policy={...x.policy,max_daily_drawdown_pct:10};const r=assembleFlatBybitEvidence(x,NOW);assert.ok('ai_evidence' in r);
 assert.equal(r.ai_evidence!.objective.risk.dailyFloorAmount,969);
 r.ai_evidence!.objective.risk.dailyFloorAmount=950;assert.deepEqual(deriveAccountObjectiveEvidence(r.ai_evidence!.objective,new Date(NOW).toISOString()).reasonCodes,['ACCOUNT_OBJECTIVE_EXCHANGE_RESET_EVIDENCE_REQUIRED']);
});
test('actual Binance producer supports protected positions and uses current public USD conversion', () => {
  const x = fixture('BINANCE'), r = assembleFlatBinanceEvidence(x, NOW); assert.ok('ai_evidence' in r); assert.equal(r.account_context.open_positions.length, 1); assert.equal(r.pending_orders, 1); assert.equal(r.ai_evidence?.pendingEntryOrders, 0); assert.equal(r.ai_evidence?.personalCapital?.snapshot.accountToUsdRate, 0.99);
  assert.equal(evaluatePersonalCapitalEnvelope(r.ai_evidence!.personalCapital, NOW).status, 'PROPOSED');
});
test('an AI prop label cannot route a Binance Personal snapshot through fabricated official rules', () => {
  const x = fixture('BINANCE'); x.account.account_mode = 'PROP_EVALUATION'; assert.throws(() => assembleFlatBinanceEvidence(x, NOW), /VERIFIED_PERSONAL_PROGRAM/);
});
test('missing or foreign baseline credit confirmation cannot silently mean zero', () => {
  for (const mutate of [(x: any) => delete x.account.policy_overrides.provider_credit_confirmation, (x: any) => x.account.policy_overrides.provider_credit_confirmation.customer_id = 'foreign', (x: any) => x.account.policy_overrides.provider_credit_confirmation.baseline_at = AT, (x: any) => x.account.policy_overrides.provider_credit_confirmation.policy_version = 'old', (x: any) => delete x.account.policy_overrides.provider_credit_confirmation.baseline_credit_amount]) { const x = fixture('BINANCE'); mutate(x); assert.throws(() => verifiedAiBaselineCredit(x.account, NOW), /BASELINE_CREDIT/); }
});
test('positive credit adjustments are summed before netting and never reinvested as trading profit', () => {
  const x = fixture('BINANCE'); x.nativeAi.transactions = [{ tranId: 1, incomeType: 'WELCOME_BONUS', asset: 'USDT', time: Date.parse(AT) - 2, income: '100' }, { tranId: 2, incomeType: 'API_REBATE', asset: 'USDT', time: Date.parse(AT) - 1, income: '-100' }];
  const ledger = deriveCryptoAiNativeLedger({ account: x.account, native: x.nativeAi, balance: 1000, baselineBalance: 1000, snapshotId: 'native-snapshot-42' });
  assert.equal(ledger.nonTradingAdjustmentsAmount, 0); assert.equal(ledger.positiveNonTradingAdjustmentsAmount, 100); assert.equal(verifiedAiBinanceCurrentCredit(x.account, ledger, NOW), 100);
  const r = assembleFlatBinanceEvidence(x, NOW); assert.ok('ai_evidence' in r); const budget = evaluatePersonalCapitalEnvelope(r.ai_evidence!.personalCapital, NOW);
  assert.equal(budget.status, 'PROPOSED'); assert.equal(budget.budget?.eligibleCapitalAmount, 900); assert.equal(budget.budget?.reinvestedProfitAmount, 0);
});
test('unknown adjustments, duplicate native IDs, foreign units and balance mismatch hold accounting', () => {
  for (const mutate of [(x: any) => x.nativeAi.transactions.push({ tranId: 1, incomeType: 'UNKNOWN', asset: 'USDT', time: Date.parse(AT) - 1, income: '0' }), (x: any) => { const row = { tranId: 1, incomeType: 'COMMISSION', asset: 'USDT', time: Date.parse(AT) - 1, income: '0' }; x.nativeAi.transactions.push(row, row); }, (x: any) => x.nativeAi.transactions.push({ tranId: 1, incomeType: 'COMMISSION', asset: 'USD', time: Date.parse(AT) - 1, income: '0' })]) {
    const x = fixture('BINANCE'); mutate(x); assert.throws(() => deriveCryptoAiNativeLedger({ account: x.account, native: x.nativeAi, balance: 1000, baselineBalance: 1000, snapshotId: 's' }));
  }
  const x = fixture('BINANCE'); assert.throws(() => deriveCryptoAiNativeLedger({ account: x.account, native: x.nativeAi, balance: 1001, baselineBalance: 1000, snapshotId: 's' }), /BALANCE_RECONCILIATION/);
});
test('Bybit documented non-applicable blank funding is handled without accepting missing fee evidence', () => {
  const x = fixture(); x.nativeAi.transactions = [{ id: 'trade-1', type: 'TRADE', currency: 'USDT', transactionTime: String(Date.parse(AT) - 1), change: '-1', cashFlow: '0', funding: '', fee: '1' }];
  const ledger = deriveCryptoAiNativeLedger({ account: x.account, native: x.nativeAi, balance: 999, baselineBalance: 1000, snapshotId: 's' }); assert.equal(ledger.netRealizedTradingProfitAmount, -1);
  delete x.nativeAi.transactions[0].fee; assert.throws(() => deriveCryptoAiNativeLedger({ account: x.account, native: x.nativeAi, balance: 999, baselineBalance: 1000, snapshotId: 's' }));
});

function mt5(): any {
  const x = fixture(), account = structuredClone(x.account); account.provider = 'MT5_PERSONAL'; account.environment = 'DEMO'; account.provider_account_identity = 'terminal-id'; account.policy_overrides.ai_execution.market = 'forex';
  const approval = account.policy_overrides.ai_execution.personal_capital; Object.assign(approval.scope, { provider: 'MT5_PERSONAL', environment: 'DEMO', accountCurrency: 'USD' });
  const deal = { ticket: 1, symbol: 'EURUSD.a', type: 0, entry: 0, order: 11, time_msc: Date.parse(AT) - 5000, volume: 1, profit: 10, commission: -1, fee: -1, swap: 0 };
  const proof = { id: 'mt5-snapshot-42', owner_id: account.customer_id, account_id: 'terminal-id', captured_at: AT, currency: 'USD', balance: 1008, equity: 1058, terminal_authenticated: true, read_status: { history: true }, history: [deal, { ...deal, ticket: 2, type: 3, profit: 50, commission: 0, fee: 0 }], terminal_identity: { account_login: 77, account_server: 'broker-a', history_coverage: { from: BASE, to: AT }, ai_management: { schema: 'ai-execution-management/v1', version: '1', kinds: ['FULL_TARGET'], breakEven: true, maximumHoldingSeconds: 86400 } } };
  const row = { broker_symbol: 'EURUSD.a', canonical_symbol: 'EURUSD', tick_at: AT, bid: 1.1, ask: 1.1002, tick_size: 0.0001, tick_value: 10, volume_min: 0.01, volume_max: 100, contract_size: 100000, quote_to_account_conversion: 1, currency_profit: 'USD', margin_evidence: { schema: 'mt5-native-margin/v1', evidence_id: 'native-margin-42', account_id: 'terminal-id', account_login: 77, account_server: 'broker-a', account_currency: 'USD', leverage: 30, broker_symbol: 'EURUSD.a', reference_volume: 0.1, bid: 1.1, ask: 1.1002, buy_margin: 300, sell_margin: 310, observed_at: AT, tick_at: AT } };
  return { account, proof, tracking: x.tracking, row, context: { leverage: 30 } };
}
test('native MT5 ledger excludes credit from cash profit and retains actual fees and closed changes', () => {
  const x = mt5(), ledger = deriveMt5AiNativeLedger(x, NOW); assert.equal(ledger.netRealizedTradingProfitAmount, 8); assert.equal(ledger.nonTradingAdjustmentsAmount, 0); assert.equal(ledger.baselineBalance, 1000);
  x.proof.read_status.history = false; assert.throws(() => deriveMt5AiNativeLedger(x, NOW), /AUTHENTICATED_HISTORY/);
});
test('native MT5 margin uses actual order_calc_margin and historical costs, not an invented zero tariff', () => {
  const x = mt5(), r = observedMt5AiCosts(x, NOW); assert.equal(r.cost.providerCalculatedMarginPerQuantity, 3100); assert.ok(Math.abs(r.cost.costPerQuantity - 24) < 1e-8); assert.match(r.cost.source, /ESTIMATE/); assert.equal(r.quote.instrumentType, 'FOREX_CFD');
  x.proof.history = []; assert.throws(() => observedMt5AiCosts(x, NOW), /COST_ESTIMATE/);
});
test('native margin cannot be reused for another terminal, leverage or stale quote', () => {
  for (const mutate of [(x: any) => x.row.margin_evidence.account_login = 88, (x: any) => x.row.margin_evidence.account_currency = 'USDT', (x: any) => x.row.margin_evidence.leverage = 100, (x: any) => x.row.margin_evidence.tick_at = BASE, (x: any) => x.row.ask = 1.101]) { const x = mt5(); mutate(x); assert.throws(() => observedMt5AiCosts(x, NOW)); }
});
test('netting feature receipt advertises FULL_TARGET only; heartbeat cannot imply runner support', () => {
  const x = mt5(), m = observedMt5AiManagement(x.account, x.proof); assert.deepEqual(m?.kinds, ['FULL_TARGET']); delete x.proof.terminal_identity.ai_management; assert.equal(observedMt5AiManagement(x.account, x.proof), null);
});
test('USD conversion comes from exact current USD-quoted trade and supports explicit inversion', () => {
  const e = parseUsdtUsdTrade({ error: [], result: { USDTZUSD: [['0.99', '1', Date.parse(AT) / 1000, 'b', 'l', '', 91]], last: 'x' } }, NOW); assert.equal(observedUsdUsdtRate(e, 'USDT', 'USD', NOW), 0.99); assert.equal(observedUsdUsdtRate(e, 'USD', 'USDT', NOW), 1 / 0.99);
  assert.throws(() => observedUsdUsdtRate(e, 'USD', 'USDT', NOW + 30_001), /STALE/);
  for (const result of [{ BTCUSD: [['1', '1', NOW / 1000, 'b', 'l', '', 1]], last: 'x' }, { USDTZUSD: [['1', '1', NOW / 1000 - 31, 'b', 'l', '', 1]], last: 'x' }, { USDTZUSD: [['1', '1', NOW / 1000 + 1, 'b', 'l', '', 1]], last: 'x' }]) assert.throws(() => parseUsdtUsdTrade({ error: [], result }, NOW));
});
test('parallel accounts share one public conversion fetch, and failures never become parity', async () => {
  let calls = 0; const read = createUsdtUsdConversionReader(async () => { calls++; return Response.json({ error: [], result: { USDTZUSD: [['0.99', '1', Date.parse(AT) / 1000, 'b', 'l', '', 91]], last: 'x' } }); });
  const values = await Promise.all([read(NOW), read(NOW), read(NOW)]); assert.equal(calls, 1); assert.equal(values[0].rate, 0.99); await read(NOW + 1000); assert.equal(calls, 1);
  await assert.rejects(createUsdtUsdConversionReader(async () => new Response('', { status: 503 }))(NOW), /UNAVAILABLE/);
});

test('actual native reader signs exact account fee/history reads and rejects missing fee evidence', async () => {
  const x = fixture(), now = Date.now(), calls: string[] = []; x.account.policy_overrides.ai_execution.personal_capital.baselineAt = new Date(now - 3000).toISOString(); x.proof.observed_at = new Date(now - 1000).toISOString();
  const scope = { executionAccountId: x.account.id, customerId: x.account.customer_id, provider: 'BYBIT', environment: 'DEMO', providerAccountId: x.account.account_id,
    providerAccountIdentity: x.account.provider_account_identity, executionInstanceId: x.account.execution_instance_id, credentialRef: x.account.credential_ref,
    accountPolicyVersion: x.account.policy_version, baselineId: 'personal:actual-flat-snapshot-1', baselineAt: x.account.policy_overrides.ai_execution.personal_capital.baselineAt, baselineBalance: 1000, currency: 'USDT' };
  let archive: any = { state: 'MISSING', version: 0, baselineAt: scope.baselineAt, baselineBalance: 1000, through: scope.baselineAt };
  const db = { rpc: async (name: string, args: any) => {
    if (name === 'ai_native_ledger_scope') return { data: scope };
    if (name === 'ai_native_ledger_read') return { data: archive };
    if (name === 'ai_native_ledger_append') {
      assert.equal(args.p_expected_version, 0); assert.equal(args.p_batch.transactionsComplete, true); assert.equal(args.p_batch.executionsComplete, true); assert.deepEqual(args.p_batch.events, []);
      archive = { state: 'READY', coverageState: 'READY', archiveId: 'actual-ledger-archive', version: 1, receiptId: 'actual-ledger-interval', baselineAt: scope.baselineAt, baselineBalance: 1000,
        through: x.proof.observed_at, reconciledThrough: x.proof.observed_at, highWaterThrough: x.proof.observed_at, eventCount: 0, entryDayIds: [], qualifyingDayIds: [], tradingDayBasis: 'ENTRY_DAY',
        totals: { netRealizedTradingProfitAmount: 0, creditedTradingProfitAmount: 0, depositsAmount: 0, withdrawalsAmount: 0, nonTradingAdjustmentsAmount: 0, positiveNonTradingAdjustmentsAmount: 0 } };
      return { data: { ...archive, state: 'APPENDED' } };
    }
    assert.equal(name, 'resolve_execution_account_credentials'); assert.equal(args.p_customer_id, x.account.customer_id); assert.equal(args.p_credential_ref, x.account.credential_ref); return { data: { api_key: 'fixture-key', api_secret: 'fixture-secret' } };
  } };
  let missing = false;
  const request: typeof fetch = async (url, init) => {
    const u = new URL(String(url)); calls.push(u.pathname);
    if (u.host === 'api.kraken.com') return Response.json({ error: [], result: { USDTZUSD: [['0.99', '1', (now - 1000) / 1000, 'b', 'l', '', 42]], last: '42' } });
    assert.equal(u.origin, 'https://api-demo.bybit.com'); assert.equal(init?.method, 'GET'); assert.equal(init?.redirect, 'error'); assert.ok((init?.headers as Record<string, string>)['X-BAPI-SIGN']);
    let result: any;
    if (u.pathname.endsWith('/tickers')) result = { list: [{ symbol: u.searchParams.get('symbol'), bid1Price: '99.9', ask1Price: '100.1',bid1Size:'132.4',ask1Size:'26.7',fundingRate:'0.0001',nextFundingTime:String(now+3600000) }] };
    else if (u.pathname.endsWith('/fee-rate')) result = { list: [{ symbol: u.searchParams.get('symbol'), takerFeeRate: missing ? undefined : '0.0006' }] };
    else if (u.pathname.endsWith('/risk-limit')) result = { list: [{ symbol: 'BTCUSDT', riskLimitValue: '1000000', maxLeverage: '20' }] };
    else if (u.pathname.endsWith('/execution/list')&&!u.searchParams.has('startTime')) {
      assert.equal(u.searchParams.get('settleCoin'),'USDT');
      result={category:'linear',list:[{symbol:'ETHUSDT',execType:'Trade',isMaker:false,feeRate:'0.00055',execFee:'0.055',execValue:'100',feeCurrency:'USDT',execTime:String(now-5000)}]};
    }
    else if (u.pathname.endsWith('/transaction-log') || u.pathname.endsWith('/execution/list')) { assert.equal(u.searchParams.get('startTime'), String(now - 3000)); assert.equal(u.searchParams.get('endTime'), String(now - 1000)); result = { list: [], nextPageCursor: '' }; }
    else throw Error('UNEXPECTED_NATIVE_ENDPOINT');
    return Response.json({ retCode: 0, result, time: now - 500 });
  };
  const r = await readAiCryptoNativeInputs(db, x.account, 'BTCUSDT', x.proof, request,undefined,x.instrument); assert.ok(r.cost.costPerQuantity > 0.2); assert.equal(r.conversion?.rate, 0.99); assert.ok(calls.includes('/v5/account/transaction-log')); assert.ok(calls.includes('/v5/execution/list'));
  assert.deepEqual(r.cost.funding,{schema:'bybit-native-funding/v1',symbol:'BTCUSDT',observedAt:new Date(now-500).toISOString(),rate:0.0001,nextFundingAt:new Date(now+3600000).toISOString(),intervalMinutes:480});
  missing = true; await assert.rejects(readAiCryptoNativeInputs(db, x.account, 'BTCUSDT', x.proof, request,undefined,x.instrument), /TAKER_FEE/);
  const approval={schema:'ai-demo-signal-mirror/v1',mode:'SAMPLE_ALL_PUBLISHED',provider:'BYBIT',environment:'DEMO',
    accountId:x.account.id,customerId:x.account.customer_id,approvedBy:x.account.customer_id,approvedAt:BASE,reference:'test',
    aiSourceVersion:x.account.policy_overrides.ai_execution.version,providerAccountIdentity:x.account.provider_account_identity,accountPolicyVersion:x.account.policy_version};
  calls.length=0;
  const sample=await readAiCryptoNativeInputs(db,x.account,'BTCUSDT',x.proof,request,undefined,x.instrument,approval);
  assert.equal(sample.quote.bidSize,132.4);
  assert.equal(sample.quote.askSize,26.7);
  assert.ok(!('bidSize' in r.quote)&&!('askSize' in r.quote));
  assert.equal(sample.cost.source,'SIGNED_ACCOUNT_FEE_AND_NATIVE_BID_ASK');
  assert.equal(sample.conversion,null);
  assert.ok(sample.cost.sourceIds.some(s=>s.includes(':0.00055:budget:0.0006')));
  assert.ok(calls.includes('/v5/execution/list')&&!calls.includes('/v5/account/fee-rate')&&!calls.includes('/0/public/Trades'));
  await assert.rejects(readAiCryptoNativeInputs(db,x.account,'BTCUSDT',x.proof,request,undefined,x.instrument,{...approval,accountId:'wrong'}),/MIRROR_SCOPE/);
  missing=false;
  const symbols=['BTCUSDT',...Array.from({length:13},(_,i)=>`FIXTURE${i}USDT`)];
  x.proof.account_state.positions=symbols.map(symbol=>({symbol}));
  const expanded=await readAiCryptoNativeInputs(db,x.account,'BTCUSDT',x.proof,request,undefined,x.instrument);
  assert.deepEqual(Object.keys(expanded.costsBySymbol).sort(),symbols.sort(),'every position in the14-asset sampling roster receives native fees and quotes');
  assert.equal(expanded.feeRows.length,14);
  x.proof.account_state.positions=Array.from({length:25},(_,i)=>({symbol:`FIXTURE${i}USDT`}));
  await assert.rejects(readAiCryptoNativeInputs(db,x.account,'BTCUSDT',x.proof,request,undefined,x.instrument),/BOUNDED_CURRENT_POSITIONS_REQUIRED/);
});

function internalBybit(phase:'PHASE_1'|'PHASE_2'|'FUNDED'|'INSTANT'='PHASE_1'){
 const x=fixture();const attached=attachInternalDemoFixture(x.account,DEFAULT_BYBIT_PROP_EVALUATION_POLICY,phase,1000,BASE);x.policy=attached.policy;x.profitCycle=attached.cycle;return x;
}
test('ordinary Bybit demo evidence enforces internal Phase 1, Phase 2, Funded and Instant without provider confirmation',()=>{
 for(const phase of ['PHASE_1','PHASE_2','FUNDED','INSTANT'] as const){
  const x=internalBybit(phase),r=assembleFlatBybitEvidence(x,NOW);assert.ok('ai_evidence' in r);
  const o=r.ai_evidence!.objective,result=deriveAccountObjectiveEvidence(o,new Date(NOW).toISOString());
  assert.equal(result.state,'VERIFIED',JSON.stringify(result.reasonCodes));assert.equal(o.phase.providerConfirmed,false);assert.equal(o.phase.internalDemoConfirmed,true);assert.equal(o.program!.programTerms,null);assert.equal(o.phase.phase,phase);assert.equal(r.ai_evidence!.personalCapital,null);
  if(result.state==='VERIFIED'){assert.equal(result.evidence.sourceReference,'internal:hashibot-demo-prop/v1');assert.equal(result.evidence.providerRewardConfirmed,null);}
  assert.equal(r.account_context.total_drawdown.max_allowed_pct,phase==='INSTANT'?4.5:5);assert.equal(r.account_context.daily_drawdown.max_allowed_pct,phase==='INSTANT'?1.5:2);
 }
});
test('internal native evidence cannot become live, another provider, a real firm contract, or a fabricated provider confirmation',()=>{
 for(const mutate of [(x:any)=>{x.account.environment='live';x.proof.environment='live';},(x:any)=>x.account.customer_id='foreign',(x:any)=>x.account.policy_overrides.approved_prop_rules.firm_issued=true,(x:any)=>x.account.policy_overrides.approved_prop_rules.firm_profile='CFT_BYBIT_2STEP',(x:any)=>x.account.policy_overrides.approved_prop_rules.total_loss_cap_pct=99]){const x=internalBybit();mutate(x);assert.throws(()=>assembleFlatBybitEvidence(x,NOW),/INTERNAL_DEMO/);}
 const x=internalBybit();x.account.policy_overrides.internal_demo_phase.provider_confirmed=true;const r=assembleFlatBybitEvidence(x,NOW);assert.ok('ai_evidence' in r);assert.equal(deriveAccountObjectiveEvidence(r.ai_evidence!.objective,new Date(NOW).toISOString()).state,'WAIT');
});

test('one Bybit Personal budget compares Gold and crypto only for the approved owner demo, skips blocked or stale ranks and permits no trade',async()=>{
 const {packet}=await import('./gptFirst.fixtures.ts');
 const {opportunityPlansFromResponse}=await import('../../supabase/functions/_shared/ai-opportunity-generation.ts');
 const {aiOpportunityHash}=await import('../../supabase/functions/_shared/ai-opportunity-contract.ts');
 const {planAccountObjective}=await import('../../supabase/functions/_shared/account-objective-planner.ts');
 const {input,response}=await packet();
 const plans=await opportunityPlansFromResponse(input,response,Date.parse(input.asOf));
 const x=fixture(),snapshot=assembleFlatBybitEvidence(x,NOW);
 assert.ok('ai_evidence' in snapshot&&snapshot.ai_evidence);
 const native=snapshot.ai_evidence;
 const now=new Date(NOW).toISOString(),evidence=deriveAccountObjectiveEvidence(native.objective,now);
 assert.equal(evidence.state,'VERIFIED');
 const capital=evaluatePersonalCapitalEnvelope(native.personalCapital,NOW);
 const {scope,policy,snapshotId}=native.objective;
 const candidates=await Promise.all(plans.map(async(plan,i)=>{
  const symbol=i?'ETHUSDT':'XAUUSDT';
  plan.symbol=plan.sourceSymbol=symbol;
  plan.market=i?'crypto':'forex';
  Object.assign(plan.decision!,{entryKind:"IMMEDIATE",confirmedClose:plan.confirmation.price+.01});
  plan.entry.kind="CURRENT_QUOTE";
  plan.consumerProfile!.profileIds=[i?'PERSONAL_CRYPTO':'PERSONAL_FOREX'];
  plan.source.closedAt='2026-12-14T12:00:00.000Z';
  plan.provenance.generatedAt=AT;
  plan.decision!.rankExpiresAt=plan.expiresAt='2026-12-14T12:01:30.000Z';
  plan.provenance.planHash='';
  plan.provenance.planHash=await aiOpportunityHash(plan);
  return {plan,scope,signalId:plan.id,lifecycleState:'ACTIVE' as const,accountSnapshotId:snapshotId,observedAt:AT,
    providerEvidenceId:'fixture-quote',costEvidenceId:'fixture-cost',assetEligible:true,assetReasonCodes:[],
    preflight:{eligible:true,reasonCodes:[]},entryPrice:plan.confirmation.price+.01,proposedRiskAmount:1,
    minimumRiskAmount:.05,costRiskFraction:i ? .01 : .08,correlatedOpenRiskAmount:0,correlatedRiskLimitAmount:5,personalCapital:capital};
 }));
 const a=candidates[0],b=candidates[1];
 // A buyer's crypto-only policy cannot pull Gold into this account's budget.
 const buyer=await planAccountObjective({scope,policy,evidence,candidates,now});
 assert.equal(buyer.selectedOpportunityId,b.plan.id);
 assert.ok(buyer.decisions[0].reasonCodes.includes('ACCOUNT_OBJECTIVE_SCOPED_PROVIDER_COST_EVIDENCE_REQUIRED'));
 const {aiDemoSignalMirrorScope}=await import('../../supabase/functions/_shared/ai-demo-signal-mirror.ts');
 const demoSignalSampling=aiDemoSignalMirrorScope(x.account,{
   schema:'ai-demo-signal-mirror/v1',mode:'SAMPLE_ALL_PUBLISHED',provider:'BYBIT',environment:'DEMO',
   accountId:scope.accountId,customerId:scope.customerId,providerAccountIdentity:scope.providerAccountIdentity,
   accountPolicyVersion:scope.accountPolicyVersion,aiSourceVersion:scope.aiSourceVersion,
   approvedBy:scope.customerId,approvedAt:BASE,reference:'fixture-approval',
 },NOW);
 assert.ok(demoSignalSampling);
 const compare=(grant=demoSignalSampling)=>planAccountObjective({scope,policy,evidence,
   candidates:candidates.map(c=>({...c,demoSignalSampling:grant})),now});
 const wrongAccount=await compare({...demoSignalSampling,accountId:'another-account'});
 assert.equal(wrongAccount.selectedOpportunityId,b.plan.id);
 assert.ok(wrongAccount.decisions[0].reasonCodes.includes('ACCOUNT_OBJECTIVE_SCOPED_PROVIDER_COST_EVIDENCE_REQUIRED'));
 const first=await compare();
 assert.equal(first.selectedOpportunityId,a.plan.id,JSON.stringify(first.decisions.map(d=>d.reasonCodes)));
 a.assetEligible=false;
 assert.equal((await compare()).selectedOpportunityId,b.plan.id);
 a.assetEligible=true;
 a.plan.decision!.rankExpiresAt=now;
 a.plan.provenance.planHash='';
 a.plan.provenance.planHash=await aiOpportunityHash(a.plan);
 const stale=await compare();
 assert.equal(stale.selectedOpportunityId,b.plan.id);
 assert.ok(stale.decisions[0].reasonCodes.includes('AI_COMPARISON_EXPIRED'));
 b.correlatedOpenRiskAmount=b.correlatedRiskLimitAmount;
 assert.equal((await compare()).selectedOpportunityId,null);
});

test('Postgres UTC wire format reconciles to the exact archive instant, never a nearby credit baseline',()=>{
 const x=fixture('BINANCE'),a=x.account;
 a.policy_overrides.ai_execution.personal_capital.baselineAt=a.policy_overrides.provider_credit_confirmation.baseline_at=BASE.replace('.000Z','+00:00');
 x.tracking.last_observed_at=x.proof.observed_at=AT.replace('.000Z','+00:00');
 const r=assembleFlatBinanceEvidence(x,NOW);
 assert.ok('ai_evidence' in r);
 assert.equal(r.ai_evidence!.objective.ledger!.through,x.proof.observed_at);
 assert.equal(evaluatePersonalCapitalEnvelope(r.ai_evidence!.personalCapital,NOW).status,'PROPOSED');
 for(const delta of ['.001Z','.000001Z']){
  a.policy_overrides.ai_execution.personal_capital.baselineAt=a.policy_overrides.provider_credit_confirmation.baseline_at=BASE.replace('.000Z',delta);
  assert.throws(()=>assembleFlatBinanceEvidence(x,NOW),/COMPLETE_CREDIT_ADJUSTMENT_LEDGER_REQUIRED/);
 }
});

function protectedDemoInventory(){
  const x=fixture(), a=x.account, raw=x.proof.account_state;
  x.demoApproval={schema:'ai-demo-signal-mirror/v1',mode:'SAMPLE_ALL_PUBLISHED',accountId:a.id,customerId:a.customer_id,
    provider:'BYBIT',environment:'DEMO',providerAccountIdentity:a.provider_account_identity,accountPolicyVersion:a.policy_version,
    aiSourceVersion:a.policy_overrides.ai_execution.version,approvedBy:a.customer_id,approvedAt:BASE,reference:'fixture-approval'};
  const position={...raw.positions[0],symbol:'AVAXUSDT',avgPrice:'100',entryPrice:undefined};
  const stop={...raw.open_orders[0],symbol:position.symbol,stopOrderType:'Stop'};
  const orders=[stop,{...stop,orderId:'target-1',qty:'0.5',triggerPrice:'105'},{...stop,orderId:'target-2',qty:'0.5',triggerPrice:'110'}];
  x.trackedOrders=[{symbol:position.symbol,sl_order_id:stop.orderId,tp1_order_id:'target-1',tp2_order_id:'target-2'}];
  x.nativeAi.costsBySymbol[position.symbol]=0.2;
  raw.native_reads={positions:true,orders:true};
  raw.bybit_snapshot={schema:'bybit-signed-account-snapshot/v1',observed_at:AT,positions:[position],orders};
  raw.positions=[{symbol:position.symbol,side:position.side,position_idx:0,size:'1',entry_price:'100',mark_price:'100'}];
  raw.open_orders=orders.map(o=>({order_id:o.orderId,symbol:o.symbol,side:o.side,qty:o.qty,trigger_price:o.triggerPrice,reduce_only:true}));
  return x;
}
test('approved Bybit demo reads signed protection for another open symbol instead of the compact display rows',()=>{
  const x=protectedDemoInventory(), r=assembleFlatBybitEvidence(x,NOW);
  assert.ok('ai_evidence' in r);
  assert.equal(r.pending_orders,3);
  assert.equal(r.ai_evidence?.pendingEntryOrders,0);
  assert.equal(r.ai_evidence?.unrecognizedOrders,0);
  assert.equal(r.account_context.open_positions[0].symbol,'AVAXUSDT');
  assert.equal(r.account_context.open_positions[0].open_risk_amount,10.2);
  delete x.trackedOrders[0].tp1_order_id;
  const unknown=assembleFlatBybitEvidence(x,NOW);
  assert.ok('ai_evidence' in unknown);
  assert.equal(unknown.ai_evidence?.unrecognizedOrders,1);
  delete x.demoApproval;
  assert.throws(()=>assembleFlatBybitEvidence(x,NOW),/AI_UNIQUE_NATIVE_ORDER_REQUIRED/);
});
test('approved Bybit demo rejects mismatched evidence, duplicate IDs and incomplete stop coverage',()=>{
  for(const change of [
    (x:any,r:any)=>x.demoApproval.accountId='other',
    (x:any,r:any)=>{x.account.environment=x.proof.environment='live'},
    (x:any,r:any)=>delete r.bybit_snapshot,
    (x:any,r:any)=>r.native_reads.orders=false,
    (x:any,r:any)=>r.bybit_snapshot.observed_at=BASE,
    (x:any,r:any)=>r.bybit_snapshot.orders.pop(),
    (x:any,r:any)=>r.positions[0].size='2',
    (x:any,r:any)=>r.open_orders[1].order_id='wrong',
    (x:any,r:any)=>r.open_orders[1].order_id=r.bybit_snapshot.orders[1].orderId='stop-1',
    (x:any,r:any)=>r.open_orders[0].qty=r.bybit_snapshot.orders[0].qty='0.5',
    (x:any,r:any)=>r.bybit_snapshot.orders[0].orderStatus='Cancelled',
  ]){
    const x=protectedDemoInventory();
    change(x,x.proof.account_state);
    assert.throws(()=>assembleFlatBybitEvidence(x,NOW));
  }
});
