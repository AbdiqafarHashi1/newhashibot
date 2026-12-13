import type { AiReconciledNativeLedger, AiNativeCostEvidence, AiNativeQuoteEvidence, AiNativeAccountEvidence } from './ai-native-account-evidence.ts';
import type { AccountExecutionContext } from './account-execution-brain/types.ts';
import { parseAiExecutionAccountPolicy } from './ai-execution-account-policy.ts';
import { phase3ProviderDay } from './phase3-mt5-ledger.ts';
import { isAccountObjectiveProgramTerms } from './account-objective-evidence.ts';
const num = (v: unknown, name: string, low = -Infinity): number => { if (v === null || v === undefined || typeof v === 'boolean' || String(v).trim() === '' || !Number.isFinite(Number(v)) || Number(v) < low) throw Error(`AI_MT5_${name}_REQUIRED`); return Number(v); };
const ms = (v: unknown, name: string): number => { const at = typeof v === 'string' ? Date.parse(v) : NaN; if (!Number.isFinite(at)) throw Error(`AI_MT5_${name}_REQUIRED`); return at; };
const fresh = (v: unknown, now: number, max = 60_000) => { const t = ms(v, 'OBSERVATION_TIME'); return t <= now && now - t <= max; };

/** Cell47 operating presets are not official terms; require the separately verified account contract. */
export function approvedMt5AiCryptoPropProfile(a: any) {
  const owner = parseAiExecutionAccountPolicy(a.policy_overrides?.ai_execution), r = a.policy_overrides?.approved_prop_rules, t = owner.program_terms;
  if (owner.market !== 'crypto' || a.provider !== 'MT5_PROP' || r?.bundle !== 'CELL47_CRYPTO_PROP' || !['CFT_2STEP', 'BRIGHT_2STEP'].includes(r.firm_profile) ||
    r.execution_account_id !== a.id || r.customer_id !== a.customer_id || r.policy_version !== a.policy_version || !text(r.approved_by) || !Number.isFinite(Date.parse(r.approved_at)) ||
    !isAccountObjectiveProgramTerms(t) || t.accountId !== a.id || t.customerId !== a.customer_id || t.policyVersion !== a.policy_version || t.phase !== r.account_stage || !text(r.profile_revision) || t.profileRevision !== r.profile_revision ||
    (a.account_mode === 'PROP_FUNDED' ? t.phase !== 'FUNDED' : a.account_mode !== 'PROP_EVALUATION' || !['PHASE_1', 'PHASE_2'].includes(t.phase))) throw Error('AI_MT5_OFFICIAL_CRYPTO_PROGRAM_TERMS_REQUIRED');
  if (!text(r.reset_timezone)) throw Error('AI_MT5_PROVIDER_RESET_CLOCK_REQUIRED');
  try { new Intl.DateTimeFormat('en', { timeZone: r.reset_timezone }).format(); } catch { throw Error('AI_MT5_PROVIDER_RESET_CLOCK_REQUIRED'); }
  return { schema_version: 'ai-source-bound-crypto-prop/v1', program_id: r.firm_profile, profile_version: t.profileRevision,
    source_reference: t.sourceReference, reset_timezone: r.reset_timezone, initial_balance: num(r.initial_balance, 'INITIAL_BALANCE', Number.MIN_VALUE),
    // Common Brain policy stays at least as restrictive as its observed high-water
    // guard; objective evidence separately retains the official static floor.
    drawdown_model: 'CONSERVATIVE_OBSERVED_HIGH_WATER', daily_loss_cap_pct: t.dailyLossPct, total_loss_cap_pct: t.totalLossPct,
    min_trading_days: t.minimumTradingDays, news_trading_allowed: t.newsTradingAllowed, weekend_holding_allowed: t.weekendHoldingAllowed,
    breach_status: 'HEALTHY' };
}

