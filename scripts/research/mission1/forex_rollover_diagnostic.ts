import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { consecutiveMarketBars, scheduledBarClosed } from '../../../supabase/functions/_shared/conditional-market.ts';
import { closedAggregate } from '../../../supabase/functions/_shared/regime-opportunities.ts';
import type { StrategyCandle } from '../../../supabase/functions/_shared/professional-strategies.ts';

const directory = 'docs/research/mission1-forex-20261203';
const warmStart = Date.parse('2026-02-01T00:00:00Z');
const start = Date.parse('2026-02-09T00:00:00Z');
const end = Date.parse('2026-04-01T00:00:00Z');
const five = 300_000;
const newYork = new Intl.DateTimeFormat('en-US', {
  weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
  timeZone: 'America/New_York',
});

const iso = (at: number) => new Date(at).toISOString();
function rolloverSlot(at: number) {
  const fields = Object.fromEntries(newYork.formatToParts(at).map(x => [x.type, x.value]));
  return ['Mon', 'Tue', 'Wed', 'Thu'].includes(fields.weekday) &&
    Number(fields.hour) === 17 && Number(fields.minute) < 10;
}

function analyze(symbol: string, minutes: number, bars: StrategyCandle[]) {
  const width = minutes * 60_000;
  const runtime = closedAggregate(bars, minutes, iso(end));
  const accepted = new Set(runtime.map(row => Date.parse(row.open_time)));
  const nativeAt = new Set(bars.map(row => Date.parse(row.open_time)));
  const source = bars[0].source;
  const rolloverBuckets = new Set<number>();
  const losses = [];
  for (let at = warmStart; at < end; at += width) {
    const expected = [];
    const unexpected = [];
    for (let t = at; t < at + width; t += five) {
      const observed = nativeAt.has(t);
      if (scheduledBarClosed(symbol, t, five, source)) {
        if (observed) unexpected.push(t);
      } else if (!observed) expected.push(t);
    }
    if (accepted.has(at)) {
      if (expected.length || unexpected.length) throw Error('Accepted bucket has a component mismatch');
      continue;
    }
    if (!expected.length && !unexpected.length) continue;
    const rolloverOnly = expected.length > 0 && !unexpected.length &&
      expected.every(rolloverSlot) &&
      Array.from({ length: width / five }, (_, i) => at + i * five).some(t => nativeAt.has(t));
    if (rolloverOnly) rolloverBuckets.add(at);
    if (at >= start) losses.push({
      open: iso(at),
      missing_unscheduled_slots: expected.map(iso),
      unexpected_scheduled_closed_slots: unexpected.map(iso),
      weekday_rollover_only_hole: rolloverOnly,
    });
  }

  let actualLength = 0;
  let upperBoundLength = 0;
  let previousActual: number | null = null;
  let previousBound: number | null = null;
  let actualReady = 0;
  let upperBoundReadyOnExistingBars = 0;
  for (let at = warmStart; at < end; at += width) {
    if (accepted.has(at)) {
      actualLength = previousActual !== null && consecutiveMarketBars(symbol, previousActual, at, width, source)
        ? actualLength + 1 : 1;
      previousActual = at;
      if (at + width >= start && actualLength >= 100) actualReady++;
    }
    // Count continuity only. No missing prices are generated and no added bucket enters a strategy.
    if (accepted.has(at) || rolloverBuckets.has(at)) {
      upperBoundLength = previousBound !== null && consecutiveMarketBars(symbol, previousBound, at, width, source)
        ? upperBoundLength + 1 : 1;
      previousBound = at;
      if (accepted.has(at) && at + width >= start && upperBoundLength >= 100) upperBoundReadyOnExistingBars++;
    }
  }
  return {
    symbol, minutes, retained_native_bars: bars.length,
    scored_existing_bar_closes: runtime.filter(row => Date.parse(row.open_time) + width >= start).length,
    dropped_unexpected_missing_buckets: losses.filter(x => x.missing_unscheduled_slots.length).length,
    dropped_weekday_rollover_only: losses.filter(x => x.weekday_rollover_only_hole).length,
    buckets_with_quotes_in_scheduled_closed_slots: losses.filter(x => x.unexpected_scheduled_closed_slots.length).length,
    actual_existing_bar_closes_with_100_bar_prefix: actualReady,
    hypothetical_continuity_bound_existing_bar_closes: upperBoundReadyOnExistingBars,
    losses,
  };
}

const evidence = [];
for (const [symbol, minutes] of [['GBPUSD', 15], ['USDJPY', 60]] as const) {
  const manifests = readdirSync(`${directory}/data`).filter(f => f.startsWith(symbol) && f.endsWith('.manifest.json'));
  if (manifests.length !== 2) throw Error('Expected exactly two saved months');
  const rows = manifests.flatMap(name => {
    const stem = name.slice(0, -'.manifest.json'.length);
    const raw = gunzipSync(readFileSync(`${directory}/data/${stem}.json.gz`));
    const manifest = JSON.parse(readFileSync(`${directory}/data/${name}`, 'utf8'));
    if (createHash('sha256').update(raw).digest('hex') !== manifest.rowsSha256) throw Error('Saved quote checksum mismatch');
    return JSON.parse(raw.toString('utf8')) as StrategyCandle[];
  });
  evidence.push(analyze(symbol, minutes, rows));
}
const report = {
  classification: 'Observed quote-bucket diagnosis and an upper bound on continuity only; no trading replay or inferred closure',
  period: [iso(start), iso(end)],
  weekday_rollover_rule: 'Observed missing 5m slots at 17:00 or 17:05 America/New_York Monday through Thursday',
  evidence,
};
writeFileSync(`${directory}/rollover-diagnostic.json`, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(evidence.map(({ losses: _, ...summary }) => summary), null, 2));
