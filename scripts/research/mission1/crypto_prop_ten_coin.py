"""Replay the unlimited-time 10-coin, three-engine Crypto Prop campaign."""
from bisect import bisect_right
from collections import Counter, defaultdict
import gzip
from hashlib import sha256
import json
from pathlib import Path
from statistics import mean

from crypto_prop_2step_campaign import CAPITAL, END, START, Campaign, Tape, iso
from crypto_prop_2step_data import HOUR, MONTHS, SYMBOLS, epoch, load_campaign, main as download
from crypto_prop_2step_signals import DAY, DONCHIAN, FVG, Signal, aggregate, four_hour
from crypto_prop_c1_c2_macro import TwoEngineCampaign, challenge_summary, macro_filter
from crypto_prop_idea import atr, ema
from crypto_prop_iteration4 import adx

SYMBOL_UNIVERSE = (*SYMBOLS, 'DOGEUSDT', 'AVAXUSDT', 'LINKUSDT', 'SUIUSDT', 'ADAUSDT')
PULLBACK = 'C6_EMA20_50_PULLBACK'
ENGINES = (FVG, DONCHIAN, PULLBACK)
C6_QUALITY = {'baseline_adx22': (22, 1.3), 'strict_adx25_vol1.5': (25, 1.5)}
ROOT = Path(__file__).resolve().parents[3] / 'docs/research'
OUT = ROOT / 'crypto-prop-ten-coin-20261208'
REFERENCE = ROOT / 'crypto-prop-c1-c2-macro-20261207/receipt.json.gz'


def pullbacks(symbol, hourly, start=START, end=END, *, quality='baseline_adx22'):
    minimum_adx, volume_multiple = C6_QUALITY[quality]
    h4 = aggregate(hourly, 4)
    h4_clocks = [bar['t'] + 4*HOUR for bar in h4]
    h4_ema = ema([bar['c'] for bar in h4], 50)
    strengths = adx(h4, 14)
    close = [bar['c'] for bar in hourly]
    fast, slow = ema(close, 20), ema(close, 50)
    ranges = atr(hourly, 14)
    for i in range(50, len(hourly)):
        bar, previous = hourly[i], hourly[i-1]
        at = bar['t'] + HOUR
        j = bisect_right(h4_clocks, at)-1
        if (
            not start <= at < end or j < 49 or strengths[j] is None
            or strengths[j] < minimum_adx or not ranges[i]
            or previous['t'] + HOUR != bar['t']
            or bar['v'] <= volume_multiple*mean(row['v'] for row in hourly[i-20:i])
        ):
            continue
        for side, extreme, breaker in ((1, 'l', 'h'), (-1, 'h', 'l')):
            if (
                side*(h4[j]['c']-h4_ema[j]) > 0 and side*(fast[i]-slow[i]) > 0
                and side*(previous[extreme]-fast[i-1]) <= 0
                and side*(previous['c']-slow[i-1]) > 0
                and side*(bar['c']-bar['o']) > 0
                and side*(bar['c']-previous[breaker]) > 0
            ):
                swing = side*min(side*row[extreme] for row in hourly[i-2:i+1])
                yield at, Signal(symbol, PULLBACK, side, swing-side*.6*ranges[i])


def raw_lineup(trade, start=START, end=END, *, c6_quality='baseline_adx22'):
    offers, trail = defaultdict(list), {}
    for symbol in SYMBOL_UNIVERSE:
        hourly = list(trade[symbol].values())
        h4_signals, trail[symbol] = four_hour(symbol, hourly)
        for at, orders in h4_signals.items():
            if start <= at < end:
                offers[at].extend(orders)
        for at, signal in pullbacks(symbol, hourly, start, end, quality=c6_quality):
            offers[at].append(signal)
    for orders in offers.values():
        orders.sort(key=lambda s: (ENGINES.index(s.engine), SYMBOL_UNIVERSE.index(s.symbol), -s.side))
    return offers, trail


