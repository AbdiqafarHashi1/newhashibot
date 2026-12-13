import type {AccountExecutionContext, AccountPolicy, BrainProvider} from './account-execution-brain/types.ts';
import {exposureFactors, type RiskPosition} from './portfolio-exposure.ts';

/** Capacity concerns NEW_ENTRY only. Native positions and their management are never mutated. */
export const AI_CAPACITY_SCHEMA = 'ai-execution-capacity/v1' as const;
const integer = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const nonnegative = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const text = (v: unknown): v is string => typeof v === 'string' && v.trim() === v && v.length > 0;
const databaseAmount = (v: unknown) => (typeof v === 'number' || (typeof v === 'string' && /^\d+(?:\.\d+)?$/.test(v))) && nonnegative(Number(v));

export function aiRequiredPositionSlots(provider: string, management: {kind: string}): 1 | 2 {
  if (!['BINANCE', 'BYBIT', 'MT5_PERSONAL', 'MT5_PROP'].includes(provider) || !['FULL_TARGET', 'TP1_THEN_RUNNER'].includes(management?.kind)) throw Error('AI_POSITION_CAPACITY_MANAGEMENT_REQUIRED');
  return provider.startsWith('MT5') && management.kind === 'TP1_THEN_RUNNER' ? 2 : 1;
}

export interface AiCapacityPolicy {
  baseMaximum: number;
  presetMaximum: number;
  configuredMaximum: number;
  maximumPositions: number;
  maximumPerSymbol: number;
  portfolioRiskPct: number;
  correlatedRiskPct: number;
}
/** AI uses the saved preset and explicit limits, without legacy House-Money multipliers. */
export function resolveAiCapacityPolicy(base: AccountPolicy, configuration: Record<string, unknown>): AiCapacityPolicy {
  const limits: Record<string, {positions: number; open: number}> = {
    CONSERVATIVE: {positions: 2, open: 2}, BALANCED: {positions: 4, open: 3},
    GROWTH: {positions: 6, open: 6}, PROP_SAFE: {positions: 3, open: 1.5},
  };
  const declared = limits[String(configuration.preset)];
  if (!declared || (base.account_type !== 'PERSONAL' && configuration.preset !== 'PROP_SAFE')) throw Error('AI_POSITION_CAPACITY_POLICY_REQUIRED');
  const presetMaximum = base.account_type === 'PROP_INSTANT' ? 2 : declared.positions;
  const configuredMaximum = configuration.maxConcurrentPositions === undefined ? (configuration.preset === 'PROP_SAFE' ? 2 : presetMaximum) : configuration.maxConcurrentPositions;
  if (!integer(base.max_open_positions_total) || !integer(base.max_open_positions_per_symbol) || !integer(configuredMaximum) || configuredMaximum > presetMaximum) throw Error('POLICY_BOUND_VIOLATION:maxConcurrentPositions');
  const openMaximum = base.account_type === 'PROP_INSTANT' ? .7 : declared.open;
  const open = configuration.maxOpenRiskPct ?? openMaximum;
  const correlated = configuration.maxCorrelatedRiskPct ?? open;
  if (!nonnegative(open) || open <= 0 || open > openMaximum || !nonnegative(correlated) || correlated <= 0 || correlated > open || !nonnegative(base.max_portfolio_risk_pct) || base.max_portfolio_risk_pct <= 0) throw Error('AI_POSITION_CAPACITY_RISK_POLICY_REQUIRED');
  return {baseMaximum: base.max_open_positions_total, presetMaximum, configuredMaximum,
    maximumPositions: Math.min(base.max_open_positions_total, presetMaximum, configuredMaximum), maximumPerSymbol: base.max_open_positions_per_symbol,
    portfolioRiskPct: Math.min(base.max_portfolio_risk_pct, open), correlatedRiskPct: Math.min(base.max_portfolio_risk_pct, correlated)};
}

export interface AiCapacityReservation {
  decision_id: string; customer_id: string; execution_account_id: string;
  state: 'RESERVED' | 'SUBMITTED' | 'UNCERTAIN' | 'OBSERVED'; observed_evidence_id?: string | null;
  canonical_symbol: string; provider_symbol: string; position_slots: number; management_kind: 'FULL_TARGET' | 'TP1_THEN_RUNNER';
  risk_amount: number; margin_amount: number; notional_amount: number;
}
export interface AiCapacityReceipt {
  schema: typeof AI_CAPACITY_SCHEMA; executionAuthorized: false; existingManagementAffected: false;
  accountId: string; customerId: string; provider: BrainProvider; providerEvidenceId: string;
  symbol: string; logicalSetupsRequested: 1; physicalPositionsRequired: number;
  openPhysicalPositions: number; reservedPhysicalPositions: number;
  baseMaximum: number; presetMaximum: number; configuredMaximum: number; maximumPositions: number; maximumPerSymbol: number;
  sameSymbolOccupied: number; availablePhysicalPositions: number;
  reservedRiskAmount: number; reservedMarginAmount: number; reservedNotionalAmount: number;
  portfolioRiskPct: number; correlatedRiskPct: number; correlatedOpenRiskAmount: number;
  pendingExposure: RiskPosition[]; reasonCodes: string[];
}

