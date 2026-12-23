import {readDemoDepth} from './demo-depth.ts';
import {sameNativeInstant} from './native-utc-instant.ts';
import { createAiCryptoNativeGet, syncAiCryptoNativeLedgerArchive, parseAiNativeLedgerArchive, type AiNativeLedgerArchive, type AiNativeLedgerScope } from './ai-native-ledger-archive.ts';
import { observedFinancialNumber } from './provider-snapshot-admission.ts';
import type { OpenPositionSummary } from './account-execution-brain/types.ts';
import type { AiNativeCostEvidence, AiNativeQuoteEvidence, AiReconciledNativeLedger } from './ai-native-account-evidence.ts';
import { parseAiExecutionAccountPolicy } from './ai-execution-account-policy.ts';
import {aiDemoSignalMirrorScope} from './ai-demo-signal-mirror.ts';
import {demoTakerCost} from './demo-entry-evidence.ts';
import { createUsdtUsdConversionReader, readUsdtUsdConversion, type UsdtUsdConversion } from './usdt-usd-conversion.ts';
import { CFT_BYBIT_PROGRAM, cryptoPropProgramMatchesProvider } from './crypto-prop-program-binding.ts';
import { parseAiExchangePropDayEvidence, type AiExchangePropDayEvidence } from './ai-exchange-prop-day-evidence.ts';
import { observedAiBybitFunding } from './ai-bybit-funding.ts';

const n = (v: unknown, name: string, min = 0) => observedFinancialNumber(v, name, min);
const positive = (v: unknown, name: string) => n(v, name, Number.MIN_VALUE);
const fresh = (v: unknown, now: number, age = 30_000) => typeof v === 'string' && Number.isFinite(Date.parse(v)) && Date.parse(v) <= now && now - Date.parse(v) <= age;
const yes = (v: unknown) => v === true || v === 'true';
const activeOrder = (o: any) => !['FILLED', 'CANCELED', 'CANCELLED', 'REJECTED', 'EXPIRED', 'DEACTIVATED'].includes(String(o.orderStatus ?? o.status ?? o.algoStatus ?? '').toUpperCase());
export async function readAiTrackedProtectionOrders(db: any, account: any): Promise<any[]> {
  const provider = String(account.provider).toLowerCase(), parts = [account.customer_id, provider, account.account_id, account.execution_instance_id];
  if (!['binance', 'bybit'].includes(provider) || parts.some(v => typeof v !== 'string' || !v || v.includes(':'))) throw Error('AI_EXACT_ORDER_OWNER_REQUIRED');
  const scope = parts.join(':'); if (account.execution_scope_key && account.execution_scope_key !== scope) throw Error('AI_EXACT_ORDER_SCOPE_REQUIRED');
  const result = await db.from('execution_orders').select('*').eq('customer_id', account.customer_id).eq('execution_provider', provider).eq('account_id', account.account_id)
    .eq('execution_instance_id', account.execution_instance_id).eq('execution_scope_key', scope).not('status', 'in', '(failed,cancelled,canceled,expired,synced_closed,closed)').limit(101);
  if (result.error || !Array.isArray(result.data) || result.data.length > 100) throw Error('AI_SCOPED_CURRENT_PROTECTION_RECORDS_REQUIRED');
  return result.data;
}