class TenCoinCampaign(Campaign):
    risk = {'PHASE_1': .0200, 'PHASE_2': .0175, 'FUNDED': .0065}
    floor = CAPITAL*.90
    month_end_goal = .0225
    mid_month_goal = .04

    def __init__(self, *args):
        super().__init__(*args)
        self.challenge_drawdown = 0.
        self.min_equity = CAPITAL

    def risk_fraction(self, equity):
        if self.stage == 'FUNDED':
            if equity < CAPITAL*.955:
                return .002
            if equity < CAPITAL*.975:
                return .0035
        return super().risk_fraction(equity)

    def fixed_reward(self, engine):
        return 1.50 if engine == DONCHIAN else 1.35

    def break_even_trigger(self, engine):
        return None

    def take_target(self, symbol, price, when):
        position = self.positions[symbol]
        if position.signal.engine != DONCHIAN:
            return super().take_target(symbol, price, when)
        self.exit(symbol, price, when, 'TP1_HALF', fraction=.50)
        position.stop = position.entry
        position.target = None
        position.protected = True
        self.counters['stop_to_entry'] += 1
        self.counters['tp1_halves'] += 1
        return False

    def observe(self, value, at, peak=True):
        self.last_equity = value
        self.min_equity = min(self.min_equity, value)
        if peak:
            self.peak = max(self.peak, value)
        self.drawdown = max(self.drawdown, (self.peak-value)/self.peak)
        if self.stage != 'FUNDED':
            self.challenge_drawdown = self.drawdown
        if value < self.floor-1e-7:
            self.failure = 'STATIC_LOSS'
        elif value < self.day_open*.95-1e-7:
            self.failure = 'DAILY_LOSS'
        if self.failure:
            self.failure_at, self.failure_equity = at, value

    def payout_basis(self, month_end):
        return self.month_net

    def payout_candidate(self, quotes, field, month_end):
        available = self.payout_basis(month_end)
        if not month_end:
            available += self.liquidation_value(quotes, field)-self.balance
        return available

    def payout_floor(self):
        return self.floor

    def payout(self, quotes, field, at, month_end=False):
        if self.stage != 'FUNDED' or self.locked or self.failure:
            return
        goal = CAPITAL*(self.month_end_goal if month_end else self.mid_month_goal)
        if self.payout_candidate(quotes, field, month_end) < goal-1e-7:
            return
        trigger = 'MONTH_END' if month_end else 'MIDMONTH_4PCT'
        self.flatten(quotes, field, at, trigger)
        self.observe(self.balance, at)
        gross = self.payout_basis(month_end)
        if self.failure or gross < goal-1e-7 or self.balance-gross < self.payout_floor()-1e-7:
            self.counters['payout_screened_after_flatten'] += 1
            return
        self.payouts.append(dict(at=at, month=self.month, trigger=trigger, gross=gross,
                                 cash80=.8*gross, cash90=.9*gross))
        self.monthly['gross_debit'] += gross
        self.monthly['target_locks'] += 1
        self.balance -= gross
        self.peak = max(self.balance, self.peak-gross)
        # Translate the daily floor by the withdrawal while preserving the same loss room.
        self.day_open -= gross/.95
        self.locked = True

    def step(self, at):
        self.at = at
        quotes, marks = self.tape.prices(at)
        day, month = at//DAY, iso(at)[:7]
        if self.month != month:
            self.month, self.month_net, self.locked = month, 0., False
        self.fund(marks)
        self.opening_stops(quotes)
        if self.day != day:
            # The opening balance proxies for the provider's 00:05 UTC snapshot.
            self.day, self.day_open = day, self.balance
        self.observe(self.equity(marks, 'o'), at)
        if self.failure:
            return
        self.payout(quotes, 'o', at)
        if self.failure:
            return
        if not self.locked and at >= self.ready:
            for signal in self.signals.get(at, ()):
                self.enter(signal, quotes, marks)
        when = at+HOUR
        self.observe(self.adverse_bound(quotes, marks), when, peak=False)
        if self.failure:
            return
        self.interval_exits(quotes, when)
        self.observe(self.equity(marks, 'c'), when)
        if self.failure:
            return
        self.payout(quotes, 'c', when)
        if when % DAY == 0 and iso(when)[:7] != month:
            self.payout(quotes, 'c', when, month_end=True)
        self.observe(self.equity(marks, 'c'), when)
        self.monthly['ending_balance'] = self.balance
        self.monthly['ending_equity'] = self.last_equity
        if not self.failure:
            self.advance(quotes, when)

    def run(self):
        result = super().run()
        result['challenge_drawdown'] = self.challenge_drawdown
        result['min_equity'] = self.min_equity
        return result


def evaluation_stats(cases):
    result = challenge_summary(cases)
    result['full_passes_within_90_days'] = sum(
        len(case['phases']) == 2 and case['phases'][1]['passed_at']-case['start'] <= 90*DAY
        for case in cases
    )
    result['unpassed_breaches'] = dict(Counter(
        case['failure'] for case in cases if case['failure'] and len(case['phases']) < 2
    ))
    result['still_open_at_data_end'] = sum(not case['failure'] and len(case['phases']) < 2 for case in cases)
    result['funded_breaches_after_pass'] = sum(bool(case['failure']) for case in cases if len(case['phases']) == 2)
    result['max_evaluation_drawdown'] = max(case.get('challenge_drawdown', case['drawdown']) for case in cases)
    return result


