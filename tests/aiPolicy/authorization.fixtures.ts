import {buildCell47AccountSelection} from '../../supabase/functions/_shared/prop-account-profile.ts';
import {HYRO_INSTANT_PRESET,HYRO_INSTANT_PROGRAM,HYRO_INSTANT_VERSION} from '../../supabase/functions/_shared/hyro-instant-program.ts';
import {phase3PropAccountRules} from '../../supabase/functions/_shared/prop-program.ts';
import type {AccountObjectiveEvidenceInput} from '../../supabase/functions/_shared/account-objective-evidence.ts';
import type {CapitalScope,PersonalCapitalInput} from '../../supabase/functions/_shared/personal-capital-envelope.ts';
import type {BrainProvider} from '../../supabase/functions/_shared/account-execution-brain/types.ts';
import * as contracts from '../../supabase/functions/_shared/account-execution-brain/contracts.ts';
import {opportunity} from './aiOpportunity.fixtures.ts';
import {initialAiOpportunityState} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {cryptoSpec,mt5Spec,policy as routingPolicy,capabilities as routingCapabilities} from '../operations/support/planningFixture.ts';
import {aiConsumerProfileForAccount,AI_CONSUMER_PROFILE_BINDING_SCHEMA,AI_CONSUMER_PROFILE_REVISION,AI_DEFAULT_CONSUMER_CATALOG} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
export {NOW,OBSERVED};
const NOW = '2026-12-14T12:00:20.000Z';
const OBSERVED = '2026-12-14T12:00:15.000Z';
function facts(phase: 'PHASE_1' | 'PHASE_2' | 'FUNDED' | 'INSTANT' = 'PHASE_1'): AccountObjectiveEvidenceInput {
  const mode = phase === 'INSTANT' ? 'PROP_INSTANT' : phase === 'FUNDED' ? 'PROP_FUNDED' : 'PROP_EVALUATION';
  const programId = phase === 'INSTANT' ? 'FTMO_INSTANT' : 'FTMO_TWO_STEP';
  const scope: AccountObjectiveEvidenceInput['scope'] = { accountId: '33333333-3333-4333-8333-333333333333', customerId: '44444444-4444-4444-8444-444444444444', provider: 'MT5_PROP', providerAccountIdentity: 'actual-terminal-77', environment: 'DEMO', market: 'forex', accountMode: mode, accountCurrency: 'USD', accountPolicyVersion: 'approved/r7', aiSourceVersion: 2 };
  const rules = { ...phase3PropAccountRules(programId, 10000, phase === 'PHASE_1' ? 'CHALLENGE' : phase === 'PHASE_2' ? 'VERIFICATION' : phase, { automationPermitted: true }), execution_account_id: scope.accountId, customer_id: scope.customerId, policy_version: scope.accountPolicyVersion };
  return {
    scope, policy: { schema: 'ai-execution-account/v1', source: 'AI_ONLY', version: 2, enabled: true, market: 'forex', objective: phase === 'INSTANT' ? 'PROP_INSTANT' : 'PROP_TWO_STEP', harvest_mode: 'PERCENT_TARGET', harvest_target_pct: 5, asset_selection: { mode: 'INHERIT_SHARED' }, source_mappings: [], personal_capital: null }, snapshotId: 'snapshot-42',
    context: { account_id: scope.accountId, user_id: scope.customerId, provider: 'MT5_PROP', account_type: mode, environment: 'DEMO', balance: 10100, equity: 10100, free_margin: 10000, used_margin: 100, leverage: 30, open_positions: [], exposure: { total_notional_usd: 0, total_open_risk_usd: 0, total_open_risk_pct: 0, active_position_count: 0, positions_by_symbol: {} }, daily_drawdown: { starting_balance: 10100, peak_equity: 10100, current_drawdown_amount: 0, current_drawdown_pct: 0, max_allowed_pct: 5, is_violated: false }, total_drawdown: { initial_balance: 10000, high_water_mark: 10100, current_drawdown_amount: 0, current_drawdown_pct: 0, max_allowed_pct: 10, is_violated: false }, risk_profile: { max_risk_per_trade_pct: 1, max_open_risk_pct: 2, max_leverage: 30, min_notional_usd: 1 }, prop_rules: null, session_state: { is_session_open: true, active_session_name: 'VERIFIED_SESSION', current_time_utc: OBSERVED }, news_state: { in_high_impact_news_window: false, news_event_title: null, minutes_after_news: null, minutes_to_news: null }, runtime_health: { is_healthy: true, last_heartbeat_at: OBSERVED, bridge_status: 'CONNECTED', error_count_last_hour: 0 }, updated_at: OBSERVED },
    phase: { scope: { ...scope }, receiptId: 'verified-phase-1', observedAt: OBSERVED, programId, profileRevision: rules.profile_version, phase, cycleId: 'verified-cycle-1', cycleNumber: 1, startedAt: '2026-12-01T00:00:00.000Z', initialBalance: 10000, cycleStartBalance: 10000, providerConfirmed: true },
    program: { approvedRules: rules, approvalReceiptId: 'official-contract-1', approvedBy: 'authenticated-owner', approvedAt: '2026-12-01T00:00:00.000Z' },
    ledger: { scope: { ...scope }, receiptId: 'complete-ledger-42', observedAt: OBSERVED, snapshotId: 'snapshot-42', phaseReceiptId: 'verified-phase-1', from: '2026-12-01T00:00:00.000Z', through: OBSERVED, complete: true, cashflowsReconciled: true, feesIncluded: true, fundingAndSwapIncluded: true, netRealizedTradingProfitAmount: 100, creditedTradingProfitAmount: 100, depositsAmount: 0, withdrawalsAmount: 0, nonTradingAdjustmentsAmount: 0, qualifyingDayIds: ['2026-12-02', '2026-12-03'], entryDayIds: ['2026-12-02', '2026-12-03'], tradingDayBasis: 'ENTRY_DAY', providerDayAtStart: '2026-12-01', providerDayAtObservation: '2026-12-14' },
    risk: { scope: { ...scope }, receiptId: 'native-protection-risk-42', observedAt: OBSERVED, snapshotId: 'snapshot-42', exposureComplete: true, maximumFloorAmount: 9100, dailyFloorAmount: 9800, dailyFloorNotApplicable: false, safetyReserveAmount: 50, openRiskAmount: 0, pendingRiskAmount: 0, uncertainRiskAmount: 0, maximumPortfolioRiskAmount: 200, providerRemainingRiskAmount: 200, approvedRiskPerTradePct: 1, availablePositionSlots: 3, providerBreach: false, providerEntryAllowed: true, providerReasonCodes: [] }, reward: null,
  };
}
function capitalInput(capital = 100): PersonalCapitalInput {
  const scope: CapitalScope = {
    accountId: "33333333-3333-4333-8333-333333333333", customerId: "44444444-4444-4444-8444-444444444444", accountType: "PERSONAL", provider: "BINANCE",
    environment: "TESTNET", accountCurrency: "USD", accountPolicyVersion: "owner-personal/2026-12/revision-7", capitalPolicyVersion: 3,
  };
  return {
    scope,
    approval: {
      scope: { ...scope }, approvalId: "approval-3", approvedBy: "verified-owner",
      approvedAt: "2026-12-14T08:00:00.000Z", baselineId: "funding-checkpoint-1",
      baselineAt: "2026-12-14T07:59:00.000Z", baselineCashBalanceAmount: capital, approvedPrincipalAmount: capital,
      riskPerTradePct: 0.5, profitReinvestmentFraction: 0.5, maximumTradingCapitalAmount: 10000,
      hardPerTradeRiskAmount: 100, hardPortfolioRiskAmount: 200, hardDailyLossAmount: 100,
      maximumMarginUtilizationPct: 80, minimumFreeMarginReservePct: 20, maximumCryptoLeverage: 10,
      maximumGrossExposureMultiple: 10, maximumConcurrentPositions: 10,
    },
    snapshot: {
      scope: { ...scope }, snapshotId: "snapshot-17", observedAt: OBSERVED,
      balance: capital, equity: capital, balanceCreditAmount: 0, equityCreditAmount: 0,
      freeMargin: capital, usedMargin: 0, reservedMarginAmount: 0,
      openRiskAmount: 0, pendingRiskAmount: 0, uncertainRiskAmount: 0, dailyLossUsedAmount: 0,
      grossNotionalAmount: 0, reservedNotionalAmount: 0, activeOrReservedPositionCount: 0,
      supportedMaximumPositions: 4, exposureComplete: true, accountLeverage: 10,
      accountToUsdRate: 1, conversionEvidenceId: "native-usd-currency",
      principalEvidence: { scope: { ...scope }, evidenceId: "principal-reconciliation-17", snapshotId: "snapshot-17",
        baselineId: "funding-checkpoint-1", baselineAt: "2026-12-14T07:59:00.000Z", observedAt: OBSERVED,
        cashflowsReconciled: true, principalCapAmount: capital },
    },
  };
}

