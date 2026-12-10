import type { LifecycleEvent } from './types.ts';

export function renderVipLifecycle(event: LifecycleEvent) {
  const price = (n: number) => Number(n.toPrecision(9));
  const heading = `HASHIBOT · ${event.symbol} · ${event.strategy_id}`;
  switch (event.signal_status) {
    case 'CONDITIONAL': {
      const window = event.expires_at ? 'Expires ' + event.expires_at.replace('T', ' ').replace('.000Z', ' UTC') :
        `Confirmation window · ${event.expiry_candles} setup candles`;
      return `${heading} · ${event.direction}\nSETUP WATCH\n${event.trigger_condition}\n${window}\nProjected entry ${price(event.projected_entry)} · SL ${price(event.sl)}\nTP1 ${price(event.tp1)} · Optional TP2 ${price(event.tp2)}\nRef ${event.conditional_id}`;
    }
    case 'CONFIRMED':
      return `${heading} · ${event.direction}\nENTRY CONFIRMED AT CANDLE CLOSE\nEntry reference ${price(event.entry_price)} · SL ${price(event.sl)}\nTP1 ${price(event.tp1)} · Optional TP2 ${price(event.tp2)}\nMove the optional runner stop to entry after TP1.\nRef ${event.parent_conditional_id}`;
    case 'CANCELLED': {
      const reason = { FRONT_RUN_TP1: 'Price reached the projected TP1 before entry.',
        EXPIRED: 'The setup window closed without a qualifying entry.',
        CORRELATION_BLOCK: 'The setup did not clear the channel selection and exposure rules.' }[event.cancel_reason];
      return `${heading}\nSETUP CANCELLED\n${reason}\nRef ${event.parent_conditional_id}`;
    }
  }
}