def compact(case):
    return {k:v for k,v in case.items() if k not in ('entries', 'trades')}


def engine_counts(offers):
    return Counter(signal.engine for orders in offers.values() for signal in orders)


def main():
    sources, inputs = load_campaign(SYMBOL_UNIVERSE, variable_funding=True)
    prior_raw = REFERENCE.read_bytes()
    before = json.loads(gzip.decompress(prior_raw))
    if [item for item in inputs if item['symbol'] in SYMBOLS] != before['inputs']:
        raise ValueError('Previously verified five-symbol inputs changed')
    tape = Tape(sources, SYMBOL_UNIVERSE)
    raw, trail = raw_lineup(tape.trade)
    gated = macro_filter(tape.trade, raw, SYMBOL_UNIVERSE)
    original = {at: [s for s in orders if s.symbol in SYMBOLS and s.engine in (FVG, DONCHIAN)]
                for at, orders in gated.items()}
    if engine_counts(original) != before['gated_signals']:
        raise ValueError('Saved five-symbol E-gated C1/C2 counts changed')

    months = [epoch(month+'-01') for month in MONTHS if month >= '2025-01']
    starts = [x['start'] for x in before['evaluation']]
    if starts != months[:20]:
        raise ValueError('Saved cohort starts changed')

    def replay(orders, cls=TenCoinCampaign):
        evaluation = [cls(tape, orders, trail, at, END, 'PHASE_1').run() for at in starts]
        funded = [cls(tape, orders, trail, at, until, 'FUNDED').run()
                  for at, until in zip(months, months[1:]+[END])]
        return dict(evaluation=evaluation, challenge_summary=evaluation_stats(evaluation),
                    funded=funded, funded_continuous=cls(tape, orders, trail, START, END, 'FUNDED').run())

    def compact_bundle(bundle):
        return dict(challenge_summary=bundle['challenge_summary'],
                    evaluation=[compact(x) for x in bundle['evaluation']],
                    funded=[compact(x) for x in bundle['funded']],
                    funded_continuous=compact(bundle['funded_continuous']))

    primary = replay(gated)
    old_extended = [TwoEngineCampaign(tape, original, trail, at, END, 'PHASE_1').run() for at in starts]
    no_c6 = {at: [s for s in orders if s.engine != PULLBACK] for at, orders in gated.items()}
    controls = dict(prior_extended=dict(challenge_summary=evaluation_stats(old_extended),
                                        evaluation=[compact(x) for x in old_extended]),
                    without_c6=compact_bundle(replay(no_c6)))
    result = dict(schema='crypto-prop-ten-coin-unlimited/v1',
                  reference_sha256=sha256(prior_raw).hexdigest(), inputs=inputs,
                  funding_intervals={s: Counter(str(x[0]) for at, x in rows.items() if START <= at < END)
                                     for s, rows in tape.funding.items()},
                  raw_signals=engine_counts(raw), gated_signals=engine_counts(gated),
                  **primary, controls=controls)
    # Separate large trade ledgers from summaries to allow direct inspection of all paths.
    ledgers = {}
    for group in ('evaluation', 'funded', 'funded_continuous'):
        cases = result[group] if isinstance(result[group], list) else [result[group]]
        ledgers[group] = [{'entries': x.pop('entries'), 'trades': x.pop('trades')} for x in cases]
    for name, payload in (('receipt', result), ('challenge-ledger', ledgers['evaluation']),
                          ('funded-ledger', [*ledgers['funded'], *ledgers['funded_continuous']])):
        raw_bytes = json.dumps(payload, separators=(',', ':'), allow_nan=False).encode()
        (OUT / f'{name}.json.gz').write_bytes(gzip.compress(raw_bytes, mtime=0))
    print('Verified inputs', len(inputs), 'gated signals', result['gated_signals'], flush=True)
    print('Challenge', primary['challenge_summary'], flush=True)
    print('Funded', sum(len(x['payouts']) for x in primary['funded']),
          primary['funded_continuous']['failure'], len(primary['funded_continuous']['payouts']), flush=True)


if __name__ == '__main__':
    import sys

    if sys.argv[1:] == ['--download']:
        download(SYMBOL_UNIVERSE)
    elif not sys.argv[1:]:
        main()
    else:
        raise SystemExit('Usage: crypto_prop_ten_coin.py [--download]')
