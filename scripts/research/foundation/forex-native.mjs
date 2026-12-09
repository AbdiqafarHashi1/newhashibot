// Audit each history as its own venue feed. MT5 exports contain BID bars, with no historical ask fills.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {parseArgs} from 'node:util';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {closedAggregate} from '../../../supabase/functions/_shared/regime-opportunities.ts';
import {consecutiveMarketBars} from '../../../supabase/functions/_shared/conditional-market.ts';
import {brokerFamilyId, BROKER_FAMILY_CANDIDATES, evaluateBrokerFamily} from '../../../supabase/functions/_shared/broker-strategy-families.ts';

const warm = Date.UTC(2026, 1, 1), start = Date.UTC(2026, 1, 9), end = Date.UTC(2026, 3, 1);
const iso = t => new Date(t).toISOString();
const digest = b => createHash('sha256').update(b).digest('hex');

export function readNative(data, symbol, server, brokerSymbol) {
  const width = (symbol === 'USDJPY' ? 60 : 15) * 60_000;
  if (data.source !== 'MT5_NATIVE_BID' || data.symbol !== symbol || data.server !== server ||
      data.broker_symbol !== brokerSymbol || !brokerSymbol.startsWith(symbol) || !/exness/i.test(server) ||
      data.minutes * 60_000 !== width || Date.parse(data.start) !== warm || Date.parse(data.end_exclusive) !== end ||
      !Number.isFinite(data.point) || data.point <= 0 || !Array.isArray(data.bars) || !data.bars.length)
    throw Error('Native identity, clock or period mismatch');
  let last = -Infinity;
  return data.bars.map(row => {
    if (!Array.isArray(row) || row.length !== 6) throw Error('Unexpected rate schema');
    const [at, open, high, low, close, volume] = row;
    if (!row.every(Number.isFinite) || at % width || at < warm || at + width > end || at <= last ||
        !Number.isSafeInteger(volume) || volume <= 0 || low <= 0 || low > Math.min(open, close) ||
        high < Math.max(open, close)) throw Error('Invalid native rate or duplicate timestamp');
    last = at;
    return {source: data.source, market_type: 'forex', symbol, timeframe: width === 3600_000 ? '1h' : '15m',
      open_time: iso(at), open, high, low, close, volume};
  });
}

function control(rows, symbol, width) {
  const protocol = JSON.parse(readFileSync('docs/research/mission1-forex-20261203/protocol.json'));
  const rule = BROKER_FAMILY_CANDIDATES.find(c => c.symbol === symbol && protocol.strategies.includes(brokerFamilyId(c)));
  if (!rule) throw Error('Missing frozen broker rule');
  const stats = {strategy: brokerFamilyId(rule), scored: 0, warm: 0, candidates: 0, rejection_reasons: {}};
  let prefix = [];
  for (const row of rows) {
    const at = Date.parse(row.open_time);
    if (prefix.length && !consecutiveMarketBars(symbol, Date.parse(prefix.at(-1).open_time), at, width, row.source))
      prefix = [];
    prefix.push(row);
    if (at + width < start) continue;
    stats.scored++;
    if (prefix.length < 100) continue;
    stats.warm++;
    const result = evaluateBrokerFamily({market: 'forex', symbol, timeframe: row.timeframe,
      candles: prefix, evaluated_at: iso(at + width)}, rule);
    if (result.status === 'candidate') stats.candidates++;
    else stats.rejection_reasons[result.rejection_reason] = (stats.rejection_reasons[result.rejection_reason] ?? 0) + 1;
  }
  return stats;
}

export function compareRates(strict, native, point) {
  const byTime = new Map(native.map(b => [b.open_time, b]));
  const matching = [], conflicts = [], absent = [];
  for (const bar of strict) {
    const other = byTime.get(bar.open_time);
    if (!other) { absent.push(bar.open_time); continue; }
    const agrees = ['open', 'high', 'low', 'close'].every(k => Math.abs(other[k] - bar[k]) < point / 2);
    (agrees ? matching : conflicts).push(bar.open_time);
  }
  return {matching_complete: matching.length, conflicting_complete: conflicts, absent_complete: absent};
}

function audit(symbol, options) {
  const minutes = symbol === 'USDJPY' ? 60 : 15, width = minutes * 60_000;
  const source = 'docs/research/mission1-forex-20261203/data/';
  const hashes = {};
  const rows = ['02','03'].flatMap(month => {
    const path = source + symbol + '-5m-2026-' + month;
    const bytes = gunzipSync(readFileSync(path + '.json.gz'));
    hashes[month] = digest(bytes);
    if (hashes[month] !== JSON.parse(readFileSync(path + '.manifest.json')).rowsSha256) throw Error('Quote checksum');
    return JSON.parse(bytes.toString());
  });
  const strict = closedAggregate(rows, minutes, iso(end));
  const report = {symbol, window: [iso(start), iso(end)], source_sha256: hashes, strict: control(strict, symbol, width)};
  if (!options.native) return {...report, native: null};
  const bytes = readFileSync(options.native);
  if (digest(bytes) !== options.sha256) throw Error('Native export checksum mismatch');
  const data = JSON.parse(bytes);
  const native = readNative(data, symbol, options.server, options['broker-symbol']);
  const comparison = compareRates(strict, native, data.point);
  const disputed = JSON.parse(readFileSync('docs/research/mission1-forex-20261203/rollover-diagnostic.json'))
    .evidence.find(r => r.symbol === symbol).losses;
  const byTime = new Map(native.map(b => [b.open_time, b]));
  const buckets = disputed.map(loss => {
    const n = byTime.get(loss.open);
    const at = Date.parse(loss.open);
    const observed = rows.filter(b => Date.parse(b.open_time) >= at && Date.parse(b.open_time) < at + width);
    const contains = !!n && observed.length > 0 &&
      observed.every(b => b.high < n.high + data.point / 2 && b.low > n.low - data.point / 2);
    return {at: loss.open, observed_m5: observed.length, native_present: !!n, encloses_observed_bids: contains};
  });
  return {...report, native: {sha256: options.sha256, server: data.server, symbol: data.broker_symbol, comparison,
    buckets, standalone_control: control(native, symbol, width),
    scope: 'Separate MT5 BID chart. A disagreement prevents same-feed corroboration. Entry scoring only.'}};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const {values} = parseArgs({options: Object.fromEntries(['symbol','native','sha256','server','broker-symbol']
    .map(name => [name, {type: 'string'}]))});
  if (values.symbol && !['USDJPY','GBPUSD'].includes(values.symbol)) throw Error('Unsupported symbol');
  if (values.native && !['symbol','server','broker-symbol','sha256'].every(k => values[k])) throw Error('Missing native provenance');
  console.log(JSON.stringify((values.symbol ? [values.symbol] : ['GBPUSD','USDJPY']).map(s => audit(s, values)), null, 2));
}
