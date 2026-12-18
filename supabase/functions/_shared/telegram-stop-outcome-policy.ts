/** Terminal protection outcomes are private; moving/arming a protective stop is still subscriber guidance. */
const STOP_RESULTS = new Set([
  'STOP', 'SL', 'STOP_LOSS', 'STOP_HIT', 'SL_HIT', 'RUNNER_STOP', 'TRAIL_STOP',
  'TRAILING_STOP', 'BREAK_EVEN_STOP', 'BREAKEVEN_STOP', 'BREAK_EVEN', 'BREAKEVEN',
  'STOP_FIRST_AMBIGUOUS_BAR', 'TRAIL_OR_INITIAL_STOP', 'TP1_THEN_BREAKEVEN_CONSERVATIVE',
]);
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

export function isTerminalStopOutcome(eventType: string, payload: Readonly<Record<string, unknown>>): boolean {
  if (eventType === 'AI_OPPORTUNITY') return ['SL', 'BREAK_EVEN'].includes(String(payload.event_type));
  if (['VIP_NATIVE_REFERENCE_RESULT', 'VIP_FX_REFERENCE_RESULT', 'VIP_CRYPTO_REFERENCE_OUTCOME', 'VIP_SPOT_MANAGEMENT'].includes(eventType))
    return STOP_RESULTS.has(String(payload.outcome));
  if (eventType === 'VIP_FREE_SAMPLE') return payload.kind === 'RESULT' && STOP_RESULTS.has(String(payload.outcome));
  if (eventType === 'CONDITIONAL_SETUP') {
    const state = record(payload.state);
    return state.status === 'CLOSED' && STOP_RESULTS.has(String(state.result));
  }
  if (['STOP', 'SL', 'STOP_LOSS'].includes(eventType)) return true;
  if (['SIGNAL_OUTCOME', 'TERMINAL_CLOSURE'].includes(eventType)) {
    const details = record(payload.details);
    return [payload.outcome, payload.result, payload.reason, payload.closeReason, payload.close_reason, payload.closure_reason,
      details.outcome, details.result, details.reason, details.closeReason, details.close_reason, details.closure_reason]
      .some(value => STOP_RESULTS.has(String(value)));
  }
  return false;
}

export const isSubscriberAudience = (audience: string) => ['free', 'vip', 'vip_crypto', 'vip_forex_gold'].includes(audience);
