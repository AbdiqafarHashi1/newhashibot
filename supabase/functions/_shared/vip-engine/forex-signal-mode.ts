import { bullish, completeWindow, high, low } from './indicators.ts';
import { WIDTH, type Bar, type Context, type Strategy, type Timeframe } from './types.ts';

const sessions = [
  { name: 'Tokyo', zone: 'Asia/Tokyo', start: 9, end: 15 },
  { name: 'London', zone: 'Europe/London', start: 8, end: 16 },
  { name: 'New York', zone: 'America/New_York', start: 8, end: 16 },
].map(s => ({ ...s, clock: new Intl.DateTimeFormat('en-GB', {
  timeZone: s.zone, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}) }));

const clockCache = new Map<number, { name: string; date: string; minutes: number; openingClose: boolean }[]>();
function liquidSessions(at: number) {
  const cached = clockCache.get(at);
  if (cached) return cached;
  const active = sessions.flatMap(s => {
    const p = Object.fromEntries(s.clock.formatToParts(at).map(x => [x.type, x.value]));
    const minutes = Number(p.hour) * 60 + Number(p.minute);
    return p.weekday !== 'Sat' && p.weekday !== 'Sun' && minutes >= 60 * s.start && minutes < 60 * s.end
      ? [{ name: s.name, date: p.year + '-' + p.month + '-' + p.day, minutes, openingClose: minutes === 60 * (s.start + 1) }] : [];
  });
  if (clockCache.size >= 8192) clockCache.clear();
  clockCache.set(at, active);
  return active;
}

/** Each half hour needs both closed M15 components. Gaps and unknown ask extrema stay unknown. */
export function halfHourBars(rows: readonly Bar[]): Bar[] {
  const result: Bar[] = [];
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i];
    if (b.at % WIDTH['30m'] || b.at - a.at !== WIDTH['15m']) continue;
    const askLow = a.askLow !== undefined && b.askLow !== undefined && a.askLow >= a.low && b.askLow >= b.low
      ? Math.min(a.askLow, b.askLow) : undefined;
    result.push({ at: b.at, open: a.open, close: b.close, high: Math.max(a.high, b.high),
      low: Math.min(a.low, b.low), volume: a.volume + b.volume, askLow });
  }
  return result;
}

function recent(c: Context, frame: Timeframe, n: number, beforeClose = false) {
  const all = c.bars(frame);
  const end = beforeClose && all.at(-1)?.at === c.at ? all.length - 1 : all.length;
  const rows = all.slice(Math.max(0, end - n), end);
  const age = c.at - (rows.at(-1)?.at ?? 0);
  if (rows.length === n && age >= 0 && (beforeClose ? age <= WIDTH[frame] : age < WIDTH[frame])
      && rows.every((b, i) => !i || b.at - rows[i - 1].at === WIDTH[frame])) return rows;
}

