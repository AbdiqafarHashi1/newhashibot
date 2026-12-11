import { verifiedCalendarEvents } from '../watched-market-context.ts';
import { WIDTH, type Calendar } from './types.ts';

const maxAge = WIDTH['1h'] / 2;
type CalendarRow = {
  received: string;
  sourceTime: unknown;
  available: unknown;
  events: unknown;
};

const timestamp = (value: unknown) => typeof value === 'string' && /(Z|[+-]\d\d:\d\d)$/.test(value)
  ? Date.parse(value) : NaN;

export function calendarAt(rows: CalendarRow[], at: number): Calendar | undefined {
  const byReceipt = rows.filter(row => {
    const t = timestamp(row.received);
    return t <= at && at - t <= maxAge;
  }).sort((a, b) => timestamp(b.received) - timestamp(a.received));
  const latest = byReceipt[0];
  if (!latest) return;
  // On a timestamp tie every reporter must attest that its snapshot is complete.
  const events: { at: number; currency: string }[] = [];
  let observedAt = at;
  for (const row of byReceipt.filter(r => timestamp(r.received) === timestamp(latest.received))) {
    const sourceTime = timestamp(row.sourceTime);
    if (row.available !== true || !Number.isFinite(sourceTime) || sourceTime > timestamp(row.received)
        || at - sourceTime > maxAge || !Array.isArray(row.events)) return;
    const verified = verifiedCalendarEvents(row.events);
    if (verified.length !== row.events.length) return;
    for (const e of verified) events.push({ at: Date.parse(e.at), currency: e.currency });
    observedAt = Math.min(observedAt, sourceTime);
  }
  return { observedAt, events };
}

export async function readForexCalendar(db: any, at: number, dedicated: boolean): Promise<Calendar | undefined> {
  const lower = new Date(at - maxAge).toISOString(), upper = new Date(at).toISOString();
  if (dedicated) {
    const { data, error } = await db.from('vip_fx_calendar_snapshots').select('received_at,source_as_of,available,events')
      .lt('batch_at', upper).gte('received_at', lower).lte('received_at', upper)
      .order('received_at', { ascending: false }).limit(101);
    if (error) throw Error('VIP_CALENDAR_QUERY_FAILED');
    if (data?.length === 101 && data[0].received_at === data[100].received_at) return;
    return calendarAt((data ?? []).map((r: any) => ({ received: r.received_at, sourceTime: r.source_as_of,
      available: r.available, events: r.events })), at);
  }
  const { data, error } = await db.from('intelligence_events').select('created_at,metadata,freshness')
    .eq('market', 'forex').not('metadata->calendar_available', 'is', null).gte('created_at', lower)
    .lte('created_at', upper).order('created_at', { ascending: false }).limit(101);
  if (error) throw Error('VIP_CALENDAR_QUERY_FAILED');
  if (data?.length === 101 && data[0].created_at === data[100].created_at) return;
  return calendarAt((data ?? []).map((r: any) => ({ received: r.created_at, sourceTime: r.freshness?.generated_at,
    available: r.metadata?.calendar_available, events: r.metadata?.high_impact_events })), at);
}

// The database timestamps receipt. A fetch after a sealed close can first inform a later batch.
export async function captureForexCalendar(db: any, url: string, at: number, fetcher: typeof fetch) {
  let available = false;
  let events: ReturnType<typeof verifiedCalendarEvents> = [];
  let asOf: string | null = null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') throw Error('VIP_CALENDAR_HTTPS_REQUIRED');
    const result = await fetcher(parsed, { signal: AbortSignal.timeout(8000) });
    if (!result.ok) throw Error('VIP_CALENDAR_FETCH_FAILED');
    const body = await result.json();
    const sourceTime = timestamp(body?.as_of);
    if (Number.isFinite(sourceTime)) asOf = new Date(sourceTime).toISOString();
    events = verifiedCalendarEvents(body?.high_impact_events);
    available = asOf !== null && body.calendar_available === true && Array.isArray(body.high_impact_events)
      && events.length === body.high_impact_events.length;
  } catch {
    // Record the unsuccessful observation so an older clean snapshot cannot hide the outage.
  }
  const { error } = await db.from('vip_fx_calendar_snapshots').upsert({
    batch_at: new Date(at).toISOString(), source_as_of: asOf, available, events,
  }, { onConflict: 'batch_at', ignoreDuplicates: true });
  if (error) throw Error('VIP_CALENDAR_CAPTURE_FAILED');
  return available;
}
