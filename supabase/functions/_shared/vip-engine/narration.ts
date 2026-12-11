import type { LifecycleEvent } from './types.ts';

const signalNames: Record<string, string> = {
  basis_shock: 'Spot/perpetual basis convergence', spot_breadth: 'Spot market leadership',
  'SM-trend-pullback': 'Trend pullback', 'SM-range-rotation': 'Range rotation',
  'SM-session-break': 'Opening range retest', 'SM-inside-flag': 'Flag continuation', 'SM-failed-extreme': 'Failed breakout reversal',
};

export function renderVipLifecycle(event: LifecycleEvent) {
  const price = (n: number) => Number(n.toPrecision(9));
  const duration = 'track' in event && event.track ? ' · '+event.track+(event.expected_holding ? ' · '+event.expected_holding : '') : '';
  const heading = `HASHIBOT · ${event.symbol} · ${event.strategy_id}` + duration;
  const utc = (at: number) => new Date(at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  if (event.signal_status !== 'CANCELLED' && event.management === 'FULL_TARGET') {
    const { entry_low: low, entry_high: high, sl, tp1 } = event;
    const side = event.direction === 'LONG' ? 1 : -1;
    if (low === undefined || high === undefined || ![low, high, sl, tp1].every(v => Number.isFinite(v) && v > 0) ||
        low > high || side * ((side === 1 ? low : high) - sl) <= 0 || side * (tp1 - (side === 1 ? high : low)) <= 0 ||
        !event.exit_by || !Number.isFinite(Date.parse(event.exit_by))) throw Error('VIP_SIGNAL_TERMS_INVALID');
    const title = 'HASHIBOT · ' + event.symbol + ' · ' + event.direction + (event.grade ? ' · ' + event.grade : '') + duration;
    const market = 'Binance USD-M perpetual · ' + (signalNames[event.strategy_id] ?? event.strategy_id) + ' · ' + event.setup_frame;
    const zone = 'Entry zone ' + price(low) + '–' + price(high) + ' · SL ' + price(sl) + ' · Full target ' + price(tp1);
    if (event.signal_status === 'CONDITIONAL') return [
      title, market, 'SETUP WATCH', event.trigger_condition, 'Projected ' + zone,
      'Confirmation due ' + event.expires_at, 'Ref ' + event.conditional_id,
    ].join('\n');
    return [title, market, 'ENTRY CONFIRMED AT CANDLE CLOSE', zone,
      event.entry_expires_at ? 'Enter before '+utc(Date.parse(event.entry_expires_at))+' while the zone and levels are intact.' : 'Enter within 15 minutes while price is in the zone and both levels are intact.',
      'Close any remaining position at ' + event.exit_by, 'Ref ' + event.parent_conditional_id].join('\n');
  }
  switch (event.signal_status) {
    case 'CONDITIONAL': {
      const window = event.expires_at ? 'Expires ' + event.expires_at.replace('T', ' ').replace('.000Z', ' UTC') :
        `Confirmation window · ${event.expiry_candles} setup candles`;
      if (event.tp1 === event.tp2) return `${heading} · ${event.direction}\nSETUP WATCH\n${event.trigger_condition}\nProjected entry ${price(event.projected_entry)} · SL ${price(event.sl)} · Target ${price(event.tp1)}\nValid for ${event.expiry_candles} strategy candle${event.expiry_candles === 1 ? '' : 's'}.\nRef ${event.conditional_id}`;
      return `${heading} · ${event.direction}\nSETUP WATCH\n${event.trigger_condition}\n${window}\nProjected entry ${price(event.projected_entry)} · SL ${price(event.sl)}\nTP1 ${price(event.tp1)} · Optional TP2 ${price(event.tp2)}\nRef ${event.conditional_id}`;
    }
    case 'CONFIRMED':
      if (event.entry_window) {
        const w = event.entry_window;
        return `${heading} · ${event.direction}\nENTRY CONFIRMED\nEntry zone ${price(w.zone_low)} to ${price(w.zone_high)} until ${utc(w.entry_deadline_ms)}\nSL ${price(event.sl)} · Full target ${price(event.tp1)}\nExit any open position at ${utc(w.exit_ms)}. Skip entry if the stop or target has already traded.\nRef ${event.parent_conditional_id}`;
      }
      return `${heading} · ${event.direction}\nENTRY CONFIRMED AT CANDLE CLOSE\nEntry reference ${price(event.entry_price)} · SL ${price(event.sl)}\nTP1 ${price(event.tp1)} · Optional TP2 ${price(event.tp2)}\nMove the optional runner stop to entry after TP1.\nRef ${event.parent_conditional_id}`;
    case 'CANCELLED': {
      const reason = event.observation === 'ASK_UNAVAILABLE' ? 'The bid reached the projected target before entry. An executable ask was unavailable.' :
        { FRONT_RUN_TP1: 'Price reached the projected TP1 before entry.',
        EXPIRED: 'The setup window closed without a qualifying entry.',
        CORRELATION_BLOCK: 'The setup did not clear the channel selection and exposure rules.' }[event.cancel_reason];
      return `${heading}\nSETUP CANCELLED\n${reason}\nRef ${event.parent_conditional_id}`;
    }
  }
}