/** Native-evidence boundary fixtures; all facts are local and no API is called. */
export async function authorizationFixture(provider:BrainProvider,market:'crypto'|'forex',phase:'PERSONAL'|'PHASE_1'|'PHASE_2'|'FUNDED'|'INSTANT'='PERSONAL',opportunityOptions:{symbol?:string;planId?:string}={}){
 const mt5=provider.startsWith('MT5'),personal=phase==='PERSONAL',mode=personal?'PERSONAL':phase==='INSTANT'?'PROP_INSTANT':phase==='FUNDED'?'PROP_FUNDED':'PROP_EVALUATION';
 const base:any=structuredClone(provider==='BINANCE'?contracts.DEFAULT_BINANCE_PERSONAL_POLICY:provider==='BYBIT'?(personal?contracts.DEFAULT_BYBIT_PERSONAL_POLICY:phase==='INSTANT'?contracts.DEFAULT_BYBIT_PROP_INSTANT_POLICY:phase==='FUNDED'?contracts.DEFAULT_BYBIT_PROP_FUNDED_POLICY:contracts.DEFAULT_BYBIT_PROP_EVALUATION_POLICY):personal?contracts.DEFAULT_MT5_PERSONAL_POLICY:market==='crypto'?(phase==='FUNDED'?contracts.DEFAULT_MT5_CRYPTO_PROP_FUNDED_POLICY:contracts.DEFAULT_MT5_CRYPTO_PROP_EVALUATION_POLICY):phase==='INSTANT'?contracts.DEFAULT_MT5_PROP_INSTANT_POLICY:phase==='FUNDED'?contracts.DEFAULT_MT5_PROP_FUNDED_POLICY:contracts.DEFAULT_MT5_PROP_EVALUATION_POLICY);
 base.account_type=mode;base.max_leverage_allowed=mt5?100:20;const currency=mt5?'USD':'USDT',environment=provider==='BINANCE'?'TESTNET':'DEMO';
 const f:any=facts(personal?'PHASE_1':phase);Object.assign(f.scope,{provider,environment,market,accountMode:mode,accountCurrency:currency,accountPolicyVersion:base.policy_version});
 Object.assign(f.policy,{market,objective:personal?'PERSONAL_GROWTH':phase==='INSTANT'?'PROP_INSTANT':'PROP_TWO_STEP'});
 for(const part of ['phase','ledger','risk'])f[part].scope={...f.scope};
 const c=f.context;Object.assign(c,{provider,environment,account_type:mode,balance:10000,equity:10000,free_margin:10000,used_margin:0,leverage:mt5?30:10});
 c.daily_drawdown={...c.daily_drawdown,starting_balance:10000,peak_equity:10000};c.total_drawdown={...c.total_drawdown,high_water_mark:10000};
 c.risk_profile.max_leverage=mt5?100:20;c.risk_profile.min_notional_usd=0;
 f.ledger.netRealizedTradingProfitAmount=0;f.ledger.creditedTradingProfitAmount=0;
 f.risk.approvedRiskPerTradePct=base.max_risk_per_trade_pct;f.risk.maximumPortfolioRiskAmount=100;f.risk.providerRemainingRiskAmount=100;
 const account:any={id:f.scope.accountId,customer_id:f.scope.customerId,account_id:'actual-terminal-77',provider_account_identity:'actual-terminal-77',immutable_identity:provider+':demo:fixture',provider,environment:environment.toLowerCase(),account_mode:mode,enabled:true,execution_enabled:true,runtime_control:'START',policy_profile_id:base.policy_id,policy_version:base.policy_version,policy_preset:personal?'BALANCED':'PROP_SAFE',policy_overrides:{ai_execution:f.policy,policy_configuration:{riskPerTradePct:Math.min(.5,base.max_risk_per_trade_pct),maxConcurrentPositions:2,allowedSessions:['VERIFIED_SESSION'],allowedSymbols:['OLD_SYMBOL'],allowedStrategies:['OLD_STRATEGY']}}};
 if(personal){f.phase={...f.phase,phase:'PERSONAL',programId:'PERSONAL',profileRevision:'personal/v1'};f.program=null;c.prop_rules=null;}
 else if(market==='forex'){
  const r={...f.program.approvedRules,policy_version:base.policy_version,approved_by:'owner',approved_at:'2026-12-01T00:00:00.000Z'};
  account.policy_overrides.approved_prop_rules=r;account.policy_overrides.prop_setup={phase:r.program_phase};f.program.approvedRules=r;
  c.prop_rules={...r,ledger_complete:true,evidence_observed_at:OBSERVED,provider_review_state:'RESEARCH_ENTRY_CANDIDATE',highest_booked_balance:10000,cycle_number:1,provider_risk_headroom:100,provider_maximum_floor:10000*(1-r.total_loss_cap_pct/100),provider_daily_floor:r.daily_loss_cap_pct===null?null:10000*(1-r.daily_loss_cap_pct/100)};
 }else if(phase==='INSTANT'){
  const r={...buildCell47AccountSelection(account,HYRO_INSTANT_PRESET,'FUNDED',10000,undefined,'owner'),execution_account_id:account.id,customer_id:account.customer_id,policy_version:base.policy_version,profile_revision:'fixture-instant-revision',approved_by:'owner',approved_at:'2026-12-01T00:00:00.000Z'};
  f.program={approvedRules:r,approvalReceiptId:'real-instant-contract',approvedBy:'owner',approvedAt:r.approved_at};f.phase.programId=HYRO_INSTANT_PROGRAM;f.phase.profileRevision=HYRO_INSTANT_VERSION;f.ledger.tradingDayBasis='QUALIFYING_CLOSED_POSITION_DAY';f.risk.maximumFloorAmount=9600;account.policy_overrides.approved_prop_rules=r;
  c.prop_rules={daily_loss_cap_pct:3,total_loss_cap_pct:5,total_trailing_drawdown_cap_pct:5,min_trading_days:3,current_trading_days:2,news_trading_allowed:true,weekend_holding_allowed:true,breach_status:'HEALTHY'};
 }else{
  const firm=provider==='BYBIT'?'HYRO_BYBIT_2STEP':'CFT_2STEP',revision='fixture-reviewed-revision';
  const r={schema_version:'crypto-prop-account-rules/v1',bundle:'CELL47_CRYPTO_PROP',firm_profile:firm,account_stage:phase,initial_balance:10000,execution_account_id:account.id,customer_id:account.customer_id,policy_version:base.policy_version,profile_revision:revision};
  const terms={schema:'ai-execution-program-terms/v1',sourceReference:'https://provider.example/purchased-program',profileRevision:revision,phase,dailyLossPct:5,totalLossPct:10,targetPct:phase==='PHASE_1'?8:phase==='PHASE_2'?5:null,minimumTradingDays:0,tradingDayBasis:'ENTRY_DAY',profitableDayMinimumPct:null,newsTradingAllowed:true,weekendHoldingAllowed:true,accountId:account.id,customerId:account.customer_id,policyVersion:base.policy_version,accountCurrency:currency,verifiedBy:'owner',verifiedAt:'2026-12-01T00:00:00.000Z'};
  f.program={approvedRules:r,approvalReceiptId:'real-terms-review',approvedBy:'owner',approvedAt:terms.verifiedAt,programTerms:terms};f.phase.programId=firm;f.phase.profileRevision=revision;f.policy.program_terms=terms;account.policy_overrides.approved_prop_rules=r;
  c.prop_rules={daily_loss_cap_pct:5,total_loss_cap_pct:10,total_trailing_drawdown_cap_pct:10,min_trading_days:0,current_trading_days:0,news_trading_allowed:true,weekend_holding_allowed:true,breach_status:'HEALTHY'};
 }
 let pc:any=null;
 if(personal){pc=capitalInput(10000);Object.assign(pc.scope,{provider,environment,accountCurrency:currency,accountPolicyVersion:base.policy_version});for(const p of [pc.approval,pc.snapshot,pc.snapshot.principalEvidence])p.scope={...pc.scope};pc.snapshot.accountLeverage=c.leverage;pc.snapshot.snapshotId=f.snapshotId;pc.snapshot.principalEvidence.snapshotId=f.snapshotId;f.policy.personal_capital=pc.approval;}
 const symbol=opportunityOptions.symbol??(market==='crypto'?'BTCUSDT':'EURUSD'),entry=market==='crypto'?100:1.1,stop=market==='crypto'?95:1.09,tp1=market==='crypto'?105:1.12,tp2=market==='crypto'?110:1.13;
 const profile=aiConsumerProfileForAccount(mode,market,AI_DEFAULT_CONSUMER_CATALOG)!;
 const track=personal?'SCALP':'INTRADAY',timeframe=personal?'5m':'15m',sourceClosedAt=personal?'2026-12-14T11:55:00.000Z':'2026-12-14T11:45:00.000Z';
 const p=await opportunity({...(opportunityOptions.planId?{id:opportunityOptions.planId}:{}),market,symbol,sourceSymbol:symbol,timeframe,track,consumerProfile:{schema:AI_CONSUMER_PROFILE_BINDING_SCHEMA,revision:AI_CONSUMER_PROFILE_REVISION,profileIds:[profile.id]},entry:{kind:'NEXT_OBSERVED_OPEN',maxChaseR:.25},evidenceIds:['observed-bars'],source:{source:market==='crypto'?'BINANCE_SPOT_KLINES':'SIGNAL_FOREX_READER',provider:market==='crypto'?'BINANCE':'EXACT_READER',identity:'fixture-source:'+symbol,priceBasis:'SOURCE_CLOSE',instrumentType:market==='crypto'?'SPOT':'FOREX_CFD',observationId:'observed-bars',closedAt:sourceClosedAt},confirmation:{kind:'CLOSED_CANDLE',operator:'ABOVE',price:entry},stop,tp1,tp2,expiresAt:'2026-12-14T12:30:00.000Z',provenance:{generationId:'22222222-2222-4222-8222-222222222222',requestKey:'ai-opportunity:'+'a'.repeat(64),responseId:'response-fixture',provider:'openai',model:'fixture-model',promptVersion:'fixture/v1',policyHash:'b'.repeat(64),sourceHash:'c'.repeat(64),inputHash:'a'.repeat(64),generatedAt:new Date(Date.parse(sourceClosedAt)+10000).toISOString(),planHash:''}});
 const state={...initialAiOpportunityState(p),version:2,status:'ACTIVE',lastClosedAt:'2026-12-14T12:00:00.000Z',confirmedAt:'2026-12-14T12:00:00.000Z',entryObservedAt:OBSERVED,entryPrice:entry,evaluatedAt:OBSERVED};
 const spec:any=mt5?mt5Spec(provider as 'MT5_PERSONAL'|'MT5_PROP'):cryptoSpec(provider as 'BINANCE'|'BYBIT');spec.symbol=symbol;
 if(mt5&&market==='crypto')Object.assign(spec,{broker_symbol:'BTCUSD.a',contract_size:1,tick_size:.1,tick_value_account_currency:.1,pip_size:1,price_precision:1});
 if(!mt5)Object.assign(spec,{account_currency:'USDT',quote_to_account_conversion:1});
 const providerSymbol=mt5?spec.broker_symbol:symbol,instrumentType=mt5?(market==='crypto'?'CRYPTO_CFD':'FOREX_CFD'):'USDT_PERPETUAL',identity=provider+':fixture:'+providerSymbol;
 const quote={price:entry,bid:entry,ask:entry,observedAt:OBSERVED,identity,priceBasis:'BID_ASK',instrumentType,quoteCurrency:currency};
 const sourceQuote={provider:p.source.provider,identity:p.source.identity,symbol:p.sourceSymbol,instrumentType:p.source.instrumentType,priceBasis:p.source.priceBasis,quoteCurrency:market==='crypto'?'USDT':'USD',price:entry,observedAt:OBSERVED,expiresAt:'2026-12-14T12:00:45.000Z'};
 f.policy.source_mappings=[{sourceProvider:p.source.provider,sourceIdentity:p.source.identity,sourcePriceBasis:p.source.priceBasis,sourceInstrumentType:p.source.instrumentType,sourceSymbol:p.sourceSymbol,executionProvider:provider,executionIdentity:identity,executionPriceBasis:'BID_ASK',executionInstrumentType:instrumentType,providerSymbol,sourceCurrency:sourceQuote.quoteCurrency,executionCurrency:currency,maximumBasisBps:20}];
 const mapping={schema:'ai-price-mapping/v1',sourceCurrency:sourceQuote.quoteCurrency,executionCurrency:currency,rate:1,tickSize:spec.tick_size,evidenceId:'proof-current',observedAt:OBSERVED};
 const strategy:any={schema_version:'strategy-plan/v1',identity:{strategy_id:'ai.origin.'+market,strategy_name:p.setupFamily,strategy_version:'ai-opportunity-plan/v1',asset_class:market==='crypto'?'CRYPTO':'FOREX',lifecycle:'ENABLED',certification_status:'RESEARCH',publication_mode:'LIVE'},provenance:{evaluation_id:'ai:'+p.id,evaluated_at:OBSERVED,config_version:'strategy-config/v1',config_hash:p.provenance.policyHash,indicator_engine_version:'indicator.root-v1/ema-rsi-atr',market_data_source:p.source.identity,candle_boundary:{first_open_time:p.source.closedAt,last_open_time:state.confirmedAt,candle_count:2,closed_only:true},ai_origin:{opportunityId:p.id,planHash:p.provenance.planHash,sourcePolicyVersion:p.policyVersion,priceMapping:mapping}},market_context:{symbol,timeframe:p.timeframe,market_regime:'AI',volatility_state:'OBSERVED',trend_state:'UNKNOWN',session:'VERIFIED_SESSION',liquidity:{status:'UNKNOWN',value:null},news:{status:'UNKNOWN',value:null}},decision:{action:'BUY',qualified:true,reasons:['AI_CONFIRMED']},qualification_ledger:[],entry_plan:{type:'ZONE',zone:{low:entry,high:entry},expires_at:'2026-12-14T12:01:40.000Z',maximum_slippage:{status:'KNOWN',value:.1,unit:'PERCENT'},order_validity:'UNTIL_ENTRY_EXPIRY'},risk_proposal:{initial_stop:stop,invalidation_thesis:p.invalidationReason,tp1,tp2,additional_targets:[],proposed_risk_reward:(tp2-entry)/(entry-stop),maximum_holding:{bars:p.maxHoldBars,timeframe:p.timeframe}},management_intent:{break_even:'AFTER_CONFIRMED_TP1_FILL',trailing:'NONE',partial_exits:['TP1_THEN_RUNNER'],cancel_conditions:['EXPIRY'],time_exit:'SOURCE_MAXIMUM_HOLDING'},evidence:{indicators:{},strategy_specific:{ai_origin:{plan:p,management:p.management}},explanation:p.thesis},diagnostics:{warnings:[],runtime_ms:null,confidence:0,grade:'AI',evaluator_status:'CANDIDATE',rejection_category:null}};
 const cost={receiptId:'fees-current',observedAt:OBSERVED,costPerQuantity:mt5?1:.1,minimumClosingQuantity:mt5?.01:.001,minimumClosingNotionalAmount:0,minimumLeverage:1,leverageStep:1,bracketMaximumLeverage:20,bracketMaximumNotionalAmount:1000000,marginEvidenceId:'margin-current',...(mt5?{providerCalculatedMarginPerQuantity:market==='crypto'?entry/30:entry*100000/30}:{})};
 const evidence:any={account,signal:{id:p.id,source:'ai_origin',strategy_id:strategy.identity.strategy_id,strategy_version:strategy.identity.strategy_version,symbol,timeframe:p.timeframe,market_type:market,direction:'buy',entry_low:entry,entry_high:entry,stop_loss:stop,tp1,tp2,confidence_score:0,grade:'AI',status:'active',created_at:OBSERVED,expires_at:strategy.entry_plan.expires_at},context:c,policy:base,assignment:{policy_version:base.policy_version,risk_preference:.5},connection:{state:mt5?'CONNECTED':'VERIFIED',capabilities:{verified:true,trading:true,withdrawal:false}},contract:spec,routing_policy:routingPolicy(provider),capabilities:routingCapabilities(provider,{provider_symbol:providerSymbol,current_bid:mt5?entry:null,current_ask:mt5?entry:null}),strategy_plan:strategy,product:(market==='crypto'?'CRYPTO_':'FOREX_')+(personal?'PERSONAL':'PROP'),entitlement:{state:'ACTIVE',expiresAt:'2026-12-15T00:00:00.000Z'},observed_at:OBSERVED,pending_orders:0,admission:'AI_ORIGIN',ai_opportunity:{id:p.id,plan:p,plan_hash:p.provenance.planHash,policy_version:p.policyVersion,status:'ACTIVE',mode:'PUBLISH',state},ai_program:{version:p.policyVersion,approved_by:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',approved_at:'2026-12-14T11:50:00.000Z',mode:'PUBLISH',valid_until:'2026-12-15T00:00:00.000Z',scalp_enabled:true,intraday_enabled:true,frames:[p.timeframe]},ai_roster:[{enabled:true,market,symbol,source_symbol:symbol,source:p.source.source}],ai_entry_current:true,ai_evidence:{schema:'ai-native-account-evidence/v1',objective:f,personalCapital:pc,quote,cost,management:{schema:'ai-execution-management/v1',version:'1',kinds:['FULL_TARGET','TP1_THEN_RUNNER'],breakEven:true,maximumHoldingSeconds:86400},pendingEntryOrders:0,unrecognizedOrders:0,quoteConversion:sourceQuote.quoteCurrency===currency?null:{verified:true,sourceReference:'proof-current',fromCurrency:sourceQuote.quoteCurrency,toCurrency:currency,rate:1,observedAt:OBSERVED,expiresAt:'2026-12-14T12:00:45.000Z'}},provider_evidence_id:'proof-current',provider_evidence_source:'native-current',ai_reservations:[],evidence_hash:'fixture-current-evidence'};
 evidence.consumer_profile_catalog=structuredClone(AI_DEFAULT_CONSUMER_CATALOG);
 return {evidence,sourceQuote,plan:p};
}