const sameSession = (c: Context, session?: string) => liquidSessions(c.at).some(s => s.name === session);
const channel = 'vip_forex_gold';
const intraday = { holdMinutes: 240, zoneR: .25, targetR: 1.25, stop: 'structure' as const };
export const signalModeStrategies: readonly Strategy[] = [
  {
    id: 'FX-IMBALANCE', channel, tf: '15m', regime: 'H4_TREND_H1_IMBALANCE', triggerBars: 1, signalMode: intraday,
    setup(c) {
      const session = liquidSessions(c.at)[0]?.name;
      if (!session) return;
      const hour = recent(c, '1h', 3, true), trend = recent(c, '4h', 2);
      if (!hour || !trend || trend[1].close <= trend[0].close) return;
      const [first, drive, last] = hour;
      if (!bullish(drive) || last.low <= first.high || c.b.low > last.low || c.b.low < first.high) return;
      const span = c.at - last.at;
      if (span <= 0 || span > WIDTH['1h']) return;
      const since = completeWindow(c.rows, last.at, c.at, WIDTH['15m']);
      if (!since.length || since.slice(0, -1).some(b => b.low <= last.low)) return;
      return { level: c.b.high, entry: c.b.close, invalidation: first.high, thesisAt: last.at, session,
        rule: 'Next M15 candle closes in the trade direction beyond the retest candle.' };
    },
    confirm(c, s, age) {
      if (age === 1 && sameSession(c, s.session) && c.b.low >= s.invalidation && bullish(c.b) && c.b.close > s.level)
        return s.invalidation;
    },
  },
  {
    id: 'FX-BALANCE', channel, tf: '30m', regime: 'H4_RANGE_ROTATION', reversal: true, triggerBars: 1, signalMode: intraday,
    setup(c) {
      const session = liquidSessions(c.at)[0]?.name;
      const h = recent(c, '4h', 2, true);
      if (!session || !h) return;
      const floor = Math.max(h[0].low, h[1].low), ceiling = Math.min(h[0].high, h[1].high);
      if (ceiling <= floor || ceiling - floor < .5 * Math.min(...h.map(b => b.high - b.low))) return;
      if (c.b.low < floor && c.b.close > floor && c.b.close < ceiling)
        return { level: (c.b.high + c.b.low) / 2, entry: c.b.close, invalidation: c.b.low, ceiling, session,
          rule: 'Next M30 candle holds the sweep and closes through its midpoint in the trade direction.' };
    },
    confirm(c, s, age) {
      if (age === 1 && sameSession(c, s.session) && c.b.low >= s.invalidation && bullish(c.b) && c.b.close > s.level)
        return s.invalidation;
    },
  },
  {
    id: 'FX-OPEN-DRIVE', channel, tf: '1h', regime: 'SESSION_OPENING_BREAKOUT', triggerBars: 1, signalMode: intraday,
    setup(c) {
      const session = liquidSessions(c.at).find(s => s.openingClose)?.name;
      const prior = c.p.slice(-3);
      if (session && prior.length === 3 && prior[2].close < prior[0].open && bullish(c.b) && c.b.close > high(prior))
        return { level: c.b.close, entry: c.b.close, invalidation: (c.b.high + c.b.low) / 2, session,
          rule: 'Next H1 candle holds the opening drive midpoint and closes beyond the drive close.' };
    },
    confirm(c, s, age) {
      if (age === 1 && sameSession(c, s.session) && c.b.low >= s.invalidation && c.b.close > s.level)
        return s.invalidation;
    },
  },
  {
    id: 'FX-H4-FAILURE', channel, tf: '4h', regime: 'FAILED_BREAKOUT_REVERSAL', reversal: true, triggerBars: 1, signalMode: { ...intraday, holdMinutes: 480 },
    setup(c) {
      const session = liquidSessions(c.at)[0]?.name, prior = c.p.slice(-3), floor = low(prior);
      if (session && prior.length === 3 && c.b.close < floor)
        return { level: floor, entry: c.b.close, invalidation: c.b.low, ceiling: high(prior), session,
          rule: 'Next H4 candle closes back through the broken three-bar range boundary.' };
    },
    confirm(c, s, age) {
      if (age === 1 && sameSession(c, s.session) && bullish(c.b) && c.b.close > s.level)
        return Math.min(s.invalidation, c.b.low);
    },
  },
  {
    id: 'FX-SESSION-HOUR', channel, tf: '30m', regime: 'SESSION_HOUR_PERSISTENCE', fxPairsOnly: true, triggerBars: 1,
    signalMode: { ...intraday, holdMinutes: 60, targetR: 1 },
    setup(c) {
      if (c.at % WIDTH['1h'] !== WIDTH['30m']) return;
      const forecast = liquidSessions(c.at + WIDTH['30m'])[0];
      if (!forecast || !sameSession(c, forecast.name)) return;
      const days = new Set<string>();
      const date = new Date(forecast.date + 'T12:00:00Z');
      while (days.size < 8) {
        date.setUTCDate(date.getUTCDate() - 1);
        if (date.getUTCDay() % 6) days.add(date.toISOString().slice(0, 10));
      }
      let rising = 0;
      for (const b of c.bars('1h')) {
        if (b.at > c.at) continue;
        const hour = liquidSessions(b.at - WIDTH['1h']).find(s => s.name === forecast.name);
        if (hour?.minutes === forecast.minutes && days.delete(hour.date) && bullish(b)) rising++;
      }
      if (!days.size && rising >= 6)
        return { level: (c.b.high + c.b.low) / 2, entry: c.b.close, invalidation: c.b.low, session: forecast.name,
          rule: 'At the start of the forecast hour the M30 close holds the watch extreme and recovers its midpoint.' };
    },
    confirm(c, s, age) {
      if (age === 1 && sameSession(c, s.session) && c.b.low >= s.invalidation && c.b.close > s.level) return s.invalidation;
    },
  },
];

export function signalEntryWindow(entry: number, stop: number, at: number, policy: NonNullable<Strategy['signalMode']>) {
  const width = policy.zoneR * Math.abs(entry - stop);
  return { zone_low: entry - width, zone_high: entry + width, entry_deadline_ms: at + 16 * 60_000,
    exit_ms: at + policy.holdMinutes * 60_000 };
}
