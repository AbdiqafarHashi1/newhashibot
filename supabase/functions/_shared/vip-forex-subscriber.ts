/** Deterministic subscriber simulation on a caller-supplied, ordered BID/ASK tape. */
import type { LifecycleEvent } from './vip-engine/types.ts';
type Source = 'exness_raw_spread' | 'mt5_hashibridge';
type Plan = {
  id: string; symbol: string; source: Source; feed_id: string; side: 'buy' | 'sell';
  confirmed_ms: number; entry_deadline_ms: number; exit_ms: number;
  entry: number; zone_low: number; zone_high: number; stop: number; target: number;
};
type Conversion = { symbol: string; at: number; bid: number; ask: number };
type Tick = { at: number; bid: number; ask: number; conversion?: Conversion };
type Feed = { symbol: string; source: Source; feed_id: string; from_ms: number; ticks: readonly Tick[] };
type Policy = { receipt_ms: number | null; delay_minutes: 0 | 5 | 15; costs: 'base' | 'stress' };
type Fill = { at: number; price: number; rate: number };
const minute = 60_000;
const fx = /^(?:(?:XAU|XAG)USD|(?:EUR|GBP|USD|CHF|CAD|AUD|NZD|JPY)(?:EUR|GBP|USD|CHF|CAD|AUD|NZD|JPY))$/;
const pos = (n: number) => Number.isFinite(n) && n > 0;
const paired = (q: {bid: number; ask: number}) => q && pos(q.bid) && pos(q.ask) && q.ask >= q.bid;
const ny = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hour: '2-digit', hourCycle: 'h23', weekday: 'short',
});

export function forexCarryUnits(start: number, end: number) {
  let units = 0;
  for (let day = Math.floor(start / 86400000); day <= Math.floor(end / 86400000); day++) {
    const noon = day * 86400000 + 12 * 3600000;
    const parts = Object.fromEntries(ny.formatToParts(noon).map(x => [x.type, x.value]));
    const reset = noon + (17 - Number(parts.hour)) * 3600000;
    if (start < reset && reset <= end && parts.weekday !== 'Sat' && parts.weekday !== 'Sun')
      units += parts.weekday === 'Wed' ? 3 : 1;
  }
  return units;
}

function quotePerUsd(symbol: string, q: Tick): number | undefined {
  const currency = symbol.slice(3);
  if (currency === 'USD') return 1;
  if (symbol.startsWith('USD')) return q.ask;
  const c = q.conversion;
  if (!c || !paired(c) || !Number.isSafeInteger(c.at) || c.at > q.at || q.at - c.at > 5 * minute) return;
  if (c.symbol === 'USD' + currency) return c.ask;
  if (c.symbol === currency + 'USD') return 1 / c.bid;
}

