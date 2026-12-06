"""Causal Crypto intraday research using one full-position target."""
from collections import Counter, defaultdict
from dataclasses import dataclass, replace
import hashlib
import json
from math import sqrt
from pathlib import Path
from statistics import mean, median

from commercial_d import CONT, PRIMARY, load, month
from commercial_e import load_broader
from personal_crypto_one_percent import DailyCappedAccount, DAY, HOUR, M15
from prepare_crypto_validation import aggregate
from crypto_development import ROOT

OUT = ROOT / 'docs/research/personal-crypto-intraday-playbook-20261205'
VWAP = 'BALANCED_VWAP_BAND'
IMPULSE = 'HIGH_VOLUME_IMPULSE_RETEST'
LINEUPS = {'VWAP': [VWAP], 'IMPULSE': [IMPULSE], 'COMBINED': [VWAP, IMPULSE]}


@dataclass(frozen=True)
class Setup:
    at: int
    symbol: str
    strategy: str
    side: int
    reference: float
    stop: float
    target: float
    hold_ms: int = 4 * HOUR

    def order(self):
        return {'symbol': self.symbol, 'strategy_id': self.strategy, 'side': self.side,
                'reference': self.reference, 'stop': self.stop, 'target': self.target,
                'tp1': self.target, 'partial_fraction': 0, 'maximum_hold_ms': self.hold_ms}


def atr(rows):
    return mean(max(row['h']-row['l'], abs(row['h']-before['c']), abs(row['l']-before['c']))
                for before, row in zip(rows, rows[1:]))


def band_setups(symbol, base, start, end):
    for i in range(24, len(base)):
        current = base[i]
        at = current['t'] + M15
        if not start <= at < end:
            continue
        prior = base[i-24:i]
        volume = sum(r['v'] for r in prior)
        distance = sum(abs(b['c']-a['c']) for a,b in zip(prior,prior[1:]))
        if volume <= 0 or distance <= 0 or abs(prior[-1]['c']-prior[0]['c'])/distance > .30:
            continue
        center = sum(r['qv'] for r in prior)/volume
        dispersion = sqrt(sum(r['v']*(r['c']-center)**2 for r in prior)/volume)
        if dispersion <= 0:
            continue
        low, high = center-1.75*dispersion, center+1.75*dispersion
        mid = (current['l']+current['h'])/2
        if not low < prior[-1]['c'] < high:
            continue
        buffer = .25*atr(prior[-15:])
        if current['l'] < low < current['c'] < center and current['c'] > mid:
            yield Setup(at,symbol,VWAP,1,current['c'],current['l']-buffer,center)
        if current['h'] > high > current['c'] > center and current['c'] < mid:
            yield Setup(at,symbol,VWAP,-1,current['c'],current['h']+buffer,center)


