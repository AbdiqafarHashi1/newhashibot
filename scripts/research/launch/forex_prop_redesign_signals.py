"""Causal 5-minute Forex entries and executable quote paths for the Prop campaign."""
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime
from hashlib import sha256
import json
from pathlib import Path
from statistics import median
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[3]
CACHE = ROOT / '.tmp/prop-redesign'
OUT = ROOT / 'docs/research/forex-prop-redesign-20261207'
LONDON = ZoneInfo('Europe/London')
SYMBOLS = ('EURUSD', 'GBPUSD', 'USDJPY')
MONTHS = [f'2026-{i:02}' for i in range(4, 11)]
FAMILIES = ('RETEST', 'SWEEP', 'PEERS', 'SESSION_TREND')
EXITS = ('FIXED', 'LOCK', 'PARTIAL')


@dataclass(frozen=True)
class Bar:
    minute: int
    bid: tuple
    ask: tuple


@dataclass(frozen=True)
class Offer:
    family: str
    symbol: str
    day: date
    minute: int
    side: int
    stop: float


@dataclass(frozen=True)
class PathResult:
    offer: Offer
    risk_lot: float
    notional_lot: float
    # At each quote: timestamp, booked leg fraction, closed cash per lot, worst and marked remainder.
    marks: tuple
    net_lot: float
    exit_reason: str
    quote_gaps: int


def load_quotes():
    days, sources = defaultdict(lambda: defaultdict(dict)), []
    for symbol in SYMBOLS:
        for month in MONTHS:
            base = CACHE / symbol
            if symbol != 'EURUSD' and month in ('2026-04', '2026-05'):
                base = ROOT / '.tmp/forex-prop-apr-may'
            stem = base / f'{symbol}-5m-{month}'
            raw = stem.with_suffix('.json').read_bytes()
            source = json.loads(stem.with_suffix('.manifest.json').read_bytes())
            rows = json.loads(raw)
            if (sha256(raw).hexdigest() != source['rowsSha256'] or source['symbol'] != symbol
                    or source['month'] != month or source['source'] != 'EXNESS_BROKER_BID_ASK'
                    or len(rows) != source['rows']):
                raise ValueError(f'Venue source identity failed: {stem}')
            sources.append(source)
            for r in rows:
                when = datetime.fromisoformat(r['open_time']).astimezone(LONDON)
                if when.date().isoformat()[:7] not in MONTHS or when.weekday() > 4:
                    continue
                minute = when.hour * 60 + when.minute
                if minute > 690:
                    continue
                bucket = days[when.date()][symbol]
                if r['symbol'] != symbol or r['timeframe'] != '5m' or minute in bucket:
                    raise ValueError(f'Unexpected symbol or duplicate: {stem}')
                bucket[minute] = Bar(minute, tuple(r[k] for k in ('open', 'high', 'low', 'close')),
                                     tuple(r['ask_' + k] for k in ('open', 'high', 'low', 'close')))
    return dict(sorted(days.items())), sources


def chart(rows):
    return rows[0].bid[0], max(b.bid[1] for b in rows), min(b.bid[2] for b in rows), rows[-1].bid[3]


def direction(value):
    return int(value > 0) - int(value < 0)


def complete(rows, start, end):
    segment = [rows.get(m) for m in range(start, end, 5)]
    return segment if segment and all(segment) else []


def fx_pip(symbol):
    return .01 if symbol.endswith('JPY') else .0001


