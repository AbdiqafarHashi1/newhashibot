/** HashiBot's owner-selected Forex/Gold entry schedule. Native Bybit perpetuals
 * may quote continuously; this policy deliberately follows the underlying FX
 * week. Existing positions must still be observed, protected and closed. */
export const FOREX_WEEKEND_REASON = 'FOREX_WEEKEND_MARKET_CLOSED';
const zone = 'America/New_York';
const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const dayMs = 86_400_000;
function local(at: number) {
  const p = Object.fromEntries(formatter.formatToParts(at).map(part => [part.type, part.value]));
  const date = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day));
  return {date, day: new Date(date).getUTCDay(), minute: Number(p.hour) * 60 + Number(p.minute),
    timestamp: date + Number(p.hour) * 3_600_000 + Number(p.minute) * 60_000 + Number(p.second) * 1000};
}
/** The scheduled times are neither repeated nor skipped by DST transitions. */
function atLocal(date: number, minute: number) {
  const target = date + minute * 60_000;
  let guess = target;
  for (let i = 0; i < 3; i++) guess += target - local(guess).timestamp;
  return guess;
}
export interface ForexMarketSession {
  status: 'OPEN' | 'WEEKEND_CLOSED';
  isOpen: boolean;
  reason: typeof FOREX_WEEKEND_REASON | null;
  timeZone: typeof zone;
  /** Strictly future transitions, represented as UTC milliseconds. */
  nextOpenAt: number;
  nextCloseAt: number;
  previousOpenAt: number;
  /** Friday closure immediately preceding this instant. */
  previousCloseAt: number;
  /** Local Friday date, stable across retries and DST. */
  weekendKey: string;
}
export function forexMarketSession(now: number): ForexMarketSession {
  if (!Number.isFinite(now)) throw Error('FOREX_MARKET_TIME_INVALID');
  const p = local(now), closeMinute = 16 * 60 + 59, openMinute = 17 * 60 + 5;
  const closed = p.day === 6 || p.day === 0 && p.minute < openMinute || p.day === 5 && p.minute >= closeMinute;
  let closeDate = p.date + ((5 - p.day + 7) % 7) * dayMs;
  if (atLocal(closeDate, closeMinute) <= now) closeDate += 7 * dayMs;
  let openDate = p.date + ((7 - p.day) % 7) * dayMs;
  if (atLocal(openDate, openMinute) <= now) openDate += 7 * dayMs;
  const previousCloseDate = closeDate - 7 * dayMs;
  return {status: closed ? 'WEEKEND_CLOSED' : 'OPEN', isOpen: !closed,
    reason: closed ? FOREX_WEEKEND_REASON : null, timeZone: zone,
    nextOpenAt: atLocal(openDate, openMinute), nextCloseAt: atLocal(closeDate, closeMinute),
    previousOpenAt: atLocal(openDate - 7 * dayMs, openMinute),
    previousCloseAt: atLocal(previousCloseDate, closeMinute), weekendKey: new Date(previousCloseDate).toISOString().slice(0, 10)};
}
export function isForexWeekendClosed(market: string, now: number): boolean {
  return market === 'forex' && (!Number.isFinite(now) || !forexMarketSession(now).isOpen);
}
export function forexHoldingCrossesWeekend(now: number, holdingMs: number): boolean {
  if (!Number.isFinite(now) || !Number.isFinite(holdingMs) || holdingMs < 0) return true;
  const session = forexMarketSession(now);
  return !session.isOpen || now + holdingMs >= session.nextCloseAt;
}