/** Native USDT values and actual wallet USD valuation, including open positions. */
export function observedAiBybitWallet(raw: any) {
  const accounts = raw?.wallet?.list;
  if (!Array.isArray(accounts) || accounts.length !== 1 || accounts[0].accountType !== 'UNIFIED' || !Array.isArray(accounts[0].coin)) throw Error('AI_BYBIT_EXACT_UNIFIED_WALLET_REQUIRED');
  const coins = accounts[0].coin, usdt = coins.filter((c: any) => c.coin === 'USDT');
  if (usdt.length !== 1) throw Error('AI_BYBIT_USDT_WALLET_REQUIRED');
  for (const coin of coins) if (coin.coin !== 'USDT') for (const key of ['equity', 'walletBalance', 'usdValue', 'borrowAmount']) if (n(coin[key], key) !== 0) throw Error('AI_BYBIT_SINGLE_NATIVE_COLLATERAL_REQUIRED');
  const coin = usdt[0];
  if (n(coin.borrowAmount, 'USDT_BORROW') !== 0 || n(coin.spotBorrow, 'USDT_SPOT_BORROW') !== 0) throw Error('AI_BYBIT_UNBORROWED_COLLATERAL_REQUIRED');
  const equity = positive(coin.equity, 'USDT_EQUITY'), balance = positive(coin.walletBalance, 'USDT_BALANCE'), usd = positive(coin.usdValue, 'USDT_USD_VALUE'), rate = usd / equity;
  const upl = n(coin.unrealisedPnl, 'USDT_UPL', -Infinity);
  if (Math.abs(balance + upl - equity) > Math.max(1e-6, equity * 1e-8) || Math.abs(positive(raw.account_equity, 'USD_EQUITY') - usd) > Math.max(1e-6, usd * 1e-8) ||
    Math.abs(positive(raw.account_wallet_balance, 'USD_BALANCE') - balance * rate) > Math.max(1e-6, usd * 1e-8)) throw Error('AI_BYBIT_NATIVE_WALLET_RECONCILIATION_REQUIRED');
  return { balance, equity, accountToUsdRate: rate, freeMargin: n(raw.trading_available_balance, 'AVAILABLE_MARGIN') / rate,
    usedMargin: n(raw.account_initial_margin, 'INITIAL_MARGIN') / rate,
    credit: coin.bonus === undefined || coin.bonus === null ? null : n(coin.bonus, 'NATIVE_BONUS'), currency: 'USDT' as const };
}

/** Inventory is complete only when every active order is a known entry or exactly tracked native protection. */
export function classifyAiCryptoOrders(orders: any[], tracked: any[], provider: 'BINANCE' | 'BYBIT') {
  if (!Array.isArray(orders) || !Array.isArray(tracked) || orders.length > 200 || tracked.length > 100) throw Error('AI_COMPLETE_BOUNDED_ORDER_INVENTORY_REQUIRED');
  const expected = new Set<string>();
  for (const row of tracked) {
    for (const key of ['sl_order_id', 'tp1_order_id', 'tp2_order_id', 'replacement_sl_order_id', 'native_sl_order_id', 'native_tp1_order_id', 'native_tp2_order_id']) if (row[key] !== null && row[key] !== undefined && String(row[key])) expected.add(String(row[key]));
    for (const command of Object.values(row.raw?.ai_monitor?.commands ?? {}) as any[]) if (['STOP', 'TARGET'].includes(command?.request?.kind) && ['VERIFIED', 'TERMINAL'].includes(command.state) && command.order_id) expected.add(String(command.order_id));
  }
  let pendingEntryOrders = 0, protection = 0, unrecognizedOrders = 0; const ids = new Set<string>();
  for (const o of orders) {
    if (!activeOrder(o)) continue;
    const id = String(o.orderId ?? o.algoId ?? '');
    if (!id || ids.has(id) || typeof o.symbol !== 'string' || !o.symbol) throw Error('AI_UNIQUE_NATIVE_ORDER_REQUIRED'); ids.add(id);
    const type = String(o.orderType ?? o.type ?? '').toUpperCase();
    const exit = yes(o.reduceOnly) || yes(o.closePosition) || (provider === 'BYBIT' && yes(o.closeOnTrigger));
    if (exit && expected.has(id) && (provider === 'BYBIT' || ['STOP', 'STOP_MARKET', 'TAKE_PROFIT', 'TAKE_PROFIT_MARKET', 'LIMIT'].includes(type))) protection++;
    else if (!exit && ['MARKET', 'LIMIT', 'STOP', 'STOP_MARKET'].includes(type)) pendingEntryOrders++;
    else unrecognizedOrders++;
  }
  return { total: orders.length, pendingEntries: pendingEntryOrders + unrecognizedOrders, protection, pendingEntryOrders, unrecognizedOrders };
}