def build_offers(days):
    overnight_widths = defaultdict(list)
    prior_sessions = defaultdict(list)
    signals = defaultdict(list)
    for day, books in days.items():
        for symbol, rows in books.items():
            early = complete(rows, 0, 480)
            europe = complete(rows, 480, 685)
            previous = prior_sessions[symbol][-2:]
            if europe:
                prior_sessions[symbol].append(chart(europe))
            if not early:
                continue
            _, high, low, _ = chart(early)
            width = high - low
            compressed = len(overnight_widths[symbol]) >= 5 and width <= median(overnight_widths[symbol][-5:])
            overnight_widths[symbol].append(width)
            if width <= 0:
                continue
            swing_side = 0
            if len(previous) == 2:
                sides = [direction(c - o) if abs(c - o) > (h - l) / 2 else 0 for o, h, l, c in previous]
                swing_side = sides[-1] if sides[0] == sides[-1] else 0
            seen, breakout, sweep = set(), None, None
            pip = fx_pip(symbol)

            def add(family, side, invalidation, reference, minute):
                stop = invalidation - side * pip
                distance = side * (reference - stop)
                if family not in seen and 5 * pip <= distance <= 40 * pip and minute + 5 in rows:
                    seen.add(family)
                    signals[day].append(Offer(family, symbol, day, minute + 5, side, stop))

            for minute in range(480, 630, 5):
                bar = rows.get(minute)
                if bar is None or minute - 5 not in rows:
                    breakout, sweep = None, None
                    continue
                o, h, l, c = bar.bid
                eligible = minute >= 490
                prior = rows[minute - 5].bid
                if eligible and breakout:
                    origin, side, edge = breakout
                    extreme = l if side == 1 else h
                    if (0 < minute - origin <= 40 and -.15 * width <= side * (extreme - edge) <= .1 * width
                            and side * (c - edge) > 0 and side * (c - o) > 0):
                        add('RETEST', side, extreme, c, minute)
                    if minute - origin >= 40 or side * (c - edge) < -.15 * width:
                        breakout = None
                if compressed and breakout is None:
                    if c > high >= o:
                        breakout = minute, 1, high
                    elif c < low <= o:
                        breakout = minute, -1, low
                if eligible and sweep:
                    origin, side, extent, midpoint = sweep
                    if minute == origin + 5 and side * (c - midpoint) > 0 and side * (c - o) > 0:
                        edge = min(l, extent) if side == 1 else max(h, extent)
                        add('SWEEP', side, edge, c, minute)
                sweep = None
                if low < c < high:
                    if l < low - .1 * width and h <= high:
                        sweep = minute, 1, l, (l + h) / 2
                    elif h > high + .1 * width and l >= low:
                        sweep = minute, -1, h, (l + h) / 2
                if not eligible:
                    continue
                if swing_side:
                    edge = l if swing_side == 1 else h
                    anchor = previous[-1][-1]
                    if swing_side * (edge-anchor) <= 0 and swing_side * (c-anchor) > 0 and swing_side * (c-o) > 0:
                        add('SESSION_TREND', swing_side, edge, c, minute)
                if all(complete(books.get(s, {}), minute-60, minute+5) for s in SYMBOLS):
                    rates = {s: (books[s][minute].bid[-1] / books[s][minute-60].bid[-1]-1)
                             * (1 if s == 'USDJPY' else -1) for s in SYMBOLS}
                    peer = [value for s, value in rates.items() if s != symbol]
                    residual = rates[symbol] - sum(peer)/2
                    if abs(residual) >= .001 and abs(peer[0]-peer[1]) <= .001:
                        side = -direction(residual) * (1 if symbol == 'USDJPY' else -1)
                        if side * (c - prior[1 if side == 1 else 2]) > 0 and side * (c-o) > 0:
                            three = complete(rows, minute - 10, minute + 5)
                            edge = min(b.bid[2] for b in three) if side == 1 else max(b.bid[1] for b in three)
                            add('PEERS', side, edge, c, minute)
    return signals


def trade_path(offer, quotes, mode, scale):
    side, symbol, opened = offer.side, offer.symbol, offer.minute
    commission, slip = 3.5 * scale, .00005 * scale
    cost_quote = quotes[opened].ask if side == 1 else quotes[opened].bid
    entry = cost_quote[0] * (1 + side * slip)
    distance = side * (entry - offer.stop)
    pip = fx_pip(symbol)
    if not 5 * pip <= distance <= 40 * pip:
        return None

    def cash(price):
        exit_price = price * (1-side*slip)
        conversion = 1 / exit_price if symbol == 'USDJPY' else 1
        return side * (exit_price-entry)*100000*conversion - 2*commission

    risk = -cash(offer.stop)
    notional = 100000 * (1 if symbol == 'USDJPY' else entry)
    due = min(opened + 180, 685)
    marks, fraction, booked, stopped, one_taken, gaps = [], 1.0, 0.0, offer.stop, False, 0
    previous_minute = opened - 5
    full_target = entry + side * distance * (1.8 if mode == 'FIXED' else 3)
    one_r = entry + side * distance
    for minute in sorted(m for m in quotes if opened <= m <= 690):
        if minute != previous_minute + 5:
            gaps += (minute - previous_minute) // 5 - 1
        previous_minute = minute
        bar = quotes[minute]
        o, h, l, c = bar.bid if side == 1 else bar.ask
        favorable, adverse = (h, l) if side == 1 else (l, h)
        exit_price, reason, when = None, '', minute + 5
        if minute >= due:
            exit_price, reason, when = o, 'TIME', minute
        elif side*(o-stopped) <= 0:
            exit_price, reason, when = o, 'STOP_GAP', minute
        elif side*(adverse-stopped) <= 0:
            exit_price, reason = stopped, 'STOP'
        elif side*(favorable-full_target) >= 0:
            exit_price, reason = full_target, 'TARGET'
        if exit_price is not None:
            close_cash = fraction*cash(exit_price)
            if reason == 'TARGET' and mode == 'PARTIAL' and not one_taken:
                close_cash = .5*(cash(one_r)+cash(exit_price))
            risk_mark = close_cash if reason in ('STOP', 'STOP_GAP', 'TIME') else fraction * cash(adverse)
            marks.append((when, close_cash, risk_mark, 0))
            return PathResult(offer, risk, notional, tuple(marks), booked+close_cash, reason, gaps)
        adverse_cash = fraction * cash(adverse)
        payment = 0
        if mode == 'PARTIAL' and not one_taken and side*(favorable-one_r) >= 0:
            payment = .5*cash(one_r)
            booked += payment
            fraction -= .5
            one_taken = True
            stopped = entry * (1 + side * (slip + 2*commission/notional))
        if mode == 'LOCK' and side*(c-one_r) >= 0:
            candidate = entry + side*.2*distance
            stopped = max(stopped, candidate) if side == 1 else min(stopped, candidate)
        marks.append((when, payment, adverse_cash, fraction*cash(c)))
    # Missing a later liquidation observation invalidates this execution path, not the source entry count.
    return None


def all_paths(days, signals, mode, scale):
    output = {}
    for day, offers in signals.items():
        paths = [trade_path(s, days[day][s.symbol], mode, scale) for s in offers]
        output[day] = [path for path in paths if path is not None]
    return output