/** Reconciles complete native deals from the approved baseline; cash adjustments never become profit. */
export function deriveMt5AiNativeLedger(input: { account: any; proof: any; tracking: any; history?: any; cycle?: any }, now = Date.now()): AiReconciledNativeLedger {
  const { account: a, proof: p, tracking: t, history: h, cycle } = input, owner = parseAiExecutionAccountPolicy(a.policy_overrides?.ai_execution), personal = a.account_mode === 'PERSONAL';
  const terms = owner.program_terms, rules = a.policy_overrides?.approved_prop_rules;
  const baselineAt = personal ? owner.personal_capital?.baselineAt : a.account_mode === 'PROP_EVALUATION' ? t.inception_at : cycle?.baseline_observed_at;
  const baseline = num(personal ? owner.personal_capital?.baselineCashBalanceAmount : a.account_mode === 'PROP_EVALUATION' ? rules?.initial_balance : cycle?.baseline_balance, 'APPROVED_BASELINE_BALANCE', Number.MIN_VALUE);
  const start = ms(baselineAt, 'APPROVED_BASELINE_TIME'), observed = ms(p.captured_at, 'SNAPSHOT_TIME');
  if (p.owner_id !== a.customer_id || String(p.account_id) !== String(a.provider_account_identity) || p.terminal_authenticated !== true || p.read_status?.history !== true || !fresh(p.captured_at, now)) throw Error('AI_MT5_AUTHENTICATED_HISTORY_REQUIRED');
  const coverage = p.terminal_identity?.history_coverage;
  const from = h?.covered_from ?? coverage?.from, through = h?.covered_to ?? coverage?.to;
  if (ms(from, 'HISTORY_FROM') > start || ms(through, 'HISTORY_THROUGH') < observed - 1000 || ms(through, 'HISTORY_THROUGH') > observed + 5000) throw Error('AI_MT5_COMPLETE_BASELINE_HISTORY_REQUIRED');
  if (h && (h.execution_account_id !== a.id || h.customer_id !== a.customer_id || h.currency !== p.currency || String(h.snapshot_id) !== String(p.id) || h.continuity_state !== 'OBSERVED')) throw Error('AI_MT5_LEDGER_SCOPE_REQUIRED');
  const rows = h?.deals ?? p.history;
  if (!Array.isArray(rows)) throw Error('AI_MT5_DEAL_ARRAY_REQUIRED');
  const profile = personal ? { reset_timezone: 'UTC' } : rules;
  if (!profile?.reset_timezone) throw Error('AI_MT5_PROVIDER_RESET_CLOCK_REQUIRED');
  const dayFor = (at: number, stored: unknown): string => {
    if (typeof stored === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(stored)) return stored;
    if (profile.reset_timezone === 'BROKER_SERVER') throw Error('AI_MT5_HISTORICAL_PROVIDER_DAY_REQUIRED');
    return phase3ProviderDay(at, profile, p);
  };
  const ids = new Set<string>(), entryDays = new Set<string>(), daily = new Map<string, number>();
  let profit = 0, deposits = 0, withdrawals = 0, adjustments = 0, positiveAdjustments = 0;
  for (const row of rows) {
    const d = row.deal ?? row, id = String(d.ticket ?? ''), at = d.time_msc === undefined ? num(d.time, 'DEAL_TIME') * 1000 : num(d.time_msc, 'DEAL_TIME');
    if (!id || ids.has(id) || at > observed + 1000) throw Error('AI_MT5_UNIQUE_CURRENT_DEALS_REQUIRED');
    ids.add(id); if (at <= start) continue;
    const type = num(d.type, 'DEAL_TYPE'), net = ['profit', 'commission', 'swap', 'fee'].reduce((sum, key) => sum + num(d[key], `DEAL_${key.toUpperCase()}`), 0);
    if (type === 0 || type === 1) {
      const entry = num(d.entry, 'DEAL_ENTRY'); num(d.volume, 'DEAL_VOLUME', Number.MIN_VALUE);
      if (![0, 1, 3].includes(entry)) throw Error('AI_MT5_HEDGING_DEAL_HISTORY_REQUIRED');
      const day = dayFor(at, row.provider_day); profit += net; daily.set(day, (daily.get(day) ?? 0) + net); if (entry === 0) entryDays.add(day);
    } else if (type === 2) { if (net > 0) deposits += net; else withdrawals -= net; }
    else if (type === 3) { /* Native MT5 credit changes credit/equity, not the cash balance. */ }
    else if ([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17].includes(type)) { adjustments += net; positiveAdjustments += Math.max(0, net); }
    else throw Error('AI_MT5_UNKNOWN_CASH_ADJUSTMENT_REQUIRED');
  }
  const balance = num(p.balance, 'CURRENT_BALANCE', Number.MIN_VALUE);
  if (Math.abs(baseline + profit + deposits - withdrawals + adjustments - balance) > Math.max(1e-6, baseline * 1e-10)) throw Error('AI_MT5_BASELINE_LEDGER_BALANCE_MISMATCH');
  const basis = personal ? 'ENTRY_DAY' : terms?.tradingDayBasis ?? 'ENTRY_DAY';
  const qualifying = basis === 'PROFITABLE_DAY' ? [...daily].filter(([, amount]) => amount >= num(rules?.initial_balance, 'INITIAL_BALANCE', Number.MIN_VALUE) * num(terms?.profitableDayMinimumPct, 'PROFITABLE_DAY_THRESHOLD', Number.MIN_VALUE) / 100).map(([day]) => day) : [...entryDays];
  return { receiptId: `mt5-ledger:${p.id}:${baselineAt}`, from: baselineAt, through: p.captured_at, baselineBalance: baseline,
    netRealizedTradingProfitAmount: profit, creditedTradingProfitAmount: profit, depositsAmount: deposits, withdrawalsAmount: withdrawals, nonTradingAdjustmentsAmount: adjustments, positiveNonTradingAdjustmentsAmount: positiveAdjustments,
    qualifyingDayIds: qualifying.sort(), entryDayIds:[...entryDays].sort(),providerDayAtStart: phase3ProviderDay(start, profile, p), providerDayAtObservation: phase3ProviderDay(observed, profile, p),
    tradingDayBasis: basis, sourceIds: [...ids].sort() };
}

