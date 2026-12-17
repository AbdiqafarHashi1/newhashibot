import { useCallback, useEffect, useRef, useState } from 'react';
import type { assessSignalModeReadiness } from '../../supabase/functions/_shared/signal-mode-readiness';

export type SignalModeReadiness = ReturnType<typeof assessSignalModeReadiness>;
export type SignalMarketScope = 'ALL' | 'VIP_CRYPTO' | 'VIP_FOREX_GOLD';
export type SignalReadinessFreshness = 'LOADING' | 'UNAVAILABLE' | 'STALE' | 'CURRENT';
export const SIGNAL_READINESS_MAX_AGE_MS = 5 * 60_000;

const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const listOfStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(item => typeof item === 'string');

/** Reject missing/old endpoints instead of turning absent fields into healthy zeroes. */
export function parseSignalModeReadiness(response: unknown): SignalModeReadiness {
  const data = record(response) && response.state === 'OK' ? response.data : undefined;
  const invalid = () => new Error('The readiness response is unavailable or does not match this release. Check backend deployment and administrator access.');
  if (!record(data) || data.schema !== 'signal-mode-readiness/v2' || data.readOnly !== true ||
    !record(data.scope)||!['AI_ONLY','AI_PLUS_APPROVED'].includes(String(data.scope.source_mode))||!Array.isArray(data.scope.markets)||!data.scope.markets.length||new Set(data.scope.markets).size!==data.scope.markets.length||data.scope.markets.some(m=>m!=='crypto'&&m!=='forex')||
    data.connectedDeliveryProven !== false || typeof data.observedAt !== 'string' || !Number.isFinite(Date.parse(data.observedAt)) ||
    !['PREPARATION_REQUIRED', 'PREPARED_SCANNER_PAUSED', 'CONFIGURED_SCANNER_ON'].includes(String(data.state)) ||
    typeof data.scannerOnlyConfigurationReady !== 'boolean' || !record(data.ai) || data.ai.independentSourceControl!==true || data.ai.accountExecutionProven!==false ||
    !['OFF','SHADOW','PUBLISH','UNAVAILABLE'].includes(String(data.ai.sourceMode)) || !['OFF','SHADOW','RERANK','REVIEW','UNAVAILABLE'].includes(String(data.ai.reviewMode)) ||
    !(data.ai.profileRevision===null||typeof data.ai.profileRevision==='number'&&Number.isSafeInteger(data.ai.profileRevision)&&data.ai.profileRevision>0&&data.ai.profileRevision<=2_147_483_647) || !Array.isArray(data.ai.consumers) || !record(data.finalSwitch) ||
    data.finalSwitch.key !== 'scanner_config.is_enabled' || typeof data.finalSwitch.enabled !== 'boolean' ||
    !Number.isInteger(data.sourceApprovedStrategyIds) || Number(data.sourceApprovedStrategyIds) <= 0 ||
    !Number.isInteger(data.preparedStrategyIds) || Number(data.preparedStrategyIds) < 0 ||
    !Array.isArray(data.checks) || !data.checks.length || !data.checks.every(check => record(check) &&
      typeof check.key === 'string' && typeof check.reason === 'string' && typeof check.ready === 'boolean' &&
      ['signals', 'intelligence', 'incentives', 'membership'].includes(String(check.feature))) ||
    !Array.isArray(data.strategies) || !data.strategies.every(strategy => record(strategy) &&
      typeof strategy.id === 'string' && typeof strategy.version === 'string' && typeof strategy.state === 'string' &&
      typeof strategy.ready === 'boolean' && listOfStrings(strategy.symbols) &&
      ['VIP_CRYPTO', 'VIP_FOREX_GOLD'].includes(String(strategy.channel))) ||
    !Array.isArray(data.channels) || data.channels.length !== 4 || new Set(data.channels.map(channel => record(channel) ? channel.audience : undefined)).size !== 4 || !data.channels.every(channel => record(channel) &&
      ['VIP_CRYPTO', 'VIP_FOREX_GOLD', 'FREE', 'ADMIN'].includes(String(channel.audience)) &&
      typeof channel.ready === 'boolean' && typeof channel.enabled === 'boolean' &&
      (channel.chatId === null || typeof channel.chatId === 'string' || typeof channel.chatId === 'number') &&
      (channel.verifiedAt === null || typeof channel.verifiedAt === 'string')) ||
    !record(data.features) || !['signals', 'intelligence', 'incentives', 'membership'].every(feature => {
      const row = (data.features as Record<string, unknown>)[feature];
      return record(row) && typeof row.inScope==='boolean' && typeof row.configured === 'boolean' && listOfStrings(row.blockers);
    }) || !listOfStrings(data.remainingLiveEvidence)) throw invalid();

  const rows = data.strategies as Array<{ ready: boolean }>;
  const checks = data.checks as Array<{ ready: boolean }>;
  if (rows.length !== data.sourceApprovedStrategyIds || rows.filter(row => row.ready).length !== data.preparedStrategyIds ||
    data.scannerOnlyConfigurationReady !== checks.every(check => check.ready) ||
    data.state !== (data.scannerOnlyConfigurationReady ? data.finalSwitch.enabled ? 'CONFIGURED_SCANNER_ON' : 'PREPARED_SCANNER_PAUSED' : 'PREPARATION_REQUIRED')) throw invalid();
  return data as unknown as SignalModeReadiness;
}