export function observedAiCryptoPositions(input: { provider: 'BINANCE' | 'BYBIT'; positions: any[]; orders: any[]; tracked: any[]; observedAt: string; equity: number; quoteConversion: number; costsBySymbol: Record<string, number> }): OpenPositionSummary[] {
  const { provider, positions, orders, observedAt, equity, quoteConversion: conversion } = input;
  if (!Array.isArray(positions) || positions.length > 24 || !positive(equity, 'EQUITY') || !positive(conversion, 'POSITION_CONVERSION')) throw Error('AI_COMPLETE_POSITION_INVENTORY_REQUIRED');
  const seen = new Set<string>();
  return positions.filter(p => n(provider === 'BINANCE' ? Math.abs(n(p.positionAmt, 'POSITION_AMOUNT', -Infinity)) : p.size, 'POSITION_QUANTITY') > 0).map(p => {
    const quantity = provider === 'BINANCE' ? Math.abs(n(p.positionAmt, 'POSITION_AMOUNT', -Infinity)) : positive(p.size, 'POSITION_SIZE');
    const side = provider === 'BINANCE' ? Number(p.positionAmt) > 0 ? 'BUY' : 'SELL' : String(p.side).toUpperCase();
    if (typeof p.symbol !== 'string' || !p.symbol || seen.has(p.symbol) || !['BUY', 'SELL'].includes(side) || (provider === 'BINANCE' ? p.positionSide !== 'BOTH' : Number(p.positionIdx) !== 0)) throw Error('AI_EXACT_ONE_WAY_POSITION_REQUIRED');
    seen.add(p.symbol);
    const entry = positive(p.entryPrice ?? p.avgPrice, 'POSITION_ENTRY'), current = positive(p.markPrice, 'POSITION_MARK'), opposite = side === 'BUY' ? 'SELL' : 'BUY';
    const tracked = input.tracked.filter(r => r.symbol === p.symbol);
    if (tracked.length !== 1) throw Error('AI_POSITION_TRACKED_PROTECTION_REQUIRED');
    const stopIds = new Set([tracked[0].sl_order_id, tracked[0].replacement_sl_order_id, tracked[0].native_sl_order_id,
      ...Object.values(tracked[0].raw?.ai_monitor?.commands ?? {}).filter((v: any) => v?.request?.kind === 'STOP' && v.state === 'VERIFIED').map((v: any) => v.order_id)].filter(v => v != null).map(String));
    const stops = orders.filter(o => o.symbol === p.symbol && activeOrder(o) && stopIds.has(String(o.orderId ?? o.algoId)) && String(o.side).toUpperCase() === opposite &&
      (yes(o.reduceOnly) || yes(o.closePosition) || yes(o.closeOnTrigger)) && /STOP/i.test(String(o.stopOrderType ?? o.type ?? o.orderType)));
    if (!stops.length) throw Error('AI_POSITION_VERIFIED_NATIVE_STOP_REQUIRED');
    const adequate = stops.filter(o => yes(o.closePosition) || n(o.qty ?? o.origQty ?? o.quantity, 'STOP_QUANTITY') + 1e-8 >= quantity);
    if (!adequate.length) throw Error('AI_POSITION_COMPLETE_STOP_COVERAGE_REQUIRED');
    const prices = adequate.map(o => positive(o.triggerPrice ?? o.stopPrice, 'STOP_PRICE'));
    // The less protective verified stop gives a conservative bound when replacement overlaps.
    const stop = side === 'BUY' ? Math.min(...prices) : Math.max(...prices), distance = side === 'BUY' ? Math.max(0, current - stop) : Math.max(0, stop - current);
    const cost = input.costsBySymbol[p.symbol]; if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0) throw Error('AI_POSITION_CURRENT_EXIT_COST_REQUIRED');
    const risk = quantity * (distance * conversion + cost), at = n(p.updateTime ?? p.updatedTime, 'POSITION_TIME');
    if (at <= 0 || at > Date.parse(observedAt)) throw Error('AI_POSITION_CURRENT_TIME_REQUIRED');
    return { ticket_or_id: `${provider}:${p.symbol}:${side}`, symbol: p.symbol, side: side as 'BUY' | 'SELL', quantity, entry_price: entry, current_price: current,
      unrealized_pnl: n(p.unRealizedProfit ?? p.unrealisedPnl, 'POSITION_PNL', -Infinity) * conversion, stop_loss: stop, take_profit: null,
      open_risk_amount: risk, open_risk_pct: 100 * risk / equity, notional_value: quantity * current * conversion, opened_at: new Date(at).toISOString() };
  });
}

export interface AiCryptoNativeInputs {
  quote: AiNativeQuoteEvidence; cost: AiNativeCostEvidence; costsBySymbol: Record<string, number>;
  transactions: any[]; executions: any[]; historyFrom: string; historyThrough: string;
  conversion: UsdtUsdConversion | null; feeRows: any[];
  archivedLedger?: { scope: AiNativeLedgerScope; projection: AiNativeLedgerArchive };
  exchangePropDay?: AiExchangePropDayEvidence;
}
/** Daily proof is tied to the same immutable, wallet-reconciled frontier as the
 * ledger. A native midnight snapshot cannot substitute for a purchased clock. */