export function assessAiExecutionCapacity(input: {
  accountId: string; customerId: string; provider: BrainProvider; providerEvidenceId: string;
  symbol: string; providerSymbol: string; management: {kind: string}; context: AccountExecutionContext;
  policy: AiCapacityPolicy; reservations: unknown; personalMaximumPositions?: number;
}): AiCapacityReceipt {
  const {context: c, policy: p} = input, required = aiRequiredPositionSlots(input.provider, input.management);
  if (!text(input.accountId) || !text(input.customerId) || !text(input.providerEvidenceId) || !text(input.symbol) || !text(input.providerSymbol) || !Array.isArray(input.reservations) || !Array.isArray(c?.open_positions) || c.account_id !== input.accountId || c.user_id !== input.customerId || c.provider !== input.provider || c.exposure.active_position_count !== c.open_positions.length || !Number.isFinite(c.balance) || c.balance <= 0) throw Error('AI_ACCOUNT_CAPACITY_EVIDENCE_REQUIRED');
  if (input.personalMaximumPositions !== undefined && !integer(input.personalMaximumPositions)) throw Error('AI_PERSONAL_POSITION_CAPACITY_REQUIRED');
  const maximum = Math.min(p.maximumPositions, input.personalMaximumPositions ?? Infinity), reasons: string[] = [];
  let reservedRisk = 0, reservedMargin = 0, reservedNotional = 0, reservedSlots = 0, sameSymbol = 0;
  const pending: RiskPosition[] = [], all: {symbol: string; risk: number}[] = [], tickets = new Set<string>(), ids = new Set<string>();
  for (const position of c.open_positions) {
    // Broker aliases must come from an exact observed contract; no punctuation or suffix guessing.
    const symbol = position.canonical_symbol ?? (position.symbol === input.providerSymbol ? input.symbol : position.symbol);
    if (!text(position.ticket_or_id) || tickets.has(position.ticket_or_id) || !text(symbol) || !nonnegative(position.open_risk_amount) || !nonnegative(position.open_risk_pct)) throw Error('AI_NATIVE_POSITION_CAPACITY_EVIDENCE_REQUIRED');
    tickets.add(position.ticket_or_id); all.push({symbol, risk: position.open_risk_amount});
    if (symbol === input.symbol || position.symbol === input.providerSymbol) sameSymbol++;
  }
  for (const value of input.reservations) {
    const r = value as AiCapacityReservation;
    if (!r || !text(r.decision_id) || ids.has(r.decision_id) || r.customer_id !== input.customerId || r.execution_account_id !== input.accountId || !['RESERVED', 'SUBMITTED', 'UNCERTAIN', 'OBSERVED'].includes(r.state) || !text(r.canonical_symbol) || !text(r.provider_symbol) || r.position_slots !== aiRequiredPositionSlots(input.provider, {kind: r.management_kind}) || !databaseAmount(r.risk_amount) || Number(r.risk_amount) <= 0 || !databaseAmount(r.margin_amount) || !databaseAmount(r.notional_amount) || Number(r.notional_amount) <= 0) throw Error('AI_ACCOUNT_RESERVATION_EVIDENCE_REQUIRED');
    ids.add(r.decision_id);
    if (r.state === 'UNCERTAIN') reasons.push('AI_ACCOUNT_SUBMISSION_RECONCILIATION_REQUIRED');
    // Only the exact reconciled native snapshot consumes these positions already.
    if (r.state === 'OBSERVED' && r.observed_evidence_id === input.providerEvidenceId) continue;
    reservedSlots += r.position_slots; reservedRisk += Number(r.risk_amount); reservedMargin += Number(r.margin_amount); reservedNotional += Number(r.notional_amount);
    all.push({symbol: r.canonical_symbol, risk: Number(r.risk_amount)});
    pending.push({symbol: r.canonical_symbol, open_risk_pct: Number(r.risk_amount) / c.balance * 100});
    if (r.canonical_symbol === input.symbol || r.provider_symbol === input.providerSymbol) sameSymbol++;
  }
  const factors = exposureFactors(input.symbol), factorRisk: Record<string, number> = {};
  if (factors.includes('UNCLASSIFIED')) reasons.push('CORRELATION_EVIDENCE_UNAVAILABLE');
  for (const position of all) {
    const f = exposureFactors(position.symbol);
    if (position.risk > 0 && f.includes('UNCLASSIFIED')) reasons.push('CORRELATION_EVIDENCE_UNAVAILABLE');
    for (const factor of f) factorRisk[factor] = (factorRisk[factor] ?? 0) + position.risk;
  }
  if (c.open_positions.length + reservedSlots + required > maximum) reasons.push('AI_PHYSICAL_POSITION_CAPACITY_REACHED');
  // One split setup may create two tickets; it is admitted atomically before either exists.
  if (sameSymbol >= p.maximumPerSymbol) reasons.push('AI_SYMBOL_POSITION_CAPACITY_REACHED');
  return {schema: AI_CAPACITY_SCHEMA, executionAuthorized: false, existingManagementAffected: false,
    accountId: input.accountId, customerId: input.customerId, provider: input.provider, providerEvidenceId: input.providerEvidenceId,
    symbol: input.symbol, logicalSetupsRequested: 1, physicalPositionsRequired: required,
    openPhysicalPositions: c.open_positions.length, reservedPhysicalPositions: reservedSlots,
    baseMaximum: p.baseMaximum, presetMaximum: p.presetMaximum, configuredMaximum: p.configuredMaximum,
    maximumPositions: maximum, maximumPerSymbol: p.maximumPerSymbol, sameSymbolOccupied: sameSymbol,
    availablePhysicalPositions: Math.max(0, maximum - c.open_positions.length - reservedSlots),
    reservedRiskAmount: reservedRisk, reservedMarginAmount: reservedMargin, reservedNotionalAmount: reservedNotional,
    portfolioRiskPct: p.portfolioRiskPct, correlatedRiskPct: p.correlatedRiskPct,
    correlatedOpenRiskAmount: Math.max(0, ...factors.map(f => factorRisk[f] ?? 0)),
    pendingExposure: pending, reasonCodes: [...new Set(reasons)]};
}