export function signalReadinessFreshness(data: SignalModeReadiness | null, loading: boolean, error: string | null, now = Date.now()): SignalReadinessFreshness {
  if (!data) return loading ? 'LOADING' : 'UNAVAILABLE';
  const age = now - Date.parse(data.observedAt);
  return error || !Number.isFinite(age) || age > SIGNAL_READINESS_MAX_AGE_MS || age < -60_000 ? 'STALE' : 'CURRENT';
}

export function signalMarketScope(value: string | null | undefined): SignalMarketScope {
  if (['crypto', 'VIP_CRYPTO', 'crypto_vip'].includes(value ?? '')) return 'VIP_CRYPTO';
  if (['forex', 'forex-gold', 'VIP_FOREX_GOLD', 'forex_vip'].includes(value ?? '')) return 'VIP_FOREX_GOLD';
  return 'ALL';
}

export function signalStrategyInMarket(strategyId: string, market: SignalMarketScope): boolean {
  return market === 'ALL' || (strategyId.startsWith('FX-') ? 'VIP_FOREX_GOLD' : 'VIP_CRYPTO') === market;
}

export function signalMarketTypes(market: SignalMarketScope): string[] {
  return market === 'VIP_CRYPTO' ? ['crypto'] : market === 'VIP_FOREX_GOLD' ? ['forex', 'metal', 'metals', 'gold'] : ['crypto', 'forex', 'metal', 'metals', 'gold'];
}

export function signalPublicationDestinations(market: SignalMarketScope): string[] {
  return market === 'ALL' ? ['vip_crypto', 'vip_forex_gold'] : [market.toLowerCase()];
}

export function hasTelegramReceipt(part: { state?: unknown; telegram_message_id?: unknown }): boolean {
  return part.state === 'DELIVERED' && (typeof part.telegram_message_id === 'string' || typeof part.telegram_message_id === 'number') && String(part.telegram_message_id).trim().length > 0;
}

/** Display the stored strategy plan/result without inventing a universal TP or BE. */
export function signalPublicationTerms(payload: unknown) {
  const envelope = record(payload) ? payload : {};
  const plan = record(envelope.lifecycle) ? envelope.lifecycle : envelope;
  const text = (value: unknown) => typeof value === 'string' && value.length ? value : null;
  const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;
  const status = text(plan.signal_status ?? plan.outcome);
  return {
    symbol: text(plan.symbol), direction: text(plan.direction), strategy: text(plan.strategy_id), status,
    reference: text(envelope.setup_id), entry: number(plan.entry_price ?? plan.projected_entry ?? plan.entry),
    stop: number(plan.sl ?? plan.initial_stop), target: number(plan.tp1), exitLevel: number(plan.level),
    netR: status === 'UNRESOLVED' ? null : number(plan.net_r),
    entryDeadline: text(plan.entry_expires_at), management: text(plan.management),
  };
}

async function fetchReadiness(): Promise<unknown> {
  const { supabase, isSupabaseClientEnabled } = await import('../lib/supabase');
  if (!isSupabaseClientEnabled) throw new Error('A connected backend and administrator session are required to inspect readiness.');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const { data, error } = await supabase.functions.invoke('phase-o-agents', {
      body: { action: 'SIGNAL_MODE_READINESS' }, signal: controller.signal,
    });
    if (error) throw new Error('Readiness could not be loaded. Check backend availability and administrator access, then retry.');
    return data;
  } finally { clearTimeout(timeout); }
}

// Share only work in progress, scoped to the signed-in session. No stale snapshot is
// cached across users, and an unavailable backend is never polled in a retry loop.
const inFlight = new Map<string, Promise<SignalModeReadiness>>();
export function requestSignalModeReadiness(sessionKey: string, request: () => Promise<unknown> = fetchReadiness): Promise<SignalModeReadiness> {
  const pending = inFlight.get(sessionKey);
  if (pending) return pending;
  const next = Promise.resolve().then(request).then(parseSignalModeReadiness).finally(() => {
    if (inFlight.get(sessionKey) === next) inFlight.delete(sessionKey);
  });
  inFlight.set(sessionKey, next);
  return next;
}

export function useSignalModeReadiness(sessionKey: string | null, enabled = true) {
  const generation = useRef(0);
  const invalidate = useCallback(() => { generation.current++; }, []);
  const [state, setState] = useState<{ key: string | null; data: SignalModeReadiness | null; loading: boolean; error: string | null }>({ key: sessionKey, data: null, loading: enabled && Boolean(sessionKey), error: null });
  const [now, setNow] = useState(Date.now);
  const refresh = useCallback(async () => {
    const run = ++generation.current;
    if (!enabled || !sessionKey) {
      setState({ key: sessionKey, data: null, loading: false, error: null });
      return;
    }
    setState(previous => ({ key: sessionKey, data: previous.key === sessionKey ? previous.data : null, loading: true, error: previous.key === sessionKey ? previous.error : null }));
    try {
      const data = await requestSignalModeReadiness(sessionKey);
      if (run === generation.current) { setNow(Date.now()); setState({ key: sessionKey, data, loading: false, error: null }); }
    } catch (error) {
      if (run === generation.current) setState(previous => ({ key: sessionKey, data: previous.key === sessionKey ? previous.data : null, loading: false, error: error instanceof Error ? error.message : 'Readiness is unavailable. Retry after checking backend and administrator access.' }));
    }
  }, [enabled, sessionKey]);
  useEffect(() => { void refresh(); return invalidate; }, [refresh, invalidate]);
  // This clock updates freshness labels only; it performs no network request.
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(timer); }, []);
  const current = state.key === sessionKey && enabled ? state : { data: null, loading: enabled && Boolean(sessionKey), error: null };
  return { ...current, refresh, freshness: signalReadinessFreshness(current.data, current.loading, current.error, now) };
}
