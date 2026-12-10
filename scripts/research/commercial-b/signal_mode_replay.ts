import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { confirmSignalWatch, selectSignalEntries, signalReferenceExit, signalWatches, SIGNAL_FAMILIES,
  SIGNAL_SYMBOLS, type EntryChoice, type SignalWatch } from '../../../supabase/functions/_shared/vip-engine/signal_mode.ts';
import { WIDTH, type Bar, type Market } from '../../../supabase/functions/_shared/vip-engine/types.ts';

const Q = WIDTH['15m'], day = WIDTH['1d'];
const [action, dir, firstText, lastText] = process.argv.slice(2);

function decode(row: number[]): Bar {
  const [at, open, high, low, close, volume, quoteVolume] = row;
  return { at, open, high, low, close, volume, quoteVolume };
}

function proposals(first: number, last: number) {
  const rows: (SignalWatch & { confirmedAt: number; referenceUntil: number })[] = [];
  for (const symbol of SIGNAL_SYMBOLS) {
    const raw = JSON.parse(gunzipSync(readFileSync(join(dir, symbol + '.json.gz'))).toString());
    const quarters: Bar[] = raw['15m'].map(decode), hours: Bar[] = raw['1h'].map(decode), h4: Bar[] = raw['4h'].map(decode);
    let j = 0, k = 0, pending: SignalWatch[] = [];
    for (const [i, b] of quarters.entries()) {
      if (b.at < first + day) continue;
      if (b.at >= last - day) break;
      while (j < hours.length && hours[j].at <= b.at) j++;
      while (k < h4.length && h4[k].at <= b.at) k++;
      for (const w of pending) {
        if (confirmSignalWatch(w, b, b.at) !== 'CONFIRMED') continue;
        let referenceUntil = last;
        for (let n = i + 1; n < quarters.length && quarters[n].at <= last; n++) {
          if (quarters[n].at !== quarters[n - 1].at + Q) break;
          if (signalReferenceExit(w.direction, w.stop, w.target, b.at + day, quarters[n])) {
            referenceUntil = quarters[n].at;
            break;
          }
        }
        rows.push({ ...w, confirmedAt: b.at, referenceUntil });
      }
      const market: Market = { symbol, bars: { '15m': quarters.slice(Math.max(0, i - 95), i + 1),
        '1h': hours.slice(Math.max(0, j - 21), j), '4h': h4.slice(Math.max(0, k - 21), k) } };
      pending = signalWatches(market, b.at, SIGNAL_FAMILIES);
    }
  }
  return rows;
}

type Row = EntryChoice & { at: number; until: number; family: string; aligned: boolean };
type Portfolio = { families: string[]; route: boolean };

function admit(rows: Row[], portfolios: Record<string, Portfolio>) {
  const result: Record<string, string[]> = {};
  const batches = new Map<number, Row[]>();
  for (const r of rows.sort((a, b) => a.at - b.at)) {
    if (!batches.has(r.at)) batches.set(r.at, []);
    batches.get(r.at)!.push(r);
  }
  for (const [name, p] of Object.entries(portfolios)) {
    const ends = new Map<string, number>();
    const ids = [];
    for (const [at, batch] of batches) {
      const occupied = new Set([...ends].filter(([, until]) => until > at).map(([symbol]) => symbol));
      const accepted = selectSignalEntries(batch.filter(r => p.families.includes(r.family) && (!p.route || r.aligned)), occupied);
      for (const r of accepted) {
        ids.push(r.id);
        ends.set(r.symbol, r.until);
      }
    }
    result[name] = ids;
  }
  return result;
}

if (action === 'candidates') {
  process.stdout.write(JSON.stringify(proposals(Number(firstText), Number(lastText))));
} else if (action === 'admit') {
  const data = JSON.parse(readFileSync(0, 'utf8'));
  process.stdout.write(JSON.stringify(admit(data.rows, data.portfolios)));
} else throw Error('Expected candidates or admit');