export function verifiedAiExchangePropDay(account:any,native:AiCryptoNativeInputs,now:number):AiExchangePropDayEvidence|null {
  if(account.policy_overrides?.approved_prop_rules?.firm_profile!==CFT_BYBIT_PROGRAM)return null;
  const owner=parseAiExecutionAccountPolicy(account.policy_overrides?.ai_execution),rules=account.policy_overrides.approved_prop_rules;
  if(!cryptoPropProgramMatchesProvider(rules,account.provider)||!owner.program_terms||!native.archivedLedger||!native.exchangePropDay)throw Error('AI_EXCHANGE_PROP_DAY_EVIDENCE_REQUIRED');
  const archive=parseAiNativeLedgerArchive(native.archivedLedger.projection,native.archivedLedger.scope);
  if(archive.state!=='READY')throw Error('AI_EXCHANGE_PROP_DAY_EVIDENCE_REQUIRED');
  return parseAiExchangePropDayEvidence(native.exchangePropDay,{scope:native.archivedLedger.scope,
    archive,terms:owner.program_terms,
    programInitialBalance:rules.initial_balance,now});
}
export function verifiedAiBaselineCredit(account: any, now: number): number {
  const owner = parseAiExecutionAccountPolicy(account.policy_overrides?.ai_execution), a = owner.personal_capital, r = account.policy_overrides?.provider_credit_confirmation;
  if (!a || !r || r.verified !== true || r.execution_account_id !== account.id || r.customer_id !== account.customer_id ||
    r.provider_account_identity !== String(account.provider_account_identity ?? account.account_id) || r.policy_version !== account.policy_version ||
    r.baseline_id !== a.baselineId || r.baseline_at !== a.baselineAt || typeof r.source_reference !== 'string' || !r.source_reference.trim() ||
    typeof r.verified_by !== 'string' || !r.verified_by.trim() || !Number.isFinite(Date.parse(r.verified_at)) || Date.parse(r.verified_at) > now ||
    typeof r.baseline_credit_amount !== 'number' || !Number.isFinite(r.baseline_credit_amount) || r.baseline_credit_amount < 0) throw Error('AI_VERIFIED_NATIVE_BASELINE_CREDIT_REQUIRED');
  return r.baseline_credit_amount;
}
export function verifiedAiBinanceCurrentCredit(account: any, ledger: AiReconciledNativeLedger, now: number): number {
  const baseline = verifiedAiBaselineCredit(account, now), approval = parseAiExecutionAccountPolicy(account.policy_overrides.ai_execution).personal_capital!;
  if (!sameNativeInstant(ledger.from,approval.baselineAt) || !fresh(ledger.through, now, 60_000) || ledger.baselineBalance !== approval.baselineCashBalanceAmount + baseline ||
    typeof ledger.positiveNonTradingAdjustmentsAmount !== 'number' || !Number.isFinite(ledger.positiveNonTradingAdjustmentsAmount) || ledger.positiveNonTradingAdjustmentsAmount < Math.max(0, ledger.nonTradingAdjustmentsAmount)) throw Error('AI_COMPLETE_CREDIT_ADJUSTMENT_LEDGER_REQUIRED');
  return baseline + ledger.positiveNonTradingAdjustmentsAmount;
}
/** A bounded signed reader. Its injected requester permits tests without any provider traffic. */
export async function readAiCryptoNativeInputs(db: any, account: any, symbol: string, proof: any, request: typeof fetch = fetch, baselineAt?: string, bybitInstrument?: unknown, approval?:unknown): Promise<AiCryptoNativeInputs> {
  const provider = String(account.provider).toLowerCase();
  const owner=parseAiExecutionAccountPolicy(account.policy_overrides?.ai_execution);
  if (!['binance', 'bybit'].includes(provider) || !/^[A-Z0-9]{3,32}$/.test(symbol)) throw Error('AI_CRYPTO_NATIVE_SCOPE_REQUIRED');
  const signedGet = await createAiCryptoNativeGet(db, account, request);
  const get = signedGet as (path: string, params?: Record<string, string | number>) => Promise<any>;
  const mirror=aiDemoSignalMirrorScope(account,approval);
  const reconcile=async()=>{
    const synced = await syncAiCryptoNativeLedgerArchive(db, account, proof, request, signedGet);
    if (synced.state !== 'READY') throw Error(synced.state === 'SKIPPED' ? synced.reason : synced.reason ?? 'AI_NATIVE_LEDGER_CATCH_UP_REQUIRED');
    if (baselineAt !== undefined && Date.parse(baselineAt) !== Date.parse(synced.scope.baselineAt)) throw Error('AI_NATIVE_LEDGER_BASELINE_CHANGED');
    let exchangePropDay:AiExchangePropDayEvidence|undefined;
    if(account.policy_overrides?.approved_prop_rules?.firm_profile===CFT_BYBIT_PROGRAM){
      if(!cryptoPropProgramMatchesProvider(account.policy_overrides.approved_prop_rules,account.provider)||!owner.program_terms)throw Error('AI_BYBIT_OFFICIAL_PROGRAM_TERMS_REQUIRED');
      const day=await db.rpc('ai_exchange_prop_daily_evidence',{p_scope:{...synced.scope,archiveId:synced.archive.archiveId,archiveVersion:synced.archive.version,observedAt:proof.observed_at}});
      if(day.error)throw Error(day.error.message?.includes('AI_EXCHANGE_PROP_RESET_HISTORY_REQUIRED')?'AI_EXCHANGE_PROP_RESET_HISTORY_REQUIRED':'AI_EXCHANGE_PROP_DAY_EVIDENCE_UNAVAILABLE');
      exchangePropDay=parseAiExchangePropDayEvidence(day.data,{scope:synced.scope,archive:synced.archive,terms:owner.program_terms,
        programInitialBalance:account.policy_overrides.approved_prop_rules.initial_balance,now:Date.now()});
    }
    return {synced,exchangePropDay};
  };
  // Other accounts keep ledger-first ordering. An approved mirror can read
  // the current market concurrently. No order can use partial evidence.
  const sequential=mirror?null:await reconcile();
  const raw = proof.account_state;
  const nativePositions = provider === 'binance' ? raw.open_binance_positions : raw.positions;
  if (!Array.isArray(nativePositions) || nativePositions.length > 24) throw Error('AI_CRYPTO_BOUNDED_CURRENT_POSITIONS_REQUIRED');
  const symbols = [...new Set([symbol, ...nativePositions.map((p: any) => p.symbol)])];
  if (symbols.some(s => typeof s !== 'string' || !/^[A-Z0-9]{3,32}$/.test(s))) throw Error('AI_CRYPTO_EXACT_SYMBOL_REQUIRED');
  const demoBybit=mirror?.provider==='BYBIT';
  if(demoBybit&&symbols.some(s=>!s.endsWith('USDT')))throw Error('BYBIT_DEMO_USDT_REQUIRED');
  const readMarket=()=>Promise.all([
    Promise.all(symbols.map(s=>get(provider === 'binance' ? '/fapi/v1/ticker/bookTicker' : '/v5/market/tickers', provider === 'binance' ? { symbol:s } : { category: 'linear', symbol:s }))),
    demoBybit ? [] : Promise.all(symbols.map(s => get(provider === 'binance' ? '/fapi/v1/commissionRate' : '/v5/account/fee-rate', provider === 'binance' ? { symbol: s } : { category: 'linear', symbol: s }))),
    get(provider === 'binance' ? '/fapi/v1/leverageBracket' : '/v5/market/risk-limit', provider === 'binance' ? { symbol } : { category: 'linear', symbol }),
    // The demo Bybit context already verifies the native wallet USD valuation.
    demoBybit ? null : (request === fetch ? readUsdtUsdConversion : createUsdtUsdConversionReader(request))(undefined,mirror?.provider==='BINANCE'),
    demoBybit ? get('/v5/execution/list',{category:'linear',settleCoin:'USDT',limit:50}).then(r=>demoTakerCost(r)) : null,
    mirror ? readDemoDepth(mirror.provider,symbol,request) : null,
  ]);
  const [{synced,exchangePropDay},[tickers,fees,brackets,conversion,demoCost,depthBook]]=
    sequential?[sequential,await readMarket()]:await Promise.all([reconcile(),readMarket()]);
  const quotesBySymbol:Record<string,{bid:number;ask:number;at:string}>={};
  for(let i=0;i<symbols.length;i++){
    const ticker=tickers[i],row=provider==='binance'?ticker:Array.isArray(ticker.list)&&ticker.list.length===1?ticker.list[0]:null;
    if(row?.symbol!==symbols[i])throw Error('AI_CRYPTO_EXACT_NATIVE_TICKER_REQUIRED');
    const bid=positive(row.bidPrice??row.bid1Price,'BID'),ask=positive(row.askPrice??row.ask1Price,'ASK'),at=new Date(n(provider==='binance'?row.time:ticker.__observedTime,'TICK_TIME')).toISOString();
    if(ask<bid||!fresh(at,Date.now()))throw Error('AI_CRYPTO_FRESH_BID_ASK_REQUIRED');quotesBySymbol[symbols[i]]={bid,ask,at};
  }
  const ticker=tickers[symbols.indexOf(symbol)],quoteRow = provider === 'binance' ? ticker : Array.isArray(ticker.list) && ticker.list.length === 1 ? ticker.list[0] : null;
  if (quoteRow?.symbol !== symbol) throw Error('AI_CRYPTO_EXACT_NATIVE_TICKER_REQUIRED');
  const bid = positive(quoteRow.bidPrice ?? quoteRow.bid1Price, 'BID'), ask = positive(quoteRow.askPrice ?? quoteRow.ask1Price, 'ASK');
  const at = new Date(n(provider === 'binance' ? quoteRow.time : ticker.__observedTime, 'TICK_TIME')).toISOString();
  if (ask < bid || !fresh(at, Date.now())) throw Error('AI_CRYPTO_FRESH_BID_ASK_REQUIRED');
  const feeRows = demoCost ? symbols.map(symbol=>({symbol,rate:demoCost.rate,source:demoCost})) : fees.map((fee: any, i) => {
    const f = provider === 'binance' ? fee : Array.isArray(fee.list) && fee.list.length === 1 ? fee.list[0] : null;
    if (f?.symbol !== symbols[i]) throw Error('AI_CRYPTO_EXACT_NATIVE_FEE_REQUIRED');
    const rate = n(f.takerCommissionRate ?? f.takerFeeRate, 'TAKER_FEE'); if (rate >= 1) throw Error('AI_CRYPTO_FEE_INVALID'); return { symbol: symbols[i], rate, source: f };
  });
  const costsBySymbol: Record<string, number> = {};
  for (const fee of feeRows) { const quote=quotesBySymbol[fee.symbol];costsBySymbol[fee.symbol] = 2 * quote.ask * fee.rate + quote.ask-quote.bid; }
  const bracketRows = provider === 'binance' ? Array.isArray(brackets) && brackets.length === 1 && brackets[0].symbol === symbol ? brackets[0].brackets : null : brackets.list;
  if (!Array.isArray(bracketRows) || !bracketRows.length || bracketRows.length > 100) throw Error('AI_CRYPTO_NATIVE_LEVERAGE_BRACKETS_REQUIRED');
  // The smallest bracket is an actual conservative provider limit, never an invented leverage cap.
  const first = [...bracketRows].sort((a, b) => Number(a.notionalCap ?? a.riskLimitValue) - Number(b.notionalCap ?? b.riskLimitValue))[0];
  const maxNotional = positive(first.notionalCap ?? first.riskLimitValue, 'BRACKET_NOTIONAL'), maxLeverage = positive(first.initialLeverage ?? first.maxLeverage, 'BRACKET_LEVERAGE');
  // Retain the size from the same authenticated ticker, never the scanner's book.
  const usdc=Number(raw.available_usdc);
  const depth = mirror ? {
    ...(depthBook?{demoDepth:depthBook}:{}),
    ...(mirror.provider==='BINANCE'&&raw.multi_assets_margin===false&&raw.provider_account_currency==='USDT'&&
        Number.isFinite(usdc)&&usdc>0&&Number(raw.available_usdt)>0&&
        Math.abs(Number(raw.available_usdt)-Number(raw.account_available_balance))<0.01
      ?{demoUsdcReference:usdc}:{}),
    bidSize: n(provider === 'binance' ? quoteRow.bidQty : quoteRow.bid1Size, 'BID_SIZE'),
    askSize: n(provider === 'binance' ? quoteRow.askQty : quoteRow.ask1Size, 'ASK_SIZE'),
  } : {};
  return { quote: { price: (bid + ask) / 2, bid, ask, ...depth, observedAt: at, identity: `${provider.toUpperCase()}:${account.environment}:${symbol}:USDT_PERPETUAL`, priceBasis: 'BID_ASK', instrumentType: 'USDT_PERPETUAL', quoteCurrency: 'USDT' },
    cost: { receiptId: `${provider}:${demoCost?'demo-taker-budget':'native-fee'}:${symbol}:${at}`, observedAt: at, costPerQuantity: costsBySymbol[symbol], ...(provider==='bybit'?{funding:observedAiBybitFunding(symbol,quoteRow,bybitInstrument,at,Date.now())}:{}), minimumClosingQuantity: NaN, minimumClosingNotionalAmount: NaN,
      leverageStep: 1, minimumLeverage: 1, bracketMaximumLeverage: maxLeverage, bracketMaximumNotionalAmount: maxNotional, marginEvidenceId: `${provider}:native-bracket:${symbol}:${at}`, // Both paths require a signed account fee and a current native book.
      // The receipt records whether the fee was paid or quoted and the buffer.
      source: 'SIGNED_ACCOUNT_FEE_AND_NATIVE_BID_ASK',
      sourceIds: demoCost?[symbol,at,`bybit:demo-taker:${demoCost.observed}:${demoCost.observedRate}:budget:${demoCost.rate}`]:[symbol,at] },
    costsBySymbol, transactions: [], executions: [], historyFrom: synced.scope.baselineAt, historyThrough: synced.archive.through, conversion, feeRows,
    archivedLedger: { scope: synced.scope, projection: synced.archive },...(exchangePropDay?{exchangePropDay}:{}) };
}

