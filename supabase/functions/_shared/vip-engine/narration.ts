import type { LifecycleEvent } from './types.ts';
import {escapeSubscriberHtml as html,compactSubscriberText,subscriberPrice,subscriberSymbol,subscriberDisplayTime as time,subscriberSourceLabel} from '../subscriber-copy.ts';

/** Compact HTML backed by the original lifecycle terms, never an account execution receipt. */
export function renderVipLifecycle(event: LifecycleEvent) {
  const symbol=html(subscriberSymbol(event.symbol));
  const price=(value:number)=>`<b>${subscriberPrice(value)}</b>`;
  if (event.signal_status === 'CANCELLED') {
    const reason = event.observation === 'ASK_UNAVAILABLE' ? 'The bid reached the target before entry; an executable ask was unavailable.' :
      { FRONT_RUN_TP1: 'Price reached the projected target before entry.', EXPIRED: 'The entry window ended.', CORRELATION_BLOCK: 'The setup did not clear selection and exposure rules.' }[event.cancel_reason];
    return [`<b>${event.cancel_reason==='EXPIRED'?'⌛ WATCH EXPIRED':'🚫 WATCH CANCELLED'} · ${symbol}</b>`,'',
      reason,'No entry activated.',`🕒 ${time(event.timestamp_utc)}`].join('\n');
  }
  const basis=html(subscriberSourceLabel(event.price_basis,event.channel==='vip_crypto'?'Binance USD-M perpetual reference':'Forex broker BID reference'));
  const finish=(rows:string[])=>[...rows,'',`<i>${basis} · ${time(event.timestamp_utc)}</i>`].join('\n').replace(/\n{3,}/g,'\n\n');
  if (event.management === 'FULL_TARGET') {
    const {entry_low:low,entry_high:high,sl,tp1}=event;
    const side=event.direction==='LONG'?1:-1;
    if(low===undefined||high===undefined||![low,high,sl,tp1].every(v=>Number.isFinite(v)&&v>0)||low>high||side*((side===1?low:high)-sl)<=0||side*(tp1-(side===1?high:low))<=0||!event.exit_by||!Number.isFinite(Date.parse(event.exit_by)))throw Error('VIP_SIGNAL_TERMS_INVALID');
  }
  if(event.signal_status==='CONDITIONAL')return finish([
    `<b>👀 ${symbol} — WATCH</b>`,'','⏳ WAIT · no entry',
    html(compactSubscriberText(event.trigger_condition,25,230)),
    `Cancel level: ${price(event.sl)}`,'',
    event.expires_at?`Watch expires ${time(event.expires_at,true)}`:`Confirmation window: ${html(event.expiry_candles)} strategy candles`,
  ]);
  const low=event.entry_window?.zone_low??event.entry_low;
  const high=event.entry_window?.zone_high??event.entry_high;
  const deadline=event.entry_window?.entry_deadline_ms??event.entry_expires_at??Date.parse(event.timestamp_utc)+15*60_000;
  const exit=event.entry_window?.exit_ms??event.exit_by;
  return finish([
    `<b>${event.direction==='LONG'?'🟢':'🔴'} ${symbol} — ${event.direction==='LONG'?'BUY':'SELL'}</b>`,`✅ CONFIRMED${event.track?' · '+html(event.track):''}${event.setup_frame?' · '+html(event.setup_frame):''}`,'',
    low!==undefined&&high!==undefined?`📍 Entry: ${price(low)}${low!==high?'–'+price(high):''}`:`📍 Entry reference: ${price(event.entry_price)}`,
    `🛑 SL: ${price(event.sl)}`,
    event.tp1===event.tp2?`🎯 Target: ${price(event.tp1)} · full target`:`🎯 TP1: ${price(event.tp1)}`,
    ...(event.tp1!==event.tp2?[`🎯 TP2: ${price(event.tp2)} (optional)`]:[]),'',
    `⏳ Entry until ${time(deadline,true)}`,
    exit?`⏱ Exit by ${time(exit,true)}`:event.expected_holding?`⏱ Hold: ${html(compactSubscriberText(event.expected_holding,10,80))}`:'',
    'Skip if the zone is missed or SL/target already traded.',
  ]);
}
