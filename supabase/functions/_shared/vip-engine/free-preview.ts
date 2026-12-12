import { FOREX_UNIVERSE } from './arbitration_engine.ts';

const upgrade = 'Unlock full signals in VIP · $29/month or KES 3,500/30 days → https://hashibot.app/vip';

function symbolName(symbol: unknown): string {
  if (typeof symbol !== 'string' || !/^[A-Z0-9]{3,20}$/.test(symbol)) throw Error('FREE_SIGNAL_SYMBOL_INVALID');
  return symbol;
}

export function renderFreeVipSample(input: Record<string, unknown>, occurredAt: string, now = Date.now()) {
  const symbol = symbolName(input.symbol);
  if (typeof input.reference !== 'string' || !/^[a-f0-9-]{12}$/.test(input.reference))
    throw Error('FREE_SIGNAL_REFERENCE_INVALID');
  const footer = `Ref ${input.reference}\n${upgrade}`;
  if (input.kind === 'PREVIEW' && (input.direction === 'LONG' || input.direction === 'SHORT')) {
    const time = Date.parse(occurredAt);
    if (!Number.isFinite(time) || time > now || now - time >= 900_000) throw Error('FREE_SIGNAL_PREVIEW_STALE');
    return `HASHIBOT FREE · CONFIRMED SIGNAL PREVIEW\n${symbol} · ${input.direction}\n🔒 Entry and exit levels are locked.\n${footer}`;
  }
  if (input.kind === 'RESULT' && (input.outcome === 'TP1' || input.outcome === 'STOP' || input.outcome === 'TIME' || input.outcome === 'TIME_EXIT' || input.outcome === 'TRAIL_STOP' || input.outcome === 'REGIME_EXIT' || input.outcome === 'UNRESOLVED')) {
    const result = input.outcome === 'UNRESOLVED' ? 'Reference result unavailable' : input.outcome === 'TRAIL_STOP' ? 'Trailing stop reached' : input.outcome === 'REGIME_EXIT' ? 'Daily trend exit' : input.outcome === 'TIME_EXIT' ? 'Closed at the published time limit' : input.outcome === 'TIME' ? 'Scheduled time exit' : input.outcome === 'TP1' ? 'TP1 reached' : 'Stop reached';
    const basis = (FOREX_UNIVERSE as readonly string[]).includes(symbol) ? 'Signal reference on the broker BID chart.' : 'Tracked signal result from market prices.';
    return `HASHIBOT FREE · SAMPLE RESULT\n${symbol} · ${result}\n${basis}\n${footer}`;
  }
  throw Error('FREE_SIGNAL_SAMPLE_INVALID');
}

export function renderFreeConditionalSample(state: Record<string, unknown>) {
  const symbol = symbolName(state.symbol);
  const direction = state.side === 'buy' ? 'LONG' : state.side === 'sell' ? 'SHORT' : undefined;
  if (!direction) throw Error('FREE_SIGNAL_DIRECTION_INVALID');
  switch (state.status) {
    case 'WAITING':
    case 'ARMED':
    case 'ACTIVE':
      return `HASHIBOT FREE · SETUP PREVIEW\nToday’s Free selection\n${symbol} · ${direction}\n🔒 Entry and exit levels are locked.\n${upgrade}`;
    case 'EXPIRED':
    case 'INVALIDATED':
      return `HASHIBOT FREE · SAMPLE RESULT\n${symbol} · Closed without entry.\n${upgrade}`;
    case 'CLOSED': {
      const labels: Record<string, string> = { TP2: state.tp1 != null && state.tp1===state.tp2 ? 'Full target reached' : 'TP2 reached', TIME_STOP: 'Published holding period ended', STOP: 'Stop reached', TRAIL_OR_INITIAL_STOP: 'Protective stop reached', STOP_FIRST_AMBIGUOUS_BAR: 'Stop reached; candle order was unclear', TP1_THEN_BREAKEVEN_CONSERVATIVE: 'TP1 reached; runner stop at entry reached' };
      const result = labels[String(state.result)] ?? 'Price tracking closed; exit reason unavailable';
      return `HASHIBOT FREE · SAMPLE RESULT\n${symbol} · ${result}\nTracked signal result from market prices.\n${upgrade}`;
    }
    default:
      throw Error('FREE_SIGNAL_STATUS_INVALID');
  }
}
