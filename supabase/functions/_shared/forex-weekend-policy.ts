/** Owner policy for new Forex/Gold entries, including native 24/7 venue contracts.
 * This is independent of the feed's trading status. Existing positions and
 * their protection continue to be observed and managed during this window.
 * Ordinary weekly boundaries use New York time so DST cannot shift the rule.
 */
const zone = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const days: Record<string, number> = {Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6};
const DAY = 86_400_000;
const isMetal = (symbol = '') => /^(?:XAU|XAG|GOLD|SILVER)/.test(symbol.toUpperCase());

function local(at: number) {
  if (!Number.isFinite(at) || Math.abs(at) > 8.64e15) throw Error('FOREX_SESSION_CLOCK_INVALID');
  const parts = Object.fromEntries(zone.formatToParts(new Date(at)).map(p => [p.type, p.value]));
  return {year: +parts.year, month: +parts.month, day: +parts.day, weekday: days[parts.weekday],
    hour: +parts.hour, minute: +parts.minute, second: +parts.second};
}
function utcForNewYork(date: Date, hour: number, minute: number): number {
  const wall = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hour, minute);
  let at = wall;
  // These market boundaries never fall inside the Sunday 02:00 DST transition.
  // Re-evaluating the offset at the destination handles transition weekends.
  for (let i = 0; i < 3; i++) {
    const p = local(at);
    const seen = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    at += wall - seen;
  }
  return at;
}
function windowAt(now: number, symbol?: string) {
  const p = local(now), date = new Date(Date.UTC(p.year, p.month - 1, p.day));
  const delta = p.weekday === 0 ? -2 : p.weekday === 6 ? -1 : 5 - p.weekday;
  const friday = new Date(date.getTime() + delta * DAY), sunday = new Date(friday.getTime() + 2 * DAY);
  return {key: friday.toISOString().slice(0, 10), friday,
    closes: utcForNewYork(friday, 16, 59), reopens: utcForNewYork(sunday, isMetal(symbol) ? 18 : 17, 5)};
}

export function forexWeekendEntryAllowed(market: 'crypto' | 'forex', now: number, symbol?: string): boolean {
  if (!Number.isFinite(now)) throw Error('FOREX_SESSION_CLOCK_INVALID');
  if (market === 'crypto') return true;
  if (market !== 'forex') return false;
  const {closes, reopens} = windowAt(now, symbol);
  return now < closes || now >= reopens;
}

/** A Swing plan cannot promise an uninterrupted hold across the closed weekend.
 * Endpoints are inclusive at the Friday close; holidays remain feed checks.
 */
export function crossesForexWeekend(start: number, end: number, symbol?: string): boolean {
  if (!Number.isFinite(end) || end < start) throw Error('FOREX_SESSION_CLOCK_INVALID');
  const w = windowAt(start, symbol);
  if (start < w.reopens && end >= w.closes) return true;
  const nextFriday = new Date(w.friday.getTime() + 7 * DAY);
  return end >= utcForNewYork(nextFriday, 16, 59);
}

export interface ForexWeekendPublicationSlot {
  kind: 'FRIDAY_CLOSE' | 'WEEKEND_REVIEW'; key: string;
  closesAt: string; reviewAt: string; reopensAt: string; goldReopensAt: string;
}
/** A weekly key makes retries idempotent. The closing notice can catch up
 * overnight; the review slot starts at Saturday 10:00 Nairobi (07:00 UTC).
 */
export function forexWeekendPublicationSlot(now: number): ForexWeekendPublicationSlot | null {
  const w = windowAt(now), metal = windowAt(now, 'XAUUSD');
  if (now < w.closes || now >= w.reopens) return null;
  const saturdayReview = new Date(w.friday.getTime() + DAY).getTime() + 7 * 3_600_000;
  const kind = now < saturdayReview ? 'FRIDAY_CLOSE' : 'WEEKEND_REVIEW';
  return {kind, key: `forex-weekend:${w.key}:${kind}`, closesAt: new Date(w.closes).toISOString(), reviewAt: new Date(saturdayReview).toISOString(),
    reopensAt: new Date(w.reopens).toISOString(), goldReopensAt: new Date(metal.reopens).toISOString()};
}
