"""Frozen development comparator. Run from any directory with Python 3."""
import csv
import gzip
import json
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from statistics import median
from typing import NamedTuple

DATA = Path(__file__).resolve().parents[1] / 'mission1-qualification-b-20261202' / 'data'
SYMBOLS = ('BTCUSDT', 'ETHUSDT', 'SOLUSDT')
START, END, BAR = 1746057600000, 1754006400000, 900000
DAY_BARS = 96


class Candle(NamedTuple):
    at: int
    open: float
    high: float
    low: float
    close: float


class Daily(NamedTuple):
    high: float
    low: float
    close: float


def load(kind, symbol, interval):
    with gzip.open(DATA / f'{kind}-{symbol}-{interval}-{START}-{END}.json.gz') as file:
        return json.load(file)


def choose(previous, prior):
    returns = {symbol: previous[symbol].close / prior[symbol].close - 1 for symbol in SYMBOLS}
    laggard = min(SYMBOLS, key=lambda symbol: (returns[symbol], symbol))
    day = previous[laggard]
    if median(returns.values()) > 0 and returns[laggard] < 0 and 2 * day.close >= day.high + day.low:
        return laggard, day.low, 2 * day.close - day.low
    return None


def exit_price(candle, stop, target):
    if candle.open <= stop:
        return candle.open
    if candle.open >= target:
        return target
    if candle.low <= stop:
        return stop
    if candle.high >= target:
        return target
    return None


def close_trade(bars, settlements, stop, target):
    first = bars[0]
    if not stop < first.open < target:
        return None
    funding_paid = 0.0
    for bar in bars:
        price = exit_price(bar, stop, target)
        for stamp, debit in settlements[bar.at]:
            if stamp == bar.at:
                if bar.at != first.at:
                    funding_paid += debit
            elif price is None or debit > 0:
                funding_paid += debit
        if price is not None:
            return first.open, price, funding_paid
    return first.open, bars[-1].close, funding_paid


def replay():
    candles, daily, settlements = {}, {}, {}
    for symbol in SYMBOLS:
        candles[symbol] = [Candle(row[0], *map(float, row[1:5])) for row in load('klines', symbol, '15m')]
        assert [bar.at for bar in candles[symbol]] == list(range(START, END, BAR)), symbol
        days = [candles[symbol][index:index + DAY_BARS] for index in range(0, len(candles[symbol]), DAY_BARS)]
        daily[symbol] = [Daily(max(bar.high for bar in day), min(bar.low for bar in day), day[-1].close) for day in days]
        settlements[symbol] = defaultdict(list)
        for row in load('funding', symbol, 'rates'):
            stamp = int(row['fundingTime'])
            settlements[symbol][stamp // BAR * BAR].append((stamp, float(row['markPrice']) * float(row['fundingRate'])))

    writer = csv.writer(sys.stdout, lineterminator='\n')
    writer.writerow(['date', 'symbol', 'delay_minutes', 'reference_stop', 'reference_target', 'entry', 'exit',
                     'funding_per_unit', 'base_net_bps', 'stress_net_bps'])
    for day in range(2, (END - START) // (BAR * DAY_BARS)):
        previous = {symbol: daily[symbol][day - 1] for symbol in SYMBOLS}
        prior = {symbol: daily[symbol][day - 2] for symbol in SYMBOLS}
        plan = choose(previous, prior)
        if plan is None:
            continue
        symbol, stop, target = plan
        start = day * DAY_BARS
        date = datetime.fromtimestamp(candles[symbol][start].at / 1000, timezone.utc).date()
        for delay in (0, 1):
            trade = close_trade(candles[symbol][start + delay:start + DAY_BARS], settlements[symbol], stop, target)
            row = [date, symbol, delay * 15, stop, target]
            if trade is None:
                writer.writerow(row + [''] * 5)
            else:
                entry, exit_, funding = trade
                bps = [(10000 * (exit_ - entry - funding) - cost * (entry + exit_)) / entry for cost in (8, 15)]
                writer.writerow(row + [entry, exit_, funding, *bps])


if __name__ == '__main__':
    assert exit_price(Candle(0, 100, 120, 80, 100), 90, 110) == 90
    assert exit_price(Candle(0, 85, 120, 80, 100), 90, 110) == 85
    assert close_trade([Candle(0, 110, 115, 108, 112)], {}, 90, 110) is None
    replay()