export function deriveCryptoAiNativeLedger(input: { account: any; native: AiCryptoNativeInputs; balance: number; baselineBalance: number; snapshotId: string },now=Date.now()): AiReconciledNativeLedger {
  const { account: a, native: h } = input, provider = String(a.provider).toUpperCase(), owner = parseAiExecutionAccountPolicy(a.policy_overrides.ai_execution), seen = new Set<string>(), days = new Set<string>(), daily = new Map<string, number>();
  if (h.archivedLedger) {
    const { scope } = h.archivedLedger, archived = parseAiNativeLedgerArchive(h.archivedLedger.projection, scope);
    if (archived.state !== 'READY' || scope.executionAccountId !== a.id || scope.customerId !== a.customer_id || scope.provider !== provider ||
      scope.environment !== String(a.environment).toUpperCase() || scope.providerAccountId !== a.account_id || scope.providerAccountIdentity !== a.provider_account_identity ||
      scope.executionInstanceId !== a.execution_instance_id || scope.credentialRef !== a.credential_ref || scope.accountPolicyVersion !== a.policy_version ||
      input.baselineBalance !== scope.baselineBalance || Date.parse(h.historyFrom) !== Date.parse(scope.baselineAt) || Date.parse(h.historyThrough) !== Date.parse(archived.through) ||
      h.transactions.length !== 0 || h.executions.length !== 0) throw Error('AI_NATIVE_LEDGER_RECONCILED_SCOPE_REQUIRED');
    const t = archived.totals;
    if (Math.abs(scope.baselineBalance + t.netRealizedTradingProfitAmount + t.depositsAmount - t.withdrawalsAmount + t.nonTradingAdjustmentsAmount - input.balance) > Math.max(1e-6, scope.baselineBalance * 1e-10)) throw Error('AI_CRYPTO_BASELINE_BALANCE_RECONCILIATION_REQUIRED');
    const day=verifiedAiExchangePropDay(a,h,now);
    return { receiptId: `native-archive:${archived.archiveId}:${archived.version}:${archived.receiptId}`, from: scope.baselineAt, through: archived.through, baselineBalance: scope.baselineBalance,
      ...t, qualifyingDayIds: day?.qualifyingDayIds??archived.qualifyingDayIds, entryDayIds: day?.entryDayIds??archived.entryDayIds,
      providerDayAtStart: day?.providerDayAtStart??scope.baselineAt.slice(0, 10), providerDayAtObservation: day?.providerDayAtObservation??archived.through.slice(0, 10),
      tradingDayBasis: day?.tradingDayBasis??archived.tradingDayBasis, sourceIds: [`native-archive:${archived.archiveId}`, `native-interval:${archived.receiptId}`] };
  }
  if(a.policy_overrides?.approved_prop_rules?.firm_profile===CFT_BYBIT_PROGRAM)throw Error('AI_EXCHANGE_PROP_DAY_EVIDENCE_REQUIRED');
  const start = Date.parse(h.historyFrom), end = Date.parse(h.historyThrough); let profit = 0, deposits = 0, withdrawals = 0, adjustments = 0, positiveAdjustments = 0;
  for (const r of h.transactions) {
    const id = String(provider === 'BINANCE' ? `${r.incomeType}:${r.tranId}` : r.id ?? ''), at = n(provider === 'BINANCE' ? r.time : r.transactionTime, 'LEDGER_TIME');
    if (!id || id.endsWith(':undefined') || seen.has(id) || at < start || at > end || (r.asset ?? r.currency) !== 'USDT') throw Error('AI_CRYPTO_EXACT_NATIVE_LEDGER_REQUIRED'); seen.add(id); if (at === start) continue;
    const type = String(provider === 'BINANCE' ? r.incomeType : r.type).toUpperCase();
    const amount = provider === 'BINANCE' ? n(r.income, 'INCOME', -Infinity) : n(r.change, 'WALLET_CHANGE', -Infinity);
    if (provider === 'BYBIT') {
      const transfer = ['TRANSFER_IN', 'TRANSFER_OUT'].includes(type);
      // Bybit explicitly represents non-applicable TRADE funding and transfer fees as blank.
      const funding = r.funding === '' && (type === 'TRADE' || transfer) ? 0 : n(r.funding, 'FUNDING', -Infinity);
      const fee = r.fee === '' && transfer ? 0 : n(r.fee, 'FEE', -Infinity);
      const expected = n(r.cashFlow, 'CASHFLOW', -Infinity) + funding - fee;
      if (Math.abs(expected - amount) > 1e-7) throw Error('AI_BYBIT_TRANSACTION_RECONCILIATION_REQUIRED');
    }
    if ((provider === 'BINANCE' && ['REALIZED_PNL', 'COMMISSION', 'FUNDING_FEE', 'INSURANCE_CLEAR'].includes(type)) || (provider === 'BYBIT' && ['TRADE', 'SETTLEMENT', 'DELIVERY'].includes(type))) {
      profit += amount; const day = new Date(at).toISOString().slice(0, 10); daily.set(day, (daily.get(day) ?? 0) + amount);
    } else if ((provider === 'BINANCE' && type === 'TRANSFER') || (provider === 'BYBIT' && ['TRANSFER_IN', 'TRANSFER_OUT'].includes(type))) { if (amount >= 0) deposits += amount; else withdrawals -= amount; }
    else if (provider === 'BINANCE' && ['WELCOME_BONUS', 'COMMISSION_REBATE', 'REFERRAL_KICKBACK', 'API_REBATE'].includes(type)) { adjustments += amount; positiveAdjustments += Math.max(0, amount); }
    else throw Error('AI_CRYPTO_UNCLASSIFIED_LEDGER_ADJUSTMENT');
  }
  const execIds = new Set<string>();
  for (const r of h.executions) {
    const id = String(r.execId ?? ''), at = n(r.execTime, 'EXECUTION_TIME');
    if (!id || execIds.has(id) || at < start || at > end || !text(r.symbol)) throw Error('AI_BYBIT_UNIQUE_EXECUTION_REQUIRED'); execIds.add(id);
    if (r.execType === 'Trade' && positive(r.execQty, 'EXECUTION_QUANTITY') > 0 && n(r.closedSize, 'CLOSED_SIZE') === 0) days.add(new Date(at).toISOString().slice(0, 10));
  }
  if (Math.abs(input.baselineBalance + profit + deposits - withdrawals + adjustments - input.balance) > Math.max(1e-6, input.baselineBalance * 1e-10)) throw Error('AI_CRYPTO_BASELINE_BALANCE_RECONCILIATION_REQUIRED');
  const terms = owner.program_terms, basis = terms?.tradingDayBasis ?? 'ENTRY_DAY';
  const qualifying = basis === 'PROFITABLE_DAY' ? [...daily].filter(([, v]) => v >= positive(a.policy_overrides?.approved_prop_rules?.initial_balance, 'PROGRAM_INITIAL_BALANCE') * positive(terms?.profitableDayMinimumPct, 'PROFITABLE_DAY_THRESHOLD') / 100).map(([day]) => day) : [...days];
  return { receiptId: `${provider}:ledger:${input.snapshotId}:${h.historyFrom}`, from: h.historyFrom, through: h.historyThrough, baselineBalance: input.baselineBalance,
    netRealizedTradingProfitAmount: profit, creditedTradingProfitAmount: profit, depositsAmount: deposits, withdrawalsAmount: withdrawals, nonTradingAdjustmentsAmount: adjustments, positiveNonTradingAdjustmentsAmount: positiveAdjustments,
    qualifyingDayIds: qualifying.sort(), entryDayIds:[...days].sort(), providerDayAtStart: h.historyFrom.slice(0, 10), providerDayAtObservation: h.historyThrough.slice(0, 10), tradingDayBasis: basis, sourceIds: [...seen, ...execIds].sort() };
}
const text = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