export function runForexVipSubscriber(plan: Plan, policy: Policy, feed: Feed, asOf: number) {
  const { confirmed_ms: start, entry_deadline_ms: deadline, exit_ms: end } = plan;
  const side = plan.side === 'buy' ? 1 : -1;
  if (!plan.id || !plan.feed_id || !['buy','sell'].includes(plan.side) || !fx.test(plan.symbol) ||
      plan.symbol.slice(0,3) === plan.symbol.slice(3) || !['exness_raw_spread','mt5_hashibridge'].includes(plan.source) ||
      plan.symbol !== feed.symbol || plan.source !== feed.source || plan.feed_id !== feed.feed_id ||
      ![start, deadline, end, asOf, feed.from_ms].every(Number.isSafeInteger) ||
      start < 0 || deadline <= start || end < deadline || feed.from_ms > start ||
      !Array.isArray(feed.ticks) || ![0,5,15].includes(policy.delay_minutes) || !['base','stress'].includes(policy.costs) ||
      ![plan.entry, plan.stop, plan.target, plan.zone_low, plan.zone_high].every(pos) ||
      plan.zone_low > plan.entry || plan.zone_high < plan.entry ||
      side * (plan.entry - plan.stop) <= 0 || side * (plan.target - plan.entry) <= 0)
    throw Error('INVALID_FOREX_PAPER_PLAN');
  const result = (state: string, fill: Fill | null = null) => ({
    signal_id: plan.id, state, entry_ms: fill?.at ?? null, entry_price: fill?.price ?? null,
    exit_ms: null as number | null, exit_price: null as number | null,
    commission_quote: null as number | null, financing_quote: null as number | null,
    net_r: null as number | null, net_win: null as boolean | null,
  });
  if (policy.receipt_ms === null) return result('NO_RECEIPT');
  if (!Number.isSafeInteger(policy.receipt_ms) || policy.receipt_ms < start) throw Error('INVALID_RECEIPT_CLOCK');
  const arrival = policy.receipt_ms + policy.delay_minutes * minute;
  if (asOf < start || asOf < policy.receipt_ms) return result('AWAITING_RECEIPT');
  if (arrival >= deadline) return result(asOf >= deadline ? 'EXPIRED_WITHOUT_ENTRY' : 'AWAITING_ARRIVAL');
  let previous = feed.from_ms;
  for (const tick of feed.ticks) {
    if (!tick || !Number.isSafeInteger(tick.at) || tick.at < previous) throw Error('UNORDERED_FOREX_PAPER_TAPE');
    previous = tick.at;
  }
  const stress = policy.costs === 'stress';
  const contract = plan.symbol === 'XAUUSD' ? 100 : plan.symbol === 'XAGUSD' ? 5000 : 100000;
  const slip = (price: number) => plan.symbol === 'XAUUSD' ? (stress ? .05 : .02) : price * (stress ? 1.5 : .5) / 10000;
  const risk = Math.abs(plan.entry - plan.stop);
  let fill: Fill | null = null;
  let lastSeen: number | undefined;
  for (const q of feed.ticks) {
    if (q.at > asOf) break;
    if (q.at < start) continue;
    if (!paired(q)) throw Error('INVALID_FOREX_PAPER_QUOTE');
    if ((lastSeen === undefined && q.at >= start + minute) || q.at - (lastSeen ?? start) > 5 * minute)
      return result('DATA_GAP', fill);
    lastSeen = q.at;
    const mark = side === 1 ? q.bid : q.ask;
    const stopped = side * (mark - plan.stop) <= 0, targeted = side * (mark - plan.target) >= 0;
    if (!fill) {
      if (q.at >= deadline) return result('EXPIRED_WITHOUT_ENTRY');
      if (q.at >= arrival + minute) return result('MISSING_ARRIVAL');
      if (stopped || targeted) return result('INVALID_BEFORE_ENTRY');
      if (q.at < arrival) continue;
      const offer = side === 1 ? q.ask : q.bid;
      const price = offer + side * slip(offer);
      if (price < plan.zone_low || price > plan.zone_high || side * (plan.target - price) <= 0 || side * (price - plan.stop) <= 0)
        return result('OUTSIDE_ENTRY_ZONE');
      const rate = quotePerUsd(plan.symbol, q);
      if (rate === undefined) return result('CONVERSION_UNAVAILABLE');
      fill = { at: q.at, price, rate };
      continue;
    }
    const timeout = q.at >= end;
    if (!timeout && !stopped && !targeted) continue;
    if (timeout && q.at >= end + minute) return result('DATA_GAP', fill);
    const rate = quotePerUsd(plan.symbol, q);
    if (rate === undefined) return result('CONVERSION_UNAVAILABLE', fill);
    const exit = timeout || stopped ? mark : plan.target;
    const price = exit - side * slip(exit);
    const commission = (stress ? 5 : 3.5) * (fill.rate + rate) / contract;
    const carry = plan.entry * forexCarryUnits(fill.at, q.at) * (stress ? .0002 : .0001);
    const net = (side * (price - fill.price) - commission - carry) / risk;
    return { ...result(timeout ? 'TIME' : stopped ? 'STOP' : 'TARGET', fill), exit_ms: q.at, exit_price: price,
      commission_quote: commission, financing_quote: carry, net_r: net, net_win: net > 0 };
  }
  if (asOf - (lastSeen ?? start) > 5 * minute || (lastSeen === undefined && asOf >= start + minute))
    return result('DATA_GAP', fill);
  if (!fill && asOf >= Math.min(deadline, arrival + minute)) return result('MISSING_ARRIVAL');
  if (fill && asOf >= end + minute) return result('DATA_GAP', fill);
  return result(fill ? 'OPEN' : 'AWAITING_ARRIVAL', fill);
}

export function forexVipPaperPreviewRequest(body: Record<string, unknown>, enabled: boolean) {
  if (!enabled) return {status: 403, body: {error: 'forex_paper_preview_disabled'}};
  try {
    const {confirmation, policy, feed, as_of_ms} = body as unknown as {confirmation?: LifecycleEvent; policy: Policy; feed: Feed; as_of_ms: number};
    if (!Array.isArray(feed?.ticks) || feed.ticks.length > 100000) throw Error('INVALID_BATCH');
    if (confirmation && body.plan) throw Error('AMBIGUOUS_PLAN');
    const plan = confirmation ? forexConfirmationPlan(confirmation, feed.source, feed.feed_id) : body.plan as Plan;
    return {status: 200, body: {evidence: 'caller_supplied_forex_subscriber_simulation',
      trade: runForexVipSubscriber(plan, policy, feed, as_of_ms)}};
  } catch {
    return {status: 400, body: {error: 'invalid_forex_paper_request'}};
  }
}

export function forexConfirmationPlan(event: LifecycleEvent, source: Source, feed_id: string): Plan {
  if (event.signal_status !== 'CONFIRMED' || event.channel !== 'vip_forex_gold' || !event.entry_window ||
      !['LONG', 'SHORT'].includes(event.direction)) throw Error('FOREX_CONFIRMATION_REQUIRED');
  const { zone_low, zone_high, entry_deadline_ms, exit_ms } = event.entry_window;
  return { id: event.parent_conditional_id, source, feed_id, symbol: event.symbol,
    side: event.direction === 'LONG' ? 'buy' : 'sell', confirmed_ms: Date.parse(event.timestamp_utc),
    entry: event.entry_price, stop: event.sl, target: event.tp1, zone_low, zone_high, entry_deadline_ms, exit_ms };
}