export function observedMt5AiCosts(input: { account: any; proof: any; row: any; context: AccountExecutionContext }, now = Date.now()): { cost: AiNativeCostEvidence; quote: AiNativeQuoteEvidence } {
  const { account: a, proof: p, row: s, context: c } = input, owner = parseAiExecutionAccountPolicy(a.policy_overrides?.ai_execution), m = s?.margin_evidence;
  if (!m || m.schema !== 'mt5-native-margin/v1' || String(m.account_id) !== String(a.provider_account_identity) || String(m.account_login) !== String(p.terminal_identity?.account_login) ||
    m.account_server !== p.terminal_identity?.account_server || m.account_currency !== p.currency || Number(m.leverage) !== c.leverage || m.broker_symbol !== s.broker_symbol ||
    !fresh(m.observed_at, now) || !fresh(m.tick_at, now, 30_000) || !fresh(s.tick_at, now, 30_000) || !text(m.evidence_id)) throw Error('AI_MT5_NATIVE_MARGIN_SCOPE_REQUIRED');
  const bid = num(s.bid, 'BID', Number.MIN_VALUE), ask = num(s.ask, 'ASK', Number.MIN_VALUE);
  if (ask < bid || Number(m.bid) !== bid || Number(m.ask) !== ask) throw Error('AI_MT5_MARGIN_QUOTE_CHANGED');
  const reference = num(m.reference_volume, 'MARGIN_REFERENCE_VOLUME', Number.MIN_VALUE), buy = num(m.buy_margin, 'BUY_MARGIN', 0), sell = num(m.sell_margin, 'SELL_MARGIN', 0);
  const history = p.history;
  if (p.read_status?.history !== true || !Array.isArray(history)) throw Error('AI_MT5_NATIVE_COST_HISTORY_REQUIRED');
  let worstCost = -1; const sourceIds: string[] = [];
  for (const d of history) {
    if (d.symbol !== s.broker_symbol || ![0, 1].includes(Number(d.type))) continue;
    const at = d.time_msc === undefined ? num(d.time, 'COST_TIME') * 1000 : num(d.time_msc, 'COST_TIME');
    if (at > now || now - at > 7 * 86400000) continue;
    const volume = num(d.volume, 'COST_VOLUME', Number.MIN_VALUE), commission = num(d.commission, 'COMMISSION'), fee = num(d.fee, 'FEE'), swap = num(d.swap, 'SWAP');
    if (!text(String(d.ticket ?? ''))) throw Error('AI_MT5_NATIVE_COST_ID_REQUIRED');
    worstCost = Math.max(worstCost, (Math.abs(commission) + Math.abs(fee) + Math.max(0, -swap)) / volume); sourceIds.push(String(d.ticket));
  }
  if (worstCost < 0) throw Error('AI_MT5_OBSERVED_SYMBOL_COST_ESTIMATE_REQUIRED');
  const tickValue = num(s.tick_value, 'TICK_VALUE', Number.MIN_VALUE), tick = num(s.tick_size, 'TICK_SIZE', Number.MIN_VALUE);
  const observedAt = p.captured_at;
  return { cost: { receiptId: `mt5-native-cost:${p.id}:${s.broker_symbol}`, observedAt, costPerQuantity: 2 * worstCost + (ask - bid) / tick * tickValue,
    minimumClosingQuantity: num(s.volume_min, 'MINIMUM_CLOSE_VOLUME', Number.MIN_VALUE), minimumClosingNotionalAmount: 0,
    leverageStep: 1, minimumLeverage: c.leverage, bracketMaximumLeverage: c.leverage, bracketMaximumNotionalAmount: num(s.volume_max, 'MAXIMUM_VOLUME', Number.MIN_VALUE) * num(s.contract_size, 'CONTRACT_SIZE', Number.MIN_VALUE) * ask * num(s.quote_to_account_conversion, 'QUOTE_CONVERSION', Number.MIN_VALUE),
    marginEvidenceId: m.evidence_id, providerCalculatedMarginPerQuantity: Math.max(buy, sell) / reference,
    source: 'CURRENT_NATIVE_MARGIN_AND_CONSERVATIVE_SAME_SYMBOL_DEAL_COST_ESTIMATE', sourceIds: [...new Set(sourceIds)].sort() },
    quote: { price: (bid + ask) / 2, bid, ask, observedAt: s.tick_at, identity: `MT5:${a.provider_account_identity}:${s.broker_symbol}`,
      priceBasis: 'BID_ASK', instrumentType: owner.market === 'crypto' ? 'CRYPTO_CFD' : 'FOREX_CFD', quoteCurrency: s.currency_profit } };
}
const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
export function observedMt5AiManagement(account: any, proof: any): AiNativeAccountEvidence['management'] {
  const m = proof.terminal_identity?.ai_management;
  return m?.schema === 'ai-execution-management/v1' && m.version === '1' && Array.isArray(m.kinds) && m.kinds.includes('FULL_TARGET') && m.breakEven === true && m.maximumHoldingSeconds >= 86400 &&
    proof.owner_id === account.customer_id && String(proof.account_id) === String(account.provider_account_identity) && proof.terminal_authenticated === true ?
    { schema: 'ai-execution-management/v1', version: '1', sourceReference: `mt5-snapshot:${proof.id}`, kinds: m.kinds.filter((k: unknown) => k === 'FULL_TARGET' || k === 'TP1_THEN_RUNNER'), breakEven: m.breakEven, maximumHoldingSeconds: m.maximumHoldingSeconds } : null;
}
