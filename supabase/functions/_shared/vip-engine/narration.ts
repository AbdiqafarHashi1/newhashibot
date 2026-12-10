import type { LifecycleEvent } from './types.ts';

export function renderVipLifecycle(event: LifecycleEvent) {
  const price = (n: number) => Number(n.toPrecision(9));
  const heading = `HASHIBOT · ${event.symbol} · ${event.strategy_id}`;
  const utc = (at: number) => new Date(at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  switch (event.signal_status) {
    case 'CONDITIONAL':
      if (event.tp1 === event.tp2) return `${heading} · ${event.direction}\nSETUP WATCH\n${event.trigger_condition}\nProjected entry ${price(event.projected_entry)} · SL ${price(event.sl)} · Target ${price(event.tp1)}\nValid for ${event.expiry_candles} strategy candle${event.expiry_candles === 1 ? '' : 's'}.\nRef ${event.conditional_id}`;
      return `${heading} · ${event.direction}\nSETUP WATCH\n${event.trigger_condition}\nProjected entry ${price(event.projected_entry)} · SL ${price(event.sl)}\nTP1 ${price(event.tp1)} · Optional TP2 ${price(event.tp2)}\nValid for ${event.expiry_candles} strategy candle${event.expiry_candles === 1 ? '' : 's'}.\nRef ${event.conditional_id}`;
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
