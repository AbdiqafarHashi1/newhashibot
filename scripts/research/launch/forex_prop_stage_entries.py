"""Prepare causal entry and gate series from the stored native broker quotes."""
from collections import Counter, defaultdict, deque
from dataclasses import dataclass
from datetime import date, datetime, timezone
from hashlib import sha256
import json

from forex_prop_redesign_signals import ROOT, CACHE, MONTHS

WEIGHTS = {'XAUUSD': .65, 'GBPJPY': .20, 'USDJPY': .15}
WARMUP = ['2026-02', '2026-03']
UTC = timezone.utc


def minute(value):
    return int(datetime.fromisoformat(value.replace('Z', '+00:00')).timestamp() // 60)


def utc_day(value):
    return date.fromordinal(date(1970, 1, 1).toordinal() + value // 1440)


@dataclass(frozen=True)
class Quote:
    bid: tuple
    ask: tuple
    volume: int


@dataclass(frozen=True)
class Order:
    symbol: str
    side: int
    stop: float
    limit: float | None
    expires: int
    source: str


def load_quotes(symbols=WEIGHTS):
    output, manifests = {}, []
    for symbol in symbols:
        quotes = {}
        for month in WARMUP + MONTHS:
            if symbol == 'GBPJPY':
                folder = CACHE / symbol
            elif month in WARMUP:
                folder = CACHE / 'stage-warmup'
            elif symbol == 'EURUSD':
                folder = CACHE / symbol
            elif month in MONTHS[:2]:
                folder = ROOT / '.tmp/forex-prop-apr-may'
            else:
                folder = CACHE / symbol
            stem = folder / f'{symbol}-5m-{month}'
            raw = stem.with_suffix('.json').read_bytes()
            manifest = json.loads(stem.with_suffix('.manifest.json').read_bytes())
            rows = json.loads(raw)
            if (sha256(raw).hexdigest() != manifest['rowsSha256'] or len(rows) != manifest['rows']
                    or manifest['symbol'] != symbol or manifest['month'] != month
                    or manifest['source'] != 'EXNESS_BROKER_BID_ASK'
                    or 'tick count' not in manifest['volumeMeaning']):
                raise ValueError(f'Unexpected quote archive: {stem}')
            manifests.append(manifest)
            for row in rows:
                at = minute(row['open_time'])
                if (at % 5 or at in quotes or row['symbol'] != symbol or row['timeframe'] != '5m'
                        or row['source'] != manifest['source']):
                    raise ValueError(f'Unexpected quote row: {stem}, {at}')
                bid = tuple(row[key] for key in ('open', 'high', 'low', 'close'))
                ask = tuple(row['ask_'+key] for key in ('open', 'high', 'low', 'close'))
                if min(bid) <= 0 or any(a < b for a, b in zip(ask, bid)):
                    raise ValueError(f'Invalid native quote: {stem}, {at}')
                quotes[at] = Quote(bid, ask, int(row['volume']))
        output[symbol] = dict(sorted(quotes.items()))
    return output, manifests


def aggregate(quotes, period, minimum):
    groups = defaultdict(list)
    for at, row in quotes.items():
        groups[(at // period + 1)*period].append(row)
    for closed_at, rows in groups.items():
        if len(rows) >= minimum and (period != 1440 or utc_day(closed_at-1).weekday() < 5):
            yield closed_at, (rows[0].bid[0], max(q.bid[1] for q in rows),
                              min(q.bid[2] for q in rows), rows[-1].bid[3]), sum(q.volume for q in rows)


class Wilder:
    def __init__(self, length=14):
        self.length = length
        self.values = []
        self.value = None

    def add(self, value):
        if self.value is not None:
            self.value += (value-self.value)/self.length
        else:
            self.values.append(value)
            if len(self.values) == self.length:
                self.value = sum(self.values)/self.length
        return self.value


def indicators(bars):
    atr, plus, minus, adx = Wilder(), Wilder(), Wilder(), Wilder()
    prior = None
    for closed_at, bar, volume in bars:
        old_close = prior[3] if prior else bar[0]
        high, low = bar[1:3]
        tr = atr.add(max(high-low, abs(high-old_close), abs(low-old_close)))
        up, down = (high-prior[1], prior[2]-low) if prior else (0, 0)
        p = plus.add(up if up > max(down, 0) else 0)
        m = minus.add(down if down > max(up, 0) else 0)
        strength = adx.add(100*abs(p-m)/(p+m) if p+m else 0) if tr is not None else None
        yield closed_at, bar, volume, tr, strength
        prior = bar


def latest(series, clock):
    pointer = iter(series)
    following = next(pointer, None)
    known = None
    for at in clock:
        while following is not None and following[0] <= at:
            known = following
            following = next(pointer, None)
        yield known


def session_end(at):
    clock = at % 1440
    for start, end in ((420, 600), (750, 930)):
        if start <= clock < end:
            return at - clock + end
    return None


def build_entries(quotes, clock):
    offers, gates, screening = defaultdict(list), {}, {}
    for symbol, rows in quotes.items():
        totals, recent_atr, volume_buffer = Counter(), deque(maxlen=20), deque(maxlen=20)
        daily = []
        for at, _, _, atr, _ in indicators(aggregate(rows, 1440, 180)):
            if atr is not None:
                recent_atr.append(atr)
                daily.append((at, len(recent_atr)==20 and atr > sum(recent_atr)/20))
        fifteen = {}
        previous_atr = None
        for at, bar, volume, atr, _ in indicators(aggregate(rows, 15, 3)):
            if previous_atr and len(volume_buffer) == 20:
                fifteen[at] = (bar, volume, previous_atr, sum(volume_buffer)/20)
            previous_atr = atr
            volume_buffer.append(volume)
        four_hour = list(indicators(aggregate(rows, 240, 38)))
        eligible = set()
        evaluation_start = minute(MONTHS[0]+'-01T00:00:00Z')
        for at, vol_state, trend, breakout in zip(
                clock, latest(daily, clock), latest(four_hour, clock),
                latest(four_hour, (t-15 for t in clock))):
            regime = bool(vol_state and vol_state[1] and trend and trend[4] is not None and trend[4] > 22)
            if regime:
                eligible.add(at)
            end = session_end(at)
            if at < evaluation_start or not end or at not in fifteen:
                continue
            totals['session_evaluations'] += 1
            if not regime or not breakout:
                continue
            totals['gate_pass'] += 1
            (open_, high, low, close), volume, atr, mean_volume = fifteen[at]
            last_high, last_low = breakout[1][1:3]
            side = 1 if close > max(open_, last_high) else -1 if close < min(open_, last_low) else 0
            if side and abs(close-open_) > 1.5*atr and volume > 1.8*mean_volume:
                offers[at].append(Order(symbol, side, (low if side>0 else high)-side*.5*atr,
                                        (open_+close)/2, min(end, at+60), 'IMPULSE'))
                totals['impulse_orders'] += 1
        gates[symbol] = eligible
        screening[symbol] = dict(totals)
    return offers, gates, screening


def load_legacy(gates, folder=CACHE):
    entries, sources = defaultdict(list), []
    for path in (ROOT / '.tmp/forex-prop-apr-may/HISTORICAL_FX_GOLD-scanner.json', folder / 'legacy/scan.json'):
        raw = path.read_bytes()
        scan = json.loads(raw)
        if scan['status'] != 'COMPLETED' or scan['venue'] != 'BROKER_BID_ASK':
            raise ValueError(f'Invalid frozen scanner evidence: {path}')
        sources.append({'file': path.name, 'sha256':sha256(raw).hexdigest(), 'period':scan['funnel']['period']})
        for snapshot in scan['signalSnapshots']:
            s, at = snapshot['setup'], snapshot['at']//60000
            if s['symbol'] in gates and at in gates[s['symbol']]:
                entries[at].append(Order(s['symbol'], 1 if s['side']=='buy' else -1,
                                         s['stop'], None, at+5, s['strategy']))
    return entries, sources