def impulse_setups(symbol, base, start, end):
    clock = defaultdict(list)
    quarters = {r['t']:i for i,r in enumerate(base)}
    for hour in aggregate(base, '15m', '1h'):
        stamp = hour['t']
        prior = clock[(stamp//HOUR)%24]
        past = [v for t,v in prior if stamp-7*DAY <= t < stamp]
        prior.append((stamp,hour['qv']))
        if len(past) != 7 or median(past) <= 0 or hour['qv'] < 1.5*median(past):
            continue
        body = hour['c']-hour['o']
        if abs(body) < max(.006*hour['o'],.65*(hour['h']-hour['l'])):
            continue
        side = 1 if body > 0 else -1
        midpoint = (hour['c']+hour['o'])/2
        target = hour['h'] if side==1 else hour['l']
        after = quarters.get(stamp+HOUR)
        if after is None:
            continue
        for i in range(after,min(after+4,len(base))):
            bar = base[i]
            at = bar['t']+M15
            if at >= end:
                break
            wick = bar['l'] if side==1 else bar['h']
            if side*(wick-midpoint)>0:
                continue
            if at >= start and i >= 15 and side*(bar['c']-midpoint)>0 and side*(bar['c']-bar['o'])>0:
                stop = wick-side*.25*atr(base[i-15:i])
                yield Setup(at,symbol,IMPULSE,side,bar['c'],stop,target)
            break  # only the first contact is eligible


def stressed_net_rr(setup, opening):
    # Match the fixed stress convention in Account, prior to exchange tick rounding.
    slip, fee = .001, .0005
    side = setup.side
    entry = opening*(1+side*slip)
    stop, target = [level*(1-side*slip) for level in (setup.stop,setup.target)]
    distance = side*(entry-setup.stop)
    if min(entry,stop,target) <= 0 or distance <= 0 or abs(entry-setup.reference) > .5*distance:
        return None
    loss = side*(entry-stop)+fee*(entry+stop)
    gain = side*(target-entry)-fee*(entry+target)
    return gain/loss if loss > 0 else None


def cash_target(setup, opening, net_r):
    slip, fee = .001, .0005
    side = setup.side
    entry = opening*(1+side*slip)
    stop_fill = setup.stop*(1-side*slip)
    loss = side*(entry-stop_fill)+fee*(entry+stop_fill)
    if loss<=0:
        return setup
    exit_fill = (net_r*loss+(side+fee)*entry)/(side-fee)
    return replace(setup,target=exit_fill/(1-side*slip))


def admit(account, at, opening, ranked, marks):
    day = at//DAY
    account.step(at,{},opening,[],{},marks)
    for setup in ranked:
        if setup.strategy not in account.ids:
            continue
        if account.entries_per_day[day] >= 3:
            account.blocked['THREE_DAILY_ENTRIES'] += 1
            continue
        before = account.sequence
        account.step(at,{},opening,[setup.order()],{},marks)
        account.entries_per_day[day] += account.sequence-before


def replay(data, prices, candidates, lineups=LINEUPS, target_r=None):
    start, end = data['start'], data['end']
    accounts = {
        (name,stress):DailyCappedAccount(name, ids, 1, 10, stress, data['specs'], start, end)
        for name,ids in lineups.items() for stress in (False,True)
    }
    snapshots = {key:{} for key in accounts}
    openings, closes, funding, due = defaultdict(dict), defaultdict(dict), defaultdict(lambda:defaultdict(list)), defaultdict(list)
    for symbol, bars in prices.items():
        for bar in bars:
            openings[bar['t']][symbol]=bar
            closes[bar['t']+M15][symbol]=bar
    for symbol, rows in data['funding'].items():
        for value in rows:
            funding[int(value['fundingTime'])][symbol].append(value)
    for setup in candidates:
        due[setup.at].append(setup)
    marks = {}
    previous_month = month(start)
    accepted, rejected = Counter(),Counter()
    for at in sorted(set(openings)|set(closes)|set(funding)):
        if not start <= at <= end:
            continue
        marks.update({s:b['c'] for s,b in closes[at].items()})
        current_month = month(at)
        for key, account in accounts.items():
            account.step(at,closes[at],{},[],funding[at],marks)
            if current_month != previous_month:
                snapshots[key][previous_month] = account.equity(marks)
        previous_month = current_month
        if at == end:
            break
        marks.update({s:b['o'] for s,b in openings[at].items()})
        ranked = []
        for setup in due[at]:
            opening = openings[at].get(setup.symbol)
            rank = stressed_net_rr(setup,opening['o']) if opening is not None else None
            if rank is None or rank < .29-1e-9:
                rejected[setup.strategy] += 1
                continue
            if target_r is not None:
                setup = cash_target(setup, opening['o'], target_r)
                realized_plan_r = stressed_net_rr(setup, opening['o'])
                if realized_plan_r is None or realized_plan_r < .29-1e-9:
                    rejected[setup.strategy] += 1
                    continue
            ranked.append((rank,setup))
            accepted[setup.strategy] += 1
        ordered = [setup for _,setup in sorted(ranked,key=lambda row:(-row[0],row[1].symbol,row[1].strategy))]
        for account in accounts.values():
            admit(account,at,openings[at],ordered,marks)
    totals = {}
    for key, account in accounts.items():
        summary = account.finish(marks)
        names = ['base','stress']
        snapshots[key][month(end-1)] = account.balance
        previous = account.initial
        monthly = {}
        for name, equity in sorted(snapshots[key].items()):
            monthly[name] = round(100*(equity/previous-1),4)
            previous = equity
        natural = [d for d in account.decisions if d['reason']!='TERMINAL_CLOSE']
        net_r = [d['net']/d['risk_money'] for d in natural]
        totals[f'{key[0]}:{names[key[1]]}'] = {
            'entries':account.sequence,'calendar_days':(end-start)//DAY,
            'active_dates':sum(v>0 for v in account.entries_per_day.values()),
            'days_with_two_or_more':sum(v>=2 for v in account.entries_per_day.values()),
            'target_exits':account.events['TARGET'],'natural_closed':len(natural),
            'wins':sum(d['net']>0 for d in natural),
            'long_entries':sum(d['entry']>d['initial_stop'] for d in account.decisions),
            'short_entries':sum(d['entry']<d['initial_stop'] for d in account.decisions),
            'expectancy_net_r':mean(net_r) if net_r else None,
            'net_return_pct':round(summary['return_pct'],4),'profit_factor':summary['profit_factor'],
            'drawdown_pct':round(summary['close_sampled_drawdown_pct'],4),
            'per_month_pct':monthly,'blocks':summary['blocked'],
        }
    return {'passed_geometry':accepted,'rejected_geometry':rejected,'lineups':totals}


def main():
    result = {}
    for scope in ('HISTORY','NOVEMBER'):
        data, saved, source = (load if scope=='HISTORY' else load_broader)(scope)
        start, end = data['start'], data['end']
        prices, candidates = {}, []
        for symbol, series in data['prices'].items():
            frame = data['frames'][symbol]
            rows = frame['15m'] if '15m' in frame else aggregate(frame['5m'],'5m','15m')
            if [b['t'] for b in rows if start<=b['t']<end] != list(range(start,end,M15)):
                raise ValueError(f'Noncontiguous M15 source for {scope} {symbol}')
            prices[symbol] = rows
            candidates.extend(band_setups(symbol,rows,start,end))
            candidates.extend(impulse_setups(symbol,rows,start,end))
        result[scope] = {'symbols':sorted(prices),'normalized_source_sha256':source,
                         'raw_candidates':Counter(s.strategy for s in candidates),
                         **replay(data,prices,candidates)}
        retained = [Setup(s['at'],s['symbol'],s['strategy_id'],s['side'],s['reference'],s['stop'],
                          s['target'],s['maximum_hold_ms'])
                    for s in saved if s['symbol'] in prices and start<=s['at']<end]
        result[scope]['swing_single_target'] = {
            name: replay(data,prices,retained,{'SWING':[PRIMARY,CONT]},ratio)
            for name,ratio in [('original',None),('net_0_29R',.29),('net_0_75R',.75)]
        }
    advance = []
    for name in LINEUPS:
        h,n = (result[scope]['lineups'][f'{name}:stress'] for scope in ('HISTORY','NOVEMBER'))
        if all((row['profit_factor'] or 0)>1 for row in (h,n)) and sum(
            value>0 for value in h['per_month_pct'].values()
        )>=2:
            advance.append(name)
    receipt = {'advance':advance,'scopes':result,
               'runner_sha256':hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
               'protocol_sha256':hashlib.sha256((OUT/'PROTOCOL.md').read_bytes()).hexdigest()}
    (OUT/'receipt.json').write_text(json.dumps(receipt,indent=2,allow_nan=False)+'\n')


if __name__ == '__main__':
    main()
