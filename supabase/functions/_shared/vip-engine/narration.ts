import type { LifecycleEvent } from './types.ts';
import { PRICE_OBSERVATION, SUBSCRIBER_RISK, subscriberPriceBasis, subscriberTime } from '../subscriber-delivery.ts';

const signalNames: Record<string, string> = {
  basis_shock: 'Spot/perpetual basis convergence', spot_breadth: 'Spot market leadership',
  'SM-trend-pullback': 'Trend pullback', 'SM-range-rotation': 'Range rotation',
  'SM-session-break': 'Opening range retest', 'SM-inside-flag': 'Flag continuation', 'SM-failed-extreme': 'Failed breakout reversal',
};

export function renderVipLifecycle(event: LifecycleEvent) {
  const price = (n: number) => Number(n.toPrecision(9));
  const duration = 'track' in event && event.track ? ' · '+event.track+(event.expected_holding ? ' · '+event.expected_holding : '') : '';
  const heading = `HASHIBOT · ${event.symbol} · ${signalNames[event.strategy_id] ?? event.strategy_id}` + duration;
  if (event.signal_status === 'CANCELLED') {
    const reason = event.observation === 'ASK_UNAVAILABLE' ? 'The bid reached the projected target before entry. An executable ask was unavailable.' :
      { FRONT_RUN_TP1: 'Price reached the projected TP1 before entry.', EXPIRED: 'The setup window closed without a qualifying entry.', CORRELATION_BLOCK: 'The setup did not clear the channel selection and exposure rules.' }[event.cancel_reason];
    return [heading, event.cancel_reason === 'EXPIRED' ? 'SETUP EXPIRED' : 'SETUP CANCELLED', reason, 'Do not enter this setup.', `Ref ${event.parent_conditional_id}`].join('\n');
  }
  const basis = 'Price basis: '+subscriberPriceBasis(event.price_basis, event.channel === 'vip_crypto' ? 'Binance USD-M perpetual reference' : 'Forex broker BID reference');
  const finish = (rows: string[]) => [...rows, basis, PRICE_OBSERVATION, SUBSCRIBER_RISK].filter(Boolean).join('\n');
  const target = event.tp1 === event.tp2 ? `Full target ${price(event.tp1)}` : `TP1 ${price(event.tp1)} · Optional TP2 ${price(event.tp2)}`;
  if (event.management === 'FULL_TARGET') {
    const { entry_low: low, entry_high: high, sl, tp1 } = event;
    const side = event.direction === 'LONG' ? 1 : -1;
    if (low === undefined || high === undefined || ![low, high, sl, tp1].every(v => Number.isFinite(v) && v > 0) || low > high || side * ((side === 1 ? low : high) - sl) <= 0 || side * (tp1 - (side === 1 ? high : low)) <= 0 || !event.exit_by || !Number.isFinite(Date.parse(event.exit_by))) throw Error('VIP_SIGNAL_TERMS_INVALID');
    const zone = `Entry zone ${price(low)}–${price(high)} · SL ${price(sl)} · Full target ${price(tp1)}`;
    if (event.signal_status === 'CONDITIONAL') return finish([heading+' · '+event.direction, 'SETUP WATCH · wait for confirmation', event.trigger_condition, 'Projected '+zone, event.expires_at ? 'Confirmation due '+subscriberTime(event.expires_at) : `Confirmation window: ${event.expiry_candles} strategy candles`, `Ref ${event.conditional_id}`]);
    return finish([heading+' · '+event.direction, 'ENTRY CONFIRMED AT CANDLE CLOSE', zone,
      'Entry deadline '+subscriberTime(event.entry_expires_at ?? Date.parse(event.timestamp_utc)+15*60_000)+'. Enter only while price remains in the zone and both protection levels are intact.',
      'Time exit '+subscriberTime(event.exit_by)+'. Close any remaining position at this deadline.', `Ref ${event.parent_conditional_id}`]);
  }
  if (event.signal_status === 'CONDITIONAL') return finish([
    heading+' · '+event.direction, 'SETUP WATCH · wait for confirmation', event.trigger_condition,
    event.expires_at ? 'Expires '+subscriberTime(event.expires_at) : `Confirmation window: ${event.expiry_candles} strategy candles`,
    `Projected entry ${price(event.projected_entry)} · SL ${price(event.sl)}`, target, `Ref ${event.conditional_id}`,
  ]);
  if (event.entry_window) {
    const w=event.entry_window;
    return finish([heading+' · '+event.direction, 'ENTRY CONFIRMED',
      `Entry zone ${price(w.zone_low)} to ${price(w.zone_high)} until ${subscriberTime(w.entry_deadline_ms)}`,
      `SL ${price(event.sl)} · ${target}`, `Time exit ${subscriberTime(w.exit_ms)}. Skip entry if the stop or target has already traded.`, `Ref ${event.parent_conditional_id}`]);
  }
  return finish([heading+' · '+event.direction, 'ENTRY CONFIRMED AT CANDLE CLOSE',
    `Entry reference ${price(event.entry_price)} · SL ${price(event.sl)}`, target,
    'Entry deadline '+subscriberTime(event.entry_expires_at ?? Date.parse(event.timestamp_utc)+15*60_000)+'. Skip a missed entry or an already reached stop/target.',
    event.tp1 !== event.tp2 ? 'Move the optional runner stop to entry after TP1. TP2 remains optional; it is tracked separately.' : 'Follow the published single-target plan.',
    `Ref ${event.parent_conditional_id}`]);
}
